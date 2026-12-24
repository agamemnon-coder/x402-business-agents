// The approval page after the signature (cloud/src/approveView.ts, ./afterSign.ts, ./approvalAnswer.ts, ./sessionWarn.ts).
// The page's whole script runs here as the browser runs it, against the real cloud and engine (test money, the stand-in
// bank, software passkeys). What it must never do: a green "you signed" alone when the bank refused; "not paid" when the
// money moved and only a later step failed; an error when the approval was stored and its answer was lost; a second
// payment signature for the extra check; and a way back after the sign-in to anything but /approve/{one proposal's id}.
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AFTER_SIGN_JS, AFTER_WORDS } from "../cloud/src/afterSign.js";
import { APPROVE_TERMS_JS, approveViewPage } from "../cloud/src/approveView.js";
import { consolePage } from "../cloud/src/console.js";
import { MOVES_NOTHING } from "../cloud/src/batchCard.js";
import { RETURN_KEEP_MS, SESSION_JS } from "../cloud/src/sessionWarn.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { MESSAGES } from "../src/ui/i18n.js";
import type { DB } from "../src/db/open.js";
import { ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

type T = Record<string, unknown>;
const W = AFTER_WORDS.en, SESSION = "purser.cloud.session", RETURN = "purser.cloud.return";

// --- What it says, for every answer --------------------------------------------------------------------------------------
interface After { key: string; tone: string; why: string; later: string }
const words = (lang: "en" | "nl") => new Function("window", `const LANG=${JSON.stringify(lang)},MOVES_NOTHING=${JSON.stringify(MOVES_NOTHING)};${APPROVE_TERMS_JS}\n${AFTER_SIGN_JS}\nreturn {afterState,afterLines}`)({}) as {
  afterState: (q: unknown, s: unknown, kind: string) => After; afterLines: (x: After, signed: string, kind: string) => [string, string][];
};
const { afterState, afterLines } = words("en");
const pay = "invoice_payment", settled = (o: T) => ({ invoice_status: "waiting_cfo", transfer_status: null, error: null, ...o });

describe("where a signed payment stands, from what was read and nothing else", () => {
  it("a payment that reached the bank is never called unpaid, whatever failed after it", () => {
    for (const status of ["PAID", "SENT", "PROCESSING", "SCHEDULED", "SUBMITTING"]) for (const q of [null, { status: "EXECUTED" }, { status: "FAILED" }, { status: "EXECUTING" }]) {
      const text = afterLines(afterState(q, settled({ transfer_status: status, error: "after the payment: the books are away" }), pay), "You signed.", pay).map((l) => l[0]).join(" ");
      expect(text, `${status} ${JSON.stringify(q)}`).not.toMatch(/not (sent|paid)\b|did not make/);
      expect(text).toContain("the books are away");
    }
    expect(afterState(null, settled({ transfer_status: "PAID", error: "x" }), pay)).toEqual({ key: "paid", tone: "ok", why: "", later: "x" });
  });

  it("says 'not sent' only when no payment was written for the bank; an answer that never came may be paid", () => {
    expect(afterState({ status: "FAILED" }, settled({ error: "e" }), pay)).toMatchObject({ key: "not_sent", tone: "warn", why: "e" });
    for (const state of ["not_started", "stopped", "dead", "expired"]) expect(afterState({ status: "APPROVED", again: { state, why: "over the floor" } }, null, pay)).toMatchObject({ key: "not_sent", tone: "warn", why: "over the floor" });
    for (const [q, s] of [
      [{ status: "FAILED" }, null], [{ status: "FAILED", again: { state: "unknown" } }, settled({})], [{ status: "FAILED", again: { state: "mismatch" } }, null],
      [null, settled({ error: "the bank did not answer" })], [null, null], [{ status: "FAILED" }, settled({ transfer_status: "SUBMITTING" })],
      [{ status: "EXECUTED" }, settled({ transfer_status: "A_NEW_STATUS" })], [{ status: "A_NEW_STATUS" }, null],
    ]) expect(afterState(q, s, pay), JSON.stringify([q, s])).toMatchObject({ key: "unclear", tone: "warn" });
    expect(W.unclear).toMatch(/may be paid/);
  });

  it("a batch that failed may be paid in part, also when its own answer names no transfer", () => {
    expect(afterState({ status: "FAILED" }, settled({ error: "e" }), "payment_batch")).toMatchObject({ key: "batch_unclear", tone: "warn" });
    expect(afterState({ status: "EXECUTED" }, settled({}), "payment_batch").key).toBe("batch_sent");
  });

  it("a bank file is never called paid; a change is carried out or it is not; another way to pay is never guessed", () => {
    expect(afterState({ status: "EXECUTED" }, settled({ transfer_status: "FILED" }), "bank_file_payment")).toMatchObject({ key: "file", tone: "info" });
    expect(W.file).toMatch(/Nothing is paid/);
    expect(afterState({ status: "EXECUTED" }, settled({}), "policy_change").key).toBe("done");
    expect(afterState({ status: "FAILED" }, settled({ error: "e" }), "policy_change")).toMatchObject({ key: "not_done", why: "e" });
    expect(afterState({ status: "FAILED" }, settled({ error: "e" }), "refund_batch").key).toBe("other_unclear");
    expect(afterState(null, settled({ error: "e" }), "refund_batch").key).toBe("other_unclear");
  });

  it("green only for what is finished; what is wrong stands above the signature, in both languages", () => {
    for (const lang of ["en", "nl"] as const) for (const status of ["APPROVED", "EXECUTING", "FAILED", "EXPIRED", "REJECTED", "SUPERSEDED", "NEEDS_REAPPROVAL", ""]) for (const kind of [pay, "payment_batch", "bank_file_payment", "policy_change", "refund_batch"]) {
      const lines = words(lang).afterLines(words(lang).afterState({ status }, settled({ error: "e" }), kind), "SIGNED", kind);
      expect(lines.map((l) => l[1]), `${status} ${kind}`).not.toContain("ok");
      expect(lines[0]![1]).toBe("warn");
      expect(lines.at(-1)![0]).toContain("SIGNED");
    }
    expect(Object.keys(AFTER_WORDS.nl)).toEqual(Object.keys(AFTER_WORDS.en));
  });

  it("a reason is text: hidden characters are shown, and it is cut", () => {
    expect(afterState({ status: "FAILED" }, settled({ error: `a\u202eb${"x".repeat(900)}` }), pay).why).toMatch(/^a⟨U\+202E⟩bx{200,280}…$/);
  });
});

// --- The way back after the sign-in ---------------------------------------------------------------------------------------
describe("the way back after a sign-in", () => {
  const { returnAfterSignIn } = new Function(`${SESSION_JS}\nreturn {returnAfterSignIn}`)() as { returnAfterSignIn: (v: unknown, slug: string, now: number, keep: number) => string | null };
  const T0 = 1_790_000_000_000, back = (path: unknown, slug = "acme", at: number = T0) => returnAfterSignIn({ path, slug, at }, "acme", T0 + 60_000, RETURN_KEEP_MS);
  it("opens this approval again, also when no session said whose it was", () => {
    expect(back("/approve/P-0001")).toBe("/approve/P-0001");
    expect(back("/approve/P-0001", "*")).toBe("/approve/P-0001");
  });
  it("the console opens it there, and carries this rule", () => {
    const html = consolePage("n", { origin: ORIGIN, rpId: RP, mailDomain: "" });
    expect(html).toContain(SESSION_JS);
    expect(html).toContain("const go=(h)=>{if(APPROVE_PATH.test(h))location.assign(h);else if(location.hash===h)route();else location.hash=h};");
  });
  it("refuses every other address, company and time", () => {
    for (const p of ["/approve", "/approve/", "/approve/a/b", "/approve/../admin", "/approve/P-1?x=1", "/approve/P-1#/x", "/approve/P-1\n", "//evil.example/approve/P-1", "https://evil.example/approve/P-1", "/\\evil.example", "javascript:alert(1)", "/approve/%2e%2e", "/approve/P 1",
      `/approve/${"a".repeat(65)}`, "/admin", "/", "", "#/invoices", "#/passports?ask=ask_" + "a1".repeat(16), null, 7, ["/approve/P-1"], {}]) {
      for (const slug of ["acme", "*"]) expect(back(p, slug), JSON.stringify(p)).toBeNull();
    }
    expect(back("/approve/P-0001", "globex")).toBeNull();
    expect(back("/approve/P-0001", "acme", T0 - RETURN_KEEP_MS)).toBeNull();
    expect(returnAfterSignIn({ hash: "/approve/P-0001", slug: "acme", at: T0 }, "acme", T0, RETURN_KEEP_MS)).toBeNull();
  });
});

// --- The page itself ------------------------------------------------------------------------------------------------------
class N {
  kids: (N | string)[] = []; dataset: T = {}; className = ""; id = ""; type = ""; dir = ""; href = ""; disabled = false; hidden = false; up: N | null = null; onclick: (() => Promise<void>) | null = null;
  constructor(readonly tag: string) {}
  append(...k: (N | string)[]) { for (const x of k) if (x instanceof N) x.up = this; this.kids.push(...k); }
  replaceChildren(...k: (N | string)[]) { for (const x of this.kids) if (x instanceof N) x.up = null; this.kids = []; this.append(...k); }
  setAttribute() { /* not read here */ }
  remove() { if (this.up) { this.up.kids = this.up.kids.filter((x) => x !== this); this.up = null; } }
  get isConnected(): boolean { return this.tag === "main" || !!this.up?.isConnected; }
  set textContent(v: string) { this.replaceChildren(v); } get textContent(): string { return this.kids.map((k) => (typeof k === "string" ? k : k.textContent)).join(""); }
  all(): N[] { return this.kids.flatMap((k) => (typeof k === "string" ? [] : [k, ...k.all()])); }
}
type Hook = (method: string, path: string, go: () => Promise<Response>) => Promise<Response>;
const from = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));

let c: TestCloud, A: TestTenant, db: DB, phone: FakeAuthenticator, counter = 0;
interface Proposal { id: string; status: string; terms_sha256: string; challenge: string }
const proposal = async (id: string) => (await c.req("GET", `/v1/engine/proposals/${id}`, { key: A.session })).json.proposal as Proposal;
beforeEach(async () => {
  phone = new FakeAuthenticator("platform");
  c = testCloud({ engine: true, onLedger: (_id, ledger) => { db = ledger; } });
  A = await c.tenant("northwind");
  const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
});
afterEach(() => { vi.restoreAllMocks(); c.close(); });
async function invoiceToPay(): Promise<Proposal> {
  const up = await c.req("POST", "/v1/engine/samples/clean", { key: A.session });
  const p = await c.req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: A.session });
  expect(p.status, JSON.stringify(p.json)).toBe(200);
  return p.json.proposal as Proposal;
}

/** The page open on one proposal. hook: what the network does to a request; check: the person's extra Face ID (false: stopped). */
async function open(id: string, o: { hook?: Hook; check?: () => boolean; session?: T | null; lang?: "en" | "nl" } = {}) {
  const html = approveViewPage("n", { origin: ORIGIN, rpId: RP }), main = new N("main"), catalogue = new N("script"), lang = o.lang ?? "en";
  const cut = (tag: string) => { const a = html.indexOf(tag) + tag.length; return html.slice(a, html.indexOf("</script>", a)); };
  catalogue.append(cut('<script type="application/json" id="av-words" nonce="n">'));
  const content = html.match(/<meta name="purser-approve" content="([^"]*)">/)![1]!.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const kept = new Map<string, string>([["purser.cloud.language", lang]]), prompts: string[] = [];
  const session = o.session === undefined ? { token: A.session, exp: Date.now() + 600_000, slug: "northwind" } : o.session;
  if (session) kept.set(SESSION, JSON.stringify(session));
  const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } };
  const get = ({ publicKey: k }: { publicKey: { challenge: Uint8Array; allowCredentials?: unknown[] } }) => {
    const challenge = Buffer.from(k.challenge).toString("base64url");
    if (!k.allowCredentials) {
      prompts.push("check");
      if (o.check && !o.check()) return Promise.reject(Object.assign(new Error("not allowed"), { name: "NotAllowedError" }));
      const a = A.ownerPasskey.pk.assert("0x00", { challenge, origin: ORIGIN, rpId: RP });
      return Promise.resolve({ rawId: from(A.ownerPasskey.credential_id), response: a });
    }
    prompts.push("sign");
    const s = phone.sign({ challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) as { id: string; type: string; response: { clientDataJSON: string; authenticatorData: string; signature: string } };
    return Promise.resolve({ id: s.id, rawId: from(s.id), type: s.type, getClientExtensionResults: () => ({}), response: { clientDataJSON: from(s.response.clientDataJSON), authenticatorData: from(s.response.authenticatorData), signature: from(s.response.signature) } });
  };
  const document = { getElementById: (x: string) => (x === "av" ? main : x === "av-words" ? catalogue : main.all().find((e) => e.id === x) ?? null), createElement: (x: string) => new N(x), createTextNode: (x: string) => x, documentElement: {}, title: "",
    querySelector: (q: string) => (q.includes("purser-approve") ? { content, getAttribute: () => content } : null), addEventListener: () => undefined };
  const g: T = { document, sessionStorage: store, localStorage: store, location: { pathname: `/approve/${id}`, origin: ORIGIN, hash: "" }, navigator: { language: lang, credentials: { get } }, PublicKeyCredential: function PublicKeyCredential() { /* there */ },
    crypto: globalThis.crypto, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, Date, btoa, atob, clearTimeout, URL, addEventListener: () => undefined, console, TypeError,
    setTimeout: (f: () => void) => setTimeout(f, 0),
    fetch: (path: string, init: RequestInit = {}) => { const go = () => c.fetch(`${ORIGIN}${path}`, init); return o.hook ? o.hook(init.method ?? "GET", path, go) : go(); } };
  g.window = g; g.self = g;
  runInNewContext(`(()=>{${cut('<script type="module" nonce="n">')}\n})()`, g);
  const until = async (ready: () => boolean) => { for (let n = 0; n < 2000 && !ready(); n++) await new Promise((r) => setTimeout(r, 5)); expect(ready(), main.textContent.slice(-900)).toBe(true); };
  const by = (id: string) => main.all().find((e) => e.id === id);
  await until(() => main.all().some((e) => e.className === "act" || e.className === "back"));
  return {
    kept, prompts, by, press: async () => { const b = by("av-approve")!; expect(b.disabled).toBe(false); await b.onclick!(); },
    notes: () => (main.all().find((e) => e.className === "act") ?? main).all().filter((e) => e.className.startsWith("note ")).map((e) => [e.className.slice(5), e.textContent] as [string, string]),
  };
}
const approval = (method: string, path: string) => method === "POST" && path.endsWith("/approve");
const transfers = () => (db.prepare("SELECT status FROM transfers").all() as { status: string }[]).map((r) => r.status);

describe("the approval page after the signature", () => {
  it("paid: says so, and that you signed", async () => {
    const p = await invoiceToPay(), page = await open(p.id);
    await page.press();
    expect(page.notes()).toEqual([["ok", W.paid], ["info", expect.stringMatching(/^You signed this payment, /)]]);
    expect(page.by("av-approve")).toBeUndefined();
    // The same page opened again says the same thing about the payment.
    expect((await open(p.id)).notes()[0]![1]).toBe(W.sent);
  });

  it("the bank refuses: no green line at all, the state and the reason first", async () => {
    vi.spyOn(FakeAirwallex.prototype, "createTransfer").mockRejectedValue(new Error("the bank said no"));
    for (const lang of ["en", "nl"] as const) {
      const p = await invoiceToPay();
      const page = await open(p.id, { lang });
      await page.press();
      const notes = page.notes();
      expect(notes.map((n) => n[0])).not.toContain("ok");
      expect(notes[0]![0]).toBe("warn");
      expect(notes[0]![1]).toContain("the bank said no");
      expect(notes[1]![1]).toContain(AFTER_WORDS[lang].stays);
      // The row was written before the bank was called, so its answer is not known: never "not paid".
      expect([...new Set(transfers())]).toEqual(["SUBMITTING"]);
      expect(notes[0]![1]).toContain(AFTER_WORDS[lang].unclear);
    }
  });

  it("a check stops it before the bank is called: closed, with the reason, and nothing green", async () => {
    const p = await invoiceToPay();
    vi.spyOn(FakeAirwallex.prototype, "findTransferByRequestIdStrict").mockRejectedValue(new Error("the look-up failed"));
    const page = await open(p.id);
    await page.press();
    expect(transfers()).toEqual([]);
    expect(page.notes()[0]).toEqual(["warn", `${W.anew} ${W.reason.replace("{why}", "the look-up failed")}`]);
    expect(page.notes().map((n) => n[0])).not.toContain("ok");
  });

  it("the money moved and a later step failed: paid, with the fault under it, never 'not paid'", async () => {
    const p = await invoiceToPay();
    const page = await open(p.id, { hook: async (m, path, go) => {
      const r = await go();
      if (!approval(m, path)) return r;
      const j = (await r.json()) as { settled: T };
      return Response.json({ ...j, settled: { ...j.settled, error: "after the payment: the books are away" } });
    } });
    await page.press();
    const notes = page.notes();
    expect(notes[0]).toEqual(["ok", W.paid]);
    expect(notes[1]).toEqual(["warn", W.later.replace("{why}", "after the payment: the books are away")]);
    expect(notes.map((n) => n[1]).join(" ")).not.toMatch(/not (sent|paid)\b/);
    expect(transfers()).toEqual(["PAID"]);
  });

  for (const [name, lose] of [
    ["the line drops", () => { throw new TypeError("Failed to fetch"); }],
    ["a gateway answers in its place", () => new Response("<html>bad gateway</html>", { status: 502 })],
    ["the answer is cut off", () => new Response("{\"status\":\"appr", { status: 200 })],
  ] as [string, () => Response][]) it(`stored, and the answer lost (${name}): the page says where it stands, not an error, and pays once`, async () => {
    const p = await invoiceToPay();
    const page = await open(p.id, { hook: async (m, path, go) => { const r = await go(); return approval(m, path) ? lose() : r; } });
    await page.press();
    const notes = page.notes();
    expect(notes[0]).toEqual(["info", MESSAGES.en["cs.eng.lost_head"]]);
    expect(notes[1]![1]).toBe(W.sent);
    expect(notes.map((n) => n[0])).not.toContain("bad");
    expect(JSON.stringify(notes)).not.toMatch(/Failed to fetch|bad gateway|JSON/);
    expect(page.by("av-approve")).toBeUndefined();
    expect((await proposal(p.id)).status).toBe("EXECUTED");
    expect(transfers()).toHaveLength(1);
  });

  it("the approval never arrived: it says it still waits, and the button is back", async () => {
    const p = await invoiceToPay();
    let down = true;
    const page = await open(p.id, { hook: (m, path, go) => { if (approval(m, path) && down) { down = false; throw new TypeError("Failed to fetch"); } return go(); } });
    await page.press();
    expect(page.notes().at(-1)).toEqual(["info", `${MESSAGES.en["cs.eng.lost_head"]} ${MESSAGES.en["cs.eng.where_waiting"]}`]);
    expect((await proposal(p.id)).status).toBe("PENDING_APPROVAL");
    await page.press();
    expect(page.notes()[0]).toEqual(["ok", W.paid]);
    expect(page.prompts).toEqual(["sign", "sign"]);
  });

  it("stored, and nothing can be read again: it says the approval may have gone through", async () => {
    const p = await invoiceToPay();
    let sent = false;
    const page = await open(p.id, { hook: async (m, path, go) => { if (sent) throw new TypeError("Failed to fetch"); const r = await go(); if (approval(m, path)) { sent = true; throw new TypeError("Failed to fetch"); } return r; } });
    await page.press();
    expect(page.notes()).toEqual([["warn", `${MESSAGES.en["cs.eng.lost_head"]} ${MESSAGES.en["cs.eng.where_unknown"]}`]]);
  });

  const askCheck = () => c.env.sql.run("INSERT INTO guard_actions (tenant_id, id, at, action, target, finding, why, origin, status) VALUES (?, 'ga_1', ?, 'require_step_up', ?, 'f', 'w', 'detector', 'active')", [A.id, c.clock.now.toISOString(), A.id]);

  it("the server asks for a fresh check: one more Face ID that signs no payment, then the same signature again", async () => {
    const p = await invoiceToPay(), bodies: string[] = [];
    c.clock.now = new Date(c.clock.now.getTime() + 6 * 60_000);
    await askCheck();
    const page = await open(p.id, { hook: async (m, path, go) => { const r = await go(); if (approval(m, path)) bodies.push(String(r.status)); return r; } });
    await page.press();
    expect(bodies).toEqual(["403", "200"]);
    expect(page.prompts).toEqual(["sign", "check"]);
    expect(page.notes()[0]).toEqual(["ok", W.paid]);
    expect((JSON.parse(page.kept.get(SESSION)!) as { up: { token: string } }).up.token).toMatch(/^\S{20,}$/);
  });

  it("the fresh check is stopped: nothing is approved, and the next press asks only for the check", async () => {
    const p = await invoiceToPay();
    c.clock.now = new Date(c.clock.now.getTime() + 6 * 60_000);
    await askCheck();
    let stop = true;
    const page = await open(p.id, { check: () => !stop });
    await page.press();
    expect(page.notes().at(-1)).toEqual(["info", W.step_stopped]);
    expect((await proposal(p.id)).status).toBe("PENDING_APPROVAL");
    expect(transfers()).toEqual([]);
    stop = false;
    await page.press();
    expect(page.prompts).toEqual(["sign", "check", "check"]);
    expect(page.notes()[0]).toEqual(["ok", W.paid]);
  });

  it("the check is answered with somebody else's passkey: the session stays, and nothing is approved", async () => {
    const p = await invoiceToPay();
    c.clock.now = new Date(c.clock.now.getTime() + 6 * 60_000);
    await askCheck();
    const page = await open(p.id, { hook: (m, path, go) => (path === "/v1/auth/step-up" ? Promise.resolve(Response.json({ error: "the passkey check failed" }, { status: 401 })) : go()) });
    await page.press();
    expect(page.notes().at(-1)).toEqual(["info", `the passkey check failed. ${W.step_stopped}`]);
    expect(page.kept.has(SESSION)).toBe(true);
    expect((await proposal(p.id)).status).toBe("PENDING_APPROVAL");
  });

  it("a refused signature is never sent again: the next press signs anew", async () => {
    const p = await invoiceToPay();
    let first = true;
    const page = await open(p.id, { hook: (m, path, go) => { if (approval(m, path) && first) { first = false; return Promise.resolve(Response.json({ error: "slow down" }, { status: 429 })); } return go(); } });
    await page.press();
    expect(page.notes().at(-1)).toEqual(["bad", "slow down"]);
    await page.press();
    expect(page.prompts).toEqual(["sign", "sign"]);
  });

  it("the session ends at the button: one way on, the sign-in, and only this approval's path is kept", async () => {
    const p = await invoiceToPay();
    const page = await open(p.id, { hook: (m, path, go) => (approval(m, path) ? Promise.resolve(Response.json({ error: "no" }, { status: 401 })) : go()) });
    await page.press();
    expect(page.notes()).toEqual([["info", W.ended]]);
    expect(page.by("av-login")!.href).toBe("/#/sign-in");
    expect(JSON.parse(page.kept.get(RETURN)!)).toEqual({ path: `/approve/${p.id}`, slug: "northwind", at: expect.any(Number) });
    expect(page.kept.has(SESSION)).toBe(false);
  });

  it("opened without a session, or with one that ended: the same way on; a guest's demo session is left alone", async () => {
    const none = await open("P-0001", { session: null });
    expect(none.notes()).toEqual([["info", W.login]]);
    expect(JSON.parse(none.kept.get(RETURN)!)).toMatchObject({ path: "/approve/P-0001", slug: "*" });
    const over = await open("P-0001", { session: { token: "t", exp: Date.now() - 1, slug: "northwind" } });
    expect(over.notes()).toEqual([["info", W.ended]]);
    expect(JSON.parse(over.kept.get(RETURN)!)).toMatchObject({ slug: "northwind" });
    const guest = await open("P-0001", { session: { token: "t", exp: Date.now() + 60_000, slug: "demo", guest: true } });
    expect(guest.kept.has(SESSION)).toBe(true);
    expect(JSON.parse(guest.kept.get(RETURN)!)).toMatchObject({ slug: "*" });
  });
});
