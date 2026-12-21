// /try (21 Dec 2026): the hands-on demo is Home's first screen (src/redesign/homeDemo.ts), so /try answers with a redirect
// there. Old links keep working: a fragment (an event's token #e=, a second approver's invite #second=, #agents) stays
// with the browser, which is why the target carries none of its own; a query is passed on. The views that only the full
// demo has (recording mode, the earlier version, its tour) go to that page.

export const TRY_FULL_PATH = "/try/full";
const FULL_ONLY = ["present", "v", "tour"];

/** Where a request for /try goes, relative to the site. */
export function tryRedirect(search: string): string {
  const q = new URLSearchParams(search);
  if (FULL_ONLY.some((k) => q.has(k))) return `${TRY_FULL_PATH}?${q.toString()}`;
  q.delete("from");
  return `/home?${new URLSearchParams([["from", "try"], ...q]).toString()}`;
}
