// Ask Purser's page (/ask) and its button (/ask/button.js); redesigned 21 Nov as an agent's panel. The page is the
// chat: a header with Ask Purser's mark and whether Claude answers here, a short welcome with at most three suggestions
// (gone after the first question), the conversation (each answer with the reads the agent made, "Read invoices · 12
// rows", its citations as chips and how it was answered), and a composer with a paperclip and a drop zone for one file.
// It streams POST /v1/ask and draws every value as text (textContent, DOM nodes), never as markup: no answer, file name
// or source title can ever become HTML. One script and one style under the page's nonce; no inline handler, no other
// origin. /ask?embed=1 is the same chat without the site's header, for the button's panel (frame-ancestors 'self').
// The button is a module any page of this origin (or of the site, which passes /ask through, worker/src/tryEngine.ts)
// includes with <script type="module" src="/ask/button.js" nonce="…">: a floating "Ask Purser" button that opens the
// chat in a dialog (a same-origin frame), closed with Escape or its close button, focus returned to the button.
import { elsewhere, named } from "../aiReader.js";
import { escapeHtml as esc } from "../../../src/lib/escapeHtml.js";
import { header, TOKENS } from "../../../src/redesign/ui.js";
import { ICON_LINKS } from "../brand.js";
import { SITE_ORIGIN } from "../siteHeader.js";
import { SITE_HEADER_CSS, SITE_HEADER_LINKS } from "../siteHeader.js";
import { ATTACH_MAX_BYTES, ATTACH_TYPES } from "./attach.js";
import { ASK_COPY, LINK_HOSTS, linkAllowed, QUESTION_MAX } from "./core.js";
import { BRAND_LOGOS } from "../brandLogos.gen.js";
import { AIRWALLEX_LOGO_SRC } from "../../../src/ui/builtOn.js";
import { ASK_CONTEXT_KINDS, ASK_NAV, CONTEXT_ID, OPEN_APPROVAL, OPEN_APPROVAL_LABEL, approvalHash, contextJs, contextLabel, parseContext, ownQuestions, quickActions, type AskContext } from "./context.js";
import { askGeoHead } from "../geo.js";
import { EXTRAS_CSS, EXTRAS_JS, PAGE_CLEAN_CSS, PANEL_FRAME_CSS, PANEL_LOOK_CSS } from "./extras.js";
import { ASK_CONNECTIONS_NL, ASK_CONTEXT_NL, ASK_PAGE_COPY_NL, ASK_READS_NL, ASK_SKILLS_NL } from "./pageNl.js";

export const ASK_PATH = "/ask";
export const ASK_BUTTON_PATH = "/ask/button.js";

/** Every word of the page (tests and the browser check read them). */
export const ASK_PAGE_COPY = {
  title: "Ask Purser",
  lede: "A read-only finance copilot: it answers from Purser's docs and the demo company's records, citing each source.",
  statusLive: "Claude · live",
  // 26 Nov (Max: "Claude-like: clean, calm"): the honesty lines kept in meaning, shorter: docs-only mode, nothing stored,
  // answers can be wrong, demo data, read-only, test money.
  statusDocs: "Docs only · live AI off here",
  helloHead: "Your read-only finance copilot",
  helloText: "Ask about Purser, or about the demo company's invoices, payments and books.",
  scope: "Read-only · test money · cites sources",
  privacy: "Read-only · test money · nothing stored by Purser · can be wrong",
  // 30 Nov (compliance review): where a question goes when Claude answers it (ENGINE_CLAUDE on; ./attach.ts sends a file
  // with it), said under the input whenever the live AI is on; src/compliance/gdpr.ts R11 records it.
  aiNotice: "Your question and any file are sent to Anthropic (Claude) in the United States to answer it; do not upload real personal data or real invoices.",
  // 21 Dec 2026 (EU AI Act Art. 50(1)): whenever the live AI is on, the first thing under the input, before any
  // question: the person is chatting with an AI, in those words, not only "Claude · live".
  /** Inside a company: what goes to Claude there, true whether the company has it on or off (../pilotReads.ts companyClaudeOff). */
  ownNotice: "If Claude is on for your company, your question and the records needed to answer it go to Claude (Anthropic) in the United States. If it is off, Purser's code answers and nothing is sent.",
  aiWho: "You are chatting with an AI (Claude, made by Anthropic), not a person. Its answers can be wrong; it cannot approve or pay.",
  placeholder: "Ask about Purser or the demo books",
  label: "Your question",
  send: "Ask",
  sending: "Answering…",
  thinking: "Thinking…",
  newChat: "New chat",
  close: "Close Ask Purser",
  full: "Open in a new tab",
  suggestionsHead: "Suggestions",
  you: "You",
  purser: "Ask Purser",
  sources: "Sources",
  related: "Related in the docs",
  attach: "Attach a file",
  attachHint: "PDF, CSV, text or a picture, up to 5 MB",
  drop: "Drop the file to attach it",
  removeFile: "Remove the file",
  fileTooBig: "That file is larger than 5 MB.",
  fileType: "That kind of file can't be attached: a PDF, a CSV or text file, or a PNG, JPEG, WebP or GIF picture.",
  fileRead: "That file could not be read.",
  live: "Answered by Claude (Haiku) from Purser's docs and the demo company's records. Each claim links to its source.",
  docs: "Answered from Purser's docs without AI.",
  records: "Read by Purser's code from the demo company's records, without AI.",
  refused: "Answered by Purser's own code.",
  demo: "demo data",
  error: "The answer could not be fetched. Check your connection and ask again.",
  counter: "characters left",
  testMoney: ASK_COPY.testMoney,
  helpHead: "How can Purser help today?",
  helpLine: "Ask about invoices, approvals, policy or evidence.",
  canRead: "I can work with",
  nav: "Ask Purser",
  navInvoices: "Invoices",
  navPayments: "Payments",
  navApprovals: "Approvals",
  navEvidence: "Evidence",
  convos: "Conversations",
  convosKept: "Kept in this browser only",
  convosEmpty: "Your questions appear here.",
  company: "Northwind Outdoor",
  companyDemo: "Demo company: made-up data from a simulated month, no real money.",
  companySignIn: "Sign in to your company",
  menu: "Menu",
  review: "Review",
  reviewApprove: "Review and approve",
  showChecks: "Show the checks",
  viewEvidence: "View evidence",
  detail: "Invoice",
  detailClose: "Close the invoice",
  due: "Due",
  payee: "Payee",
  account: "Account",
  method: "Method",
  methodDemo: "Simulated bank (demo company)",
  verification: "Verification",
  evidence: "Evidence",
  approve: "Approve with Face ID",
  approveNote: "Opens the invoice in Purser Cloud, where only the CFO signs with a passkey. Ask Purser never approves, pays or writes.",
  kbd: "⌘K",
  actionsLabel: "Actions",
  steps: { read: "Read", check: "Check", approve: "Approve", pay: "Pay" },
  stepSub: { readCode: "By Purser's code", readAgent: "By AI", check: "Policy & risk", checkFlag: "Flagged for a person", approveNow: "Your sign-off", approveDone: "Approved", approveBlocked: "Not reached", pay: "Simulated bank", payDone: "Paid" },
  vRead: "Read", vCheck: "Checked (policy & risk)", vCheckFlag: "Checked: flagged", vApprove: "CFO approval (Face ID)", vApproveNow: "Requires the CFO's signature", vPay: "Execute payment",
  evInvoice: "The invoice and its audit trail, in Purser Cloud",
  evPolicy: "How the CFO's policy decides",
  evSigned: "Signed terms and the one-cent check",
  evRail: "Payments on the rails (sandbox records)",
  evVerify: "Verify it yourself",
  readNote: "Demo company data, made up · read only",
  recent: "Sources in this chat",
  recentEmpty: "The sources an answer cites appear here.",
  dropHere: "Attach an invoice or a CSV",
  viewing: "Viewing",
  demoCompany: "demo data",
  // 22 Dec 2026 (the pilot walk): in a company the panel asks that company's own Ask (POST /v1/ask/company), never the demo's.
  ownCompany: "your company",
  ownLine: "I read your company's records. I can't pay or approve.",
  ownStatus: "Reads your company only",
  ownAsk: "Ask about your invoices",
  ownRecords: "Read from your company's records by Purser's code, without AI.",
  ownLive: "Answered by {model} from your company's records. Check it against the page it names.",
  ownOpen: "What waits for a signature",
  quick: "Quick actions",
  fab: "Ask Purser",
  // 21 Nov (Max: "jury mode, so a jury can ask something"): the floating panel's empty state for a visitor, a juror or a
  // guest in the demo company; a person signed in to their own company keeps the four console actions (ASK_ACTIONS).
  // 21 Nov (Max: "the agent still looks like 2022 design: Claude-modern, enterprise, clean"): a soft greeting and one
  // muted line, the honesty kept (read-only, test money, cited).
  // 26 Nov (Max: "a real agent with integrations, skills and the logos of its connections; not a 2022 chatbot, not
  // crazy"): the panel opens on what the agent can do (its skills, each one of its real read-only tools) and what it
  // reads from (its connections, each labelled as it is: sandbox, testnet, demo books); it says plainly it cannot pay.
  juryHead: "What I can do",
  juryLine: "I read Purser's docs and the demo company's books and cite each source. I can't approve or pay.",
  reads: "Reads from",
  forPage: "For this page",
  steps2: "Agent steps",
  approveIn: "Approve in Purser Cloud",
  openIn: "Open in Purser Cloud",
  // 26 Nov (Max: "and also have a terminal"): the agent's own tool calls in this chat, as it made them, read only.
  term: "Terminal",
  termLabel: "Terminal: the agent's tool calls in this chat",
  termHead: "purser · read-only · this chat",
  termEmpty: "No tool calls yet. Each read the agent makes in this chat shows here, as it ran.",
  copy: "Copy",
  copied: "Copied",
} as const;

/** The page's words in either language: English (ASK_PAGE_COPY) or Dutch (./pageNl.ts, every key of the English). */
type AskCopy = { readonly [K in keyof typeof ASK_PAGE_COPY]: (typeof ASK_PAGE_COPY)[K] extends string ? string : { readonly [J in keyof (typeof ASK_PAGE_COPY)[K]]: string } };
const COPY: Record<"en" | "nl", AskCopy> = { en: ASK_PAGE_COPY, nl: ASK_PAGE_COPY_NL satisfies AskCopy };
type Lang = "en" | "nl";

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

// ---- Ask Purser's mark: Purser's feather on its ink square, with a small spark for "ask" ----

type El = [tag: string, attrs: Record<string, string>];
/** The mark on a 32 grid, as elements: drawn as markup on the page and as DOM by the button (one source for both). */
export const ASK_MARK: El[] = [
  // 21 Nov (Max: "the company's own Purser logo, the same mark as in the site header, in a rounded tile"): the feather on
  // the header's tile, in the theme's mark colours (classes, so the page's CSP needs no style attribute).
  ["rect", { class: "mk-bg", width: "32", height: "32", rx: "9", fill: "#000000" }],
  ...[
    "M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z", "M16 8 2 22", "M17.5 15H9M20.2 10.5h-6.7",
  ].map((d): El => ["path", { class: "mk-ink", d, transform: "translate(5.6 5.6) scale(.86)", fill: "none", stroke: "#ffffff", "stroke-width": "2.2", "stroke-linecap": "round", "stroke-linejoin": "round" }]),
];
/** The mark's colours from the theme (the site header's --mk-bg and --mk-ink), on every page that draws it. */
export const ASK_MARK_CSS = ".mk-bg{fill:var(--mk-bg,#000)}.mk-ink{stroke:var(--mk-ink,#fff)}";
const svgOf = (els: El[], size: number, viewBox: string, cls = "") =>
  `<svg${cls ? ` class="${cls}"` : ""} width="${size}" height="${size}" viewBox="${viewBox}" aria-hidden="true" focusable="false">${els.map(([t, a]) => `<${t} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("")}</svg>`;
export const askMarkSvg = (size = 32, cls = "") => svgOf(ASK_MARK, size, "0 0 32 32", cls);

/** Small line icons (24 grid, stroke currentColor). */
const ICON: Record<string, string[]> = {
  plus: ["M12 5v14", "M5 12h14"],
  out: ["M15 3h6v6", "M10 14 21 3", "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"],
  x: ["M18 6 6 18", "M6 6l12 12"],
  clip: ["m21.4 11.1-9.2 9.2a6 6 0 0 1-8.5-8.5l8.6-8.6a4 4 0 0 1 5.7 5.7l-8.6 8.6a2 2 0 0 1-2.8-2.8l8.5-8.5"],
  up: ["M12 19V5", "m5 12 7-7 7 7"],
  file: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6"],
  docs: ["M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"],
  swap: ["M8 3 4 7l4 4", "M4 7h16", "m16 21 4-4-4-4", "M20 17H4"],
  books: ["M3 3v18h18", "M7 16l4-4 3 3 5-6"],
  wallet: ["M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1", "M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"],
  clock: ["M12 6v6l4 2", "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z"],
  shield: ["M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"],
  bot: ["M12 8V4H8", "M4 8h16v12H4z", "M2 14h2", "M20 14h2", "M15 13v2", "M9 13v2"],
  trail: ["M3 12h4l3-9 4 18 3-9h4"],
  chain: ["M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71", "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"],
  upload: ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "m17 8-5-5-5 5", "M12 3v12"],
  chat: ["M7.9 20A9 9 0 1 0 4 16.1L2 22Z"],
  check: ["M21.8 10A10 10 0 1 1 17 3.3", "m9 11 3 3L22 4"],
  layers: ["m12.8 2.2a2 2 0 0 0-1.6 0L2.6 6.1a1 1 0 0 0 0 1.8l8.6 3.9a2 2 0 0 0 1.6 0l8.6-3.9a1 1 0 0 0 0-1.8Z", "m2 12 8.6 3.9a2 2 0 0 0 1.6 0L21 12", "m2 17 8.6 3.9a2 2 0 0 0 1.6 0L21 17"],
  face: ["M3 7V5a2 2 0 0 1 2-2h2", "M17 3h2a2 2 0 0 1 2 2v2", "M21 17v2a2 2 0 0 1-2 2h-2", "M7 21H5a2 2 0 0 1-2-2v-2", "M8 14s1.5 2 4 2 4-2 4-2", "M9 9h.01", "M15 9h.01"],
  menu: ["M4 6h16", "M4 12h16", "M4 18h16"],
  spark: ["M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.13-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.13a.5.5 0 0 1 .96 0L14.06 8.5A2 2 0 0 0 15.5 9.94l6.13 1.58a.5.5 0 0 1 0 .96L15.5 14.06a2 2 0 0 0-1.44 1.44l-1.58 6.13a.5.5 0 0 1-.96 0z"],
  eye: ["M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0", "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"],
  down: ["m6 9 6 6 6-6"],
  ext: ["M15 3h6v6", "M10 14 21 3", "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"],
  // Purser's feather alone (the mark's strokes without its tile), monochrome in currentColor (21 Nov, Max: "Claude-modern").
  feather: ["M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z", "M16 8 2 22", "M17.5 15H9M20.2 10.5h-6.7"],
  arrow: ["M5 12h14", "m12 5 7 7-7 7"],
  term: ["m4 17 6-6-6-6", "M12 19h8"],
};
/** The empty state's four actions (21 Nov, Max's mockups): each asks one question the agent answers from its reads. */
export const ASK_ACTIONS: { icon: string; label: string; q: string }[] = [
  { icon: "file", label: "Which invoices wait for the CFO?", q: "Which invoices wait for the CFO's Face ID?" },
  { icon: "check", label: "Check an invoice against policy", q: "How is an invoice checked against the CFO's policy?" },
  { icon: "layers", label: "Show invoice evidence", q: "What evidence does Purser keep for a paid invoice?" },
  { icon: "spark", label: "Explain a policy or approval rule", q: "When may an agent pay alone, and when must the CFO approve?" },
];
/**
 * The floating panel's questions for a visitor or a juror (21 Nov, Max: "jury mode"), each answerable from the knowledge
 * pack (test/cloud-ask.test.ts checks that retrieval finds passages on it). Asked as written. 26 Nov (Max: "at most 3
 * suggestions, only on the empty state"): three, without icons.
 */
export const ASK_JURY: { q: string }[] = [
  { q: "What does Purser do, in 30 seconds?" },
  { q: "What is live and what is simulated?" },
  { q: "How does the CFO's Face ID approval work?" },
];
/**
 * The agent's skills (26 Nov, Max: "skills"): each one of its read-only tools (./tools.ts ASK_TOOLS), named, with one
 * line on what it does and the question that starts it. The last asks the docs (search_docs), as jury mode did.
 */
export const ASK_SKILLS: { icon: string; name: string; line: string; tool: string; q: string; tone: string }[] = [
  { icon: "clock", name: "Waiting for the CFO", line: "What needs Face ID, and why", tool: "pending_approvals", q: "Which invoices wait for the CFO's Face ID?", tone: "warn" },
  { icon: "file", name: "Invoices and checks", line: "Each invoice and what was checked", tool: "list_invoices", q: "Show the open invoices and the checks on each.", tone: "sky" },
  { icon: "trail", name: "Explain a payment", line: "Who allowed it, under which rule", tool: "explain_payment", q: "Explain the most recent payment: who allowed it, and under which rule?", tone: "accent" },
  { icon: "bot", name: "The agents", line: "Each agent's job, limits and decisions", tool: "agents", q: "Which agents does the demo company have, what may each one do, and what did they decide last?", tone: "g0" },
  { icon: "wallet", name: "Cash position", line: "Cash now and the weeks ahead", tool: "cash_position", q: "What is the cash position, and how does it look over the next weeks?", tone: "ok" },
  { icon: "docs", name: "New in v1.5.0", line: "Entities, negotiation, cash and FX, compliance", tool: "search_docs", q: "What is new in Purser v1.5.0: entities, the emergency stop, agent negotiation, cash and FX, receivables and compliance evidence?", tone: "g1" },
];
/**
 * What the agent reads from, as a strip in the panel's header: each connection with its mark (the logos the console's
 * Connections page already ships, ../brandLogos.gen.ts, drawn as a mask in the text's colour) and what it is, honestly:
 * Claude answers (live or off); the Airwallex sandbox, Visa through Airwallex's Airi sandbox and Alta's testnet are the
 * recorded runs it reads (run_records); T:0 is the demo company's books. Read only, every one.
 */
export const ASK_CONNECTIONS: { key: string; name: string; what: string }[] = [
  { key: "claude", name: "Claude", what: "answers the questions" },
  { key: "airwallex", name: "Airwallex", what: "sandbox runs, read only" },
  { key: "visa", name: "Visa via Airi", what: "sandbox runs, read only" },
  { key: "alta", name: "Alta", what: "testnet runs, read only" },
  { key: "t0", name: "T:0", what: "the demo company's books, read only" },
];
const MASKS: Record<string, string> = { claude: BRAND_LOGOS.claude!.uri, visa: BRAND_LOGOS.visa!.uri, alta: BRAND_LOGOS.alta!.uri, airwallex: AIRWALLEX_LOGO_SRC };
/** Each mark as a mask (the page's policy allows images from data: and this origin). */
const MASK_CSS = Object.entries(MASKS).map(([k, u]) => `.cx .m-${k}{-webkit-mask-image:url("${u}");mask-image:url("${u}")}`).join("");
/** The tool each step names, as the step's icon. */
const TOOL_ICON: Record<string, string> = { search_docs: "docs", company_overview: "layers", list_invoices: "file", get_invoice: "file", list_transactions: "swap", books_report: "books", vat_summary: "books", agent_decisions: "bot", what_needs_attention: "spark", cash_position: "wallet", pending_approvals: "clock", cfo_policy: "shield", spend_breakdown: "books", payment_audit_trail: "trail", explain_payment: "trail", agents: "bot", run_records: "chain" };
/** What the agent can read (./tools.ts), as the rail shows it: an icon and a few words each. */
const READS: [string, string][] = [["docs", "Purser's docs"], ["file", "Invoices"], ["swap", "Payments"], ["books", "Books & VAT"], ["wallet", "Cash"], ["clock", "Waiting for the CFO"], ["shield", "CFO's policy"], ["bot", "Agents & limits"], ["trail", "Audit trails"], ["chain", "Run records"]];
const icon = (name: string, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON[name]!.map((d) => `<path d="${d}"/>`).join("")}</svg>`;

const CSS = `
${TOKENS.replace("url(assets/", "url(/assets/")} :root{--warn: #b45309;--bubble: var(--text);--on-bubble: var(--bg);}@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--warn: #fbbf24;--bubble: #2a2f3d;--on-bubble: #eef1f6;}}:root[data-theme="dark"]{--warn: #fbbf24;--bubble: #2a2f3d;--on-bubble: #eef1f6;}*{box-sizing: border-box;}[hidden]{display: none !important;}html{-webkit-text-size-adjust: 100%;height: 100%;}body{margin: 0;min-height: 100%;background: var(--bg);color: var(--text);font: 400 16px/1.55 Inter,system-ui,-apple-system,sans-serif;-webkit-font-smoothing: antialiased;overflow-x: hidden;display: flex;flex-direction: column;}body.embed{background: var(--surface);height: 100%;overflow: hidden;}.sr{position: absolute !important;width: 1px;height: 1px;overflow: hidden;clip: rect(0 0 0 0);white-space: nowrap;margin: -1px;padding: 0;border: 0;}.skip{position: absolute;left: -9999px;}.skip:focus{left: 12px;top: 12px;z-index: 50;background: var(--surface);padding: 8px 12px;border-radius: 8px;}.app{position: relative;width: 100%;max-width: 780px;margin: 0 auto;display: flex;flex-direction: column;flex: 1;min-height: 0;}body.page .app{padding: 0 var(--gut,16px);}body.page .shell{border: 1px solid var(--border);border-radius: 20px;background: var(--surface);margin: 16px 0 24px;display: flex;flex-direction: column;height: max(480px,min(820px,calc(100dvh - 170px)));overflow: hidden;}body.embed .shell{display: flex;flex-direction: column;flex: 1;min-height: 0;height: 100%;}.bar{display: flex;align-items: center;gap: 10px;padding: 12px 12px 12px 14px;border-bottom: 1px solid var(--border);background: var(--surface);}.bar .logo{flex: none;display: block;border-radius: 9px;}.bar .grow{flex: 1;min-width: 0;}h1{font-size: 16px;line-height: 1.25;letter-spacing: -.01em;margin: 0;font-weight: 600;}.status{display: flex;align-items: center;gap: 6px;margin: 1px 0 0;font-size: 14px;line-height: 1.35;color: var(--muted);min-width: 0;}.status span:last-child{overflow-wrap: anywhere;}.dot{flex: none;width: 7px;height: 7px;border-radius: 50%;background: var(--ok);}.dot.docs{background: var(--warn);}.ib{flex: none;width: 36px;height: 36px;border-radius: 10px;border: 0;background: transparent;color: var(--muted);display: inline-grid;place-items: center;cursor: pointer;text-decoration: none;padding: 0;}.ib:hover{background: var(--sunken);color: var(--text);}.scroll{flex: 1;min-height: 0;overflow-y: auto;overscroll-behavior: contain;padding: 4px 16px 12px;scroll-behavior: smooth;}@media (prefers-reduced-motion:reduce){.scroll{scroll-behavior: auto;}}.hello{padding: 28px 4px 8px;display: flex;flex-direction: column;align-items: flex-start;gap: 6px;}.hello h2{font-size: 18px;line-height: 1.25;letter-spacing: -.015em;margin: 10px 0 0;font-weight: 600;}.hello p{margin: 0;color: var(--muted);font-size: 14px;max-width: 54ch;}.hello .scope{font-size: 14px;color: var(--faint);}.sugg{list-style: none;margin: 14px 0 0;padding: 0;display: flex;flex-direction: column;gap: 6px;width: 100%;}.chip{width: 100%;min-height: 40px;border: 1px solid var(--border);background: var(--surface);color: var(--text);border-radius: 12px;padding: 8px 12px;font: 400 14px/1.35 Inter,system-ui,sans-serif;cursor: pointer;text-align: left;display: flex;align-items: center;gap: 8px;overflow-wrap: anywhere;}.chip::after{content: "→";margin-left: auto;color: var(--faint);flex: none;}.chip:hover{border-color: color-mix(in srgb,var(--accent) 45%,var(--border));background: var(--accent-soft);}.chat{display: flex;flex-direction: column;gap: 18px;padding-top: 14px;}.chat:empty{display: none;}.msg{min-width: 0;overflow-wrap: anywhere;}.msg.you{align-self: flex-end;max-width: 86%;display: flex;flex-direction: column;align-items: flex-end;gap: 4px;}.msg.you .txt{background: var(--bubble);color: var(--on-bubble);border-radius: 18px 18px 6px 18px;padding: 9px 14px;white-space: pre-wrap;}.msg.bot{align-self: stretch;display: grid;grid-template-columns: 26px minmax(0,1fr);column-gap: 10px;}.msg.bot>.av{grid-row: 1 / span 4;padding-top: 1px;}.msg.bot>:not(.av){grid-column: 2;min-width: 0;}.who{font-size: 14px;font-weight: 600;color: var(--muted);margin: 2px 0 4px;display: block;}.msg.you .who{display: none;}.body p{margin: 0 0 8px;}.body p:last-child{margin-bottom: 0;}.body ul,.body ol{margin: 0 0 8px;padding-left: 20px;}.body li{margin: 2px 0;}.body li::marker{color: var(--faint);}.body strong{font-weight: 600;}.body code{font: 400 14px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;background: var(--sunken);border-radius: 5px;padding: 1px 4px;}.body a{color: var(--text);}.nw{white-space: nowrap;}.cite{display: inline-grid;place-items: center;min-width: 17px;height: 17px;padding: 0 4px;margin: 0 1px;border-radius: 6px;font: 600 14px/1 Inter,system-ui,sans-serif;text-decoration: none;color: var(--text);background: var(--accent-soft);vertical-align: 2px;}.cite.data{color: var(--muted);background: var(--sunken);}a.cite:hover{background: var(--muted);color: var(--text);}.thinking{display: inline-flex;align-items: center;gap: 8px;color: var(--muted);font-size: 14px;}.typing{display: inline-flex;gap: 4px;}.typing i{width: 5px;height: 5px;border-radius: 50%;background: var(--faint);}.typing i:nth-child(2){}.typing i:nth-child(3){}.steps{list-style: none;margin: 0 0 8px;padding: 6px 10px;border: 1px solid var(--border);border-radius: 12px;background: var(--sunken);display: flex;flex-direction: column;gap: 3px;font-size: 14px;line-height: 1.4;color: var(--muted);}.steps:empty{display: none;}.step{display: flex;align-items: flex-start;gap: 7px;min-width: 0;}.step .si{flex: none;width: 14px;height: 14px;margin-top: 2px;border-radius: 50%;display: inline-grid;place-items: center;}.step.done .si{background: color-mix(in srgb,var(--ok) 16%,transparent);color: var(--ok);}.step.done .si::before{content: "";width: 6px;height: 3px;border-left: 1.5px solid currentColor;border-bottom: 1.5px solid currentColor;transform: translateY(-1px) rotate(-45deg);}.step.err .si{background: color-mix(in srgb,var(--warn) 18%,transparent);}.step.err .si::before{content: "";width: 6px;height: 1.5px;background: var(--warn);}.step.run .si{border: 1.5px solid var(--border);border-top-color: var(--track);}}@media (prefers-reduced-motion:reduce){.typing i,.step.run .si{animation: none;}.typing i{opacity: .8;}}.step .sl{color: var(--text);font-weight: 400;}.step .sd{color: var(--faint);}.step .tx{min-width: 0;overflow-wrap: anywhere;}.meta{margin-top: 10px;display: flex;flex-direction: column;gap: 6px;}.mh{font-size: 14px;font-weight: 600;color: var(--faint);}.meta ol{list-style: none;margin: 0;padding: 0;display: flex;flex-wrap: wrap;gap: 6px;}.meta li{min-width: 0;max-width: 100%;}.src{display: inline-flex;align-items: center;gap: 6px;max-width: 100%;min-height: 28px;padding: 3px 10px 3px 4px;border: 1px solid var(--border);border-radius: 999px;background: var(--surface);color: var(--text);text-decoration: none;font-size: 14px;line-height: 1.3;}.src b{flex: none;display: inline-grid;place-items: center;min-width: 20px;height: 20px;padding: 0 5px;border-radius: 999px;background: var(--accent-soft);color: var(--text);font-size: 14px;}.src.data b{background: var(--sunken);color: var(--muted);}.src span{min-width: 0;overflow: hidden;text-overflow: ellipsis;white-space: nowrap;}a.src:hover{border-color: var(--track);}.how{font-size: 14px;color: var(--faint);}.note{font-size: 14px;color: var(--muted);margin: 0;}.msg.err .body{color: var(--bad);}.composer{position: relative;padding: 10px 12px 10px;border-top: 1px solid var(--border);background: var(--surface);}.box{border: 1px solid var(--border);border-radius: 16px;background: var(--bg);padding: 6px 6px 6px 12px;display: flex;flex-direction: column;gap: 4px;transition: border-color .15s,box-shadow .15s;}.box:focus-within{border-color: color-mix(in srgb,var(--accent) 60%,var(--border));}textarea{width: 100%;resize: none;min-height: 24px;max-height: 160px;border: 0;outline: 0;padding: 6px 0 2px;font: 400 16px/1.45 Inter,system-ui,sans-serif;color: var(--text);background: transparent;}textarea::placeholder{color: var(--faint);}.row{display: flex;align-items: center;gap: 6px;}.row .grow{flex: 1;min-width: 0;}.count{font-size: 14px;color: var(--faint);}.send{flex: none;width: 36px;height: 36px;border-radius: 11px;border: 0;background: var(--text);color: var(--bg);display: inline-grid;place-items: center;cursor: pointer;}.send:disabled{opacity: .35;cursor: default;}.clip{margin-left: -8px;}.att{align-self: flex-start;display: inline-flex;align-items: center;gap: 8px;max-width: 100%;margin: 4px 0 2px;padding: 5px 4px 5px 8px;border: 1px solid var(--border);border-radius: 10px;background: var(--surface);font-size: 14px;}.att .fn{min-width: 0;overflow: hidden;text-overflow: ellipsis;white-space: nowrap;font-weight: 400;}.att .fs{flex: none;color: var(--faint);font-size: 14px;}.att .ib{width: 26px;height: 26px;border-radius: 7px;}.fileline{display: inline-flex;align-items: center;gap: 6px;max-width: 100%;font-size: 14px;color: var(--muted);}.fileline span{min-width: 0;overflow: hidden;text-overflow: ellipsis;white-space: nowrap;}.ferr{font-size: 14px;color: var(--bad);margin: 4px 2px 0;}.drop{position: absolute;inset: 6px;z-index: 5;border: 1px dashed var(--track);border-radius: 18px;background: color-mix(in srgb,var(--surface) 88%,var(--accent-soft));display: grid;place-items: center;font-weight: 600;color: var(--text);pointer-events: none;text-align: center;padding: 12px;}.foot{font-size: 14px;line-height: 1.45;color: var(--muted);margin: 7px 2px 0;}.btn-focus,.chip:focus-visible,.ib:focus-visible,.send:focus-visible,a:focus-visible{outline: 3px solid var(--accent);outline-offset: 2px;}.lede{color: var(--muted);margin: 18px 0 0;font-size: 16px;}.bar{padding: 10px 12px 10px 14px;gap: 12px;}.bar h1{font-size: 16px;}.status{display: inline-flex;width: fit-content;margin: 3px 0 0;padding: 2px 9px 2px 7px;border-radius: 999px;border: 1px solid var(--border);background: var(--bg);font-size: 14px;font-weight: 600;}.dot{background: var(--muted);}.convo{flex: 1;min-width: 0;min-height: 0;display: flex;flex-direction: column;}.hello{padding: 22px 4px 6px;gap: 8px;}.hello h2{font-size: 24px;letter-spacing: -.02em;margin: 6px 0 0;}.hello .scope{display: inline-flex;align-items: center;gap: 6px;padding: 3px 10px;border-radius: 999px;border: 1px solid var(--border);background: var(--bg);color: var(--muted);font-size: 14px;font-weight: 600;}.sugg{flex-direction: row;flex-wrap: wrap;}.sugg li{flex: 1 1 200px;min-width: 0;}.chip{min-height: 44px;border-radius: 12px;font-weight: 400;}.msg.bot>.body,.msg.bot>.steps,.msg.bot>.meta{padding-left: 2px;}.steps{position: relative;background: transparent;border: 0;border-left: 2px solid color-mix(in srgb,var(--accent) 35%,var(--border));border-radius: 0;padding: 2px 0 2px 12px;}.detail .rnote{margin: 8px 0 0;font-size: 14px;color: var(--faint);}.detail ol.rsrc{list-style: none;margin: 0;padding: 0;display: grid;gap: 6px;}.detail ol.rsrc li.empty{font-size: 14px;color: var(--faint);}.detail .dz{width: 100%;display: grid;justify-items: center;gap: 4px;padding: 16px 12px;border: 1.5px dashed color-mix(in srgb,var(--accent) 40%,var(--border));border-radius: 14px;background: var(--surface);color: var(--text);font: 600 14px/1.3 Inter,system-ui,sans-serif;cursor: pointer;text-align: center;}.detail .dz svg{color: var(--text);}.detail .dz small{font-weight: 400;font-size: 14px;color: var(--faint);}.detail .dz:hover{border-color: var(--track);background: var(--accent-soft);}@media (min-width:1024px){body.page .app{max-width: 1180px;}}@media (max-width:520px){.msg.you{max-width: 92%;}.hello{padding-top: 18px;}body.page .lede{display: none;}body.page .shell{margin: 10px 0 12px;border-radius: 16px;height: max(460px,calc(100dvh - 96px));}}
`;

/** An answer's cards (an invoice list, its step tracker, its follow-ups): on the page and, since 26 Nov, in the panel. */
const CARDS_CSS = `.icard{margin: 10px 0 4px;border: 1px solid var(--border);border-radius: 14px;background: var(--surface);overflow: hidden;}.icard .ih{margin: 0;padding: 8px 14px;border-bottom: 1px solid var(--border);font-size: 14px;font-weight: 600;color: var(--faint);}.icard ul{list-style: none;margin: 0;padding: 0;}.icard li{display: grid;grid-template-columns: 36px minmax(0,1fr) auto;grid-template-areas: "fi who amt" "fi st rv";align-items: center;gap: 6px 12px;padding: 12px 14px;}.icard li + li{border-top: 1px solid var(--border);}.icard .fi{grid-area: fi;align-self: start;width: 36px;height: 36px;border-radius: 10px;display: inline-grid;place-items: center;background: var(--sunken);color: var(--muted);}.icard .who{grid-area: who;margin: 0;display: grid;gap: 1px;min-width: 0;}.icard .who b{font-size: 14px;font-weight: 600;line-height: 1.3;color: var(--text);overflow-wrap: anywhere;}.icard .who span{font-size: 14px;line-height: 1.35;color: var(--muted);font-weight: 400;font-variant-numeric: tabular-nums;}.icard .amt{grid-area: amt;align-self: start;font-size: 16px;font-weight: 600;font-variant-numeric: tabular-nums;white-space: nowrap;text-align: right;}.icard .rv{grid-area: rv;justify-self: end;min-height: 34px;padding: 0 12px;border-radius: 10px;border: 1px solid color-mix(in srgb,var(--accent) 45%,var(--border));background: var(--accent-soft);color: var(--text);font: 600 14px/1 Inter,system-ui,sans-serif;cursor: pointer;white-space: nowrap;}.icard .rv:hover{background: var(--muted);color: var(--btn-ink,var(--text));}.icard .st{grid-area: st;margin: 0;min-width: 0;font-size: 14px;line-height: 1.35;color: var(--warn);}
.track{list-style: none;margin: 8px 0 4px;padding: 10px 8px 9px;display: grid;grid-template-columns: repeat(4,minmax(0,1fr));border: 1px solid var(--border);border-radius: 14px;background: var(--surface);}.track li{position: relative;display: grid;justify-items: center;gap: 1px;text-align: center;font-size: 14px;line-height: 1.3;font-weight: 600;color: var(--text);min-width: 0;}.track li::before{content: "";position: absolute;top: 12px;right: 50%;width: 100%;height: 2px;background: var(--border);z-index: 0;}.track li:first-child::before{display: none;}.track li.done::before,.track li.now::before{background: color-mix(in srgb,var(--ok) 55%,var(--border));}.track .dot2{position: relative;z-index: 1;width: 26px;height: 26px;margin-bottom: 3px;border-radius: 50%;display: grid;place-items: center;background: var(--surface);border: 2px solid var(--border);color: var(--faint);font-size: 14px;font-weight: 600;}.track li.done .dot2{background: var(--ok);border-color: var(--ok);color: var(--text);}.track li.now .dot2{border-color: var(--track);color: var(--text);}.track li.now{color: var(--text);}.track li.warn .dot2,.track li.blocked .dot2{border-color: var(--warn);color: var(--warn);}.track small{font-size: 14px;font-weight: 400;color: var(--muted);line-height: 1.25;}.fups{list-style: none;margin: 10px 0 2px;padding: 0;display: flex;flex-wrap: wrap;gap: 8px;}.fups p{width: 100%;margin: 0;font-size: 14px;color: var(--muted);}`;

/**
 * The page as an agent app (21 Nov, Max's mockups: "make Purser agent like this"): on a wide screen a sidebar (New
 * chat, the pages, the conversations kept in this browser, the company), the conversation, and a detail panel that
 * shows what the agent can read until an invoice is opened from an answer. Light and dark from the site's tokens; the
 * site's wave behind it, quieter in light.
 */
const APP_CSS = `
body.page main.app{position: relative;z-index: 1;max-width: 1480px;padding: 0 var(--gut,16px);}body.page .shell{display: grid;grid-template-columns: minmax(0,1fr);background: var(--glass,var(--surface));border-color: var(--glass-line,var(--border));}.side,.detail{display: none;}.side{flex-direction: column;gap: 6px;padding: 14px 12px;border-right: 1px solid var(--border);min-height: 0;overflow-y: auto;}.newchat{display: flex;align-items: center;gap: 8px;min-height: 44px;padding: 0 14px;border: 0;border-radius: 12px;background: var(--btn-bg,var(--accent));color: var(--btn-ink,var(--text));font: 600 14px/1 Inter,system-ui,sans-serif;cursor: pointer;margin-bottom: 8px;}.side ul.nav{list-style: none;margin: 0;padding: 0;display: grid;gap: 2px;}.side ul.nav a{display: flex;align-items: center;gap: 10px;min-height: 42px;padding: 0 12px;border-radius: 10px;color: var(--text);text-decoration: none;font-size: 14px;font-weight: 400;}.side ul.nav a svg{color: var(--muted);flex: none;}.side ul.nav a:hover{background: var(--sunken);}.side ul.nav a.on{background: var(--accent-soft);color: var(--text);}.side ul.nav a.on svg{color: var(--text);}.side .badge{margin-left: auto;min-width: 22px;height: 22px;padding: 0 7px;border-radius: 999px;display: inline-grid;place-items: center;background: var(--muted);color: var(--btn-ink,var(--text));font-size: 14px;font-weight: 600;font-variant-numeric: tabular-nums;}.side .convos{margin-top: 14px;padding-top: 12px;border-top: 1px solid var(--border);flex: 1;min-height: 0;}.side .convos h2{margin: 0 4px;font-size: 14px;font-weight: 600;color: var(--text);}.side .convos .kept{margin: 2px 4px 8px;font-size: 14px;color: var(--faint);}.side ol.cv{list-style: none;margin: 0;padding: 0;display: grid;gap: 2px;}.side{min-width: 0;overflow-x: hidden;}.side ol.cv li{min-width: 0;}.side ol.cv button{display: block;width: 100%;max-width: 100%;text-align: left;min-height: 38px;padding: 6px 10px;border: 0;border-radius: 9px;background: transparent;color: var(--muted);font: 400 14px/1.35 Inter,system-ui,sans-serif;cursor: pointer;overflow: hidden;text-overflow: ellipsis;white-space: nowrap;}.side ol.cv button:hover,.side ol.cv button[aria-current="true"]{background: var(--sunken);color: var(--text);}.side ol.cv li.none{padding: 6px 10px;font-size: 14px;color: var(--faint);}.side details.co{margin-top: auto;border-top: 1px solid var(--border);padding-top: 10px;}.side details.co summary{list-style: none;display: flex;align-items: center;gap: 10px;min-height: 44px;padding: 0 8px;border-radius: 10px;cursor: pointer;font-size: 14px;font-weight: 600;}.side details.co summary::-webkit-details-marker{display: none;}.side details.co summary .av{width: 28px;height: 28px;border-radius: 50%;display: inline-grid;place-items: center;background: var(--accent-soft);color: var(--text);font-size: 14px;font-weight: 600;flex: none;}.side details.co summary .down{margin-left: auto;color: var(--faint);}.side details.co p{margin: 6px 8px 0;font-size: 14px;line-height: 1.45;color: var(--muted);}.side details.co a{color: var(--text);font-weight: 600;}.hello.app{align-items: center;text-align: center;padding: 6vh 8px 10px;}.hello.app .lg{padding: 10px;border-radius: 18px;background: var(--accent-soft);}.hello.app h2{font-size: clamp(24px,2.6vw,34px);letter-spacing: -.025em;margin: 14px 0 0;}.hello.app p{max-width: 48ch;}.acts{list-style: none;margin: 18px 0 0;padding: 0;display: flex;flex-wrap: wrap;justify-content: center;gap: 8px;}.acts button,.fups button{display: inline-flex;align-items: center;gap: 8px;min-height: 44px;padding: 0 16px;border: 1px solid var(--border);border-radius: 12px;background: var(--surface);color: var(--text);font: 600 14px/1.2 Inter,system-ui,sans-serif;cursor: pointer;}.acts button svg,.fups button svg{color: var(--text);}.acts button:hover,.fups button:hover{border-color: color-mix(in srgb,var(--accent) 50%,var(--border));background: var(--accent-soft);}.acts li:first-child button,.fups li:first-child button{border-color: color-mix(in srgb,var(--accent) 45%,var(--border));background: var(--accent-soft);color: var(--text);}${CARDS_CSS}.detail{flex-direction: column;min-height: 0;overflow-y: auto;border-left: 1px solid var(--border);padding: 18px;gap: 16px;}.detail .dh{display: flex;align-items: flex-start;gap: 10px;}.detail .dh .fi{width: 40px;height: 40px;border-radius: 11px;display: inline-grid;place-items: center;background: var(--sunken);color: var(--muted);flex: none;}.detail .dh .grow{min-width: 0;}.detail .dh b{display: block;font-size: 16px;}.detail .dh span{font-size: 14px;color: var(--muted);}.detail .pill{align-self: flex-start;display: inline-flex;align-items: center;padding: 3px 10px;border-radius: 999px;background: var(--accent-soft);color: var(--text);font-size: 14px;font-weight: 600;}.detail .big{margin: 0;font-size: 28px;font-weight: 600;letter-spacing: -.03em;font-variant-numeric: tabular-nums;}.detail dl{margin: 0;display: grid;grid-template-columns: auto 1fr;gap: 8px 16px;font-size: 14px;}.detail dt{color: var(--muted);}.detail dd{margin: 0;text-align: right;font-weight: 600;font-variant-numeric: tabular-nums;overflow-wrap: anywhere;}.detail h3{margin: 0 0 8px;font-size: 14px;font-weight: 600;}.detail ol.vs{list-style: none;margin: 0;padding: 0;display: grid;gap: 10px;}.detail ol.vs li{display: grid;grid-template-columns: 22px 1fr;gap: 2px 10px;font-size: 14px;font-weight: 600;}.detail ol.vs .vd{width: 20px;height: 20px;border-radius: 50%;border: 2px solid var(--border);}.detail ol.vs li.done .vd{background: var(--ok);border-color: var(--ok);}.detail ol.vs li.now .vd{border-color: var(--track);}.detail ol.vs li.warn .vd{border-color: var(--warn);}.detail ol.vs small{grid-column: 2;font-weight: 400;color: var(--muted);font-size: 14px;}.detail ul.ev{list-style: none;margin: 0;padding: 0;display: grid;gap: 2px;}.detail ul.ev a{display: flex;align-items: center;justify-content: space-between;gap: 10px;min-height: 40px;padding: 0 4px;border-radius: 8px;color: var(--text);text-decoration: none;font-size: 14px;font-weight: 400;}.detail ul.ev a:hover{background: var(--sunken);}.detail ul.ev svg{color: var(--faint);flex: none;}.detail .approve{display: flex;align-items: center;justify-content: center;gap: 10px;min-height: 48px;border-radius: 12px;background: var(--btn-bg,var(--accent));color: var(--btn-ink,var(--text));font-weight: 600;font-size: 16px;text-decoration: none;border: 0;cursor: pointer;width: 100%;}.detail .anote{margin: -8px 0 0;font-size: 14px;line-height: 1.45;color: var(--faint);}.detail .xb{margin-left: auto;}.detail .reads2{list-style: none;margin: 0;padding: 0;display: grid;gap: 6px;}.detail .reads2 li{display: flex;align-items: center;gap: 10px;min-height: 40px;padding: 0 12px;border: 1px solid var(--border);border-radius: 11px;background: var(--surface);font-size: 14px;font-weight: 600;}.detail .reads2 svg{color: var(--text);}.kbd{flex: none;display: inline-grid;place-items: center;min-width: 34px;height: 28px;padding: 0 6px;border: 1px solid var(--border);border-radius: 8px;color: var(--faint);font: 600 14px/1 Inter,system-ui,sans-serif;}.menu-b{display: inline-grid;}@media (min-width:900px){body.page .shell{grid-template-columns: 248px minmax(0,1fr);height: max(600px,calc(100dvh - 92px));margin: 12px 0 16px;}body.page .side{display: flex;}.menu-b{display: none;}}@media (min-width:1240px){body.page.panel .shell,body.page:has(.detail.open) .shell{grid-template-columns: 248px minmax(0,1fr) 340px;}body.page.panel .detail,body.page .detail.open{display: flex;position: static;width: auto;box-shadow: none;}}to{opacity: 1;transform: none;}}.ib.pt[aria-expanded="true"]{background: var(--accent-soft);color: var(--text);}@media (max-width:1239px){body.page.panel .detail{display: flex;position: fixed;inset: 0 0 0 auto;width: min(400px,100%);z-index: 41;background: var(--surface);}}@media (max-width:899px){body.page .side.open{display: flex;position: fixed;inset: 0 30% 0 0;z-index: 40;background: var(--surface);}}@media (max-width:1239px){body.page .detail.open{display: flex;position: fixed;inset: 0 0 0 auto;width: min(400px,100%);z-index: 41;background: var(--surface);}}@media (prefers-reduced-motion:reduce){canvas.pw-wave{display: none;}}body.page.empty .detail{display: none !important;}@media (min-width:1240px){body.page.empty .shell{grid-template-columns: 248px minmax(0,1fr);}}body.page.empty .shell{background: transparent;border-color: transparent;box-shadow: none;}body.page.empty .side{background: var(--glass,var(--surface));border: 1px solid var(--glass-line,var(--border));border-radius: 18px;}body.page.empty .convo>.bar{background: transparent;border-bottom-color: transparent;}body.page.empty .convo>.scroll{flex: none;overflow: visible;margin-top: auto;}body.page.empty .convo>.composer{width: 100%;max-width: 720px;margin: 0 auto auto;border-top: 0;background: transparent;}body.page.empty .composer .box{background: var(--glass,var(--surface));}body.page.empty canvas.pw-wave{opacity: 1;-webkit-mask-image: none;mask-image: none;}body.page:not(.empty) canvas.pw-wave{opacity: .28;transition: opacity .5s;}.hello .acts{display: grid;grid-template-columns: repeat(2,minmax(0,1fr));gap: 10px;width: 100%;max-width: 660px;margin-top: 22px;}.hello .acts button{width: 100%;min-height: 56px;justify-content: flex-start;text-align: left;padding: 0 16px;border-radius: 14px;background: color-mix(in srgb,var(--surface) 80%,transparent);}.hello .acts li:first-child button{background: color-mix(in srgb,var(--surface) 80%,transparent);color: var(--text);border-color: var(--border);}.hello .acts button svg{flex: none;}@media (max-width:560px){.hello .acts{grid-template-columns: minmax(0,1fr);}}.hello .lg svg{width: 52px;height: 52px;}
`;

/**
 * The floating panel (/ask?embed=1). The panel has none of the app's style (APP_CSS), so its welcome and its questions
 * are styled here. 26 Nov (Max: "busy; make it Claude-like: clean, calm, premium"): the empty state centred in the
 * space above the question box (a small mark, a greeting, one muted line, three quiet suggestions as hairline rows, an
 * arrow on hover), gone after the first question; then the page as one muted line and the question box as the panel's
 * centre of weight (a rounded card, a soft shadow, the send button the one accent); one muted line under it. Jury mode
 * shows the questions about Purser (.jury), a page of Purser Cloud its three quick actions (.ctx).
 */
const EMBED_CSS = `
body.embed .scroll{display: flex;flex-direction: column;padding: 0 20px 12px;}body.embed .hello{margin: auto 0 0;padding: 20px 0 8px;align-items: stretch;text-align: left;gap: 0;}body.embed .hello h2{margin: 0;font-size: 16px;line-height: 1.3;letter-spacing: -.015em;font-weight: 600;color: var(--text);}body.embed .hello p{margin: 4px 0 0;font-size: 14px;line-height: 1.5;color: var(--muted);}body.embed .acts{list-style: none;margin: 24px 0 0;padding: 0;display: grid;grid-template-columns: minmax(0,1fr);gap: 8px;width: 100%;}body.embed .acts li{margin: 0;min-width: 0;}body.embed .acts button{width: 100%;min-height: 44px;display: flex;align-items: center;gap: 12px;padding: 10px 14px;border: 1px solid var(--line);border-radius: 12px;background: var(--surface);color: var(--text);font: 400 14px/1.4 Inter,system-ui,-apple-system,sans-serif;letter-spacing: -.005em;text-align: left;cursor: pointer;overflow-wrap: anywhere;transition: background-color .15s ease,border-color .15s ease;}body.embed .acts button span{flex: 1;min-width: 0;}body.embed .acts button::after{content: "→";flex: none;color: var(--faint);transition: color .15s ease,transform .15s ease;}body.embed .acts button:hover{background: var(--hover);border-color: var(--border);}body.embed .acts button:hover::after{color: var(--text);}body.embed .acts button:focus-visible{outline: 2px solid var(--ring);outline-offset: 2px;}body.embed .acts button:disabled{opacity: .5;cursor: default;}@media (prefers-reduced-motion:reduce){body.embed .acts button,body.embed .acts button::after{transition: none;}body.embed .acts button:hover::after{transform: none;}}body.embed .fups button{display: inline-flex;align-items: center;gap: 8px;min-height: 40px;padding: 0 14px;border: 1px solid var(--line);border-radius: 12px;background: var(--surface);color: var(--text);font: 400 14px/1.2 Inter,system-ui,-apple-system,sans-serif;cursor: pointer;}body.embed .fups button svg{color: var(--text);}body.embed .fups button:hover{background: var(--hover);border-color: var(--border);}body.embed .fups button:focus-visible{outline: 2px solid var(--ring);outline-offset: 2px;}body.embed .composer{padding: 0 16px 12px;}body.embed .box{gap: 6px;padding: 12px 10px 10px 16px;border-radius: 20px;}body.embed textarea{min-height: 44px;}body.embed .foot{margin: 8px 4px 0;text-align: center;font-size: 14px;line-height: 1.45;color: var(--muted);}@media (max-width:400px){body.embed .scroll{padding: 0 16px 8px;}body.embed .ctxbar{padding: 2px 16px 6px;}body.embed .composer{padding: 0 12px 10px;}body.embed .hello{padding-top: 16px;}}
`;

/**
 * The calm assistant look (21 Nov, Max: "Claude-modern, enterprise, clean"), on the panel and the app alike, after their
 * own style: a slim header (the feather alone, the name in medium weight, the status as a dot and a few muted words, ghost
 * icon buttons of 32 px), the answers as plain text with their sources as small chips, the question as a quiet bubble,
 * and one refined composer (a hairline box with a focus ring, the paperclip inside on the left, a round send button in
 * the accent only once there is something to send). Inter, an 8 px rhythm, the site's tokens light and dark; transitions
 * short and none for a reduced-motion preference.
 */
const MODERN_CSS = `
:root{--line: color-mix(in srgb,var(--border) 75%,transparent);--hover: color-mix(in srgb,var(--text) 5%,transparent);--ring: color-mix(in srgb,var(--accent) 55%,transparent);--bubble: color-mix(in srgb,var(--text) 6%,var(--surface));--on-bubble: var(--text);}@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--line: color-mix(in srgb,var(--border) 80%,transparent);--hover: color-mix(in srgb,var(--text) 7%,transparent);--bubble: color-mix(in srgb,var(--text) 9%,var(--surface));--on-bubble: var(--text);}}:root[data-theme="dark"]{--line: color-mix(in srgb,var(--border) 80%,transparent);--hover: color-mix(in srgb,var(--text) 7%,transparent);--bubble: color-mix(in srgb,var(--text) 9%,var(--surface));--on-bubble: var(--text);}.bar{min-height: 52px;padding: 8px 8px 8px 16px;gap: 8px;border-bottom: 1px solid var(--line);}.bar .logo{flex: none;display: inline-grid;place-items: center;width: 24px;height: 24px;color: var(--text);border-radius: 0;}.bar .grow{display: flex;flex-wrap: wrap;align-items: baseline;column-gap: 10px;row-gap: 0;}.bar h1,h1{font-size: 16px;line-height: 1.3;letter-spacing: -.01em;font-weight: 600;}.status{display: inline-flex;align-items: center;gap: 6px;width: auto;margin: 0;padding: 0;border: 0;border-radius: 0;background: none;font-size: 14px;font-weight: 400;line-height: 1.3;color: var(--muted);}.dot,.dot:not(.docs){width: 6px;height: 6px;background: var(--ok);box-shadow: none;animation: none;}.dot.docs{background: var(--warn);box-shadow: none;}.ib{width: 32px;height: 32px;border-radius: 8px;color: var(--muted);transition: background-color .15s ease,color .15s ease;}.ib:hover{background: var(--hover);color: var(--text);}.ib svg{width: 16px;height: 16px;}.ib:focus-visible,.send:focus-visible,.chip:focus-visible,a:focus-visible{outline: 2px solid var(--ring);outline-offset: 2px;}.scroll{padding: 8px 16px 16px;}.chat{gap: 24px;padding-top: 16px;}.msg.you{max-width: 85%;}.msg.you .txt{background: var(--bubble);color: var(--on-bubble);border-radius: 18px 18px 6px 18px;padding: 8px 14px;font-size: 14px;line-height: 1.5;}.msg.bot{grid-template-columns: 24px minmax(0,1fr);column-gap: 12px;}.msg.bot>.av{display: grid;place-items: center;width: 24px;height: 24px;margin-top: 1px;border: 1px solid var(--line);border-radius: 50%;color: var(--text);padding: 0;}.msg.bot>.who{position: absolute;width: 1px;height: 1px;overflow: hidden;clip: rect(0 0 0 0);white-space: nowrap;margin: -1px;}.body{font-size: 14px;line-height: 1.6;color: var(--text);}.body p{margin: 0 0 12px;}.body ul,.body ol{margin: 0 0 12px;padding-left: 20px;}.body li{margin: 4px 0;}.body strong{font-weight: 600;}.body a{color: var(--text);text-decoration: underline;text-decoration-color: var(--ring);text-underline-offset: 2px;}.cite{min-width: 16px;height: 16px;border-radius: 5px;font-weight: 600;font-size: 14px;color: var(--muted);background: var(--hover);border: 1px solid var(--line);transition: background-color .15s ease,color .15s ease;}.body a.cite{text-decoration: none;color: var(--muted);}.body a.cite:hover{background: var(--muted);border-color: var(--track);color: var(--text);}.thinking{font-size: 14px;}.steps,.msg.bot>.steps{border: 0;border-left: 1px solid var(--line);border-radius: 0;background: none;padding: 0 0 0 12px;margin: 2px 0 12px;font-size: 14px;gap: 4px;}.step .sl{font-weight: 400;}.meta{margin-top: 12px;gap: 8px;}.mh{font-size: 14px;font-weight: 600;color: var(--faint);}.meta ol{gap: 6px;}.src{min-height: 26px;padding: 2px 10px 2px 3px;gap: 6px;border: 1px solid var(--line);border-radius: 8px;background: transparent;font-size: 14px;color: var(--muted);transition: background-color .15s ease,color .15s ease,border-color .15s ease;}.src b{min-width: 18px;height: 18px;padding: 0 4px;border-radius: 5px;background: var(--hover);color: var(--muted);font-size: 14px;font-weight: 600;}a.src:hover{border-color: color-mix(in srgb,var(--text) 25%,var(--line));background: var(--hover);color: var(--text);}.how,.note{font-size: 14px;color: var(--faint);}.composer{padding: 8px 16px 12px;border-top: 0;background: transparent;}.box{gap: 4px;padding: 10px 8px 8px 14px;border: 1px solid var(--border);border-radius: 18px;background: var(--surface);transition: border-color .15s ease,box-shadow .15s ease;}.box:focus-within{border-color: color-mix(in srgb,var(--accent) 45%,var(--border));}textarea{padding: 2px 0 4px;font: 400 16px/1.5 Inter,system-ui,-apple-system,sans-serif;}@media (pointer:coarse){textarea{font-size: 16px;}}.row{gap: 4px;}.clip{margin-left: -6px;}.send{width: 32px;height: 32px;border-radius: 50%;background: var(--muted);color: var(--text);transition: background-color .15s ease,color .15s ease,transform .15s ease;}.send svg{width: 16px;height: 16px;}.send:not(:disabled):hover{background: color-mix(in srgb,var(--accent) 86%,#000);}.send:disabled{opacity: 1;background: var(--hover);color: var(--faint);}.att{border-color: var(--line);border-radius: 10px;}.foot{margin: 8px 4px 0;font-size: 14px;line-height: 1.45;color: var(--muted);}.hello.app .lg{display: inline-grid;place-items: center;width: 48px;height: 48px;padding: 0;border: 1px solid var(--line);border-radius: 50%;background: var(--surface);box-shadow: none;color: var(--text);}.hello.app .lg svg{width: 24px;height: 24px;}.hello.app h2{font-weight: 600;}@media (prefers-reduced-motion:reduce){.ib,.send,.box,.src,.cite{transition: none;}}.ctxbar{display: flex;align-items: baseline;justify-content: space-between;flex-wrap: wrap;gap: 0 12px;padding: 2px 20px 6px;background: transparent;}.ctx-now{margin: 0;min-width: 0;font-size: 14px;line-height: 1.5;color: var(--faint);overflow-wrap: anywhere;}.ctx-now b{font-weight: 400;color: var(--muted);}.qa-go{flex: none;display: inline-flex;align-items: center;gap: 4px;min-height: 24px;padding: 0 2px;margin-right: -2px;border: 0;border-radius: 6px;background: none;color: var(--text);font: 400 14px/1.5 Inter,system-ui,-apple-system,sans-serif;cursor: pointer;}.qa-go::after{content: "→";transition: transform .15s ease;}.qa-go:hover{text-decoration: underline;text-underline-offset: 2px;}.qa-go:focus-visible{outline: 2px solid var(--ring);outline-offset: 2px;}@media (prefers-reduced-motion:reduce){.qa-go::after{transition: none;}}
`;

/**
 * The agent's look (26 Nov, Max: "a real agent with integrations, skills and the logos of its connections; calm, not
 * crazy"), on the panel and the page: the header's strip of what it reads from (each mark a mask in the text's colour,
 * a status dot, what it is in its title), the skills as small tiles, each step as a row with its tool's icon in a fold,
 * citations as small raised numbers that name their source, and an action in Purser Cloud as a button, never a URL.
 */
/**
 * The floating panel, cleaner (13 Dec 2026, the owner: "Ask Purser: so much text in the small right corner"): in the
 * panel only, no logo strip, no paragraph under the heading, the first four skills by name alone; the full page at
 * /ask keeps everything. The honesty stays: the status (docs only or live AI), the footer and the AI notice.
 */
export const PANEL_CLEAN_CSS = `body.own-co .skills,body.own-co .clip,body.own-co #tterm,body.own-co .xplug,body.own-co .bar a.ib{display: none;}body.embed.own-co #hl{display: block;}body.embed .cx,body.embed #hl,body.embed .skills small{display: none;}body.embed .skills li:nth-child(n+5){display: none;}body.embed .hello{padding-top: 14px;}body.embed .skills{gap: 6px;}`;
const AGENT_CSS = `
.bar{flex-wrap: wrap;row-gap: 0;}.cx{flex-basis: 100%;display: flex;align-items: center;gap: 4px 14px;flex-wrap: wrap;list-style: none;margin: 0;padding: 1px 0 7px;min-width: 0;}.cx .ck{font-size: 14px;font-weight: 400;color: var(--faint);}.cx li{display: inline-flex;align-items: center;gap: 5px;height: 20px;font-size: 14px;font-weight: 400;color: var(--muted);white-space: nowrap;}.cx .m{display: block;flex: none;width: 12px;height: 12px;background: currentColor;-webkit-mask: center/contain no-repeat;mask: center/contain no-repeat;}.cx .m-airwallex{width: 60px;height: 10px;}.cx .m-visa{width: 30px;height: 12px;-webkit-mask-size: 30px 30px;mask-size: 30px 30px;}.cx .m-alta{width: 26px;height: 14px;}@media (max-width:400px){.cx .ck{display: none;}.cx{gap: 4px 12px;}}.cx .t0{font: 600 14px/1 var(--mono,ui-monospace,monospace);}.cx .d{flex: none;width: 5px;height: 5px;border-radius: 50%;background: color-mix(in srgb,var(--accent) 70%,var(--muted));}.cx .d.on{background: var(--ok);}.cx .d.off{background: var(--warn);}
__MASKS__
.hello .hhd{display: flex;align-items: center;gap: 10px;}.skills{list-style: none;margin: 14px 0 0;padding: 0;display: grid;grid-template-columns: repeat(2,minmax(0,1fr));gap: 8px;width: 100%;}.skills li{min-width: 0;}.sk{width: 100%;height: 100%;display: grid;grid-template-columns: 30px minmax(0,1fr);grid-template-rows: auto auto;column-gap: 10px;row-gap: 1px;align-items: start;align-content: start;padding: 11px 12px;border: 1px solid var(--line);border-radius: 14px;background: var(--surface);color: var(--text);text-align: left;cursor: pointer;font: inherit;transition: border-color .15s ease,background-color .15s ease;}.sk{--t: var(--accent);}.sk.t-warn{--t: var(--warn);}.sk.t-sky{--t: #0284c7;}.sk.t-ok{--t: var(--ok);}.sk.t-g0{--t: #3fd0bf;}.sk.t-g1{--t: #0d9488;}@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) .sk.t-sky{--t: #38bdf8;}:root:not([data-theme="light"]) .sk.t-g0{--t: #3fd0bf;}:root:not([data-theme="light"]) .sk.t-g1{--t: #2dd4bf;}}:root[data-theme="dark"] .sk.t-sky{--t: #38bdf8;}:root[data-theme="dark"] .sk.t-g0{--t: #3fd0bf;}:root[data-theme="dark"] .sk.t-g1{--t: #2dd4bf;}.sk .ki{grid-row: 1 / span 2;width: 30px;height: 30px;border-radius: 9px;display: grid;place-items: center;background: color-mix(in srgb,var(--t) 16%,transparent);color: var(--t);}.sk .ki svg{width: 16px;height: 16px;}.sk b{font-size: 14px;font-weight: 600;line-height: 1.3;letter-spacing: -.005em;}.sk small{font-size: 14px;line-height: 1.35;color: var(--muted);}.sk:hover{border-color: color-mix(in srgb,var(--t) 45%,var(--line));background: color-mix(in srgb,var(--t) 6%,var(--hover));}.sk:focus-visible{outline: 2px solid var(--ring);outline-offset: 2px;}.sk:disabled{opacity: .5;cursor: default;}.forpage{width: 100%;margin: 14px 0 0;}.forpage h3{margin: 0 0 6px;font-size: 14px;font-weight: 600;color: var(--faint);}body:not(.has-ctx) .forpage{display: none;}.hello .acts.ctx{display: flex !important;flex-wrap: wrap;gap: 6px;margin: 0;}.hello .acts.ctx li{flex: none;}.hello .acts.ctx button{width: auto;min-height: 32px;padding: 4px 12px;border-radius: 999px;font-size: 14px;}.hello .acts.ctx button::after{content: none;}.hello .lim{display: flex;align-items: center;gap: 6px;margin: 12px 0 0;font-size: 14px;color: var(--faint);}.hello .lim svg{flex: none;width: 13px;height: 13px;}
@media (max-width:340px){.skills{grid-template-columns: minmax(0,1fr);}}@media (prefers-reduced-motion:reduce){.sk{transition: none;}}
.trace{margin: 0 0 12px;border: 1px solid var(--line);border-radius: 12px;background: color-mix(in srgb,var(--text) 2.5%,transparent);}.trace>summary{list-style: none;display: flex;align-items: center;gap: 8px;min-height: 32px;padding: 4px 10px;font-size: 14px;font-weight: 600;color: var(--muted);cursor: pointer;border-radius: 12px;}.trace>summary::-webkit-details-marker{display: none;}.trace>summary::after{content: "";margin-left: auto;width: 6px;height: 6px;border-right: 1.5px solid currentColor;border-bottom: 1.5px solid currentColor;transform: rotate(45deg) translateY(-2px);transition: transform .15s ease;}.trace:not([open])>summary::after{transform: rotate(-45deg);}.trace>summary:focus-visible{outline: 2px solid var(--ring);outline-offset: 2px;}.trace .tc{font-weight: 400;color: var(--faint);}.trace .steps,.msg.bot .trace .steps{border: 0;margin: 0;padding: 0 10px 8px;gap: 6px;}.step{align-items: center;gap: 8px;}.step .ti{flex: none;width: 22px;height: 22px;border-radius: 7px;display: grid;place-items: center;background: var(--surface);border: 1px solid var(--line);color: var(--muted);}.step .ti svg{width: 13px;height: 13px;}.step .si{margin-top: 0;}.step .tx{flex: 1;}
.body .cite,.body a.cite{position: relative;top: -1px;display: inline-flex;align-items: center;gap: 4px;max-width: 14em;height: 19px;padding: 0 7px 0 2px;margin: 0 2px 0 3px;border: 1px solid color-mix(in srgb,var(--accent) 22%,var(--line));border-radius: 999px;background: color-mix(in srgb,var(--accent) 8%,transparent);color: var(--muted);font: 400 14px/1 Inter,system-ui,sans-serif;vertical-align: baseline;text-decoration: none;white-space: nowrap;}.body .cite b{display: inline-grid;place-items: center;min-width: 15px;height: 15px;padding: 0 3px;border-radius: 999px;background: var(--muted);color: var(--text);font-size: 14px;font-weight: 600;}.body .cite span{overflow: hidden;text-overflow: ellipsis;}.body .cite.data b{background: var(--muted);}.body .cite.data{background: var(--hover);}.body a.cite:hover{border-color: var(--track);color: var(--text);}
.body a.alink{display: flex;width: fit-content;max-width: 100%;align-items: center;gap: 6px;margin: 8px 0 2px;padding: 7px 12px;border-radius: 10px;border: 1px solid color-mix(in srgb,var(--accent) 40%,var(--line));background: var(--accent-soft);color: var(--text);font-size: 14px;font-weight: 600;line-height: 1.3;text-decoration: none;}.body a.alink:hover{background: var(--muted);border-color: var(--track);color: var(--text);}.body a.alink svg{flex: none;width: 14px;height: 14px;}.body .uhost{font-family: var(--mono,ui-monospace,monospace);font-size: .92em;color: var(--muted);}
.ib[aria-pressed="true"]{background: var(--accent-soft);color: var(--text);}body.term-on .chat,body.term-on #hello{display: none !important;}.term{margin: 12px 0 4px;border: 1px solid var(--line);border-radius: 14px;overflow: hidden;background: #0b0a14;color: #e3eaf5;}.term .th{display: flex;align-items: center;justify-content: space-between;gap: 8px;padding: 6px 8px 6px 12px;border-bottom: 1px solid rgba(255,255,255,.08);font: 400 14px/1.4 var(--mono,ui-monospace,monospace);color: #9c96b8;}.term .th span{display: inline-flex;align-items: center;gap: 6px;min-width: 0;}.term .th i{width: 8px;height: 8px;border-radius: 50%;background: #3a3550;}.term .th i:first-child{margin-right: 0;}.term .th span i:nth-child(3){margin-right:6px}.term #tcopy{min-height: 28px;padding: 0 10px;border: 1px solid rgba(255,255,255,.14);border-radius: 8px;background: transparent;color: #d4dff0;font: 600 14px/1 Inter,system-ui,sans-serif;cursor: pointer;}.term #tcopy:hover{background: rgba(255,255,255,.08);}.term .l{padding-left: 2ch;text-indent: -2ch;min-height: 1.65em;}.term .l.i1{padding-left: 4ch;}.term pre{margin: 0;padding: 12px 14px 14px;max-height: none;overflow-x: auto;white-space: pre-wrap;overflow-wrap: anywhere;font: 400 14px/1.65 var(--mono,ui-monospace,SFMono-Regular,Menlo,monospace);tab-size: 2;}.term pre:focus-visible{outline: 2px solid var(--ring);outline-offset: -2px;}.term .tp{color: #3fd0bf;}.term .tk{color: #eff5ff;font-weight: 600;}.term .ta{color: #fbbf24;}.term .ts{color: #86efac;}.term .tk2{color: var(--muted);}.term .tok{color: #4ade80;}.term .terr{color: #f87171;}.term .tc{color: #8b85a6;}.term .tcur{display: inline-block;width: .6em;height: 1.1em;vertical-align: -2px;background: var(--muted);}
`;

// The page's script: plain JavaScript, raw (no TS escapes), with the copy and the settings put in where it says so.
const SCRIPT = String.raw`
const C = __COPY__, CFG = __CFG__;
__CONTEXT__
const $ = (id) => document.getElementById(id);
const chat = $('chat'), form = $('ask'), q = $('q'), send = $('send'), say = $('say'), count = $('count'), hello = $('hello'), scroller = $('scroll');
const fileIn = $('file'), att = $('att'), fname = $('fname'), fsize = $('fsize'), unatt = $('unatt'), ferr = $('ferr'), drop = $('drop'), statusDot = $('sdot'), statusText = $('stext');
const KEY = 'purser.ask';
let history = [];
let busy = false;
let pending = null;
${/* To the question box. In a company's sandbox a page may take the focus only once it has it (the console gives it on opening). */""}
const toQ = () => { if (self.origin !== 'null' || document.hasFocus()) q.focus({ preventScroll: true }); };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
__LINKS__
const okHost = (u) => linkAllowed(u, CFG.hosts);
function save() { if (own()) return; try { sessionStorage.setItem(KEY, JSON.stringify(history.slice(-12))); } catch (e) {} }
const own = () => CFG.embed && !!CTX && !CTX.demo;
function setLive(live) { if (own()) { statusDot.className = 'dot'; statusText.textContent = C.ownStatus; return; } statusDot.className = 'dot' + (live ? '' : ' docs'); statusText.textContent = live ? C.statusLive : C.statusDocs; const d = $('cxd'); if (d) d.className = 'd ' + (live ? 'on' : 'off'); }
const kb = (n) => n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB';

${/* ---- The terminal (26 Nov, Max: "also have a terminal"): this chat's tool calls as the agent made them, each with its
   input, what it read and the rows it returned, as text in a monospace pane; read only, nothing typed there runs. ---- */""}
const TKEY = 'purser.ask.term';
let TERM = (() => { try { const a = JSON.parse(sessionStorage.getItem(TKEY) || '[]'); return Array.isArray(a) ? a.slice(-12) : []; } catch (e) { return []; } })();
function termSave() { if (own()) return; try { sessionStorage.setItem(TKEY, JSON.stringify(TERM.slice(-12))); } catch (e) {} }
function termDraw() {
  const out = $('tout'); if (!out) return; out.textContent = '';
  ${/* Each line a row (a long one wraps under its own text, not under the prompt); the plain text kept for Copy. */""}
  let row = null; const plain = [];
  const line = (lv) => { row = el('div', 'l' + (lv ? ' i' + lv : '')); out.append(row); plain.push(lv ? '  '.repeat(lv) : ''); };
  const put = (cls, t) => { row.append(el('span', cls, t)); plain[plain.length - 1] += t; };
  if (!TERM.length) { line(0); put('tc', C.termEmpty); }
  for (const e of TERM) {
    line(0); put('tp', 'purser ~ '); put('tk', 'ask '); put('ts', JSON.stringify(e.q));
    for (const s2 of e.steps || []) {
      line(0); put('tp', '$ '); put('tk', 'purser.' + s2.tool); if (s2.args) put('ta', ' ' + s2.args);
      line(1); put(s2.ok ? 'tok' : 'terr', s2.ok ? '✓ ' : '✗ '); put(null, (s2.label || '') + (s2.detail ? ' · ' + s2.detail : ''));
      for (const r of s2.rows || []) { line(1); put('tc', '↳ '); put(null, '{ '); r.forEach(([k, v], i) => { put('tk2', k); put(null, ': '); put('ts', JSON.stringify(v)); if (i < r.length - 1) put(null, ', '); }); put(null, ' }'); }
    }
    for (const src of e.sources || []) { line(1); put('tc', '↳ source '); put(null, src); }
    if (e.end) { line(0); put(e.end.ok ? 'tok' : 'terr', e.end.ok ? '✓ ' : '✗ '); put('tc', e.end.words); }
  }
  line(0); row.append(el('span', 'tcur'));
  out.dataset.plain = plain.join('\n').trimEnd();
}
${/* One question's entry, filled as its events come in. */""}
function termStart(q) { const e = { q: q.slice(0, 200), steps: [], sources: [] }; TERM.push(e); TERM = TERM.slice(-12); return e; }
function termRows(card) { return (card && Array.isArray(card.items) ? card.items : []).slice(0, 8).map((r) => [['id', r.id], ['vendor', r.vendor], ['total', (r.currency ? r.currency + ' ' : '') + r.total], ['due', r.due_date], ['status', r.status]].filter(([, v]) => v)); }
${/* The citations as the reader sees them (outside audit, 22 Nov: one source read as "6"): numbered 1, 2, 3 in the order
   the answer first uses them, not by the passage's place in the list the model read. Each still links to its own passage. */""}
function citeOrder(text, sources) {
  const order = new Map();
  for (const x of text.matchAll(/\[(\d{1,2})\]/g)) { const n = Number(x[1]); if (sources[n - 1] && !order.has(n)) order.set(n, order.size + 1); }
  return order;
}
${/* The answer's text with its citations renumbered so (kept in the conversation, which is drawn later without its sources). */""}
function renumbered(text, sources) { const order = citeOrder(text, sources); return text.replace(/\[(\d{1,2})\]/g, (m, n) => (order.has(Number(n)) ? '[' + order.get(Number(n)) + ']' : m)); }
${/* Inside a company a source is a quiet link after its sentence: a page of its own opens in the console, Purser's site in a new tab. */""}
function goes(a, hash) { a.href = '/' + hash; a.addEventListener('click', (e) => { e.preventDefault(); parent.postMessage({ type: 'purser-ask:navigate', hash }, location.origin); }); return a; }
function ref(s) {
  const hash = cloudHash(s.url), out = !hash && okHost(s.url), a = el(hash || out ? 'a' : 'span', 'ref', s.title);
  if (hash) goes(a, hash); else if (out) { a.href = s.url; a.target = '_blank'; a.rel = 'noopener'; }
  return a;
}
${/* An amount never breaks between its sign and its figures. */""}
const AMOUNT = /((?:€|\b[A-Z]{3})[\u00a0 ]?\d[\d.,]*\d)/;
function words(box, t) { t.split(AMOUNT).forEach((x, i) => { if (i % 2) box.append(el('span', 'nb', x)); else if (x) box.append(x); }); }
${/* The lists code reads out (./own.ts): an invoice, "Supplier (number), amount: why [AP-1]", and a supplier's total, "Supplier: amount". */""}
const IROW = /^(.+) \(([^()]*)\), ((?:€|[A-Z]{3})\u00a0[\d.,]*\d)(?:[:,] (.+))? \[([A-Za-z0-9][A-Za-z0-9_.:-]{0,63})\]$/, SROW = /^(.+): ((?:€|[A-Z]{3})\u00a0[\d.,]*\d)$/;
function irow(t) {
  const m = IROW.exec(t), s = m ? null : SROW.exec(t); if (!m && !s) return null;
  const li = el('li'), v = el('span', 'iv'); v.append(el('b', null, m ? m[1] : s[1])); if (m) v.append(el('small', null, m[2] + (m[4] ? ' · ' + m[4] : '')));
  const row = m ? goes(el('a'), '#/invoices/' + encodeURIComponent(m[5])) : el('p'); row.append(v, el('span', 'amt', m ? m[3] : s[2])); li.append(row); return li;
}
${/* A citation [n]: a chip linking to its passage (a record of the demo company is a chip, not a link), shown as its number in order of use. */""}
function cite(n, sources, order) {
  const s = sources[n - 1];
  if (!s) return document.createTextNode('[' + n + ']');
  if (own()) return ref(s);
  const shown = String((order && order.get(n)) || n);
  const docLink = s.kind !== 'data' && okHost(s.url);
  ${/* 26 Nov (Max: "make the citations readable"): its number and a short name of its source ("Demo company", "Security"). */""}
  const a = el(docLink ? 'a' : 'span', 'cite' + (s.kind === 'data' ? ' data' : ''));
  const nm = String(s.title || '').split(/ · |: | — /)[0].slice(0, 26);
  a.append(el('b', null, shown), el('span', null, nm));
  if (docLink) { a.href = s.url; a.target = '_blank'; a.rel = 'noopener'; a.setAttribute('aria-label', 'Source ' + shown + ': ' + s.title + ' (opens in a new tab)'); }
  else { a.setAttribute('role', 'note'); a.setAttribute('aria-label', 'Source ' + shown + ': ' + s.title); }
  a.title = s.title;
  return a;
}
${/* A link in an answer, never shown as a raw URL (26 Nov, Max: "approve in http://localhost:9432/#/invoices"): a page of
   Purser Cloud is a button that opens it (in the panel, through the console: it opens the page, never acts); a page of
   Purser's site, its docs or its film is a link named for what it is; any other address is its host name, as text. */""}
const NAV = new RegExp(CFG.nav);
let APPROVE = false;
function cloudHash(u) { try { const x = new URL(u.replace(/[.,;:]+$/, '')); const own = x.origin === location.origin || CFG.hosts.some((h) => h.startsWith('purser-try') && x.host === h.split('/')[0]); return own && NAV.test(x.hash) ? x.hash : null; } catch (e) { return null; } }
function link(box, u) {
  ${/* The full stop that ends the sentence is not the link's. */""}
  u = u.replace(/[.,;:!?]+$/, '');
  const hash = cloudHash(u);
  if (hash) {
    const a = el('a', 'alink'); a.href = '/' + hash; a.append(ico('face'), (APPROVE ? C.approveIn : C.openIn) + ' →');
    APPROVE = false;
    if (CFG.embed) a.addEventListener('click', (e) => { e.preventDefault(); try { parent.postMessage({ type: 'purser-ask:navigate', hash }, location.origin); } catch (x) {} });
    box.append(a); return true;
  }
  let x = null; try { x = new URL(u); } catch (e) {}
  if (x && okHost(u)) {
    const gh = /^\/agamemnon-coder\/x402-business-agents\/(?:blob|tree)\/[^/]+\/(.+)$/.exec(x.pathname);
    const name = gh ? gh[1] + ' (GitHub)' : x.host === 'youtu.be' ? 'the film' : x.host.startsWith('kit11') || x.host === 'purseragent.com' ? 'Purser site' + (x.pathname.length > 1 ? ': ' + x.pathname.slice(1) : '') : C.openIn;
    const a = el('a', null, name); a.href = u; a.target = '_blank'; a.rel = 'noopener'; box.append(a); return false;
  }
  box.append(el('span', 'uhost', x ? x.host : u.replace(/^https?:\/\//, '').split('/')[0])); return false;
}
// One line of an answer as text: citations [n] as chips, **bold**, ` + "`code`" + String.raw`, and links to Purser's own sites as links.
function inline(parent, text, sources, order) {
  const re = /\[(\d{1,2})\]|\*\*([^*\n]{1,120})\*\*|` + "`([^`\\n]{1,80})`" + String.raw`|https?:\/\/[^\s)<>\]]+/g;
  let at = 0, m; const refs = [];
  while ((m = re.exec(text))) {
    ${/* "approve in <a page of Purser Cloud>": the words go, the link says them (an action, never a URL). */""}
    let pre = text.slice(at, m.index);
    if (!m[1] && !m[2] && !m[3] && cloudHash(m[0]) && /\b(approve|review|sign)( it)? (it )?in\s*$/i.test(pre)) { pre = pre.replace(/[;,]?\s*\b(approve|review|sign)( it)? (it )?in\s*$/i, '.'); APPROVE = true; }
    if (pre) words(parent, pre);
    if (m[1]) {
      ${/* A citation keeps the punctuation after it on its line ("code [1]." never breaks before the full stop). */""}
      const punct = /^[.,;:!?)]+/.exec(text.slice(m.index + m[0].length));
      if (own()) {
        ${/* The source comes once, behind the paragraph, never between two sentences. */""}
        const last = parent.lastChild; if (last && last.nodeType === 3) last.data = last.data.trimEnd();
        if (punct) { parent.append(punct[0].replace(':', '.')); re.lastIndex += punct[0].length; }
        if (order && !order.said) order.said = new Set();
        if (!order || !order.said.has(m[1])) { if (order) order.said.add(m[1]); refs.push(cite(Number(m[1]), sources, order)); }
        at = re.lastIndex; continue;
      }
      const nw = el('span', 'nw'); nw.append(cite(Number(m[1]), sources, order));
      if (punct) { nw.append(punct[0]); re.lastIndex += punct[0].length; }
      parent.append(nw);
      at = re.lastIndex; continue;
    }
    else if (m[2]) parent.append(el('strong', null, m[2]));
    else if (m[3]) parent.append(el('code', null, m[3]));
    else {
      const u = m[0].replace(/[.,;:]+$/, ''); let tail = m[0].slice(u.length);
      link(parent, u) && (tail = tail.replace(/^\.$/, ''));
      if (tail) parent.append(tail);
    }
    at = m.index + m[0].length;
  }
  if (at < text.length) words(parent, text.slice(at));
  for (const x of refs) parent.append(' ', x);
}
${/* The answer's text as paragraphs, "- " lists and "1. " steps. */""}
function draw(box, text, sources) {
  box.textContent = '';
  const order = citeOrder(text, sources);
  let list = null, kind = '';
  for (const raw of text.split(/\n+/)) {
    const line = raw.trim();
    if (!line) continue;
    const bullet = /^[-•*]\s+/.exec(line), num = /^\d{1,2}[.)]\s+/.exec(line);
    const item = bullet || num;
    if (item) {
      const k = bullet ? 'ul' : 'ol';
      if (!list || kind !== k) { list = el(k); kind = k; box.append(list); }
      const row = own() && bullet ? irow(line.slice(item[0].length)) : null;
      if (row) { list.className = 'irows'; list.append(row); continue; }
      const li = el('li'); inline(li, line.slice(item[0].length), sources, order); list.append(li);
    } else { list = null; const p = el('p'); inline(p, line, sources, order); box.append(p); }
  }
}
function avatar() { const t = $('mark'); const s = t.content.firstElementChild.cloneNode(true); const d = el('div', 'av'); d.append(s); return d; }
function fileLine(name) { const f = el('span', 'fileline'); const ic = $('fileicon').content.firstElementChild.cloneNode(true); f.append(ic, el('span', null, name)); return f; }
function bubble(role, text, file, cards, ai) {
  const m = el('div', 'msg ' + (role === 'user' ? 'you' : 'bot'));
  ${/* 30 Nov (compliance review item 8): an answer a model wrote is marked for machines (AI Act Art. 50(2)), kept with the conversation. */""}
  if (ai !== undefined) m.setAttribute('data-ai-generated', ai ? 'true' : 'false');
  if (role === 'user') {
    m.append(el('span', 'who', C.you));
    if (file) m.append(fileLine(file));
    m.append(el('div', 'txt', text));
  } else { m.append(avatar(), el('span', 'who', C.purser)); const b = el('div', 'body'); m.append(b); draw(b, text, []); if (Array.isArray(cards) && cards.length) { const box = el('div', 'cards'); for (const c of cards) box.append(renderCard(c)); m.append(box); } }
  chat.append(m);
  return m;
}
${/* The first question (21 Nov, Max: the hero goes, the thread grows from the question box as it moves to the foot): the
   empty state fades and slides up, the box glides from the centre to its place, the thread rises in. Reduced motion: at once. */""}
function leaveEmpty() {
  const b = document.body;
  if (!b.classList.contains('empty')) { hello.hidden = true; return; }
  let calm = true; try { calm = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
  const comp = form, before = comp.getBoundingClientRect().top;
  const swap = () => {
    hello.hidden = true; b.classList.remove('empty'); hello.classList.remove('leaving');
    if (calm || !comp.animate) return;
    const after = comp.getBoundingClientRect().top;
    comp.animate([{ transform: 'translateY(' + (before - after) + 'px)' }, { transform: 'none' }], { duration: 350, easing: 'cubic-bezier(.2,.7,.2,1)' });
    chat.animate([{ opacity: 0, transform: 'translateY(28px)' }, { opacity: 1, transform: 'none' }], { duration: 350, easing: 'cubic-bezier(.2,.7,.2,1)' });
  };
  if (calm || !hello.animate) { swap(); return; }
  hello.classList.add('leaving');
  hello.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-18px)' }], { duration: 220, easing: 'ease-in', fill: 'forwards' }).finished.then(swap, swap);
}
${/* ---- 21 Nov (Max's mockups): the answer's cards, the step tracker, the follow-ups and the invoice's detail panel ----
   Every value is the demo company's record as the agent's read returned it (./cards.ts), put on the page as text. */""}
const mk = (tag, cls, kids) => { const e = el(tag, cls); for (const k of kids) if (k != null) e.append(k); return e; };
const ico = (id) => { const t = $('ic-' + id); const n = t ? t.content.firstElementChild.cloneNode(true) : el('span'); return n; };
function money(cur, v) { const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(v || '')); if (!m) return (cur ? cur + ' ' : '') + String(v || ''); return (cur ? cur + ' ' : '') + m[1] + m[2].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + ((m[3] || '') + '00').slice(0, 2); }
function day(iso) { const d = new Date(String(iso || '').slice(0, 10) + 'T12:00:00Z'); return isNaN(d) ? String(iso || '') : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); }
${/* How far an invoice got, from its own record: read, checked, approved (the CFO's Face ID), paid (the demo's simulated bank). */""}
function stepsOf(r) {
  const S2 = C.stepSub, paid = !!r.paid_at || r.status === 'paid', waits = r.status === 'waiting_cfo' && !r.payment, lost = r.payment === 'unfinished';
  return [
    { k: C.steps.read, sub: /^claude(-scan)?(:|$)/.test(r.read_by || '') ? S2.readAgent : S2.readCode, st: 'done' },
    { k: C.steps.check, sub: r.findings ? S2.checkFlag : S2.check, st: r.findings ? 'warn' : 'done' },
    { k: C.steps.approve, sub: paid ? S2.approveDone : waits ? S2.approveNow : r.payment ? r.status_words : S2.approveBlocked, st: paid || r.payment && !lost ? 'done' : waits ? 'now' : 'blocked' },
    { k: C.steps.pay, sub: paid ? S2.payDone + ' ' + day(r.paid_at) : lost ? '' : S2.pay, st: paid ? 'done' : 'todo' },
  ];
}
function tracker(r) {
  const ol = el('ol', 'track'); ol.setAttribute('aria-label', r.vendor + ' ' + r.invoice_no);
  stepsOf(r).forEach((x, i) => { const d = el('span', 'dot2'); if (x.st === 'done') d.append(ico('check')); else d.textContent = String(i + 1); ol.append(mk('li', x.st, [d, el('span', null, x.k), el('small', null, x.sub)])); });
  return ol;
}
let DETAIL_OPEN = null;
function renderCard(card) {
  const wrap = el('div', 'cardset');
  if (!card || card.kind !== 'invoices' || !Array.isArray(card.items)) return wrap;
  if (own()) {
    const ul = el('ul', 'irows'); for (const r of card.items) { const li = irow(r.vendor + ' (' + String(r.invoice_no).replace(/[()]/g, ' ') + '), ' + money(r.currency, r.total).replace(' ', '\u00a0') + ' [' + r.id + ']'); if (li) ul.append(li); }
    const b = el('div', 'body'); if (ul.firstChild) { b.append(ul); wrap.append(b); } return wrap;
  }
  const box = el('div', 'icard'); box.append(el('p', 'ih', card.title || ''));
  const ul = el('ul');
  for (const r of card.items) {
    const rv = el('button', 'rv', C.review + ' →'); rv.type = 'button'; rv.addEventListener('click', () => openDetail(r));
    const fi = el('span', 'fi'); fi.append(ico('file'));
    const li = mk('li', null, [fi, mk('p', 'who', [el('b', null, r.vendor), el('span', null, r.invoice_no + ' · ' + C.due + ' ' + day(r.due_date))]), el('span', 'amt', money(r.currency, r.total)), rv]);
    if (r.status_words) li.append(el('p', 'st', r.status_words));
    ul.append(li);
  }
  box.append(ul); wrap.append(box);
  const first = card.items.find((x) => x.status === 'waiting_cfo' && !x.payment) || (card.items.length === 1 ? card.items[0] : null);
  if (first) {
    wrap.append(tracker(first));
    const f = el('ul', 'fups');
    const chip = (icon, label, fn) => { const b = el('button', null); b.type = 'button'; b.append(ico(icon), label); b.addEventListener('click', fn); const li = el('li'); li.append(b); return li; };
    f.append(chip('check', C.reviewApprove, () => openDetail(first)), chip('eye', C.showChecks, () => ask('Show the checks on invoice ' + first.id + '.')), chip('layers', C.viewEvidence, () => openDetail(first, true)));
    wrap.append(f);
  }
  return wrap;
}
const detail = $('detail'), detailHome = detail ? [...detail.childNodes] : [];
function closeDetail() { if (!detail) return; detail.replaceChildren(...detailHome); detail.classList.remove('open'); DETAIL_OPEN = null; }
function openDetail(r, evidenceFirst) {
  if (!detail) { const hash = '#/invoices/' + r.id; try { parent.postMessage({ type: 'purser-ask:navigate', hash }, location.origin); } catch (e) {} return; }
  DETAIL_OPEN = r.id;
  const x = el('button', 'ib xb'); x.type = 'button'; x.setAttribute('aria-label', C.detailClose); x.title = C.detailClose; x.append(ico('x')); x.addEventListener('click', closeDetail);
  const fi = el('span', 'fi'); fi.append(ico('file'));
  const head = mk('div', 'dh', [fi, mk('div', 'grow', [el('b', null, r.vendor), el('span', null, r.invoice_no)]), x]);
  const dl = el('dl'); const row = (k, v) => { if (v) dl.append(el('dt', null, k), el('dd', null, v)); };
  row(C.due, day(r.due_date)); row(C.payee, r.vendor); row(C.account, r.account); row(C.method, C.methodDemo);
  const vs = el('ol', 'vs'); const S3 = stepsOf(r);
  ${/* A review note a model wrote is marked for machines (30 Nov, compliance review item 8; AI Act Art. 50(2)). */""}
  const vrow = (st, label, sub, ai) => { const li = el('li', st); li.append(el('span', 'vd'), el('span', null, label)); if (sub) { const s = el('small', null, sub); if (typeof ai === 'boolean') s.setAttribute('data-ai-generated', ai ? 'true' : 'false'); li.append(s); } vs.append(li); };
  vrow('done', C.vRead, S3[0].sub); vrow(S3[1].st, r.findings ? C.vCheckFlag : C.vCheck, r.review_note || '', r.review_note ? r.review_ai_generated : undefined); vrow(S3[2].st, C.vApprove, S3[2].st === 'now' ? C.vApproveNow : S3[2].sub); vrow(S3[3].st, C.vPay, S3[3].sub);
  const ev = el('ul', 'ev');
  const link = (href, label) => { const a = el('a', null, label); a.href = href; if (/^https?:/.test(href)) { a.target = '_blank'; a.rel = 'noopener'; } a.append(ico('ext')); const li = el('li'); li.append(a); ev.append(li); };
  link('/#/invoices/' + encodeURIComponent(r.id), C.evInvoice); link(CFG.site + '/proof#pf-policy', C.evPolicy); link(CFG.site + '/proof#pf-passkey', C.evSigned); link(CFG.site + '/proof#pf-rail', C.evRail); link(CFG.site + '/proof#pf-verify', C.evVerify);
  const parts = [head, el('p', 'big', money(r.currency, r.total))];
  if (r.status_words) parts.push(el('span', 'pill', r.status_words));
  parts.push(dl, mk('section', null, [el('h3', null, C.verification), vs]));
  const evs = el('section'); evs.append(el('h3', null, C.evidence), ev);
  if (evidenceFirst) parts.splice(2, 0, evs); else parts.push(evs);
  if (r.status === 'waiting_cfo' && !r.payment) {
    ${/* Only the CFO approves, on the invoice's own page in Purser Cloud, with a passkey: this opens that page, never acts. */""}
    const a = el('a', 'approve'); a.href = '/#/invoices/' + encodeURIComponent(r.id); a.append(ico('face'), C.approve);
    parts.push(a, el('p', 'anote', C.approveNote));
  }
  detail.replaceChildren(...parts);
  detail.classList.add('open'); detail.scrollTop = 0; x.focus({ preventScroll: true });
}
${/* ---- The conversations, kept in this browser only (localStorage; no server keeps them) ---- */""}
const CKEY = 'purser.ask.convos';
let CONVO = (() => { try { return sessionStorage.getItem('purser.ask.convo') || ''; } catch (e) { return ''; } })();
function convos() { try { const a = JSON.parse(localStorage.getItem(CKEY) || '[]'); return Array.isArray(a) ? a.filter((c) => c && typeof c.id === 'string' && Array.isArray(c.turns)) : []; } catch (e) { return []; } }
function keepConvo() {
  ${/* A company's figures are never kept in the browser's storage: closed or signed out, they are gone. */""}
  if (own()) return;
  if (!history.length) return;
  if (!CONVO) { CONVO = 'c' + Date.now().toString(36); try { sessionStorage.setItem('purser.ask.convo', CONVO); } catch (e) {} }
  const all = convos().filter((c) => c.id !== CONVO);
  const first = history.find((t) => t.role === 'user');
  all.unshift({ id: CONVO, title: first ? first.text.slice(0, 60) : '', at: Date.now(), turns: history.slice(-12) });
  try { localStorage.setItem(CKEY, JSON.stringify(all.slice(0, 12))); } catch (e) {}
  drawConvos();
}
function drawConvos() {
  const ol = $('convos'); if (!ol) return; ol.textContent = '';
  const all = convos();
  if (!all.length) { ol.append(el('li', 'none', C.convosEmpty)); return; }
  for (const c of all) { const b = el('button', null, c.title || '…'); b.type = 'button'; if (c.id === CONVO) b.setAttribute('aria-current', 'true'); b.addEventListener('click', () => loadConvo(c)); const li = el('li'); li.append(b); ol.append(li); }
}
function loadConvo(c) {
  history = c.turns.filter((t) => t && (t.role === 'user' || t.role === 'assistant') && typeof t.text === 'string');
  CONVO = c.id; try { sessionStorage.setItem('purser.ask.convo', CONVO); } catch (e) {}
  chat.textContent = ''; closeDetail();
  for (const t of history) bubble(t.role, t.text, typeof t.file === 'string' ? t.file : null, t.cards, t.role === 'assistant' && typeof t.ai === 'boolean' ? t.ai : undefined);
  hello.hidden = history.length > 0; document.body.classList.toggle('empty', !history.length && !CFG.embed); save(); drawConvos(); $('side') && $('side').classList.remove('open'); scroll();
}
${/* The model that answered, as people name it (claude-haiku-5-5: Claude Haiku 5.5); any other id as it is. */""}
const modelName = (id) => { const x = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(id || ''); return x ? 'Claude ' + x[1][0].toUpperCase() + x[1].slice(1) + ' ' + x[2] + (x[3] ? '.' + x[3] : '') : id || 'Claude'; };
function meta(m, sources, cited, mode, note, reason, model) {
  const box = el('div', 'meta');
  const shown = cited.length ? cited.map((n) => sources[n - 1]).filter(Boolean) : sources.filter((s) => s.kind !== 'data').slice(0, 3);
  ${/* Inside a company the source stands behind its sentence already. */""}
  if (shown.length && !own()) {
    ${/* The label only over chips it heads (26 Nov: an empty "Sources" no more). */""}
    box.append(el('span', 'mh', cited.length ? C.sources : C.related));
    const ol = el('ol');
    for (const [i, s] of shown.entries()) {
      const li = el('li');
      const link = s.kind !== 'data' && okHost(s.url);
      const a = el(link ? 'a' : 'span', 'src' + (s.kind === 'data' ? ' data' : ''));
      if (link) { a.href = s.url; a.target = '_blank'; a.rel = 'noopener'; }
      a.title = s.title;
      ${/* Numbered as the answer's chips are: the order of use (cited is in that order), not the passage's place. */""}
      a.append(el('b', null, String(i + 1)), el('span', null, s.title + (s.kind === 'data' ? ' (' + C.demo + ')' : '')));
      li.append(a); ol.append(li);
    }
    box.append(ol);
  }
  if (note) box.append(el('p', 'note', note));
  railSources(shown);
  box.append(el('span', 'how', (mode === 'live' ? (own() ? C.ownLive.replace('{model}', modelName(model)) : C.live) : mode === 'refused' ? C.refused : mode === 'records' ? (own() ? C.ownRecords : C.records) : C.docs) + (reason && mode !== 'live' && mode !== 'refused' ? ' ' + reason : '')));
  m.append(box);
}
${/* The rail's sources: each source an answer cited, once, newest first (the page on a wide screen). */""}
const RAIL = new Set();
function railSources(list) {
  const ol = $('rsrc'); if (!ol) return;
  for (const s of list) {
    if (RAIL.has(s.title)) continue; RAIL.add(s.title);
    const empty = ol.querySelector('.empty'); if (empty) empty.remove();
    const link = s.kind !== 'data' && okHost(s.url);
    const a = el(link ? 'a' : 'span', 'src' + (s.kind === 'data' ? ' data' : ''));
    if (link) { a.href = s.url; a.target = '_blank'; a.rel = 'noopener'; }
    a.title = s.title; a.append(el('span', null, s.title + (s.kind === 'data' ? ' (' + C.demo + ')' : '')));
    const li = el('li'); li.append(a); ol.prepend(li);
  }
}
function step(list, ev) {
  let li = list.querySelector('[data-id="' + ev.id + '"]');
  if (!li) { const ti = el('span', 'ti'); ti.append(ico((CFG.ticons || {})[ev.tool] || 'spark')); li = el('li', 'step'); li.dataset.id = ev.id; li.append(ti, el('span', 'tx'), el('span', 'si')); list.append(li); }
  ${/* The fold of the agent's steps shows once there is one, with how many. */""}
  const tr = list.closest('.trace'); if (tr) { tr.hidden = false; const tc = tr.querySelector('.tc'); if (tc) tc.textContent = String(list.children.length); }
  li.className = 'step ' + (ev.state === 'run' ? 'run' : ev.ok ? 'done' : 'err');
  const tx = li.querySelector('.tx'); tx.textContent = '';
  tx.append(el('span', 'sl', ev.label || C.thinking));
  if (ev.detail) tx.append(el('span', 'sd', ' · ' + ev.detail));
}
function scroll() { scroller.scrollTop = scroller.scrollHeight; }
function counter() { const left = CFG.max - q.value.length; count.textContent = left < 120 ? left + ' ' + C.counter : ''; }
function grow() { q.style.height = ''; if (q.value) q.style.height = Math.min(q.scrollHeight, 160) + 'px'; }
function ready() { send.disabled = busy || (!q.value.trim()); for (const b of document.querySelectorAll('#hello button[data-q]')) b.disabled = busy; }

${/* One file, checked here first (the server checks again): its type, its size, then read as base64 in this tab only. */""}
const EXT = { pdf: 'application/pdf', csv: 'text/csv', txt: 'text/plain', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
function clearFile() { pending = null; att.hidden = true; fname.textContent = ''; fsize.textContent = ''; fileIn.value = ''; }
function fileError(msg) { ferr.textContent = msg; ferr.hidden = !msg; }
function take(f) {
  fileError('');
  if (!f) return;
  const ext = (f.name.split('.').pop() || '').toLowerCase();
  const type = CFG.types.includes(f.type) ? f.type : EXT[ext];
  if (!type) { clearFile(); fileError(C.fileType); return; }
  if (f.size > CFG.maxBytes) { clearFile(); fileError(C.fileTooBig); return; }
  const r = new FileReader();
  r.onload = () => {
    const s = String(r.result || ''); const i = s.indexOf(',');
    if (i < 0) { fileError(C.fileRead); return; }
    pending = { name: f.name, type, data: s.slice(i + 1) };
    fname.textContent = f.name; fsize.textContent = kb(f.size); att.hidden = false; ready(); q.focus();
  };
  r.onerror = () => fileError(C.fileRead);
  r.readAsDataURL(f);
}

${/* A signed-in company's question: the console asks it (POST /v1/ask/company) with its own session and passes the lines on,
   through a port only this frame and its parent hold. This page never holds the session: the console opens it in a sandbox of its own (ASK_BUTTON_JS), so it can't read the console's page or storage. */""}
function askOwn(payload) {
  return new Promise((resolve, reject) => {
    const ch = new MessageChannel(), wait = setTimeout(() => reject(new Error(C.error)), 60000);
    const body = new ReadableStream({ start(out) {
      ch.port1.onmessage = (e) => {
        const d = e.data || {};
        if (d.head) { clearTimeout(wait); resolve({ ok: !!d.ok, body, json: async () => ({ message: typeof d.message === 'string' ? d.message : '' }) }); }
        else if (typeof d.text === 'string') out.enqueue(new TextEncoder().encode(d.text));
        else if (d.end) { clearTimeout(wait); try { out.close(); } catch (x) {} ch.port1.close(); reject(new Error(C.error)); }
      };
    } });
    parent.postMessage({ type: 'purser-ask:company', payload }, location.origin, [ch.port2]);
  });
}
async function ask(question) {
  question = question.trim();
  if (!question || busy) return;
  const file = pending;
  busy = true; ready(); q.value = ''; counter(); grow(); clearFile(); fileError('');
  leaveEmpty();
  bubble('user', question, file && file.name);
  const m = el('div', 'msg bot'); m.setAttribute('aria-busy', 'true');
  m.append(avatar(), el('span', 'who', C.purser));
  const steps = el('ol', 'steps'); steps.setAttribute('aria-label', 'What the agent read');
  const body = el('div', 'body');
  const wait = el('span', 'thinking'); const dots = el('span', 'typing'); dots.setAttribute('aria-hidden', 'true'); dots.append(el('i'), el('i'), el('i')); wait.append(dots, el('span', null, C.thinking)); body.append(wait);
  ${/* 26 Nov (Max: "a real agent"): the steps in a fold, open, each with its tool's icon; the person can close it. */""}
  const trace = el('details', 'trace'); trace.open = true; trace.hidden = true; const tsum = el('summary'); tsum.append(el('span', null, C.steps2), el('span', 'tc')); trace.append(tsum, steps);
  m.append(trace, body);
  chat.append(m); scroll();
  say.textContent = C.sending;
  let text = '', sources = [], done = null, settled = false; const cards = [], cardBox = el('div', 'cards'); const te = termStart(question);
  try {
    const payload = { question, history: history.slice(-6).map((t) => ({ role: t.role, text: t.text })) };
    const mine = own() && !file;
    if (CTX) payload.context = mine ? { kind: CTX.kind, ...(CTX.id ? { id: CTX.id } : {}) } : CTX;
    if (file) payload.attachment = { name: file.name, type: file.type, data: file.data };
    const r = mine ? await askOwn(payload) : await fetch('/v1/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    if (!r.ok || !r.body) {
      let msg = C.error; try { const j = await r.json(); if (j && (j.message || j.error)) msg = j.message || j.error; } catch (e) {}
      throw new Error(msg);
    }
    const rd = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { value, done: end } = await rd.read();
      if (end) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        const ev = JSON.parse(line);
        if (ev.type === 'meta') { sources = ev.sources || []; if (typeof ev.live === 'boolean') setLive(ev.live); }
        else if (ev.type === 'source' && ev.source) sources.push(ev.source);
        else if (ev.type === 'step') { step(steps, ev); if (ev.state !== 'run') { te.steps.push({ tool: String(ev.tool || ''), args: String(ev.args || ''), label: ev.label || '', detail: ev.detail || '', ok: !!ev.ok }); termDraw(); } if (!text) { body.textContent = ''; body.append(wait); } scroll(); }
        else if (ev.type === 'delta') { text += ev.text; draw(body, text, sources); scroll(); }
        else if (ev.type === 'reset') { text = ev.text; if (text) draw(body, text, sources); else { body.textContent = ''; body.append(wait); } }
        else if (ev.type === 'card' && ev.card) { const ls = te.steps[te.steps.length - 1]; if (ls) { ls.rows = termRows(ev.card); termDraw(); } cards.push(ev.card); if (!cardBox.isConnected) body.after(cardBox); cardBox.append(renderCard(ev.card)); scroll(); }
        else if (ev.type === 'done') done = ev;
      }
    }
    if (!done) throw new Error(C.error);
    draw(body, text, sources);
    meta(m, sources, done.cited || [], done.mode, done.note, done.reason, done.provenance && done.provenance.model);
    ${/* Code read it: there is no agent whose steps to show. */""}
    if (own() && done.mode !== 'live') trace.remove();
    m.setAttribute('data-ai-generated', done.ai_generated ? 'true' : 'false');
    te.sources = (done.cited || []).map((n, i) => sources[n - 1] ? '[' + (i + 1) + '] ' + sources[n - 1].title : '').filter(Boolean);
    te.end = { ok: true, words: (done.mode === 'live' ? 'answered · Claude' : done.mode === 'refused' ? 'answered by Purser\'s code' : done.mode === 'records' ? 'read by Purser\'s code' : 'answered from the docs') + ' · ' + te.sources.length + ' source' + (te.sources.length === 1 ? '' : 's') + ' · read-only' };
    termSave(); termDraw();
    history.push({ role: 'user', text: question, file: file ? file.name : null }, { role: 'assistant', text: renumbered(text, sources).slice(0, 1200), ai: !!done.ai_generated, ...(cards.length ? { cards } : {}) });
    save(); keepConvo();
    ${/* The extras (./extras.ts): Chart, Listen and Save as PDF under the answer; read aloud when it was asked by voice. */""}
    document.dispatchEvent(new CustomEvent('purser-ask:answered', { detail: { m, text, cards } }));
    say.textContent = C.purser + ': ' + text.replace(/ ?\[[^\]\n]{1,64}\]/g, '').replace(/\*\*/g, '');
    ${/* A long answer: its question at the top of the view, so it reads from its start. */""}
    if (m.offsetHeight > scroller.clientHeight * 0.8 && m.previousElementSibling) { m.previousElementSibling.scrollIntoView({ block: 'start' }); settled = true; }
  } catch (e) {
    te.end = { ok: false, words: (e && e.message) || C.error }; termSave(); termDraw();
    draw(body, (e && e.message) || C.error, []);
    m.classList.add('err');
    say.textContent = (e && e.message) || C.error;
  } finally {
    m.removeAttribute('aria-busy');
    busy = false; ready(); if (!settled) scroll(); toQ();
  }
}

form.addEventListener('submit', (e) => { e.preventDefault(); ask(q.value); });
q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(q.value); } });
q.addEventListener('input', () => { counter(); grow(); ready(); });
fileIn.addEventListener('change', () => take(fileIn.files && fileIn.files[0]));
$('clip').addEventListener('click', () => fileIn.click());
if ($('dz')) $('dz').addEventListener('click', () => fileIn.click());
unatt.addEventListener('click', () => { clearFile(); fileError(''); q.focus(); });
${/* A file dropped anywhere on the chat. */""}
let depth = 0;
const hasFile = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
document.addEventListener('dragenter', (e) => { if (!hasFile(e)) return; e.preventDefault(); depth++; drop.hidden = false; });
document.addEventListener('dragover', (e) => { if (hasFile(e)) e.preventDefault(); });
document.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) drop.hidden = true; });
document.addEventListener('drop', (e) => { if (!hasFile(e)) return; e.preventDefault(); depth = 0; drop.hidden = true; if (!own()) take(e.dataTransfer.files[0]); });
for (const b of hello.querySelectorAll('button[data-q]')) b.addEventListener('click', () => ask(b.dataset.q));
${/* The page Ask Purser is open on (./context.ts): from the address on load, then from the console's button as the person
   moves (a message from the frame's own parent, this origin only). In the panel its three quick actions are the empty
   state's suggestions (else the questions about Purser, jury mode); the page itself one muted line over the question box.
   An approval is the CFO's, on its own page: the panel can open that page, never act. */""}
let CTX = parseCtx(CFG.ctx);
const ctxbar = $('ctxbar');
function drawCtx() {
  document.body.classList.toggle('has-ctx', !!CTX);
  if (CFG.embed) {
    const mine = own(); document.body.classList.toggle('own-co', mine); $('hh').textContent = mine ? C.helpHead : C.juryHead; $('hl').textContent = mine ? C.ownLine : C.juryLine; q.placeholder = mine ? C.ownAsk : C.placeholder; if (mine) setLive(false); if ($('ainote')) $('ainote').textContent = mine ? C.ownNotice : C.aiNotice;
    const sug = $('sugctx'); sug.textContent = '';
    if (CTX) for (const x of mine ? ownQuick(CTX) : quickOf(CTX)) { const b = el('button', 'act'); b.type = 'button'; b.dataset.q = x.q; b.dataset.k = x.key; b.append(el('span', null, x.label)); b.disabled = busy; b.addEventListener('click', () => ask(x.q)); const li = el('li'); li.append(b); sug.append(li); }
  }
  if (!ctxbar) return;
  ctxbar.hidden = !CTX; if (!CTX) return;
  $('ctxl').textContent = ctxLabel(CTX); $('ctxd').textContent = '· ' + (CTX.demo ? C.demoCompany : C.ownCompany);
  const old = ctxbar.querySelector('.qa-go'); if (old) old.remove();
  const hash = CFG.embed ? approvalOf(CTX) : null;
  if (hash) { const a = el('button', 'qa-go', own() ? C.ownOpen : QUICK.open); a.type = 'button'; a.setAttribute('aria-label', own() ? C.ownOpen : QUICK.openLabel); a.addEventListener('click', () => { try { parent.postMessage({ type: 'purser-ask:navigate', hash }, location.origin); } catch (e) {} }); ctxbar.append(a); }
}
drawCtx();
addEventListener('message', (e) => { if (e.origin !== location.origin || e.source !== parent || !e.data || e.data.type !== 'purser-ask:context') return; const was = own(), at = CTX && CTX.kind + '/' + (CTX.id || ''); CTX = parseCtx(e.data.ctx);
  ${/* On another page of the company, "this invoice" is the one open now: the talk stays on screen, the next question starts fresh. */""}
  if (own() && at !== (CTX && CTX.kind + '/' + (CTX.id || ''))) history = [];
  if (was !== own()) { history = []; TERM = []; chat.textContent = ''; hello.hidden = false; termDraw(); } drawCtx(); });
${/* A question typed in the console's own field (its home page, its search): asked here as if it were typed here. */""}
addEventListener('message', (e) => { if (e.origin !== location.origin || e.source !== parent || !e.data || e.data.type !== 'purser-ask:question') return; const x = e.data.q; if (typeof x === 'string' && x.trim() && x.length <= CFG.max && !busy) ask(x); });
const tterm = $('tterm'), termBox = $('term');
function termOn(on) { document.body.classList.toggle('term-on', on); if (termBox) termBox.hidden = !on; if (tterm) tterm.setAttribute('aria-pressed', on ? 'true' : 'false'); if (on) { termDraw(); scroll(); } }
if (tterm) tterm.addEventListener('click', () => { const on = !document.body.classList.contains('term-on'); termOn(on); try { sessionStorage.setItem('purser.ask.termon', on ? '1' : '0'); } catch (e) {} });
try { if (sessionStorage.getItem('purser.ask.termon') === '1') termOn(true); } catch (e) {}
if ($('tcopy')) $('tcopy').addEventListener('click', () => { const b = $('tcopy'); try { navigator.clipboard.writeText($('tout').dataset.plain || '').then(() => { b.textContent = C.copied; setTimeout(() => { b.textContent = C.copy; }, 1400); }, () => {}); } catch (e) {} });
const reset = $('reset');
if (reset) reset.addEventListener('click', () => { history = []; save(); TERM = []; termSave(); termDraw(); CONVO = ''; try { sessionStorage.removeItem('purser.ask.convo'); } catch (e) {} chat.textContent = ''; hello.hidden = false; if (!CFG.embed) document.body.classList.add('empty'); say.textContent = ''; clearFile(); fileError(''); closeDetail(); drawConvos(); q.focus(); });
drawConvos();
${/* The panel of what the agent can read: closed unless asked; the choice kept in this browser (it may refuse: then not kept). */""}
const ptog = $('ptog');
const panelOn = (on) => { document.body.classList.toggle('panel', on); if (ptog) ptog.setAttribute('aria-expanded', on ? 'true' : 'false'); };
try { panelOn(localStorage.getItem('purser.ask.panel') === '1'); } catch (e) { panelOn(false); }
if (ptog) ptog.addEventListener('click', () => { const on = !document.body.classList.contains('panel'); panelOn(on); try { localStorage.setItem('purser.ask.panel', on ? '1' : '0'); } catch (e) {} });
${/* The menu on a narrow screen; ⌘K (Ctrl+K) to the question box; the composer's plus opens the four actions. */""}
const side = $('side'), menuB = $('menu-b');
if (menuB && side) menuB.addEventListener('click', () => { const on = side.classList.toggle('open'); menuB.setAttribute('aria-expanded', on ? 'true' : 'false'); });
document.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); q.focus(); } if (e.key === 'Escape' && detail && detail.classList.contains('open')) closeDetail(); });
const plus = $('plus'), actMenu = $('actmenu');
if (plus && actMenu) plus.addEventListener('click', () => { const on = actMenu.hidden; actMenu.hidden = !on; plus.setAttribute('aria-expanded', on ? 'true' : 'false'); });
for (const b of document.querySelectorAll('#actmenu button[data-q]')) b.addEventListener('click', () => { actMenu.hidden = true; plus.setAttribute('aria-expanded', 'false'); ask(b.dataset.q); });
const close = $('close');
const bye = () => { try { parent.postMessage({ type: 'purser-ask:close' }, location.origin); } catch (e) {} };
if (close) close.addEventListener('click', bye);
if (CFG.embed) document.addEventListener('keydown', (e) => { if (e.key === 'Escape') bye(); });
${/* The conversation of this tab, if it had one. */""}
if (!own()) try { const old = JSON.parse(sessionStorage.getItem(KEY) || '[]'); if (Array.isArray(old)) for (const t of old) if (t && (t.role === 'user' || t.role === 'assistant') && typeof t.text === 'string') { history.push(t); bubble(t.role, t.text, typeof t.file === 'string' ? t.file : null, t.cards, t.role === 'assistant' && typeof t.ai === 'boolean' ? t.ai : undefined); } } catch (e) {}
if (history.length) { hello.hidden = true; document.body.classList.remove('empty'); scroll(); }
ready();
const pre = new URLSearchParams(location.search).get('q');
if (pre && pre.length <= CFG.max) ask(pre);
if (CFG.embed) { toQ(); addEventListener('focus', () => { if (document.activeElement === document.body) toQ(); }); }
`;

/**
 * What the person views, as one small muted line over the question box ("Viewing Overview · demo data"), with one quiet
 * link to the page where the CFO approves (the panel only; it opens that page, never acts). Drawn as markup for the
 * first paint; the script redraws it as the person moves. 26 Nov (Max: "busy"): the four chips went; the page's quick
 * actions are the empty state's suggestions.
 */
function ctxBar(c: AskContext | null, embed: boolean, lang: Lang = "en"): string {
  const C = COPY[lang], nl = lang === "nl";
  const hash = embed ? approvalHash(c) : null;
  const go = hash && ASK_NAV.test(hash) ? `<button type="button" class="qa-go" aria-label="${esc(nl ? ASK_CONTEXT_NL.openLabel : OPEN_APPROVAL_LABEL)}">${esc(nl ? ASK_CONTEXT_NL.open : OPEN_APPROVAL)}</button>` : "";
  const label = (x: AskContext) => (nl ? `${ASK_CONTEXT_NL.titles[x.kind]}${x.id && (x.kind === "invoice" || x.kind === "payment") ? ` ${x.id}` : ""}` : contextLabel(x));
  return `<div class="ctxbar" id="ctxbar"${c ? "" : " hidden"}><p class="ctx-now"><span class="ctx-k">${esc(C.viewing)}</span> <b id="ctxl">${c ? esc(label(c)) : ""}</b> <span class="ctx-d" id="ctxd">${c ? esc(`· ${c.demo ? C.demoCompany : C.ownCompany}`) : ""}</span></p>${go}</div>`;
}

/** The header's strip: what the agent reads from, each with its mark, a dot and what it is (its title and, for a screen reader, its words). */
function conns(live: boolean, lang: Lang = "en"): string {
  const C = COPY[lang], nl = lang === "nl";
  // 26 Nov (Max: "Reads from is too busy, only the symbols"): the marks alone, each named in its title and for a screen reader.
  return `<ul class="cx" aria-label="${esc(C.reads)}">${ASK_CONNECTIONS.map((x) => {
    const what = x.key === "claude" ? (nl ? ASK_CONNECTIONS_NL[live ? "claude_live" : "claude_off"] : live ? "live, answers here" : "off here: docs only") : nl ? ASK_CONNECTIONS_NL[x.key] ?? x.what : x.what;
    const mark = x.key === "t0" ? `<span class="t0" aria-hidden="true">T:0</span>` : `<i class="m m-${x.key}" aria-hidden="true"></i>`;
    return `<li title="${esc(`${x.name}: ${what}`)}">${mark}<span class="sr">${esc(`${x.name}: ${what}`)}</span><b class="d${x.key === "claude" ? (live ? " on" : " off") : ""}"${x.key === "claude" ? ' id="cxd"' : ""} aria-hidden="true"></b></li>`;
  }).join("")}</ul>`;
}

/** The page: the chat, standalone (the site's header) or embedded (?embed=1, a bar with a close button). `live`: Claude answers here now. */
export function askPage(n: string, o: { embed: boolean; live?: boolean; context?: AskContext | null; waiting?: number | null; lang?: Lang; origin?: string }): string {
  const lang: Lang = o.lang === "nl" ? "nl" : "en", nl = lang === "nl";
  const C = COPY[lang];
  const live = o.live ?? false;
  const ctx = o.context ?? null;
  const app = !o.embed;
  const talk = elsewhere()?.speaks ? { talk: "/v1/azure/ask" } : {}, script = SCRIPT.replace("__CONTEXT__", () => contextJs(lang)).replace("__LINKS__", () => `const linkAllowed = ${linkAllowed.toString()};`).replace("__COPY__", () => json(C)).replace("__CFG__", () => json({ ...talk, embed: o.embed, ctx, site: SITE_ORIGIN, nav: ASK_NAV.source, ticons: TOOL_ICON, max: QUESTION_MAX, maxBytes: ATTACH_MAX_BYTES, types: ATTACH_TYPES, hosts: LINK_HOSTS }));
  // The status: "Claude connected · live" only when Claude answers here now; else docs-only mode, said as plainly.
  const bar = `<header class="bar">${app ? `<button class="ib menu-b" id="menu-b" type="button" aria-label="${esc(C.menu)}" aria-controls="side" aria-expanded="false">${icon("menu")}</button>` : ""}<span class="logo" aria-hidden="true">${icon("feather", 18)}</span><div class="grow"><h1>${esc(C.title)}</h1><p class="status"><span class="dot${live ? "" : " docs"}" id="sdot" aria-hidden="true"></span><span id="stext">${esc(live ? C.statusLive : C.statusDocs)}</span></p></div>`
    + `<button class="ib" id="tterm" type="button" aria-pressed="false" aria-controls="term" aria-label="${esc(C.termLabel)}" title="${esc(C.term)}">${icon("term", 18)}</button>`
    + (app ? `<button class="ib pt" id="ptog" type="button" aria-controls="detail" aria-expanded="false" aria-label="${esc(C.canRead)}" title="${esc(C.canRead)}">${icon("layers", 18)}</button>` : `<button class="ib" id="reset" type="button" aria-label="${esc(C.newChat)}" title="${esc(C.newChat)}">${icon("plus")}</button>`)
    + (o.embed ? `<a class="ib" href="${ASK_PATH}" target="_blank" rel="noopener" aria-label="${esc(C.full)}" title="${esc(C.full)}">${icon("out", 17)}</a><button class="ib" id="close" type="button" aria-label="${esc(C.close)}" title="${esc(C.close)}">${icon("x")}</button>` : "")
    + `${conns(live, lang)}</header>`;
  // The empty state (21 Nov, Max's mockups): the mark, one question, one line, the read-only chip and four actions.
  const actButtons = ASK_ACTIONS.map((x) => `<li><button class="act" type="button" data-q="${esc(x.q)}">${icon(x.icon, 16)}<span>${esc(x.label)}</span></button></li>`).join("");
  // In the floating panel (embed), 26 Nov (Max: "Claude-like; at most 3 suggestions, only on the empty state"): a small
  // mark, a greeting, one line and three suggestions. Opened from a page of Purser Cloud, the three quick actions that fit
  // that page (./context.ts); else jury mode (21 Nov, Max): three questions about Purser. The script redraws them as the
  // person moves; signed in to their own company the greeting is the console's.
  const own = o.embed && !!ctx && !ctx.demo;
  const ctxButtons = !ctx ? "" : (own ? ownQuestions(ctx, lang) : quickActions(ctx).map((x) => ({ ...x, label: nl ? ASK_CONTEXT_NL.labels[x.key] : x.label }))).map((x) => `<li><button class="act" type="button" data-q="${esc(x.q)}" data-k="${x.key}"><span>${esc(x.label)}</span></button></li>`).join("");
  // 26 Nov (Max: "a real agent: skills, integrations"): the panel opens on its skills, each one of its read-only tools,
  // the page's three quick actions over them when it is opened from a page of Purser Cloud, and one line on its limits.
  const skillButtons = ASK_SKILLS.map((x) => { const w = (nl && ASK_SKILLS_NL[x.tool]) || x; return `<li><button class="sk t-${x.tone}" type="button" data-q="${esc(x.q)}" data-tool="${x.tool}"><span class="ki">${icon(x.icon, 16)}</span><b>${esc(w.name)}</b><small>${esc(w.line)}</small></button></li>`; }).join("");
  const helloBlock = o.embed
    ? `<section class="hello" id="hello" aria-labelledby="hh"><h2 id="hh">${esc(own ? C.helpHead : C.juryHead)}</h2><p id="hl">${esc(own ? C.ownLine : C.juryLine)}</p>`
      + `<div class="forpage"><h3>${esc(C.forPage)}</h3><ul class="acts ctx" id="sugctx" aria-label="${esc(C.quick)}">${ctxButtons}</ul></div>`
      + `<h3 class="sr">${esc(C.suggestionsHead)}</h3><ul class="skills" aria-label="${esc(C.juryHead)}">${skillButtons}</ul></section>`
    : `<section class="hello app" id="hello" aria-labelledby="hh"><span class="lg">${icon("feather", 26)}</span><h2 id="hh">${esc(C.helpHead)}</h2><p>${esc(C.helpLine)}</p><p class="scope">${esc(C.scope)}</p>`
      + `<h3 class="sr">${esc(C.suggestionsHead)}</h3><ul class="acts">${actButtons}</ul></section>`;
  // The sidebar (a wide screen; a menu on a narrow one): New chat, the pages, the conversations kept in this browser only,
  // and the company: the demo company, said once and quietly.
  const nav: [string, string, string, string][] = [["chat", C.nav, ASK_PATH, ""], ["file", C.navInvoices, "/#/invoices", ""], ["swap", C.navPayments, "/#/transactions", ""], ["check", C.navApprovals, "/#/invoices?f=waiting_cfo", o.waiting ? String(o.waiting) : ""], ["layers", C.navEvidence, `${SITE_ORIGIN}/proof`, ""]];
  const side = `<nav class="side" id="side" aria-label="${esc(C.title)}"><button class="newchat" id="reset" type="button">${icon("plus")}${esc(C.newChat)}</button>`
    + `<ul class="nav">${nav.map(([i, w, h, badge], k) => `<li><a href="${esc(h)}"${k === 0 ? ' class="on" aria-current="page"' : ""}>${icon(i, 18)}${esc(w)}${badge ? `<span class="badge" aria-label="${esc(`${badge} waiting`)}">${esc(badge)}</span>` : ""}</a></li>`).join("")}</ul>`
    + `<section class="convos" aria-labelledby="cvh"><h2 id="cvh">${esc(C.convos)}</h2><p class="kept">${esc(C.convosKept)}</p><ol class="cv" id="convos"></ol></section>`
    + `<details class="co"><summary><span class="av" aria-hidden="true">N</span>${esc(C.company)}${icon("down", 16).replace("<svg", '<svg class="down"')}</summary><p>${esc(C.companyDemo)} <a href="/#/sign-in">${esc(C.companySignIn)}</a></p></details></nav>`;
  // The detail panel: what the agent can read, the sources cited so far and a drop zone, until an invoice is opened.
  const detailPanel = `<aside class="detail" id="detail" aria-label="${esc(C.detail)}"><section><h3>${esc(C.canRead)}</h3><ul class="reads2">${READS.map(([i, en], k) => [i, nl ? ASK_READS_NL[k] ?? en : en] as const).map(([i, w]) => `<li>${icon(i, 16)}${esc(w)}</li>`).join("")}</ul><p class="rnote">${esc(C.readNote)}</p></section>`
    + `<section><h3>${esc(C.recent)}</h3><ol class="rsrc" id="rsrc"><li class="empty">${esc(C.recentEmpty)}</li></ol></section>`
    + `<section><button class="dz" id="dz" type="button">${icon("upload", 22)}<span>${esc(C.dropHere)}</span><small>${esc(C.attachHint)}</small></button></section></aside>`;
  const composer = `<form class="composer" id="ask" autocomplete="off"><div class="drop" id="drop" hidden>${esc(C.drop)}</div>`
    + (app ? `<ul class="acts actmenu" id="actmenu" hidden aria-label="${esc(C.actionsLabel)}">${actButtons}</ul>` : "")
    + `<div class="box">`
    + `<div class="att" id="att" hidden>${icon("file", 16)}<span class="fn" id="fname"></span><span class="fs" id="fsize"></span><button class="ib" id="unatt" type="button" aria-label="${esc(C.removeFile)}" title="${esc(C.removeFile)}">${icon("x", 14)}</button></div>`
    + `<label class="sr" for="q">${esc(C.label)}</label><textarea id="q" name="q" rows="1" maxlength="${QUESTION_MAX}" placeholder="${esc(own ? C.ownAsk : C.placeholder)}" aria-describedby="${live ? "aiwho foot ainote" : "foot"}"></textarea>`
    + `<div class="row">${app ? `<button class="ib" id="plus" type="button" aria-label="${esc(C.actionsLabel)}" aria-controls="actmenu" aria-expanded="false">${icon("plus", 18)}</button>` : ""}<button class="ib clip" id="clip" type="button" aria-label="${esc(`${C.attach} (${C.attachHint})`)}" title="${esc(`${C.attach}: ${C.attachHint}`)}">${icon("clip", 18)}</button><input class="sr" type="file" id="file" accept=".pdf,.csv,.txt,${ATTACH_TYPES.join(",")}" tabindex="-1" aria-hidden="true">`
    + `<span class="grow"><span class="count" id="count" aria-live="polite"></span></span>${app ? `<kbd class="kbd" title="⌘K / Ctrl+K">${esc(C.kbd)}</kbd>` : ""}<button class="send" id="send" type="submit" aria-label="${esc(C.send)}" title="${esc(C.send)}">${icon("up", 18)}</button></div></div>`
    + `<p class="ferr" id="ferr" role="alert" hidden></p>${live ? `<p class="foot" id="aiwho">${esc(C.aiWho)}</p>` : ""}<p class="foot" id="foot">${esc(C.privacy)}</p>${live ? `<p class="foot" id="ainote">${esc(C.aiNotice)}</p>` : ""}</form>`;
  const icons = (["file", "check", "face", "ext", "x", "eye", "layers", "docs", "swap", "books", "wallet", "clock", "shield", "bot", "trail", "chain", "spark", "arrow"] as const).map((k) => `<template id="ic-${k}">${icon(k, k === "check" ? 14 : 16)}</template>`).join("");
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">${ICON_LINKS}
<meta name="color-scheme" content="light dark">
<meta name="description" content="${esc(C.lede)}">${askGeoHead(o.embed, n)}
<title>${esc(C.title)} · Purser</title>
<style nonce="${n}">${CSS}${ASK_MARK_CSS}${o.embed ? CARDS_CSS + EMBED_CSS : SITE_HEADER_CSS + APP_CSS}${MODERN_CSS}${AGENT_CSS.replace("__MASKS__", () => MASK_CSS)}${o.embed ? PANEL_CLEAN_CSS : ""}${EXTRAS_CSS}${o.embed ? PANEL_LOOK_CSS : PAGE_CLEAN_CSS}</style></head><body class="${o.embed ? "embed" : "page empty"}${ctx ? " has-ctx" : ""}${own ? " own-co" : ""}">
${o.embed ? "" : `<a class="skip" href="#q">Skip to the question box</a>${header("cloud", SITE_HEADER_LINKS)}`}
<main id="main" class="app">
<div class="shell">${app ? side : ""}
<section class="convo">${bar}
<div class="scroll" id="scroll">${helloBlock}<div class="chat" id="chat" role="log" aria-label="${nl ? "Gesprek" : "Conversation"}"></div><section class="term" id="term" aria-label="${esc(C.termLabel)}" hidden><div class="th"><span><i aria-hidden="true"></i><i aria-hidden="true"></i><i aria-hidden="true"></i>${esc(C.termHead)}</span><button type="button" id="tcopy">${esc(C.copy)}</button></div><pre id="tout" tabindex="0"></pre></section></div>
${ctxBar(ctx, o.embed, lang)}
${composer}</section>${app ? detailPanel : ""}</div>
</main>
<template id="mark">${icon("feather", 14)}</template><template id="fileicon">${icon("file", 14)}</template>${icons}
<p class="sr" id="say" role="status" aria-live="polite"></p>
<script type="module" nonce="${n}">${script}
${EXTRAS_JS}</script>
</body></html>`;
}

/** The page's policy: its own nonce, this origin only, and framed only by this origin (the button's panel). */
export const askCsp = (n: string) =>
  `default-src 'none'; script-src 'nonce-${n}'; style-src 'nonce-${n}'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; require-trusted-types-for 'script'; trusted-types 'none'`;

/**
 * The button (/ask/button.js, and inlined at the end of the console's one script): a floating button and the dialog
 * that holds the chat. One block, so it shares no name with a script it is added to. As a module of its own:
 *   <script type="module" src="/ask/button.js" nonce="..."></script>
 * Its style carries the page's nonce (read from its own tag, else from the page's nonce'd script).
 */
export const ASK_BUTTON_JS = `{ // Ask Purser's button (cloud/src/ask/page.ts): one floating button; the chat opens in a dialog, framed from this page's own origin (the site passes /ask through).
${/* The host page's language (the console says lang="nl" when a person chose Nederlands): the button's words and the panel's. */""}
const ASK_NL = document.documentElement.lang === 'nl';
const C = ${json({ en: { fab: ASK_PAGE_COPY.fab, close: ASK_PAGE_COPY.close, title: ASK_PAGE_COPY.title }, nl: { fab: ASK_PAGE_COPY_NL.fab, close: ASK_PAGE_COPY_NL.close, title: ASK_PAGE_COPY_NL.title } })}[ASK_NL ? 'nl' : 'en'];
const ORIGIN = location.origin;
const NAV = ${ASK_NAV.toString()}, KINDS = ${json(ASK_CONTEXT_KINDS)}, CID = ${CONTEXT_ID.toString()};
${/* The page the person views, as the host page says it (data-ask-kind, data-ask-id, data-ask-demo on <body>), checked. */""}
const ctxNow = () => { const d = document.body.dataset; if (!d.askKind || !KINDS.includes(d.askKind)) return null; const c = { kind: d.askKind }; if (d.askId && CID.test(d.askId)) c.id = d.askId; if (d.askDemo === '1') c.demo = true; return c; };
if (!document.getElementById('pask-fab')) {
  const me = document.querySelector('script[src*="/ask/button.js"]') || document.querySelector('script[nonce]');
  const nonce = (me && me.nonce) || '';
  const st = document.createElement('style');
  if (nonce) st.nonce = nonce;
  st.textContent = \`
#pask-fab{position:fixed;right:max(16px,env(safe-area-inset-right));bottom:max(16px,env(safe-area-inset-bottom));z-index:2147483000;box-sizing:border-box;display:inline-grid;place-items:center;width:46px;height:46px;padding:0;margin:0;border-radius:50%;border:1px solid rgba(63, 208, 191,.5);background:radial-gradient(120% 120% at 30% 20%,#132536 0%,#0f1826 58%,#0a0915 100%);color:#fff;cursor:pointer;box-shadow:0 0 0 4px rgba(63, 208, 191,.12),0 10px 28px -8px rgba(63, 208, 191,.65),inset 0 1px rgba(255,255,255,.16);transition:transform .15s ease,box-shadow .15s ease,border-color .15s ease;-webkit-tap-highlight-color:transparent}
#pask-fab:hover{transform:translateY(-1px);border-color:rgba(226, 234, 236,.8);box-shadow:0 0 0 5px rgba(63, 208, 191,.18),0 14px 34px -8px rgba(63, 208, 191,.8),inset 0 1px rgba(255,255,255,.2)}
#pask-fab:focus-visible{outline:3px solid #3fd0bf;outline-offset:3px}
#pask-fab svg{flex:none;display:block}
body>#pask-fab svg{width:30px;height:30px}
body>#pask-fab .mk-bg{fill:transparent}body>#pask-fab .mk-ink{stroke:#fff}
#pask-fab[aria-expanded="true"]{border-color:rgba(226, 234, 236,.85);box-shadow:0 0 0 5px rgba(63, 208, 191,.22),0 10px 28px -8px rgba(63, 208, 191,.7)}
body>#pask-fab::after{content:attr(data-tip);position:absolute;right:calc(100% + 10px);top:50%;transform:translateY(-50%);padding:6px 10px;border-radius:8px;background:#0d0b1a;color:#eef1f6;border:1px solid rgba(63, 208, 191,.35);font:600 12.5px/1.2 Inter,system-ui,-apple-system,sans-serif;white-space:nowrap;pointer-events:none;opacity:0;transition:opacity .15s ease}
@media (hover:hover){body>#pask-fab:hover::after{opacity:1}}body>#pask-fab:focus-visible::after{opacity:1}
body>#pask-fab[aria-expanded="true"]::after{opacity:0}
#pask-panel{position:fixed;right:max(16px,env(safe-area-inset-right));bottom:max(74px,calc(env(safe-area-inset-bottom) + 74px));z-index:2147483001;overflow:hidden}
#pask-panel iframe{display:block;width:100%;height:100%;border:0;background:transparent}
@media (max-width:560px){#pask-panel{inset:0}#pask-fab{width:44px;height:44px;right:max(12px,env(safe-area-inset-right));bottom:max(12px,env(safe-area-inset-bottom))}body>#pask-fab svg{width:28px;height:28px}}
@media (prefers-reduced-motion: reduce){#pask-fab,#pask-fab::after{transition:none}#pask-fab:hover{transform:none}}
#pask-space{display:block;height:calc(64px + env(safe-area-inset-bottom));pointer-events:none}
@media (max-width:1023px){.signed-in>#pask-space{display:none}}
@media print{#pask-fab,#pask-panel,#pask-space{display:none}}${ASK_MARK_CSS}${PANEL_FRAME_CSS}\`;
  document.head.append(st);
  const fab = document.createElement('button');
  fab.id = 'pask-fab'; fab.type = 'button';
  fab.setAttribute('aria-haspopup', 'dialog'); fab.setAttribute('aria-expanded', 'false'); fab.setAttribute('aria-controls', 'pask-panel');
  fab.dataset.tip = C.fab;
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of [['width', '32'], ['height', '32'], ['viewBox', '0 0 32 32'], ['aria-hidden', 'true'], ['focusable', 'false']]) svg.setAttribute(k, v);
  for (const [tag, a] of ${json(ASK_MARK)}) { const e = document.createElementNS(NS, tag); for (const k of Object.keys(a)) e.setAttribute(k, a[k]); svg.append(e); }
  ${/* 21 Nov (Max: "keep Purser very small, only the logo in the bottom right"): a round button with the feather alone; its
     name is "Ask Purser" (aria-label), its hover tip the same words. */""}
  fab.append(svg);
  fab.setAttribute('aria-label', C.fab);
  let panel = null;
  ${/* On a phone the panel covers the page: until it closes, nothing behind it takes the focus or is read (24 Dec 2026,
     WCAG 2.4.11). Beside the page, on a wider screen, both stay in use, and it does not say it is modal. */""}
  const narrow = matchMedia('(max-width: 560px)');
  let behind = [];
  const cover = () => {
    for (const e of behind) e.inert = false;
    const on = !!panel && !panel.hidden && narrow.matches;
    behind = on ? [...document.body.children].filter((e) => e !== panel && !e.inert && !/^(SCRIPT|STYLE)$/.test(e.tagName)) : [];
    for (const e of behind) e.inert = true;
    if (panel) panel.setAttribute('aria-modal', String(on));
  };
  const close = () => {
    if (!panel || panel.hidden) return;
    panel.hidden = true; cover(); fab.setAttribute('aria-expanded', 'false'); fab.hidden = false; fab.focus();
  };
  ${/* Whose panel this is: the session it was opened in. Another session, or none, takes the panel away with all it shows
     and stops what is still being answered; the next one starts empty. */""}
  let openFor = '', walled = false, asking = null, at = '';
  const session = () => (typeof S !== 'undefined' && S && typeof S.token === 'string' ? S.token : '');
  ${/* A company's panel is a page without an origin (a sandbox without allow-same-origin): it can't reach this page or its storage. */""}
  const wall = () => !!session() && document.body.dataset.askDemo !== '1';
  const drop = () => { if (!panel) return; if (asking) asking.abort(); asking = null; panel.remove(); panel = null; cover(); first = ''; openFor = ''; fab.setAttribute('aria-expanded', 'false'); fab.hidden = false; };
  const tell = (f, m) => { try { f.contentWindow.postMessage(m, walled ? '*' : ORIGIN); } catch (e) {} };
  const company = async (port, payload) => {
    const end = () => { try { port.postMessage({ end: true }); } catch (e) {} };
    const mine = openFor, same = () => !!panel && !!mine && openFor === mine && session() === mine;
    if (!same()) { drop(); return end(); }
    const stop = asking = new AbortController();
    try {
      const r = await fetch(ORIGIN + '/v1/ask/company', { method: 'POST', signal: stop.signal, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + mine }, body: JSON.stringify(payload) });
      if (!same()) { stop.abort(); return end(); }
      if (!r.ok || !r.body) { const j = await r.json().catch(() => ({})); port.postMessage({ head: true, ok: false, message: String(j.message || j.error || '') }); return end(); }
      port.postMessage({ head: true, ok: true });
      const rd = r.body.getReader(), dec = new TextDecoder();
      for (;;) { const { value, done } = await rd.read(); if (done) break; if (!same()) { stop.abort(); return end(); } port.postMessage({ text: dec.decode(value, { stream: true }) }); }
      end();
    } catch (e) { end(); }
  };
  let first = '';
  const send = (f, x) => tell(f, { type: 'purser-ask:question', q: x });
  const open = (x) => {
    ${/* Another person or company signed in here: a new panel, with nothing of the one before. */""}
    if (panel && (openFor !== session() || walled !== wall())) drop();
    openFor = session(); walled = wall(); at = JSON.stringify(ctxNow());
    if (!panel) {
      first = x || '';
      panel = document.createElement('div');
      panel.id = 'pask-panel'; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', C.title);
      const f = document.createElement('iframe');
      const cx = ctxNow(), qs = cx ? '&ctx=' + encodeURIComponent(cx.kind) + (cx.id ? '&id=' + encodeURIComponent(cx.id) : '') + (cx.demo ? '&demo=1' : '') : '';
      f.src = ORIGIN + '/ask?embed=1' + qs + (ASK_NL ? '&lang=nl' : ''); f.title = C.title; f.setAttribute('allow', 'clipboard-write; microphone');
      if (walled) f.setAttribute('sandbox', 'allow-scripts allow-popups');
      panel.append(f);
      document.body.append(panel);
      ${/* It loads once; a second load is another page in its place, and that gets nothing. */""}
      let loads = 0;
      f.addEventListener('load', () => { if (loads++) return drop(); try { f.contentWindow.focus(); } catch (e) {} if (first) { send(f, first); first = ''; } });
    } else {
      panel.hidden = false;
      const f = panel.querySelector('iframe'); tell(f, { type: 'purser-ask:context', ctx: ctxNow() }); try { f.contentWindow.focus(); } catch (e) {}
      if (x) send(f, x);
    }
    fab.setAttribute('aria-expanded', 'true');
    if (narrow.matches) fab.hidden = true;
    cover();
  };
  if (narrow.addEventListener) narrow.addEventListener('change', cover);
  ${/* Signed out, signed in as someone else, or on another page: looked at four times a second while the panel is there. */""}
  setInterval(() => {
    if (!panel) return;
    if (openFor !== session() || walled !== wall()) return drop();
    const now = JSON.stringify(ctxNow()); if (now === at) return;
    at = now; tell(panel.querySelector('iframe'), { type: 'purser-ask:context', ctx: ctxNow() });
  }, 250);
  fab.addEventListener('click', () => (panel && !panel.hidden ? close() : open()));
  ${/* The console's own fields open the panel with a question already asked. */""}
  document.addEventListener('purser-ask:open', (e) => { const x = e.detail && e.detail.q; open(typeof x === 'string' ? x.slice(0, 2000) : ''); });
  addEventListener('message', (e) => {
    ${/* From the panel's own frame only, known by its window; its origin is this one, or none in the sandbox. */""}
    const f = panel && panel.querySelector('iframe');
    if (!f || !e.data || e.source !== f.contentWindow || e.origin !== (walled ? 'null' : ORIGIN)) return;
    if (e.data.type === 'purser-ask:close') close();
    ${/* The page where the CFO approves (a hash of this console, checked): the person acts there, with their own passkey. */""}
    if (e.data.type === 'purser-ask:size') panel.classList.toggle('small', e.data.small === true);
    ${/* A question about the signed-in company (22 Dec 2026): asked here, with this page's own session, which is never passed to the frame; only the answer's lines go back, over the port it sent. Read only: this one route, nothing else. */""}
    if (e.data.type === 'purser-ask:company' && walled && e.ports[0]) company(e.ports[0], e.data.payload);
    if (e.data.type === 'purser-ask:navigate' && typeof e.data.hash === 'string' && NAV.test(e.data.hash)) { close(); location.hash = e.data.hash; }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  ${/* Room at the page's foot, so the button never covers its last line (the footer's "Test money only" on a phone). */""}
  const space = document.createElement('div'); space.id = 'pask-space'; space.setAttribute('aria-hidden', 'true');
  document.body.append(space, fab);
}
}
`;

const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
  "cross-origin-opener-policy": "same-origin", "permissions-policy": "camera=(), microphone=(self), geolocation=(), payment=(), usb=()",
  "strict-transport-security": "max-age=31536000; includeSubDomains", "x-frame-options": "SAMEORIGIN",
};

const nonce = () => {
  const b = crypto.getRandomValues(new Uint8Array(18));
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
};

/** GET /ask (and ?embed=1). `live`: Claude answers on this deployment now (its model is set and its switches are on). `origin`: this deployment's own (./../hostOrigin.ts), never the Host a request came with. */
export function askPageResponse(url: URL, live = false, waiting: number | null = null, origin: string = SITE_ORIGIN): Response {
  const n = nonce();
  const p = url.searchParams;
  // The console's page, from the button's address (?ctx=invoice&id=…&demo=1): checked, or none.
  const context = parseContext({ kind: p.get("ctx"), id: p.get("id") ?? undefined, demo: p.get("demo") === "1" });
  // The person's language, as the console's button passes it (?lang=nl); English otherwise.
  return new Response(named(askPage(n, { embed: p.get("embed") === "1", live, context, waiting, lang: p.get("lang") === "nl" ? "nl" : "en", origin })), { status: 200, headers: { ...PAGE_HEADERS, "content-security-policy": askCsp(n) } });
}

/** GET /ask/button.js: the module, cached an hour, loadable by this origin's pages. */
export function askButtonResponse(): Response {
  return new Response(ASK_BUTTON_JS, { status: 200, headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=3600", "x-content-type-options": "nosniff", "cross-origin-resource-policy": "same-origin", "strict-transport-security": "max-age=31536000; includeSubDomains" } });
}
