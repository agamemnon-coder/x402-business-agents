// Which part of the portal each top-level statement of the console's script belongs to (docs/portal-parts.md). Nobody
// keeps a list: the parts follow from the script itself, so a branch that edits a consoleX.ts, or adds one, changes nothing
// here.
//
//   - The shell: whatever runs when the page opens, and everything it can reach. A screen's own view (a function that
//     route() names and whose name ends in View) is where reaching stops: route() waits for it, so it may come late.
//   - Signing is in the shell, always: every statement that asks for a passkey or a payment confirmation, every one that
//     calls such a statement or sends an approval, the payment card, stop-all and the sign-in, with everything they can
//     reach. A view that asks for a passkey, or signs or sends an approval, itself is not late. A view's own pages
//     (REC_PAGES.monthly = function…) are held to the same: calling the passkey step is allowed, holding one is not.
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
/**
 * In the shell by name, beside what CEREMONY finds: signing, stop-all and the sign-in, each with all it reaches. A new
 * company's first page (startView) is not: it signs no payment, and what makes its passkey (enrolPasskey) is here.
 */
export const SHELL_ROOTS: readonly string[] = ["payCard", "signFold", "signBar", "batchAbove", "awxSign", "decidedBox", "openStop", "stopCard", "signInView", "signUpView", "enrolView", "deletedView", "passkeyNextView"];
/** Also in the shell by name, though they sign nothing: a line of booking codes and the upload row, which several screens show. Kept late, they pulled a file of their own into each. */
export const SHELL_KEPT: readonly string[] = ["codesLine", "uploadRow"];
/** What one more file costs a screen, in characters of script: about what a slow phone fetches in the time one request takes. */
const FILE_COSTS = 4_000;
/** What a character in the shell costs, in screens: everybody waits for it, before anything stands. */
const SHELL_COSTS = 8;
/** What each late file adds to the page at / for everybody (its two addresses and hashes), in the same measure. */
const LISTED = 8_000;
/** What going together must save to be done: a file also carries the css rules of its own screens, which are not in this measure. */
const WORTH = 2_000;
/** The most files one screen loads (cloud/src/parts/budget.ts filesPerScreen). */
const MOST_FILES = 4;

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

/** A table of words, `const X={"en":…` or `{"nl":…`, as every module writes its own. */
const SAID = /^const [A-Za-z_$][\w$]* ?= ?\{"(?:en|nl)":/;

/** What a statement needs: the statements whose names it uses (and those that fill its own object: REC_PAGES.x=…). */
export function needsOf(blocks: readonly Block[], by: ReadonlyMap<string, Block>): { needs: Map<Block, Block[]>; fills: Set<Block> } {
  const needs = new Map<Block, Block[]>(), fills = new Set<Block>();
  for (const b of blocks) {
    const to = new Set<Block>();
    // A table of words in both languages says things to people: a sentence with "timeline" in it asks for no function.
    if (!(b.data && SAID.test(b.text))) for (const w of b.words) { const t = by.get(w); if (t && t !== b) to.add(t); }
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

/**
 * The late statements in files. To begin with, those that exactly the same views need make one file. Then files go
 * together, or to the shell, as long as that costs less: a character costs every view that loads it, a file each of them a
 * request. A statement's own needs always go at least where it goes, so a view never misses one. `views: null` is the shell.
 */
function share(list: readonly { block: Block; views: readonly string[] }[], needs: ReadonlyMap<Block, readonly Block[]>, names: readonly string[]): { views: string[] | null; blocks: Block[] }[] {
  const bit = new Map(names.map((v, i) => [v, 1n << BigInt(i)])), ALL = 1n << BigInt(names.length);
  interface Group { views: bigint; n: number; size: number; blocks: Block[]; needs: Set<bigint> }
  const count = (v: bigint) => { if (v === ALL) return 0; let n = 0; for (let x = v; x; x &= x - 1n) n++; return n; };
  const at = new Map<Block, bigint>(list.map((x) => [x.block, x.views.reduce((m, v) => m | bit.get(v)!, 0n)]));
  const cost = (size: number, views: bigint, n: number) => (views === ALL ? size * SHELL_COSTS : (size + FILE_COSTS) * n + LISTED);
  let groups = new Map<bigint, Group>();
  const regroup = () => {
    groups = new Map();
    for (const { block } of list) {
      const v = at.get(block)!; let g = groups.get(v);
      if (!g) groups.set(v, g = { views: v, n: count(v), size: 0, blocks: [], needs: new Set() });
      g.blocks.push(block); g.size += block.text.length;
      for (const x of needs.get(block)!) { const w = at.get(x); if (w !== undefined && w !== v) g.needs.add(w); }
    }
  };
  /** Where every group stands when `some` go to the views `to`: they, and what they need, at least there. */
  const moved = (some: readonly bigint[], to: bigint): Map<bigint, bigint> => {
    const out = new Map<bigint, bigint>(), todo = some.map((v) => [v, to] as const);
    for (let x = todo.pop(); x; x = todo.pop()) {
      const [from, more] = x, was = out.get(from) ?? from, now = was === ALL || more === ALL ? ALL : was | more;
      if (out.has(from) && now === was) continue;
      out.set(from, now);
      for (const w of groups.get(from)!.needs) todo.push([w, now]);
    }
    return out;
  };
  const gain = (m: ReadonlyMap<bigint, bigint>): number => {
    // The groups that change, by where they end; one that stands there already takes them in.
    const ends = new Map<bigint, number>();
    let before = 0, after = 0;
    for (const [from, to] of m) { const g = groups.get(from)!; before += cost(g.size, from, g.n); ends.set(to, (ends.get(to) ?? 0) + g.size); }
    for (const [to, size] of ends) { const there = m.has(to) ? undefined : groups.get(to); if (there) before += cost(there.size, to, there.n); after += cost(size + (there?.size ?? 0), to, count(to)); }
    return before - after;
  };
  for (let round = 0; round < 200; round++) {
    regroup();
    const loads = names.map((_v, i) => [...groups.keys()].filter((g) => g !== ALL && g & (1n << BigInt(i))));
    const crowded = loads.find((x) => x.length > MOST_FILES);
    // A screen with too many files gives the pair that costs least, gain or not. A view's own large file stays its own.
    const some = [...groups.values()].filter((g) => g.views !== ALL && (g.n > 1 || g.size < FILE_COSTS) && (!crowded || crowded.includes(g.views)));
    let best: { m: Map<bigint, bigint>; g: number } | null = null;
    const take = (m: Map<bigint, bigint>) => { const g = gain(m); if (!best || g > best.g) best = { m, g }; };
    for (const [i, a] of some.entries()) { take(moved([a.views], ALL)); for (const b of some.slice(i + 1)) take(moved([a.views, b.views], a.views | b.views)); }
    const found = best as { m: Map<bigint, bigint>; g: number } | null;
    if (!found || (found.g <= WORTH && !crowded)) break;
    for (const [b, v] of at) { const to = found.m.get(v); if (to !== undefined) at.set(b, to); }
  }
  regroup();
  return [...groups.values()].map((g) => ({ views: g.views === ALL ? null : names.filter((v) => g.views & bit.get(v)!), blocks: g.blocks }));
}

export function splitScript(script: string): Split {
  const blocks = blocksOf(script), by = new Map<string, Block>();
  for (const b of blocks) for (const n of b.names) { if (by.has(n)) throw new Error(`the console's script makes ${n} twice`); by.set(n, b); }
  const route = by.get("route");
  if (!route) throw new Error("the console's script has no route()");
  const { needs, fills } = needsOf(blocks, by);
  const kept = new Set([...SHELL_ROOTS, ...SHELL_KEPT]);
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
  const signs = (b: Block) => CEREMONY.test(b.text) || SIGNS.test(b.text) || (!fills.has(b) && [...b.words].some((w) => asks.has(w)));
  const roots = blocks.filter((b) => (b.acts && !fills.has(b)) || (!cut.has(b) && signs(b)) || b.names.some((n) => kept.has(n)));
  const shell = reach(roots, needs, cut);
  // What each view needs beyond the shell; the statements with the same views make one file.
  const users = new Map<Block, string[]>();
  for (const [b, view] of late) {
    const others = new Set([...shell, ...cut]); others.delete(b);
    for (const x of reach([b], needs, others)) users.set(x, [...(users.get(x) ?? []), view]);
  }
  // What no view and no shell reaches is dead; it goes with the shell, so nothing is ever missing (test/portal-parts.test.ts names it).
  for (const b of blocks) if (!users.has(b)) shell.add(b);
  const files = new Map<string, { views: string[]; blocks: Block[] }>();
  for (const f of share(blocks.filter((b) => users.has(b)).map((b) => ({ block: b, views: users.get(b)! })), needs, [...late.values()])) {
    if (f.views === null) for (const b of f.blocks) shell.add(b); else files.set(f.views.join(" "), { views: f.views, blocks: f.blocks });
  }
  // A file needs only files that at least the same views use, so the most used come first.
  const sorted = [...files.values()].sort((a, b) => b.views.length - a.views.length || a.blocks[0]!.i - b.blocks[0]!.i);
  const lateFiles = sorted.map((f, i) => ({ id: f.views.length === 1 ? f.views[0]!.replace(/View$/, "").toLowerCase() : `shared${i + 1}`, ...f }));
  const views = new Map([...late.values()].map((v) => [v, lateFiles.filter((f) => f.views.includes(v)).map((f) => f.id)]));
  return { blocks, shell: blocks.filter((b) => shell.has(b)), late: lateFiles, views, by };
}
