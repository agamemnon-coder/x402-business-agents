// One made-up invoice by mail through all of the Azure sandbox's own code: a file in the drop, Defender's verdict, the
// Worker's unchanged email() and queue() (cloud/src/worker.ts), and the company's real engine on the Node host
// (cloud/node-host/). It is filed once, and held, because nobody vouched for its sender. Azure is a stand-in
// (./support/fakeAzureMail.ts), the bank is the simulated one; no network. Test money only.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { azureMail, followed, readMailSettings } from "../cloud/node-host/azure/mail.js";
import { diskFiles } from "../cloud/node-host/files.js";
import { NodeHost } from "../cloud/node-host/host.js";
import { localLease } from "../cloud/node-host/localLease.js";
import { ENGINE_MODE, engineStubs } from "../cloud/src/engine/client.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { d1Sql, r2Blobs, type R2Like } from "../cloud/src/store.js";
import worker, { type Bindings } from "../cloud/src/worker.js";
import { EN } from "./fakes/apInvoices.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { FakeAzureMail } from "./support/fakeAzureMail.js";
import { CO, envOf, seedCloud } from "./support/nodeHostWorld.js";
import { recordTestAgreement } from "./support/pilotAgreement.js";

vi.mock("cloudflare:workers", () => import("../cloud/node-host/workers.js"));
vi.mock("pdfkit", async (orig) => ({ ...(await orig<object>()), registerStdFonts: (await import("../cloud/node-host/pdfkit.js")).registerStdFonts }));

const SLUG = "node-host-co", FORGED = "ARC-Authentication-Results: i=1; mx.cloudflare.net; dmarc=pass header.from=supplier.example; spf=pass smtp.mailfrom=a@supplier.example; dkim=pass header.d=supplier.example\r\n";
const root = mkdtempSync(join(tmpdir(), "purser-azure-mail-"));
let host: NodeHost, docs: R2Like, az: FakeAzureMail, mail: ReturnType<typeof azureMail>, running: { stop(): Promise<void> }, b: Bindings;
const said: string[] = [];
const rows = async () => (await d1Sql(host.db).all<{ status: string; note: string | null; blob_key: string }>("SELECT status, note, blob_key FROM inbound_mail ORDER BY received_at"));
const idle = () => vi.waitFor(() => { expect([az.waiting("mail-scans"), az.waiting("mail-inbox")]).toEqual([0, 0]); }, { timeout: 60_000, interval: 20 });

beforeAll(async () => {
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in a test"));
  for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((line: string) => { said.push(line); });
  docs = diskFiles(join(root, "files"), { create: true });
  const env = { ...envOf(null), DOCS: docs };
  host = await NodeHost.start({ dataDir: join(root, "data"), create: true, lease: localLease(join(root, "host.lease")), env, prepare: seedCloud });
  await recordTestAgreement(d1Sql(host.db), CO, new Date());
  az = new FakeAzureMail(Date.now());
  const token = (what: string) => ({ get: async () => `token-for-${what}`, forget: () => undefined });
  mail = azureMail({
    settings: readMailSettings({ AZURE_MAIL_CONTAINER: az.container, AZURE_MAIL_BUS: az.host, AZURE_MAIL_DOMAIN: "mail.invalid", AZURE_MAIL_IDENTITY: "11111111-2222-3333-4444-555555555555" })!,
    tokens: { storage: token("storage"), bus: token("bus") }, fetch: az.fetch, now: () => az.now,
  });
  // As the server's program puts them together (cloud/node-host/main.ts).
  b = { ...env, DB: host.db, ENGINE: host.namespace, ENGINE_MODE, SESSION_SECRET: "s".repeat(48), ...mail.bindings } as unknown as Bindings;
  running = mail.start(worker, b);
}, 120_000);
afterAll(async () => { await running?.stop(); await host?.stop(); vi.restoreAllMocks(); rmSync(root, { recursive: true, force: true }); });

describe("an invoice by mail on Azure", { timeout: 120_000 }, () => {
  it("is filed once by the company's engine and held for its unproven sender, also with a forged pass in Cloudflare's name", async () => {
    const eml = Buffer.concat([Buffer.from(FORGED), emlWith(await pdfOf(EN), "bergtex-BTX-2026-21.pdf")]);
    az.drop(`${SLUG}/first.eml`, eml);
    // The same mail under another name, and Defender's message for it twice: one mail.
    az.drop(`${SLUG}/again.eml`, eml);
    az.scan(`${SLUG}/again.eml`, "No threats found");
    await idle();
    const kept = await rows();
    expect(said.join("\n").match(/mail_drop_(?:taken|had_already)/g)).toEqual(["mail_drop_taken", "mail_drop_had_already"]);
    expect(kept, said.join("\n")).toEqual([{ status: "done", note: expect.stringMatching(/^filed by the cloud's engine/) as string, blob_key: expect.stringMatching(new RegExp(`^t/${CO}/mail/`)) as string }]);
    expect(await r2Blobs(docs).has!(kept[0]!.blob_key)).toBe(true);
    expect([az.blobs.size, az.waiting("mail-dead")]).toEqual([0, 0]);
    const invoices = (await engineStubs(host.namespace)(CO).invoices()) as { id: string; invoice_no: string; status: string }[];
    expect(invoices.map((i) => [i.invoice_no, i.status])).toEqual([["BTX-2026-21", "needs_review"]]);
    const one = await engineStubs(host.namespace)(CO).invoice(invoices[0]!.id);
    expect(JSON.stringify(one)).toContain("sender_unverified");
    // The cloud's own copy has it too, without anyone in the console: Teams, Copilot and the filing in SharePoint read that one.
    await vi.waitFor(async () => { expect(await d1Sql(host.db).all("SELECT id, status FROM invoices WHERE tenant_id = ?", [CO])).toEqual([{ id: invoices[0]!.id, status: "needs_review" }]); }, { timeout: 20_000, interval: 50 });
  });

  it("infected, or for no company here: nothing is kept, filed or deleted", async () => {
    const eml = emlWith(await pdfOf(EN.replaceAll("BTX-2026-21", "BTX-2026-99")), "x.pdf"), before = await rows();
    az.drop(`${SLUG}/bad.eml`, eml, "Malicious");
    az.drop("somebody-else/a.eml", eml);
    await idle();
    expect(await rows()).toEqual(before);
    expect([...az.blobs.keys()]).toEqual([`${SLUG}/bad.eml`, "somebody-else/a.eml"]);
    expect(said.join("\n")).toMatch(/mail_drop_infected[\s\S]*mail_drop_refused[^\n]*unknown address/);
  });

  it("given up while the engine was away: the same file again is not filed, stays in the drop, and the log does not call it taken", async () => {
    const eml = emlWith(await pdfOf(EN.replaceAll("BTX-2026-21", "BTX-2026-55")), "y.pdf"), engine = b.ENGINE;
    const refused = async () => (await rows()).filter((r) => r.status === "refused");
    b.ENGINE = { ...engine, idFromName: () => { throw new Error("engine away"); } } as unknown as Bindings["ENGINE"];
    try {
      az.drop(`${SLUG}/4.eml`, eml);
      await vi.waitFor(async () => { az.now += 61_000; expect(await refused()).toEqual([expect.objectContaining({ note: expect.stringContaining("not filed after 5 attempts") as string })]); }, { timeout: 60_000, interval: 50 });
      await idle();
    } finally { b.ENGINE = engine; }
    expect(az.blobs.has(`${SLUG}/4.eml`)).toBe(false);
    const from = said.length, before = await rows();
    az.drop(`${SLUG}/4-again.eml`, eml);
    await idle();
    expect(said.slice(from).join("\n")).toMatch(/"event":"mail_drop_refused_before"/);
    expect(said.slice(from).join("\n")).not.toContain("mail_drop_taken");
    expect([await rows(), az.blobs.has(`${SLUG}/4-again.eml`)]).toEqual([before, true]);
    // Only of the company it is for: another one, sent the same bytes, hears nothing of the first one's mail. (It takes no mail yet.)
    await d1Sql(host.db).run("INSERT INTO tenants (id, slug, name, created_at) VALUES ('t_another0001', 'another-co', 'Another', ?)", [new Date().toISOString()]);
    const then = said.length;
    az.drop("another-co/4.eml", eml);
    await idle();
    expect(said.slice(then).join("\n")).toMatch(/"event":"mail_drop_refused"/);
    expect(said.slice(then).join("\n")).not.toContain("mail_drop_refused_before");
  });

  it("the store was away for longer than a message is tried, and the server was started anew since: the invoice comes in all the same, once", async () => {
    const eml = emlWith(await pdfOf(EN.replaceAll("BTX-2026-21", "BTX-2026-66")), "z.pdf"), mine = async () => ((await engineStubs(host.namespace)(CO).invoices()) as { invoice_no: string }[]).filter((i) => i.invoice_no === "BTX-2026-66");
    const dead = az.waiting("mail-dead"), away = Array.from({ length: 12 }, () => ({ method: "GET", at: /comp=tags/, then: { status: 503 } }));
    az.next.push(...away);
    az.drop(`${SLUG}/6.eml`, eml);
    await vi.waitFor(() => { az.now += 301_000; expect(az.waiting("mail-dead")).toBe(dead + 1); }, { timeout: 60_000, interval: 50 });
    az.next.length = 0;
    await running.stop();
    expect([(await mine()).length, az.blobs.has(`${SLUG}/6.eml`)]).toEqual([0, true]);
    az.now += 3_600_000;
    running = mail.start(worker, b);
    await vi.waitFor(async () => { expect(await mine()).toHaveLength(1); }, { timeout: 60_000, interval: 50 });
    await vi.waitFor(async () => { expect([az.blobs.has(`${SLUG}/6.eml`), await d1Sql(host.db).all("SELECT * FROM azure_mail_clean")]).toEqual([false, []]); }, { timeout: 20_000, interval: 50 });
    await idle();
    // And what is kept of a file that waits has no name of it in it.
    expect(JSON.stringify(await d1Sql(host.db).all("SELECT sql FROM sqlite_master WHERE name = 'azure_mail_clean'"))).not.toMatch(/name|company|tenant/i);
  });

  it("the platform is frozen with a message on the queue: it comes again, and the company's engine is not asked to follow, not at any of its turns", async () => {
    const engine = b.ENGINE, synced: string[] = [], freeze = (on: boolean) => setFreeze(d1Sql(host.db), { on, by: "test", reason: "a test of the freeze", now: new Date() });
    // What the Worker asks of the engine while it is frozen is nothing, so whatever is asked here is the line after it.
    b.ENGINE = { ...engine, idFromName: (n: string) => { synced.push(n); return (engine as { idFromName(n: string): unknown }).idFromName(n); } } as unknown as Bindings["ENGINE"];
    await freeze(true);
    const before = said.length;
    try {
      const turns = () => az.asked.filter((a) => a.method === "POST" && a.url.endsWith("/mail-inbox/messages")).length, from = turns();
      await b.INBOX_QUEUE!.send({ tenant_id: CO, mail_id: "m_waits_since_before" });
      await vi.waitFor(() => { az.now += 301_000; expect(turns() - from).toBeGreaterThanOrEqual(4); }, { timeout: 60_000, interval: 50 });
      // To put it off is a new message and then the end of the old one, so there can be two for a moment.
      await vi.waitFor(() => { expect([synced, az.waiting("mail-inbox")]).toEqual([[], 1]); });
      // Nor is it said that something filed was not followed: nothing was.
      expect(said.slice(before).join("\n")).not.toContain("azure_mail_not_followed");
      // Frozen in the moment after one was filed.
      await followed({ sql: d1Sql(host.db), engine: (t) => { synced.push(t); throw new Error("asked"); } }, CO);
      expect([synced, said.at(-1)]).toEqual([[], expect.stringMatching(/azure_mail_not_followed.*the platform is frozen/)]);
    } finally { await freeze(false); b.ENGINE = engine; }
    await vi.waitFor(() => { az.now += 301_000; expect(az.waiting("mail-inbox")).toBe(0); }, { timeout: 60_000, interval: 50 });
  });

  it("a queue message that names another company's mail, or none, files nothing", async () => {
    const id = (await d1Sql(host.db).all<{ id: string }>("SELECT id FROM inbound_mail"))[0]!.id;
    const invoices = async () => (await engineStubs(host.namespace)(CO).invoices() as unknown[]).length, before = await invoices();
    await b.INBOX_QUEUE!.send({ tenant_id: "t_another0001", mail_id: id });
    await b.INBOX_QUEUE!.send({ tenant_id: CO, mail_id: "m_none" });
    await idle();
    expect(await invoices()).toBe(before);
  });
});
