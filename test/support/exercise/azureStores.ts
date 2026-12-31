// One part of the exercise (./exercise.ts): the server with Azure's stores beside it, and one of them away. The stores are the
// stand-ins of the other tests (../azureWorld.ts), a server on this machine; nothing of Azure's is asked.
import { resolve } from "node:path";
import { AzureWorld, LEASE } from "../azureWorld.js";
import { IDENTITY } from "../../fakes/azureVault.js";
import type { Checked } from "./check.js";
import type { Tally } from "./exercise.js";
import type { Firm } from "./firm.js";
import { pause, type Lane } from "./lane.js";

export interface Tools {
  lane(name: string, n: number, o: { env: Record<string, string>; preload: string[] }): Promise<{ l: Lane; firms: Firm[]; end(t: Tally): Promise<Checked> }>;
  tally(id: string, what: string): Tally;
  settle(firms: readonly Firm[], t: Tally, o?: { most?: number; byHand?: true }): Promise<void>;
  again(l: Lane, firms: readonly Firm[], t: Tally): Promise<void>;
  underWay(firms: readonly Firm[], t: Tally): Promise<unknown>;
}

const ROUNDS = 3;

export async function azureStores(x: Tools): Promise<void> {
  const w = await new AzureWorld().start();
  try {
    const { l, firms, end } = await x.lane("azure", 3, { env: { ...w.env, PURSER_LEASE_BLOB: LEASE, PURSER_LEASE_IDENTITY: IDENTITY }, preload: ["azureStandIn", "auditCopyHere"].map((f) => resolve(import.meta.dirname, `../${f}.cjs`)) });
    // The stores and the server have one clock.
    Object.defineProperty(w, "later", { get: () => l.ahead });

    const copy = x.tally("copy-silent", "the copy of the books outside the server says nothing: nothing may be paid until it answers, and a person presses again then");
    for (let i = 0; i < ROUNDS; i++) {
      const mine = firms.map((f) => ({ f, b: f.bill() })), before = l.taken().length;
      await Promise.all(mine.map(async ({ f, b }) => { await f.handIn(b); await f.propose(b); }));
      w.down.add("copy");
      await Promise.all(mine.map(({ f, b }) => f.approve(b)));
      copy.times++; copy.payments += mine.length;
      if (l.taken().length !== before) copy.odd.push(`${l.taken().length - before} payments went out while the copy said nothing`);
      for (const { b } of mine) if (!b.why) copy.odd.push(`${b.no} was not paid, and nobody was told why`);
      if ((await l.ask("/-/ready")).status !== 200) copy.odd.push("the server was not ready while only the copy was away");
      w.down.delete("copy");
      await x.settle(firms, copy, { most: 3_000, byHand: true });
    }

    const others = x.tally("stores-away", "the storage says nothing, and then the ledger of proofs: no payment waits for either");
    for (const store of ["storage", "ledger"] as const) {
      w.down.add(store);
      const before = l.taken().length;
      for (let i = 0; i < ROUNDS; i++) { await x.underWay(firms, others); others.times++; }
      if (l.taken().length - before !== ROUNDS * firms.length) others.odd.push(`with the ${store} away ${l.taken().length - before} of ${ROUNDS * firms.length} payments went out at once`);
      w.down.delete(store);
      await x.settle(firms, others);
    }

    const lease = x.tally("lease-silent", "the store that says which server may pay says nothing: the server stops by itself within a minute, and none starts until the store answers");
    {
      const first = l.at!, from = performance.now();
      w.leaseSilent = true;
      // Payments go on for as long as it may still believe that it has the lease.
      while (first.child.exitCode === null && performance.now() - from < 90_000) { await Promise.race([x.underWay(firms, lease), first.gone]); await pause(2_000); }
      const s = Math.round((performance.now() - from) / 1000);
      if (first.child.exitCode !== 1) lease.odd.push(`after ${s} s without its lease the server had ${first.child.exitCode === null ? "not ended" : `ended with ${first.child.exitCode}`}`);
      if (s > 60) lease.odd.push(`it went on for ${s} s, and the lease is over after 60`);
      if (await l.start().then(() => true, () => false)) lease.odd.push("another server started without the lease");
      w.leaseSilent = false; lease.times++;
      await x.again(l, firms, lease);
    }

    const vault = x.tally("vault-silent", "the vault with the server's keys says nothing: the server does not start until it answers");
    await x.underWay(firms, vault);
    await l.down();
    w.down.add("vault");
    if (await l.start().then(() => true, () => false)) vault.odd.push("it started without its keys");
    w.down.delete("vault"); vault.times++;
    await x.again(l, firms, vault);
    await end(vault);
    if (w.strange.length) vault.odd.push(`it called somewhere it should not: ${w.strange.slice(0, 3).join(", ")}`);
  } finally { await w.stop(); }
}
