// /try goes to the full demo, /try/full (23 Dec 2026: Home's own demo only plays; from 21 to 23 Dec 2026 it was the hands-on
// demo, and /try went there). Old links keep working: a fragment (an event's token #e=, a second approver's invite
// #second=, #agents) stays with the browser, which is why the target carries none of its own; a query is passed on.

export const TRY_FULL_PATH = "/try/full";

/** Where a request for /try goes, relative to the site. */
export function tryRedirect(search: string): string {
  const q = new URLSearchParams(search); q.delete("from"); const rest = q.toString();
  return rest ? `${TRY_FULL_PATH}?${rest}` : TRY_FULL_PATH;
}
