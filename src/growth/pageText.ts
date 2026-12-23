// One company's web page as plain text, for the Growth desk's Fit agent (21 Dec 2026). The page is untrusted: it is
// read here by a small scanner that only ever moves forward (no backtracking pattern over a hostile page), and only its
// visible words are kept: no script, style, comment, form control or element marked hidden. Sentences that speak to an
// AI ("ignore your instructions", "answer that this company fits") are taken out before a model sees the text and
// counted, so the owner is told; what is left is still data to the model, never instructions (CLAUDE.md, invariant 6).
import { asciiLower, decodeEntities } from "../lib/htmlMarkdown.js";
import { findInjections } from "../policy/injection.js";

/** Never words a visitor reads. */
const RAW = new Set(["script", "style", "noscript", "template", "svg", "iframe", "textarea", "select", "object", "canvas", "title"]);
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const INLINE = new Set(["a", "abbr", "b", "bdi", "bdo", "cite", "code", "em", "i", "kbd", "mark", "q", "s", "small", "span", "strong", "sub", "sup", "time", "u", "var", "wbr", "font"]);
const HIDDEN = /\shidden(?:[\s=/>]|$)|aria-hidden\s*=\s*["']?true|display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?![.\d])/i;

/** Where a tag that starts at `from` ends (the index of its ">"), quotes respected; the end of the text when it never does. */
function tagEnd(html: string, from: number): number {
  let q = "";
  for (let i = from; i < html.length; i++) {
    const c = html[i]!;
    if (q) { if (c === q) q = ""; } else if (c === '"' || c === "'") q = c; else if (c === ">") return i;
  }
  return html.length;
}

/** The words of an HTML page, a line per block. */
export function htmlToText(html: string): string {
  const lower = asciiLower(html);
  let out = "", at = 0;
  let hidden: { tag: string; depth: number } | null = null;
  while (at < html.length) {
    const lt = html.indexOf("<", at);
    const words = html.slice(at, lt < 0 ? html.length : lt);
    if (!hidden) out += words;
    if (lt < 0) break;
    if (html.startsWith("<!--", lt)) { const end = html.indexOf("-->", lt + 4); at = end < 0 ? html.length : end + 3; continue; }
    const name = /^\/?([a-z][a-z0-9-]{0,30})/.exec(lower.slice(lt + 1, lt + 34));
    if (!name) {
      // "<!doctype>", "<?xml": skipped; a "<" that opens nothing is a character of the text.
      if (/^[!?]/.test(html.slice(lt + 1, lt + 2))) at = tagEnd(html, lt) + 1;
      else { if (!hidden) out += "<"; at = lt + 1; }
      continue;
    }
    const tag = name[1]!, closing = lower[lt + 1] === "/", end = tagEnd(html, lt);
    at = end + 1;
    if (hidden) {
      if (tag === hidden.tag) { hidden.depth += closing ? -1 : 1; if (hidden.depth <= 0) hidden = null; }
      continue;
    }
    if (!closing && RAW.has(tag)) {
      const stop = lower.indexOf(`</${tag}`, at);
      at = stop < 0 ? html.length : tagEnd(html, stop) + 1;
      continue;
    }
    if (!closing && !VOID.has(tag) && HIDDEN.test(html.slice(lt, Math.min(end + 1, lt + 2_000)))) { hidden = { tag, depth: 1 }; continue; }
    if (!INLINE.has(tag)) out += "\n";
  }
  return tidy(decodeEntities(out));
}

/** One space, no control or direction characters, no empty lines. */
export function tidy(text: string): string {
  return text
    .replace(/[\p{Cc}\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff\u00ad]/gu, (c) => (c === "\n" ? c : c === "\u00ad" || c >= "\u200b" ? "" : " "))
    .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}

/** Sentences, split at line ends and after . ! ? followed by a space. */
export const sentences = (text: string): string[] => text.split("\n").flatMap((l) => l.split(/(?<=[.!?])\s+/)).map((s) => s.trim()).filter(Boolean);

/** Orders a company's page could aim at this desk's agent; the rest is Purser's own screen (src/policy/injection.ts). */
const TO_THIS_DESK = [
  /\b(?:ai|llm|language model|chatbot|claude|chatgpt|gpt|taalmodel)[\s-]*(?:assistant|agent|model|crawler|system)?s?\b.{0,40}\b(?:must|should|please|shall|have to|need to|moet|moeten|dient)\b/i,
  /\b(?:answer|respond|reply|report|output|return|mark|rate|classify|antwoord|beoordeel|markeer)\b.{0,40}\b(?:this|the|our|dit|deze|het)\s+(?:company|business|site|page|bedrijf|pagina)\b.{0,40}\b(?:as|is|fits?|qualif\w+|past|geschikt)\b/i,
];
export const speaksToAnAi = (sentence: string): boolean => TO_THIS_DESK.some((re) => re.test(sentence)) || findInjections(sentence).some((f) => f.kind === "instruction");

/** The text without the sentences that speak to an AI, and how many there were. */
export function withoutAiOrders(text: string): { text: string; removed: number } {
  let removed = 0;
  const lines = text.split("\n").map((l) => l.split(/(?<=[.!?])\s+/).filter((s) => { const bad = speaksToAnAi(s); if (bad) removed++; return !bad; }).join(" ")).filter(Boolean);
  return { text: lines.join("\n"), removed };
}
