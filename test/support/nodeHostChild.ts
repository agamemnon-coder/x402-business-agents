// A Node host in a process of its own, for test/node-host-money.test.ts, which kills it: it starts on the folder it is
// given, its alarm pays the signed payment, and at the bank it stands still, before the bank took the transfer in or
// after. With the bank "simulated" (the engine's own, kept in the company's ledger; what a sandbox without Airwallex pays
// on) it kills itself there instead: before that bank acts, or right after it wrote down what it did.
// Run with: node --import tsx --import ./cloud/node-host/register.ts test/support/nodeHostChild.ts <folder> <before|after> <now, ms> <airwallex|simulated>
import { writeSync } from "node:fs";
import { join } from "node:path";
import { NodeHost } from "../../cloud/node-host/host.js";
import { localLease } from "../../cloud/node-host/localLease.js";
import { CompanyStorage } from "../../cloud/node-host/storage.js";
import { FakeAirwallex } from "../../src/redteam/airwallex.js";
import { envOf, KeptBank } from "./nodeHostWorld.js";

const [dir, at, now, which] = process.argv.slice(2) as [string, "before" | "after", string, "airwallex" | "simulated"];
const real = Date.now;
const RealDate = Date, shift = Number(now) - real();
/** The test's date, running on. */
globalThis.Date = class extends RealDate {
  constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(real() + shift); }
  static override now(): number { return real() + shift; }
} as DateConstructor;

const bank = new KeptBank(join(dir, "bank.json"));
bank.create = async (when) => {
  if (when !== at) return;
  process.stdout.write("AT THE BANK\n");
  await new Promise(() => undefined);
};

const die = () => { writeSync(1, "AT THE BANK\n"); process.kill(process.pid, "SIGKILL"); };
if (which === "simulated") {
  let asked = false;
  const make = FakeAirwallex.prototype.createPayoutTransfer;
  FakeAirwallex.prototype.createPayoutTransfer = function (this: FakeAirwallex, ...a: Parameters<typeof make>) { if (at === "before") die(); asked = true; return make.apply(this, a); };
  const storage = CompanyStorage.prototype as unknown as { exec(query: string, bindings: unknown[]): unknown };
  const exec = storage.exec;
  storage.exec = function (query, bindings) {
    const out = exec.call(this, query, bindings);
    if (asked && bindings[0] === "bank" && query.startsWith("INSERT INTO do_state")) die();
    return out;
  };
}
void NodeHost.start({ dataDir: join(dir, "data"), lease: localLease(join(dir, "host.lease"), () => real()), leaseOptions: { ttlMs: 20_000, clock: { wall: () => real(), steady: () => performance.now() } }, env: envOf(which === "airwallex" ? bank : null) })
  .catch((e: unknown) => { console.error(e); process.exit(1); });
