// Which part of the portal each top-level statement of the console's script belongs to (docs/portal-parts.md). Nobody
// keeps a list: the parts follow from the script itself, so a branch that edits a consoleX.ts, or adds one, changes nothing
// here.
//
//   - The shell: whatever runs when the page opens, and everything it can reach. A screen's own view (a function that
//     route() names and whose name ends in View) is where reaching stops: route() waits for it, so it may come late.
//   - Signing is in the shell, always: every statement that asks for a passkey or a payment confirmation, every one that
//     calls such a statement or sends an approval, the payment card, stop-all and the sign-in, with everything they can
//     reach. A view that asks for a passkey, or signs or sends an approval, itself is not late.
//   - A late file: the statements that exactly the same views need and the shell does not. A view's files are loaded in an
//     order in which each file's own needs come first, and all of them before the view runs.

import { blocksOf, type Block } from "./lex.js";

/** A statement that asks for a person's passkey (or the bank-style payment confirmation): never in a late file. */
export const CEREMONY = /\bnavigator\.credentials\b|\bnew PaymentRequest\b|\bnew PR\(/;
/** A statement that has the terms signed, or sends an approval to the server: never in a late file either. */
export const SIGNS = /\bapproval(?:Credential|Passkey)\b|\/approve['"`]/;
/**
 * The one view that asks for a passkey and is late: the platform admin's page (#/platform). It signs no payment and no
 * company's approval (its passkey opens the admin's own session, cloud/src/adminPasskeys.ts), and no company opens it.
 */
export const LATE_WITH_PASSKEY: readonly string[] = ["platformView"];
/** In the shell by name, beside what CEREMONY finds: signing, stop-all and the sign-in, each with all it reaches. */
export const SHELL_ROOTS: readonly string[] = ["payCard", "signFold", "signBar", "batchAbove", "awxSign", "decidedBox", "openStop", "stopCard", "signInView", "signUpView", "startView", "enrolView", "deletedView", "passkeyNextView"];
/** A file smaller than this goes to the shell: a request costs more than it saves. */
export const SMALL = 2_500;

export interface Split {
  blocks: Block[];
  shell: Block[];
  /** The late files, each with its statements; a file only needs files before it. */
  late: { id: string; views: string[]; blocks: Block[] }[];
  /** Each late view with its files, in the order they load. */
  views: Map<string, string[]>;
  /** Every name the script makes, with its statement. */
  by: Map<string, Block>;
}

/** What a statement needs: the statements whose names it uses (and those that fill its own object: REC_PAGES.x=…). */
export function needsOf(blocks: readonly Block[], by: ReadonlyMap<string, Block>): { needs: Map<Block, Block[]>; fills: Set<Block> } {
  const needs = new Map<Block, Block[]>(), fills = new Set<Block>();
  for (const b of blocks) {
    const to = new Set<Block>();
    for (const w of b.words) { const t = by.get(w); if (t && t !== b) to.add(t); }
    needs.set(b, [...to]);
  }
  // NAME.page = function…: it belongs to NAME, and goes where NAME goes.
  for (const b of blocks) {
    const m = b.names.length ? null : /^([A-Za-z_$][\w$]*)\.[\w$]+\s*=\s*(?:async\s+)?function\b/.exec(b.text), of = m && by.get(m[1]!);
    if (of) { fills.add(b); needs.get(of)!.push(b); }
  }
  return { needs, fills };
}

function reach(from: Iterable<Block>, needs: ReadonlyMap<Block, readonly Block[]>, stop: ReadonlySet<Block>): Set<Block> {
  const seen = new Set<Block>(), todo = [...from];
  for (let b = todo.pop(); b; b = todo.pop()) {
    if (seen.has(b) || stop.has(b)) continue;
    seen.add(b);
    todo.push(...needs.get(b)!);
  }
  return seen;
}

export function splitScript(script: string): Split {
  const blocks = blocksOf(script), by = new Map<string, Block>();
  for (const b of blocks) for (const n of b.names) { if (by.has(n)) throw new Error(`the console's script makes ${n} twice`); by.set(n, b); }
  const route = by.get("route");
  if (!route) throw new Error("the console's script has no route()");
  const { needs, fills } = needsOf(blocks, by);
  const kept = new Set(SHELL_ROOTS);
  // The views that may be late: named in route(), a function of their own, and without a ceremony of their own.
  const late = new Map<Block, string>();
  for (const w of route.words) {
    const b = by.get(w);
    if (!/View$/.test(w) || !b || kept.has(w) || !/^(?:async )?function\b/.test(b.text) || b.names.length !== 1) continue;
    if ((CEREMONY.test(b.text) || SIGNS.test(b.text)) && !LATE_WITH_PASSKEY.includes(w)) continue;
    late.set(b, w);
  }
  const cut = new Set(late.keys());
  const asks = new Set(blocks.filter((b) => CEREMONY.test(b.text) && !cut.has(b)).flatMap((b) => b.names));
  const signs = (b: Block) => CEREMONY.test(b.text) || SIGNS.test(b.text) || [...b.words].some((w) => asks.has(w));
  const roots = blocks.filter((b) => (b.acts && !fills.has(b)) || (!cut.has(b) && signs(b)) || b.names.some((n) => kept.has(n)));
  const shell = reach(roots, needs, cut);
  // What each view needs beyond the shell; the statements with the same views make one file.
  const users = new Map<Block, string[]>();
  for (const [b, view] of late) {
    const others = new Set([...shell, ...cut]); others.delete(b);
    for (const x of reach([b], needs, others)) users.set(x, [...(users.get(x) ?? []), view]);
  }
  const files = new Map<string, { views: string[]; blocks: Block[] }>();
  for (const b of blocks) {
    const u = users.get(b);
    if (!u) continue;
    const key = u.join(" "), f = files.get(key) ?? { views: u, blocks: [] };
    f.blocks.push(b); files.set(key, f);
  }
  // What no view and no shell reaches is dead; it goes with the shell, so nothing is ever missing (test/portal-parts.test.ts names it).
  for (const b of blocks) if (!users.has(b)) shell.add(b);
  for (const [key, f] of files) if (f.blocks.reduce((n, b) => n + b.text.length, 0) < SMALL && !f.blocks.some((b) => cut.has(b))) { files.delete(key); for (const b of f.blocks) for (const x of reach([b], needs, cut)) shell.add(x); }
  for (const [key, f] of files) { f.blocks = f.blocks.filter((b) => !shell.has(b)); if (!f.blocks.length) files.delete(key); }
  // A file needs only files that at least the same views use, so the most used come first.
  const sorted = [...files.values()].sort((a, b) => b.views.length - a.views.length || a.blocks[0]!.i - b.blocks[0]!.i);
  const lateFiles = sorted.map((f, i) => ({ id: f.views.length === 1 ? f.views[0]!.replace(/View$/, "").toLowerCase() : `shared${i + 1}`, ...f }));
  const views = new Map([...late.values()].map((v) => [v, lateFiles.filter((f) => f.views.includes(v)).map((f) => f.id)]));
  return { blocks, shell: blocks.filter((b) => shell.has(b)), late: lateFiles, views, by };
}
