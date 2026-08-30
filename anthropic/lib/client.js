window.__ModuleLoader__.load({
	id: "draco-anthropic-oauth",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react_jsx_runtime = require("react/jsx-runtime");
		let react = require("react");
		//#region lib/types/client/strict-codec.js
		/**
		* Hand-written sibling of the generated `typert.remote-client.js` codecs.
		* The client gateway only ever asks a codec for `mode === "strict"` and
		* `schema.parse(value)` (see @deepseek-ai/dsh-api-gateway client), so each
		* schema below is a structural guard over the exact payloads
		* `claudeOauthRemote` may return — no bundled validator library needed.
		*/
		function strict(typeSymbol, guard) {
			return {
				mode: "strict",
				typeSymbol,
				schema: {
					parse(value) {
						if (!guard(value)) throw new TypeError(`${typeSymbol} rejected the payload`);
						return value;
					}
				}
			};
		}
		const isObject = (value) => typeof value === "object" && value !== null;
		const loginResult = strict("draco-anthropic-oauth/types#ClaudeOauthLoginView", (v) => isObject(v) && (v.status === "awaiting-paste" && typeof v.verificationUri === "string" || v.status === "error" && typeof v.error === "string"));
		const completeResult = strict("draco-anthropic-oauth/types#ClaudeOauthCompleteView", (v) => isObject(v) && (v.status === "active" && typeof v.expiresAt === "number" || v.status === "error" && typeof v.error === "string"));
		const statusResult = strict("draco-anthropic-oauth/types#ClaudeOauthStatusView", (v) => isObject(v) && (v.kind === "idle" || v.kind === "expired" || v.kind === "awaiting-paste" && typeof v.verificationUri === "string" || v.kind === "active" && typeof v.expiresAt === "number" || v.kind === "error" && typeof v.message === "string"));
		const logoutResult = strict("draco-anthropic-oauth/types#void", () => true);
		const rawCodeParameter = strict("draco-anthropic-oauth#claudeOauthRemote/completeLogin:rawCode", (v) => typeof v === "string" && v.length > 0 && v.length <= 8192);
		const TYPERT_REMOTE = {
			package: "draco-anthropic-oauth",
			descriptors: [
				{
					id: "draco-anthropic-oauth#claudeOauthRemote/completeLogin",
					service: "claudeOauthRemote",
					namespace: "claudeOauthRemote",
					method: "completeLogin",
					invocation: { kind: "direct" },
					parameters: [{
						name: "rawCode",
						wire: "rawCode",
						source: "json",
						codec: rawCodeParameter
					}],
					result: completeResult
				},
				{
					id: "draco-anthropic-oauth#claudeOauthRemote/logout",
					service: "claudeOauthRemote",
					namespace: "claudeOauthRemote",
					method: "logout",
					invocation: { kind: "direct" },
					parameters: [],
					result: logoutResult
				},
				{
					id: "draco-anthropic-oauth#claudeOauthRemote/startLogin",
					service: "claudeOauthRemote",
					namespace: "claudeOauthRemote",
					method: "startLogin",
					invocation: { kind: "direct" },
					parameters: [],
					result: loginResult
				},
				{
					id: "draco-anthropic-oauth#claudeOauthRemote/status",
					service: "claudeOauthRemote",
					namespace: "claudeOauthRemote",
					method: "status",
					invocation: { kind: "direct" },
					parameters: [],
					result: statusResult
				}
			]
		};
		//#endregion
		//#region lib/types/client/bridge.js
		let bridge;
		/** Install or clear the bridge (plugin activation/teardown). */
		function installBridge(next) {
			bridge = next;
		}
		/** The installed bridge; `undefined` until the plugin activates. */
		function useOauthBridge() {
			return bridge;
		}
		//#endregion
		//#region lib/types/client/ClaudeOauthCard.css
		const css = ".dca-card{border:1px solid var(--dsw-alias-border-primary,#e5e5e5);border-radius:8px;max-width:720px;gap:10px;padding:14px;display:flex;flex-direction:column}.dca-head{align-items:center;gap:8px;display:flex}.dca-name{font-size:14px;font-weight:500}.dca-dot{border-radius:999px;width:10px;height:10px;display:inline-block}.dca-dotReady{background:#22c55e}.dca-dotWait{background:#f59e0b}.dca-dotIdle{background:#9ca3af}.dca-hint{color:var(--dsw-alias-label-tertiary,#6b7280);font-size:13px;margin:0}.dca-row{align-items:center;gap:10px;display:flex;flex-wrap:wrap}.dca-ready{font-size:13px}.dca-muted{color:var(--dsw-alias-label-tertiary,#6b7280);font-size:12px}.dca-link{color:var(--dsw-alias-label-link,#2563eb);font-size:13px}.dca-input{border:1px solid var(--dsw-alias-border-primary,#d1d5db);border-radius:6px;flex:1;min-width:240px;font-family:ui-monospace,monospace;font-size:12px;padding:6px 8px}.dca-primary{border-radius:6px;background:#2563eb;color:#fff;cursor:pointer;border:0;padding:6px 12px;font-size:13px}.dca-primary:disabled{opacity:.5;cursor:default}.dca-secondary{border:1px solid var(--dsw-alias-border-primary,#d1d5db);border-radius:6px;background:transparent;cursor:pointer;padding:6px 12px;font-size:13px}.dca-error{color:#dc2626;font-size:13px;white-space:pre-wrap}.dca-paste{background:var(--dsw-alias-fill-secondary,#f3f4f6);border-radius:6px;padding:8px 10px;font-size:13px;display:flex;flex-direction:column;gap:8px}.dca-code{font-family:ui-monospace,monospace;font-size:12px;overflow-wrap:anywhere}";
		const tagId = "draco-anthropic-oauth/ClaudeOauthCard.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "draco-anthropic-oauth";
			tag.dataset.pluginCss = tagId;
			tag.textContent = css;
			document.head.appendChild(tag);
		}
		//#endregion
		//#region lib/types/client/strings.js
		/** The card renders its own copy; the locale dictionary below mirrors it for zh. */
		const strings = {
			"provider.name": "Claude (Pro / Max)",
			"idle.hint": "Sign in with your Claude subscription — no API key. After approving in the browser, copy the code##state text the callback page shows and paste it back here.",
			"idle.signin": "Sign in with Claude",
			"awaiting.link": "Open the Claude sign-in page",
			"awaiting.note": "Approve the request, then copy the `code##state` text the callback page shows into the field below.",
			"awaiting.placeholder": "code##state",
			"awaiting.submit": "Complete sign-in",
			"awaiting.pending": "Waiting for the paste…",
			"active.ready": "Signed in",
			"active.expires": "token valid until",
			"active.logout": "Sign out",
			"expired.title": "Session expired — sign in again.",
			"error.fallback": "Claude sign-in failed."
		};
		const zh = {
			"provider.name": "Claude（Pro / Max）",
			"idle.hint": "使用 Claude 订阅登录——无需 API Key。在浏览器中批准后，把回调页面显示的 code##state 粘贴回这里。",
			"idle.signin": "使用 Claude 登录",
			"awaiting.link": "打开 Claude 登录页面",
			"awaiting.note": "批准请求后，把回调页面显示的 code##state 文本粘贴到下面的输入框。",
			"awaiting.placeholder": "code##state",
			"awaiting.submit": "完成登录",
			"awaiting.pending": "等待粘贴…",
			"active.ready": "已登录",
			"active.expires": "令牌有效期至",
			"active.logout": "退出登录",
			"expired.title": "会话已过期——请重新登录。",
			"error.fallback": "Claude 登录失败。"
		};
		//#endregion
		//#region lib/types/client/ClaudeOauthCard.js
		const IDLE = { kind: "idle" };
		/**
		* Settings → Draco-suite card for the code-paste PKCE login. The flow has
		* no push channel (unlike device codes), so while a round is pending the
		* card refreshes on an interval purely to catch the ten-minute expiry.
		*/
		function ClaudeOauthCard() {
			const bridge = useOauthBridge();
			const [view, setView] = react.useState(IDLE);
			const [busy, setBusy] = react.useState(false);
			const [paste, setPaste] = react.useState("");
			const [loginError, setLoginError] = react.useState(null);
			const aliveRef = react.useRef(false);
			const refresh = react.useCallback(async () => {
				const next = await bridge?.status();
				if (next !== void 0 && aliveRef.current) setView(next);
			}, [bridge]);
			(0, react.useEffect)(() => {
				aliveRef.current = true;
				refresh();
				return () => {
					aliveRef.current = false;
				};
			}, [refresh]);
			const awaiting = view.kind === "awaiting-paste";
			(0, react.useEffect)(() => {
				if (!awaiting) return;
				const id = setInterval(() => {
					refresh();
				}, 4000);
				return () => clearInterval(id);
			}, [awaiting, refresh]);
			if (bridge === void 0) return null;
			const t = (key) => strings[key] ?? key;
			const signIn = async () => {
				setBusy(true);
				setLoginError(null);
				try {
					const result = await bridge.startLogin();
					if (result !== void 0 && result.status === "error") setLoginError(result.error ?? t("error.fallback"));
					await refresh();
				} catch (error) {
					setLoginError(error instanceof Error ? error.message : String(error));
				} finally {
					setBusy(false);
				}
			};
			const complete = async () => {
				const raw = paste.trim();
				if (raw.length === 0) return;
				setBusy(true);
				setLoginError(null);
				try {
					const result = await bridge.completeLogin(raw);
					if (result !== void 0 && result.status === "error") setLoginError(result.error ?? t("error.fallback"));
					else setPaste("");
					await refresh();
				} catch (error) {
					setLoginError(error instanceof Error ? error.message : String(error));
				} finally {
					setBusy(false);
				}
			};
			const signOut = () => {
				bridge.logout();
				setPaste("");
				setView(IDLE);
			};
			return (0, react_jsx_runtime.jsxs)("article", {
				className: "dca-card",
				children: [
					(0, react_jsx_runtime.jsxs)("div", {
						className: "dca-head",
						children: [
							(0, react_jsx_runtime.jsx)("span", {
								className: "dca-name",
								children: t("provider.name")
							}),
							view.kind === "active" ? (0, react_jsx_runtime.jsx)("span", {
								className: "dca-dot dca-dotReady",
								role: "img",
								"aria-label": t("active.ready"),
								title: t("active.ready")
							}) : awaiting ? (0, react_jsx_runtime.jsx)("span", {
								className: "dca-dot dca-dotWait",
								role: "img",
								"aria-label": t("awaiting.pending"),
								title: t("awaiting.pending")
							}) : (0, react_jsx_runtime.jsx)("span", {
								className: "dca-dot dca-dotIdle",
								role: "img",
								"aria-label": t("idle.signin"),
								title: t("idle.signin")
							})
						]
					}),
					view.kind === "active" ? (0, react_jsx_runtime.jsxs)("div", {
						className: "dca-row",
						children: [
							(0, react_jsx_runtime.jsxs)("span", {
								className: "dca-ready",
								role: "status",
								children: [t("active.ready"), " · ", (0, react_jsx_runtime.jsxs)("span", {
									className: "dca-muted",
									children: [t("active.expires"), " ", new Date(view.expiresAt).toLocaleString()]
								})]
							}),
							(0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: "dca-secondary",
								onClick: signOut,
								children: t("active.logout")
							})
						]
					}) : awaiting ? (0, react_jsx_runtime.jsxs)("div", {
						className: "dca-paste",
						role: "status",
						children: [
							(0, react_jsx_runtime.jsx)("a", {
								className: "dca-link",
								href: view.verificationUri,
								target: "_blank",
								rel: "noreferrer",
								children: t("awaiting.link")
							}),
							(0, react_jsx_runtime.jsx)("span", {
								className: "dca-muted",
								children: t("awaiting.note")
							}),
							(0, react_jsx_runtime.jsxs)("div", {
								className: "dca-row",
								children: [
									(0, react_jsx_runtime.jsx)("input", {
										className: "dca-input",
										type: "text",
										spellCheck: false,
										placeholder: t("awaiting.placeholder"),
										value: paste,
										disabled: busy,
										onInput: (event) => setPaste(event.target.value),
										onKeyDown: (event) => {
											if (event.key === "Enter") complete();
										}
									}),
									(0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "dca-primary",
										disabled: busy || paste.trim().length === 0,
										onClick: complete,
										children: t("awaiting.submit")
									})
								]
							})
						]
					}) : (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, {
						children: [
							(0, react_jsx_runtime.jsx)("p", {
								className: "dca-hint",
								children: view.kind === "expired" ? t("expired.title") : t("idle.hint")
							}),
							(0, react_jsx_runtime.jsx)("div", {
								className: "dca-row",
								children: (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: "dca-primary",
									disabled: busy,
									onClick: signIn,
									children: t("idle.signin")
								})
							})
						]
					}),
					loginError === null ? null : (0, react_jsx_runtime.jsx)("span", {
						className: "dca-error",
						role: "alert",
						children: loginError
					})
				]
			});
		}
		//#endregion
		//#region lib/types/client/index.js
		/** The namespace key used for locale registration and seat props. */
		const NS = "draco-anthropic-oauth";
		/** Settings → Draco-suite mounts cards through this shared item slot. */
		const DRACO_ITEM_SLOT = "settings.draco.item";
		/** Seat ids that must exist before this card injects itself. */
		const inject = [
			"slots",
			"remote",
			"locale"
		];
		/**
		* Client plugin body: mount the Remote namespace, install the card bridge,
		* and register the Settings → Draco-suite seat for its lifetime.
		* @param ctx - client root context.
		* @returns disposer unwinding the mount, bridge, dictionary, and seat.
		*/
		async function apply(ctx) {
			const disposers = [];
			try {
				disposers.push(await ctx.remote.$mount(TYPERT_REMOTE));
			} catch (error) {
				for (const dispose of disposers.reverse()) await dispose();
				throw error;
			}
			ctx.effect(() => ctx.locale.register(NS, {
				zh,
				en: strings
			}), "draco-anthropic-oauth-ui: dictionary");
			const remote = ctx.get("remote.claudeOauthRemote");
			installBridge({
				startLogin: async () => {
					const result = await remote?.startLogin();
					return result?.ok ? result.value : {
						status: "error",
						error: result?.error?.message ?? String(result?.error ?? "unavailable")
					};
				},
				completeLogin: async (raw) => {
					const result = await remote?.completeLogin(raw);
					return result?.ok ? result.value : {
						status: "error",
						error: result?.error?.message ?? String(result?.error ?? "unavailable")
					};
				},
				status: async () => {
					const result = await remote?.status();
					return result?.ok ? result.value : void 0;
				},
				logout: () => {
					remote?.logout();
				}
			});
			disposers.push(async () => {
				installBridge(void 0);
			});
			const injected = ctx.slots.inject(DRACO_ITEM_SLOT, () => ctx.slots.register({
				name: DRACO_ITEM_SLOT,
				id: "claude-oauth",
				order: 30,
				locale: NS
			}, ClaudeOauthCard));
			disposers.push(async () => {
				injected();
			});
			return async () => {
				for (const dispose of disposers.reverse()) await dispose();
			};
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});