// The whole sandbox on Azure, on stand-ins: the server as it is deployed (cloud/node-host/main.ts, built, in a process of its own)
// with every part on, and an invoice's whole way through it. One comes from Outlook and one by the mail drop, both readers of Azure
// answer, a changed bank account is held, Teams tells and offers no way to approve, the owner's passkey pays once at the
// simulated bank, the proof is filed in SharePoint once, the security log goes out without personal data, and Copilot reads and
// cannot act. Then each service is taken away in turn, in the same server. Azure, Microsoft 365 and their clocks are stand-ins
// (./support/azureWorld.ts): what they answer is Microsoft's documentation. Made-up company and invoices, test money, no network.
import Database from "better-sqlite3";
import type { BuildOptions, Plugin } from "esbuild";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { COPILOT_TOOLS, MICROSOFT_RETURN } from "../cloud/node-host/azure/copilotSettings.js";
import { PRIVACY_NOTICE } from "../cloud/src/privacy.js";
import { parseApFallback } from "../src/ap/reading.js";
import { sha256Hex } from "../src/lib/terms.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ALL } from "./fakes/azure.js";
import { emlWith, pdfOf, scanPdf } from "./fakes/pdf.js";
import { AzureWorld, CHANNEL, SERVICES, type Service } from "./support/azureWorld.js";
import { boundProof, ORIGIN, RP, signIn, signInAssertion, stepUpHeaders, type TestCloud } from "./support/cloud.js";
import { ask as signInOf, consentOf, form, VERIFIER } from "./support/copilotDesk.js";
import type { Account } from "./support/fakeMicrosoft.js";
import { ANNA, wordsOf } from "./support/fakeTeams.js";
import { built, serve, type Ask, type Server } from "./support/nodeHttpHost.js";
import { testKyb } from "./support/pilotKyb.js";
import { workerdPeople } from "./support/workerdPeople.js";

// The readers may not be asked yet: no evaluation has measured them, and Microsoft's row in the register is not whole
// (src/azure/readers.ts). In this build alone both are said to be so, for these made-up models; test/node-host-azure-parts.test.ts
// has the server as it is today, which asks none.
const allowed: Plugin = {
  name: "readers-allowed-in-this-test",
  setup(b) {
    b.onLoad({ filter: /\/src\/azure\/evaluated\.ts$/ }, () => ({ loader: "ts", contents: `export const AZURE_EVALUATED: readonly string[] = ${JSON.stringify(ALL)};` }));
    b.onLoad({ filter: /\/src\/compliance\/recordedServices\.ts$/ }, ({ path }) => { const s = readFileSync(path, "utf8"), t = s.replace('"microsoft-azure": false', '"microsoft-azure": true'); if (s === t) throw new Error("the register's switch is written another way"); return { loader: "ts", contents: t }; });
  },
};
vi.mock("esbuild", async (real) => { const e = await real<typeof import("esbuild")>(); return { ...e, build: (o: BuildOptions) => e.build({ ...o, plugins: [allowed, ...(o.plugins ?? [])] }) }; });

const SLUG = "bakery-test", KNOWN = "DE89 3704 0044 0532 0130 00", ANOTHER = "DE44 5001 0517 5407 3249 31", OUTLOOK = "invoices@made-up.example";
const root = mkdtempSync(join(tmpdir(), "purser-azure-whole-")), data = join(root, "data"), w = new AzureWorld(), phone = new FakeAuthenticator();
const started: Server[] = [];
let app: string, adminKeys: string, at: Server, company: string, session: string, passkey: { pk: ReturnType<typeof softPasskey>; credential_id: string }, anna: Account, counter = 0, mails = 0;

const people = workerdPeople((method, path, o) => at.ask(path, { method, ...(o as Ask) }));
/** The helpers of the other tests ask a cloud; here the cloud is the server. */
const c = { req: async (method: string, path: string, o: Ask = {}) => at.ask(path, { method, ...o }) } as unknown as TestCloud;
const up = async (): Promise<Server> => { const s = await serve(app, data, { env: { ...w.env, ADMIN_KEYS: adminKeys, WORLD_AHEAD_MS: String(w.later) }, preload: [resolve("test/support/azureStandIn.cjs")] }); started.push(s); return s; };
const down = async (): Promise<number> => { const t = Date.now(); at.child.kill("SIGTERM"); expect(await at.gone, at.said.slice(-2_000)).toEqual({ code: 0, signal: null }); return Date.now() - t; };
const post = (path: string, body: unknown = {}, more: Ask = {}) => at.ask(path, { method: "POST", key: session, body, ...more });
const items = async (path: string) => (await at.ask(path, { key: session })).json.items as Record<string, unknown>[];
const until = async <T>(what: string, look: () => Promise<T | null | undefined | false> | T | null | undefined | false, ms = 60_000, every = 300): Promise<T> => {
  const by = Date.now() + ms;
  for (;;) {
    const got = await look();
    if (got) return got;
    if (Date.now() > by || at.child.exitCode !== null) throw new Error(`not in time: ${what}\n${at.said.split("\n").filter((l) => /"level":"(?:warn|error)"/.test(l)).slice(-25).join("\n")}`);
    await new Promise((ok) => setTimeout(ok, every));
  }
};
const day = (days: number) => new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const money = (cents: number) => (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 });
/** A supplier's invoice as it writes it: Bergtex, whom the company has on file with one account. */
const bill = (no: string, net: number, iban = KNOWN): string => `Bergtex Textil GmbH\nTextilweg 4, 72760 Reutlingen\nVAT ID: DE123456789\nINVOICE ${no}\nInvoice date: ${day(-1)}\nDue date: ${day(13)}\nSubtotal EUR ${money(net)}\nVAT 19% EUR ${money(net * 0.19)}\nTotal due EUR ${money(net * 1.19)}\nIBAN: ${iban}\nBIC: ${iban === KNOWN ? "COBADEFFXXX" : "INGDDEFFXXX"}\nPayment reference: ${no}`;
/** Each from a mailbox of its own: twenty a day are taken from one a company has not paid before (cloud/src/edge/newSenders.ts), and the others wait a day. */
const mail = (pdf: Buffer): Buffer => Buffer.from(emlWith(pdf, "invoice.pdf").toString("latin1").replace("accounts@supplier.example", `accounts@supplier-${++mails}.example`), "latin1");
const byOutlook = async (text: string) => { const raw = mail(await pdfOf(text)); anna.put({ id: `m${mails}`, receivedDateTime: new Date(w.now()).toISOString(), hasAttachments: true, raw: new Uint8Array(raw) }); };
const byDrop = async (pdf: Buffer) => { const raw = mail(pdf); w.az.now = w.now(); w.az.drop(`${SLUG}/mail-${mails}.eml`, raw); };
type Row = { id: string; invoice_no: string; status: string; read_by: string; findings: { code: string }[] };
const invoices = async (no: string) => (await items("/v1/engine/invoices")).filter((i) => i.invoice_no === no) as unknown as Row[];
const codes = async (id: string) => (await items("/v1/engine/invoices") as unknown as Row[]).find((i) => i.id === id)!.findings.map((f) => f.code);
type Proposal = { id: string; terms_sha256: string; challenge: string };
const approve = (p: Proposal, over = p.challenge) => post(`/v1/engine/proposals/${p.id}/approve`, { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: over, origin: ORIGIN, rpId: RP, counter: ++counter }) });
const proposed = async (id: string): Promise<Proposal> => { const r = await post(`/v1/engine/invoices/${id}/pay`); expect(r.status, r.text).toBe(200); return r.json.proposal as Proposal; };
/** A practice invoice that waits for its signature. One whose amount is nearly another's is held for that, and another is made. */
const practice = async (): Promise<Proposal> => {
  for (let i = 0; ; i++) {
    const g = await post("/v1/sandbox/generate", { pack: "mixed", n: 1, one: "small" });
    expect(g.status, g.text).toBe(201);
    const { id, status } = (g.json.filed as { invoice: { id: string; status: string } }[])[0]!.invoice;
    if (status !== "needs_review" || i > 8) return proposed(id);
  }
};
const paid = async () => (await items("/v1/payments")).filter((p) => p.status === "PAID").length;
/** "Look now" in the console. At most four a minute, and one that is refused counts too. */
const look = async () => { await until("a look at Microsoft 365", async () => (await post("/v1/m365/run")).status === 200, 100_000, 21_000); };
/** Microsoft says that something came into the folder; the function puts that on the queue, and it is given out at once. */
const notice = async () => { await w.subs.mail(w.subs.of(anna.oid)[0]!).catch(() => undefined); w.hurry(); };
const filed = () => anna.names().filter((n) => n.endsWith(".pdf"));

beforeAll(async () => {
  await w.start();
  ({ app } = await built(root));
  adminKeys = await people.adminKeys;
  const s = await serve(app, data, { env: w.env, preload: [resolve("test/support/azureStandIn.cjs")], args: ["init"], until: null });
  expect((await s.gone).code, s.said).toBe(0);
  at = await up();
  anna = w.ms.account("aaaaaaaa-0000-4000-8000-000000000001", OUTLOOK);
}, 180_000);
afterAll(() => { for (const s of started) s.child.kill("SIGKILL"); w.stop(); rmSync(root, { recursive: true, force: true }); });

describe("the whole of it", { timeout: 180_000 }, () => {
  it("starts with every part on, and says so", async () => {
    for (const e of ["vault_settings_opened", "copilot_on", "m365_on", "teams_on", "events_on"]) expect(at.events(e), e).toHaveLength(1);
    expect(at.said).not.toMatch(/azure_part_not_started|azure_readers_off/);
    await at.until("azure_monitor_beat");
    expect((await at.ask("/-/ready")).json).toEqual({ state: "ready" });
  });

  it("a made-up company is made, its owner signs in, and connects Outlook, SharePoint and Teams with their passkey", async () => {
    const made = await at.ask("/v1/admin/tenants", { method: "POST", ...(await people.admin()), body: { slug: SLUG, name: "Bakery Test", sandbox: true, pilot: true, kyb: testKyb("Bakery Test", new Date()), language: "en", owner: { display_name: "Olivia Made-Up" } } });
    expect(made.status, made.text).toBe(201);
    company = (made.json.tenant as { id: string }).id;
    const key = made.json.api_key as string, owner = (made.json.owner as { id: string }).id, pk = softPasskey(), xy = (h: string) => Buffer.from(h.slice(2), "hex").toString("base64url");
    passkey = { pk, credential_id: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url") };
    const e = (await at.ask(`/v1/users/${owner}/enrolment`, { method: "POST", key })).json;
    expect((await at.ask("/v1/auth/enrol", { method: "POST", body: { privacy_notice: PRIVACY_NOTICE.version, tenant: SLUG, enrolment_id: e.enrolment_id, token: e.token, credential_id: passkey.credential_id, x: xy(pk.key.qx), y: xy(pk.key.qy), assertion: signInAssertion(passkey, e.token as string) } })).status).toBe(201);
    session = await signIn(c, SLUG, passkey);
    const start = await post("/v1/engine/passkey/start");
    expect((await post("/v1/engine/passkey/finish", { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) })).status).toBe(200);

    const step = await stepUpHeaders(c, session, passkey), link = "https://made-up.sharepoint.com/sites/Finance/Shared%20Documents/Forms/AllItems.aspx?id=%2Fsites%2FFinance%2FShared%20Documents%2FPaid&viewid=1";
    const go = await post("/v1/m365/connect", { parts: ["mail", "sharepoint"] }, { headers: step });
    expect(go.status, go.text).toBe(200);
    expect((await post("/v1/m365/finish", w.ms.allow(go.json.url as string, anna))).status).toBe(201);
    expect((await post("/v1/m365/mail", { folder_id: "f-invoices" }, { headers: step })).status).toBe(200);
    expect((await post("/v1/m365/files", { to: "sharepoint", link }, { headers: step })).status).toBe(200);
    const tie = await post("/v1/teams/tie", {}, { headers: step });
    expect((await post("/v1/teams/finish", w.tm.allow(tie.json.url as string))).status).toBe(201);
    // Every approval is confirmed on a channel outside the page, or its payment is held: here the company's own channel in Teams.
    expect((await post("/v1/alerts/targets", { channel: "teams", target: CHANNEL }, { headers: step })).status).toBe(201);
    const on = await post("/v1/teams/notices", { on: true, quiet_from: "00:00", quiet_to: "00:00", summary_at: null }, { headers: step });
    expect(on.json.notices, on.text).toMatchObject({ on: true, trouble: null });
  });

  let outlook: Row;
  it("an invoice comes from Outlook, on Microsoft's word that something came: once, read by Azure OpenAI, and held for its unproven sender", async () => {
    const sub = await until("a subscription at Microsoft", () => w.subs.of(anna.oid)[0]);
    await byOutlook(bill("BTX-2026-301", 20_000));
    expect((await w.subs.mail(sub)).status).toBe(202);
    // The message waits half a minute for others about the same mailbox; that wait is not waited for here.
    w.hurry();
    [outlook] = await until("the invoice from Outlook", async () => { const all = await invoices("BTX-2026-301"); return all.length ? all : null; }) as [Row];
    expect(outlook).toMatchObject({ status: "needs_review", read_by: expect.stringMatching(/^azure:/) as string });
    expect(await codes(outlook.id)).toContain("sender_unverified");
    expect(w.asked.openai).toBeGreaterThan(0);
  });

  it("a scan comes by the mail drop: Azure OpenAI reads it, Document Intelligence reads it once more, and it is held", async () => {
    const text = bill("BTX-2026-302", 30_000);
    w.scan = { reading: parseApFallback(text), text };
    await byDrop(await scanPdf(210));
    const [scan] = await until("the scan", async () => { const all = await invoices("BTX-2026-302"); return all.length ? all : null; }) as [Row];
    expect(scan.status).toBe("needs_review");
    expect(w.asked.documents).toBeGreaterThanOrEqual(3);
    expect(await codes(scan.id)).toEqual(expect.arrayContaining(["sender_unverified", "read_from_scan"]));
    expect(await codes(scan.id)).not.toContain("ai_unavailable");
    await until("an empty drop", () => w.az.blobs.size === 0);
  });

  it("the same supplier with another bank account: stopped, and no look of a person clears it", async () => {
    await byDrop(await pdfOf(bill("BTX-2026-303", 40_000, ANOTHER)));
    const [changed] = await until("the forged one", async () => { const all = await invoices("BTX-2026-303"); return all.length ? all : null; }) as [Row];
    expect(changed).toMatchObject({ status: "blocked", findings: expect.arrayContaining([expect.objectContaining({ code: "possible_fraud", level: "block", message: expect.stringContaining("asks for IBAN ...4931 (DE); on file: IBAN ...3000") as string })]) as unknown });
    expect((await post(`/v1/engine/invoices/${changed.id}/pay`)).status).toBeGreaterThanOrEqual(400);
    await expect(boundProof(c, session, passkey, { action: "clear_hold", target: changed.id, text: "Looks fine to me" })).rejects.toThrow(/^confirmation/);
    expect(await paid()).toBe(0);
  });

  it("Teams tells of it, and nothing in a message approves, pays or carries a key: one link to Purser, where the passkey is asked", async () => {
    const told = await until("a message that it was stopped", () => w.tm.there(ANNA).find((m) => wordsOf(m).includes("Bergtex") && /account/i.test(wordsOf(m)) && /476/.test(wordsOf(m))));
    expect(told.activity.attachments).toHaveLength(1);
    for (const m of w.tm.messages) {
      const body = JSON.stringify(m.activity);
      expect(body).not.toMatch(/Action\.(?:Submit|Execute|ShowCard|Http)|Input\.|msteams|[?&](?:code|key|token|approve)=/i);
      for (const a of m.activity.attachments[0]!.content.actions) expect([a.type, new URL(a.url).origin]).toEqual(["Action.OpenUrl", ORIGIN]);
    }
    for (const body of w.channel) {
      expect(body).not.toMatch(/Action\.(?:Submit|Execute|ShowCard|Http)|Input\./);
      for (const m of body.matchAll(/"url":"([^"]+)"/g)) expect(new URL(m[1]!).origin).toBe(ORIGIN);
    }
    // And there is no way in for an answer from Teams.
    for (const p of ["/v1/teams/messages", "/api/messages"]) expect((await at.ask(p, { method: "POST", body: { type: "message", text: "approve" } })).status, p).toBeGreaterThanOrEqual(404);
  });

  let agent: string;
  const rpc = async (method: string, params: Record<string, unknown> = {}) => (await at.ask("/mcp", { method: "POST", key: agent, headers: { "mcp-protocol-version": "2025-06-18" }, body: { jsonrpc: "2.0", id: 1, method, params } })).json;
  it("Copilot reads how it stands and can do nothing about it, also with a token that may propose", async () => {
    const token = (await post("/v1/claude/connectors", { name: "Copilot", propose: true })).json.token as string;
    const client = (await at.ask("/oauth/register", { method: "POST", body: { client_name: "Purser in Microsoft 365", redirect_uris: [MICROSOFT_RETURN] } })).json.client_id as string;
    const page = await at.ask(`/oauth/authorize?${form(signInOf(client))}`), send = (path: string, body: string) => at.ask(path, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded", origin: "null" } });
    const back = await send("/oauth/authorize", form({ ...signInOf(client), consent: consentOf(page.text), act: "connect", token }));
    agent = (await send("/oauth/token", form({ grant_type: "authorization_code", client_id: client, redirect_uri: MICROSOFT_RETURN, code: new URL(String(back.headers.location)).searchParams.get("code")!, code_verifier: VERIFIER }))).json.access_token as string;
    expect(((await rpc("tools/list")).result as { tools: { name: string }[] }).tools.map((t) => t.name).sort()).toEqual([...COPILOT_TOOLS].sort());
    expect(JSON.stringify(await rpc("tools/call", { name: "get_invoice", arguments: { id: outlook.id } }))).toContain("BTX-2026-301");
    for (const name of ["propose_invoice_payment", "approve_payment", "route_money_out"]) expect(await rpc("tools/call", { name, arguments: { invoice_id: outlook.id } }), name).toMatchObject({ error: {} });
    expect(await items("/v1/payments")).toEqual([]);
  });

  it("a person looked and carries on; without the right signature nothing is paid; with it, once", async () => {
    const note = "Called Bergtex on the number in our contract file", clear = await post(`/v1/engine/invoices/${outlook.id}/hold-cleared`, { note, ...(await boundProof(c, session, passkey, { action: "clear_hold", target: outlook.id, text: note })) });
    expect(clear.status, clear.text).toBe(200);
    const p = await proposed(outlook.id);
    expect(await items("/v1/payments")).toEqual([]);
    expect((await approve(p, challengeFor(sha256Hex("other terms")))).json).toMatchObject({ status: "refused" });
    expect(await items("/v1/payments")).toEqual([]);
    const yes = await approve(p);
    expect(yes.json, yes.text).toMatchObject({ status: "approved", settled: null });
    // Ten minutes in which it can still be cancelled. The server is stopped in the middle of them and started after them: it goes out then, by itself.
    expect(await items("/v1/payments")).toEqual([]);
    await until("the confirmation in the channel", () => w.channel.some((b) => b.includes("You approved EUR 238.00")));
    await down();
    w.later = 11 * 60_000;
    at = await up();
    await until("the payment", async () => await paid() === 1);
    expect((await approve(p)).json.status).not.toBe("approved");
    expect(await paid()).toBe(1);
  });

  it("the paid invoice and its proof are filed in SharePoint, once; the held ones are not; and Teams says it was paid", async () => {
    await look();
    expect(filed()).toEqual([expect.stringMatching(new RegExp(`BTX-2026-301 ${outlook.id} proof\\.pdf$`)), expect.stringMatching(new RegExp(`BTX-2026-301 ${outlook.id}\\.pdf$`))]);
    const files = anna.files.length;
    await look();
    expect(anna.files.length).toBe(files);
    await until("a message that it was paid", () => w.tm.there(ANNA).find((m) => /^Paid\n/.test(wordsOf(m)) && /238/.test(wordsOf(m))));
  });

  it("the security log is at Azure without a name, an address, an account number or a key in it", async () => {
    await until("the rows of what was done", () => w.rows.some((r) => r.Event !== null && JSON.stringify(r).includes("access.change")) && w.rows.length > 5);
    const all = JSON.stringify(w.rows);
    expect(all).toContain(company);
    for (const x of [OUTLOOK, "Olivia", "Bergtex", KNOWN, KNOWN.replaceAll(" ", ""), ANOTHER.replaceAll(" ", ""), "anna@", session, agent, "a-made-up-client-secret", ...Object.values(w.env).filter((v) => v.length > 40)]) expect(all, x.slice(0, 20)).not.toContain(x);
    expect(all).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.(?!0\/)\d{1,3}\b/);
    // Nor in what the server itself wrote, which the platform sends there.
    for (const x of [OUTLOOK, "Olivia", KNOWN.replaceAll(" ", ""), session, agent, "a-made-up-client-secret"]) expect(at.said, x.slice(0, 20)).not.toContain(x);
  });

  it("stops within the time the platform gives, and after it nothing is there twice", async () => {
    expect(await down()).toBeLessThan(25_000);
    expect(w.strange, "it called somewhere it should not").toEqual([]);
    at = await up();
    await look();
    for (const no of ["BTX-2026-301", "BTX-2026-302", "BTX-2026-303"]) expect(await invoices(no), no).toHaveLength(1);
    expect([await paid(), filed().length]).toEqual([1, 2]);
  });
});

describe("one of them away at a time, in one server", { timeout: 240_000 }, () => {
  let n = 0;
  it.each(SERVICES.map((s) => [s] as const))("%s: the server stays up, a signed payment goes out once, an unsigned one does not, and no invoice is lost", async (s: Service) => {
    // One that waits for its signature, made while everything is there.
    const signed = await practice(), before = await paid(), beats = at.events("azure_monitor_beat").length, no = [`BTX-2026-4${n}1`, `BTX-2026-4${n}2`], sub = w.subs.of(anna.oid)[0]!;
    n++;
    w.down.add(s);
    const asked = w.asked[s];
    try {
      await byOutlook(bill(no[0]!, 11_000 + n * 100));
      await byDrop(await pdfOf(bill(no[1]!, 13_000 + n * 100)));
      // What asks these two is not due for hours or days: Microsoft takes the token no more, and wants the subscription renewed.
      if (s === "entra") w.ms.access.clear();
      if (s === "notices") await w.subs.life(sub, "reauthorizationRequired");
      await notice();
      // Long enough for every part to have met it: their minutes are seconds here.
      await new Promise((ok) => setTimeout(ok, 6_000));
      // It is there, the money is there, and nobody signed: it stays. Nor does it go on a request without a signature.
      expect((await post(`/v1/engine/proposals/${signed.id}/approve`, { terms_sha256: signed.terms_sha256 })).status).toBeGreaterThanOrEqual(400);
      // Over other terms too; twice in all, since after a few of those Purser wants the person's face again before anything else.
      if (n <= 2) expect((await approve(signed, challengeFor(sha256Hex("other terms")))).json).toMatchObject({ status: "refused" });
      expect(await paid()).toBe(before);
      expect((await approve(signed)).json).toMatchObject({ status: "approved" });
      await until("the payment", async () => await paid() === before + 1);
      expect((await at.ask("/-/ready")).json).toEqual({ state: "ready" });
      expect((await at.ask("/v1/health")).json).toMatchObject({ ok: true });
      expect(at.events("azure_monitor_beat").length).toBeGreaterThan(beats);
      // The vault is asked at a start alone. Every other one was asked, and did not answer.
      if (s === "vault") expect(w.asked[s]).toBe(asked); else if (s !== "documents") expect(w.asked[s], `nothing asked ${s}`).toBeGreaterThan(asked);
    } finally { w.down.delete(s); }
    // Back again: what waited is there, each once, also what a reader could not read.
    await until(`both invoices, after ${s}`, async () => {
      await notice();
      return (await invoices(no[0]!)).length > 0 && (await invoices(no[1]!)).length > 0;
    }, 150_000, 2_000);
    for (const x of no) { const [i, ...more] = await invoices(x); expect([x, more.length, i!.status]).toEqual([x, 0, "needs_review"]); }
    expect((await approve(signed)).json.status).not.toBe("approved");
    expect(await paid()).toBe(before + 1);
    expect(at.child.exitCode).toBeNull();
  });

  it("at the end: each payment once at the bank, each mail once, each file once, and nothing of it held up the stop", async () => {
    const all = await items("/v1/engine/invoices"), done = await paid();
    expect(new Set(all.map((i) => i.invoice_no)).size).toBe(all.length);
    await until("every paid one filed", async () => { if (filed().length >= done * 2) return true; await notice(); return false; }, 90_000, 3_000);
    expect(filed()).toHaveLength(done * 2);
    expect(await down()).toBeLessThan(25_000);
    const db = new Database(join(data, "ledgers/companies", `${company}.sqlite`), { readonly: true });
    const bank = (JSON.parse((db.prepare("SELECT value FROM do_state WHERE key = 'bank'").get() as { value: string }).value) as { transfers: { requestId: string }[] }).transfers.map((t) => t.requestId);
    const payouts = db.prepare("SELECT status, request_id FROM transfers").all() as { status: string; request_id: string }[];
    db.close();
    expect(payouts.map((p) => p.status)).toEqual(Array.from({ length: done }, () => "PAID"));
    expect([...bank].sort()).toEqual(payouts.map((p) => p.request_id).sort());
    expect(new Set(bank).size).toBe(1 + SERVICES.length);
    expect(w.az.waiting("mail-dead")).toBe(0);
    expect(w.strange).toEqual([]);
  });
});
