// Whatever Purser Cloud sends by itself passes one rule at the place it leaves (P15-011; src/lib/dlp.ts channel
// "message"): no full account, card number or credential in an e-mail, a WhatsApp, a chat card, an ntfy push or the
// company's webhook, whoever wrote the words. Each message is caught on its way out here, with all of it planted in the
// words. The code is read too: a file that sends and is not in OUTBOUND_SITES, or says "message" and does not use the
// rule, fails the build. And an export says which columns still hold a card or a credential as recorded.
import { readdirSync, readFileSync } from "node:fs";
import { holdsNumber } from "./helpers/holdsNumber.js";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chatNotifier, ntfyNotifier, resendEmail, sendPlain, twilioWhatsApp, type ApprovalAlert } from "../cloud/src/alerts.js";
import { stageExport } from "../cloud/src/exports.js";
import { dlpCount, dlpFindings, dlpJson, dlpText, OUTBOUND_SITES, type DlpFinding } from "../src/lib/dlp.js";
import { exportTenant } from "../cloud/src/privacy.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const IBAN = "NL91 ABNA 0417 1643 00", CARD = "4111 1111 1111 1111", KEY = "sk-ant-api03-abcdefghijklmnop", LINK = `https://cloud.example/enrol?access_token=${"abcdefghijklmnop"}1234`;
const PLANTED = `Pay ${IBAN}, card ${CARD}, key ${KEY}, password: hunter2hunter2. Open ${LINK} or mail anna@example.com, +31 20 555 0133`;
const HELD = ["0417", "4111", "sk-ant", "hunter2"];
/** A message as it left: every form of encoding a value could hide in undone. */
const left = (body: string): string => `${body}\n${decodeURIComponent(body.replace(/\+/g, " ").replace(/%(?![0-9A-Fa-f]{2})/g, "%25"))}`;

describe("the rule for a message", () => {
  it("takes out accounts, cards and credentials; Purser's own link, an address and a phone number stay", () => {
    const out = dlpText("message", PLANTED);
    for (const x of HELD) expect(out, x).not.toContain(x);
    for (const x of ["…4300", "[card]", "[redacted]", LINK, "anna@example.com", "+31 20 555 0133"]) expect(out).toContain(x);
    const plain = "EUR 1,190.00 to Acme BV waits for you (AP-0042, due 2026-12-20). 8712345678906 https://cloud.example/#/invoices/AP-0042";
    expect(dlpText("message", plain)).toBe(plain);
    expect(dlpJson("message", { a: [PLANTED, 7, null], b: { c: plain } })).toEqual({ a: [out, 7, null], b: { c: plain } });
  });
});

describe("each way out", () => {
  const sent: { url: string; init: RequestInit }[] = [];
  const out = async (url: string, init: RequestInit): Promise<Response> => { sent.push({ url, init }); return new Response("{}", { status: 200 }); };
  const alert = { key: "k", invoice_id: "AP-1", proposal_id: "P-1", amount: "1190.00", currency: "EUR", payee: PLANTED, why: PLANTED, due_date: "2026-12-20", link: "https://cloud.example/approve/P-1", test_money: true } as unknown as ApprovalAlert;
  const check = (what: string): void => {
    const m = sent.at(-1)!, text = left(`${JSON.stringify(m.init.headers)}\n${String(m.init.body)}`);
    for (const x of HELD) expect(text, `${what}: ${x}`).not.toContain(x);
  };

  it("an e-mail, a WhatsApp, Slack, Teams, ntfy and a plain message hold none of it, though the words were handed in whole", async () => {
    await resendEmail({ apiKey: "k", from: "Purser <a@example.com>" }, out).send({ to: "owner@example.com", subject: PLANTED, text: PLANTED, html: `<p>${PLANTED}</p><a href="${LINK}">Open</a>`, idempotencyKey: "i", tenant: "t_dlp00001" });
    check("e-mail");
    expect(String(sent.at(-1)!.init.body)).toContain(`href=\\"${LINK}\\"`);
    expect(String(sent.at(-1)!.init.body)).toContain("owner@example.com");
    const twilio = { accountSid: "AC1", authToken: "t", whatsappFrom: "+15550100" };
    await twilioWhatsApp(twilio as never, out).send("+31612345678", alert, "i"); check("whatsapp");
    for (const to of ["slack", "teams"] as const) { await chatNotifier(to, out).send("https://hooks.example.com/x", alert, "i"); check(to); }
    await ntfyNotifier(out).send("https://ntfy.example.com/topic", alert, "i"); check("ntfy");
    for (const channel of ["slack", "teams", "ntfy", "email", "whatsapp"] as const) {
      const n = sent.length;
      await sendPlain({ out, tenantId: "t_dlp00001", providers: { twilio: twilio as never, email: resendEmail({ apiKey: "k", from: "a@example.com" }, out) } }, channel, channel === "email" ? "o@example.com" : channel === "whatsapp" ? "+31612345678" : "https://hooks.example.com/x", { subject: PLANTED, text: PLANTED }, "i");
      expect(sent.length, channel).toBe(n + 1);
      check(`plain ${channel}`);
    }
  });
});

describe("the places that send", () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
  // A request out of the Worker with a body: not a page's own script (it calls the same origin), nor a route's description.
  // Also through a function of the file's own called `call` (books/xero.ts). A mail handed to Cloudflare's binding (mailOut.ts) too. Or one that hands the request function to a sender under src/ (logShip.ts).
  const SENDS = /\bfetch: fetchFn\b|\bbinding\.send\(\{|(?:\bout|\boutbound!?|\.fetch|\bfetcher|\bcall(?:<unknown>)?)\((?:[^;]{0,200}?)method: ?"(?:POST|PUT)"/s;
  it("are all named, each with how it is held, and none is named that is gone", () => {
    const found = files("cloud/src").map((f) => f.replaceAll("\\", "/")).filter((f) => SENDS.test(readFileSync(f, "utf8"))).sort();
    // The website's Worker reaches out through these only; a method of its own called fetch answers a request and is not one.
    const SITE_SENDS = /\bthis\.fetchImpl\(|\bfetchFn\(|\bdeps\.fetch\(|=> fetch\(|\bawait fetch\(|\bbinding\.send\(/;
    const site = files("worker/src").map((f) => f.replaceAll("\\", "/")).filter((f) => SITE_SENDS.test(readFileSync(f, "utf8"))).sort();
    expect(site.length).toBeGreaterThan(5);
    expect([...found, ...site].sort()).toEqual(Object.keys(OUTBOUND_SITES).sort());
    for (const [f, how] of Object.entries(OUTBOUND_SITES)) expect(how.length, f).toBeGreaterThan(6);
    // And one more in either would be seen.
    for (const [rule, code] of [[SENDS, 'await env.outbound!(url, { method: "POST" })'], [SENDS, 'res = await call("/Invoices", {\n method: "POST", body })'], [SITE_SENDS, "const r = await fetch(url)"], [SITE_SENDS, "get: (u, i) => fetch(u, i)"]] as const) expect(rule.test(code), code).toBe(true);
    expect(SITE_SENDS.test("async fetch(req: Request): Promise<Response> {")).toBe(false);
    for (const [f, how] of Object.entries(OUTBOUND_SITES)) if (how.startsWith("message")) expect(readFileSync(f, "utf8"), f).toMatch(/dlp(?:Text|Json)\("message", /);
  });
});

describe("an export's own check", () => {
  let c: TestCloud, t: TestTenant;
  beforeAll(async () => { c = testCloud(); t = await c.tenant("dlpexport", { bare: true }); });
  afterAll(() => c.close());
  it("names where a card or a credential leaves as recorded, by column and count, and never the value", async () => {
    const counts = new Map<string, DlpFinding>();
    for (const body of [`{"memo":"${CARD}"}`, `{"memo":"${CARD} ${KEY}"}`, "{}"]) dlpCount(counts, "invoices", { id: CARD, body_json: body, body_sha256: "4111111111111111".repeat(4), n: 1 });
    expect(dlpFindings(counts)).toEqual([{ table: "invoices", column: "body_json", kind: "card", rows: 2 }, { table: "invoices", column: "body_json", kind: "credential", rows: 1 }]);
    const db = new TenantDb(c.env.sql, t.id), at = c.clock.now.toISOString();
    await db.apply([db.insert("security_events", { id: "se_dlp2", at, kind: "test.note", actor: `card ${CARD}`, detail_json: JSON.stringify({ card: CARD }) })]);
    const made = await stageExport(c.env.sql, c.env.blobs, t.id, "test", c.clock.now);
    const manifest = new TextDecoder().decode((await c.env.blobs.get(`exports/${t.id}/${made.id}/manifest.json`))!);
    expect(JSON.parse(manifest).data_loss_check).toEqual([{ table: "security_events", column: "actor", kind: "card", rows: 1 }]);
    const said = (await db.select<{ detail_json: string }>("security_events", { kind: "export.staged" }))[0]!;
    expect(JSON.parse(said.detail_json).still_holds).toBe("security_events.actor: card (1)");
    expect(holdsNumber(manifest + said.detail_json, CARD)).toBe(false);
    // The whole export in one answer names the same column, and a record a hash covers leaves byte for byte.
    const one = await exportTenant(c.env.sql, t.id), check = one.data_loss_check as DlpFinding[];
    expect(check).toEqual(expect.arrayContaining([{ table: "security_events", column: "actor", kind: "card", rows: 1 }]));
    expect(holdsNumber(JSON.stringify(check), CARD)).toBe(false);
    expect((one.security_events as { actor: string }[]).some((e) => e.actor === `card ${CARD}`)).toBe(true);
  });
});
