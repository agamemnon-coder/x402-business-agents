# Logo permissions

**12 November 2026, 14:30 UTC: the owner states that he has permission to use the Visa and Cloudflare logos.** As
stated by the owner, in his words: "yes i have permission" (relayed by the orchestrating session). No document is
attached; this file records the statement, not the permission itself.

Earlier the same day (14:05 UTC) the owner stated the same for the partners in general (Airwallex, Metal, Visa,
Anthropic/Claude, Moneybird, Cloudflare, T:0 where used).

What the brands' own pages say, read on 12 November 2026:

| Brand | Page | What it says about use |
|---|---|---|
| Visa | https://corporate.visa.com/en/about-visa/mediakits.html | "The Visa brand logo and symbol are available for media usage only." |
| Cloudflare | https://www.cloudflare.com/trademark/ | Use of Cloudflare logos, other than web badges, "requires our written permission"; no use that implies affiliation, endorsement or sponsorship. |

The files, their sources and hashes: [src/ui/logos/README.md](../../src/ui/logos/README.md). Wherever they appear,
they name a service Purser uses ("Built on", "Runs on"); never "certified", "endorsed", "approved by" or "partner of".

## Alta (formerly Metal), 14 November 2026

Metal renamed itself Alta. Its team in the hackathon's Slack (#metal-kits-11-and-12, 14 Nov 05:09): "We are no longer
called Metal, we are now Alta (alta.finance). From now on, please refer to us by the new name." Metal's old wordmark
(`src/ui/logos/metal.svg`) is no longer shown; the file stays in the repository, unchanged.

Alta logo shown with the Alta team's OK in the Airwallex hackathon Slack, 14 Nov 2026 (confirmed by the project owner;
screenshot kept by the owner). For the hackathon. No endorsement implied. The file: `src/ui/logos/alta.svg`, the
header wordmark of https://alta.finance/ (its first inline `<svg viewBox="0 0 475 250">`), kept byte for byte as served
with an XML header line, fetched 14 Nov 2026, SHA-256 `d42b4102ccf305dd72483d5f2ca8bf5e7e64a21540dc23e72488e8e5420acf9e`. It carries no fill of its own (the site colours it with
CSS), so it draws black, on the same neutral light tile as the other partners; never recoloured.

## Visa and Cloudflare as text, 14 November 2026

The owner's decision: Visa and Cloudflare are shown as text, with no logo image, everywhere (Home's partner strip,
the partner pages, the README's "Built with" line). Their files stay in the repository, unchanged, and are no longer
shown.

## Connections, 20 November 2026

The owner asked for the real brand logos on Purser Cloud's Connections page (Airwallex, Visa, Alta, Claude, Slack,
Microsoft Teams, Xero, Moneybird, Odoo, Exact, QuickBooks, WhatsApp, Google, Microsoft and the AI clients) and states
he has permission (20 Nov 2026, relayed by the orchestrator in his words: "they have permission"); no document is
attached. The files, their sources and hashes: [src/ui/logos/README.md](../../src/ui/logos/README.md), section
"Connections, 20 November 2026". Each mark stands beside the product's name on a white tile, at mark size; never
"certified", "endorsed", "approved by" or "partner of". Where no logo file is on record (T:0, Peppol, ISO 20022), the
card keeps its letters. For Visa this is the owner's newer decision: on the Connections page and the agents'
cards its mark is shown (a Simple Icons drawing in Visa's blue, or white on the card); elsewhere the decision of 14
November above stands.

## The integrations band, 21 November 2026

The owner asked for the marks of what Purser connects to on Home and on /docs (21 Nov, relayed by the orchestrator, in
his words, translated: "Logos of the companies you can integrate with, as a moving band, on the homepage (and on /docs),
showing that you can work with them"). The band (`src/redesign/integrations.ts`) shows the same files as Purser Cloud's
Connections page, under the permission recorded for that page on 20 November: the Airwallex, Alta and Claude wordmarks
already on the site, and the Connections page's drawings of ChatGPT, Cursor, VS Code, Gemini, MCP, Xero, QuickBooks,
Exact, Moneybird, Odoo, Slack, Microsoft Teams, WhatsApp, Gmail, Zapier, Make, Python and TypeScript, served as
`/assets/brand-<name>.svg` (the very drawings of `cloud/src/brandLogos.gen.ts`). Each sits on a white tile beside its name,
unfiltered and not recoloured; never "certified", "endorsed", "approved by" or "partner of". Visa and T:0 stay text
(the decision of 14 November above for Visa outside the Connections page; no T:0 mark on file). The line under the band
says each connection carries its own label (live, sandbox, testnet, a format export, or built and not yet run live) and
links the hub that gives it (docs/integrations/README.md).

## "Works with" on Home, 23 December 2026

The owner asked for a line "Works with" with the logos and names of what Purser connects to, one at a time, and for every
AI to be in it. The files are the ones recorded above (ChatGPT, Gemini, Cursor, VS Code, MCP, Moneybird, Claude, Airwallex,
Alta), each unchanged on a white tile; Visa stays text. The line says that Purser works with them and nothing more (no
partnership, no approval by them), and links to the Connections page, which says for each one whether it ran live. The three
sign-in marks (Google, Microsoft, GitHub) stand on their own "Continue with" buttons, as each provider's guidance asks.

**24 December 2026.** The owner asked for the line without the white tile and with lighter marks. The names now stand in the
page's own type. The drawings of Claude, Gemini, MCP, Moneybird, Cursor and VS Code stand before their names, 18 px, on the
page itself, unchanged. The two that are all black (MCP, Cursor) are shown in white on the dark page, because black does
not show there; no other colour is changed. ChatGPT, Airwallex, Alta and Visa are names only. The white tile stays on the
Connections page and in the band.
