// The trial's pages (/pilot and its report, cloud/src/try/pilotFivePage.ts) are pages of the site (22 Dec 2026): the shared
// colours, typeface, header and footer, one seal module, and no word on the note that the trial cannot keep.
import { describe, expect, it } from "vitest";
import { COPY, PILOT_CSS, pilotPage, reportPage } from "../cloud/src/try/pilotFivePage.js";
import { tryPage } from "../cloud/src/tryPage.js";
import { FOOTER_NAV_CSS } from "../src/ui/footerNav.js";
import { SEAL_JS } from "../src/ui/seal.js";
import { SITE_TOKENS } from "../src/ui/siteLook.js";

const SHA = "a3".repeat(32);
const report = reportPage("n", { expires_at: "2026-12-29T10:00:00.000Z", body: {
  company: "Veldhoven Bikes", made_at: "2026-12-22T10:00:00.000Z", limit: "500.00", reader: "parser", totals: { would_pay: 0, needs_you: 290400, held: 0 },
  invoices: [{ label: "Invoice 1", why: "Above your limit", total: "2904.00", currency: "EUR", verdict: "needs_you" }],
  signed: { of: "Invoice 1", terms_sha256: SHA, total: "2904.00", currency: "EUR", signatures: "passkey", signed_at: "2026-12-22T10:01:00.000Z", account_ending: "3000", one_cent_refused: true, paid_sandbox: true },
} } as unknown as Parameters<typeof reportPage>[1]);
const pages = { pilot: pilotPage("n", { rpId: "localhost", open: true }), report };

describe("the trial looks like the rest of the site", () => {
  it("takes its colours from the shared layer and names none of its own", () => {
    expect(PILOT_CSS).toContain(SITE_TOKENS);
    // Outside the shared tokens only the print's black on white.
    const own = PILOT_CSS.replace(SITE_TOKENS, "").replace(/@media print\{[\s\S]*$/, "");
    expect(own).not.toMatch(/#[0-9a-f]{3,8}\b(?=[;,)}\s])/i);
  });
  it.each(Object.entries(pages))("%s: the site's footer with absolute links, one h1, only this origin's scripts", (_, html) => {
    expect(html).toContain(FOOTER_NAV_CSS);
    const foot = /<footer class="foot">[\s\S]*<\/footer>/.exec(html)![0];
    expect(foot).toContain(COPY.sandbox);
    expect(foot).not.toMatch(/href="\/(?!\/)/);
    expect(foot).toContain('href="https://purseragent.com/privacy"');
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).not.toMatch(/<script[^>]*\ssrc=/);
  });
  it("draws every seal with the one module, so the same terms are the same seal everywhere", () => {
    // 24 Dec 2026: and the full demo's own path, whose slip ends as this note.
    const slip = (l: "en" | "nl") => tryPage("n", { origin: "https://try.example.invalid", rpId: "try.example.invalid" }, undefined, undefined, l);
    for (const html of [...Object.values(pages), slip("en"), slip("nl")]) expect(html).toContain(SEAL_JS);
  });
  it("the note does not send a reader to a proof file: the trial gives none", () => {
    expect(report).toContain(`"check":${JSON.stringify(COPY.noteCheck)}`);
    expect(pages.pilot).toContain("check:C.noteCheck");
    // What the note says instead is there: the whole fingerprint in words.
    expect(report).toContain(`<dt>Fingerprint</dt><dd>${SHA}</dd>`);
  });
});
