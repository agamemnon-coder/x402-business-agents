// The repository's badges, drawn here and kept here (27 Dec 2026, the owner: "CI, tamper, Dafny and coverage do not load").
// GitHub shows an outside picture through its own proxy, and that evening the proxy got no answer from shields.io: 16 of
// the 18 badges of SECURITY.md were broken links. A badge that states a fact of the repository needs nobody's server, so
// each is an SVG in docs/assets/badges/, and a workflow's state is GitHub's own badge.
//
// The generators and the tests still say a badge the way shields.io's address does ("label-message-colour"): one plain
// notation, two functions. ownBadges writes a page with our files, shieldsForm reads it back; the file's name holds the
// words, so nothing else has to remember them. `npm run badges:own` draws what the pages ask for and takes out the rest.
import { posix } from "node:path";

export const BADGE_DIR = "docs/assets/badges";
const LOOK = "?style=flat-square&labelColor=0b1c2c", REPO = "agamemnon-coder/x402-business-agents";
/** Read outside GitHub too (npm, PyPI): there a relative picture has no folder to be relative to. */
const ABROAD = /^(?:sdk|packages|integrations)\//, RAW = `https://raw.githubusercontent.com/${REPO}/main/`;

export interface Badge { label: string; message: string; colour: string }

/** shields.io's path as words: "--" is a hyphen, "__" an underscore, "_" a space. Null when it is not label-message-colour. */
export function badgeOf(path: string): Badge | null {
  let p: string; try { p = decodeURIComponent(path); } catch { return null; }
  const parts = p.replace(/--/g, "\uE001").split("-").map((x) => x.replace(/__/g, "\uE002").replace(/_/g, " ").replaceAll("\uE002", "_").replaceAll("\uE001", "-"));
  return parts.length === 3 && parts[0] && parts[1] && /^[0-9a-f]{6}$/.test(parts[2]!) ? { label: parts[0], message: parts[1], colour: parts[2]! } : null;
}
const part = (s: string) => encodeURIComponent(s.replace(/-/g, "--").replace(/_/g, "__").replace(/ /g, "_")).replace(/[()!'*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
/** The same badge as shields.io's address. */
export const shieldsUrl = (b: Badge): string => `https://img.shields.io/badge/${part(b.label)}-${part(b.message)}-${b.colour}${LOOK}`;

/** The badge's file: its shields path with "%" as "~", so the name is safe on every system and says what the picture says. */
export const badgeFile = (b: Badge): string => `${part(b.label)}-${part(b.message)}-${b.colour}`.replace(/%/g, "~") + ".svg";
export const badgeOfFile = (name: string): Badge | null => (name.endsWith(".svg") ? badgeOf(name.slice(0, -4).replace(/~/g, "%")) : null);

/** Any static badge, whatever its label's ground was; brackets in the words are balanced, as Markdown needs them. */
const STATIC = /https:\/\/img\.shields\.io\/badge\/(?!dynamic\/)((?:\([^()\s"]*\)|[^()\s"?])+)(?:\?[^()\s"]*)?/g;
const WORKFLOW = /https:\/\/img\.shields\.io\/github\/actions\/workflow\/status\/agamemnon-coder\/x402-business-agents\/([\w.-]+\.yml|github-code-scanning\/codeql)(\?[^)\s"]*)?/g;
const OWN = /(?:https:\/\/raw\.githubusercontent\.com\/agamemnon-coder\/x402-business-agents\/main\/docs\/assets\/|(?:\.\.\/)*(?:docs\/)?assets\/|\.\.\/)badges\/([^)\s"/]+\.svg)/g;

/** A page as it stands in the repository: each static badge our own file, each workflow's badge GitHub's. Run twice, it changes nothing more. */
export function ownBadges(md: string, page: string): string {
  const to = ABROAD.test(page) ? `${RAW}${BADGE_DIR}` : posix.relative(posix.dirname(page), BADGE_DIR);
  return md
    .replace(STATIC, (url: string, path: string) => { const b = badgeOf(path); return b ? `${to}/${badgeFile(b)}` : url; })
    .replace(WORKFLOW, (_, w: string, q = "") => `https://github.com/${REPO}/actions/workflows/${w}/badge.svg${/[?&]branch=main\b/.test(q as string) ? "?branch=main" : ""}`);
}
/** The same page with its own badges as shields.io's addresses: what the generators write and the tests read. */
export const shieldsForm = (md: string): string => md.replace(OWN, (own: string, file: string) => { const b = badgeOfFile(file); return b ? shieldsUrl(b) : own; });
/** The files a page asks for. */
export const badgesAsked = (md: string): string[] => [...md.matchAll(OWN)].map((m) => m[1]!).filter((f) => badgeOfFile(f) !== null);

/** Verdana's widths at 11 px, roughly, as shields.io measures a badge: narrow, wide, capitals and figures, the rest. */
const width = (s: string): number => [...s].reduce((n, c) => n + (/[ilj|'.,:;!]/.test(c) ? 4 : /[ftr()[\]/ -]/.test(c) ? 5 : /[mwMW%@]/.test(c) ? 10.6 : /[A-Z0-9+&·×→≥≤]/.test(c) ? 7.5 : 6.7), 0);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** The badge: two flat fields, white words. Pure, so a page and its picture never drift. */
export function badgeSvg(b: Badge): string {
  const l = Math.round(width(b.label)) + 12, m = Math.round(width(b.message)) + 12, name = esc(`${b.label}: ${b.message}`);
  const words = (s: string, x: number, w: number) => `<text x="${x + w / 2}" y="14" textLength="${w - 12}" lengthAdjust="spacingAndGlyphs">${esc(s)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${l + m}" height="20" role="img" aria-label="${name}"><title>${name}</title><g shape-rendering="crispEdges"><path fill="#0b1c2c" d="M0 0h${l}v20H0z"/><path fill="#${b.colour}" d="M${l} 0h${m}v20H${l}z"/></g><g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">${words(b.label, 0, l)}${words(b.message, l, m)}</g></svg>\n`;
}
