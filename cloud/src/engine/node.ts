// The engine for tests and local runs: one engine host (src/engine/host.ts) per company in this process, each over
// its own better-sqlite3 ledger in memory, with its documents and its stand-in bank (test money) in memory too. What
// leaves the process is what the cloud holds: the archive goes into the document store under t/<tenant>/vault/, and
// the read model is fed through the cloud's own applySync (cloud/src/engine/target.ts). Stopping the process forgets
// every ledger; the Durable Object (one per company, on its own SQLite) is what keeps one.
//
// This file loads the whole engine. The Worker's entry point never imports it (test/cloud-engine.test.ts holds that).
import { EUR_FLOOR_CENTS, TRY_ALONE_LIMIT, TRY_FX_QUOTE_MAX_MARKUP_BPS } from "../../../src/config/policy.js";
import { PRACTICE_FREE_CENTS } from "../../../src/config/practice.js";
import { CLOUD_COMPANY_DEFAULTS, companyDefaultsFor, isDemoCompany, TRIAL_DEFAULTS, type CompanyDefaults } from "../../../src/policy/companyDefaults.js";
import { useDocStore, type DocStore } from "../../../src/ap/docStore.js";
import { useLedgerTenant } from "../../../src/audit/ledgerTenant.js";
import { openDb, type DB } from "../../../src/db/open.js";
import { ledgerSealed } from "../../../src/db/sealedCount.js";
import type { Asker } from "../../../src/ap/read.js";
import { EngineHost, parserOnly } from "../../../src/engine/host.js";
import { bankToText, standInBank } from "../../../src/engine/standInBank.js";
import type { Blobs, Sql } from "../store.js";
import { TenantDb } from "../tenant.js";
import type { EngineApi } from "./api.js";
import type { ProposeVia } from "../../../src/engine/requestedBy.js";
import { SAMPLES } from "./samples.gen.js";
import { afterProposal, type EngineTold } from "./events.js";
import { readModel, type ReadModel } from "./readModel.js";
import { blobVault } from "./vaultR2.js";
import { rpAllowed } from "../hostOrigin.js";
import { airwallexActions, memoryActStore } from "../../../src/engine/awxActions.js";
import type { GatewayPort } from "../../../src/airwallex/gateway.js";
import { supplierBank, type Rails3 } from "../../../src/airwallex/routedRail.js";
import type { PayeeNameVerifier } from "../../../src/airwallex/payeeName.js";
import { cloudGuard } from "./awxGuard.js";
import { companyStop, wireAirwallex } from "./awxWire.js";
import { logEvent } from "../log.js";
import { acceptedOnly, companyKeyKept } from "./companyKeyKept.js";
import type { HeldAtOpen, OtherLedger } from "./heldAtOpen.js";
import { filedRegister } from "./filedPayouts.js";
import { recordAlarm } from "../gatewayRecord.js";
import { proofForGateway, tellKeys, gatewayWithRecord } from "./proofForGateway.js";
import { closedWords, refuseWhenClosed } from "./closedCompany.js";
import { pilotOver } from "../pilotWindow.js";
import { askedBefore, otherDeciders } from "../deciders.js";
import { withLiveFx, type FxQuoteNote, type LiveFxSource } from "./liveFx.js";
import { sandboxPayout, simulatePayout, withAlonePayout, type PayoutSource } from "./livePayout.js";
import { halted } from "../../../src/policy/rules.js";
import { useGatewayAloneCap } from "../../../src/policy/aloneCap.js";
import { approvalLogAnswer } from "../../../src/approvallog/log.js";
import { keyLogAnswer } from "../../../src/keylog/log.js";
import { companyKeyLog, keyLogging, type CompanyKeyLog } from "../keylog/setup.js";
import { bothLogs, companyApprovalLog } from "../approvallog/setup.js";
import { reapplyKeptRevocations, revocationMirroring } from "../keylog/revocations.js";
import { frozenForRows, reapplyKeptFreezes } from "./freezesKept.js";
import { reapplyKeptPayouts } from "./payoutsKept.js";
import { keptSelfPay } from "./selfPayKept.js";
import { reapplyKeptStops, stopMirroring, type StopsKnown } from "./stopsKept.js";
import { endMirroring, reapplyKeptEnds, type EndedKnown } from "./approvalsKept.js";
import type { OwnerNoticeEnv } from "../ownerNotice.js";
import { notaryGenesisFor } from "../../../src/notary/policyChain.js";
import { isTestIban } from "../../../src/config/testIbans.js";
import { companyMode } from "../pilot.js";
import { cloudKeyModels } from "./keyModelsLoad.js";
import { cloudSanctionsList, withSanctionsList } from "./sanctionsLoad.js";
import { pilotFiveEngineOptions } from "../try/pilotFiveCompany.js";
import { openableCompany } from "./openable.js";

export interface NodeEngineEnv {
  sql: Sql;
  blobs: Blobs;
  /** The notary policies' genesis pins per company, as the Worker's PURSER_NOTARY_GENESIS_BY_TENANT (JSON); absent: none. */
  notaryGenesisByTenant?: string;
  /** A real company's starting policy (src/policy/companyDefaults.ts); absent: Purser Cloud's secure defaults. Tests set their own, labelled. */
  companyDefaults?: CompanyDefaults;
  /** The approval passkey's relying party: the cloud's own host and origin. */
  rpId: string;
  origin: string;
  /** The model that reads the invoices (tests); absent: Purser's own parser. */
  reader?: (db: DB) => Asker;
  /** The cloud's clock, for what the read model stamps; the engine itself runs on the real clock, as its executor does. */
  now?: () => Date;
  /** The Airwallex gateway (tests hand in a fake one); absent: every action runs on the simulated bank, labelled. */
  awxGateway?: GatewayPort;
  /** Local checks only: an in-memory stand-in in Airwallex's place (see ./awxWire.ts). */
  awxStandIn?: { rail: Rails3; payees: PayeeNameVerifier };
  /**
   * /try's live FX quote (./liveFx.ts), as purser-try has it through its AWX_FX binding for its test companies; here,
   * when handed in (tests and local checks, with a stand-in source), for every company of this process.
   */
  liveFx?: { source: LiveFxSource; allowed: () => Promise<boolean> };
  /** /try's sandbox payout (./livePayout.ts), the same way: a stand-in source in tests and local checks. */
  livePayout?: { source: PayoutSource; allowed: () => Promise<boolean> };
  /** Tests only: told each company's ledger once its engine has started, to lay down records no route makes (a filed bank file). */
  onLedger?: (tenantId: string, db: DB) => void;
  /** Tests only: the ledger a company's engine opens on (a restored copy), instead of a fresh one in memory. */
  ledgerFor?: (tenantId: string) => DB | null;
  /** Tests only, with ledgerFor: the documents that copy reads, instead of none. */
  docsFor?: (tenantId: string) => DocStore;
  /** How the company's webhook, alerts and chat hooks are reached for the engine's own events (./events.ts), as in the Durable Object. Absent: none is raised. */
  told?: EngineTold;
  /** How owners are told that the engine's feed is refused (./feedAlarm.ts), as the Durable Object tells them; absent: as keyLog.notice, or in the console only. */
  notice?: Omit<OwnerNoticeEnv, "sql">;
  /**
   * The key log's secret (the Worker's PURSER_CLOUD_CHECKPOINT_KEY; ../keylog/setup.ts), and how owners are told: each
   * company's approver-key log is on, as in the Durable Object. Absent: off, as before.
   */
  keyLog?: { secret: string; notice?: Omit<OwnerNoticeEnv, "sql"> };
  /**
   * The sanctions list from the cloud's database, checked before every action, as the Durable Object always does
   * (./sanctionsLoad.ts; none uploaded: missing, payments above the limit to pay alone held). Absent: the list this
   * process has installed (a test's own fixture, or none), as the engine's Node tests run.
   */
  sanctionsFromCloud?: boolean;
  /** The list of unsafe kinds of approval key from the cloud's database, before every action, as the Durable Object always does (./keyModelsLoad.ts). Absent: none. */
  keyModelsFromCloud?: boolean;
}

/** A ledger's documents in memory: no file is written anywhere. */
function memoryDocs(): DocStore {
  const kept = new Map<string, Buffer>();
  return {
    put: (sha, bytes) => { if (!kept.has(`mem:${sha}`)) kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; },
    get: (path) => { const b = kept.get(path); if (!b) throw new Error(`no document at ${path}`); return b; },
    drop: (path) => { kept.delete(path); },
  };
}

/** trial: a trial company (../try/pilotFiveCompany.ts): no Airwallex sandbox transfer of its payments (the simulated bank alone). */
interface Engine { db: DB; host: EngineHost; books: ReadModel; acts: ReturnType<typeof airwallexActions>; fxNote: (terms: unknown) => FxQuoteNote | null; payoutNotes: Map<string, string>; keyLog: CompanyKeyLog | null; revocations: Set<string>; held: HeldAtOpen | null; stops: StopsKnown; ended: EndedKnown; otherLedger: OtherLedger; trial: boolean; keyModels: { ensure(): Promise<void> } | null }

/** The company's engine, made on first use: its name and language are read once, and the treasury's test money is seeded. */
async function start(env: NodeEngineEnv, tenantId: string): Promise<Engine> {
  const tenant = new TenantDb(env.sql, tenantId);
  // A closed company, or a test company past its time or swept, opens no engine (./openable.ts; money-path re-review M3).
  const company = await openableCompany(env.sql, tenantId, env.now ? env.now() : new Date());
  const db = env.ledgerFor?.(tenantId) ?? openDb(":memory:");
  // P14-002, as in the Durable Object: every audit row from here on names this company.
  useLedgerTenant(db, tenantId);
  useDocStore(db, env.docsFor?.(tenantId) ?? memoryDocs());
  // A sandbox company (../pilot.ts): test IBANs only, and its test euros, as in the Durable Object (./hostWorker.ts).
  const sandbox = (await companyMode(env.sql, tenantId))?.sandbox ? { ibanAllowed: isTestIban, freeEurCents: PRACTICE_FREE_CENTS } : undefined;
  const kept = { text: null as string | null };
  const bank = standInBank({ load: () => kept.text, save: (text) => { kept.text = text; } }, sandbox && EUR_FLOOR_CENTS + PRACTICE_FREE_CENTS);
  const books = readModel({ tenant, blobs: env.blobs, now: env.now ?? (() => new Date()), sql: env.sql, notice: env.notice ?? env.keyLog?.notice, accepted: () => accepted(), told: env.told });
  const notes = new Map<string, string>();
  const fx = env.liveFx
    ? withLiveFx(bank, { company: tenantId, source: env.liveFx.source, allowed: env.liveFx.allowed, db, keep: { get: (id) => notes.get(id) ?? null, set: (id, n) => { notes.set(id, n); } } })
    : null;
  const rail = fx ? fx.rail : bank;
  const store = memoryActStore();
  const guard = cloudGuard({ sql: env.sql, tenantId, gateway: !!env.awxGateway || !!env.awxStandIn, cacheMs: 0 });
  // The emergency stop is asked at the rail too, immediately before every create at either bank (src/policy/emergencyStop.ts),
  // and first whether the company is still open: a payment under way while it closes stops there (./closedCompany.ts).
  // A pilot past its last day pays nothing at either bank, also not what was signed before it (../pilotWindow.ts).
  const over = () => pilotOver(env.sql, tenantId, env.now ? env.now() : new Date());
  // After a restore (24 Dec 2026): an engine with another company key plans and sends nothing (./companyKeyKept.ts), and
  // the files this ledger holds are written back to D1 before anything is planned (./filedPayouts.ts). Asked now, so both
  // stand from the start; a D1 that does not answer stops the payments, not the engine: each payment asks again.
  const otherLedger = companyKeyKept({ db, sql: env.sql, tenantId, ...(env.now ? { now: env.now } : {}) });
  // Until its key is accepted it writes nothing there, or its own files would prove it right the next time.
  const accepted = acceptedOnly(otherLedger);
  const register = filedRegister(env.sql, tenantId, { db, accepted });
  if (!await otherLedger()) await register.refill().catch((e: unknown) => logEvent("error", "filed_payouts_refill_failed", { tenant: tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }));
  const awx = wireAirwallex({ bank: rail, store, guard, port: gatewayWithRecord(env.awxGateway, db, tenantId, recordAlarm({ sql: env.sql, ...(env.notice ?? env.keyLog?.notice ?? {}) }, tenantId)), proof: proofForGateway(db, tenantId), ...(env.awxStandIn ? { standIn: env.awxStandIn } : {}), stop: companyStop(db, async () => await closedWords(env.sql, tenantId) ?? await over() ?? await otherLedger()), filed: { ...register, over, otherLedger } });
  // Above what the gateway lets through without a signature the CFO signs, whatever the limit to pay alone.
  useGatewayAloneCap(db, () => awx.routed.current === "airwallex");
  const pilotFive = await pilotFiveEngineOptions(env.sql, tenantId, TRIAL_DEFAULTS);
  const rule = keptSelfPay({ sql: env.sql, tenantId, otherLedger });
  const host = new EngineHost({
    keepSelfPay: rule.keep,
    ...(sandbox ? { sandbox } : {}),
    bankNow: () => awx.routed.current, supplierBank: () => supplierBank(guard),
    // Which bank a payment is planned at, and whose its payee is: only the simulated one of both counts as practice.
    planBank: (payee: string) => (awx.routed.current === "simulated" && awx.routed.bankOfId("ben", payee) === "simulated" ? "simulated" : "airwallex"),
    others: (person: string | null) => otherDeciders(env.sql, tenantId, person, env.now ? env.now() : new Date()),
    decidesLong: (person: string) => askedBefore(env.sql, tenantId, person, env.now ? env.now() : new Date()),
    db, over, reader: env.reader?.(db) ?? parserOnly, rails: awx.rails, payeeVerifier: awx.verifier, afterMoney: () => { kept.text = bankToText(bank); },
    rp: { rpId: env.rpId, origin: env.origin }, company: { name: company.name, lang: company.language === "en" ? "en" : "nl", ...(company.country ? { country: company.country } : {}) }, tenantId,
    vault: blobVault(env.blobs, tenantId, accepted), feed: books.feed,
    samples: SAMPLES, ...(tenantId.startsWith("t_try_") ? { maxDocuments: TRY_MAX_DOCUMENTS, seedPaid: true, fxMarkupBps: TRY_FX_QUOTE_MAX_MARKUP_BPS, aloneLimit: TRY_ALONE_LIMIT } : {}),
    companyDefaults: companyDefaultsFor(tenantId, env.companyDefaults ?? CLOUD_COMPANY_DEFAULTS),
    demoCompany: isDemoCompany(tenantId),
    casework: true,
    notaryGenesis: notaryGenesisFor(env.notaryGenesisByTenant, tenantId),
    // The pilot in 5 minutes (../try/pilotFiveCompany.ts), last so it wins: its document cap, no seeded history, the
    // visitor's own limit, and a real company's "require Face ID and a post-quantum key".
    ...pilotFive,
  });
  // Key transparency (../keylog/setup.ts), as the Durable Object sets it up: on with the secret, before the engine acts.
  const keys = env.keyLog ? await companyKeyLog({ db, sql: env.sql, tenantId, secret: env.keyLog.secret, otherLedger, ...(env.keyLog.notice ? { notice: env.keyLog.notice } : {}) }) : null;
  const approvals = env.keyLog ? await companyApprovalLog({ db, sql: env.sql, tenantId, secret: env.keyLog.secret, otherLedger, ...(env.keyLog.notice ? { notice: env.keyLog.notice } : {}) }) : null;
  const keyLog = keys && approvals ? bothLogs(keys, approvals) : null;
  // P07-023, as the Durable Object does: with the key log on or off; a D1 that cannot be read fails the start.
  // First what may be paid (./payoutsKept.ts): a key revoked since then does not send such a payment back.
  await reapplyKeptPayouts({ db, sql: env.sql, tenantId, atAirwallex: (id) => store.set(`req:${id}`, { bank: "airwallex", twin: null }), ...(env.now ? { now: env.now } : {}) });
  const keptRevocations = await reapplyKeptRevocations({ db, sql: env.sql, tenantId, host, otherLedger, ...(env.keyLog?.notice ? { notice: env.keyLog.notice } : {}) });
  const keptStops = await reapplyKeptStops({ db, sql: env.sql, tenantId, otherLedger, ...(env.now ? { now: env.now } : {}) });
  const keptEnds = await reapplyKeptEnds({ db, sql: env.sql, tenantId, otherLedger, ...(env.now ? { now: env.now } : {}) });
  await reapplyKeptFreezes({ db, sql: env.sql, tenantId, otherLedger, ...(env.now ? { now: env.now } : {}) });
  await rule.reapply(db, env.now ? env.now() : new Date());
  await host.seed();
  env.onLedger?.(tenantId, db);
  return { db, host, books, acts: airwallexActions({ host, db, rail: awx.routed, guard, store, caps: () => guard.caps() }), fxNote: (terms) => (fx ? fx.noteFor(terms) : null), payoutNotes: new Map(), keyLog, revocations: keptRevocations.known, held: keptRevocations.held, stops: keptStops.known, ended: keptEnds.known, otherLedger, trial: "maxDocuments" in pilotFive,
    keyModels: env.keyModelsFromCloud ? cloudKeyModels({ db, sql: env.sql, tenantId, otherLedger, ...(env.notice ? { notice: env.notice } : {}), ...(env.now ? { now: env.now } : {}) }) : null };
}

/** A visitor's test company (t_try_...) holds at most this many documents, whatever route brings them. */
export const TRY_MAX_DOCUMENTS = 8;

export function nodeEngines(env: NodeEngineEnv): (tenantId: string) => EngineApi {
  const engines = new Map<string, Promise<Engine>>();
  const ready = new Map<string, Engine>();
  /** Companies whose wipe is under way: every call is refused until it has finished, as in the Durable Object. */
  const wiping = new Set<string>();
  const sanctions = env.sanctionsFromCloud ? cloudSanctionsList(env.sql) : null;
  const screened = (tenantId: string): EngineApi => (sanctions ? withSanctionsList(engineFor(tenantId), sanctions) : engineFor(tenantId));
  // Not before a wipe: it would start the engine it removes.
  const listed = (tenantId: string, api: EngineApi): EngineApi => ({ ...withSanctionsList(api, { ensure: async () => (await engineOf(tenantId)).keyModels?.ensure() }), wipe: api.wipe });
  return (tenantId) => whileOpen(tenantId, env.keyModelsFromCloud ? listed(tenantId, screened(tenantId)) : screened(tenantId));
  /** Before every action, as the Durable Object asks (./closedCompany.ts): a closed company's engine only drops its keys and wipes. */
  function whileOpen(tenantId: string, api: EngineApi): EngineApi {
    return Object.fromEntries(Object.entries(api).map(([name, f]) => [name, async (...args: unknown[]) => {
      await refuseWhenClosed(env.sql, tenantId, name);
      return (f as (...a: unknown[]) => unknown)(...args);
    }])) as unknown as EngineApi;
  }
  async function engineOf(tenantId: string): Promise<Engine> {
    if (wiping.has(tenantId)) throw new Error("this company's engine is being wiped: nothing more is taken in");
    let e = engines.get(tenantId);
    if (!e) {
      e = start(env, tenantId);
      engines.set(tenantId, e);
      e.then((x) => { ready.set(tenantId, x); }, () => undefined);
      // A start that failed is not kept: the next call tries again.
      e.catch(() => { if (engines.get(tenantId) === e) engines.delete(tenantId); });
    }
    return e;
  }
  function engineFor(tenantId: string): EngineApi {
    const host = async (): Promise<EngineHost> => (await engineOf(tenantId)).host;
    const told = async <T extends { ok: boolean; alone?: unknown }>(out: T): Promise<T> => (env.told ? afterProposal(out, tenantId, async () => (await host()).sync()) : out);
    const acts = async () => { await host(); return (await engines.get(tenantId)!).acts; };
    const propose = async (invoiceId: string, via?: ProposeVia, from?: "own_bank", personFirst?: string, by?: "pressed" | "self") => {
      // v1.7.0 (agent identity): an outside agent's key id on the proposal, checked before anything is filed and written
      // in the proposal's own transaction (2 Dec, should-fix 6; src/engine/requestedBy.ts).
      const out = await told(await (await acts()).propose(invoiceId, via, from, personFirst, by));
      const { host: h, db, payoutNotes, trial } = await engines.get(tenantId)!;
      return withAlonePayout(out, (id) => h.terms(id), (proposalId, termsSha256, terms) => sandboxPayout({
        company: tenantId, proposalId, termsSha256, terms, source: trial ? null : env.livePayout?.source ?? null, allowed: env.livePayout?.allowed ?? (async () => false), db, stopped: () => halted(db),
        keep: { get: (pid) => payoutNotes.get(pid) ?? null, set: (pid, n) => { payoutNotes.set(pid, n); } },
      }));
    };
    const api: EngineApi = {
      status: async () => (await host()).status(),
      seed: async () => (await host()).seed(),
      upload: async (doc) => (await host()).upload(doc),
      invoices: async (o) => { const h = await host(); await h.askSupplierBank(); return h.invoices(o); },
      peers: async () => (await host()).peers(),
      finder: async (paid, refused) => (await host()).finder(paid, refused),
      scanName: async (id) => (await host()).scanName(id),
      monthEnd: async (m) => (await host()).monthEnd(m),
      monthEndPress: async (p) => (await host()).monthEndPress(p),
      monthEndLook: async (m) => (await host()).monthEndLook(m),
      monthEndPackage: async (m, names, lang) => (await host()).monthEndPackage(m, names, lang),
      statement: async (id, paid, refused, unsure) => (await host()).statement(id, paid, refused, unsure),
      statementText: async (text, paid, refused, unsure) => (await host()).statementText(text, paid, refused, unsure),
      invoice: async (id) => { const h = await host(); await h.askSupplierBank(); return h.invoice(id); },
      // 16 Nov: the agent's own payment within the limit, once paid, also asked of the Airwallex sandbox (./livePayout.ts withAlonePayout).
      propose: async (invoiceId, via, from, personFirst, by) => propose(invoiceId, via, from, personFirst, by),
      // 1 Jan 2027: the same propose, started by the CFO's signed rule (src/engine/selfPay.ts), which only makes it stricter.
      selfPay: async (invoiceId) => (await host()).selfPay(invoiceId, () => propose(invoiceId, undefined, undefined, undefined, "self")),
      selfPayState: async (of) => (await host()).selfPayState(of),
      proposal: async (id) => (await host()).proposal(id),
      passkeyStart: async (rp, add, by) => (await host()).passkeyStart(rp && rpAllowed(rp, env) ? { rpId: rp.rpId, origin: rp.origin } : undefined, add ? { person: add.person } : undefined, by ? { person: by.person } : undefined),
      passkeyFinish: async (a) => { const out = await (await host()).passkeyFinish(a); if (out.ok && env.awxGateway) await tellKeys((await engines.get(tenantId)!).db, tenantId, env.awxGateway, false); return out; },
      securityKeyStart: async (a) => (await host()).securityKeyStart({ label: a.label, person: a.person, ...(a.rp && rpAllowed(a.rp, env) ? { rp: { rpId: a.rp.rpId, origin: a.rp.origin } } : {}) }),
      securityKeyFinish: async (a) => (await host()).securityKeyFinish(a),
      proposeSecondKey: async (changes, by, byId) => (await host()).proposeSecondKey(changes, by, byId),
      emergencyStop: async (stop, by, byId) => (await host()).emergencyStop(stop, by, byId),
      paymentStop: async (a) => (await host()).paymentStop(a),
      paymentStart: async (by, byId) => (await host()).paymentStart(by, byId),
      approve: async (a) => (await acts()).approve(a),
      securitySettings: async () => (await host()).securitySettings(),
      moneySlo: async (d) => (await host()).moneySlo(d),
      sealedCount: async () => { await host(); return ledgerSealed((await engines.get(tenantId)!).db); },
      changeSecurity: async (changes, a) => (await host()).changeSecurity(changes, a),
      proposeCooldown: async (minutes, by, byId) => (await host()).proposeCooldown(minutes, by, byId),
      policyWaits: async () => (await host()).policyWaits(),
      policyWaitConfirm: async (a) => (await host()).policyWaitConfirm(a),
      policyWaitStop: async (a) => (await host()).policyWaitStop(a),
      cancel: async (proposalId, by) => (await host()).cancel(proposalId, by),
      removeLine: async (a) => (await host()).removeLine(a),
      retry: async (proposalId, o) => (await acts()).retry(proposalId, o),
      confirmation: async (a) => (await host()).confirmation(a),
      releaseHold: async (a) => (await host()).releaseHold(a),
      guardHold: async (a) => (await host()).guardHold(a),
      guardFreeze: async (a) => (await host()).guardFreeze(a),
      guardFrozen: async () => { const h = await host(); return frozenForRows(h.guardFrozen(), (await engines.get(tenantId)!).otherLedger); },
      guardPause: async (a) => (await host()).guardPause(a),
      guardPaused: async () => { const h = await host(); return frozenForRows(h.guardPaused(), (await engines.get(tenantId)!).otherLedger); },
      alarmPause: async (a) => (await host()).alarmPause(a),
      sync: async () => (await host()).sync(),
      syncBeside: async () => (await host()).syncBeside(),
      booksPlan: async () => { const h = await host(); return (await engines.get(tenantId)!).books.actions(h).booksPlan(); },
      booksRepair: async (a) => { const h = await host(); return (await engines.get(tenantId)!).books.actions(h).booksRepair(a); },
      events: async (after, limit) => (await host()).events(after, limit),
      newestEvent: async () => (await host()).newestEvent(),
      vaultFiles: async () => (await host()).vaultFiles(),
      vaultFile: async (path) => (await host()).vaultFile(path),
      forgetPasskey: async (person, o) => (await host()).forgetPasskey(person, o),
      admitPasskey: async (person) => (await host()).admitPasskey(person),
      notaryRevoke: async (revocations, lost) => (await host()).notaryRevoke(revocations, lost),
      notaryDevice: async (a) => (await host()).notaryDevice(a),
      notaryReenrolRequest: async (a) => (await host()).notaryReenrolRequest(a),
      notaryReenrolments: async () => (await host()).notaryReenrolments(),
      notaryReenrolTold: async (id) => (await host()).notaryReenrolTold(id),
      notaryReenrolProve: async (a) => (await host()).notaryReenrolProve(a),
      notaryReenrolConfirm: async (a) => (await host()).notaryReenrolConfirm(a),
      notaryReenrolCancel: async (a) => (await host()).notaryReenrolCancel(a),
      notaryEvidence: async (device) => (await host()).notaryEvidence(device),
      notaryWithdraw: async (a) => (await host()).notaryWithdraw(a),
      notaryAttestNonce: async (device) => (await host()).notaryAttestNonce(device),
      notaryTakenBack: async () => (await host()).notaryTakenBack(),
      notaryDeviceView: async () => (await host()).notaryDeviceView(),
      notaryAttest: async (a) => (await host()).notaryAttest(a),
      revokeKey: async (a) => (await host()).revokeKey(a),
      pqLegStart: async (a) => { const rp = a.rp && rpAllowed(a.rp, env) ? a.rp : { rpId: env.rpId, origin: env.origin }; return (await host()).pqLegStart({ person: a.person, rpId: rp.rpId, origin: rp.origin }); },
      pqLegFinish: async (a) => (await host()).pqLegFinish(a),
      pqLegWraps: async (person) => (await host()).pqLegWraps(person),
      pqLegRevoke: async (a) => (await host()).pqLegRevoke(a),
      pqLegRecoveryRequest: async (a) => (await host()).pqLegRecoveryRequest(a),
      pqLegRecoveryConfirm: async (a) => (await host()).pqLegRecoveryConfirm(a),
      pqLegRecoveryCancel: async (a) => (await host()).pqLegRecoveryCancel(a),
      samples: async () => (await host()).samples(),
      uploadSample: async (key) => (await host()).uploadSample(key),
      clearHold: async (id, twins) => (await host()).clearHold(id, twins),
      rejectHold: async (id, credential) => (await host()).rejectHold(id, credential),
      rejectInvoice: async (a) => (await host()).rejectInvoice(a),
      acceptCredit: async (a) => (await host()).acceptCredit(a),
      changeBooking: async (a) => (await host()).changeBooking(a),
      booking: async (a) => (await host()).booking(a),
      rejectionFrees: async (id) => (await host()).rejectionFrees(id),
      releaseCopyMatch: async (a) => (await host()).releaseCopyMatch(a),
      reconExceptions: async () => (await host()).reconExceptions(),
      reconException: async (a) => (await host()).reconException(a),
      exceptionsOverdue: async (told) => (await host()).exceptionsOverdue(told),
      purchaseOrders: async () => (await host()).purchaseOrders(),
      recordOrder: async (a) => { const h = await host(), r = await h.recordOrder(a); if (r.ok) await h.sync(); return r; },
      correctInvoice: async (a) => { const h = await host(), r = await h.correctInvoice(a); if (r.ok) await h.sync(); return r; },
      readInvoiceAgain: async (a) => { const h = await host(), r = await h.readInvoiceAgain(a); if (r.ok && r.read) await h.sync(); return r; },
      stoppedFiles: async () => (await host()).stoppedFiles(),
      deleteStoppedFile: async (a) => (await host()).deleteStoppedFile(a),
      letFileIn: async (a) => { const h = await host(), r = await h.letFileIn(a); if (r.ok) await h.sync(); return r; },
      askPayeeBank: async (a) => (await host()).askPayeeBank(a),
      payees: async () => (await host()).payees(),
      payeeOnFile: async (id) => (await host()).payeeOnFile(id),
      negotiated: async (r, f) => (await host()).negotiated(r, f),
      agreed: async (x, f) => (await host()).agreed(x, f),
      suppliers: async () => (await host()).suppliers(),
      compose: async (input) => (await host()).compose(input),
      fileSandbox: async (doc, inbox, sha, practice) => (await host()).fileSandbox(doc, inbox, sha, practice),
      sandboxPaper: async (doc) => (await host()).sandboxPaper(doc),
      sandboxDocument: async (doc, earlier) => (await host()).sandboxDocument(doc, earlier),
      readFiled: async (sha) => (await host()).readFiled(sha),
      knownMailSender: async (address) => (await host()).knownMailSender(address),
      doNotPay: async (a) => (await host()).doNotPay(a),
      outside: async (a) => (await host()).outside(a),
      clearInvoiceHold: async (a) => (await host()).clearInvoiceHold(a),
      releaseDebit: async (a) => (await host()).releaseDebit(a),
      practiceCopy: async (id, by) => (await host()).practiceCopy(id, by),
      practiceLimit: async (by, on) => (await host()).practiceLimit(by, on),
      sandboxReset: async (by) => (await host()).sandboxReset(by, (await acts()).reconcilable()),
      terms: async (id) => {
        await host();
        const { host: h, fxNote } = await engines.get(tenantId)!;
        const t = h.terms(id);
        const note = t ? fxNote(t.terms) : null;
        return t && note ? { ...t, fx_quote: note } : t;
      },
      paySigned: async (id, sent, credential, pq) => {
        const h0 = await host();
        const out = await (await acts()).runAt(id, () => h0.paySigned(id, sent, credential, pq));
        if (!env.livePayout || !out || "bad" in out || (out.outcome !== "paid" && out.outcome !== "paid_once")) return out;
        const { host: h, db, payoutNotes, trial } = await engines.get(tenantId)!;
        if (trial) return out;
        const t = h.terms(id);
        if (!t) return out;
        const note = await sandboxPayout({
          company: tenantId, proposalId: id, termsSha256: t.terms_sha256, terms: t.terms as unknown as Record<string, unknown>, source: env.livePayout.source, allowed: env.livePayout.allowed, db, stopped: () => halted(db),
          keep: { get: (pid) => payoutNotes.get(pid) ?? null, set: (pid, n) => { payoutNotes.set(pid, n); } },
        });
        return { ...out, airwallex_payout: note };
      },
      payoutSimulate: async (proposalId) => {
        await host();
        const { db, payoutNotes } = await engines.get(tenantId)!;
        if (!env.livePayout) return { ok: false as const, reason: "no_binding" as const, note: null };
        return simulatePayout({ company: tenantId, proposalId, source: env.livePayout.source, allowed: env.livePayout.allowed, db, keep: { get: (pid) => payoutNotes.get(pid) ?? null, set: (pid, n) => { payoutNotes.set(pid, n); } } });
      },
      addSupplier: async (invoiceId, v) => (await acts()).addSupplier(invoiceId, v),
      practiceSupplier: async (invoiceId, v) => (await acts()).practiceSupplier(invoiceId, v),
      proposeBatch: async (ids) => told(await (await acts()).proposeBatch(ids)),
      depositIn: async (a) => (await acts()).depositIn(a),
      airwallex: async () => (await acts()).view(),
      exportBatch: async () => (await host()).exportBatch(),
      exportPdf: async () => (await host()).exportPdf(),
      bankFile: async (id, by) => (await host()).bankFile(id, by),
      ownBankFlags: async (id, answer) => (await host()).ownBankFlags(id, answer),
      clearOwnBankCheck: async (a) => (await host()).clearOwnBankCheck(a),
      fileToThrow: async (id) => (await host()).fileToThrow(id),
      throwAwayFile: async (a) => (await host()).throwAwayFile(a),
      ownAccount: async () => (await host()).ownAccount(),
      setOwnAccount: async (a) => (await host()).setOwnAccount(a),
      dossier: async (id) => (await host()).dossier(id),
      dossierPdf: async (id) => (await host()).dossierPdf(id),
      proofOutline: async (period, maxRows) => (await host()).proofOutline(period, maxRows),
      proofRows: async (a) => (await host()).proofRows(a),
      evidence: async (id) => (await host()).evidence(id),
      evidenceReveal: async (id) => (await host()).evidenceReveal(id),
      shadow: async (csv, o) => (await host()).shadow(csv, o),
      importBankStatement: async (xml, by, onlyWithFile) => (await host()).importBankStatement(xml, by, onlyWithFile),
      callbacks: async () => (await host()).callbacks(),
      phoneOnFile: async (id) => (await host()).phoneOnFile(id),
      callbackContactAdd: async (a) => (await host()).callbackContactAdd(a),
      callbackPhoneFound: async (a) => (await host()).callbackPhoneFound(a),
      callbackContactExport: async (id) => (await host()).callbackContactExport(id),
      accountTokens: async (hashes) => (await host()).accountTokens(hashes),
      personSearch: async (q, after) => (await host()).personSearch(q, after),
      mailsWithDocument: async (ids) => (await host()).mailsWithDocument(ids),
      callbackContactErase: async (a) => (await host()).callbackContactErase(a),
      callbackOpen: async (a) => (await host()).callbackOpen(a),
      callbackStatement: async (a) => (await host()).callbackStatement(a),
      callbackRecord: async (a) => (await host()).callbackRecord(a),
      billCalls: async () => (await host()).billCalls(),
      billCall: async (id) => (await host()).billCall(id),
      billCallWithdrawStatement: async (a) => (await host()).billCallWithdrawStatement(a),
      billCallWithdraw: async (a) => (await host()).billCallWithdraw(a),
      billCallStatement: async (a) => (await host()).billCallStatement(a),
      billCallRecord: async (a) => (await host()).billCallRecord(a),
      approvalLog: async (q) => { await host(); return approvalLogAnswer((await engines.get(tenantId)!).db, q ?? {}); },
      keyLog: async (q) => { await host(); return keyLogAnswer((await engines.get(tenantId)!).db, q ?? {}, env.now?.() ?? new Date()); },
      wipe: async () => {
        wiping.add(tenantId);
        try {
          const e = engines.get(tenantId);
          engines.delete(tenantId);
          ready.delete(tenantId);
          if (e) await e.then((x) => x.db.close(), () => undefined);
        } finally { wiping.delete(tenantId); }
      },
    };
    // After each action, any revocation it made is mirrored to D1 before it answers (../keylog/revocations.ts).
    const mirrored = revocationMirroring(stopMirroring(endMirroring(api, { sql: env.sql, tenantId, at: () => ready.get(tenantId) ?? null, ...(env.now ? { now: env.now } : {}) }), { sql: env.sql, tenantId, at: () => ready.get(tenantId) ?? null, ...(env.now ? { now: env.now } : {}) }), { db: () => ready.get(tenantId)?.db ?? null, sql: env.sql, tenantId, known: () => ready.get(tenantId)?.revocations ?? null, held: () => ready.get(tenantId)?.held ?? null });
    if (!env.keyLog) return mirrored;
    // After each action, the company's key log flushed (../keylog/setup.ts), as the Durable Object does.
    return keyLogging(mirrored, { on: true, flush: async () => {
      const e = engines.get(tenantId);
      const kl = e ? (await e.catch(() => null))?.keyLog : null;
      if (kl?.on) await kl.flush();
    } });
  }
}
