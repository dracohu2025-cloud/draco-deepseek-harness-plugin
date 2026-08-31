import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { dshHomePath } from "@deepseek-ai/dsh-home-paths";
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";

/**
* Claude (Pro / Max) OAuth session plugin. Implements the current Claude Code
* login flow: generate a PKCE verifier, hand the user an authorize URL on
* `claude.com/cai`, accept the `code#state` string the callback page shows,
* exchange the code at `platform.claude.com/v1/oauth/token`, persist tokens
* under the harness home (`$DSH_HOME/draco/claude-oauth.json`), and refresh
* the access token in the background. The plugin provides the `claudeOauth`
* service; the Messages adapter resolves its bearer through it, so no API key
* is required when a Claude subscription is active.
*
* Login works from the Settings card (Sign in with Claude → open URL → paste
* the `code#state`) and from commands: `/claude-login` starts a login,
* `/claude-login <code#state>` completes it, `/claude-status` shows state,
* `/claude-logout` forgets the session. The `claudeOauthRemote` Typert
* service exposes the client-safe subset used by the browser card.
* @module draco-anthropic-oauth/oauth
*/
const name = "draco-oauth-claude";
/** Claude Code OAuth constants (production values, extracted live from @anthropic-ai/claude-code 2.1.251). */
const AUTHORIZE_URL = "https://claude.com/cai/oauth/authorize";
const TOKEN_URL = "https://platform.claude.com/v1/oauth/token";
const REDIRECT_URI = "https://platform.claude.com/oauth/code/callback";
const CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
/** The cai authorize endpoint expects the full agentic scope set (matching the CLI). */
const SCOPE = "org:create_api_key user:profile user:inference user:sessions:claude_code user:mcp_servers user:file_upload";
/** Token-exchange beta header required by the current OAuth surface. */
const OAUTH_BETA = "oauth-2025-04-20";
/** Claude access tokens live about eight hours; refresh one hour early. */
const REFRESH_SKEW_MS = 3600 * 1e3;
/** A pending code-paste login times out after ten minutes. */
const PENDING_TTL_MS = 600 * 1e3;
/** Fallback lifetime when a token response carries neither JWT `exp` nor `expires_in`. */
const FALLBACK_TTL_MS = 6 * 3600 * 1e3;
const TOKENS_FILE = "draco/claude-oauth.json";
/** A failure raised by the OAuth session with a stable code. */
var ClaudeOauthError = class extends Error {
	code;
	constructor(message, code) {
		super(message);
		this.code = code;
		this.name = "ClaudeOauthError";
	}
};
/**
* Attach a direct `Remote` export marker to an instance method without the
* TypeScript decorator pipeline: the protocol decorator only consumes the
* decorator context, and the initializer it registers runs against this
* instance — which is exactly what the down-leveled `__esDecorate` output
* of the generated halves does at construction time.
*/
function markRemoteMethod(service, methodName) {
	Remote(service[methodName], {
		kind: "method",
		name: methodName,
		static: false,
		private: false,
		access: {
			has: (target) => methodName in target,
			get: (target) => target[methodName]
		},
		addInitializer(fn) {
			fn.call(service);
		}
	});
}
/**
* Typert gateway surface for the Settings card. Every method returns only
* client-safe state (URLs, timestamps, error text) and never a token; the
* gateway reflects parameter wiring from the method names below, so the
* browser bundle's descriptors must keep these exact names and arity.
*/
var ClaudeOauthRemote = class extends TypertRemoteService {
	service;
	constructor(ctx, service) {
		super(ctx, "claudeOauthRemote");
		this.service = service;
		for (const methodName of ["startLogin", "completeLogin", "status", "logout"]) markRemoteMethod(this, methodName);
	}
	/** Start (or reuse) a PKCE authorize round and return the URL to open. */
	startLogin() {
		try {
			return {
				status: "awaiting-paste",
				verificationUri: this.service.beginLogin().verificationUri
			};
		} catch (error) {
			return {
				status: "error",
				error: String(error)
			};
		}
	}
	/** Complete a pending round with the pasted `code#state` string. */
	async completeLogin(rawCode) {
		try {
			const next = await this.service.completeLogin(String(rawCode));
			return {
				status: "active",
				expiresAt: next.expiresAt
			};
		} catch (error) {
			return {
				status: "error",
				error: error instanceof ClaudeOauthError ? error.message : String(error)
			};
		}
	}
	/** Current session state, client-safe. */
	status() {
		const state = this.service.status();
		switch (state.kind) {
			case "awaiting-approval": return {
				kind: "awaiting-paste",
				verificationUri: state.verificationUri
			};
			case "active": return {
				kind: "active",
				expiresAt: state.expiresAt
			};
			case "error": return {
				kind: "error",
				message: state.message
			};
			default: return {
				kind: state.kind === "expired" ? "expired" : "idle"
			};
		}
	}
	/** Forget the stored session. */
	logout() {
		this.service.logout();
	}
};
/** Decode one JWT claim set; `undefined` for anything not shaped like a JWT. */
function jwtClaims(token) {
	try {
		const payload = String(token).split(".")[1];
		if (typeof payload !== "string" || payload.length === 0) return void 0;
		return JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
	} catch {
		return void 0;
	}
}
/** Absolute expiry in epoch ms from a JWT `exp` claim. */
function jwtExpiresAt(token) {
	const exp = jwtClaims(token)?.exp;
	return typeof exp === "number" && Number.isFinite(exp) ? exp * 1e3 : void 0;
}
function base64Url(bytes) {
	return Buffer.from(bytes).toString("base64url");
}
function newOpaque(bytes) {
	return base64Url(randomBytes(bytes)).replace(/[=_-]/g, (ch) => ch === "=" ? "" : ch);
}
/** POST JSON and parse the response, with uniform failure classification. */
async function postJson(url, body, okCodes = [200], extraHeaders = {}) {
	let response;
	try {
		response = await fetch(url, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json",
				...extraHeaders
			},
			body: JSON.stringify(body)
		});
	} catch (error) {
		throw new ClaudeOauthError(`Claude OAuth request failed: ${String(error)}`, "TRANSPORT");
	}
	let data;
	try {
		data = await response.json();
	} catch {
		data = void 0;
	}
	if (!okCodes.includes(response.status)) {
		const detail = typeof data === "object" && data !== null ? JSON.stringify(data).slice(0, 300) : String(response.status);
		throw new ClaudeOauthError(`Claude OAuth endpoint returned HTTP ${response.status}: ${detail}`, response.status === 400 || response.status === 401 ? "GRANT" : "HTTP");
	}
	return {
		status: response.status,
		data
	};
}
/** Build persisted tokens from a token-endpoint payload. */
function tokensFromPayload(payload) {
	if (typeof payload !== "object" || payload === null || typeof payload.access_token !== "string" || payload.access_token.length === 0) throw new ClaudeOauthError("Claude token endpoint did not return an access_token", "TOKEN");
	return {
		accessToken: payload.access_token,
		...typeof payload.refresh_token === "string" && payload.refresh_token.length > 0 ? { refreshToken: payload.refresh_token } : {},
		...typeof payload.scope === "string" && payload.scope.length > 0 ? { scope: payload.scope } : {},
		expiresAt: jwtExpiresAt(payload.access_token) ?? (typeof payload.expires_in === "number" ? Date.now() + payload.expires_in * 1e3 : void 0) ?? Date.now() + FALLBACK_TTL_MS
	};
}
function apply(ctx) {
	let tokens;
	let status = { kind: "idle" };
	/** In-memory only: the PKCE verifier and state for a pending code paste. */
	let pending;
	/** Render one status line for the /claude-status command and diagnostics. */
	const statusLine = () => {
		switch (status.kind) {
			case "idle": return pending === void 0 ? "Claude OAuth: not logged in. Run /claude-login to start." : "Claude OAuth: waiting for the pasted code. Finish /claude-login.";
			case "awaiting-approval": return `Claude OAuth: open ${status.verificationUri} and paste ${status.userCodeHint} to finish.`;
			case "active": return `Claude OAuth: active (token valid until ${new Date(status.expiresAt).toISOString()}).`;
			case "expired": return "Claude OAuth: session expired. Run /claude-login again.";
			case "error": return `Claude OAuth: ${status.message}`;
		}
	};
	const readTokensFromDisk = () => {
		try {
			const raw = readFileSync(dshHomePath(TOKENS_FILE), "utf8");
			const parsed = JSON.parse(raw);
			if (typeof parsed.accessToken !== "string" || parsed.accessToken.length === 0) return void 0;
			return parsed;
		} catch {
			return;
		}
	};
	const writeTokensToDisk = (next) => {
		const path = dshHomePath(TOKENS_FILE);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, JSON.stringify(next, void 0, 2) + "\n", { mode: 384 });
	};
	const clearTokensFromDisk = () => {
		try {
			if (existsSync(dshHomePath(TOKENS_FILE))) writeFileSync(dshHomePath(TOKENS_FILE), "", { mode: 384 });
		} catch {}
	};
	const announceReady = (expiresAt) => {
		ctx.emit("draco/claude-oauth-ready", expiresAt);
	};
	const loadTokens = () => {
		if (tokens !== void 0) return tokens;
		tokens = readTokensFromDisk();
		if (tokens !== void 0) {
			status = {
				kind: "active",
				expiresAt: tokens.expiresAt
			};
			if (Date.now() + REFRESH_SKEW_MS < tokens.expiresAt) announceReady(tokens.expiresAt);
		}
		return tokens;
	};
	/** Start (or reuse) a PKCE authorize round and return the URL to open. */
	const beginLogin = () => {
		if (pending !== void 0 && Date.now() < pending.expiresAt) return pending;
		const verifier = newOpaque(32);
		const challenge = base64Url(createHash("sha256").update(verifier).digest());
		const state = newOpaque(32);
		const params = new URLSearchParams({
			code: "true",
			client_id: CLIENT_ID,
			response_type: "code",
			redirect_uri: REDIRECT_URI,
			scope: SCOPE,
			state,
			code_challenge: challenge,
			code_challenge_method: "S256"
		});
		pending = {
			verifier,
			state,
			verificationUri: `${AUTHORIZE_URL}?${params}`,
			expiresAt: Date.now() + PENDING_TTL_MS
		};
		status = {
			kind: "awaiting-approval",
			verificationUri: pending.verificationUri,
			userCodeHint: "`/claude-login <code#state>` from the callback page",
			startedAt: Date.now()
		};
		return pending;
	};
	/** Complete a pending login with the `code#state` string from the callback page (a legacy `code##state` paste is normalized too). */
	const completeLogin = async (raw) => {
		const pasted = raw.trim();
		if (pending === void 0) throw new ClaudeOauthError("no pending Claude login; run /claude-login first", "NO_PENDING");
		if (Date.now() >= pending.expiresAt) {
			pending = void 0;
			status = { kind: "idle" };
			throw new ClaudeOauthError("Claude login expired; run /claude-login again", "EXPIRED");
		}
		const normalized = pasted.includes("##") ? pasted.replace(/##/g, "#") : pasted;
		const separator = normalized.lastIndexOf("#");
		if (separator <= 0) throw new ClaudeOauthError("paste the full `code#state` string from the callback page", "PASTE");
		const code = normalized.slice(0, separator);
		const state = normalized.slice(separator + 1);
		if (state !== pending.state) throw new ClaudeOauthError("state mismatch between /claude-login and the pasted code; start a fresh login", "STATE");
		const { data } = await postJson(TOKEN_URL, {
			grant_type: "authorization_code",
			code,
			state: pending.state,
			redirect_uri: REDIRECT_URI,
			client_id: CLIENT_ID,
			code_verifier: pending.verifier
		}, [200], { "anthropic-beta": OAUTH_BETA });
		const next = tokensFromPayload(data);
		pending = void 0;
		tokens = next;
		writeTokensToDisk(next);
		status = {
			kind: "active",
			expiresAt: next.expiresAt
		};
		announceReady(next.expiresAt);
		ctx.logger.info("Claude OAuth login completed; bearer token active until %s", new Date(next.expiresAt).toISOString());
		return next;
	};
	/** Refresh the access token; terminal refresh failures clear the session. */
	const refreshTokens = async (current) => {
		if (current.refreshToken === void 0 || current.refreshToken.length === 0) return;
		let next;
		try {
			next = tokensFromPayload((await postJson(TOKEN_URL, {
				grant_type: "refresh_token",
				refresh_token: current.refreshToken,
				client_id: CLIENT_ID
			}, [200], { "anthropic-beta": OAUTH_BETA })).data);
		} catch (error) {
			if (error.code === "GRANT") {
				tokens = void 0;
				clearTokensFromDisk();
				status = { kind: "expired" };
				ctx.logger.warn("Claude OAuth refresh rejected; re-login required: %s", String(error));
			}
			throw error;
		}
		if (next.refreshToken === void 0) next.refreshToken = current.refreshToken;
		tokens = next;
		writeTokensToDisk(next);
		status = {
			kind: "active",
			expiresAt: next.expiresAt
		};
		announceReady(next.expiresAt);
		return next;
	};
	const service = {
		status: () => status,
		beginLogin,
		completeLogin,
		getBearer: async () => {
			const current = loadTokens();
			if (current === void 0) return void 0;
			if (Date.now() + REFRESH_SKEW_MS < current.expiresAt) return current.accessToken;
			try {
				return (await refreshTokens(current))?.accessToken;
			} catch (error) {
				if (error.code !== "GRANT") status = {
					kind: "error",
					message: String(error)
				};
				ctx.logger.warn("Claude OAuth refresh failed; re-login may be required: %s", String(error));
				return;
			}
		},
		logout: () => {
			pending = void 0;
			tokens = void 0;
			status = { kind: "idle" };
			clearTokensFromDisk();
			ctx.emit("draco/claude-oauth-ended");
		}
	};
	ctx.effect(() => {
		const id = setInterval(() => {
			const current = loadTokens();
			if (current === void 0) return;
			if (Date.now() + REFRESH_SKEW_MS >= current.expiresAt) refreshTokens(current).catch(() => {});
		}, 600 * 1e3);
		return () => clearInterval(id);
	}, "draco-oauth-claude: token keeper");
	ctx.provide("claudeOauth", service);
	new ClaudeOauthRemote(ctx, service);
	loadTokens();
	const commands = ctx.get("commands");
	if (commands !== void 0) {
		commands.register({
			name: "claude-login",
			description: "Start a Claude (Pro / Max) OAuth login, or finish one: /claude-login <code#state>.",
			handler: async (invocation) => {
				const raw = invocation.rawInput.trim();
				if (raw.length === 0) {
					try {
						const round = beginLogin();
						return {
							kind: "success",
							text: `Claude OAuth login started. Open ${round.verificationUri} in a browser, sign in, approve, then copy the \`code#state\` string the callback page shows and run: /claude-login <that string>. The session activates automatically; check /claude-status.`
						};
					} catch (error) {
						return {
							kind: "error",
							text: `Claude OAuth login failed to start: ${String(error)}`
						};
					}
				}
				try {
					const next = await completeLogin(raw);
					return {
						kind: "success",
						text: `Claude OAuth login completed; token valid until ${new Date(next.expiresAt).toISOString()}.`
					};
				} catch (error) {
					return {
						kind: "error",
						text: `Claude OAuth login failed: ${String(error)}`
					};
				}
			}
		});
		commands.register({
			name: "claude-status",
			description: "Show the Claude (Pro / Max) OAuth session state.",
			handler: () => ({
				kind: "success",
				text: statusLine()
			})
		});
		commands.register({
			name: "claude-logout",
			description: "Forget the stored Claude (Pro / Max) OAuth session.",
			handler: () => {
				service.logout();
				return {
					kind: "success",
					text: "Claude OAuth: logged out."
				};
			}
		});
	}
}
export { ClaudeOauthError, apply, name };
