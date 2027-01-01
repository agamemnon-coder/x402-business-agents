// A piece of a page as plain data: ["p", { class: "x" }, "words", ["b", null, "more"]]. The server writes it into the page, and the
// small script of ./openCompanyScript.ts makes the same elements of it in the browser, so there is one place where each piece is made and
// every word of it is a word: in the page it is escaped, in the browser it is a text node. No markup travels.
export type Attrs = Readonly<Record<string, string>> | null;
export type Tree = string | readonly [tag: string, attrs: Attrs, ...kids: (Tree | null)[]];

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const TAG = /^[a-zA-Z][a-zA-Z0-9]*$/, NAME = /^[a-zA-Z][a-zA-Z0-9-]*$/, VOID = new Set(["img", "br", "hr", "input"]);

export function htmlOf(t: Tree | null): string {
  if (t === null) return "";
  if (typeof t === "string") return esc(t);
  const [tag, attrs, ...kids] = t;
  if (!TAG.test(tag) || /^(?:script|style|iframe|object|embed)$/i.test(tag)) throw new Error(`no such piece of a page: ${tag}`);
  const at = Object.entries(attrs ?? {}).map(([k, v]) => { if (!NAME.test(k) || /^on|^style$/i.test(k)) throw new Error(`no such attribute: ${k}`); return v === "" ? ` ${k}` : ` ${k}="${esc(v)}"`; }).join("");
  return VOID.has(tag) ? `<${tag}${at}>` : `<${tag}${at}>${kids.map(htmlOf).join("")}</${tag}>`;
}
/** Every word of it, for a test. */
export const wordsOf = (t: Tree | null): string => (t === null ? "" : typeof t === "string" ? t : t.slice(2).map((k) => wordsOf(k as Tree | null)).join(" "));

/** The same in the browser: a function `make(tree)`. Only elements and text; nothing it is given can become markup. */
export const MAKE_JS = String.raw`const NS='http://www.w3.org/2000/svg',SVG=new Set(['svg','use','circle','path','g']);
const make=(t)=>{if(typeof t==='string')return document.createTextNode(t);const [tag,at,...kids]=t,e=SVG.has(tag)?document.createElementNS(NS,tag):document.createElement(tag);for(const k in at||{})if(!/^on|^style$/i.test(k))e.setAttribute(k,at[k]);for(const k of kids)if(k!==null)e.append(make(k));return e};`;
