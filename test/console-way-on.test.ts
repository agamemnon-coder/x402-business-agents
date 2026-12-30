// Purser Cloud's console never leaves a person without a way on, or with another page than the one they opened
// (22 Dec 2026, the last reading). Each case runs the page's own script (./support/pageScript.ts).
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { SIGNIN_WORDS } from "../cloud/src/consoleSignIn.js";
import { MESSAGES } from "../src/ui/i18n.js";
import type { FakeElement } from "./support/fakeDom.js";
import { runPage, type PageAnswer, type PageRun } from "./support/pageScript.js";
import { inScript } from "./support/inScript.js";

const ORIGIN = "https://app.example", RPID = "app.example";
const settle = async () => { for (let n = 0; n < 40; n++) await new Promise((r) => setTimeout(r, 0)); };
const textOf = (n: FakeElement): string => n.textContent;
const all = (n: FakeElement, tag: string) => n.descendants().filter((e) => e.tagName === tag);
const M = MESSAGES as Record<"en" | "nl", Record<string, string>>;
const ok = (json: unknown): PageAnswer => ({ status: 200, json }), no = (status: number, error: string): PageAnswer => ({ status, json: { error } });
/** The console with this expression from its script's own scope. */
const open = <F>(expose: string, o: Partial<PageRun> & { lang?: "en" | "nl"; session?: boolean } = {}): F => runPage<F>(consolePage("n", { origin: ORIGIN, rpId: RPID, mailDomain: "", engine: true, trial: false, idps: [], guest: false, tells: { email: false, push: false } }), expose, {
  origin: ORIGIN, meta: "purser-cloud", ...o,
  stored: { "purser.cloud.language": o.lang ?? "en", ...(o.session ? { "purser.cloud.session": JSON.stringify({ token: "test", exp: Date.now() + 3_600_000, slug: "acme" }) } : {}) },
});
const press = async (b: FakeElement) => { await (b.onclick as () => unknown)(); await settle(); };
const button = (root: FakeElement, words: string) => all(root, "button").find((b) => textOf(b) === words);

/** The first owner types the key, as the invite link fills it in, and goes on. */
const typeKey = async (view: FakeElement, lang: "en" | "nl") => {
  for (const [id, v] of [["start-key", "pck_aaaaaaaaaaaa"]]) view.descendants().find((e) => e.id === id)!.value = v!;
  await press(button(view, M[lang]["cs.continue"]!)!);
};

/** A device whose first two prompts (make the passkey, prove it) work; from the third on, `third` answers. */
function device(third: () => Promise<unknown>) {
  const bytes = new Uint8Array(8).buffer, spki = new Uint8Array(91); spki[26] = 4;
  const signed = { rawId: bytes, response: { clientDataJSON: bytes, authenticatorData: bytes, signature: bytes } }, seen: string[] = [];
  return {
    seen, signed,
    credentials: { create: () => { seen.push("make"); return Promise.resolve({ rawId: bytes, response: { getPublicKey: () => spki.buffer } }); }, get: () => { seen.push("sign"); return seen.filter((x) => x === "sign").length === 1 ? Promise.resolve(signed) : third(); } },
  };
}
const cancelled = () => Promise.reject(Object.assign(new Error("no"), { name: "NotAllowedError" }));

describe.each(["en", "nl"] as const)("a cancelled third prompt after the passkey was saved (%s)", (lang) => {
  it("the first owner: says it is saved, and the button only logs in, never makes another", async () => {
    let answer: () => Promise<unknown> = cancelled;
    const d = device(() => answer()), posts: string[] = [];
    let used = false;
    const p = open<{ view: FakeElement; start(): void }>("({view:view(),start:()=>startView(new URLSearchParams())})", { lang, credentials: d.credentials, answer: (m, path) => {
      if (m === "POST") posts.push(path);
      if (path === "/v1/me") return used ? no(401, "this API key was revoked") : ok({ tenant: { slug: "acme", name: "Acme" }, user: { id: "u1", display_name: "Owner" }, owner_has_passkey: false, scopes: [] });
      if (path === "/v1/company") return used ? no(401, "this API key was revoked") : ok({});
      if (path.endsWith("/enrolment")) return used ? no(401, "this API key was revoked") : ok({ enrolment_id: "e1", token: "AAAA" });
      if (path === "/v1/auth/enrol") { used = true; return ok({}); }
      if (path === "/v1/auth/challenge") return ok({ challenge: "AAAA", challenge_id: "c1" });
      if (path === "/v1/auth/login") return ok({ session: "s", expires_in: 900, tenant: "acme" });
      return no(404, "none");
    } });
    p.start();
    await typeKey(p.view, lang);
    await press(button(p.view, M[lang]["cs.make_passkey"]!)!);
    expect(d.seen).toEqual(["make", "sign", "sign"]);
    expect(textOf(p.view)).toContain(M[lang]["cs.saved_log_in"]);
    expect(textOf(p.view)).not.toContain(M[lang]["cs.passkey_not_saved"]);
    expect(textOf(p.view)).not.toContain(M[lang]["cs.passkey_use_phone"]);
    posts.length = 0;
    await press(button(p.view, M[lang]["cs.log_in"]!)!);
    expect(textOf(p.view), "cancelled again: still the way in").toContain(M[lang]["cs.saved_log_in"]);
    answer = () => Promise.resolve(d.signed);
    await press(button(p.view, M[lang]["cs.log_in"]!)!);
    expect(posts).toEqual(["/v1/auth/challenge", "/v1/auth/challenge", "/v1/auth/login"]);
    expect(d.seen.filter((x) => x === "make")).toHaveLength(1);
  });

  it("an invited person: the same, and no second passkey on the device", async () => {
    let answer: () => Promise<unknown> = cancelled;
    const d = device(() => answer()), posts: string[] = [];
    const p = open<{ view: FakeElement; start(): void; note(): unknown }>("({view:view(),start:()=>enrolView(new URLSearchParams('e=e1&k=AAAA')),note:()=>idNote})", { lang, credentials: d.credentials, answer: (m, path) => {
      if (m === "POST") posts.push(path);
      if (path === "/v1/auth/invite") return ok({ tenant: "acme", company: "Acme", person: "Sam" });
      if (path === "/v1/auth/enrol") return ok({ accounts_unlinked: ["google"] });
      if (path === "/v1/auth/challenge") return ok({ challenge: "AAAA", challenge_id: "c1" });
      if (path === "/v1/auth/login") return ok({ session: "s", expires_in: 900, tenant: "acme" });
      return no(404, "none");
    } });
    p.start();
    await settle();
    await press(p.view.descendants().find((e) => e.id === "make-passkey")!);
    expect(textOf(p.view)).toContain(M[lang]["cs.saved_log_in"]);
    expect(textOf(p.view)).not.toContain(M[lang]["cs.passkey_not_saved"]);
    posts.length = 0;
    answer = () => Promise.resolve(d.signed);
    await press(button(p.view, M[lang]["cs.log_in"]!)!);
    expect(posts).toEqual(["/v1/auth/challenge", "/v1/auth/login"]);
    expect(d.seen.filter((x) => x === "make")).toHaveLength(1);
    expect(JSON.stringify(p.note()), "the accounts unlinked are still told").toContain("Google");
  });

  it("the start page has a way to log in, before and after a key that was used", async () => {
    const p = open<{ view: FakeElement; start(): void }>("({view:view(),start:()=>startView(new URLSearchParams())})", { lang, answer: () => no(401, "this API key was revoked") });
    p.start();
    const login = () => all(p.view, "a").filter((a) => a.href === "#/sign-in").map(textOf);
    expect(login()).toEqual([M[lang]["cs.log_in"]]);
    await typeKey(p.view, lang);
    expect(textOf(p.view)).toContain(M[lang]["cs.starter_bad"]);
    expect(M[lang]["cs.starter_bad"]).toMatch(lang === "en" ? /Already set up\? Log in with Face ID\./ : /Al ingesteld\? Log in met Face ID\./);
    expect(login()).toEqual([M[lang]["cs.log_in"]]);
  });
});

const KEY = "pck_aaaaaaaaaaaaaaaa", LINK = `c=acme&k=${KEY}&l=`;
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const APPS = {
  "LinkedIn on an iPhone": `${IPHONE} Mobile/15E148 [LinkedInApp]/9.30`, "a mail app on an iPhone": `${IPHONE} Mobile/15E148`,
  "Instagram on Android": "Mozilla/5.0 (Linux; Android 14; SM-A145F Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36 Instagram 350.0",
};
const BROWSERS = { Safari: `${IPHONE} Version/18.5 Mobile/15E148 Safari/604.1`, "Chrome on an iPhone": `${IPHONE} CriOS/140.0 Mobile/15E148 Safari/604.1`, "Chrome on Android": "Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36" };

describe.each(["en", "nl"] as const)("the link of an invite (%s)", (lang) => {
  /** The start page as the link opens it; what the server says of its key; what was asked. */
  const opened = (says: PageAnswer, o: Partial<PageRun> = {}) => {
    const asked: string[] = [], bodies: string[] = [];
    const p = open<{ view: FakeElement; start(): void; at(): string[] }>(`({view:view(),at:()=>[location.hash,siKeep],start:()=>startView(new URLSearchParams(${inScript(LINK + lang)}))})`, { lang, ...o, answer: (m, path, body) => {
      asked.push(`${m} ${path}`); if (body) bodies.push(body);
      return path === "/v1/me" ? says : path === "/v1/auth/challenge" ? ok({ challenge: "AAAA", challenge_id: "c1" }) : no(404, "none");
    } });
    p.start();
    return { ...p, asked, bodies, has: (id: string) => p.view.descendants().some((e) => e.id === id) };
  };
  const fine = ok({ tenant: { slug: "acme", name: "Acme" }, user: { id: "u1", display_name: "Owner" }, sandbox: { on: true }, owner_has_passkey: false, scopes: [] });

  it("opened again the next day, after Face ID was made: it says so at once, with one button that logs in to that company", async () => {
    const p = opened(no(401, "this API key was revoked"), { credentials: { get: cancelled } }); await settle();
    expect(textOf(p.view)).toContain(lang === "en" ? "It was already used, or a newer one was sent. Log in with Face ID" : "Hij is al gebruikt, of er is een nieuwere gestuurd. Log in met Face ID");
    for (const id of ["start-key", "terms-ok", "start-go"]) expect(p.has(id), id).toBe(false);
    const b = p.view.descendants().find((e) => e.id === "start-login")!; expect(textOf(b)).toBe(lang === "en" ? "Log in with Face ID" : "Inloggen met Face ID");
    await press(b); expect(p.asked).toEqual(["GET /v1/me", "POST /v1/auth/challenge"]); expect(p.bodies).toEqual([JSON.stringify({ tenant: "acme" })]);
    expect(textOf(p.view), "cancelled: said, and the button is still there").toContain(M[lang]["cs.passkey_cancelled"]); expect(p.has("start-login")).toBe(true);
    // Not told to open the link they just opened. A reload shows the log-in page; the language button opens this link again.
    expect(textOf(p.view)).not.toContain(SIGNIN_WORDS[lang].pk_first); expect(p.at()).toEqual(["#/sign-in", `#/start?c=acme&k=${KEY}`]);
  });

  it("an address that lost part of its key: the field stays, also after a typing mistake", async () => {
    const p = open<{ view: FakeElement; start(): void }>("({view:view(),start:()=>startView(new URLSearchParams('c=acme&k=pck_x'))})", { lang, answer: () => no(401, "unknown API key") });
    p.start(); await settle();
    for (const typed of ["pkc_aaaaaaaaaaaa", "pck_aaaaaaaaaaaa"]) { p.view.descendants().find((e) => e.id === "start-key")!.value = typed; await press(button(p.view, M[lang]["cs.continue"]!)!); expect(textOf(p.view)).toContain(M[lang]["cs.starter_bad"]); expect(p.view.descendants().some((e) => e.id === "start-key")).toBe(true); }
  });

  it("too old, or not one of ours: a new link is what helps, and no button promises more", async () => {
    for (const why of ["this API key has expired", "unknown API key"]) { const p = opened(no(401, why)); await settle(); expect(textOf(p.view)).toContain(lang === "en" ? "This link does not work any more." : "Deze link werkt niet meer."); expect(p.has("start-login")).toBe(false); expect(all(p.view, "a").some((a) => a.href === "#/sign-in")).toBe(true); }
  });

  it("the first time: the welcome, and opening it changes nothing; an answer that does not come is no reason to say it was used", async () => {
    for (const says of [fine, no(503, "later")]) { const p = opened(says); await settle(); expect(p.has("terms-ok")).toBe(true); expect(p.asked).toEqual(["GET /v1/me"]); expect(p.has("other-browser")).toBe(false); expect(textOf(p.view), "no code of the company").not.toContain("acme"); }
  });

  it.each(Object.entries(APPS))("inside %s: where to open it, with the whole link on the button", async (_n, userAgent) => {
    const p = opened(fine, { userAgent }); await settle();
    const at = p.view.descendants().find((e) => e.id === "other-browser")!; expect(textOf(at)).toContain(lang === "en" ? "Open this link in Safari or Chrome." : "Open deze link in Safari of Chrome.");
    // This small document has no clipboard, as some of these apps have none: then the link stands there, chosen, to copy by hand.
    await press(all(at, "button")[0]!); expect(all(at, "input")[0]!.value).toBe(`${ORIGIN}/#/start?${LINK}${lang}`); expect(p.has("terms-ok"), "one can go on here too").toBe(true);
  });
  it.each(Object.entries(BROWSERS))("nothing of that in %s, unless it makes no passkeys", async (_n, userAgent) => {
    const p = opened(fine, { userAgent }); await settle(); expect(p.has("other-browser")).toBe(false);
    const q = opened(fine, { userAgent, noPasskeys: true }); await settle(); expect(q.has("other-browser")).toBe(true);
  });
  it("a device that is not Apple's is asked for what it has", async () => {
    const p = opened(no(401, "this API key was revoked"), { userAgent: BROWSERS["Chrome on Android"] }); await settle();
    expect(textOf(p.view)).toContain(lang === "en" ? "Log in with fingerprint or PIN" : "Inloggen met vingerafdruk of pincode"); expect(textOf(p.view)).not.toMatch(/Face ID/);
  });
});

const ME = { kind: "session", role: "owner", scopes: ["read", "admin"], approves: null, tenant: { slug: "acme", name: "Acme", language: "en" }, user: { id: "u1", display_name: "Owner", language: null } };
const invoice = (id: string) => ({ id, vendor: `Supplier ${id}`, invoice_no: `NO-${id}`, status: "needs_review", currency: "EUR", total: "10.00", total_cents: 1000, findings: [], received_at: "2026-12-01T10:00:00Z", due_date: "2026-12-30" });

describe("a slow page is never drawn over the page opened after it", () => {
  /** The console, its answers to `slow` paths held until released. */
  const late = (slow: (path: string) => boolean) => {
    const held: { path: string; go(a?: PageAnswer): void }[] = [], timers: (() => unknown)[] = [];
    const normal = (path: string): PageAnswer => path === "/v1/me" ? ok(ME) : path === "/v1/engine" ? no(404, "none") : /^\/v1\/invoices\/[^/]+$/.test(path) ? ok(invoice(path.split("/")[3]!)) : path === "/v1/suppliers/import" ? ok({ added: 1, unchanged: 0, listed: 1 })
      : path === "/v1/suppliers/summary" ? ok({ items: [], total: 0 }) : path === "/v1/books/bookings" ? ok({ bookings: {} }) : ok({ items: [], next_cursor: null });
    const p = open<{ view: FakeElement; to(h: string): void; title(): string; csv(): FakeElement }>("({view:view(),to:(h)=>{location.hash=h;route()},title:()=>document.title,csv:()=>{const n=vxCsv('l','go','/v1/suppliers/import',()=>'done',suppliersView);n.descendants().find((e)=>e.type==='file').files=[{size:1,text:()=>Promise.resolve('a')}];return n}})", {
      session: true, timers, answer: (_m, path) => slow(path) ? new Promise<PageAnswer>((r) => held.push({ path, go: (a) => r(a ?? normal(path)) })) : normal(path),
    });
    return { ...p, held, timers };
  };

  it("the first of two invoices answering last: the second stays, its title too", async () => {
    const p = late((x) => x === "/v1/invoices/AP-1");
    p.to("#/invoices/AP-1"); await settle();
    p.to("#/invoices/AP-2"); await settle();
    expect(textOf(p.view)).toContain("Supplier AP-2");
    p.held[0]!.go(); await settle();
    expect(textOf(p.view)).toContain("Supplier AP-2");
    expect(textOf(p.view)).not.toContain("Supplier AP-1");
    expect(p.title()).toContain("AP-2");
  });

  it("the first failing last: no error over the second", async () => {
    const p = late((x) => x === "/v1/invoices/AP-1");
    p.to("#/invoices/AP-1"); await settle();
    p.to("#/invoices/AP-2"); await settle();
    p.held[0]!.go(no(500, "it broke")); await settle();
    expect(textOf(p.view)).toContain("Supplier AP-2");
    expect(textOf(p.view)).not.toContain("it broke");
  });

  it.each([["#/invoices", "/v1/books/bookings"], ["#/suppliers", "/v1/suppliers/summary"], ["#/settings", "/v1/sessions"]])("%s read slowly, then an invoice: the invoice stays", async (hash, path) => {
    const p = late((x) => x === path);
    p.to(hash); await settle();
    expect(p.held.length, "the page waits for this read").toBeGreaterThan(0);
    p.to("#/invoices/AP-2"); await settle();
    expect(textOf(p.view)).toContain("Supplier AP-2");
    for (const h of p.held) h.go();
    await settle();
    expect(textOf(p.view)).toContain("Supplier AP-2");
  });

  it("a supplier list imported, then another page within the second: Suppliers is not drawn over it", async () => {
    const p = late(() => false);
    p.to("#/suppliers"); await settle();
    const before = p.timers.length;
    await press(all(p.csv(), "button")[0]!);
    const redraw = p.timers.slice(before);
    p.to("#/invoices/AP-2"); await settle();
    for (const f of redraw) f();
    await settle();
    expect(textOf(p.view)).toContain("Supplier AP-2");
  });

  it("with no other page opened, the page is drawn as before", async () => {
    const p = late((x) => x === "/v1/suppliers/summary");
    p.to("#/suppliers"); await settle();
    p.held[0]!.go(); await settle();
    expect(textOf(p.view)).toContain("Suppliers");
  });
});

describe("the AP clerk's upload", () => {
  const clerk = { ...ME, role: "clerk", scopes: ["read", "ap"] };
  const page = (me: object, sync: PageAnswer | null) => {
    const posts: string[] = [];
    const p = open<{ view: FakeElement; draw(): void }>("({view:view(),draw:()=>{location.hash='#/invoices';route()}})", { session: true, answer: (m, path) => {
      if (m === "POST") posts.push(path);
      if (path === "/v1/me") return ok(me);
      if (path === "/v1/engine") return ok({ passkey: null });
      if (path === "/v1/books/bookings") return ok({ bookings: {} });
      if (path === "/v1/engine/airwallex") return ok({ airwallex: { on: false } });
      if (path === "/v1/engine/documents") return ok({ kind: "ap_invoice", invoice: { id: "AP-7" } });
      if (path === "/v1/engine/sync") return sync ?? no(403, "this needs the admin scope");
      return ok({ items: [], next: 0, next_cursor: null });
    } });
    const file = () => p.view.descendants().find((e) => e.id === "eng-file");
    const drop = async (n: number) => { const f = file()!; f.files = Array.from({ length: n }, (_, i) => new File(["%PDF-1.4"], `a${i}.pdf`, { type: "application/pdf" })); (f.onchange as () => void)(); await settle(); };
    return { ...p, posts, file, drop };
  };

  it("the clerk sees the upload, the lede and the empty list that fit it, and no Pay selected or test bank", async () => {
    const p = page(clerk, null);
    p.draw(); await settle();
    expect(p.file()).toBeTruthy();
    expect(textOf(p.view)).toContain(M.en["cs.eng.invoices_lede"]);
    expect(textOf(p.view)).toContain(M.en["cs.eng.empty_sub"]);
  });

  it.each([[1, "AP-7"], [2, "2"]])("%s file(s): filed, and the sync it may not start is not asked for", async (n, says) => {
    const p = page(clerk, null);
    p.draw(); await settle();
    p.posts.length = 0;
    await p.drop(n);
    expect(p.posts).toEqual(Array(n).fill("/v1/engine/documents"));
    expect(textOf(p.view)).toContain(n === 1 ? M.en["cs.eng.filed"]!.replace("{id}", says) : M.en["cs.eng.batch_done"]!.replace("{n}", says).replace("{d}", "0").replace("{b}", "0"));
    expect(textOf(p.view)).not.toContain("admin scope");
  });

  it("an owner's upload is filed even when the sync after it fails, and the failure is said beside it", async () => {
    const p = page(ME, no(500, "the sync broke"));
    p.draw(); await settle();
    await p.drop(1);
    expect(textOf(p.view)).toContain(M.en["cs.eng.filed"]!.replace("{id}", "AP-7"));
    expect(textOf(p.view)).toContain("the sync broke");
  });

  it("a viewer sees no upload", async () => {
    const p = page({ ...ME, role: "viewer", scopes: ["read"] }, null);
    p.draw(); await settle();
    expect(p.file()).toBeUndefined();
  });
});

describe.each(["en", "nl"] as const)("a CFO adds an approval key in Settings, which only a CFO's own key confirms (%s)", (lang) => {
  /** The Settings card; the engine asks for a CFO's key and names `keys`. The person says yes to every question and cancels the prompt. */
  const settings = async (keys: string[]) => {
    const bytes = new Uint8Array(8).buffer, asked: string[] = [], prompts: { allowCredentials?: unknown[] }[] = [], finished: string[] = [];
    const made = { id: "AAAA", rawId: bytes, type: "public-key", response: { clientDataJSON: bytes, attestationObject: bytes, getTransports: () => [] }, getClientExtensionResults: () => ({}) };
    const p = open<{ card(): Promise<FakeElement> }>("({card:()=>{window.confirm=(q)=>navigator.credentials.asked(q);return continuityCard()}})", { lang, session: true, credentials: {
      create: () => Promise.resolve(made), get: (o: { publicKey: { allowCredentials?: unknown[] } }) => { prompts.push(o.publicKey); return cancelled(); }, asked: (q: string) => { asked.push(q); return true; },
    }, answer: (_m, path, body) => {
      if (path === "/v1/me") return ok({ ...ME, role: "cfo", scopes: ["read", "approve"], signed_in_with: "passkey", tenant: { ...ME.tenant, language: lang } });
      if (path === "/v1/engine") return ok({ continuity: { ready: true, warnings: [] }, passkeys: [], my_passkeys: [{ credential_id: "BBBB", label: "Carla CFO", cooling_until: "2026-12-30T10:00:00Z" }] });
      if (path === "/v1/engine/passkey/start") return ok({ code: "c1", challenge: "AAAA", rp: { id: RPID, name: "Purser" }, user: { id: "u1", name: "u1", displayName: "Carla CFO" }, exclude: [] });
      if (path === "/v1/engine/passkey/finish") { finished.push(body!); return { status: 409, json: { error: "the engine's own words", code: "endorsement_required", endorse: { challenge: "AAAA", keys, needs: "cfo_key" } } }; }
      return ok({ items: [] });
    } });
    const card = await p.card();
    await press(card.descendants().find((e) => e.id === "cont-add")!);
    return { card, asked, prompts, finished };
  };

  it("no CFO's key works yet: it says that the CFO's new key still waits, and asks for no passkey", async () => {
    const { card, asked, prompts, finished } = await settings([]);
    expect(finished, "the new key was sent once, without a confirmation").toHaveLength(1);
    expect(JSON.parse(finished[0]!)).not.toHaveProperty("endorsement");
    expect(prompts, "an empty list would let the browser offer any passkey").toEqual([]);
    expect(asked).toEqual([]);
    expect(textOf(card)).toContain(M[lang]["cs.eng.cfo_key_waits"]);
  });

  it("a CFO's key works: only that key is asked for, and no owner when the prompt is cancelled", async () => {
    const { card, asked, prompts, finished } = await settings(["CCCC"]);
    expect(asked).toEqual([M[lang]["cs.eng.cfo_key_q"]]);
    expect(prompts.map((x) => x.allowCredentials?.length)).toEqual([1]);
    expect(finished).toHaveLength(1);
    expect(textOf(card)).toContain(M[lang]["cs.eng.cfo_key_needed"]);
  });
});
