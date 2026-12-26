// Trusted Types on the site and in Purser Cloud (X-PLAN-042). Every page that runs a script says, in its CSP,
// `require-trusted-types-for 'script'; trusted-types default`: the browser then refuses a plain string at every DOM sink
// (innerHTML, a script's URL, eval and its kin) unless the page's one policy, named default, lets it through. The policy:
//   - HTML: only one of Purser's own line icons (an <svg> of shape elements, no attribute that runs code or links);
//     anything else is refused, so text from a record, an invoice or a model can never become markup;
//   - script URLs: only the exact paths a page names (its service worker, its post-quantum worker);
//   - scripts (eval, new Function, a string to setTimeout): none.
// A browser without Trusted Types ignores the directive; the pages already build their DOM with textContent, and the
// icons come from the page's own fixed set.

/** The CSP directives every page with a script carries. */
export const TT_CSP = "require-trusted-types-for 'script'; trusted-types default";

/** The same for a page that writes to no such sink, or runs no script at all: no policy may be made there, none named. */
export const TT_NONE_CSP = "require-trusted-types-for 'script'; trusted-types 'none'";

/** A page's CSP with Trusted Types required: its own words when it says them already, else the ones that allow no policy. */
export const withTrustedTypes = (csp: string): string => (/(?:^|;)\s*require-trusted-types-for\s+'script'/i.test(csp) ? csp : `${csp.replace(/;\s*$/, "")}; ${TT_NONE_CSP}`);

/**
 * One of Purser's icons: an <svg> holding only shape elements, each attribute one of a fixed list of names, separated by
 * whitespace and quoted (security review, 11 Dec 2026: "<svg/onload=…>" used "/" as the separator and passed a test that
 * looked for a space before "on"). Linear: every attribute is a known name, =, and a quoted value with no quote in it.
 */
const ICON_ATTR = '\\s+(?:class|viewBox|width|height|fill|stroke|stroke-width|stroke-linecap|stroke-linejoin|aria-hidden|role|d|cx|cy|r|rx|ry|x|y|x1|y1|x2|y2|points|transform|opacity|xmlns|focusable)="[^"<>]*"';
export const ICON_HTML = new RegExp(`^(?:<svg(?:${ICON_ATTR})*\\s*>(?:<(?:path|circle|rect|line|polyline|polygon|ellipse|g)(?:${ICON_ATTR})*\\s*/?>|</g>)*</svg>)?$`);
/** What an icon may never carry, even inside an allowed attribute's value: a link, a script URL, a style. */
export const ICON_FORBIDDEN = /href|javascript:|data:|url\(|style\s*=/i;

/** Whether a string is HTML the policy lets through. */
export const isIconHtml = (s: string): boolean => ICON_HTML.test(s) && !ICON_FORBIDDEN.test(s);

/**
 * The policy, as the first statement of a page's script. `scriptUrls`: the exact paths the page may hand to a
 * service worker or a worker. Creating it twice (a second script on the page) is caught, never fatal.
 */
/** A value as a JavaScript literal safe inside an inline <script>: no "<", ">", "/" or line separator left raw. */
const jsLiteral = (v: unknown): string => JSON.stringify(v).replace(/[<>/\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

export function ttDefaultJs(scriptUrls: readonly string[] = []): string {
  for (const u of scriptUrls) if (!/^\/(?!\/)[\w./-]+$/.test(u)) throw new Error(`trustedTypes: ${u} is not a same-origin path`);
  return `try{if(window.trustedTypes&&trustedTypes.createPolicy&&!trustedTypes.defaultPolicy)trustedTypes.createPolicy('default',{createHTML:function(s){s=String(s);return ${ICON_HTML.toString()}.test(s)&&!${ICON_FORBIDDEN.toString()}.test(s)?s:null},createScript:function(){return null},createScriptURL:function(u){u=String(u);return ${jsLiteral(scriptUrls)}.indexOf(u)>=0?u:null}})}catch(e){}\n`;
}
