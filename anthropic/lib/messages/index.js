import z from "@deepseek-ai/schemastery";
import { credentialRef } from "@deepseek-ai/dsh-credentials";
import { CONTEXT_WINDOW_EXCEEDED_CODE, CallId, LlmAdapter, LlmError, ReasoningEffortId, assertUsableApiKey, attributionHeaders, contentHasImage, isContextWindowExceededError } from "@deepseek-ai/dsh-llm";
import { MAX_TIMER_DELAY_MS, idleWatchdog, timeoutOf } from "@deepseek-ai/dsh-timeout";
import { EventSourceParserStream } from "eventsource-parser/stream";

/**
* Anthropic Messages API adapter. Text and reasoning deltas stream as they
* arrive; each provider `content_block_stop` closes one harness block, and
* usage plus finish are deferred to `message_delta` / `message_stop`. One
* plugin instance owns a dict of provider routes keyed by name. Two auth
* shapes are supported per route: `oauth` resolves the bearer through the
* `claudeOauth` session (Super Claude Pro / Max), and `api-key` resolves
* through the credentials seam. OAuth requests carry
* `anthropic-beta: oauth-2025-04-20`; api-key requests carry `x-api-key`.
* User and nested tool-result images resolve through `ctx.attachments` into
* base64 image blocks (jpeg / png / gif / webp). Composer reasoning maps the
* effort row onto Anthropic extended thinking (none / low / medium / high →
* thinking budget 0 / 4096 / 10240 / 32768 tokens; default none), and when
* thinking is enabled the adapter omits `temperature`, which the API rejects
* beside it.
* @module draco-anthropic-oauth/messages
*/
const name = "draco-llm-messages";
const DEFAULT_BASE_URL = "https://api.anthropic.com/v1";
const ANTHROPIC_VERSION = "2023-06-01";
const OAUTH_BETA_HEADER = "oauth-2025-04-20";
/** Default stream-idle watchdog, matching the Draco Responses adapter. */
const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 300 * 1e3;
/** Fallback output cap when neither the caller nor config sets maxTokens. */
const DEFAULT_MAX_TOKENS = 16000;
/** Context window assumed for unlisted ids on this wire. */
const DEFAULT_CONTEXT_WINDOW = 200000;
/** Media types the Messages image source accepts. */
const ANTHROPIC_IMAGE_MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const INPUT_MODALITIES = ["text", "image"];
function effort(id, label) {
	return {
		id: ReasoningEffortId(id),
		name: label
	};
}
/** Composer reasoning row → extended-thinking budget in tokens. */
const THINKING_BUDGETS = {
	none: 0,
	low: 4096,
	medium: 10240,
	high: 32768
};
const CLAUDE_REASONING_EFFORTS = [
	effort("none", "None"),
	effort("low", "Low"),
	effort("medium", "Medium"),
	effort("high", "High")
];
const CLAUDE_DEFAULT_REASONING_EFFORT = ReasoningEffortId("none");
/** Anthropic overflow wording: "prompt is too long: N tokens > M maximum". */
const ANTHROPIC_CONTEXT_OVERFLOW = /\b(?:prompt|input|messages?) is too long\b/i;
/** Harness error codes for provider auth kinds. */
function classifyHttpError(status, body) {
	const detail = providerErrorDetail(body);
	if (status === 401 || status === 403) return "INVALID_CREDENTIAL";
	if (status === 429) return "RATE_LIMIT";
	if (ANTHROPIC_CONTEXT_OVERFLOW.test(detail) || isContextWindowExceededError(detail) || isContextWindowExceededError(body)) return CONTEXT_WINDOW_EXCEEDED_CODE;
	if (status === 400) return "INVALID_REQUEST";
	return "SERVER";
}
/** Pull a provider error string out of an Anthropic-shaped JSON body, else the raw body. */
function providerErrorDetail(raw) {
	try {
		const parsed = JSON.parse(raw);
		const error = typeof parsed?.error === "object" && parsed.error !== null ? parsed.error : void 0;
		if (error !== void 0) {
			const detail = [
				error.type,
				error.message
			].filter((part) => typeof part === "string" && part.length > 0).join(" ");
			if (detail.length > 0) return detail;
		}
		if (typeof parsed?.error === "string" && parsed.error.length > 0) return parsed.error;
	} catch {}
	return typeof raw === "string" ? raw : "";
}
/**
* Map an Anthropic usage object onto the harness disjoint buckets.
* `input_tokens` excludes cache reads/writes already, so no subtraction.
*/
function usageFromAnthropic(startUsage, deltaUsage) {
	const usage = {
		inputTokens: startUsage?.input_tokens ?? 0,
		outputTokens: deltaUsage?.output_tokens ?? startUsage?.output_tokens ?? 0
	};
	const cacheRead = deltaUsage?.cache_read_input_tokens ?? startUsage?.cache_read_input_tokens ?? 0;
	const cacheWrite = deltaUsage?.cache_creation_input_tokens ?? startUsage?.cache_creation_input_tokens ?? 0;
	if (cacheRead > 0) usage.cacheReadTokens = cacheRead;
	if (cacheWrite > 0) usage.cacheWriteTokens = cacheWrite;
	return usage;
}
/** Join the text blocks of a message. */
function flattenText(blocks) {
	return blocks.filter((block) => block.type === "text").map((block) => block.text).join("");
}
/** Require the attachment store before any image walk can proceed. */
function requireAttachments(attachments) {
	if (attachments === void 0) throw new LlmError("The Draco Messages adapter requires the durable attachment service for image content.", "UNSUPPORTED_CONTENT");
}
/** Decode one harness image block into an Anthropic image source. */
async function imageSource(block, attachments) {
	requireAttachments(attachments);
	const stored = await attachments.readImage(block.attachment);
	const mediaType = stored.ref.mediaType;
	if (!ANTHROPIC_IMAGE_MEDIA_TYPES.has(mediaType)) throw new LlmError(`The Draco Messages adapter cannot send ${mediaType} image content to Anthropic.`, "UNSUPPORTED_CONTENT");
	return {
		type: "image",
		source: {
			type: "base64",
			media_type: mediaType,
			data: Buffer.from(stored.data).toString("base64")
		}
	};
}
/** Parse a model-produced tool-call argument string; tolerate truncated JSON. */
function toolInput(json) {
	try {
		const parsed = JSON.parse(json);
		return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed : {};
	} catch {
		return {};
	}
}
/**
* Serialize harness content blocks into user-side Anthropic blocks. Text and
* images become `text` / `image`; nested tool-result blocks flatten into their
* own `tool_result` entries, which the caller hoists into the user turn.
*/
async function userBlocks(blocks, attachments, out) {
	for (const block of blocks) switch (block.type) {
		case "text":
			if (block.text.length > 0) out.push({
				type: "text",
				text: block.text
			});
			break;
		case "image":
			out.push(await imageSource(block, attachments));
			break;
		case "tool-result": {
			const inner = [];
			await userBlocks(block.content, attachments, inner);
			const textOnly = block.content.every((part) => part.type === "text");
			out.push({
				type: "tool_result",
				tool_use_id: String(block.toolCallId),
				content: textOnly ? flattenText(block.content) || "(no output)" : inner.length > 0 ? inner : "(no output)",
				...block.isError === true ? { is_error: true } : {}
			});
			break;
		}
		default: break;
	}
	return out;
}
/** Serialize assistant-side harness blocks; reasoning replay is dropped. */
function assistantBlocks(blocks) {
	const out = [];
	const text = flattenText(blocks);
	if (text.length > 0) out.push({
		type: "text",
		text
	});
	for (const block of blocks) if (block.type === "tool-call") out.push({
		type: "tool_use",
		id: String(block.id),
		name: block.name,
		input: toolInput(block.arguments)
	});
	return out;
}
/**
* Serialize the conversation into Messages `messages`. Consecutive same-role
* turns are merged so tool results always ride inside a user turn, in place.
* In-history system messages are skipped (the system slot is `options.system`).
*/
async function serializeMessages(messages, attachments) {
	const turns = [];
	for (const message of messages) {
		if (message.role === "system") continue;
		if (message.role === "assistant" && contentHasImage(message.content)) throw new LlmError("The Draco Messages adapter cannot represent structured assistant image output.", "UNSUPPORTED_CONTENT");
		const blocks = message.role === "user" ? await userBlocks(message.content, attachments, []) : assistantBlocks(message.content);
		if (blocks.length === 0) continue;
		const previous = turns.at(-1);
		if (previous !== void 0 && previous.role === message.role) previous.content.push(...blocks);
		else turns.push({
			role: message.role,
			content: blocks
		});
	}
	if (turns.length === 0) throw new LlmError("The Draco Messages adapter requires at least one user or assistant turn.", "INVALID_REQUEST");
	if (turns[0].role !== "user") {
		/* Anthropic refuses assistant-first conversations; the loop builds one user turn minimum, so this only guards hand-built calls. */
		turns.unshift({
			role: "user",
			content: [{
				type: "text",
				text: "(continuing)"
			}]
		});
	}
	return turns;
}
/** Serialize harness tool schemas into the Anthropic `tools` wire shape. */
function serializeTools(tools) {
	if (tools === void 0 || tools.length === 0) return void 0;
	return tools.map((tool) => ({
		name: tool.name,
		description: tool.description,
		input_schema: tool.parameters
	}));
}
/** Decode an SSE byte stream into event `data` payloads. */
async function* parseSse(stream) {
	const events = stream.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream());
	for await (const { data } of events) yield data;
}
/** One tracked assistant content block under construction. */
var PendingBlock = class PendingBlock {
	index;
	kind;
	text = "";
	id;
	toolName;
	toolJson = "";
	started = false;
};
var AnthropicMessagesAdapter = class AnthropicMessagesAdapter extends LlmAdapter {
	options;
	constructor(options) {
		super();
		this.options = options;
	}
	providerInfo(provider) {
		const facts = this.options.facts().get(provider);
		return {
			id: provider,
			name: facts?.displayName ?? provider
		};
	}
	async listModels(provider) {
		const facts = this.options.facts().get(provider);
		if (facts === void 0) return [];
		return facts.models.map((model) => ({
			provider,
			id: model.id,
			name: model.name ?? model.id,
			...model.description !== void 0 && model.description.length > 0 ? { description: model.description } : {},
			inputModalities: [...INPUT_MODALITIES]
		}));
	}
	resolveModel(provider, model) {
		const facts = this.options.facts().get(provider);
		const catalog = facts?.models.find((entry) => entry.id === model);
		return Promise.resolve({
			provider,
			id: model,
			name: catalog?.name ?? model,
			...catalog?.description !== void 0 && catalog.description.length > 0 ? { description: catalog.description } : {},
			inputModalities: [...INPUT_MODALITIES],
			context: {
				contextWindow: catalog?.contextWindow ?? DEFAULT_CONTEXT_WINDOW
			},
			reasoning: {
				efforts: CLAUDE_REASONING_EFFORTS,
				defaultEffort: CLAUDE_DEFAULT_REASONING_EFFORT
			}
		});
	}
	async *stream(options) {
		const facts = this.options.facts().get(options.provider);
		if (facts === void 0) throw new LlmError(`draco-llm-messages: no provider route ${JSON.stringify(options.provider)}; add it to the providers config`, "NO_ADAPTER");
		const headers = {
			"content-type": "application/json",
			accept: "text/event-stream",
			"anthropic-version": ANTHROPIC_VERSION,
			...attributionHeaders()
		};
		if (facts.auth.kind === "api-key") headers["x-api-key"] = await this.options.resolveApiKey(facts.auth.apiKeyEnv, options.provider);
		else {
			const bearer = await this.options.oauthBearer();
			if (bearer === void 0) throw new LlmError("draco-llm-messages: no Claude OAuth session; run /claude-login or configure an api-key route", "MISSING_CREDENTIAL");
			headers.authorization = `Bearer ${bearer}`;
			headers["anthropic-beta"] = OAUTH_BETA_HEADER;
		}
		const budget = THINKING_BUDGETS[options.reasoningEffort === void 0 ? "none" : String(options.reasoningEffort)] ?? 0;
		const maxTokensProposed = options.maxTokens ?? this.options.maxTokens;
		const body = {
			model: options.model,
			messages: await serializeMessages(options.messages, this.options.resolveAttachments?.()),
			max_tokens: budget > 0 ? Math.max(maxTokensProposed, budget + 8192) : maxTokensProposed,
			stream: true,
			...options.system !== void 0 && options.system.length > 0 ? { system: options.system } : {},
			/* Anthropic refuses temperature != 1 while extended thinking is on. */
			...options.temperature !== void 0 && budget === 0 ? { temperature: options.temperature } : {},
			...budget > 0 ? { thinking: {
				type: "enabled",
				budget_tokens: budget
			} } : {},
			...(() => {
				const tools = serializeTools(options.tools);
				return tools === void 0 ? {} : { tools };
			})()
		};
		const consumer = new AbortController();
		const watchdog = idleWatchdog(options.signal === void 0 ? consumer.signal : AbortSignal.any([options.signal, consumer.signal]), this.options.streamIdleTimeoutMs, STREAM_IDLE_TIMEOUT_CODE);
		let response;
		try {
			response = await fetch(`${facts.baseURL.replace(/\/$/, "")}/messages`, {
				method: "POST",
				headers,
				body: JSON.stringify(body),
				signal: watchdog.signal
			});
		} catch (error) {
			if (options.signal?.aborted) throw new LlmError("draco-llm-messages: request aborted", "ABORTED", { cause: error });
			throw new LlmError(`draco-llm-messages: provider request failed: ${String(error)}`, "TRANSPORT", { cause: error });
		}
		if (!response.ok) {
			const raw = await response.text().catch(() => "");
			const detail = providerErrorDetail(raw);
			throw new LlmError(detail.length > 0 && detail !== `HTTP ${response.status}` ? `draco-llm-messages: provider returned HTTP ${response.status}: ${detail}` : `draco-llm-messages: provider returned HTTP ${response.status}`, classifyHttpError(response.status, raw));
		}
		if (response.body === null) throw new LlmError("draco-llm-messages: provider returned an empty body", "EMPTY_RESPONSE");
		const blocks = new Map();
		const blockOrder = [];
		let startUsage;
		let terminalUsage;
		let stopReason;
		let terminalError;
		let sawMessageStop = false;
		const blockFor = (index) => {
			let block = blocks.get(index);
			if (block === void 0) {
				block = new PendingBlock();
				block.index = index;
				blocks.set(index, block);
				blockOrder.push(block);
			}
			return block;
		};
		const iterator = parseSse(response.body)[Symbol.asyncIterator]();
		let exhausted = false;
		try {
			while (true) {
				const next = await watchdog.next(iterator);
				if (next.done === true) {
					exhausted = true;
					break;
				}
				const event = safeJson(next.value);
				if (event === void 0) continue;
				switch (event.type) {
					case "message_start":
						startUsage = event.message?.usage;
						break;
					case "content_block_start": {
						const block = blockFor(Number(event.index ?? 0));
						const kind = event.content_block?.type;
						if (kind === "text" || kind === "thinking" || kind === "redacted_thinking") {
							block.kind = kind === "text" ? "text" : "reasoning";
							block.started = true;
							yield {
								type: "block-start",
								index: block.index,
								blockType: block.kind
							};
						} else if (kind === "tool_use") {
							block.kind = "tool-call";
							block.id = event.content_block.id;
							block.toolName = event.content_block.name ?? "";
							block.started = true;
						}
						break;
					}
					case "content_block_delta": {
						const block = blockFor(Number(event.index ?? 0));
						const delta = event.delta;
						if (delta?.type === "text_delta" && typeof delta.text === "string" && delta.text.length > 0) {
							if (!block.started) {
								block.kind = "text";
								block.started = true;
								yield {
									type: "block-start",
									index: block.index,
									blockType: "text"
								};
							}
							block.text += delta.text;
							yield {
								type: "text-delta",
								index: block.index,
								text: delta.text
							};
						} else if (delta?.type === "thinking_delta" && typeof delta.thinking === "string" && delta.thinking.length > 0) {
							if (!block.started) {
								block.kind = "reasoning";
								block.started = true;
								yield {
									type: "block-start",
									index: block.index,
									blockType: "reasoning"
								};
							}
							block.text += delta.thinking;
							yield {
								type: "reasoning-delta",
								index: block.index,
								text: delta.thinking
							};
						} else if (delta?.type === "input_json_delta" && typeof delta.partial_json === "string" && delta.partial_json.length > 0) {
							block.toolJson += delta.partial_json;
							yield {
								type: "tool-call-delta",
								index: block.index,
								id: CallId(String(block.id ?? `toolu_${block.index}`)),
								...block.toolName !== void 0 && block.toolName.length > 0 ? { name: block.toolName } : {},
								argumentsDelta: delta.partial_json
							};
						}
						break;
					}
					case "content_block_stop": {
						const block = blocks.get(Number(event.index ?? -1));
						if (block === void 0 || !block.started) break;
						if (block.kind === "text") yield {
							type: "block-end",
							index: block.index,
							block: {
								type: "text",
								text: block.text
							}
						};
						else if (block.kind === "reasoning") yield {
							type: "block-end",
							index: block.index,
							block: {
								type: "reasoning",
								text: block.text
							}
						};
						else if (block.kind === "tool-call") yield {
							type: "block-end",
							index: block.index,
							block: {
								type: "tool-call",
								id: CallId(String(block.id ?? `toolu_${block.index}`)),
								name: block.toolName ?? "",
								arguments: block.toolJson.length > 0 ? block.toolJson : "{}"
							}
						};
						break;
					}
					case "message_delta":
						stopReason = event.delta?.stop_reason ?? stopReason;
						terminalUsage = usageFromAnthropic(startUsage, event.usage);
						break;
					case "message_stop":
						sawMessageStop = true;
						break;
					case "error":
						terminalError = event.error?.message ?? providerErrorDetail(next.value) ?? "draco-llm-messages: provider stream error";
						break;
					default: break;
				}
				if (sawMessageStop || terminalError !== void 0) break;
			}
		} catch (error) {
			if (timeoutOf(watchdog.signal, STREAM_IDLE_TIMEOUT_CODE) !== void 0) throw new LlmError(`draco-llm-messages: provider stream idle timeout after ${this.options.streamIdleTimeoutMs}ms`, "TIMEOUT", { cause: error });
			if (options.signal?.aborted) {
				yield {
					type: "finish",
					reason: {
						kind: "aborted",
						failure: {
							message: "draco-llm-messages: stream aborted",
							code: "ABORTED"
						}
					}
				};
				return;
			}
			if (error instanceof LlmError) throw error;
			throw new LlmError(`draco-llm-messages: provider stream failed: ${String(error)}`, "TRANSPORT", { cause: error });
		} finally {
			consumer.abort("draco-llm-messages: stream consumer stopped");
			watchdog[Symbol.dispose]();
			if (!exhausted) try {
				await iterator.return?.(void 0);
			} catch {}
		}
		if (options.signal?.aborted) {
			yield {
				type: "finish",
				reason: {
					kind: "aborted",
					failure: {
						message: "draco-llm-messages: stream aborted",
						code: "ABORTED"
					}
				}
			};
			return;
		}
		if (terminalError !== void 0) {
			yield {
				type: "finish",
				reason: {
					kind: "error",
					failure: {
						message: String(terminalError),
						code: "SERVER"
					}
				}
			};
			return;
		}
		if (!sawMessageStop) throw new LlmError("draco-llm-messages: stream ended without message_stop", "STREAM_CLOSED");
		const usage = terminalUsage ?? usageFromAnthropic(startUsage, void 0);
		if (usage !== void 0) yield {
			type: "usage",
			usage
		};
		yield {
			type: "finish",
			reason: stopReason === "tool_use" ? { kind: "tool-calls" } : stopReason === "max_tokens" ? { kind: "max-tokens" } : { kind: "stop" }
		};
	}
};
const STREAM_IDLE_TIMEOUT_CODE = "STREAM_IDLE_TIMEOUT";
/** Parse one SSE data payload; non-JSON keep-alives return `undefined`. */
function safeJson(raw) {
	try {
		const parsed = JSON.parse(raw);
		return typeof parsed === "object" && parsed !== null ? parsed : void 0;
	} catch {
		return void 0;
	}
}
const inject = ["llm"];
/** Schemastery configuration for the Messages adapter. */
const Config = z.object({
	baseURL: z.string().default(DEFAULT_BASE_URL),
	streamIdleTimeoutMs: z.number().min(Number.MIN_VALUE).max(MAX_TIMER_DELAY_MS).default(DEFAULT_STREAM_IDLE_TIMEOUT_MS),
	maxTokens: z.number().min(1).max(128000).default(DEFAULT_MAX_TOKENS),
	providers: z.dict(z.object({
		displayName: z.string().default(""),
		baseURL: z.string(),
		auth: z.union([z.object({
			kind: z.const("oauth")
		}), z.object({
			kind: z.const("api-key"),
			apiKeyEnv: z.string().role("credential-ref")
		})]),
		models: z.array(z.object({
			id: z.string(),
			name: z.string(),
			description: z.string(),
			contextWindow: z.number()
		})).default([])
	})).default({})
});
/** The one explicit resolve step from raw config to validated route facts. */
function resolveRouteFacts(config) {
	const map = /* @__PURE__*/ new Map();
	for (const [route, provider] of Object.entries(config.providers)) map.set(route, {
		displayName: provider.displayName || route,
		baseURL: provider.baseURL || config.baseURL,
		auth: provider.auth.kind === "oauth" ? {
			kind: "oauth"
		} : {
			kind: "api-key",
			apiKeyEnv: credentialRef(provider.auth.apiKeyEnv)
		},
		models: provider.models.map((model) => ({ ...model }))
	});
	return map;
}
function apply(ctx, config) {
	const facts = () => resolveRouteFacts(config);
	const resolveApiKey = async (ref, route) => {
		const credentials = ctx.get("credentials");
		if (credentials !== void 0) {
			const hit = await credentials.resolve(ref);
			if (hit !== void 0) return assertUsableApiKey(hit.value, "draco-llm-messages", ref);
		}
		throw new LlmError(`draco-llm-messages: no API key for provider route "${route}"; store ${ref} through the credentials service, or export it in the launching environment`, "MISSING_CREDENTIAL");
	};
	const adapter = new AnthropicMessagesAdapter({
		facts,
		resolveApiKey,
		streamIdleTimeoutMs: config.streamIdleTimeoutMs ?? DEFAULT_STREAM_IDLE_TIMEOUT_MS,
		maxTokens: config.maxTokens ?? DEFAULT_MAX_TOKENS,
		oauthBearer: async () => ctx.get("claudeOauth")?.getBearer(),
		resolveAttachments: () => ctx.get("attachments")
	});
	const routes = [...facts().keys()];
	if (routes.length > 0) ctx.llm.registerAdapter(routes, adapter);
}
export { Config, apply, inject, name };
