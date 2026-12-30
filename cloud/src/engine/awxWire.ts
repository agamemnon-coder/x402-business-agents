// The two banks of a company's engine in Purser Cloud (14 Nov): the simulated bank it always had, and the Airwallex
// sandbox through the kit11 gateway (src/airwallex/gateway.ts), behind one routed rail (src/airwallex/routedRail.ts) and
// the Cloud's guard (./awxGuard.ts). Used by the Durable Object (./hostWorker.ts) and its Node twin (./node.ts).
// This file loads the engine's Airwallex adapters: only the engine's own modules import it.
import { audit } from "../../../src/audit/log.js";
import type { DB } from "../../../src/db/open.js";
import { railStop, type CreateKind } from "../../../src/policy/emergencyStop.js";
import { practiceAloneRequest } from "../../../src/policy/practiceAlone.js";
import { practiceRequest } from "../../../src/policy/practiceNow.js";
import { AirwallexRest } from "../../../src/airwallex/adapter.js";
import { AirwallexBatchRest } from "../../../src/airwallex/batchTransfers.js";
import type { Airwallex } from "../../../src/airwallex/client.js";
import { gatewayApi, type GatewayPort, type GatewayRequest } from "../../../src/airwallex/gateway.js";
import type { PaymentProof } from "../../../src/airwallex/gatewayProof.js";
import { AirwallexPayeeNameRest, type PayeeNameVerifier } from "../../../src/airwallex/payeeName.js";
import { RoutedRail, type ActGuard, type Rails3 } from "../../../src/airwallex/routedRail.js";
import { ActVerifier, type ActStore } from "../../../src/engine/awxActions.js";
import type { Rails } from "../../../src/executors/index.js";
import type { FiledRegister } from "./filedPayouts.js";
import type { FakeAirwallex } from "../../../src/redteam/airwallex.js";

/** Why a practice payment is not sent to Airwallex. */
export const PRACTICE_NOT_THERE = "a practice payment is paid by the made-up bank inside Purser only; nothing was sent to Airwallex";

/** A port for a deployment without the gateway: every call refused (the guard stops them before they get here). */
const noGateway: GatewayPort = { call: async () => ({ ok: false, status: 503, code: "no_gateway", trace_id: null, refused: "this deployment has no Airwallex gateway" }) };

/** What the rail asks right before a create: null lets it go, words stop it. */
export type AtRail = (what: CreateKind, ref: string, bank: "simulated" | "airwallex") => Promise<string | null>;

/** A create the rail held back, in the audit log as the emergency stop's own is; answers the words. */
export function heldAtRail(db: DB, what: CreateKind, ref: string, words: string, at = new Date()): string {
  audit(db, "awx-executor", "transfer.held_before_create", ref || null, { before: what, reason: words, request_id: ref, checked: "rail" }, at);
  return words;
}

/**
 * What the rail asks last, right before a create at either bank: whether the company is still open (`closed`, its words
 * from ./closedCompany.ts, written to the audit log as the emergency stop's are), then the CFO's emergency stop. A
 * practice payment signed to go out at once (src/policy/practiceNow.ts) never reaches Airwallex, whatever planned it.
 */
export function companyStop(db: DB, closed: () => Promise<string | null>, now: () => Date = () => new Date()): (what: CreateKind, ref: string, bank?: "simulated" | "airwallex") => Promise<string | null> {
  const stop = railStop(db, now);
  return async (what, ref, bank) => {
    const words = await closed() ?? (bank === "airwallex" && (practiceRequest(db, ref) || practiceAloneRequest(db, ref)) ? PRACTICE_NOT_THERE : null);
    if (!words) return stop(what, ref);
    return heldAtRail(db, what, ref, words, now());
  };
}

/**
 * `standIn`: local checks only (test/browser/awx-act.check.ts): an in-memory stand-in in Airwallex's place, so the
 * console can be walked on this machine with no network, without batches (paid line by line). Never set by the Worker.
 * `stop`: asked immediately before every create that moves money, at either bank (the company's emergency stop,
 * src/policy/emergencyStop.ts railStop, and whether the company is still open: companyStop below); a reason stops it, nothing sent.
 * `around`: what a host asks beside `stop`, before and after it (./auditCopied.ts); without it `stop` is asked alone.
 * `filed`: the files made for the company's own bank, kept outside its engine (./filedPayouts.ts); both routes ask it.
 * Its `over`: why no new file is made any more (a pilot past its last day), asked before each one.
 * `proof`: the signed terms and the signature a money call shows the gateway (./proofForGateway.ts).
 */
export function wireAirwallex(o: { bank: FakeAirwallex; store: ActStore; guard: ActGuard; port: GatewayPort | null; now?: () => Date; standIn?: { rail: Rails3; payees: PayeeNameVerifier }; stop?: (what: CreateKind, ref: string, bank: "simulated" | "airwallex") => string | null | Promise<string | null>; around?: (stop: AtRail) => AtRail; filed: FiledRegister; proof?: (r: GatewayRequest) => PaymentProof | null }): { routed: RoutedRail; rails: Rails; verifier: () => PayeeNameVerifier } {
  const now = o.now ?? (() => new Date());
  const api = gatewayApi(o.port ?? noGateway, undefined, o.proof) as unknown as Airwallex;
  const rest = o.standIn?.rail ?? new AirwallexRest(api);
  const { stop, around } = o;
  const routed = new RoutedRail(rest, o.bank as unknown as ConstructorParameters<typeof RoutedRail>[1], o.store, o.guard, o.standIn ? undefined : new AirwallexBatchRest(api),
    (what, why) => o.store.note({ at: now().toISOString(), ref: "", what, bank: "simulated", label: `${what} on the simulated bank: ${why}` }), stop && around ? around(async (...a) => stop(...a)) : stop);
  routed.outside = {
    ...o.filed,
    payeeAtAirwallex: (id) => routed.bankOfId("ben", id) === "airwallex",
    atAirwallex: (fn) => routed.within("airwallex", fn),
    findAtAirwallex: (id) => routed.findAtAirwallex(id),
  };
  const rails = { rail: routed, sim: routed, get batches() { return routed.batches; } } as Rails;
  const awxVerifier = o.standIn?.payees ?? (o.port ? new AirwallexPayeeNameRest(api) : null);
  const verifier = () => new ActVerifier(awxVerifier, o.guard, (why) => o.store.note({ at: now().toISOString(), ref: "", what: "bank check", bank: "simulated", label: `the payee's bank was not asked through Airwallex (${why}); the stand-in answered, labelled` }));
  return { routed, rails, verifier };
}
