# draco-anthropic-oauth

DeepSeek Harness plugin: **Claude (Pro / Max) OAuth login** plus an
**Anthropic Messages API** adapter — the Anthropic sibling of the SuperGrok
and Codex layers.

- Provider routes: `claude-oauth` (subscription bearer, no API key) and
  `anthropic` (classic `ANTHROPIC_API_KEY`).
- Composer models (config-editable in `cordis.patch.yml`): **Claude Opus 5 /
  Opus 4.8 / Sonnet 5 / Sonnet 4.6 / Haiku 4.5 / Fable 5** — ids and context
  windows verified against the live Models API over the OAuth session.
- Reasoning row: **None / Low / Medium / High** mapped onto Anthropic
  extended thinking (0 / 4 096 / 10 240 / 32 768 thinking tokens; default
  **None**). `temperature` is omitted while thinking is on, as the API
  requires.
- Image input: JPEG / PNG / GIF / WebP user and tool-result images resolve
  through the durable attachment store into base64 image blocks.
- Tool calls: streamed via `input_json_delta` and closed on
  `content_block_stop`; `tool_use` stop maps to the harness `tool-calls`
  finish reason.

The **Settings → Draco-suite → Claude (Pro / Max)** card drives the same
login from the browser; the commands below work in the Web composer and the
terminal alike.

**Provenance:** unlike the other layers, `anthropic/` is currently
hand-written in this publish repo — there is no fork package behind it yet.
`scripts/sync-from-fork.mjs` must never be pointed at this directory until a
matching `packages/draco/anthropic` exists in the fork.

## Login

Card: **Settings → Draco-suite → Claude (Pro / Max) → Sign in with Claude**,
open the authorize page, approve, then paste the `code#state` text the
callback page shows into the card and press **Complete sign-in**. Command
equivalents:

```
/claude-login                 # prints the authorize URL
# open the URL, sign in with your Claude Pro / Max account, approve,
# copy the `code#state` string the callback page shows, then:
/claude-login <code#state>   # completes the token exchange
/claude-status                # session state
/claude-logout                # forget the session
```

Tokens live in `$DSH_HOME/draco/claude-oauth.json` (written `0600`). The
access token is refreshed automatically about an hour before expiry; a
rejected refresh marks the session expired and a fresh `/claude-login` is
required.

## Endpoints touched

| Purpose | URL |
|---|---|
| Authorize (browser) | `https://claude.ai/oauth/authorize` |
| Code-paste callback page | `https://console.anthropic.com/oauth/code/callback` |
| Token exchange / refresh | `https://console.anthropic.com/v1/oauth/token` |
| Model calls | `https://api.anthropic.com/v1/messages` (overridable via route `baseURL` config) |

Requests carry `anthropic-version: 2023-06-01`; OAuth routes add
`Authorization: Bearer` + `anthropic-beta: oauth-2024-12-01`, API-key routes
add `x-api-key`.

## Install

```sh
dsh plugin --profile web add github:dracohu2025-cloud/draco-deepseek-harness-plugin#path:anthropic
```

Then restart `dsh --profile web` and run `/claude-login`.

## Risk note

The OAuth route reuses the **public Claude Code client id** and drives
subscription entitlements from the Messages API, outside the official
clients. The same class of use has drawn enforcement from model providers;
you accept that account risk. The API-key route has no such caveat.
