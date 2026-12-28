// The "build" group's page pictures and headers (2 December 2026, owner, on the GitHub iPhone app: every page in the
// README's contents tighter and better, with badges, real architecture visuals and animation; Mermaid shows there as
// raw code). Five pages: docs/payables.md, docs/run-it.md, docs/who-does-what.md and the two clients' READMEs
// (sdk/typescript, sdk/python). Each gets the centred header of scripts/page-kit.ts (mark, title, one sentence, badges,
// jump links) and, right under it, one animated picture (dark and light) drawn here with the kit: numbered steps on a
// lit rail, the real names from the code, one short line of code each. The TypeScript client's picture is the same flow
// as its Mermaid sequence diagram (list, propose, PENDING_APPROVAL, the CFO signs SHA-256 of the exact terms in Purser
// Cloud, getProposal → APPROVED → EXECUTED; no method approves), so the phone shows a picture where it cannot draw Mermaid.
// Every figure and name drawn is in FACTS or SHOWN, which test/page-heroes-build.test.ts checks against the code.
// `npx tsx scripts/page-heroes/build.ts` writes the SVGs and puts each header and picture at the top of its page.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { posix } from "node:path";
import { C, CI_BADGE, esc, FONT, frame, eyebrow, icon, mono, MONO, badge, pageFile, pageHeader, pagePicture, type Pal, type Theme, type Tone } from "../page-kit.js";

/** The figures the pictures and badges state, each read from the code or a record by test/page-heroes-build.test.ts. */
export const FACTS = {
  /** src/ap/classify.ts DOC_KINDS. */
  docKinds: 5,
  /** src/payouts/routes.ts: SWIFT_CURRENCIES that payableCurrency accepts (two decimals). */
  payableCurrencies: 21,
  /** src/policy/batchLines.ts BATCH_MAX_LINES. */
  batchMax: 50,
  /** src/cli/health.ts: the checks npm run health prints. */
  healthChecks: 5,
  /** src/cli/relay.ts --local: the default port of the runner's own approval page. */
  localRelayPort: 4400,
  /** package.json engines.node (the root and sdk/typescript). */
  node: "^22.20.0 || >=24.5.0",
  /** docs/runs/2026-11-10-t0-journal-sandbox.md: entries posted to T:0 and read back. */
  t0Entries: 95,
  /** The operations each client calls (OPERATIONS in sdk/typescript/src/index.ts and sdk/python/purser_client). */
  clientOperations: 16,
  /** The last purser-client version published to npm by hand (docs/releasing.md, "Packages"); the badge reads npm live. */
  npmPublished: "1.6.0",
  /** sdk/python/pyproject.toml requires-python and .github/workflows/python-sdk.yml's matrix. */
  python: ["3.10", "3.14"],
} as const;

/** The names the pictures show, each checked against the code by test/page-heroes-build.test.ts. */
export const SHOWN = {
  /** src/claude/reader.ts MODELS: classify, act (read), review (note). */
  models: { classify: "claude-haiku-5-5", act: "claude-sonnet-5-5", review: "claude-opus-5-5" },
  /** src/partners/data.ts AGENT_MODELS (Kit 11's three agents). */
  kit11: { sourcing: "Haiku", support: "Sonnet", treasury: "Opus" },
  /** The payables agents' files under src/ap. */
  payablesAgents: { Reader: "src/ap/read.ts", Checker: "src/ap/checkerAgent.ts", Coder: "src/ap/coderAgent.ts", Payer: "src/ap/payerAgent.ts" },
  kinds: ["supplier_payment", "payee_add", "payment_batch"],
  ingest: "ingestDocument",
  scripts: ["test", "health", "demo:all", "relay", "passkey", "payables"],
  ts: { list: ["listInvoices", "listPayableInvoices"], propose: "proposePayment", read: "getProposal" },
  py: { list: ["list_invoices", "list_payable_invoices"], propose: "propose_payment", read: "get_proposal" },
  statuses: ["PENDING_APPROVAL", "APPROVED", "EXECUTED", "REJECTED", "EXPIRED"],
} as const;

interface Step { ic: string; title: string; lines: string[]; tone?: Tone; extra?: (c: Pal, x: number, y: number) => string; h?: number }
interface Spec { eyebrow: string; title: string; steps: Step[]; foot?: { ic: string; tone?: Tone; title: string; line: string }; note: string; label: string; compact?: boolean }

/** Numbered steps on a lit rail (as the docs-hero "ai" picture), an optional boundary card under them, one line of small print. */
function rail(theme: Theme, s: Spec): string {
  const c = C[theme];
  const X = 52, CX = 88, W = 522, GAP = s.compact ? 12 : 16, TOP = 104;
  const tSize = s.compact ? 17.5 : 19, cSize = s.compact ? 12.5 : 13.2, lineGap = s.compact ? 20 : 22;
  const hOf = (st: Step) => st.h ?? (s.compact ? 52 : 62) + st.lines.length * lineGap;
  const ys: number[] = [];
  let y = TOP;
  for (const st of s.steps) { ys.push(y); y += hOf(st) + GAP; }
  const r0 = ys[0]! + hOf(s.steps[0]!) / 2, last = s.steps.length - 1, r1 = ys[last]! + hOf(s.steps[last]!) / 2;
  const cards = s.steps.map((st, i) => {
    const yy = ys[i]!, h = hOf(st), g = st.tone === "green", col = g ? c.ok : c.accent, isz = s.compact ? 42 : 48;
    const ty = yy + (s.compact ? 32 : 38);
    return `<g filter="url(#sh)"><rect x="${CX}" y="${yy}" width="${W}" height="${h}" rx="18" fill="${c.card}" stroke="${g ? c.ok : c.line}" stroke-opacity="${g ? 0.45 : 1}" stroke-width="1.3"/></g>` +
      icon(st.ic, CX + 16, yy + (st.extra ? 16 : (h - isz) / 2), isz, st.tone ?? "blue") +
      `<text x="${CX + 78}" y="${ty}" font-family="${FONT}" font-size="${tSize}" font-weight="800" fill="${c.title}">${esc(st.title)}</text>` +
      st.lines.map((l, j) => mono(c, CX + 78, ty + 24 + j * lineGap, l, j === 0 ? col : c.sub, cSize, 600)).join("") +
      (st.extra ? st.extra(c, CX + 78, ty + 24 + st.lines.length * lineGap) : "") +
      `<circle cx="${X}" cy="${yy + h / 2}" r="15" fill="${c.card2}" stroke="${col}" stroke-width="2"/>` +
      `<text x="${X}" y="${yy + h / 2 + 5}" text-anchor="middle" font-family="${MONO}" font-size="14" font-weight="800" fill="${col}">${i + 1}</text>`;
  }).join("");
  let fy = y - GAP + 22, foot = "";
  if (s.foot) {
    const f = s.foot;
    foot = `<rect x="${CX}" y="${fy}" width="${W}" height="58" rx="16" fill="${f.tone === "red" ? c.badSoft : c.card}" stroke="${f.tone === "red" ? c.bad : c.line}" stroke-opacity="${f.tone === "red" ? 0.5 : 1}"/>
${icon(f.ic, CX + 14, fy + 11, 36, f.tone ?? "blue")}
<text x="${CX + 64}" y="${fy + 25}" font-family="${FONT}" font-size="15" font-weight="800" fill="${c.title}">${esc(f.title)}</text>
${mono(c, CX + 64, fy + 45, f.line, c.sub, 12.5, 500)}`;
    fy += 58 + 34;
  } else fy += 12;
  const body = `
${eyebrow(c, s.eyebrow, s.title)}
<ellipse class="halo" cx="330" cy="${(r0 + r1) / 2}" rx="320" ry="${Math.round((r1 - r0) / 2 + 60)}" fill="url(#h)"/>
<path d="M${X} ${r0} V${r1}" stroke="url(#rl)" stroke-width="2.4" opacity=".35"/>
<path class="rail" d="M${X} ${r0} V${r1}" stroke="url(#rl)" stroke-width="2.4"/>
<circle class="pkt" r="5.5" fill="${c.ok}" style="offset-path:path('M${X} ${r0} V${r1}')"/>
${cards}
${foot}
<text x="30" y="${fy}" font-family="${FONT}" font-size="13" fill="${c.sub}">${esc(s.note)}</text>`;
  return frame(c, 640, fy + 24, s.label, body);
}

const M = SHOWN.models, word = (id: string) => id.split("-")[1]![0]!.toUpperCase() + id.split("-")[1]!.slice(1);

/** docs/payables.md: an invoice's eight steps, from the PDF in to the books. */
export function payablesSvg(theme: Theme): string {
  return rail(theme, {
    eyebrow: "PAYABLES · src/ap", title: "From a PDF to paid and booked", compact: true,
    steps: [
      { ic: "doc", title: "In: upload, a folder or an e-mail", lines: [`${SHOWN.ingest}() · kept by its sha256`] },
      { ic: "ai", title: `What is it? Claude ${word(M.classify)} labels it`, lines: [`one of ${FACTS.docKinds}: invoice · credit_note · receipt …`] },
      { ic: "ai", title: `Read: Claude ${word(M.act)}, held to the parser`, lines: ["number, total and IBAN must agree"] },
      { ic: "shield", title: "Checked in code", lines: ["duplicate · fraud · IBAN checksum · totals"] },
      { ic: "chat", title: `A note: Claude ${word(M.review)}, advisory only`, lines: ["never changes a status"] },
      { ic: "plug", title: "A new supplier: verified, then Face ID", lines: [`${SHOWN.kinds[1]} → added at Airwallex`] },
      { ic: "face", title: "Paid after the CFO's Face ID", lines: [`${SHOWN.kinds[0]} · exact terms · transfer PAID`], tone: "green" },
      { ic: "book", title: "Booked", lines: ["debits = credits, in every currency"], tone: "green" },
    ],
    foot: { ic: "lock", tone: "green", title: `One Face ID for up to ${FACTS.batchMax} invoices`, line: `${SHOWN.kinds[2]} · each line keeps its own hash` },
    note: `${FACTS.payableCurrencies} currencies paid · test money only (Airwallex sandbox)`,
    label: `From a PDF to paid and booked, in eight steps: 1, in by upload, a folder or an e-mail (${SHOWN.ingest}, kept by its sha256); 2, Claude ${word(M.classify)} labels it, one of ${FACTS.docKinds} kinds; 3, Claude ${word(M.act)} reads it, used only when the number, total and IBAN agree with the parser; 4, checked in code for duplicates, fraud, the IBAN checksum and the totals; 5, Claude ${word(M.review)} writes an advisory note that never changes a status; 6, a new supplier is verified and approved with Face ID (${SHOWN.kinds[1]}); 7, paid after the CFO's Face ID on the exact terms (${SHOWN.kinds[0]}); 8, booked, debits equal to credits in every currency. One Face ID covers up to ${FACTS.batchMax} invoices (${SHOWN.kinds[2]}). ${FACTS.payableCurrencies} currencies; test money only.`,
  });
}

/** docs/run-it.md: from a clone to the whole story, live. */
export function runItSvg(theme: Theme): string {
  return rail(theme, {
    eyebrow: "RUN IT · NODE 22.20+ · SANDBOX + TESTNET", title: "The whole story, on your machine",
    steps: [
      { ic: "api", title: "Install", lines: ["npm install"] },
      { ic: "lock", title: "Your keys, in .env (never committed)", lines: ["cp .env.example .env"] },
      { ic: "shield", title: "Unit and contract tests, no network", lines: ["npm test"] },
      { ic: "plug", title: `${FACTS.healthChecks} health checks`, lines: ["npm run health", "Alta · x402 · Airwallex · Claude key"] },
      { ic: "bolt", title: "The whole story, live", lines: ["npm run demo:all", "pauses at each approval"] },
      { ic: "face", title: "You approve each pause", lines: ["Face ID or Touch ID, and nothing else", `npm run relay → localhost:${FACTS.localRelayPort}, or your phone`], tone: "green" },
    ],
    foot: { ic: "lock", title: "Keys outside this repository", line: "KIT11_KEYS_DIR · a new KIT11_DB for a fresh world" },
    note: "Airwallex sandbox · Alta testnet · test money only",
    label: `Run the whole story on your machine in six steps: 1, npm install; 2, copy .env.example to .env with your keys, never committed; 3, npm test, unit and contract tests with no network; 4, npm run health, ${FACTS.healthChecks} checks of Alta, the x402 facilitator, the Airwallex sandbox and the Claude key; 5, npm run demo:all, the whole story live, pausing at each approval; 6, you approve each pause with a passkey (Face ID or Touch ID) on the runner's approval page (npm run relay, localhost:${FACTS.localRelayPort} or your phone); nothing typed approves. Keys go to KIT11_KEYS_DIR outside the repository. Airwallex sandbox, Alta testnet, test money only.`,
  });
}

/** docs/who-does-what.md: the agents propose, Purser checks in code, the CFO signs, the rails move test money. */
export function whoSvg(theme: Theme): string {
  const k = SHOWN.kit11;
  const rails: [string, string, string][] = [["Airwallex", "sandbox", "cards · FX · payouts"], ["Alta", "testnet", "mandates · x402"], ["Visa via Airi", "sandbox", "a card for one purchase"], ["T:0", "sandbox", `${FACTS.t0Entries} entries, read back`], ["Cloudflare", "", "Workers · Durable Objects: the relay, the site, Purser Cloud"]];
  const chips = (c: Pal, x: number, y: number) => rails.map(([name, tag, what], i) => {
    const wide = i === 4, cw = wide ? 422 : 205, cx = wide ? x : x + (i % 2) * 217, cy = y - 6 + Math.floor(i / 2) * 60;
    return `<rect x="${cx}" y="${cy}" width="${cw}" height="50" rx="12" fill="${c.chip}" stroke="${c.chipLine}"/>` +
      `<text x="${cx + 12}" y="${cy + 21}" font-family="${FONT}" font-size="14" font-weight="800" fill="${c.title}">${esc(name)}` +
      (tag ? `<tspan font-family="${MONO}" font-size="11" font-weight="600" fill="${c.accent}" dx="8">${tag}</tspan>` : "") + `</text>` +
      mono(c, cx + 12, cy + 39, what, c.sub, 11.2, 500);
  }).join("");
  return rail(theme, {
    eyebrow: "WHO DOES WHAT", title: "Agents propose, code checks, the CFO signs",
    steps: [
      { ic: "ai", title: "Claude agents propose", lines: [`Sourcing ${k.sourcing} · Support ${k.support} · Treasury ${k.treasury}`, `${Object.keys(SHOWN.payablesAgents).join(" · ")} (payables)`] },
      { ic: "shield", title: "Purser checks, in code", lines: ["policy · limits · four eyes · audit log · books", "built by one maintainer, Claude as the developer"] },
      { ic: "face", title: "The CFO signs with Face ID", lines: ["passkey (WebAuthn) over SHA-256 of the exact terms"], tone: "green" },
      { ic: "bank", title: "The rails move test money", lines: [], tone: "green", h: 236, extra: chips },
    ],
    note: "Named as the services Purser calls; no endorsement implied",
    label: `Who does what, in four layers: 1, Claude agents propose: Kit 11's Sourcing on Claude ${k.sourcing}, Support on Claude ${k.support}, Treasury on Claude ${k.treasury}, and the payables agents (${Object.keys(SHOWN.payablesAgents).join(", ")}); 2, Purser checks in code: the policy, limits, four eyes, the audit log and the books, built by Max Geurtsen with Claude as the developer; 3, the CFO signs the SHA-256 of the exact terms with a passkey, Face ID; 4, the rails move test money: Airwallex sandbox (cards, FX, payouts), Alta testnet (mandates, x402), Visa via Airi sandbox (a card for one purchase), T:0 sandbox (${FACTS.t0Entries} journal entries, read back) and Cloudflare (Workers and Durable Objects). No endorsement implied.`,
  });
}

/** sdk/typescript and sdk/python: the Mermaid sequence as steps: list, propose, the CFO signs, read the status; no method approves. */
export function sdkSvg(theme: Theme, lang: "ts" | "py"): string {
  const n = SHOWN[lang], L = lang === "ts" ? "TYPESCRIPT" : "PYTHON";
  return rail(theme, {
    eyebrow: `purser-client · ${L}`, title: "Read, propose, then the CFO decides",
    steps: [
      { ic: "api", title: "Your code lists invoices", lines: [`${n.list[0]}() / ${n.list[1]}()`, "read scope → invoices"] },
      { ic: "ai", title: "Your code proposes a payment", lines: [`${n.propose}(id)`, "propose scope → PENDING_APPROVAL, terms_sha256"] },
      { ic: "face", title: "The CFO signs in Purser Cloud", lines: ["passkey over SHA-256 of the exact terms"], tone: "green" },
      { ic: "api", title: "Your code reads the status", lines: [`${n.read}(id)`, "APPROVED → EXECUTED (or REJECTED, EXPIRED)"], tone: "green" },
    ],
    foot: { ic: "lock", tone: "red", title: "No method approves", line: "the API refuses every key there · test money only" },
    note: `${FACTS.clientOperations} operations of openapi/purser.yaml, under their operationIds`,
    label: `Purser's ${lang === "ts" ? "TypeScript" : "Python"} client in four steps: 1, your code lists invoices with ${n.list[0]} or ${n.list[1]} (read scope); 2, it proposes a payment with ${n.propose}, and the proposal is PENDING_APPROVAL with its terms_sha256; 3, the CFO signs the SHA-256 of the exact terms with a passkey in Purser Cloud; 4, your code reads the status with ${n.read}: APPROVED, then EXECUTED, or REJECTED or EXPIRED. No method approves; the API refuses every key there. Test money only.`,
  });
}

/** Each page: its slug, title (the page's own H1), sentence, badges, jump links and the picture's alt text. */
export const PAGES = [
  {
    page: "docs/payables.md", slug: "payables", title: "Payables: the invoice inbox", draw: payablesSvg,
    sentence: "Supplier invoices in as PDFs: read, checked in code, paid after the CFO's Face ID and booked, every step in the audit log.",
    badges: [
      CI_BADGE,
      badge("models", "Haiku · Sonnet · Opus", "5996f9", "Models: Claude Haiku labels, Sonnet reads, Opus writes the note", "#what-happens-to-an-invoice"),
      badge("currencies", `${FACTS.payableCurrencies} paid`, "0ea5e9", `${FACTS.payableCurrencies} currencies paid`, "#paying-suppliers-abroad"),
      badge("batch", `up to ${FACTS.batchMax} per Face ID`, "10b981", `Up to ${FACTS.batchMax} invoices per Face ID`, "#one-face-id-for-many-invoices-batch"),
      badge("money", "test only", "d97706", "Money: test only, the Airwallex sandbox", "#what-is-real-what-is-not-in-v1"),
    ],
    jumps: [["Run it", "#run-it"], ["An invoice's steps", "#what-happens-to-an-invoice"], ["Abroad", "#paying-suppliers-abroad"], ["Needs a person", "#what-still-needs-a-person"], ["Batch", "#one-face-id-for-many-invoices-batch"], ["Real or not", "#what-is-real-what-is-not-in-v1"]],
    alt: "From a PDF to paid and booked in eight steps: in, labelled by Claude Haiku, read by Claude Sonnet and held to the parser, checked in code, a note by Claude Opus, a new supplier verified, paid after the CFO's Face ID, booked; one Face ID for up to 50 invoices (animated)",
  },
  {
    page: "docs/run-it.md", slug: "run-it", title: "Run it", draw: runItSvg,
    sentence: "The whole story on your own machine: install, test, check the outside systems, run it live and approve each pause.",
    badges: [
      CI_BADGE,
      badge("node", "22.20+ or 24.5+", "5996f9", `Node ${FACTS.node}`, "#requirements"),
      badge("health checks", String(FACTS.healthChecks), "0ea5e9", `${FACTS.healthChecks} health checks`, "#the-whole-story"),
      badge("approvals", "passkey only", "10b981", "Only a passkey approves", "#approve-when-it-pauses"),
      badge("money", "test only", "d97706", "Money: test only, Airwallex sandbox and Alta testnet", "#requirements"),
    ],
    jumps: [["Requirements", "#requirements"], ["The whole story", "#the-whole-story"], ["Approve", "#approve-when-it-pauses"], ["Step by step", "#step-by-step"], ["Keys", "#keys"]],
    alt: "Run the whole story in six steps: npm install, your keys in .env, npm test, npm run health with five checks, npm run demo:all, and you approve each pause with a passkey, Face ID or Touch ID (animated)",
  },
  {
    page: "docs/who-does-what.md", slug: "who-does-what", title: "Who does what", draw: whoSvg,
    sentence: "Claude's agents propose, Purser's code checks, only the CFO's passkey approves, and sandbox and testnet rails move the money.",
    badges: [
      CI_BADGE,
      badge("Claude", "Haiku · Sonnet · Opus", "5996f9", "Claude: Haiku, Sonnet and Opus", "#claude-by-anthropic"),
      badge("approve", "the CFO's passkey only", "15803d", "Approve: the CFO's passkey only", "#face-id-and-passkeys"),
      badge("T:0", `${FACTS.t0Entries} entries, read back`, "0ea5e9", `T:0: ${FACTS.t0Entries} journal entries, read back`, "runs/2026-11-10-t0-journal-sandbox.md"),
      badge("money", "test only", "d97706", "Money: test only, sandbox and testnet", "#the-rails"),
      badge("endorsement", "none implied", "6b7280", "No endorsement implied", "assets/logos/SOURCES.md"),
    ],
    jumps: [["Built by", "#built-by"], ["The rails", "#the-rails"], ["Claude", "#claude-by-anthropic"], ["Face ID", "#face-id-and-passkeys"], ["Cloudflare", "#cloudflare"]],
    alt: "Who does what, in four layers: Claude agents propose, Purser checks in code, the CFO signs the exact terms with Face ID, and the rails move test money: Airwallex, Alta, Visa via Airi, T:0 and Cloudflare (animated)",
  },
  {
    page: "sdk/typescript/README.md", slug: "sdk-typescript", title: "Purser TypeScript client", draw: (t: Theme) => sdkSvg(t, "ts"),
    sentence: "List invoices, propose a payment and read its status from TypeScript; no dependencies, and no method approves.",
    badges: [
      CI_BADGE,
      "[![purser-client on npm, read from npm](https://img.shields.io/npm/v/purser-client?style=flat-square&labelColor=0b1c2c&color=007f78&label=npm%20purser-client)](https://www.npmjs.com/package/purser-client)",
      badge("dependencies", "none", "10b981", "Dependencies: none", "package.json"),
      badge("operations", `${FACTS.clientOperations} of openapi/purser.yaml`, "5996f9", `${FACTS.clientOperations} operations of openapi/purser.yaml`, "../../openapi/purser.yaml"),
      badge("approve", "no method", "f43f5e", "Approve: no method; only the CFO's passkey", "#it-cannot-approve"),
      badge("money", "test only", "d97706", "Money: test only", "#it-cannot-approve"),
    ],
    jumps: [["Install", "#install"], ["Quickstart", "#quickstart"], ["Agent frameworks", "#use-with-agent-frameworks"], ["It cannot approve", "#it-cannot-approve"], ["Notes", "#notes"]],
    alt: "Purser's TypeScript client in four steps: listInvoices, proposePayment to PENDING_APPROVAL with terms_sha256, the CFO signs the SHA-256 of the exact terms in Purser Cloud, getProposal to APPROVED and EXECUTED; no method approves (animated)",
  },
  {
    page: "sdk/python/README.md", slug: "sdk-python", title: "Purser Python client", draw: (t: Theme) => sdkSvg(t, "py"),
    sentence: "List invoices, propose a payment and read its status from Python; standard library only, and no method approves.",
    badges: [
      "[![python-sdk](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/python-sdk.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/python-sdk.yml?query=branch%3Amain)",
      badge("python", `${FACTS.python[0]} – ${FACTS.python[1]}`, "3776ab", `Python ${FACTS.python[0]} to ${FACTS.python[1]}`, "pyproject.toml"),
      badge("dependencies", "standard library only", "10b981", "Dependencies: standard library only", "pyproject.toml"),
      badge("PyPI", "not published yet", "6b7280", "PyPI: not published yet", "../../docs/releasing.md#packages"),
      badge("approve", "no method", "f43f5e", "Approve: no method; only the CFO's passkey", "#it-cannot-approve"),
      badge("money", "test only", "d97706", "Money: test only", "#it-cannot-approve"),
    ],
    jumps: [["Install", "#install"], ["Quickstart", "#quickstart"], ["It cannot approve", "#it-cannot-approve"], ["Notes", "#notes"]],
    alt: "Purser's Python client in four steps: list_invoices, propose_payment to PENDING_APPROVAL with terms_sha256, the CFO signs the SHA-256 of the exact terms in Purser Cloud, get_proposal to APPROVED and EXECUTED; no method approves (animated)",
  },
] as const;

/** Where each page shows its picture: on the line two below this one (the header's last line, then a blank line). */
export const AFTER = "</div>";

export function svgs(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of PAGES) for (const t of ["dark", "light"] as const) out[pageFile(p.slug, t)] = p.draw(t);
  return out;
}

/** A page's top: its header, then its picture. */
export function pageTop(p: (typeof PAGES)[number]): string {
  return `${pageHeader(p.page, p.title, p.sentence, p.badges, p.jumps as unknown as [string, string][])}\n\n${pagePicture(p.slug, posix.dirname(p.page), p.alt)}`;
}

/** A page with its top put in place of what it opened with: a centred header (and the picture under it), or its title line. */
export function withTop(md: string, p: (typeof PAGES)[number]): string {
  let rest: string;
  if (md.startsWith('<div align="center">')) {
    rest = md.slice(md.indexOf(`\n${AFTER}\n`) + AFTER.length + 2).replace(/^\n*<picture>[^\n]*\n/, "");
  } else {
    if (!md.startsWith(`# ${p.title}\n`)) throw new Error(`${p.page} does not open with "# ${p.title}"`);
    rest = md.slice(md.indexOf("\n") + 1);
  }
  return `${pageTop(p)}\n\n${rest.replace(/^\n+/, "")}`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  mkdirSync("docs/assets/pages", { recursive: true });
  for (const [f, s] of Object.entries(svgs())) writeFileSync(f, s);
  for (const p of PAGES) writeFileSync(p.page, withTop(readFileSync(p.page, "utf8"), p));
}
