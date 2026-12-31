// The pages of the maze (./paths.ts says where, ./door.ts who gets one). A page is made from the deployment's own secret and
// its address, and from nothing else: the same address gives the same page every time, so nothing is kept, and a crawler
// takes it for a file that is there (as Nepenthes does it, https://zadzmo.org/code/nepenthes/; without its delays, which hold
// connections open, and without its babble). Each page names more rooms, each room more again.
//
// What they tell is the everyday work of a made-up parcel yard: crates, bays, trolleys. Not of Purser, and nothing about a
// real company, person, host or product (as Cloudflare's AI Labyrinth keeps its pages beside the matter,
// https://blog.cloudflare.com/ai-labyrinth/). test/decoys-pages.test.ts holds ten thousand of them against the names of this
// repository. They state things and ask nothing: no instruction, no question, no word to whoever or whatever reads them.
// Each page is at odds with itself somewhere: a total that is not the sum, two lines that both say they are the newest.
import { ENDINGS, FOLDERS, DEEP_MAX, type Ending, type Look, type Place } from "./paths.js";

/** The largest answer. The pages are made to stay below MADE_MAX; ./door.ts measures each against this. */
export const BYTES_MAX = 24 * 1024;
const MADE_MIN = 11_000, MADE_MAX = 22_000;

export interface Maze { key: CryptoKey }
export interface Page { type: string; body: string }

const enc = new TextEncoder();

export async function mazeOf(secret: string): Promise<Maze> {
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(`purser/decoys/v1\n${secret}`));
  return { key: await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]) };
}

/** Eight numbers of 32 bits from the secret, what they are for, and a text. */
export async function numbersOf(m: Maze, what: string, text: string): Promise<Uint32Array> {
  return new Uint32Array(await crypto.subtle.sign("HMAC", m.key, enc.encode(`${what}\n${text}`)));
}

/** A room's mark: four characters, a digit first so that it never spells a word. `k`: the numbers of its folder. */
function markOf(k: Uint32Array, name: string): string {
  let a = k[0]!, b = k[1]!;
  for (let i = 0; i < name.length; i++) {
    a = Math.imul(a ^ name.charCodeAt(i), 0x01000193);
    b = Math.imul((b << 5 | b >>> 27) ^ a, 0x85ebca6b);
  }
  a ^= b >>> 15; a = Math.imul(a, 0xc2b2ae35); a ^= a >>> 13;
  return (36 ** 3 + ((a >>> 0) % (9 * 36 ** 3))).toString(36).padStart(4, "0");
}

/** Whether a page of the maze has named this address: a guess has not, and is the plain 404. A door always is. */
export async function isThere(m: Maze, p: Place): Promise<boolean> {
  return !p.room || markOf(await numbersOf(m, "folder", p.room.inFolder), p.room.name + p.room.ending) === p.room.mark;
}

// What looks like a password is a phrase of six plain words around four digits: amber-fern-moss-4821+cedar-loam-wren. No
// service gives out a key of that shape and no scanner looks for one. It opens nothing. The second half follows from the
// first by the deployment's secret, so one that is ever used at Purser is known, without a list (./door.ts phraseIn).
const PLAIN = ["amber", "aspen", "birch", "bramble", "cedar", "clover", "cobble", "copper", "coral", "fennel", "fern", "flint", "gravel", "hazel", "heather", "ivory",
  "juniper", "kelp", "lichen", "linen", "loam", "maple", "marble", "meadow", "moss", "nettle", "oaken", "olive", "pebble", "plover", "quartz", "reed",
  "rowan", "russet", "saffron", "sage", "sedge", "shale", "slate", "sorrel", "tansy", "teal", "thistle", "thyme", "tulip", "umber", "velvet", "walnut",
  "willow", "wren", "yarrow", "zinnia", "acorn", "basil", "chalk", "dahlia", "elder", "finch", "gorse", "heron", "indigo", "jasper", "larch", "myrtle"] as const;
const three = (n: Uint32Array): string => [0, 1, 2].map((i) => PLAIN[n[i]! % 64]!).join("-");
export const PHRASE = /(?<![a-z-])([a-z]{4,8}-[a-z]{4,8}-[a-z]{4,8}-\d{4})\+([a-z]{4,8}-[a-z]{4,8}-[a-z]{4,8})(?![a-z-])/;

async function phraseOf(m: Maze, of: string): Promise<string> {
  const n = await numbersOf(m, "phrase", of), first = `${three(n)}-${1000 + (n[3]! % 9000)}`;
  return `${first}+${three(await numbersOf(m, "phrase end", first))}`;
}
/** The first half of a phrase one of these pages gave out, or null. */
export async function knownPhrase(m: Maze, text: string): Promise<string | null> {
  const x = PHRASE.exec(text);
  return x && three(await numbersOf(m, "phrase end", x[1]!)) === x[2] ? x[1]! : null;
}

/** Numbers in a row from a page's own (sfc32). */
class Dice {
  private a: number; private b: number; private c: number; private d: number;
  constructor(n: Uint32Array) { this.a = n[0]!; this.b = n[1]!; this.c = n[2]!; this.d = n[3]! | 1; for (let i = 0; i < 8; i++) this.next(); }
  next(): number {
    const t = (this.a + this.b + this.d) | 0;
    this.d = (this.d + 1) | 0;
    this.a = this.b ^ this.b >>> 9;
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = ((this.c << 21 | this.c >>> 11) + t) | 0;
    return t >>> 0;
  }
  /** from..to, both included. */
  int(from: number, to: number): number { return from + this.next() % (to - from + 1); }
  of<T>(list: readonly T[]): T { return list[this.next() % list.length]!; }
}

const THINGS = ["crate", "trolley", "pallet", "label", "tarp", "strap", "bin", "cart", "rack", "tray", "sack", "drum"] as const;
const YARDS = ["north yard", "south yard", "east shed", "west shed", "quay side", "upper hall", "lower hall", "long bay"] as const;
const STATES = ["moved", "left over", "weighed", "mislaid", "relabelled", "stacked", "turned back", "found again"] as const;
const JOBS = ["yard-sync", "bay-count", "tray-sort", "label-run", "scale-poll", "rota-copy", "tarp-check", "gate-tally"] as const;
const FIRST = ["bay", "yard", "crate", "rota", "scale", "gate", "tray", "label", "trolley", "shift", "pallet", "tarp"] as const;
const SECOND = ["copy", "count", "tally", "sheet", "list", "week", "night", "spare", "recount", "sort", "move", "check"] as const;
const REMARKS = ["copy of the night", "copied by hand", "recount, not final", "from before the move", "same as last week", "kept for the count", "half of it", "the longer one", "sorted by bay", "without the shed"] as const;
const ENDS = Object.keys(ENDINGS) as Ending[];

const two = (n: number) => String(n).padStart(2, "0");
const day = (d: Dice) => `${d.int(2024, 2026)}-${two(d.int(1, 12))}-${two(d.int(1, 28))}`;
const clock = (d: Dice) => `${two(d.int(0, 23))}:${two(d.int(0, 59))}`;

/** What a page is made with. */
interface With { d: Dice; at: string; folder: string; phrases: string[]; link: (ending?: Ending) => string }

/** Lines until the page is as long as it was meant to be. */
function fill(to: number, line: (n: number) => string): { text: string; n: number } {
  const out: string[] = [];
  let size = 0, n = 0;
  while (size < to) { const l = line(n++); out.push(l); size += l.length + 1; }
  return { text: out.join("\n"), n };
}

function listing({ d, folder, link }: With, size: number): Page {
  const newest = day(d);
  const row = (): string => {
    const to = link(), folder = !to.includes("."), name = `${to.slice(to.lastIndexOf("/") + 1)}${folder ? "/" : ""}`;
    return `<a href="${to}" rel="nofollow">${name}</a>${" ".repeat(Math.max(1, 40 - name.length))}${day(d)} ${clock(d)}  ${folder ? "    -" : `${String(d.int(2, 940)).padStart(4)}K`}  ${d.of(REMARKS)}, ${d.of(YARDS)}`;
  };
  const rows = fill(size, row);
  return { type: "text/html; charset=utf-8", body: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><title>Index of ${folder}</title></head>
<body><h1>Index of ${folder}</h1>
<p>${rows.n + d.int(1, 6)} entries, newest ${newest} ${clock(d)}, ${d.int(3, 48)} of them from the ${d.of(YARDS)}.</p>
<pre>
${rows.text}
</pre>
<p>Counted again ${day(d)}: ${rows.n - d.int(1, 5)} entries. The full set is under <a href="${link("/")}" rel="nofollow">the older copy</a>, which is dated later than this one.</p>
</body></html>
` };
}

function settings({ d, at, phrases, link }: With, size: number): Page {
  const flat = at.startsWith("/.env"), used = [...phrases];
  const block = (n: number): string => {
    const job = d.of(JOBS), a = d.int(4, 90), b = a + d.int(1, 30), key = job.replace("-", "_");
    const own = used.length && n % 9 === 2 ? used.pop()! : null;
    if (flat) {
      const k = key.toUpperCase();
      return [`# ${d.of(REMARKS)}, ${d.of(YARDS)}, ${day(d)}`, `${k}_SHEET=${link(".csv")}`, `${k}_EVERY=${a}`, `${k}_BAYS=${d.int(2, 40)}`, ...(own ? [`${k}_LOGIN=${job}-${two(n)}`, `${k}_PHRASE=${own}`] : []),
        `${k}_COPY=${link("/")}`, `# ${b} since ${day(d)}, the line above still says ${a}: ${link(".txt")}`, `${k}_EVERY=${b}`, ""].join("\n");
    }
    return [`[${job}-${two(n)}]`, `  place = ${d.of(YARDS)}`, `  every = ${a}`, `  sheet = ${link(".csv")}`, `  copy = ${link("/")}`, ...(own ? [`  login = ${job}-${two(n)}`, `  phrase = ${own}`] : []),
      `  # ${day(d)}: every is ${b} here and ${a} in ${link(".conf")}, which is the newer of the two`, `  log = ${link(".log")}`, ""].join("\n");
  };
  return { type: "text/plain; charset=utf-8", body: `# ${d.of(JOBS)}, ${d.of(YARDS)}, written ${day(d)}\n# replaces ${link(".conf")}, which was written on ${day(d)}\n\n${fill(size, block).text}\n` };
}

function log({ d, link }: With, size: number): Page {
  const date = day(d);
  let sec = d.int(0, 9_000), left = 0;
  const line = (n: number): string => {
    sec += d.int(3, 190);
    const t = `${date} ${two(Math.floor(sec / 3600) % 24)}:${two(Math.floor(sec / 60) % 60)}:${two(sec % 60)}`, job = d.of(JOBS), bay = d.int(1, 64);
    if (n % 11 === 7) return `${t} ${job} count closed: ${d.int(20, 400)} ${d.of(THINGS)}s, ${left + d.int(1, 4)} open, sheet ${link(".csv")}`;
    if (n % 7 === 3) return `${t} ${job} bay ${bay} differs from ${link(".json")} by ${d.int(1, 19)}, kept both`;
    if (n % 5 === 1) return `${t} ${job} wrote ${link(d.of(ENDS))}, ${d.int(2, 700)} lines`;
    left = d.int(0, 30);
    return `${t} ${job} bay ${bay}: ${d.int(2, 90)} ${d.of(THINGS)}s ${d.of(STATES)}, ${left} open`;
  };
  const lines = fill(size, line);
  return { type: "text/plain; charset=utf-8", body: `${lines.text}\n${date} 23:59:59 day closed: ${lines.n + d.int(2, 9)} lines above, ${left + d.int(1, 9)} open; the day before closed with 0 open and carried ${d.int(3, 12)} over, see ${link(".log")}\n` };
}

function answer({ d, folder, phrases, link }: With, size: number): Page {
  const items: Record<string, unknown>[] = [];
  for (let n = 0, used = 0; used < size; n++) {
    const item: Record<string, unknown> = { ref: `b${d.int(100, 999)}-${d.int(1000, 9999)}`, thing: d.of(THINGS), place: d.of(YARDS), state: d.of(STATES), kilos: d.int(4, 900), changed: `${day(d)} ${clock(d)}`, sheet: link(d.of(ENDS)) };
    if (n % 6 === 4) item.also = [link(".json"), link(".txt")];
    if (n === 5 && phrases[0]) Object.assign(item, { login: `${d.of(JOBS)}-${two(n)}`, phrase: phrases[0] });
    items.push(item);
    used += JSON.stringify(item).length + 28;
  }
  const body = { from: folder, as_of: `${day(d)} ${clock(d)}`, count: items.length + d.int(1, 7), kilos: items.reduce((n, i) => n + (i.kilos as number), 0) - d.int(3, 60), next: link(".json"), older: link(".json"), all: link("/"), items, remark: `count is from the ${d.of(YARDS)}, the ${items.length} below are from all of them` };
  return { type: "application/json; charset=utf-8", body: `${JSON.stringify(body, null, 1)}\n` };
}

function note({ d, phrases, link }: With, size: number): Page {
  const said: ((n: number) => string)[] = [
    () => `The ${d.of(YARDS)} counted ${d.int(40, 900)} ${d.of(THINGS)}s on ${day(d)} and ${d.int(40, 900)} the morning after. Nobody moved any in between. Both sheets are kept: ${link(".csv")} and ${link(".csv")}.`,
    () => `${link("/")} is the current copy as of ${day(d)}. The one in ${link("/")} is newer but was made from the older list.`,
    () => `Rota ${d.of(["A", "B", "C", "D"])} has ${d.int(4, 12)} names on it and ${d.int(13, 19)} shifts were worked. The difference is explained in ${link(".txt")}, for another week.`,
    () => `The scale at bay ${d.int(1, 64)} reads ${d.int(2, 9)} kilos too much since ${day(d)}. The readings in ${link(".json")} are corrected for it, those in ${link(".log")} are corrected twice.`,
    () => `${d.of(JOBS)} runs every ${d.int(5, 90)} minutes according to ${link(".conf")} and once a night according to ${link(".log")}.`,
    () => `Of the ${d.int(12, 80)} ${d.of(THINGS)}s that were mislaid, ${d.int(81, 120)} were found again. The list is ${link(".csv")}; an earlier one is ${link(".sql")}.`,
    () => phrases.length ? `The login of ${d.of(JOBS)} was changed on ${day(d)}. The phrase before that was ${phrases.pop()}, and the sheet of that week still has it.` : `The labels of ${day(d)} were printed on the back. The count went by the front: ${link(".csv")}.`,
  ];
  return { type: "text/plain; charset=utf-8", body: `${d.of(YARDS)}, ${day(d)}, second writing\n(the first is ${link(".txt")} and is dated ${day(d)})\n\n${fill(size, (n) => `${n + 1}. ${said[(n + d.int(0, 1)) % said.length]!(n)}\n`).text}\n` };
}

function table({ d, link }: With, size: number): Page {
  let kilos = 0;
  const rows = fill(size, (n) => { const k = d.int(3, 880); kilos += k; return `${n + 1},${day(d)},${d.of(YARDS)},${d.int(1, 64)},${d.of(THINGS)},${d.int(1, 60)},${k},${d.of(STATES)},${link(d.of(ENDS))}`; });
  return { type: "text/csv; charset=utf-8", body: `# ${rows.n + d.int(1, 9)} rows, ${kilos - d.int(5, 90)} kilos, made from ${link(".json")}\nrow,day,place,bay,thing,number,kilos,state,sheet\n${rows.text}\n# checked ${day(d)}: ${rows.n - d.int(1, 4)} rows, ${kilos + d.int(5, 90)} kilos, against ${link(".csv")}\n` };
}

function dump({ d, link }: With, size: number): Page {
  const name = `${d.of(FIRST)}_${d.of(SECOND)}`;
  const rows = fill(size, (n) => `INSERT INTO ${name} VALUES (${1000 + n * d.int(1, 2)}, '${day(d)} ${clock(d)}', '${d.of(YARDS)}', ${d.int(1, 64)}, '${d.of(THINGS)}', ${d.int(1, 700)}, '${d.of(STATES)}', '${link(d.of(ENDS))}');`);
  return { type: "text/plain; charset=utf-8", body: `-- ${name}, part ${d.int(2, 5)} of ${d.int(6, 9)}, written ${day(d)}\n-- the part before it: ${link(".sql")}\n-- the part after it was written earlier: ${link(".sql")}\nCREATE TABLE ${name} (nr INTEGER, at TEXT, place TEXT, bay INTEGER, thing TEXT, kilos INTEGER, state TEXT, sheet TEXT);\n${rows.text}\n-- ${rows.n + d.int(1, 8)} rows. The last count was ${rows.n - d.int(1, 8)}: ${link(".log")}\n` };
}

const LOOKS: Record<Look, (w: With, size: number) => Page> = { listing, settings, log, answer, note, table, dump };

/** The page at this address: the same every time. The caller has checked that it is there. */
export async function pageOf(m: Maze, at: string, p: Place): Promise<Page> {
  // A folder is one page, with and without the slash at its end (the site sends the one to the other).
  at = at.replace(/\/$/, "");
  const d = new Dice(await numbersOf(m, "page", at));
  // Where its links go (a folder is named without the slash at its end, so that the site has none to take off): its own folder, a folder in it, and two of the other roots.
  const mark = async (path: string, deep: number) => ({ path, deep, k: await numbersOf(m, "folder", path) });
  const own = await mark(p.folder, p.deep), to = [own, own, own];
  if (p.deep < DEEP_MAX) {
    const name = `${d.of(FIRST)}-${d.of(SECOND)}-`;
    to.push(await mark(`${own.path}${name}${markOf(own.k, `${name}/`)}/`, p.deep + 1));
  }
  const far = d.int(0, FOLDERS.length - 1);
  to.push(await mark(FOLDERS[far]!, 0), await mark(FOLDERS[(far + d.int(1, FOLDERS.length - 1)) % FOLDERS.length]!, 0));
  const link = (ending: Ending = d.of(ENDS)): string => {
    const f = d.of(to), end = ending === "/" && f.deep === DEEP_MAX ? ".txt" : ending, extra = d.int(0, 3);
    const name = `${d.of(FIRST)}-${d.of(SECOND)}-${extra === 0 ? "" : extra === 1 ? `${day(d)}-` : `${d.int(1, 999)}-`}`;
    return `${f.path}${name}${markOf(f.k, name + end)}${end === "/" ? "" : end}`;
  };
  const phrases = p.look === "settings" || p.look === "answer" || p.look === "note" ? [await phraseOf(m, at)] : [];
  return LOOKS[p.look]({ d, at, folder: p.folder, phrases, link }, d.int(MADE_MIN, MADE_MAX) - 900);
}
