// A page's whole module script, run as the browser runs it, over a document that has whatever element the script asks
// for: so a test draws a screen with the page's own functions, none of them copied or stubbed. A request gets what
// `answer` returns; without it the request stays open. (test/batch-card.test.ts, test/try-sign-unseen.test.ts, test/console-way-on.test.ts)
import { createContext, runInContext } from "node:vm";
import { FakeDocument, FakeElement, FakeText } from "./fakeDom.js";

/** An element or document whose querySelector makes what is not there, once. */
function giving<T extends FakeElement | FakeDocument>(at: T, make: (tag: string) => FakeElement, known: (q: string) => unknown = () => undefined): T {
  const made = new Map<string, unknown>(), none = () => undefined;
  const one = (q: string) => { if (!made.has(q)) made.set(q, known(q) ?? make("div")); return made.get(q); };
  if (!("firstChild" in at)) Object.defineProperty(at, "firstChild", { get: () => (at as FakeElement).childNodes?.[0] ?? null });
  if (!("lastChild" in at)) Object.defineProperty(at, "lastChild", { get: () => (at as FakeElement).childNodes?.at(-1) ?? null });
  return Object.assign(at, { querySelector: one, querySelectorAll: () => [], ...(at instanceof FakeDocument ? { getElementById: (id: string) => one(`#${id}`), visibilityState: "visible", title: "", addEventListener: none } : { style: { setProperty: none }, isConnected: true, before: none, cloneNode: () => make("svg"), replaceWith(this: FakeElement, n: FakeElement) { this.after(n); this.remove(); }, setCustomValidity: none, reportValidity: none, scrollIntoView: none, getBoundingClientRect: () => ({ top: 0 }) }) });
}

export interface PageAnswer { status: number; json: unknown; headers?: Record<string, string> }

export interface PageRun {
  origin: string;
  /** The page's config tag, when it reads one. */
  meta?: string;
  /** What sessionStorage and localStorage hold. */
  stored?: Record<string, string>;
  answer?: (method: string, path: string, body?: string, headers?: Record<string, string>) => PageAnswer | Promise<PageAnswer> | undefined;
  /** What setTimeout was given, for a test to run; without it nothing timed runs. */
  timers?: (() => unknown)[];
  /** How long each of those was to wait, in the same order. */
  delays?: number[];
  /** navigator.credentials: a test counts what asks for a passkey. */
  credentials?: object;
  /** navigator.userAgent: which phone or app the page is in. */
  userAgent?: string;
  /** The browser makes no passkeys: window.PublicKeyCredential is not there. */
  noPasskeys?: boolean;
  /** The page's clock, for a test that moves it; without it the real one. */
  clock?: DateConstructor;
  /** The address's fragment (#agents); as in a browser, it is gone once the page has replaced the address without it. */
  hash?: string;
  /** What the page listens to on its window, for a test to send (popstate). */
  listeners?: { type: string; fn: (e: object) => unknown }[];
}

/** What `expose` (an expression in the script's own scope) gives, once the script has run. */
export function runPage<F>(html: string, expose: string, o: PageRun): F {
  const doc = new FakeDocument(), none = () => 0;
  const make = (tag: string): FakeElement => giving(new FakeElement(tag, doc), make);
  const found = o.meta ? new RegExp(`<meta name="${o.meta}" content="([^"]*)">`).exec(html)![1]! : "";
  const content = found.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  giving(doc, make, (q) => (o.meta && q.includes(o.meta) ? { content } : undefined));
  Object.assign(doc, { createElement: make, createElementNS: (_ns: string, tag: string) => make(tag) });
  for (const e of [doc.documentElement, doc.body, doc.head]) giving(e, make);
  const store = { getItem: (k: string) => o.stored?.[k] ?? null, setItem: () => undefined, removeItem: () => undefined };
  const where = { pathname: "/", origin: o.origin, href: `${o.origin}/`, hash: o.hash ?? "", search: "" };
  const g: Record<string, unknown> = {
    document: doc, sessionStorage: store, localStorage: store, location: where, history: { state: null, replaceState: (_s: unknown, _t: string, url?: string) => { if (url) where.hash = /#.*$/.exec(url)?.[0] ?? ""; }, pushState: none },
    navigator: { language: "en", userAgent: o.userAgent ?? "", credentials: o.credentials ?? {} }, PublicKeyCredential: function PublicKeyCredential() { /* there */ }, Node: FakeElement, HTMLElement: FakeElement, Element: FakeElement, Text: FakeText,
    crypto: globalThis.crypto, performance, AbortController, TextEncoder, TextDecoder, URL, URLSearchParams, Blob, btoa, atob, console, scrollTo: none, scrollY: 0, innerHeight: 800,
    setTimeout: (f: () => unknown, ms = 0) => { o.timers?.push(Object.assign(() => f(), { ms, toString: () => String(f) })); o.delays?.push(ms); return 0; }, clearTimeout: none, setInterval: none, clearInterval: none, requestAnimationFrame: none, cancelAnimationFrame: none, addEventListener: (type: string, fn: (e: object) => unknown) => { o.listeners?.push({ type, fn }); }, removeEventListener: none, matchMedia: () => ({ matches: false, addEventListener: none }),
    FileReader: class { result = ""; onload = none; readAsDataURL(f: Blob) { void f.arrayBuffer().then((b) => { this.result = `data:;base64,${Buffer.from(b).toString("base64")}`; this.onload(); }); } },
    MutationObserver: class { observe = none; disconnect = none; }, IntersectionObserver: class { observe = none; disconnect = none; },
    fetch: (path: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => {
      const a = o.answer?.(init?.method ?? "GET", String(path).replace(/\?.*$/, ""), init?.body, init?.headers);
      return a ? Promise.resolve(a).then((r) => ({ ok: r.status < 400, status: r.status, headers: new Headers(r.headers), blob: () => Promise.resolve(new Blob([JSON.stringify(r.json)])), json: () => Promise.resolve(JSON.parse(JSON.stringify(r.json))), text: () => Promise.resolve(JSON.stringify(r.json)) })) : new Promise(() => undefined);
    },
  };
  if (o.clock) g.Date = o.clock;
  if (o.noPasskeys) delete g.PublicKeyCredential;
  g.window = g; g.self = g;
  const tag = '<script type="module" nonce="n">', from = html.lastIndexOf(tag) + tag.length;
  const page = createContext(g);
  // Strict, as a module is in the browser: a name that was never declared is an error here too.
  runInContext("\"use strict\";" + html.slice(from, html.indexOf("</script>", from)), page);
  return runInContext(expose, page) as F;
}
