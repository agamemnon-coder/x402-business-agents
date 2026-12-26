// A batch of payments in the company portal, from the press that files it to the last signature: a second key or a second
// person is the next step and never an error, a refusal that can be solved keeps the button, an invoice in a waiting batch
// leads to that batch (signed or cancelled as one), and "Pay all ready" says what it left out. The page's own script over
// faked answers (cloud/src/console.ts, cloud/src/awxActUi.ts, cloud/src/consoleToday.ts); nothing reaches the network.
import { describe, expect, it } from "vitest";
import type { FakeElement } from "./support/fakeDom.js";
import type { PageAnswer } from "./support/pageScript.js";
import { buttons, byId, CREDENTIAL, ENGINE, links, me, no, ok, openConsole, press, settle, tags } from "./support/consoleRun.js";

type J = Record<string, unknown>;
const LINES = [1, 2].map((n) => ({ id: `P-${n}`, payee: `Supplier ${n}`, amount: "EUR 10.00", account: "IBAN …3000", invoice_no: `N${n}`, warnings: [] }));
const BATCH: J = { id: "P-99", kind: "payment_batch", status: "PENDING_APPROVAL", batch_card: { count: 2, totals: ["EUR 20.00"], lines: LINES }, warnings: [], payees: [], challenge: "AAAA", terms_sha256: "0".repeat(64), facts: [["Total", "EUR 20.00"]] };
const KEYS = { reasons: ["amount"], message: "Face ID and a security key", security_keys: ["BQ"] };
const NEEDS_KEY: J = { ...BATCH, second_key: { ...KEYS, signed: { passkey: false, security_key: false } } };
const FACE_IN: J = { ...BATCH, second_key: { ...KEYS, signed: { passkey: true, security_key: false }, people: [{ passkey: "AA", security_key: false, passkeys: ["AA"], message: "Your Face ID is in; your security key is next." }], message_new: "Face ID and a security key" } };
const text = (n: FakeElement, cls: string) => n.descendants().filter((e) => String(e.className).split(" ").includes(cls)).map((e) => e.textContent);

/** One company with `ready` invoices to pay; `answers`: what each approval answers, in turn, and the batch as it is read after it. */
function world(o: { ready: number; filed?: J; answers?: { answer: J; then?: J }[]; scopes?: string[]; lang?: "en" | "nl"; refused?: J; unread?: boolean; noKey?: boolean }) {
  const prompts: string[][] = [], batched: string[][] = [], made: string[] = [];
  let key = !o.noKey;
  let now = o.filed ?? BATCH, turn = 0;
  const items = Array.from({ length: o.ready }, (_, i) => ({ id: `AP-${i + 1}`, payable: true, status: "ready", vendor: `Supplier ${i + 1}`, invoice_no: `N${i + 1}`, total: "10.00", currency: "EUR", received_at: "2026-11-01T00:00:00Z", due_date: "2026-12-01", findings: [] }));
  const answer = (m: string, p: string, b?: string): PageAnswer => {
    if (p === "/v1/me") return me("owner", o.scopes);
    if (p === "/v1/engine") return ok({ ...ENGINE, my_security_keys: [{ credential_id: "BQ" }], ...(key ? {} : { my_passkey: null, my_passkeys: [], my_security_keys: [] }) });
    if (p === "/v1/engine/passkey/start") return ok({ code: "c", challenge: "AAAA", rp: { id: "cloud.test", name: "Purser" }, user: { id: "u", name: "n", displayName: "n" }, exclude: [] });
    if (p === "/v1/engine/passkey/finish") { key = true; made.push(p); return ok({ credential_id: "AA" }); }
    if (p === "/v1/engine/airwallex") return ok({ airwallex: { on: true }, invoices: [], deposits: [], notes: [], caps: null });
    if (p === "/v1/engine/invoices" || p === "/v1/invoices") return ok({ items, next_cursor: null });
    if (p === "/v1/engine/batch") { const ids = (JSON.parse(b!) as { invoice_ids: string[] }).invoice_ids; batched.push(ids); if (o.refused) return { status: 409, json: o.refused }; return ok({ proposal: now, planned: ids.slice(0, 2).map((id, i) => ({ id, proposal_id: `P-${i + 1}` })), not_planned: [] }, 201); }
    if (m === "POST" && p === "/v1/engine/proposals/P-99/approve") { const a = o.answers![turn++]!; now = a.then ?? now; return ok(a.answer); }
    if (p === "/v1/engine/proposals/P-99") return turn && o.unread ? no(503, "engine busy") : ok({ proposal: now });
    if (/^\/v1\/engine\/proposals\/P-[12]$/.test(p)) return ok({ proposal: { id: p.slice(-3), status: "EXECUTED" } });
    return no(404, "none");
  };
  const credentials = { get: (q: { publicKey: { allowCredentials: { id: ArrayBuffer }[] } }) => { prompts.push(q.publicKey.allowCredentials.map((x) => Buffer.from(new Uint8Array(x.id)).toString("base64url"))); return Promise.resolve(CREDENTIAL); },
    create: () => Promise.resolve({ ...CREDENTIAL, response: { clientDataJSON: new Uint8Array([1]).buffer, attestationObject: new Uint8Array([2]).buffer, getTransports: () => ["internal"] }, getClientExtensionResults: () => ({}) }) };
  return { prompts, made, batched, answer, credentials, lang: o.lang ?? "en" as const };
}
type World = ReturnType<typeof world>;
/** Pay all ready, on Invoices: the panel once the batch is filed. */
async function payAll(w: World): Promise<FakeElement> {
  const { f } = openConsole<{ f: (o: J) => FakeElement }>("{f:awxBar}", w.answer, w);
  const bar = f({ reload: () => Promise.resolve() }); await settle();
  await press(tags(bar, "button")[0]);
  return bar;
}
/** Pay selected, on Invoices: every invoice ticked, the panel once the batch is filed. */
async function paySelected(w: World): Promise<FakeElement> {
  const o = openConsole<{ f: (q: URLSearchParams) => Promise<void>; view: FakeElement }>("{f:invoicesView,view:view()}", w.answer, w);
  void o.f(new URLSearchParams()); await settle(); await settle();
  for (const b of tags(o.view, "input").filter((e) => (e as FakeElement & { type?: string }).type === "checkbox").slice(-2)) { (b as FakeElement & { checked: boolean }).checked = true; await (b as unknown as { onchange?: () => unknown }).onchange?.(); }
  await press(tags(o.view, "button").find((b) => /selected|geselecteerde/i.test(b.textContent)));
  return o.view.descendants().find((e) => /selpanel/.test(e.className))!;
}
const signOf = (n: FakeElement) => tags(n, "button").find((b) => /passkey|security key/i.test(b.textContent));
const PANELS: [string, (w: World) => Promise<FakeElement>][] = [["Pay all ready", payAll], ["Pay selected", paySelected]];

describe.each(PANELS)("%s, after a press", (_name, file) => {
  it("a second key is next: said as the next step, and the next press asks the security key", async () => {
    const w = world({ ready: 2, filed: NEEDS_KEY, answers: [{ answer: { status: "second_key", message: "Face ID is in." }, then: FACE_IN }, { answer: { status: "cosigned", message: "stored" } }] });
    const n = await file(w);
    await press(signOf(n));
    expect(text(n, "note-bad")).toEqual([]);
    expect(n.textContent).toContain("Your Face ID is in; your security key is next.");
    expect(signOf(n)!.textContent).toContain("Touch your security key");
    await press(signOf(n));
    expect(w.prompts).toEqual([["AA"], ["BQ"]]);
  });

  it("somebody without an approval key gets the button that makes one, not a sentence about it; the next press signs", async () => {
    for (const lang of ["en", "nl"] as const) {
      const w = world({ ready: 2, noKey: true, lang, answers: [{ answer: { status: "approved", message: "approved and paid", settled: {} }, then: { ...BATCH, status: "EXECUTED" } }] });
      const n = await file(w), setUp = lang === "en" ? "Set up approval on this device" : "Goedkeuren instellen op dit apparaat";
      const key = () => tags(n, "button").find((b) => b.textContent.includes(setUp)), signs = () => tags(n, "button").find((b) => /(with|met) (your |je )?passkey/i.test(b.textContent));
      expect(signs()).toBeUndefined();
      await press(key());
      expect([w.made.length, w.prompts, text(n, "note-bad"), key()]).toEqual([1, [], [], undefined]);
      await press(signs());
      expect(w.prompts).toEqual([["AA"]]);
      expect(n.textContent).toContain("approved and paid");
    }
  });

  it("a second person is next: said as that, no button to sign again, and the way to the batch", async () => {
    const w = world({ ready: 2, answers: [{ answer: { status: "cosigned", message: "Your signature is in; a second person signs next." }, then: { ...BATCH, cosigned_by: ["AA"] } }] });
    const n = await file(w);
    await press(signOf(n));
    expect(text(n, "note-bad")).toEqual([]);
    expect(n.textContent).toContain("Your signature is in; a second person signs next.");
    expect(signOf(n)).toBeUndefined();
    expect(links(n)).toContain("/approve/P-99");
    expect(n.textContent).toContain("Supplier 2");
  });

  it("refused while the batch still waits: the reason, and the same card with its button", async () => {
    const w = world({ ready: 2, answers: [{ answer: { status: "refused", message: "the key still cools off" } }] });
    const n = await file(w);
    await press(signOf(n));
    expect(text(n, "note-bad")).toEqual(["the key still cools off"]);
    expect(n.textContent).toContain("Supplier 2");
    expect((signOf(n) as FakeElement & { disabled?: boolean }).disabled).toBeFalsy();
  });

  it("refused because the batch is over: the reason, and no button", async () => {
    const w = world({ ready: 2, answers: [{ answer: { status: "too_late", message: "its time ran out" }, then: { ...BATCH, status: "EXPIRED" } }] });
    const n = await file(w);
    await press(signOf(n));
    expect(text(n, "note-bad")).toEqual(["its time ran out"]);
    expect(signOf(n)).toBeUndefined();
  });

  const signed = { answer: { status: "approved", message: "approved and paid", settled: {} }, then: { ...BATCH, status: "EXECUTED" } };
  it("the last signature is in: says so, and no button is left to sign", async () => {
    const n = await file(world({ ready: 2, answers: [signed] }));
    await press(signOf(n));
    expect(n.textContent).toContain("approved and paid");
    expect(signOf(n)).toBeUndefined();
    expect(text(n, "note-bad").concat(text(n, "note-warn"))).toEqual([]);
  });

  it("the last signature is in and the batch cannot be read after it: still says so, what could not be read, and the way to the batch", async () => {
    for (const lang of ["en", "nl"] as const) {
      const n = await file(world({ ready: 2, answers: [signed], unread: true, lang }));
      await press(tags(n, "button").find((b) => /passkey/i.test(b.textContent)));
      expect(n.textContent).toContain("approved and paid");
      expect(text(n, "note-warn").join(" ")).toMatch(lang === "en" ? /^Your signature is in\. .*could not be read \(engine busy\)/ : /^Je handtekening is binnen\. .*niet worden gelezen \(engine busy\)/);
      expect(tags(n, "button").find((b) => /passkey/i.test(b.textContent))).toBeUndefined();
      expect(links(n)).toContain("/approve/P-99");
    }
  });
});

describe.each(PANELS)("%s, when the engine refuses the batch", (_name, file) => {
  it("says why, and why an invoice could not be planned", async () => {
    // Pay selected redraws its list under the panel; the panel itself is what is read.
    const n = await file(world({ ready: 2, refused: { error: "the list is too old", not_planned: [{ id: "AP-2", reason: "above the reserve" }] } }));
    expect(n.textContent).toContain("the list is too old");
    expect(n.textContent).toContain("above the reserve");
  });
});

describe("Pay selected, before the press", () => {
  it("says what the ticked invoices come to together, for each currency", async () => {
    const w = world({ ready: 2 }), o = openConsole<{ f: (q: URLSearchParams) => Promise<void>; view: FakeElement }>("{f:invoicesView,view:view()}", w.answer, w);
    void o.f(new URLSearchParams()); await settle(); await settle();
    const bar = () => o.view.descendants().find((e) => /selbar/.test(e.className))!;
    for (const b of tags(o.view, "input").filter((e) => (e as FakeElement & { type?: string }).type === "checkbox").slice(-2)) { (b as FakeElement & { checked: boolean }).checked = true; await (b as unknown as { onchange?: () => unknown }).onchange?.(); }
    expect(bar().textContent).toMatch(/20\.00.*2 selected/);
  });
});

describe("Pay all ready, with more than one batch holds", () => {
  it("says how many it took and that the rest needs another press, in both languages", async () => {
    for (const [lang, said] of [["en", "20 of the 25 ready invoices were taken. Sign this batch, then press again for the rest."], ["nl", "20 van de 25 klaarstaande facturen zijn meegenomen. Teken deze batch en druk dan nog een keer voor de rest."]] as const) {
      const w = world({ ready: 25, lang }), n = await payAll(w);
      expect(w.batched[0]).toHaveLength(20);
      expect(n.textContent).toContain(said);
    }
    expect((await payAll(world({ ready: 20 }))).textContent).not.toContain("press again");
  });
});

describe("an invoice whose payment is in a waiting batch", () => {
  const LINE: J = { ...BATCH, id: "P-1", kind: "invoice_payment", batch_card: undefined, terms_sha256: "1".repeat(64), facts: [["Amount", "EUR 10.00"], ["Payee", "Supplier 1"]], in_batch: "P-99" };
  const inv = { id: "AP-1", status: "waiting_cfo", vendor: "Supplier 1", invoice_no: "N1", total: "10.00", currency: "EUR", proposal: LINE };
  const card = async (o: { approve: boolean; lang?: "en" | "nl"; cancel?: PageAnswer }) => {
    const did: string[] = [];
    const { f } = openConsole<{ f: (o: J) => FakeElement }>("{f:payCard}", (m, p) => {
      if (m === "POST") did.push(p);
      if (p === "/v1/me") return me("cfo", o.approve ? ["read", "approve"] : ["read", "admin"]);
      if (p === "/v1/engine") return ok(ENGINE);
      if (p === "/v1/engine/proposals/P-99/cancel") return o.cancel ?? ok({ cancelled: ["P-99", "P-1", "P-2"] });
      return no(404, "none");
    }, { lang: o.lang ?? "en", credentials: { get: () => { did.push("PROMPT"); return Promise.resolve(CREDENTIAL); } } });
    const n = f({ inv, eng: ENGINE, approve: o.approve, write: !o.approve, moved: () => { did.push("moved"); return Promise.resolve(); } }); await settle();
    return { n, did };
  };

  it("leads to the batch, and has no button that signs the one payment", async () => {
    for (const lang of ["en", "nl"] as const) {
      const { n } = await card({ approve: true, lang });
      expect(links(n)).toContain("/approve/P-99");
      expect(n.textContent).toContain(lang === "en" ? "This payment is in batch P-99, which is signed or cancelled as one." : "Deze betaling zit in batch P-99. Die onderteken of annuleer je als geheel.");
      expect(buttons(n)).toEqual([lang === "en" ? "Cancel the batch" : "Batch annuleren"]);
    }
  });

  it("whoever approves cancels it there, whole", async () => {
    const { n, did } = await card({ approve: true });
    await press(tags(n, "button").find((b) => b.textContent === "Cancel the batch"));
    expect(did).toEqual(["/v1/engine/proposals/P-99/cancel", "moved"]);
  });

  it("a refused cancel says why and changes nothing on the card", async () => {
    const { n, did } = await card({ approve: true, cancel: no(409, "P-99 is APPROVED") });
    await press(tags(n, "button").find((b) => b.textContent === "Cancel the batch"));
    expect(did).toEqual(["/v1/engine/proposals/P-99/cancel"]);
    expect(text(n, "note-bad")).toEqual(["P-99 is APPROVED"]);
    expect(links(n)).toContain("/approve/P-99");
  });

  it("an owner of a company with a CFO reads that the CFO decides, and can open the batch", async () => {
    const { n } = await card({ approve: false });
    expect(links(n)).toContain("/approve/P-99");
    expect(buttons(n)).toEqual([]);
    expect(n.textContent).toContain("The CFO approves this payment with their own passkey.");
  });
});

describe("Home, with a batch waiting", () => {
  it("shows the batch once, with its way in, in place of one row for each payment", async () => {
    const wait = (n: number, over: J = {}) => ({ id: `AP-${n}`, status: "waiting_cfo", vendor: `Supplier ${n}`, invoice_no: `N${n}`, total: "10.00", currency: "EUR", due_date: "2026-12-01", findings: [], proposal_id: `P-${n}`, ...over });
    const items = [wait(1, { in_batch: "P-99" }), wait(2, { in_batch: "P-99" }), wait(3)];
    for (const [approves, lang] of [[true, "en"], [false, "nl"]] as const) {
      const { f } = openConsole<{ f: (m: J, i: J[], h: J, o: J) => { now: FakeElement[]; later: FakeElement[]; end: FakeElement[] } }>("{f:todayTop}", () => no(404, "none"), { lang });
      const H = { stands: {}, terms: {}, stopped_by: {}, weeks: [], held: { total: 0 }, totals: { alone: 0, signed: 0 }, paid: [] };
      const parts = f({ tenant: { name: "Acme" }, scopes: approves ? ["read", "approve"] : ["read", "admin"], approves: approves ? "cfo" : null }, items, H, { now: new Date("2026-11-08T12:00:00Z") }), out = Object.values(parts).flat().filter(Boolean);
      const box = out.flatMap((x) => [x, ...x.descendants()]).find((e) => e.id === "td-batch")!;
      // Whom it pays, never only its number (26 Dec 2026).
      expect(box.textContent).toContain("Supplier 1, Supplier 2");
      expect(box.textContent).not.toContain("P-99");
      expect(box.textContent).toContain(lang === "en" ? "2 payments" : "2 betalingen");
      expect(links(box).filter((h) => h === "/approve/P-99").length).toBeGreaterThan(0);
      const rest = byId({ descendants: () => out.flatMap((x) => [x, ...x.descendants()]) } as FakeElement, approves ? "td-need" : "td-open")!;
      expect(rest.textContent).toContain("Supplier 3");
      expect(rest.textContent).not.toContain("Supplier 1");
    }
  });
});
