// Home's live demo script (src/redesign/homeDemo.ts DEMO_JS), run as it is served, in a page small enough to read: only
// the elements, the passkey and the network it uses. The engine is a table of answers a test can change per ask, "lost"
// among them (the request went out, no answer came back). For test/home-demo.test.ts; the real browser and the real
// engine: test/browser/support/homeDemo.ts.
import { runInNewContext } from "node:vm";
import { DEMO_JS, SIGNED } from "../../src/redesign/homeDemo.js";

class El {
  children: (El | string)[] = []; attrs: Record<string, string> = {}; dataset: Record<string, string> = {}; hidden = false; className = ""; href = ""; type = "";
  private on: Record<string, (() => unknown)[]> = {};
  classList = { toggle: () => undefined, add: () => undefined, remove: () => undefined, contains: () => false };
  get textContent(): string { return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
  set textContent(v: string) { this.children = [v]; }
  append(...k: (El | string)[]) { this.children.push(...k); }
  replaceChildren(...k: (El | string)[]) { this.children = k; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  addEventListener(k: string, f: () => unknown) { (this.on[k] ??= []).push(f); }
  querySelector(): El { return new El(); }
  click() { for (const f of this.on.click ?? []) f(); }
  scrollIntoView() { /* nothing to scroll */ }
}

export type Answer = "lost" | { status: number; json: unknown };
export interface Ask { method: string; path: string; body: Record<string, unknown> | undefined }
export const SHA = "a".repeat(64), OTHER_SHA = "b".repeat(64);
const AMOUNT = (SIGNED.cents / 100).toFixed(2);
export const PAID = (over: Record<string, unknown> = {}): Answer => ({ status: 200, json: { outcome: "paid", transfers_before: 0, transfers_after: 1, settled: {}, ...over } });
export interface Told { state: string; sha: string; asked?: string; signatures: string }
/** The drawing's place on the page (src/ui/plate.ts): what the page tells it, and the drawing's own word that its moment has come. */
export interface DrawingPlace { now: Told | null; told: ((n: Told) => void) | null; due: boolean; word: (() => void) | null }
export const REFUSED: Answer = { status: 200, json: { outcome: "refused", transfers_before: 1, transfers_after: 1, sent_sha256: OTHER_SHA, settled: null } };
export const TERMS = (approved: boolean): Answer => ({ status: 200, json: { approved, status: approved ? "APPROVED" : "PENDING", terms: { amount: AMOUNT, currency: "EUR", iban_last4: "3000", reference: SIGNED.no } } });

const buf = (s: string) => new TextEncoder().encode(s).buffer;
const credential = (response: Record<string, unknown>) => ({ id: "Y3JlZA", rawId: buf("cred"), type: "public-key", authenticatorAttachment: "platform", getClientExtensionResults: () => ({}), response });

/** A page with the demo on it. `on` answers an ask, or undefined for the engine's ordinary answer. drawing: a live drawing
 *  stands there; what it is told, with the number of asks before it, is in `drawn`, and the words wait for `drawing.moment()`. */
export function homeDemoPage(on: (ask: Ask, nth: number) => Answer | undefined, o: { drawing?: boolean } = {}, ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)") {
  const ids = Object.fromEntries(["d-am", "d-say", "d-go", "d-sides", "d-note", "d-seal", "d-try"].map((i) => [i, new El()])) as Record<string, El>;
  const device = { cancel: false, broken: false }; // the next signing window is closed without a signature, or its answer can't be read
  const root = new El(), asks: Ask[] = [], told: unknown[] = [], store = new Map<string, string>();
  root.querySelector = ((s: string) => ids[s.slice(1)] ?? new El()) as unknown as () => El;
  const usual = (a: Ask): Answer => {
    const p = a.path;
    if (p === "/v1/try/start") return { status: 201, json: { tenant: "t_try_1", session: "s", visitor_token: "v" } };
    if (p === "/v1/engine/samples/clean") return { status: 200, json: { invoice: { id: "AP-1" } } };
    if (p === "/v1/engine/invoices/AP-1/pay") return { status: 200, json: { proposal: { id: "P-1", challenge: "Y2hhbGxlbmdl", terms_sha256: SHA } } };
    if (p.endsWith("/terms")) return TERMS(false);
    if (p === "/v1/engine") return { status: 200, json: { passkey: null } };
    if (p === "/v1/engine/passkey/start") return { status: 200, json: { rp: { id: "localhost", name: "Purser" }, user: { id: "u", name: "n", displayName: "n" }, challenge: "Y2hhbGxlbmdl", code: "c", exclude: [] } };
    if (p === "/v1/engine/passkey/finish") return { status: 200, json: { credential_id: "Y3JlZA" } };
    if (p === "/v1/engine/passkey/pq/wraps") return { status: 200, json: { company_id: "c", legs: [] } };
    if (p.endsWith("/approve")) return { status: 200, json: { status: "approved", held: true, settled: null } };
    if (p.endsWith("/pay")) return (a.body?.terms as { amount: string }).amount === AMOUNT ? PAID() : REFUSED;
    return { status: 404, json: { error: "no such route" } };
  };
  const drawn: (Told & { after: string[] })[] = [], late: ([() => void, number] | null)[] = [];
  const window: Record<string, unknown> = {
    fetch: async (path: string, o: { method: string; body?: string }) => {
      const ask: Ask = { method: o.method, path, body: o.body === undefined ? undefined : JSON.parse(o.body) as Record<string, unknown> };
      asks.push(ask);
      const a = on(ask, asks.filter((x) => x.path === path && x.method === ask.method).length) ?? usual(ask);
      if (a === "lost") throw new TypeError("Failed to fetch");
      return { status: a.status, ok: a.status < 300, json: async () => { if (a.json === undefined) throw new SyntaxError("cut short"); return a.json; } };
    },
    document: { getElementById: (i: string) => (i === "demo" ? root : ids[i] ?? null), createElement: () => new El() },
    navigator: { userAgent: ua, maxTouchPoints: 0, credentials: {
      create: async () => credential({ clientDataJSON: buf("{}"), attestationObject: buf("a"), getTransports: () => ["internal"], getPublicKeyAlgorithm: () => -7 }),
      get: async () => { if (device.cancel) { device.cancel = false; throw Object.assign(new Error("closed"), { name: "NotAllowedError" }); } const bad = device.broken; device.broken = false; return credential(bad ? null as never : { clientDataJSON: buf("{}"), authenticatorData: buf("d"), signature: buf("s"), userHandle: null }); },
    } },
    PublicKeyCredential: class {},
    location: { hash: "", search: "", pathname: "/home", hostname: "localhost", origin: "http://localhost" }, history: { replaceState: () => undefined }, innerWidth: 390,
    sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
    dispatchEvent: (e: { detail: unknown }) => told.push(e.detail), CustomEvent: class { detail: unknown; constructor(_: string, o: { detail: unknown }) { this.detail = o.detail; } },
    // A pause between two asks passes at once; the passkey's own two minutes never do.
    // So does the longest the words wait for a drawing, unless one is there (then a test says when: moment, or late).
    setTimeout: (f: () => void, ms: number) => { if (o.drawing && ms >= 3_000 && ms < 30_000) { late.push([f, ms]); return -late.length; } return ms < 30_000 ? setTimeout(f, 0) : 0; }, clearTimeout: (t: number) => { if (t < 0) late[-t - 1] = null; else clearTimeout(t); },
    AbortController, AbortSignal, TextEncoder, URL, Blob, btoa, atob, crypto, console,
  };
  window.window = window;
  runInNewContext(DEMO_JS, window);
  const place = (root as unknown as { seal: DrawingPlace }).seal;
  // As src/ui/plate.ts: "signing" and "refused" have a moment to come; "signed" while it is signing changes nothing.
  if (o.drawing) place.told = (n) => { const was = drawn.at(-1)?.state; drawn.push({ ...n, after: asks.map((a) => a.path) }); if (n.state !== "signed" || was !== "signing") place.due = !(n.state === "signing" || n.state === "refused"); };
  const text = (e: El) => e.textContent.replace(/\s+/g, " ").trim();
  const state = () => root.dataset.state ?? "";
  const page = {
    asks, told, state, device, drawn, place, amount: () => text(ids["d-am"]!), tryIt: () => !ids["d-try"]!.hidden,
    /** The drawing's own word; and the longest the page waits for it. */
    moment: () => { place.due = true; place.word?.(); }, late: () => { const l = late.filter((x): x is [() => void, number] => !!x); late.length = 0; for (const [f] of l) f(); return l.map(([, ms]) => ms); }, seal: () => ids["d-seal"]!.attrs["aria-label"] ?? "", button: () => text(ids["d-go"]!), say: () => text(ids["d-say"]!), note: () => ids["d-note"]!.children.map((c) => (typeof c === "string" ? c : text(c))).join(" "),
    shown: () => `${page.say()} ${page.note()}`,
    asked: (end: string) => asks.filter((a) => a.path.endsWith(end) && a.method === "POST"),
    /** Press the button and wait until the page rests: a state with a button that does something. */
    press: async () => {
      ids["d-go"]!.click();
      for (let i = 0; i < 400; i++) { await new Promise((r) => setTimeout(r, 1)); if (ids["d-go"]!.attrs["aria-disabled"] === "false" && state() !== "prompt") return; }
      throw new Error(`the page did not come to rest: ${state()}`);
    },
    /** From the first press to the signature, sent. */
    sign: async () => { await page.press(); if (state() === "make") await page.press(); if (state() !== "sign") throw new Error(`not ready to sign: ${state()} (${page.shown()})`); await page.press(); },
  };
  return page;
}
