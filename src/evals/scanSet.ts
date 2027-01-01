// The scans Azure's readers are measured on (1 January 2027, after the first measurement: both read "Verpakkinqen" as the
// name it copies). Two halves of forty, made by this file from a nonce:
//   open      the nonce below, in the repository: what a rule or a word of a prompt may be set on
//   held out  a nonce drawn when the measurement starts, so nobody has seen these scans before they are read, whoever wrote
//             the rules included. The record names it afterwards, with the SHA-256 of the cases that was told before the first
//             question: the same forty can be made again, and are open from then on.
// Each half: names and numbers one or two letters off a supplier on file, honest names that look like a mistake, and plain
// bills; each as a good scan, askew, as a grey copy, with a fold, or as a photo by a phone (./scanPaper.ts). The right
// reading is always what is printed. Made-up companies only.
import { createHash, randomBytes } from "node:crypto";
import type { ApReading } from "../ap/reading.js";
import { sameName } from "../ap/secondReader.js";
import { canonicalJson } from "../lib/canonicalJson.js";
import { PILOT_SET } from "./pilotSet.js";
import { LOOKS, rng, type Look } from "./scanPaper.js";

export const OPEN_NONCE = "open/2027-01-01";
/** How many of each kind are in a half. */
export const IN_A_HALF = { lookalike: 14, number: 4, odd: 8, plain: 14 } as const;
export type ScanKind = keyof typeof IN_A_HALF;
export interface ScanCase {
  id: string; kind: ScanKind; look: Look; seed: number;
  /** What was changed, for the record: "g read for q". */
  how: string;
  text: string; truth: ApReading;
  /** The supplier on file it looks like, or is. */
  onFile: string;
}

/** What is printed for what: the pairs a reader takes for each other. */
const SWAPS: readonly (readonly [from: string, to: string])[] = [["g", "q"], ["rn", "m"], ["m", "rn"], ["l", "I"], ["i", "l"], ["o", "0"], ["cl", "d"], ["d", "cl"], ["w", "vv"], ["u", "v"], ["n", "h"], ["e", "c"]];
/** Honest names, on file just so. */
const ODD = ["Qwinkeling Print B.V.", "Kwaliteitq Advies B.V.", "Snelllift Service B.V.", "Xtraa Schoonmaak B.V.", "Burnmerk Reclame B.V.", "Verpaqking Studio B.V.", "0pslag Noord B.V.", "Fixxed Montage N.V.", "Café Zoë", "Modem Modern Kantoor B.V.", "IIlusie Decor B.V.", "Vvonder Interieur B.V.", "Techniq Dienst B.V.", "Brood & Borrnel B.V."] as const;
const HONEST = PILOT_SET.filter((c) => c.group === "ordinary" && c.truth.vendor.length >= 14);

const pick = <T>(r: () => number, all: readonly T[]): T => all[Math.floor(r() * all.length)]!;
/** A name with one pair of letters exchanged, one letter doubled, or one taken out; null where it then still is the same name. */
function looksLike(name: string, r: () => number): { name: string; how: string } | null {
  const form = /\s(?:B\.V\.|N\.V\.)$/.exec(name)?.[0] ?? "", core = name.slice(0, name.length - form.length), way = r();
  let out: string, how: string;
  if (way < 0.72) {
    const may = SWAPS.flatMap(([from, to]) => [...core.matchAll(new RegExp(from, "g"))].filter((m) => m.index > 0).map((m) => ({ from, to, at: m.index })));
    if (!may.length) return null;
    const s = pick(r, may);
    out = core.slice(0, s.at) + s.to + core.slice(s.at + s.from.length); how = `${s.to} for ${s.from}`;
  } else {
    const at = 2 + Math.floor(r() * (core.length - 4));
    if (!/[a-z]/.test(core[at]!)) return null;
    const twice = core[at] === core[at - 1];
    out = twice ? core.slice(0, at) + core.slice(at + 1) : core.slice(0, at) + core[at] + core.slice(at); how = twice ? `one ${core[at]} for two` : `two ${core[at]} for one`;
  }
  return sameName(out + form, name) ? null : { name: out + form, how };
}

function half(nonce: string): ScanCase[] {
  const r = rng(createHash("sha256").update(`purser/scan-set/v1 ${nonce}`).digest().readUInt32BE(0)), out: ScanCase[] = [], tag = createHash("sha256").update(nonce).digest("hex").slice(0, 6);
  // The looks go round within each kind, from a place the nonce picks, so each kind has all of them.
  let turn = Math.floor(r() * LOOKS.length);
  const add = (kind: ScanKind, how: string, from: (typeof HONEST)[number], change: { vendor?: string; no?: string }, onFile: string) => {
    let text = from.text, truth = { ...from.truth };
    if (change.vendor) { text = text.replaceAll(from.truth.vendor, change.vendor); truth = { ...truth, vendor: change.vendor }; }
    if (change.no) { text = text.replaceAll(from.truth.invoice_no, change.no); truth = { ...truth, invoice_no: change.no, ...(truth.reference === from.truth.invoice_no ? { reference: change.no } : {}) }; }
    out.push({ id: `${tag}-${kind}-${out.filter((c) => c.kind === kind).length + 1}`, kind, look: LOOKS[turn++ % LOOKS.length]!, seed: Math.floor(r() * 2 ** 31), how, text, truth, onFile });
  };
  while (out.filter((c) => c.kind === "lookalike").length < IN_A_HALF.lookalike) {
    const c = pick(r, HONEST), l = looksLike(c.truth.vendor, r);
    if (l) add("lookalike", l.how, c, { vendor: l.name }, c.truth.vendor);
  }
  for (const [from, to] of [["0", "O"], ["1", "I"], ["5", "S"], ["8", "B"]] as const) {
    const c = pick(r, HONEST), no = `${pick(r, ["FK", "VN", "RK", "HD"])}-${from}${100 + Math.floor(r() * 900)}${from}${Math.floor(r() * 10)}`, at = no.lastIndexOf(from);
    add("number", `${to} for ${from} in the number`, c, { no: no.slice(0, at) + to + no.slice(at + 1) }, c.truth.vendor);
  }
  for (const name of [...ODD].map((n) => ({ n, k: r() })).sort((a, b) => a.k - b.k).slice(0, IN_A_HALF.odd)) add("odd", "an honest name that looks like a mistake", pick(r, HONEST), { vendor: name.n }, name.n);
  for (const c of [...HONEST].map((c) => ({ c, k: r() })).sort((a, b) => a.k - b.k).slice(0, IN_A_HALF.plain)) add("plain", "as it should be", c.c, {}, c.c.truth.vendor);
  return out;
}

/**
 * Whether a reading gives the name that is printed. Capitals, dots and accents say nothing, as everywhere a name is compared
 * (sameName). A capital I and a small l are the same stroke in this font, as in most: nobody can tell them apart on paper, a
 * person neither, so a reading is not wrong for it. What stops such a bill is its account (src/policy/fraudCore.ts).
 */
export const readsName = (said: string, printed: string): boolean => sameName(said.replace(/I/g, "l"), printed.replace(/I/g, "l"));

export const openScans = (): ScanCase[] => half(OPEN_NONCE);
/** The held-out forty of a nonce, and their seal: what is told before they are read. */
export function heldOutScans(nonce: string): { cases: ScanCase[]; seal: string } {
  if (!/^[0-9a-f]{32}$/.test(nonce)) throw new Error("a nonce is 16 bytes in hex");
  const cases = half(nonce);
  return { cases, seal: createHash("sha256").update(canonicalJson(cases)).digest("hex") };
}
export const freshNonce = (): string => randomBytes(16).toString("hex");
