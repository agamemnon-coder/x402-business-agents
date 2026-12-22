// The console's quiet look for an invoice that came in by e-mail (cloud/src/console.ts mailWatch), run in node with its
// clock and its requests in hand. The page assumes an engine while a view opens; the look may not: a guest of the demo
// company has none, and a request of the page's own that fails (404) lands in the visitor's browser console (22 Dec 2026).
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";

const page = consolePage("n", { origin: "https://app.example", rpId: "app.example", mailDomain: "", engine: true });
const src = page.slice(page.indexOf("const ENG={token:null"), page.indexOf("function mailPop(e)"));

type Session = { token: string; slug: string; guest?: boolean } | null;
function watch(answers: Record<string, unknown> = {}) {
  const asked: string[] = [], popped: string[] = [], timers: (() => Promise<void>)[] = [];
  const ctx = {
    location: { hash: "#/home" },
    CFG: { engine: true }, S: null as Session, ENG_ON: false, Expired: class extends Error {},
    document: { visibilityState: "visible", body: { classList: { contains: () => false } } },
    $: () => ({}), t: (k: string) => k, companyBlock: () => {}, mailPop: (e: { subject: string }) => { popped.push(e.subject); },
    setTimeout: (f: () => Promise<void>) => { timers.push(f); return timers.length; },
    api: async (path: string) => {
      asked.push(path);
      if (path in answers) return answers[path];
      throw new Error("404 no such route");
    },
  };
  runInNewContext(`${src};globalThis.engineChip=engineChip;globalThis.now=(s)=>{S=s}`, ctx);
  const c = ctx as typeof ctx & { engineChip(on: boolean): void; now(s: Session): void };
  return { asked, popped, go: (hash: string) => { c.location.hash = hash; }, open: () => c.engineChip(true), session: (s: Session) => c.now(s), tick: () => timers.at(-1)!() };
}
const mail = (seq: number, subject: string) => ({ seq, event: "ap.received", subject, fields: { source: "email" } });

describe("the console's look for an invoice that came in by e-mail", () => {
  it("asks nothing for a guest whose view is still opening, nor before anyone is signed in", async () => {
    const w = watch();
    w.open();
    await w.tick();
    w.session({ token: "g", slug: "demo", guest: true });
    await w.tick();
    expect(w.asked).toEqual([]);
  });

  it("asks a company's engine for its events only once that engine answered", async () => {
    const off = watch();
    off.open();
    off.session({ token: "a", slug: "acme" });
    await off.tick();
    expect(off.asked).toEqual(["/v1/engine"]);

    const on = watch({ "/v1/engine": { ok: true }, "/v1/engine/events?after=0&limit=200": { items: [mail(3, "AP-0001")], next: 3 }, "/v1/engine/events?after=3&limit=200": { items: [mail(4, "AP-0002")], next: 4 } });
    on.open();
    on.session({ token: "a", slug: "acme" });
    await on.tick();
    expect(on.popped, "the first look only notes where the events stand").toEqual([]);
    await on.tick();
    expect(on.popped).toEqual(["AP-0002"]);
  });

  it("opens no card for a practice invoice, and none over a payment someone reads or signs: it waits for the next page", async () => {
    const practice = { ...mail(4, "AP-0002"), fields: { source: "email", practice: true } };
    const w = watch({ "/v1/engine": { ok: true }, "/v1/engine/events?after=0&limit=200": { items: [mail(3, "AP-0001")], next: 3 }, "/v1/engine/events?after=3&limit=200": { items: [practice, mail(5, "AP-0003")], next: 5 }, "/v1/engine/events?after=5&limit=200": { items: [], next: 5 } });
    w.open();
    w.session({ token: "a", slug: "acme" });
    await w.tick();
    w.go("#/invoices/AP-0001");
    await w.tick();
    expect(w.popped).toEqual([]);
    w.go("#/home");
    await w.tick();
    expect(w.popped).toEqual(["AP-0003"]);
    await w.tick();
    expect(w.popped, "once").toEqual(["AP-0003"]);
  });

  it("starts again for another company, and goes on where it was when the same one's session is renewed", async () => {
    const w = watch({ "/v1/engine": { ok: true }, "/v1/engine/events?after=0&limit=200": { items: [mail(3, "AP-0001")], next: 3 }, "/v1/engine/events?after=3&limit=200": { items: [mail(4, "AP-0002")], next: 4 } });
    w.open();
    w.session({ token: "a", slug: "acme" });
    await w.tick();
    w.session({ token: "a2", slug: "acme" });
    await w.tick();
    expect(w.popped).toEqual(["AP-0002"]);
    w.session({ token: "b", slug: "bravo" });
    await w.tick();
    expect(w.asked.filter((x) => x.includes("events"))).toEqual(["/v1/engine/events?after=0&limit=200", "/v1/engine/events?after=3&limit=200", "/v1/engine/events?after=0&limit=200"]);
    expect(w.popped).toEqual(["AP-0002"]);
  });
});
