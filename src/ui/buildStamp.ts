// "Running commit <short sha>" in every page's footer (30 Nov, the owner: show the live commit on the site). The pages
// are built once, before the deploy stamps its commit in as the Worker's GIT_SHA var (scripts/deploy.ts stampArgs), so
// each footer carries an empty slot (COMMIT_SLOT, an HTML comment: no text, no CSP change) and the site's Worker fills
// it from GIT_SHA as it answers (worker/src/core.ts pageResponse). Without the var (a local copy, `npm run judge`) the
// slot stays empty and the footer shows nothing. A module without imports, for the Worker's build.

/** The empty slot in a footer, filled by the Worker. */
export const COMMIT_SLOT = "<!--purser:commit-->";
/** Where a commit is shown on GitHub. */
export const COMMIT_URL = "https://github.com/agamemnon-coder/x402-business-agents/commit/";
/** A short or full git sha, lower-case hex; anything else is not shown. */
export const SHA = /^[0-9a-f]{7,40}$/;

/** The footer's link for a commit, or "" when there is none (or it is not a sha). */
export function commitLink(sha: string | null | undefined): string {
  if (!sha || !SHA.test(sha)) return "";
  const short = sha.slice(0, 12);
  return `<a class="fcommit" href="${COMMIT_URL}${short}" target="_blank" rel="noopener">Running commit <code>${short}</code></a>`;
}

/** A page with its slot filled (every slot: a page has one); without a commit the page is returned as built. */
export function stampCommit(html: string, sha: string | null | undefined): string {
  const link = commitLink(sha);
  return link && html.includes(COMMIT_SLOT) ? html.split(COMMIT_SLOT).join(link) : html;
}

/**
 * The footer's year (21 Dec 2026, the owner's full footer: "© <year> Purser"). The pages are built once and served for
 * months, so the year is a slot the site's Worker fills from its clock as it answers (worker/src/core.ts); a local copy
 * shows "© Purser" with no year. Built pages stay the same from one year to the next.
 */
export const YEAR_SLOT = "<!--purser:year-->";
/** A page with its year slot filled, or as built when there is no clock to read. */
export function stampYear(html: string, now: Date | null): string {
  return now && html.includes(YEAR_SLOT) ? html.split(YEAR_SLOT).join(`${now.getUTCFullYear()} `) : html;
}
