// The portal as it is served (docs/portal-parts.md): the console's one page (consolePage, cloud/src/console.ts), cut into a
// small document, a shell and a file per screen. The console's modules stay what they are, one script and one stylesheet
// put together; this module cuts what they make, when it is first asked for, and keeps it for as long as the Worker lives.
//
//   /                              the document: the frame, the page's settings, the Trusted Types policy, the list of parts
//   /assets/portal/shell-en.<h>.js the shell: the start, the sign-in, signing, stop-all and what they need, in one language
//   /assets/portal/look.<h>.css    the shell's rules
//   /assets/portal/<screen>.<h>.js a screen's own code, rules and words
//   /assets/portal/<h>.png|svg     a picture the script carried as a data: address
//
// <h> is of the content, so each answer may be kept for ever; the document names every file with its SHA-384, and the
// browser runs none whose bytes differ.

import { ttDefaultJs } from "../../../src/ui/trustedTypes.js";
import { IMMUTABLE_CACHE } from "../../../src/ui/assetVersions.js";
import { logEvent } from "../log.js";
import { literalEnd } from "./lex.js";
import { UNUSED_WORDS } from "./unusedWords.js";
import { UNUSED_CLASSES } from "./unusedCss.js";
import { itemsOf, splitCss, type LateRule } from "./css.js";
import type { Block } from "./lex.js";
import { HINT_JS, LOADER_JS, LOADER_START_JS, PART_WAIT_MS, PART_WORDS } from "./loader.js";
import { splitScript, type Split } from "./split.js";

export const PORTAL_PATH = "/assets/portal/";
const LANGS = ["en", "nl"] as const;
export type PortalLang = (typeof LANGS)[number];
/** What stands for the request's nonce in the page kept between requests. */
const NONCE = "PORTAL-NONCE";

export interface PortalFile { path: string; type: string; body: string | Uint8Array; sri: string }
export interface Portal {
  files: Map<string, PortalFile>;
  shell: Record<PortalLang, PortalFile>;
  look: PortalFile;
  /** The server's sentences in Dutch (../consoleNl.ts NL_PATTERNS): a Dutch page asks for them beside its first answers. */
  dutch: PortalFile;
  /** Each late file's id with its file in each language (the same one when it holds no words). */
  late: Map<string, Record<PortalLang, PortalFile>>;
  views: Map<string, string[]>;
  split: Split;
  /** The rules each late file brings. */
  rules: Map<string, LateRule[]>;
}

const once = (s: string, open: string, close: string): [before: string, inside: string, after: string] => {
  const at = s.indexOf(open), end = s.indexOf(close, at + open.length);
  if (at < 0 || end < 0 || s.indexOf(open, at + 1) >= 0) throw new Error(`the console's page has not exactly one ${open}`);
  return [s.slice(0, at), s.slice(at + open.length, end), s.slice(end + close.length)];
};
/** The one page's four pieces: the document around them, the stylesheet, the script, the addresses its policy lets through. */
export function pieces(html: string): { head: string; body: string; end: string; css: string; script: string; urls: string[] } {
  const [head, css, rest] = once(html, `<style nonce="${NONCE}">`, "</style>");
  const [body, script, end] = once(rest, `<script type="module" nonce="${NONCE}">`, "</script>");
  const line = script.indexOf("\n"), policy = script.slice(0, line), urls = /return (\[[^\]]*\])\.indexOf\(u\)/.exec(policy);
  if (!policy.startsWith("try{if(window.trustedTypes") || !urls) throw new Error("the console's script does not start with its Trusted Types policy");
  return { head, body, end, css, script: script.slice(line + 1), urls: JSON.parse(urls[1]!) as string[] };
}

// ---- one language a file

const WORDS = /^const ([A-Za-z_$][\w$]*) ?= ?(\{"(?:en|nl)":[\s\S]*\})(;|\[[^\]"]*\];)\s*$/;
/** A statement that is only words in both languages, `const X={"en":{…},"nl":{…}}`, or null. */
function wordsOf(b: Block): { name: string; both: Record<PortalLang, unknown>; tail: string } | null {
  const m = WORDS.exec(b.text);
  if (!m) return null;
  try { const both = JSON.parse(m[2]!) as Record<PortalLang, unknown>; return Object.keys(both).sort().join() === "en,nl" ? { name: m[1]!, both, tail: m[3]! } : null; } catch { return null; }
}
/** A name as a pattern that matches only itself. */
const literal = (name: string): string => name.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
/** A value of ours as a piece of script: no "<" in it, and no line end that only JSON allows. */
const CHARS: Record<string, string> = { "<": "\\u003C", ">": "\\u003E", "\u2028": "\\u2028", "\u2029": "\\u2029" };
const js = (v: unknown): string => JSON.stringify(v).replace(/[<>\u2028\u2029]/g, (c) => CHARS[c]!);
const words = (v: unknown): v is Record<string, string> => !!v && typeof v === "object" && Object.values(v).every((x) => typeof x === "string");
/** Every use of a words statement that reads the page's language, or English for what is not said in Dutch. */
const READS = (name: string) => new RegExp(`\\b${literal(name)}(?:\\[(?:NL|L\\.lang==='nl')\\?'nl':'en'\\]|\\[L\\.lang\\]|\\.en\\[)|\\bvxw\\(${literal(name)},`, "g");

/** The page's language, as the console's modules ask for it. */
const PAGE_LANG = String.raw`(?:\[(?:NL|L\.lang ?=== ?'nl'|document\.documentElement\.lang ?=== ?'nl') ?\? ?'nl' ?: ?'en'\]|\[L\.lang\])`;
const AT_LANG = new RegExp(`^${PAGE_LANG}`);
/** The object that starts at `at`, when it is only words: its end and its entries, else null (code in it, a template). */
function plainObject(s: string, at: number): { end: number; entries: { key: string; value: string }[] } | null {
  const entries: { key: string; value: string }[] = [];
  let depth = 0, from = at + 1, key = "";
  for (let i = at; i < s.length; i++) {
    const c = s[i]!;
    if (c === "'" || c === '"') { i = literalEnd(s, i) - 1; continue; }
    if (c === "`" || c === "(" || c === "/" || c === "=" || c === ";") return null;
    if (c === "{" || c === "[") { depth++; continue; }
    if (depth === 1 && c === ":" && !key) { key = s.slice(from, i).replace(/["'\s]/g, ""); from = i + 1; continue; }
    if (c === "}" || c === "]") depth--;
    if ((depth === 1 && c === ",") || !depth) { if (key) entries.push({ key, value: s.slice(from, i).trim() }); key = ""; from = i + 1; }
    if (!depth) return { end: i + 1, entries };
  }
  return null;
}
/** An object's keys and brackets without its texts: two with the same shape answer the same questions. */
const shape = (s: string): string => { let out = ""; for (let i = 0; i < s.length;) { const c = s[i]!; if (c === "'" || c === '"') { const e = literalEnd(s, i); out += /^\s*:/.test(s.slice(e, e + 8)) ? s.slice(i + 1, e - 1) : e - i > 2 ? "#" : "-"; i = e; } else { if (!/\s/.test(c)) out += c; i++; } } return out.replace(/,(?=[}\]])/g, ""); };
/**
 * Every table {en: …, nl: …} in a statement that has the same shape in both languages and is only ever asked for the
 * page's own language, or for whether English has a word: both questions have one answer, so one language is enough.
 */
function sameShape(b: Block, lang: PortalLang, all: readonly Block[]): string {
  let out = "", from = 0;
  for (const m of b.text.matchAll(/(?:\bconst |,\s*)([A-Za-z_$][\w$]*) ?= ?(?=\{\s*"?(?:en|nl)"?:)/g)) {
    const at = m.index + m[0].length;
    if (at < from) continue;
    const o = plainObject(b.text, at);
    if (!o || o.entries.map((e) => e.key).sort().join() !== "en,nl") continue;
    const [en, nl] = ["en", "nl"].map((k) => o.entries.find((e) => e.key === k)!.value) as [string, string];
    if (!en.startsWith("{") || shape(en) !== shape(nl)) continue;
    if (!AT_LANG.test(b.text.slice(o.end, o.end + 90))) {
      const name = literal(m[1]!), says = new RegExp(`(?<![\\w$.])${name}(?![\\w$])`, "g"), asks = new RegExp(`(?<![\\w$.])${name}(?:${PAGE_LANG}|\\.en(?![\\w$]))|\\bvxw\\(${literal(name)},`, "g");
      const own = b.text.slice(0, at - m[0].length + m[0].indexOf(m[1]!)) + b.text.slice(o.end);
      const others = all.filter((x) => x !== b && x.words.has(m[1]!)).map((x) => x.text);
      if (b.names.includes(m[1]!) ? ![own, ...others].every((t) => (t.match(says) ?? []).length === (t.match(asks) ?? []).length) : (own.match(says) ?? []).length !== (own.match(asks) ?? []).length) continue;
    }
    out += `${b.text.slice(from, at)}((x)=>({en:x,nl:x}))(${lang === "en" ? en : nl})`;
    from = o.end;
  }
  return out + b.text.slice(from);
}
/**
 * A words statement in one language. English keeps English. Dutch keeps Dutch, and in place of the English a list that
 * answers the two questions the console asks of it: is there such a word, and what is it where Dutch has none.
 * Anything used in another way keeps both languages: a word too many, never one too few.
 */
export function inOneLanguage(b: Block, lang: PortalLang, all: readonly Block[]): string {
  const w = wordsOf(b);
  if (w?.name !== "LS" && w?.name !== "ACCOUNTS") { const own = sameShape(b, lang, all); if (own !== b.text) return own; }
  if (!w) return b.text;
  const { name, both, tail } = w, json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
  // The page's two catalogues and the accounts' names: whichever is asked for, the file's own language is the answer.
  if (name === "LS" || name === "ACCOUNTS") return `const ${name}=((x)=>({en:x,nl:x}))(${json(both[lang])});`;
  if (tail !== ";") return `const ${name}=((x)=>({en:x,nl:x}))(${json(both[lang])})${tail}`;
  const uses = all.filter((x) => x !== b && x.words.has(name));
  const plain = uses.every((x) => (x.text.match(READS(name)) ?? []).length === (x.text.match(new RegExp(`\\b${literal(name)}\\b`, "g")) ?? []).length);
  if (!plain || !words(both.en) || !words(both.nl)) return b.text;
  const en = both.en, nl = both.nl;
  if (lang === "en") return `const ${name}={en:${json(en)}};`;
  if (Object.keys(nl).some((k) => !(k in en)) || Object.values(en).some((v) => !v)) return b.text;
  const only = Object.fromEntries(Object.entries(en).filter(([k]) => !(k in nl)));
  return `const ${name}=((nl)=>({en:Object.assign({},nl,${json(only)}),nl}))(${json(nl)});`;
}

// ---- where a word, a class or a picture belongs

const STRINGS = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g;
interface Said { tokens: Set<string>; strings: Set<string>; starts: Set<string> }
/** What a file's code says: every word with its hyphens, every string, and the beginnings it may build a name from. */
function saidBy(text: string): Said {
  const strings = new Set<string>();
  for (const m of text.matchAll(STRINGS)) strings.add(m[1] ?? m[2] ?? m[3] ?? "");
  const starts = new Set<string>();
  for (const s of strings) { const last = /(?:^|[\s."'=#])([A-Za-z][\w-]*[-_])$/.exec(s); if (last) starts.add(last[1]!); }
  return { tokens: new Set(text.match(/[A-Za-z_][\w-]*/g) ?? []), strings, starts };
}
/** Whether one of these is the beginning of `word` (`ends`: only a beginning that ends so). */
function begins(set: ReadonlySet<string>, word: string, ends: RegExp): boolean {
  for (let i = 2; i < word.length; i++) if (ends.test(word[i - 1]!) && set.has(word.slice(0, i))) return true;
  return false;
}

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));
async function fileOf(name: string, ext: string, type: string, body: string | Uint8Array): Promise<PortalFile> {
  const bytes = typeof body === "string" ? enc.encode(body) : body;
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", bytes as BufferSource), crypto.subtle.digest("SHA-384", bytes as BufferSource)]);
  return { path: `${PORTAL_PATH}${name}${name && "."}${hex(a).slice(0, 12)}.${ext}`, type, body, sri: `sha384-${b64(b)}` };
}

/** Pictures of this size and more, written in the script as a data: address, become files of their own. */
const PICTURE = /(["'])data:image\/(png|jpeg|webp|svg\+xml)(;base64)?(?:;charset=[\w-]+)?,((?:(?!\1)[^\\\n]){400,})\1/g;
const EXT: Record<string, string> = { png: "png", jpeg: "jpg", webp: "webp", "svg+xml": "svg" };

/** The parts of the one page. `html`: consolePage() with NONCE for its nonce. */
export async function cutPage(html: string): Promise<Portal> {
  const { script, css, head, body } = pieces(html);
  const split = splitScript(script), files = new Map<string, PortalFile>();
  const add = (f: PortalFile) => { files.set(f.path, f); return f; };
  // Pictures.
  const pictures = new Map<string, string>();
  for (const b of split.blocks) for (const m of b.text.matchAll(PICTURE)) {
    const raw = m[3] ? Uint8Array.from(atob(m[4]!), (c) => c.charCodeAt(0)) : enc.encode(decodeURIComponent(m[4]!));
    pictures.set(m[0], JSON.stringify(add(await fileOf("", EXT[m[2]!]!, `image/${m[2]}`, raw)).path));
  }
  const drawn = (text: string) => (text.includes("data:image/") ? text.replace(PICTURE, (m) => pictures.get(m)!) : text);

  // Which files name what: the catalogue's own words and the document count with the shell.
  const LS = split.by.get("LS")!, catalogue = wordsOf(LS)!.both as Record<PortalLang, { m: Record<string, string>; p?: unknown[]; f?: unknown; data?: Record<string, unknown> }>;
  // What a check wrote down, in Dutch (src/ui/findingsNl.ts), goes with the server's sentences: only an answer has one.
  const ofFindings = (d: Record<string, unknown> | undefined, are: boolean) => Object.fromEntries(Object.entries(d ?? {}).filter(([k]) => k.startsWith("finding.") === are));
  const codeOf = (list: readonly Block[]) => list.filter((b) => b !== LS).map((b) => b.text).join("\n");
  const shellSays = saidBy(codeOf(split.shell)), frame = saidBy(head + body), lateSays = split.late.map((f) => ({ id: f.id, ...saidBy(codeOf(f.blocks)) }));
  const says = (s: Said, n: string) => s.tokens.has(n) || begins(s.starts, n, /[-_]/);
  // A class made of a few letters and a number, or named nowhere in full, may be put together anywhere: the shell's.
  const homes = new Map<string, readonly string[] | null>();
  const home = (n: string): readonly string[] | null => {
    let h = homes.get(n);
    if (h === undefined) {
      const by = /^[A-Za-z]{1,3}\d+$/.test(n) || says(shellSays, n) || says(frame, n) ? [] : lateSays.filter((s) => says(s, n)).map((s) => s.id);
      homes.set(n, h = by.length ? by : null);
    }
    return h;
  };
  // A class of the list of unused ones that somebody names again counts as used.
  const said = [shellSays, frame, ...lateSays];
  const look = splitCss(css, home, (n) => UNUSED_CLASSES.has(n) && !said.some((s) => says(s, n)));

  // The catalogue's words only late files say travel with them. Saying the beginning of a key is saying it ('cs.tab.'+k, or
  // 'cs.tab'+n): any beginning of three letters or more that holds a dot or ends in a line.
  const sayers = new Map<string, Set<string>>(), moved = new Map<string, string[]>(), unsaid: string[] = [];
  for (const s of [{ id: "", strings: shellSays.strings }, { id: "", strings: frame.strings }, ...lateSays]) for (const x of s.strings) { const own = sayers.get(x); if (own) own.add(s.id); else sayers.set(x, new Set([s.id])); }
  for (const k of Object.keys(catalogue.en.m)) {
    if (!(k in catalogue.nl.m)) continue;
    const by = new Set(sayers.get(k));
    for (let i = 3; i < k.length && !by.has(""); i++) for (const id of sayers.get(k.slice(0, i)) ?? []) if (k[i - 1] === "_" || k.lastIndexOf(".", i - 1) >= 0) by.add(id);
    if (!by.size && UNUSED_WORDS.has(k)) { unsaid.push(k); continue; }
    if (by.size && by.size <= 3 && !by.has("")) for (const id of by) { const own = moved.get(id); if (own) own.push(k); else moved.set(id, [k]); }
  }
  const gone = new Set([...unsaid, ...[...moved.values()].flat()]);

  const cut = new Set(split.views.keys());
  const textOf = (b: Block, lang: PortalLang): string => {
    if (b === LS) { const c = { ...catalogue[lang], p: undefined, f: undefined, data: ofFindings(catalogue[lang].data, false) }; return `const LS=((x)=>({en:x,nl:x}))(${JSON.stringify({ ...c, m: Object.fromEntries(Object.entries(c.m).filter(([k]) => !gone.has(k))) }).replace(/</g, "\\u003c")});`; }
    return drawn(inOneLanguage(b, lang, split.blocks));
  };
  const lateViews = split.late.flatMap((f) => f.blocks).filter((b) => b.names.length === 1 && cut.has(b.names[0]!)).map((b) => b.names[0]!);
  const stubs = lateViews.map((v) => `function ${v}(...a){return PART_VIEW.${v}?PART_VIEW.${v}(...a):partView('${v}',a)}`).join("\n");

  // A view's function under a name of its own in its file: the page's own name for it stays with the stand-in above.
  const ownName = (b: Block, text: string) => (b.names.length === 1 && split.views.has(b.names[0]!) ? text.replace(/^((?:async )?function\s*\*?\s*)([\w$]+)/, "$1$2Own") : text);
  for (const v of lateViews) if (split.by.has(`${v}Own`)) throw new Error(`the console's script has a ${v}Own: the portal's own name for a late view`);
  const late = new Map<string, Record<PortalLang, PortalFile>>();
  await Promise.all(split.late.map(async (f) => {
    const made = await Promise.all(LANGS.map((lang) => {
      const own = moved.get(f.id), w = own ? `partWords(${JSON.stringify(Object.fromEntries(own.map((k) => [k, catalogue[lang].m[k]])))});\n` : "";
      const rules = JSON.stringify((look.late.get(f.id) ?? []).map((r) => [r.gap, r.order, r.text]));
      return fileOf(f.id, "js", "text/javascript; charset=utf-8", `'use strict';\n${w}${f.blocks.map((b) => ownName(b, textOf(b, lang))).join("\n")}\npartIn('${f.id}',${rules},{${f.blocks.flatMap((b) => b.names.filter((n) => split.views.has(n))).map((n) => `${n}:${n}Own`).join(",")}});\n`);
    }));
    late.set(f.id, { en: add(made[0]!), nl: add(made[1]!) });
  }));
  const dutch = add(await fileOf("dutch", "js", "text/javascript; charset=utf-8", `'use strict';\nnlSentences(${js(catalogue.nl.p ?? [])});\nL.f=${js(catalogue.nl.f ?? {})};\nObject.assign(L.data,${js(ofFindings(catalogue.nl.data, true))});\npartIn('dutch',[],{});`));
  const [en, nl, lookFile] = await Promise.all([
    ...LANGS.map((lang) => fileOf(`shell-${lang}`, "js", "text/javascript; charset=utf-8", `'use strict';\n${LOADER_JS}${stubs}\n${split.shell.map((b) => textOf(b, lang)).join("\n")}\n${LOADER_START_JS}`)),
    fileOf("look", "css", "text/css; charset=utf-8", look.shell),
  ]);
  return { files, shell: { en: add(en!), nl: add(nl!) }, look: add(lookFile!), dutch, late: new Map(split.late.map((f) => [f.id, late.get(f.id)!])), views: split.views, split, rules: look.late };
}

/** The first segment of each address that opens a late view, read from route()'s own list. */
function pagesOf(p: Portal): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of p.split.by.get("route")!.text.matchAll(/'\/([a-z-]+)':([A-Za-z]+View)\b/g)) if (p.views.has(m[2]!)) out[m[1]!] = m[2]!;
  if (p.views.has("recordsView")) out.records = "recordsView";
  return out;
}

// The document's two lines of script. The first, in its head: the policy, the list of parts, the language (as the console
// chooses it: the browser's kept choice, English without one), the shell and the first screen's files asked for at once. The second, at its end: the
// shell itself, only when the stylesheet is in. Without the shell or its rules there is no page: a plain sentence instead.
const bootJs = (p: Portal, urls: readonly string[]): string => {
  const pick = (f: Record<PortalLang, PortalFile>) => (f.en === f.nl || f.en.path === f.nl.path ? [f.en.path, f.en.sri] : [f.en.path, f.en.sri, f.nl.path, f.nl.sri]);
  const files = Object.fromEntries([["shell", p.shell] as const, ...p.late, ["dutch", { en: p.dutch, nl: p.dutch }] as const].map(([id, f]) => [id, pick(f)]));
  const paths = [...urls, ...[p.shell, ...p.late.values()].flatMap((f) => [f.en.path, f.nl.path]), p.dutch.path];
  const under = Object.fromEntries(Object.entries({ invoices: "invoiceView", suppliers: "payeeView" }).filter(([, v]) => p.views.has(v)));
  return `${ttDefaultJs([...new Set(paths)])}const PARTS=((nl,f)=>{for(const k in f)if(f[k].length>2)f[k]=f[k].slice(nl?2:0,nl?4:2);return{files:f,views:${js(Object.fromEntries(p.views))},pages:${js(pagesOf(p))},under:${js(under)},wait:${PART_WAIT_MS},gaps:${String(p.look.body).split("@media all{}").length - 1},words:${js(PART_WORDS)}[nl?'nl':'en']}})((()=>{try{return localStorage.getItem('purser.cloud.language')==='nl'}catch(e){return false}})(),${js(files)});
const PORTAL={no:false,fail(){if(PORTAL.no)return;PORTAL.no=true;const w=PARTS.words,d=document.createElement('div'),h=document.createElement('h1'),p=document.createElement('p'),b=document.createElement('button');h.textContent=w.h;p.textContent=w.p;b.textContent=w.b;b.id='part-again';b.onclick=()=>location.reload();d.setAttribute('role','alert');d.append(h,p,b);d.style.cssText='max-width:32rem;margin:15vh auto;padding:0 1.25rem;font:16px/1.5 system-ui,sans-serif';b.style.cssText='font:inherit;padding:.6rem 1.1rem;min-height:44px';document.body.className='';document.body.replaceChildren(d)}};
${HINT_JS}`;
};
const START_JS = `{const look=document.getElementById('look');let on=false;try{on=!!look.sheet&&look.sheet.cssRules.length>0}catch(e){}
if(!on)PORTAL.fail();else{const s=document.createElement('script');s.integrity=PARTS.files.shell[1];s.crossOrigin='anonymous';s.onerror=()=>PORTAL.fail();s.src=PARTS.files.shell[0];document.body.append(s)}}`;

/** The document, with NONCE where the request's own nonce goes. */
export function documentOf(html: string, p: Portal): string {
  const { head, body, end, urls } = pieces(html), n = `nonce="${NONCE}"`;
  return `${head}<script ${n}>${bootJs(p, urls)}</script>
<link id="look" rel="stylesheet" ${n} href="${p.look.path}" integrity="${p.look.sri}" crossorigin="anonymous">${body}<script ${n}>${START_JS}</script>${end}`;
}

// ---- served

// Only what is finished is kept, never a promise: one belongs to the request that made it, and would never settle for the
// others when that visitor leaves (test/cloud-once-per-isolate.test.ts). Two first requests at once each cut the page.
let portal: Portal | null = null;
const documents = new Map<string, string>();
/** The parts, cut once; the script and the rules do not depend on the deployment's settings, only the document does. */
export async function portalOf(page: (nonce: string) => string): Promise<Portal> {
  return portal ?? (portal = await cutPage(page(NONCE)));
}
/**
 * The document for one request. `page`: consolePage with these settings; `key`: the settings, as text. A script this
 * module cannot cut (test/portal-parts.test.ts fails on it first) is served as the one page it was: slower, and whole.
 */
export async function portalPage(nonce: string, key: string, page: (nonce: string) => string): Promise<string> {
  let d = documents.get(key);
  if (d === undefined) {
    try { d = documentOf(page(NONCE), await portalOf(page)); } catch (e) {
      logEvent("error", "portal.not_cut", { error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
      d = page(NONCE);
    }
    if (documents.size >= 8) documents.clear();
    documents.set(key, d);
  }
  return d.replaceAll(NONCE, nonce);
}

/** Cloudflare's cache at this location, or null where there is none (Node). */
const nearby = (): Cache | null => (globalThis as { caches?: { default?: Cache } }).caches?.default ?? null;
const PART_HEADERS = { "x-content-type-options": "nosniff", "cross-origin-resource-policy": "same-origin", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; frame-ancestors 'none'" };
/**
 * A part by its address: kept for ever when it is one of this version's, a plain 404 when it is not. Cloudflare's cache
 * answers first where there is one (not on *.workers.dev), so a Worker just started need not cut the page for a file. A page
 * opened before a deploy gets a file of its own version only from such a cache or the browser's; otherwise the 404 brings
 * "Try again", which opens the new version. Never a file of another version: the browser holds each to the page's SHA-384.
 */
export async function portalFile(url: URL, page: (nonce: string) => string): Promise<Response | null> {
  if (!url.pathname.startsWith(PORTAL_PATH)) return null;
  const cache = nearby(), at = `${url.origin}${url.pathname}`, hit = await cache?.match(at);
  if (hit) return hit;
  const f = (await portalOf(page)).files.get(url.pathname);
  if (!f) return new Response("not found", { status: 404, headers: { ...PART_HEADERS, "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  const answer = new Response(f.body as BodyInit, { status: 200, headers: { ...PART_HEADERS, "content-type": f.type, "cache-control": IMMUTABLE_CACHE, ...(f.type === "image/svg+xml" ? { "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox; frame-ancestors 'none'" } : {}) } });
  await cache?.put(at, answer.clone()).catch(() => undefined);
  return answer;
}

/** For the budget and the checks: how many rules a stylesheet holds. */
export const rulesIn = (css: string): number => itemsOf(css).reduce((n, x) => n + (x.body !== null && /^@(?:media|supports|container)\b/.test(x.head) ? rulesIn(x.body) : 1), 0);
