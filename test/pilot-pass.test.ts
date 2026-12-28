// The pilot pass (22 Dec 2026, the owner: "Book a pilot feels a bit simple"; src/redesign/pilotPass.ts): /business's
// "Book a pilot" dialog in two halves, the sign-up and a pass in the banknote family whose seal is engraved, in the
// browser only, from a SHA-256 of what the person types. What must not change: the sign-in's ticket and the one-tab
// marker (test/pilot-signin.test.ts), the note that signing in sends the request, the consent, the honeypot and the
// bot check, one request per key (test/business-page.test.ts). What is new is held here: the pass makes no request and
// keeps nothing, says "Requested, not yet confirmed" and never more, and each state of the request is said.
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { businessPage, PILOT_FORM_NOTE, PILOT_FAILED, PILOT_JS, PILOT_NEXT, PILOT_SENDING, PILOT_SIGNIN_FAILED, PILOT_SIGNIN_NOTE, PAGE_CSS } from "../src/redesign/business.js";
import { DONE_COPY, DONE_TRY, KEEP_WORDS, PASS_SEAL_NOTE, PASS_ALREADY, PASS_BEFORE, PASS_DOMAIN, PASS_JS, PASS_REQUESTED, PASS_SAVE, PASS_SHOW_NAME, PASS_TITLE, PASS_WAITING_SHA, PILOT_ALREADY, PILOT_OFFLINE, PILOT_TOO_MANY, PILOT_WITH_MAIL } from "../src/redesign/pilotPass.js";
import { DEMO_PATH } from "../src/ui/more.js";
import { PILOT_CHALLENGE_PATH, PILOT_FUNNEL_PATH, PILOT_SIGNIN_PATH, signinStartPath } from "../src/business/pilotRequest.js";

const PAGE = businessPage();
const dialog = /<div class="bzr" id="pilot" popover role="dialog" aria-labelledby="bzf-h">[\s\S]*?<\/main>/.exec(PAGE)![0];
const text = (html: string) => html.replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe("the dialog: the pass beside the sign-up", () => {
  const pass = /<aside class="pp" id="pilot-pass"[\s\S]*?<\/aside>/.exec(dialog)![0];

  it("puts the pass first in the dialog, then the sign-up, and says what the pilot is: 30 days, free, test money", () => {
    expect(dialog.indexOf('id="pilot-pass"')).toBeLessThan(dialog.indexOf('id="pilot-form"'));
    const t = text(pass);
    for (const w of [PASS_TITLE, "30 days", "Free", "Test money", PASS_BEFORE]) expect(t).toContain(w);
    expect(PASS_TITLE).toBe("Purser pilot");
    // Under the pass, what happens next, in the words the page already has.
    expect(pass).toMatch(/<ol class="pp-next">/);
    for (const l of PILOT_NEXT) expect(t).toContain(l);
  });

  it("never says the pilot is granted, never 'signed', no partner; only 'Requested, not yet confirmed' after sending", () => {
    for (const w of [text(pass), PASS_REQUESTED, PASS_ALREADY, PASS_BEFORE]) expect(w).not.toMatch(/\bsigned\b|\bgranted\b|\bapproved\b|\bconfirmed for\b|partner|real money/i);
    expect(PASS_REQUESTED).toBe("Requested, not yet confirmed");
    expect(PASS_ALREADY).toMatch(/not yet confirmed/);
  });

  it("without script, stands complete: plain rings in the seal's place, no save button or name choice to press", () => {
    expect(pass).toContain('<span class="pp-rings" aria-hidden="true">');
    expect(pass).toMatch(/<button class="btn" type="button" id="pp-save" hidden>/);
    expect(pass).toMatch(/<label class="pp-show" id="pp-show-l" hidden><input type="checkbox" id="pp-show">/);
    expect(text(pass)).toContain(PASS_SAVE);
    expect(text(pass)).toContain(PASS_SHOW_NAME);
  });

  it("orders the sign-in buttons Google, Microsoft, GitHub, says first that signing in sends the request, then 'Continue with e-mail'", () => {
    const sso = /<div class="pr-sso" id="pilot-sso" hidden>[\s\S]*?<\/div>/.exec(dialog)![0];
    expect([...sso.matchAll(/<a id="pilot-([a-z]+)" href="([^"]+)" hidden>/g)].map((m) => m[1])).toEqual(["google", "microsoft", "github"]);
    for (const p of ["google", "microsoft", "github"] as const) expect(sso).toContain(`href="${signinStartPath(p)}"`);
    expect(sso.indexOf(PILOT_SIGNIN_NOTE)).toBeGreaterThan(sso.lastIndexOf("</a>"));
    // A button with an icon like the other three (22 Dec 2026: as a line of text between two rules nobody took it for one).
    expect(sso).toMatch(new RegExp(`<button class="pr-or" type="button" id="pilot-mail" aria-expanded="false" aria-controls="pilot-form"><svg[\\s\\S]*?</svg>${PILOT_WITH_MAIL}</button>`));
    expect(PAGE_CSS).toMatch(/\.pr-sso a, button\.pr-or \{ display: flex;[^}]*border: 1px solid/);
    expect(PILOT_WITH_MAIL).toBe("Continue with e-mail");
  });

  it("says what is sent, in one spelling: the seal is drawn here, the button sends the name, e-mail and any details added", () => {
    expect(PASS_SEAL_NOTE).toBe("The seal is drawn in your browser. When you press the button, only your name, e-mail and any details you add are sent.");
    expect(PILOT_SIGNIN_NOTE).toBe("Signing in sends your request: your name and e-mail only.");
    expect(text(dialog)).not.toMatch(/\bemail\b/i);
    expect(dialog).toContain("Work e-mail");
    expect(PILOT_NEXT.at(-1)).toBe("You sign your first test payment with Face ID.");
  });

  it("says what is kept as the form is filled: name and e-mail 12 months; details with them; a sample invoice 90 days at most", () => {
    expect(dialog).toContain(`<span id="pilot-keep">${PILOT_FORM_NOTE}</span>`);
    expect(PILOT_FORM_NOTE).toBe(KEEP_WORDS.plain);
    expect(KEEP_WORDS.details).toBe("Name, e-mail and the details you added, kept 12 months.");
    expect(KEEP_WORDS.invoice).toMatch(/the sample invoice at most 90 days\.$/);
  });

  it("sent: where the reference is, the steps once, one real next step (the working demo), then Close", () => {
    const done = /<div class="pr-done" id="pilot-done" hidden>[\s\S]*?<\/div><\/div>/.exec(dialog)![0];
    expect(text(done)).toContain(DONE_COPY);
    expect(done).toContain(`<div class="pr-done-act"><a class="btn primary" href="${DEMO_PATH}">${DONE_TRY}</a><button class="btn" type="button" popovertarget="pilot" popovertargetaction="hide">Close</button></div>`);
    expect(PAGE_CSS).toContain(".pp-card.stamped ~ ol.pp-next { display: none; }");
  });

  it("keeps 'Continue with e-mail' in sight once opened, and sets nothing in red: the reference and the state in ink", () => {
    expect(PAGE_CSS).not.toMatch(/pp-mail[^{]*button\.pr-or \{ display: none/);
    expect(PAGE_CSS).not.toMatch(/--pp-serial|#c42f08|#ff7a52/);
    expect(PAGE_CSS).toContain(".pp-card.stamped .pp-state { color: var(--pp-ink); }");
  });

  it("draws no pill: 12 px corners on the dialog's buttons and fields, the backdrop in ink", () => {
    const css = PAGE_CSS.slice(PAGE_CSS.indexOf("/* The request form"));
    expect(css).not.toMatch(/border-radius:\s*(?:2[0-9]|999)px/);
    expect(css).toMatch(/\.pr-sso a, button\.pr-or \{[^}]*border-radius: 12px;[^}]*border: 1px solid var\(--line\)/);
    expect(css).toMatch(/#pilot\[popover\]::backdrop \{ background: rgba\(11, 28, 44, \.[0-9]+\)/);
  });
});

describe("the pass's script: drawn here, sent nowhere", () => {
  it("makes no request and keeps nothing: no fetch, beacon, socket, storage or cookie, and no markup parsed", () => {
    expect(PASS_JS).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|cookie|innerHTML|outerHTML|insertAdjacentHTML|document\.write|import\(/);
    // The saved picture's file name is the reference alone (checked against its shape), never a name or an address.
    expect(PASS_JS).toMatch(/a\.download = "purser-pilot-" \+ \(REF\.test\(ref\) \? ref : "pass"\) \+ "\.png";/);
  });

  /** The pass's script over stand-in elements and a stand-in seal. */
  async function pass(o: { name?: string; email?: string } = {}) {
    const listeners: Record<string, ((e: { detail?: unknown }) => void)[]> = {};
    const el = (x: Record<string, unknown> = {}) => {
      const cls = new Set<string>();
      const own: Record<string, ((e: unknown) => void)[]> = {};
      return { hidden: true, textContent: "", checked: false, value: "", style: {}, dataset: {}, ...x,
        classList: { add: (c: string) => cls.add(c), remove: (c: string) => cls.delete(c), toggle: (c: string, on?: boolean) => { if (on ?? !cls.has(c)) cls.add(c); else cls.delete(c); }, contains: (c: string) => cls.has(c) },
        setAttribute: (k: string, v: string) => { (x as Record<string, unknown>)[`@${k}`] = v; }, addEventListener: (t: string, f: (e: unknown) => void) => { (own[t] ??= []).push(f); }, fire: (t: string) => { for (const f of own[t] ?? []) f({}); }, cls };
    };
    const fields = { name: el({ value: o.name ?? "" }), email: el({ value: o.email ?? "" }) };
    const form = { ...el(), hidden: false, elements: { namedItem: (n: string) => (fields as Record<string, unknown>)[n] ?? null }, addEventListener: (t: string, f: (e: { detail?: unknown }) => void) => { (listeners[t] ??= []).push(f); } };
    const ids: Record<string, ReturnType<typeof el>> = Object.fromEntries(["pilot", "pilot-pass", "pp-card", "pp-seal", "pp-state", "pp-ref", "pp-date", "pp-name", "pp-show", "pp-show-l", "pp-save", "pp-note", "pilot-mail", "pilot-sso"].map((k) => [k, el()]));
    const seal: { how: string; o: Record<string, unknown> }[] = [];
    const net: string[] = [];
    const sandbox: Record<string, unknown> = {
      document: { getElementById: (id: string) => (id === "pilot-form" ? form : ids[id] ?? null), documentElement: el() },
      PurserSeal: { seal: (_e: unknown, first: Record<string, unknown>) => { seal.push({ how: "first", o: first }); return { set: (n: Record<string, unknown>) => seal.push({ how: "set", o: n }), print: (n: Record<string, unknown>) => seal.push({ how: "print", o: n }) }; } },
      crypto: { subtle: globalThis.crypto.subtle }, TextEncoder, Uint8Array, Array, String, Date, JSON, setTimeout: (f: () => void) => { f(); return 1; }, clearTimeout: () => undefined,
      matchMedia: () => ({ matches: false }), Intl,
      fetch: (u: string) => { net.push(u); return Promise.reject(new Error("no network in the pass")); },
    };
    sandbox.globalThis = sandbox;
    runInNewContext(PASS_JS, sandbox);
    // The digest is the platform's own and answers later than a tick: wait for it.
    const fire = async (t: string, detail?: unknown) => { for (const f of listeners[t] ?? []) f({ detail }); await new Promise((r) => setTimeout(r, 40)); };
    for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
    return { fields, ids, seal, net, fire };
  }

  it("starts with the empty rings; engraves from a SHA-256 of the name and e-mail as typed; empty again, the rings again", async () => {
    const p = await pass();
    expect(p.seal[0]).toEqual({ how: "first", o: { sha: PASS_WAITING_SHA, signatures: "passkey", state: "waiting" } });
    expect(PASS_WAITING_SHA).toBe(sha(PASS_DOMAIN));
    p.fields.name.value = "Ada Jansen"; p.fields.email.value = "Ada@Company.example ";
    await p.fire("input");
    const first = sha(`${PASS_DOMAIN}\nAda Jansen\nada@company.example`);
    expect(p.seal.at(-1)).toEqual({ how: "print", o: { sha: first, state: "signed" } });
    p.fields.email.value = "ada@company.example.nl";
    await p.fire("input");
    expect(p.seal.at(-1)).toEqual({ how: "set", o: { sha: sha(`${PASS_DOMAIN}\nAda Jansen\nada@company.example.nl`), state: "signed" } });
    p.fields.name.value = ""; p.fields.email.value = "";
    await p.fire("input");
    expect(p.seal.at(-1)).toEqual({ how: "set", o: { sha: PASS_WAITING_SHA, state: "waiting" } });
    expect(p.net).toEqual([]);
  });

  it("is stamped with the request's reference and date once sent: 'Requested, not yet confirmed'; earlier, the same words", async () => {
    const p = await pass({ name: "Ada", email: "ada@company.example" });
    expect(p.ids["pp-state"]!.textContent).toBe(PASS_BEFORE);
    await p.fire("pilot:state", { state: "sending" });
    expect(p.ids["pp-state"]!.textContent).toBe(PASS_BEFORE);
    await p.fire("pilot:state", { state: "failed" });
    expect([p.ids["pp-state"]!.textContent, p.ids["pp-ref"]!.textContent]).toEqual([PASS_BEFORE, "—"]);
    await p.fire("pilot:state", { state: "sent", reference: "PR-ABCDEFGHJK" });
    expect([p.ids["pp-state"]!.textContent, p.ids["pp-ref"]!.textContent]).toEqual([PASS_REQUESTED, "PR-ABCDEFGHJK"]);
    expect(p.ids["pp-date"]!.textContent).toMatch(/^\d{1,2} [A-Z][a-z]+ 20\d\d$/);
    expect(p.ids["pp-card"]!.cls.has("stamped")).toBe(true);
    expect(p.ids["pp-save"]!.hidden).toBe(false);
    // A reference not of the Worker's shape is not printed on the pass.
    const q = await pass();
    await q.fire("pilot:state", { state: "sent", reference: "<b>x</b>" });
    expect(q.ids["pp-ref"]!.textContent).toBe("—");
    const r = await pass();
    await r.fire("pilot:state", { state: "already", reference: "PR-ABCDEFGHJK" });
    expect([r.ids["pp-state"]!.textContent, r.ids["pp-ref"]!.textContent, r.ids["pp-date"]!.textContent]).toEqual([PASS_ALREADY, "PR-ABCDEFGHJK", "—"]);
    expect(p.net).toEqual([]);
  });

  it("shows the name on the pass only when the person ticks it", async () => {
    const p = await pass({ name: "Ada Jansen", email: "ada@company.example" });
    expect(p.ids["pp-show-l"]!.hidden).toBe(false);
    expect(p.ids["pp-name"]!.hidden).toBe(true);
    p.ids["pp-show"]!.checked = true; p.ids["pp-show"]!.fire("change");
    expect([p.ids["pp-name"]!.hidden, p.ids["pp-name"]!.textContent]).toEqual([false, "Ada Jansen"]);
    p.ids["pp-show"]!.checked = false; p.ids["pp-show"]!.fire("change");
    expect(p.ids["pp-name"]!.hidden).toBe(true);
  });

  it("with sign-in buttons, folds the e-mail fields behind 'Continue with e-mail'; typed, prefilled or a failed sign-in opens them", async () => {
    const p = await pass();
    await p.fire("pilot:providers", { any: true });
    expect(p.ids["pilot"]!.cls.has("pp-sso")).toBe(true);
    expect(p.ids["pilot"]!.cls.has("pp-mail")).toBe(false);
    p.ids["pilot-mail"]!.fire("click");
    expect(p.ids["pilot"]!.cls.has("pp-mail")).toBe(true);
    const q = await pass({ name: "Ada", email: "" });
    await q.fire("pilot:providers", { any: true });
    expect(q.ids["pilot"]!.cls.has("pp-mail")).toBe(true);
    const r = await pass();
    await r.fire("pilot:providers", { any: false });
    expect(r.ids["pilot"]!.cls.has("pp-sso")).toBe(false);
    const s = await pass();
    await s.fire("pilot:providers", { any: true });
    await s.fire("pilot:state", { state: "signin-failed" });
    expect(s.ids["pilot"]!.cls.has("pp-mail")).toBe(true);
  });
});

describe("each state of the request, said", () => {
  /** The form's script (business.ts PILOT_JS) on a stand-in form: the events it tells the pass, and the status line. */
  async function send(answer: () => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>, search = "") {
    const els: Record<string, { value: string }> = Object.fromEntries(["name", "email", "idempotency_key", "website", "signin"].map((n) => [n, { value: n === "name" ? "Ada" : n === "email" ? "ada@company.example" : "" }]));
    const listeners: Record<string, ((e: { preventDefault(): void }) => void)[]> = {};
    const st = { textContent: "", className: "", hidden: true };
    const told: { type: string; detail: { state?: string; reference?: string } }[] = [];
    const form = {
      elements: { namedItem: (n: string) => els[n] ?? null }, querySelector: () => ({ disabled: false }), classList: { add: () => undefined }, reportValidity: () => true, setAttribute: () => undefined,
      addEventListener: (t: string, f: (e: { preventDefault(): void }) => void) => { (listeners[t] ??= []).push(f); },
      dispatchEvent: (e: { type: string; detail: { state?: string; reference?: string } }) => { told.push({ type: e.type, detail: e.detail }); return true; },
    };
    class CustomEvent { constructor(readonly type: string, o: { detail: unknown }) { (this as unknown as { detail: unknown }).detail = o.detail; } }
    const sandbox: Record<string, unknown> = {
      document: { getElementById: (id: string) => ({ "pilot-form": form, "pilot-status": st, "pilot-sso": { hidden: true } } as Record<string, unknown>)[id] ?? null },
      CustomEvent, location: { search }, String, JSON, Array, Uint8Array, TextEncoder, setTimeout,
      sessionStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
      crypto: { subtle: globalThis.crypto.subtle, getRandomValues: (a: Uint8Array) => a },
      fetch: (url: string) => (url === PILOT_CHALLENGE_PATH ? Promise.resolve({ ok: true, json: async () => ({ challenge: null }) }) : url === PILOT_FUNNEL_PATH || url === PILOT_SIGNIN_PATH ? Promise.resolve({ ok: true, json: async () => ({ providers: [], profile: null }) }) : answer()),
    };
    sandbox.globalThis = sandbox;
    runInNewContext(PILOT_JS, sandbox);
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    for (const f of listeners.submit ?? []) f({ preventDefault: () => undefined });
    for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0));
    return { st, states: told.filter((x) => x.type === "pilot:state").map((x) => x.detail) };
  }
  const answer = (status: number, body: unknown) => () => Promise.resolve({ ok: status < 300, status, json: async () => body });

  it("sending, then sent with the reference", async () => {
    const r = await send(answer(201, { received: true, reference: "PR-ABCDEFGHJK", message: "Received — we'll reply within 3 working days. Your reference: PR-ABCDEFGHJK." }));
    expect(r.states).toEqual([{ state: "sending" }, { state: "sent", reference: "PR-ABCDEFGHJK" }]);
    expect(r.st.textContent).toMatch(/^Received/);
    expect(PILOT_SENDING).toBe("Sending…");
  });

  it("already sent: the Worker's first answer again (200), said as such", async () => {
    const r = await send(answer(200, { received: true, reference: "PR-ABCDEFGHJK", message: "Received — we'll reply within 3 working days. Your reference: PR-ABCDEFGHJK." }));
    expect(r.states.at(-1)).toEqual({ state: "already", reference: "PR-ABCDEFGHJK" });
    expect(r.st.textContent).toBe(PILOT_ALREADY);
  });

  it("too many tries (429), a refusal or a server error, and no connection: each in its own words, the typing kept", async () => {
    const many = await send(answer(429, { error: "too many requests from this address; wait ten minutes" }));
    expect([many.states.at(-1), many.st.textContent]).toEqual([{ state: "toomany" }, PILOT_TOO_MANY]);
    const bad = await send(answer(500, { error: "x" }));
    expect([bad.states.at(-1), bad.st.textContent]).toEqual([{ state: "failed" }, PILOT_FAILED]);
    const off = await send(() => Promise.reject(new TypeError("Failed to fetch")));
    expect([off.states.at(-1), off.st.textContent]).toEqual([{ state: "offline" }, PILOT_OFFLINE]);
    expect(PILOT_OFFLINE).toMatch(/kept/);
  });

  it("a sign-in that did not finish: said, and told to the pass", async () => {
    const r = await send(answer(201, { received: true, reference: "PR-ABCDEFGHJK", message: "Received" }), "?signin=failed");
    expect(r.states[0]).toEqual({ state: "signin-failed" });
    expect(PILOT_SIGNIN_FAILED).toBe("Sign-in did not finish. Please fill in the form.");
  });
});
