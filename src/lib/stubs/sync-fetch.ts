/**
 * Stand-in for `sync-fetch-undici`, which @citation-js/core imports only for
 * loading citations from URLs. DocifyLab never passes URLs to citation-js, so
 * the real module (an undici-based synchronous fetch) is kept out of the
 * browser bundle. If anything does call it, fail loudly rather than fetch.
 */
function syncFetch(): never {
  throw new Error('Network access is disabled in the citation formatter.');
}
syncFetch.Headers = globalThis.Headers;

export default syncFetch;
