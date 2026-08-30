/**
* Package root of the Anthropic layer. Pure UI surface plugin: the empty
* apply exists so the plugin appears in the host cordis.yml / Loader, while
* the browser half (Settings → Draco-suite → Claude card) ships via
* exports["./client"], discovered through the package.json dsh.client
* declaration. The OAuth session itself is owned by `./oauth`, composed
* independently on the host roster; `./messages` is the LLM adapter.
* @module draco-anthropic-oauth
*/
/** Host plugin body — no host-side behavior for this surface plugin. */
function apply() {}
export { apply };
