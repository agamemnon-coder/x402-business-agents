// What a served page may not do (P11-007, X-PLAN-042), read from the bytes a browser gets: a CSP without Trusted Types,
// a policy list that lets any name through, an inline event handler, and a raw DOM sink in any script the page runs.
// The one sink Purser's pages use is innerHTML with an icon of the page's own fixed set, taken by name; the default
// policy (src/ui/trustedTypes.ts) holds that to an <svg> of shapes, so such a page must start with that policy.

/** The fixed icon sets a page may write by name: `s.innerHTML = IC[name]`. Anything else on the right side is a fault. */
const ICON_WRITE = /\.innerHTML\s*=\s*(?:IC|SI_MARK|D\.icons)\[\w+\](?:\s*\|\|\s*(?:''|""))?\s*(?=[;,}])/g;
const RAW: readonly [string, RegExp][] = [
  ["innerHTML", /\.innerHTML\b|\[\s*["'`]innerHTML/], ["outerHTML", /\.outerHTML\s*\+?=(?!=)/], ["insertAdjacentHTML", /insertAdjacentHTML/],
  ["document.write", /document\s*\.\s*write(?:ln)?\s*\(/], ["eval", /(?<![\w$.])eval\s*\(/], ["new Function", /(?<![\w$.])(?:new\s+)?Function\s*\(/],
  ["setAttribute on…", /setAttribute(?:NS)?\s*\(\s*(?:null\s*,\s*)?["'`]on/i], ["srcdoc", /srcdoc/i], ["setHTMLUnsafe", /setHTMLUnsafe|parseHTMLUnsafe/],
  ["createContextualFragment", /createContextualFragment/], ["DOMParser", /parseFromString/], ["a string to a timer", /set(?:Timeout|Interval)\s*\(\s*["'`]/],
];

export const directive = (csp: string, name: string): string | null => csp.split(";").map((d) => d.trim()).find((d) => d.split(/\s+/)[0]!.toLowerCase() === name)?.slice(name.length).trim() ?? null;

/** The raw sinks in one script, each by name; writing an icon of the fixed sets is left out. */
export function rawSinks(js: string): string[] {
  const rest = js.replace(ICON_WRITE, ".ICON");
  return RAW.filter(([, re]) => re.test(rest)).map(([name]) => name);
}
export const writesIcons = (js: string): boolean => new RegExp(ICON_WRITE.source).test(js);

/** A page's inline scripts (never a data block: JSON, JSON-LD) and the addresses of those it loads. */
export function scriptsOf(html: string): { inline: string[]; src: string[] } {
  const inline: string[] = [], src: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)) {
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(m[1]!)?.[1]?.toLowerCase() ?? "";
    if (type && type !== "module" && !/javascript/.test(type)) continue;
    const from = /\bsrc\s*=\s*["']?([^"'\s>]+)/i.exec(m[1]!)?.[1];
    if (from) src.push(from.replace(/&amp;/g, "&")); else inline.push(m[2]!);
  }
  return { inline, src };
}

/** What is wrong with one page: its policy, its markup, its own scripts. */
export function pageFaults(html: string, csp: string): string[] {
  const f: string[] = [];
  if (directive(csp, "require-trusted-types-for") !== "'script'") f.push(`no require-trusted-types-for 'script' in: ${csp}`);
  const names = directive(csp, "trusted-types");
  if (names === null || names === "" || /\*|'allow-duplicates'/.test(names)) f.push(`trusted-types names no list of its own: ${names}`);
  const { inline } = scriptsOf(html);
  for (const js of inline) for (const s of rawSinks(js)) f.push(`raw sink in an inline script: ${s}`);
  // The name "default" on a page that never makes that policy stays free: the first script to ask could make one that
  // passes everything. A page that loads its script from a file makes it there (its walk reads the file).
  const made = inline.some((js) => /trustedTypes\.createPolicy\('default'/.test(js));
  if (inline.some(writesIcons) && !(names === "default" && made)) f.push("writes icons without the default policy");
  else if (names === "default" && inline.length && !scriptsOf(html).src.length && !made) f.push("names the default policy and never makes it");
  const markup = html.replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, " ").replace(/<style\b[\s\S]*?<\/style\b[^>]*>/gi, " ");
  const handler = /<[a-z][^>]*\son[a-z]+\s*=/i.exec(markup)?.[0];
  if (handler) f.push(`an inline event handler: ${handler.slice(0, 120)}`);
  return f;
}
