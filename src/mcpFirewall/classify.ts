// Which tools of a third-party finance MCP server the approval firewall passes, holds or blocks (docs/mcp-firewall.md).
//   read     forwarded as is: a tool on the owner's read list; or a read verb first (get, list, search …), no write
//            word anywhere in the name, no second action ("and", "then"), and no money or payee word anywhere (transfer,
//            payout, cash, out, send, move, settle, sweep, account, iban …: `get_cash_out` and `get_transfer` are held,
//            finding 8 of 2 Dec, until the owner lists them as reads);
//   money    held for the CFO: a word that moves money (transfer, payout, payment, pay, wire …);
//   payee    held for the CFO: a word that names a payee (beneficiary, payee, recipient, counterparty, creditor);
//   blocked  never forwarded: any other write-looking name, and a neutral name the upstream does not mark read only.
// The owner's configuration decides first (block, then money and payee, then read). The upstream's annotations come
// from the server being guarded, so they can only make a read stricter, never turn a money or payee tool into a read.

/** What the firewall does with one upstream tool. */
export type ToolClass = "read" | "money" | "payee" | "blocked";

/** Where a held call's terms are read from, when the default argument names do not fit (src/mcpFirewall/terms.ts). */
export interface ArgMap {
  amount?: string;
  currency?: string;
  payee?: string | string[];
  reference?: string;
  /** "minor": the amount is in cents (an integer); "major" (the default): a decimal amount. */
  amount_unit?: "major" | "minor";
}

/** The owner's configuration (a JSON file, `--config`): tool names per class, and argument maps per tool. */
export interface FirewallConfig {
  read?: string[];
  money?: string[];
  payee?: string[];
  block?: string[];
  terms?: Record<string, ArgMap>;
  /** Names of environment variables a stdio upstream needs (its own token); nothing else beyond the basics reaches it. */
  env?: string[];
}

export interface UpstreamTool {
  name: string;
  annotations?: { readOnlyHint?: unknown; destructiveHint?: unknown; [k: string]: unknown };
}

const MONEY = new Set(["transfer", "transfers", "payout", "payouts", "payment", "payments", "pay", "wire", "wires", "remit", "remittance",
  "disburse", "disbursement", "withdraw", "withdrawal", "refund", "refunds"]);
const PAYEE = new Set(["beneficiary", "beneficiaries", "payee", "payees", "recipient", "recipients", "counterparty", "counterparties", "creditor", "creditors"]);
const READ_VERBS = new Set(["get", "list", "read", "search", "find", "show", "describe", "fetch", "retrieve", "query", "view", "lookup", "look",
  "check", "count", "explain", "inspect", "summarize", "summarise"]);
const WRITE = new Set(["create", "update", "delete", "remove", "add", "set", "send", "cancel", "approve", "reject", "submit", "execute", "post",
  "put", "patch", "write", "issue", "freeze", "unfreeze", "close", "open", "initiate", "confirm", "authorize", "authorise", "release", "schedule",
  "convert", "exchange", "trade", "buy", "sell", "order", "move", "edit", "modify", "change", "register", "enroll", "enrol", "link", "unlink",
  "revoke", "rotate", "reset", "upload", "import", "run", "start", "stop", "invoke", "make", "do", "topup", "top", "fund", "sweep", "settle",
  "capture", "void", "block", "unblock", "activate", "deactivate", "enable", "disable", "grant", "assign", "replace", "upsert", "save"]);
/** Words that make a name more than one action ("get_and_transfer"), or a money word that is only ever a verb: never a read. */
const COMPOUND = new Set(["and", "then", "or", "plus", "also"]);
const MONEY_VERBS = new Set(["pay", "wire", "remit", "disburse", "withdraw"]);
/** Words that keep a read-verb name from passing unheld: it may move money (held as money) or touch a payee (held as payee). */
const READ_DENY_MONEY = new Set([...MONEY, ...MONEY_VERBS, "cash", "out", "withdraw", "payout", "send", "transfer", "move", "settle", "refund",
  "wire", "sweep"]);
const READ_DENY_PAYEE = new Set([...PAYEE, "beneficiary", "payee", "iban", "account"]);
/** A word, or its plural ("accounts", "sweeps"), in a set. */
const inSet = (set: Set<string>, w: string) => set.has(w) || (w.endsWith("s") && set.has(w.slice(0, -1))) || (w.endsWith("es") && set.has(w.slice(0, -2)));

/** A tool name's words: camelCase, snake_case, kebab-case and dots split, lower case. */
export function nameWords(name: string): string[] {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

export function classifyTool(tool: UpstreamTool, cfg: FirewallConfig): ToolClass {
  const n = tool.name;
  if (cfg.block?.includes(n)) return "blocked";
  if (cfg.money?.includes(n)) return "money";
  if (cfg.payee?.includes(n)) return "payee";
  if (cfg.read?.includes(n)) return "read";
  const words = nameWords(n);
  const write = words.some((w) => WRITE.has(w));
  const rest = words.slice(1);
  const readVerb = words.length > 0 && READ_VERBS.has(words[0]!);
  // A read verb first with a money or payee word anywhere is held, never passed: only the owner's read list passes it.
  if (readVerb && words.some((w) => inSet(READ_DENY_MONEY, w))) return "money";
  if (readVerb && words.some((w) => inSet(READ_DENY_PAYEE, w))) return "payee";
  const readFirst = readVerb && !write && !rest.some((w) => COMPOUND.has(w) || MONEY_VERBS.has(w));
  const a = tool.annotations ?? {};
  const markedWrite = a.readOnlyHint === false || a.destructiveHint === true;
  if (readFirst) return markedWrite ? "blocked" : "read";
  if (words.some((w) => MONEY.has(w))) return "money";
  if (words.some((w) => PAYEE.has(w))) return "payee";
  if (write) return "blocked";
  // A neutral name with a money or payee word ("cash_out", "accounts") is held whatever the upstream's annotations say.
  if (words.some((w) => inSet(READ_DENY_MONEY, w))) return "money";
  if (words.some((w) => inSet(READ_DENY_PAYEE, w))) return "payee";
  // A neutral name ("balances"): a read only when the upstream says so; anything else is blocked until the owner lists it.
  return a.readOnlyHint === true && !markedWrite ? "read" : "blocked";
}
