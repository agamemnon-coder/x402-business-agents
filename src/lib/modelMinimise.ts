// Data minimisation before a model (X-591-019; GDPR Art. 5(1)(c); OWASP LLM02 sensitive information disclosure): what
// goes to a model carries no personal data and no account number beyond what its task needs. One rule, applied to the
// prompt of every model call Purser makes (MODEL_CALL_SITES below names each one and how it is held), and tested there
// (test/model-minimise.test.ts reads the code for every call to the Messages API, so a new one that skips it fails):
//
//   a credential of a known form   → [redacted]               (./secretForms.ts: an Anthropic, GitHub, AWS, Slack, Stripe
//                                                               key, a private key, a key = value whose name says secret)
//   an IBAN, however written       → …3000                    its last four, as Purser shows an account everywhere
//   a payment card number (Luhn)   → [card]
//   an e-mail address              → [address]@example.com    the domain stays (a lookalike domain is a fraud signal)
//   an international phone number  → [phone]              (and a Dutch one without a +, where a task asks for it)
//
// A task that needs an account is the one exception: the invoice reader reads the account a supplier printed, to check
// it against the one on file (src/claude/reader.ts; its document goes as the supplier sent it). It is named below with
// its reason; every other call has the whole rule. Pure: no Node module (the Worker, the runner and Purser OS share it).
import { accountsMasked } from "./personalData.js";
import { withoutSecretForms } from "./secretForms.js";

const AT = String.raw`(?:\s*@\s*|\s*\(\s*at\s*\)\s*|\s*\[\s*at\s*\]\s*)`;
const PART = String.raw`[^\s@()\[\]<>,;"']`;
const EMAIL = new RegExp(String.raw`${PART}+${AT}(${PART}+\.${PART}+)`, "giu");
/** 13 to 19 digits, spaces or dashes between them, not inside a longer number. */
const CARD = /(?<![\d.,])\d(?:[ -]?\d){12,18}(?![\d])/g;
/** A phone number written internationally: a + and a country code, 8 to 15 digits in all. */
const PHONE = /(?<![\w+])\+\d(?:[\s().-]?\d){7,14}(?![\d])/g;

/**
 * A Dutch number written at home, without a + (22 Dec 2026, only where a task asks for it: `phones: "dutch"`): "06 1234 5678",
 * "0118-123456", "(020) 123 45 67", "0031 6 12345678". Ten digits from 0 are also an invoice number, a date with an hour
 * or a part of an IBAN, so the words before it and its shape decide.
 */
const DUTCH = /(?<![\w+.,/-])(?<!\d )(?<!\b[A-Z]{4} )(?:0031(?:[ -]?\(0\))?(?:[ -]?\d){9}|\(?0[1-9](?:\)?[ .-]?\d){8})(?![ -]?\d)(?![.,]\d)/g;
const CALLED = /(?:tel|phone|bel|mobiel|mobile|gsm|call|whatsapp)[\p{L}.]*(?:\s*(?:nr|no|op|us|ons|on|at)\.?)*[\s:]*$/iu, NUMBERED = /(?:factuur|invoice|inv|fact|order|klant|bon|ref|nummer|number|nr|no)[\p{L}.]*[\s:#]*$/iu;
function dutchPhones(text: string): string {
  return text.replace(DUTCH, (m, at: number) => {
    const before = text.slice(Math.max(0, at - 30), at);
    if (CALLED.test(before)) return "[phone]";
    if (NUMBERED.test(before) || /^\d\d[.-]\d\d[.-](?:19|20)\d\d/.test(m)) return m;
    return /^(?:0031|\(|06|0\d{2,3}[ -])/.test(m) ? "[phone]" : m;
  });
}

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

export interface MinimiseOptions {
  /** "keep": the task's need is the account itself (the invoice reader). Secrets, cards, addresses and phones still go. */
  accounts?: "keep";
  /** "dutch": also a phone number written without a +. For a company's own page (src/growth/agents.ts); no other task asks for it. */
  phones?: "dutch";
}

/** One text as a model may see it. */
export function minimiseForModel(text: string, o: MinimiseOptions = {}): string {
  let out = withoutSecretForms(text);
  if (o.accounts !== "keep") out = accountsMasked(out);
  out = out.replace(CARD, (m) => { const d = m.replace(/\D/g, ""); return d.length >= 13 && d.length <= 19 && luhn(d) ? "[card]" : m; });
  out = out.replace(EMAIL, (_m, domain: string) => `[address]@${domain}`);
  out = out.replace(PHONE, "[phone]");
  return o.phones === "dutch" ? dutchPhones(out) : out;
}

/** Keys whose strings are not prompt text: a file's base64, a media type, an id, a tool's name. */
const NOT_TEXT = new Set(["type", "data", "media_type", "id", "tool_use_id", "name", "model", "role", "cache_control", "signature"]);
function walk(v: unknown, o: MinimiseOptions): unknown {
  if (typeof v === "string") return minimiseForModel(v, o);
  if (Array.isArray(v)) return v.map((x) => walk(x, o));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, NOT_TEXT.has(k) ? x : walk(x, o)]));
  return v;
}

/**
 * A Messages API request body with its prompt minimised: every string of `system` and `messages` (text blocks, tool
 * results, a tool call's input as the model sent it back). The model, tools, schemas and settings are left as they are,
 * and so is a file's base64 (a document or an image goes as it is; a task that sends one names why in MODEL_CALL_SITES).
 */
export function minimiseModelBody<T extends Record<string, unknown>>(body: T, o: MinimiseOptions = {}): T {
  return { ...body, ...(body.system !== undefined ? { system: walk(body.system, o) } : {}), ...(body.messages !== undefined ? { messages: walk(body.messages, o) } : {}) };
}

/**
 * Every file that calls the Messages API, and how its prompt is held to the rule. "minimised": the body goes through
 * minimiseModelBody (or each prompt through minimiseForModel) on the way out. Any other value is the reason it is not,
 * read by a person in review. test/model-minimise.test.ts fails on a call site that is not listed, and on a "minimised"
 * one that does not use this module.
 */
export const MODEL_CALL_SITES: Readonly<Record<string, string>> = {
  "cloud/src/ask/model.ts": "minimised",
  "src/try/claude.ts": "minimised (classify, the agents' asks); the /try invoice reader keeps the account it reads (accounts: keep), its task",
  "src/negotiate/claude.ts": "minimised",
  "worker/src/talkRound.ts": "minimised",
  "src/agents/loop.ts": "minimised",
  "src/cli/redteamNight.ts": "minimised",
  "appliance/workstation/src/claude.ts": "minimised",
  "appliance/workstation/src/brain/agent.ts": "minimised",
  "appliance/workstation/src/askLive.ts": "minimised",
  "appliance/shell/src/assistant.ts": "minimised",
  "src/claude/reader.ts": "the invoice reader: the supplier's document goes as it was sent (a PDF or its text), because reading the printed account, amount and supplier is the task; what it answers is zod-parsed and the account is checked against the one on file before any use",
  "appliance/workstation/src/live.ts": "calls through ./claude.ts (minimised there); it names the Messages API only in its egress description",
  "src/e2e/setup.ts": "names the Messages API only to take a request from the end-to-end run's budget; sends no prompt",
  "scripts/codemode-tokens.ts": "counts the tokens of Purser's own fixed tool definitions (count_tokens): no company data, no person",
  // 21 Dec 2026: the base URL's helper names the Messages API's paths in its comments; it sends nothing itself.
  "src/lib/anthropicBase.ts": "gives the base URL (Anthropic's API or the owner's AI Gateway) and names the Messages API's paths only in its comments; sends no prompt",
};

/**
 * Every file that calls a Cloudflare Workers AI model (the binding's run method, the fallback hop (c) of ./aiChain.ts), held
 * to the same rule (21 Dec 2026). test/model-minimise.test.ts fails on a call site not listed here, and on one listed
 * as minimised that does not use this module.
 */
export const WORKERS_AI_CALL_SITES: Readonly<Record<string, string>> = {
  "cloud/src/ask/fallback.ts": "minimised (Ask Purser's fallback model: the system prompt and every turn, tool answers included)",
};
