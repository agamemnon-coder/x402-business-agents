// The notary world (./notaryWorld.ts) with partner notaries: independent organisations' notaries, run in-process with
// NOTARY_ROLE=partner (notary/src/partner.ts) on temporary data folders and reached through the same fake transport by
// URL (no socket, no network). Everything goes the real way, in the past (`registeredHoursAgo`, so a partner's cooling-
// off can have run out): version 1 of the notary policy (N1, N2, N3); each partner's minimal enrolment filed, signed
// with the CFO's passkey, handed to the partner and enrolled on its console (its receipt back); version 2 registering
// the partners, signed by the CFO, recorded on the owner notaries' consoles and adopted with all the receipts. Then
// real time: the CFO approves the EUR 240.00 invoice payment.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NotaryTransport } from "../../src/notary/client.js";
import { notaryEnrolmentBundle, partnerEnrolmentBundle, partnerEntryOf, proposeNotaryEnrolment, proposePartnerEnrolment, type Quorum } from "../../src/notary/enrolment.js";
import { adoptNotaryPolicy } from "../../src/notary/guard.js";
import type { PartnerReceipt, PartnersDoc } from "../../src/notary/partners.js";
import type { PolicyReceipt } from "../../src/notary/cosignature.js";
import { handler, type Answer } from "../../notary/src/http.js";
import { loadOrCreateKeys } from "../../notary/src/keys.js";
import { enrolOnConsole } from "../../notary/src/notarize.js";
import { PartnerStore, partnerEnrolOnConsole, type PartnerDeps } from "../../notary/src/partner.js";
import { NotaryStore } from "../../notary/src/store.js";
import { approveWith, COMPANY, notaryWorld, pinOf, URLS, type NotaryName } from "./notaryWorld.js";

/** A partner's notary, in-process, on its own data folder, serving the partner routes only. */
export function inProcessPartner(o: { now: () => Date }) {
  const dir = mkdtempSync(join(tmpdir(), "purser-partner-"));
  const { keys } = loadOrCreateKeys(dir);
  const partners = new PartnerStore(dir);
  const deps: PartnerDeps = { keys, partners, now: o.now, enrolDelayMs: 24 * 3_600_000 };
  const logs: Record<string, unknown>[] = [];
  const handle = handler({ keys, store: new NotaryStore(dir), now: o.now, enrolDelayMs: deps.enrolDelayMs }, { log: (l) => logs.push(l), role: "partner", partners });
  const calls: { path: string; body: string }[] = [];
  const transport: NotaryTransport = async (url, body) => {
    const path = new URL(url).pathname;
    calls.push({ path, body });
    const a: Answer = handle("POST", path, body, "purser-test");
    return { status: a.status, text: JSON.stringify(a.body) };
  };
  return { dir, keys, partners, deps, logs, handle, transport, calls };
}
export type InProcessPartner = ReturnType<typeof inProcessPartner>;

export const partnerUrl = (name: string) => `https://${name.toLowerCase()}.partner.test`;
const HOUR = 3_600_000;

export interface PartnerSpec { name: string; operator: string }

/**
 * `partners`: who runs each (default P1 by bank-a); `tier`: the partner tier (default above EUR 200.00, 1 distinct
 * operator of all of them: the EUR 240.00 invoice is in it, on top of the owner's tier B); `registeredHoursAgo`: when
 * version 2 registered them (default 96, past the 72-hour cooling-off).
 */
export async function partnerWorld(o: { partners?: PartnerSpec[]; tier?: { above: string; k: "1" | "2" | "3"; from?: string[] }; cooling?: string; registeredHoursAgo?: number } = {}) {
  const specs = o.partners ?? [{ name: "P1", operator: "bank-a" }];
  const ago = o.registeredHoursAgo ?? 96;
  const t0 = new Date(Date.now() - (ago + 2) * HOUR);
  const t1 = new Date(Date.now() - ago * HOUR);
  const w = await notaryWorld({ at: t0 });
  const tick = () => w.clock.at ?? new Date();
  const partners: Record<string, InProcessPartner> = {};
  for (const s of specs) partners[s.name] = inProcessPartner({ now: tick });
  w.clock.at = t1;

  // Each partner's minimal enrolment: filed, signed by the CFO, handed over, enrolled on the partner's console.
  const enrolments: Record<string, { terms: string; terms_sha256: string; assertions: unknown[] }> = {};
  const partnerReceipts: PartnerReceipt[] = [];
  for (const s of specs) {
    const p = partners[s.name]!;
    const filed = proposePartnerEnrolment(w.db, { partner: { name: s.name, key_id: p.keys.keyId }, version: "1", currency: "EUR", thresholds: [o.tier?.above ?? "200.00"], min_people: "1", max_window_hours: "24" }, t1);
    await approveWith(w.db, w.cfo, filed.proposal_id, t1);
    enrolments[s.name] = partnerEnrolmentBundle(w.db, filed.proposal_id);
    const r = partnerEnrolOnConsole(p.deps, enrolments[s.name], { replace: false });
    if (!r.ok) throw new Error(`${s.name} did not enrol the tenant: ${r.reason}`);
    partnerReceipts.push(r.receipt);
  }
  const section: PartnersDoc = {
    cooling_off_hours: o.cooling ?? "72",
    tiers: [{ above: o.tier?.above ?? "200.00", k: o.tier?.k ?? "1", from: o.tier?.from ?? specs.map((s) => s.name) }],
    notaries: specs.map((s) => partnerEntryOf(enrolments[s.name]!, { operator: s.operator, ...pinOf(partners[s.name]!.keys) })),
  };
  const v2 = await changePolicy(w, { ...w.base, partners: section }, "2", partnerReceipts, t1, Object.fromEntries(specs.map((s) => [s.name, partnerUrl(s.name)])));

  w.clock.at = null;
  await approveWith(w.db, w.cfo, w.proposalId);
  return { ...w, partners, enrolments, partnerReceipts, section, v2 };
}
export type PartnerWorld = Awaited<ReturnType<typeof partnerWorld>>;

type World = Awaited<ReturnType<typeof notaryWorld>>;

/** A policy change the real way: filed, signed by the CFO, recorded on the owner notaries' consoles, adopted. */
export async function changePolicy(w: World, quorum: Quorum, version: string, partnerReceipts: PartnerReceipt[], at: Date, urls: Record<string, string> = {}) {
  const filed = proposeNotaryEnrolment(w.db, { company: COMPANY, version, policy: { currency: "EUR", max_amount: "100000.00", min_people: "1", payees: [w.terms.beneficiary_id], max_window_hours: "24" }, quorum }, at);
  await approveWith(w.db, w.cfo, filed.proposal_id, at);
  const bundle = notaryEnrolmentBundle(w.db, filed.proposal_id);
  const receipts: (PolicyReceipt | PartnerReceipt)[] = [...partnerReceipts];
  for (const n of [w.notaries.N1, w.notaries.N2, w.notaries.N3]) {
    const r = enrolOnConsole({ ...n.deps, now: () => at }, bundle, { replace: true });
    if (!r.ok) throw new Error(`an owner notary did not record version ${version}: ${r.reason}`);
    receipts.push(r.receipt);
  }
  adoptNotaryPolicy(w.db, { terms: bundle.terms, assertions: bundle.assertions, receipts, urls }, "cli", at);
  return { bundle, receipts, proposalId: filed.proposal_id };
}

/** Routes each request to the owner notary or partner whose URL it names; one in `down` cannot be reached. */
export function routedAll(w: PartnerWorld, down: Set<string> = new Set()): NotaryTransport {
  return async (url, body) => {
    const owner = (Object.keys(URLS) as NotaryName[]).find((n) => url.startsWith(URLS[n]));
    const name = owner ?? Object.keys(w.partners).find((n) => url.startsWith(partnerUrl(n)));
    if (!name) throw new Error(`no notary at ${url}`);
    if (down.has(name)) throw new Error(`connect ECONNREFUSED (${name} is down)`);
    return owner ? w.notaries[owner].transport(url, body) : w.partners[name]!.transport(url, body);
  };
}
