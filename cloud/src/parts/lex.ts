// A reader of the console's own script (docs/portal-parts.md): where each top-level statement starts and ends, which names
// it makes, which words it uses, and the same text without its comments. One pass, no library, fast enough for a Worker's
// first request; test/portal-parts.test.ts holds its answer to a real parser's over the whole script.
//
// A block is one or more whole top-level statements: a new one starts at the first column of a line, outside every bracket,
// string and comment, after a statement that ended (";" or "}"). So a module may be written as every one is today: each
// top-level statement at the start of its line. What it cannot be sure of it refuses, with the place: never a guess.

export interface Block {
  /** Its place in the script. */
  i: number;
  /** The text without comments. */
  text: string;
  /** The names it declares at the top level. */
  names: string[];
  /** Every word in it (a name it uses is one of these; a word in a string counts too: too much is safe, too little is not). */
  words: Set<string>;
  /** It uses no name at all outside a string: data, not code. */
  data: boolean;
  /** The top-level statement does something when it runs (it is not only a declaration). */
  acts: boolean;
}

/** What a character may be, by its code: 1 begins a word, 2 a digit. Tables, not expressions: this runs over every character. */
const KIND = Uint8Array.from({ length: 128 }, (_x, c) => { const s = String.fromCharCode(c); return /[A-Za-z_$]/.test(s) ? 1 : /[0-9]/.test(s) ? 2 : 0; });
const kind = (s: string, i: number): number => { const c = s.charCodeAt(i); return c < 128 ? KIND[c]! : 0; };
const WORD = /[A-Za-z_$][\w$]*/y;
/** After one of these words a "/" starts a regular expression. */
const BEFORE_REGEX = new Set(["return", "typeof", "case", "in", "of", "delete", "void", "throw", "new", "else", "do", "await", "yield", "instanceof"]);
const DECLARES = /^(?:async function|function|class|const|let|var)\b/;

/** The end of the string, template or regular expression that starts at `at`. */
export function literalEnd(s: string, at: number): number {
  const q = s[at]!;
  let set = false;
  for (let i = at + 1; i < s.length; i++) {
    const c = s[i]!;
    if (c === "\\") { i++; continue; }
    if (q === "/") {
      if (c === "[") set = true; else if (c === "]") set = false;
      else if (c === "/" && !set) { i++; while (/[a-z]/.test(s[i] ?? "")) i++; return i; }
      else if (c === "\n") break;
      continue;
    }
    if (c === q) return i + 1;
    if (q === "`" && c === "$" && s[i + 1] === "{") throw new Error(`the console's script has a template with \${…} at ${JSON.stringify(s.slice(at, at + 60))}: write it as strings joined with +`);
    if (c === "\n" && q !== "`") break;
  }
  throw new Error(`the console's script has a string that does not end at ${JSON.stringify(s.slice(at, at + 60))}`);
}

/** The words of a string that are read as code would be: a name in a string is kept, so nothing asked for by name is missed. */
function addWords(into: Set<string>, s: string): void { for (const w of s.match(/[A-Za-z_$][\w$]*/g) ?? []) into.add(w); }

const refuse = (src: string, at: number, what: string): never => { throw new Error(`the console's script has ${what} at ${JSON.stringify(src.slice(at, at + 60))}`); };

export function blocksOf(src: string): Block[] {
  const out: Block[] = [];
  let parts: string[] = [], words = new Set<string>(), names: string[] = [], acts = false, data = true;
  let depth = 0, from = 0, prev = "", ended = true, fresh = true, member = false;
  // Within a const/let/var statement, a name follows the word or a comma at depth 0 (or stands in its pattern).
  // For each open bracket: whether it is the condition of an if, while or for ("/" after it starts a regular expression).
  const conditions: boolean[] = [];
  let before = "";
  let declaring: "" | "name" | "value" = "", pattern = 0;
  const flush = () => {
    const text = parts.join("").replace(/\n[ \t]*(?=\n)/g, "").trim();
    if (text) out.push({ i: out.length, text, names, words, acts, data });
    parts = []; words = new Set(); names = []; acts = false; data = true;
  };
  const n = src.length;
  let i = 0;
  while (i < n) {
    const c = src[i]!;
    if (c === "\n") { i++; fresh = true; continue; }
    if (c === " " || c === "\t" || c === "\r") { i++; if (fresh) fresh = false; continue; }
    if (c === "/" && src[i + 1] === "/") { parts.push(src.slice(from, i)); const e = src.indexOf("\n", i); i = from = e < 0 ? n : e; continue; }
    if (c === "/" && src[i + 1] === "*") { parts.push(src.slice(from, i), " "); const e = src.indexOf("*/", i + 2); if (e < 0) refuse(src, i, "a comment that does not end"); i = from = e + 2; continue; }
    if (depth === 0 && !ended && fresh && kind(src, i) === 1) refuse(src, i, "a statement before this one without its ';'");
    if (depth === 0 && ended) {
      // A statement starts: at the first column it starts a block.
      if (fresh) { parts.push(src.slice(from, i)); from = i; flush(); }
      const d = DECLARES.exec(src.slice(i, i + 16));
      declaring = "";
      if (!d) { if (c !== ";") acts = true; }
      else if (/function|class/.test(d[0])) { WORD.lastIndex = i + d[0].length; while (!/[A-Za-z_$]/.test(src[WORD.lastIndex] ?? "x")) WORD.lastIndex++; const w = WORD.exec(src); if (w) names.push(w[0]); }
      else declaring = "name";
      ended = false;
    }
    fresh = false;
    if (c === "'" || c === '"' || c === "`") { const e = literalEnd(src, i); if (e - i < 4_000) addWords(words, src.slice(i, e)); i = e; prev = "x"; member = false; continue; }
    if (kind(src, i) === 1) {
      let e = i + 1;
      while (kind(src, e)) e++;
      const w = src.slice(i, e);
      // ".name" is a property, "...name" a spread.
      if (!member) words.add(w);
      if (declaring === "name" && !/^(?:const|let|var)$/.test(w)) { if (src[i + w.length] !== ":") names.push(w); if (!pattern) declaring = "value"; }
      else if (w !== "const") data = false;
      i += w.length; prev = !member && BEFORE_REGEX.has(w) ? "(" : "x"; before = member ? "" : w; member = false; continue;
    }
    if (c === "/" && prev === "}") refuse(src, i, "a '/' after a '}', which may divide or start a regular expression,");
    if ((c === "+" || c === "-") && src[i + 1] === c) { i += 2; if (prev !== "x") prev = c; member = false; continue; }
    if (c === "/" && (prev === "" || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev))) { const e = literalEnd(src, i); i = e; prev = "x"; continue; }
    if (c === "(" || c === "[" || c === "{") { if (declaring === "name") pattern++; depth++; conditions.push(c === "(" && prev === "x" && /^(?:if|while|for|with)$/.test(before)); }
    else if (c === ")" || c === "]" || c === "}") {
      if (--depth < 0) refuse(src, i, "a bracket that nothing opened");
      if (conditions.pop()) { prev = "("; before = ""; member = false; i++; continue; }
      if (pattern && declaring === "name") { if (!--pattern) declaring = "value"; }
      // A function, a class or a block ends with its bracket; an expression goes on to its ";".
      else if (depth === 0 && c === "}") ended = !declaring;
    } else if (depth === 0 && c === ";") { ended = true; declaring = ""; }
    else if (depth === 0 && c === "," && declaring === "value") declaring = "name";
    member = c === "." && src[i + 1] !== "." && src[i - 1] !== ".";
    if (kind(src, i) === 2) { while (/[\w.]/.test(src[i + 1] ?? "")) i++; prev = "x"; i++; continue; }
    before = "";
    prev = c === ")" || c === "]" ? "x" : c === "}" ? (depth === 0 && ended ? ";" : "}") : c;
    i++;
  }
  if (depth) refuse(src, Math.max(0, n - 60), "a bracket that is not closed");
  parts.push(src.slice(from));
  flush();
  return out;
}
