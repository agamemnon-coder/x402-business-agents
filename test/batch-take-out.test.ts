// "Take this out of the batch" in the portal (cloud/src/consoleBatchOut.ts): each payment of a batch that waits has its way
// out, for whoever approves and nobody else; the passkey signs exactly that batch and that payment, made on the page itself;
// anything else the server asks is not signed; and what the engine refuses is said, in both languages. The page's own script
// over faked answers; nothing reaches the network.
import { describe, expect, it } from "vitest";
import { BATCH_OUT_WORDS } from "../cloud/src/consoleBatchOut.js";
import { NL_PATTERNS } from "../cloud/src/consoleNl.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { batchRemovalSha256 } from "../src/policy/batch.js";
import { buttons, CREDENTIAL, ENGINE, links, me, no, ok, openConsole, press, settle, tags } from "./support/consoleRun.js";
import type { FakeElement } from "./support/fakeDom.js";
import type { PageAnswer } from "./support/pageScript.js";

type J = Record<string, unknown>;
const TERMS = "0".repeat(64), IDS = ["P-0001", "P-0002"], AT = "/v1/engine/proposals/P-0099";
const LINES = IDS.map((id, n) => ({ id, payee: `Supplier ${n + 1}`, amount: "EUR 10.00", account: "IBAN …3000", invoice_no: `N${n + 1}`, warnings: [] }));
const removals = IDS.map((line) => ({ line, challenge: challengeFor(batchRemovalSha256(TERMS, line)) }));
const BATCH: J = { id: "P-0099", kind: "payment_batch", status: "PENDING_APPROVAL", batch_card: { count: 2, totals: ["EUR 20.00"], lines: LINES }, warnings: [], payees: [], challenge: "AAAA", terms_sha256: TERMS, facts: [["Total", "EUR 20.00"]], removals };
const notes = (n: FakeElement, cls: string) => n.descendants().filter((e) => String(e.className).split(" ").includes(cls)).map((e) => e.textContent);

async function screen(o: { batch?: J; line?: string; scopes?: string[]; lang?: "en" | "nl"; remove?: PageAnswer; lines?: Record<string, J>; cancelled?: boolean } = {}) {
  const asked: { challenge: string; allow: string[] }[] = [], sent: { path: string; body: J }[] = [];
  const credentials = { get: (q: { publicKey: { challenge: Uint8Array; allowCredentials: { id: ArrayBuffer }[] } }) => {
    asked.push({ challenge: Buffer.from(q.publicKey.challenge).toString("base64url"), allow: q.publicKey.allowCredentials.map((x) => Buffer.from(new Uint8Array(x.id)).toString("base64url")) });
    return o.cancelled ? Promise.reject(Object.assign(new Error("no"), { name: "NotAllowedError" })) : Promise.resolve(CREDENTIAL);
  } };
  const { f, view } = openConsole<{ f: (id: string, line?: string) => Promise<void>; view: FakeElement }>("{f:batchOutView,view:view()}", (m, p, b) => {
    if (p === "/v1/me") { const m = me("cfo", o.scopes ?? ["read", "approve"]), j = m.json as { tenant: J; user: J }; return ok({ ...j, tenant: { ...j.tenant, language: o.lang ?? "en" }, user: { ...j.user, language: o.lang ?? "en" } }); }
    if (p === "/v1/engine") return ok(ENGINE);
    if (m === "POST") { sent.push({ path: p, body: JSON.parse(b!) as J }); return o.remove ?? ok({ removed: "P-0001", proposal: { ...BATCH, id: "P-0100" } }); }
    if (p === AT) return ok({ proposal: o.batch ?? BATCH });
    const one = /^\/v1\/engine\/proposals\/(P-\d+)$/.exec(p);
    return one ? ok({ proposal: { id: one[1], status: "PENDING_APPROVAL", ...(o.lines ?? {})[one[1]!] } }) : no(404, "none");
  }, { lang: o.lang ?? "en", credentials });
  await f("P-0099", o.line); await settle();
  return { view, asked, sent, take: (n: number) => tags(view, "button").filter((x) => x.textContent === BATCH_OUT_WORDS[o.lang ?? "en"].take)[n], go: () => tags(view, "button").find((x) => x.textContent === BATCH_OUT_WORDS[o.lang ?? "en"].go) };
}

describe("one payment out of a waiting batch", () => {
  it.each(["en", "nl"] as const)("each payment has its button; one more press, then the passkey over exactly that batch and that payment (%s)", async (lang) => {
    const w = BATCH_OUT_WORDS[lang], s = await screen({ lang });
    expect(buttons(s.view)).toEqual([w.take, w.take]);
    await press(s.take(0));
    expect(s.asked).toEqual([]);
    expect(s.view.textContent).toContain("Supplier 1");
    await press(s.go());
    expect(s.asked).toEqual([{ challenge: removals[0]!.challenge, allow: ["AA"] }]);
    expect(s.sent.map((x) => x.path)).toEqual([`${AT}/lines/P-0001/remove`]);
    expect(Object.keys(s.sent[0]!.body)).toEqual(["credential"]);
    expect(notes(s.view, "note-ok").join(" ")).toContain(w.next);
    expect(links(s.view)).toEqual(["/approve/P-0100"]);
    expect(buttons(s.view)).toEqual([]);
  });

  it("the server asks for another signature, that of the whole batch say: nothing is signed and nothing is sent", async () => {
    const s = await screen({ batch: { ...BATCH, removals: [{ line: "P-0001", challenge: challengeFor(TERMS) }] }, line: "P-0001" });
    await press(s.go());
    expect([s.asked, s.sent]).toEqual([[], []]);
    expect(notes(s.view, "note-bad")).toEqual([BATCH_OUT_WORDS.en.other]);
  });

  it("opened from a payment, that one asks at once; going back and a stopped passkey change nothing", async () => {
    const s = await screen({ line: "P-0002", cancelled: true });
    expect(s.go()).toBeTruthy();
    await press(s.go());
    expect(s.asked).toHaveLength(1);
    expect(s.sent).toEqual([]);
    expect(notes(s.view, "note-bad")).toHaveLength(1);
    await press(tags(s.view, "button").find((b) => b.textContent === BATCH_OUT_WORDS.en.stop));
    expect(buttons(s.view)).toEqual([BATCH_OUT_WORDS.en.take, BATCH_OUT_WORDS.en.take]);
  });

  it("whoever may not approve gets no button, only who can; a batch that waits no more has none either", async () => {
    const owner = await screen({ scopes: ["read", "admin"], line: "P-0001" });
    expect(buttons(owner.view)).toEqual([]);
    expect(owner.view.textContent).toContain(BATCH_OUT_WORDS.en.who);
    const over = await screen({ batch: { ...BATCH, status: "EXECUTED", removals: undefined }, line: "P-0001", lang: "nl" });
    expect(buttons(over.view)).toEqual([]);
    expect(over.view.textContent).toContain(BATCH_OUT_WORDS.nl.over);
  });

  it.each(["not_waiting", "not_in_batch", "may_be_paid", "bad_signature", "not_your_key", "cooling_off", "not_found"] as const)("the engine refuses (%s): said in both languages", async (code) => {
    for (const lang of ["en", "nl"] as const) {
      const s = await screen({ line: "P-0001", lang, remove: { status: 409, json: { error: "refused", code } } });
      await press(s.go());
      expect(notes(s.view, "note-bad")).toEqual([BATCH_OUT_WORDS[lang][`e_${code}`]]);
    }
  });

  it("a batch nobody can sign names the payment that is in the way", async () => {
    const s = await screen({ batch: { ...BATCH, account_differs: true }, lines: { "P-0002": { account_differs: true } } });
    const lines = tags(s.view, "li").map((n) => n.textContent);
    expect(lines[0]).not.toContain(BATCH_OUT_WORDS.en.account);
    expect(lines[1]).toContain(BATCH_OUT_WORDS.en.account);
  });
});

describe("where it is offered", () => {
  const card = (batch: J, sign: boolean) => {
    const { f, el } = openConsole<{ f: (p: J, o: J) => FakeElement[]; el: (t: string, c: string, k: unknown) => FakeElement }>("{f:batchAbove,el}", () => no(404, "none"), {});
    return el("div", "", f(batch, sign ? { sign: el("button", "", "Sign") } : {}));
  };
  const WAY = ["/#/batch/P-0099/P-0001", "/#/batch/P-0099/P-0002"];
  it("on each payment of the card, for the person who signs it; not for anybody else, nor once it does not wait", () => {
    expect(links(card(BATCH, true))).toEqual(WAY);
    expect(links(card(BATCH, false))).toEqual([]);
    expect(links(card({ ...BATCH, removals: undefined }, true))).toEqual([]);
  });
  it("a batch with an account that is not the one on file has no button to sign, and still the way out", () => {
    const n = card({ ...BATCH, account_differs: true }, true);
    expect(buttons(n)).toEqual([]);
    expect(n.textContent).toContain("is not the one on file now, so nobody can sign it");
    expect(links(n)).toEqual(WAY);
  });
});

describe("the refusal to sign a payment whose account is not the one on file, in Dutch", () => {
  const dutch = (said: string) => { const p = NL_PATTERNS.find(([re]) => new RegExp(re).test(said)); return p ? said.replace(new RegExp(p[0]), p[1]) : said; };
  const REST = ". Nothing was signed: check the account with the supplier, then file the payment again.", NA = "). Er is niets getekend. Controleer de rekening met de leverancier en vraag de betaling dan opnieuw aan.";
  it.each([
    ["The account of Bergtex GmbH in this payment (ending 3000) is not the account on file now (ending 6819)", "De rekening van Bergtex GmbH in deze betaling (eindigt op 3000) is niet de rekening die nu bij de leverancier staat (eindigt op 6819"],
    ["The account of Bergtex GmbH in this payment is not the account on file now (ending 6819)", "De rekening van Bergtex GmbH in deze betaling is niet de rekening die nu bij de leverancier staat (eindigt op 6819"],
    ["In P-0003 of this batch, the account of Bergtex GmbH in this payment (ending 3000) is not the account on file now (ending 6819)", "In P-0003 van deze batch: de rekening van Bergtex GmbH in deze betaling (eindigt op 3000) is niet de rekening die nu bij de leverancier staat (eindigt op 6819"],
    ["In P-0003 of this batch, the account of Bergtex GmbH in this payment is not the account on file now (ending 6819)", "In P-0003 van deze batch: de rekening van Bergtex GmbH in deze betaling is niet de rekening die nu bij de leverancier staat (eindigt op 6819"],
  ])("%s", (en, nl) => { expect(dutch(en + REST)).toBe(nl + NA); });
});
