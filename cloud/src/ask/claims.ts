// Whether a cited source really holds what a sentence says (X-PLAN-110, 26 Dec 2026). A wrong sentence with a true source
// under it is the kind a tired owner believes. Figures are checked elsewhere (./core.ts citesWrongly). Here, in code and
// with no model and no embeddings, for a sentence that cites a source:
//   names      each name, code or product it gives stands in the source it cites, or in the question;
//   no or yes  the part of the source it comes closest to says it the same way round: "may pay" is not taken from "may
//              never pay". Where one is hedged ("only", "until", "unless") and the other not, code cannot tell, and lets it by;
//   the words  at least a part of its main words stand in the source. A sentence about something else does not.
// The last two only for a passage of the docs (a record is fields, not sentences) and only in the source's own language.
// It judges words, not truth: a false sentence made of the source's own words, the same way round, passes; so does a
// strange name that begins the sentence, where every word has a capital. How often it
// takes away a good sentence is counted on docs/evals/ask-claims.json (test/ask-heldout.test.ts) and shown there.
export interface Cited { text: string; /** A passage of the docs; false: what a tool read (records). */ prose: boolean }
export type ClaimFault = "name" | "polarity" | "words";

const NO = /\b(?:no|not|never|cannot|none|nobody|nothing|neither|nor|niet|geen|nooit|niemand|niets|fail(?:s|ed)?|refus(?:e|es|ed|al)|declin(?:e|es|ed)|reject(?:s|ed)?|mislukt|weiger(?:t|en|de)|geweigerd)\b|n['’]t\b/giu;
const VAGUE = /^(?:(?:any|some)(?:th.*|on.*|body)|already|yet|here|alweer|iets|iemand|purs.*)$/u;
const HEDGED = /\b(?:only|unless|until|except|without|before|if|when|instead|rather|alleen|tenzij|totdat|behalve|zonder|voordat|als|wanneer|pas)\b/giu;
const DUTCH = /\b(?:de|het|een|en|van|je|jouw|niet|wordt|zijn|voor|met|op|dat|die|naar|bij|ook|moet|moeten|als|dan|zo|meer|kan|mag|geen|er|hij|pas|boven|tekent|tekenen)\b/giu, ENGLISH = /\b(?:the|and|you|your|not|are|for|with|on|that|which|to|at|also|by|it)\b/giu;
/** Names anybody may give: they are in Purser's own rules, or are no names of a thing at all. */
const COMMON = new Set(["purser", "cfo", "cfo's", "face", "id", "face id", "ai", "pdf", "eur", "usd", "gbp", "euro", "vat", "btw", "iban", "eu", "uk", "us", "api", "i", "claude", "ok", "ask",
  ..."january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday januari februari maart mei juni juli augustus oktober maandag dinsdag woensdag donderdag vrijdag zaterdag zondag dutch english nederlands engels nederland netherlands europe europa".split(" ")]);
const NAME = /(?<![\p{L}\p{N}])(?:\p{Lu}[\p{L}\p{N}&’'-]+|\p{L}+-?\d[\p{L}\p{N}-]*)/gu;

const plain = (s: string) => s.normalize("NFKC").replace(/\[\d{1,2}\]/g, " ").replace(/https?:\/\/\S+/g, " ").replace(/[*_`#>|]/g, " ").replace(/\s+/g, " ").trim();
const count = (s: string, re: RegExp) => s.match(re)?.length ?? 0;
const inDutch = (s: string) => count(s, DUTCH) > count(s, ENGLISH);
/** A text's names, without the word a sentence happens to begin with. */
function namesIn(s: string): string[] {
  return [...s.matchAll(NAME)].filter((m) => m.index > 0 && !/[.!?:"“'(•-]\s*$/.test(s.slice(0, m.index)) || /\d/.test(m[0])).map((m) => m[0].replace(/[’']s$/i, "").replace(/[-'’]+$/, "").toLowerCase()).filter((n) => n.length > 1 && !COMMON.has(n));
}

/** Why this sentence may not stand on the sources it cites, or null. `stems`: ./core.ts words (the retriever's own). */
export function claimFault(sentence: string, cited: readonly Cited[], question: string, stems: (s: string) => string[]): ClaimFault | null {
  const s = plain(sentence);
  if (!cited.length || !s) return null;
  const held = `${cited.map((c) => plain(c.text)).join("\n")}\n${plain(question)}`.toLowerCase(), squeezed = held.replace(/[^\p{L}\p{N}]+/gu, "");
  for (const n of namesIn(s)) if (!held.includes(n) && !squeezed.includes(n.replace(/[^\p{L}\p{N}]+/gu, ""))) return "name";
  // The source's own sentence, word for word and whole ("agents may pay" is not one of "no agents may pay").
  const bare = (x: string) => plain(x).replace(/[.!?\s]+$/, "").toLowerCase();
  // (A passage of the docs begins with a line that is its title: its first sentence is looked for with and without that line.)
  if (cited.some((c) => [c.text, c.text.replace(/^[^\n]*\n/, "")].some((t) => t.split(/(?<=[.!?])\s+/).some((x) => bare(x) === bare(s))))) return null;
  const docs = cited.filter((c) => c.prose);
  if (!docs.length || docs.length < cited.length) return null;
  const text = docs.map((c) => plain(c.text)).join(" ");
  if (inDutch(s) !== inDutch(text)) return null;
  // The main words: the retriever's own, without figures.
  const own = [...new Set(stems(s))].filter((w) => !/^\d+$/.test(w) && w.length > 2);
  if (own.length < 3) return null;
  const all = new Set([...stems(text), ...stems(question)]);
  if (own.length >= 4 && own.filter((w) => all.has(w)).length / own.length < 0.34) return "words";
  // A part of the sentence that says what a part of the source says, the other way round, may not stand.
  const theirs = parts(text, stems);
  for (const p of parts(s, stems)) {
    const same = theirs.map((t) => ({ t, n: [...p.words].filter((w) => t.words.has(w)).length })).filter(({ t, n }) => n >= 2 && n / Math.min(p.words.size, t.words.size) >= 0.75 && (n > 2 || p.words.size + t.words.size <= 5) && t.hedges === p.hedges);
    // A part of the source that is in it whole counts first; else the one it shares most with.
    const whole = same.filter(({ t, n }) => n >= 3 && n === t.words.size), most = Math.max(...same.map((x) => x.n)), near = whole.length ? whole : same.filter((x) => x.n === most);
    if (near.length && near.every((x) => x.t.no !== p.no)) return "polarity";
  }
  return null;
}
/** A text in its parts (up to a comma, a colon, a full stop, "and", "but"): their main words, whether they say no, and what they hedge with. */
function parts(text: string, stems: (s: string) => string[]): { words: Set<string>; no: boolean; hedges: string }[] {
  return text.replace(/(^|[.!?]\s+)(?:no|nee|yes|ja)[,.]\s+/gi, "$1").split(/[.!?;:,]\s+|\s(?:but|and|maar|en)\s/i)
    .map((t) => ({ words: new Set(stems(t.replace(NO, " ")).filter((w) => !/^\d+$/.test(w) && !VAGUE.test(w))), no: count(t, NO) % 2 === 1, hedges: [...new Set(t.toLowerCase().match(HEDGED) ?? [])].sort().join(" ") }))
    .filter((p) => p.words.size >= 2);
}
