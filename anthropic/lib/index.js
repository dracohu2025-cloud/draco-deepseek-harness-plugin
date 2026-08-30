/**
* Package root of the Anthropic layer. This build ships no Settings card yet,
* so the root plugin surface is an empty apply kept for package-resolution
* parity with the other Draco layers; the live halves are `./oauth` (Claude
* OAuth session, command-driven) and `./messages` (Anthropic Messages LLM
* adapter), composed by `cordis.patch.yml`.
* @module draco-anthropic-oauth
*/
/** Host plugin body — no host-side behavior for this surface plugin. */
function apply() {}
export { apply };
