// The question Azure Monitor asks each ledger (cloud/node-host/azure/monitor.ts stuckPayments), asked of the company's real
// engine on the real host: a payment the CFO signed, whose bank takes the call and never answers. The bank is a stand-in
// (test/support/nodeHostWorld.ts); test money only; no network.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { azureMonitor, type CompanyLedger } from "../cloud/node-host/azure/monitor.js";
import { NodeHost } from "../cloud/node-host/host.js";
import { localLease } from "../cloud/node-host/localLease.js";
import { CompanyStorage } from "../cloud/node-host/storage.js";
import { engineStubs } from "../cloud/src/engine/client.js";
import { d1Sql } from "../cloud/src/store.js";
import { CO, envOf, KeptBank, seedCloud, signedAndWaiting } from "./support/nodeHostWorld.js";

vi.mock("cloudflare:workers", () => import("../cloud/node-host/workers.js"));
vi.mock("pdfkit", async (orig) => ({ ...(await orig<object>()), registerStdFonts: (await import("../cloud/node-host/pdfkit.js")).registerStdFonts }));

const real = () => performance.timeOrigin + performance.now();
const dir = mkdtempSync(join(tmpdir(), "purser-monitor-host-"));
let host: NodeHost;
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-12-22T09:00:00Z")); });
afterAll(async () => { await host.stop(100); vi.useRealTimers(); vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true }); });

/** What the host is to answer with once this part is joined to it (../cloud/node-host/azure/monitor.ts CompanyLedger). */
const ledgers = (): CompanyLedger[] => [...(host as unknown as { companies: Map<string, { storage: CompanyStorage }> }).companies].map(([company, { storage }]) => ({ company, read: storage.open ? (q) => storage.sql.exec(q).toArray() : null }));

it("nothing while it waits or is just under way; a quarter of an hour later it is said, and asking changed nothing", async () => {
  const bank = new KeptBank(join(dir, "bank.json")), later = (ms: number) => { vi.setSystemTime(new Date(Date.now() + ms)); };
  host = await NodeHost.start({ dataDir: join(dir, "data"), create: true, prepare: seedCloud, lease: localLease(join(dir, "host.lease"), real), leaseOptions: { clock: { wall: real, steady: () => performance.now() } }, env: envOf(bank), alarmCheckMs: 10 });
  const { until } = await signedAndWaiting(engineStubs(host.namespace)(CO), later);
  const said: Record<string, unknown>[] = [];
  for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((l: unknown) => { try { said.push(JSON.parse(String(l)) as Record<string, unknown>); } catch { /* not a line of ours */ } });
  const look = async (): Promise<Record<string, unknown>[]> => {
    said.length = 0;
    await azureMonitor({ settings: { endpoint: "https://x1.ingest.monitor.azure.com", rule: `dcr-${"0".repeat(32)}`, identity: "i" }, token: { get: async () => "t", forget: () => undefined }, sql: d1Sql(host.db), ledgers, fetch: async () => new Response(null, { status: 204 }) }).round();
    return said.filter((l) => /^azure_monitor_payment/.test(String(l.event)));
  };
  expect(await look()).toEqual([]);

  // It takes the call and says nothing more.
  let at = false;
  bank.create = async (when) => { if (when === "before") { at = true; await new Promise(() => undefined); } };
  vi.setSystemTime(new Date(Date.parse(until) + 1_000));
  await vi.waitFor(() => { expect(at).toBe(true); }, { timeout: 30_000 });
  const row = () => ledgers()[0]!.read!("SELECT status, transfer_id, updated_at FROM transfers");
  const before = row(), request = (ledgers()[0]!.read!("SELECT request_id FROM transfers")[0] as { request_id: string }).request_id;
  expect(before).toEqual([{ status: "SUBMITTING", transfer_id: null, updated_at: expect.any(String) }]);
  expect(await look()).toEqual([]);
  later(16 * 60_000);
  expect(await look()).toEqual([expect.objectContaining({ level: "error", event: "azure_monitor_payment_stuck", company: CO, payment: request, payments: 1, minutes: 16 })]);
  expect(request).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  expect(row()).toEqual(before);
  expect(bank.fake.creates).toBe(0);
}, 120_000);
