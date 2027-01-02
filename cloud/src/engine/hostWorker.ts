// The engine inside a company's Durable Object: the engine host (src/engine/host.ts, the same class the Node tests
// run) over the object's own SQLite, with the outside world the object has. The twin of cloud/src/engine/node.ts:
//   the ledger     the object's SQLite through the engine's handle (src/db/doSql.ts), schema and migrations as on a runner
//   documents      the object's SQLite, in 1 MB pieces (./docChunks.ts)
//   PDF text       the engine's reader on this thread (a Durable Object has no worker threads)
//   the bank       the stand-in bank, TEST MONEY ONLY, kept as text in the object's SQLite so it outlives the object's memory
//   the reader     the parser; with ENGINE_CLAUDE "on", Claude under the caps (./claudeAccess.ts, ./spend.ts)
//   the archive    the cloud's document store under t/<tenant>/vault/ (./vaultR2.ts): R2, or D1 without R2 (../blobsSql.ts)
//   the read model the cloud's own applySync on D1 and R2 (./target.ts), fed with what changed
//   checkpoints    30 Nov: signed audit checkpoints with a key derived from the secret PURSER_CLOUD_CHECKPOINT_KEY per
//                  company, kept in the object's SQLite with the latest in D1 (./checkpoints.ts); off without the secret
//
// This file loads the whole engine. Nothing imports it statically: the object (./object.ts) loads it with import() on
// a company's first engine call, so the Worker's own start does not pay for it (test/cloud-engine-bundle.test.ts).
import * as pdfkit from "pdfkit";
import Helvetica from "pdfkit/standard-fonts/Helvetica";
import HelveticaBold from "pdfkit/standard-fonts/HelveticaBold";
import HelveticaOblique from "pdfkit/standard-fonts/HelveticaOblique";
import Courier from "pdfkit/standard-fonts/Courier";
import CourierBold from "pdfkit/standard-fonts/CourierBold";
import TimesBold from "pdfkit/standard-fonts/TimesBold";
import TimesItalic from "pdfkit/standard-fonts/TimesItalic";
import TimesRoman from "pdfkit/standard-fonts/TimesRoman";
import { EUR_FLOOR_CENTS, TRY_ALONE_LIMIT, TRY_FX_QUOTE_MAX_MARKUP_BPS } from "../../../src/config/policy.js";
import { PRACTICE_FREE_CENTS } from "../../../src/config/practice.js";
import { applyCompanyDefaults, CLOUD_COMPANY_DEFAULTS, companyDefaultsFor, isDemoCompany, TEST_RUN_DEFAULTS, TRIAL_DEFAULTS } from "../../../src/policy/companyDefaults.js";
import { useDocStore } from "../../../src/ap/docStore.js";
import { NoTextOpinion, useTextOpinion, type TextOpinion } from "../../../src/ap/textOpinion.js";
import { usePdfReader } from "../../../src/ap/pdfText.js";
import { readPdfInline } from "../../../src/ap/pdfTextInline.js";
import { convertAccounts } from "../../../src/db/accountConvert.js";
import { doDb, type DoStorage } from "../../../src/db/doSql.js";
import { prepareDb } from "../../../src/db/migrate.js";
import { EngineHost, parserOnly } from "../../../src/engine/host.js";
import { hasMlDsaKey } from "../../../src/passkey/ledger.js";
import { loadPasskeyMlDsa } from "../../../src/passkey/mlDsa.js";
import { bankToText, keptAsItActs, standInBank } from "../../../src/engine/standInBank.js";
// The full task-mandate gate (src/policy/aloneGate.ts), installed as the runner's ledger installs it (src/db/open.ts):
// a mandate the CFO signed scopes what the agent pays alone here too, instead of the stand-in that refuses every one.
// About 5.5 KB gzipped in the Worker's bundle (test/cloud-engine-bundle.test.ts; test/cloud-task-mandates.test.ts).
import "../../../src/policy/taskMandates.js";
import { useLedgerTenant } from "../../../src/audit/ledgerTenant.js";
import { useLedgerSeal } from "../../../src/db/ledgerSeal.js";
import { ledgerSealed } from "../../../src/db/sealedCount.js";
import { cloudBlobs, type FileStoreEnv } from "../sealedFiles.js";
import { useSealingKeys, type SealingEnv } from "../sealingEnv.js";
import { openedEnv } from "../wrappedEnv.js";
import { logEvent } from "../log.js";
import { d1Sql, type D1Like } from "../store.js";
import { engineFiles, withEngineFiles } from "./fileKey.js";
import { TenantDb } from "../tenant.js";
import type { EngineApi } from "./api.js";
import type { ProposeVia } from "../../../src/engine/requestedBy.js";
import { keptSelfPay } from "./selfPayKept.js";
import type { EngineHandle } from "./object.js";
import { tryClaudeAccess } from "./tryClaude.js";
import { otherReader, useDeployment, type Placed } from "../aiReader.js";
import { anchoring, anchorSignerFrom, checkpointResets, checkpointSecretsOf, companyCheckpoints, type AnchorSignerEnv, type CheckpointSecrets } from "./checkpoints.js";
import { companyKeyLog, keyLogging } from "../keylog/setup.js";
import { bothLogs, companyApprovalLog } from "../approvallog/setup.js";
import { reapplyKeptRevocations, revocationMirroring } from "../keylog/revocations.js";
import { frozenForRows, reapplyKeptFreezes } from "./freezesKept.js";
import { reapplyKeptPayouts } from "./payoutsKept.js";
import { reapplyKeptStops, stopMirroring } from "./stopsKept.js";
import { endMirroring, reapplyKeptEnds } from "./approvalsKept.js";
import { approvalLogAnswer } from "../../../src/approvallog/log.js";
import { keyLogAnswer } from "../../../src/keylog/log.js";
import { canaryReporting } from "./canaryAlarm.js";
import { cloudKeyModels } from "./keyModelsLoad.js";
import { cloudSanctionsList, withSanctionsList } from "./sanctionsLoad.js";
import { mailOf } from "../mailOut.js";
import type { SendEmailBinding } from "../../../worker/src/pilotMail.js";
import { SAMPLES } from "./samples.gen.js";
import { afterProposal } from "./events.js";
import { readModel } from "./readModel.js";
import { blobVault } from "./vaultR2.js";
import { rpAllowed } from "../hostOrigin.js";
import { airwallexActions, type ActNote, type ActStore } from "../../../src/engine/awxActions.js";
import type { GatewayPort } from "../../../src/airwallex/gateway.js";
import { supplierBank, type Bank } from "../../../src/airwallex/routedRail.js";
import { cloudGuard } from "./awxGuard.js";
import { askCopy, withAuditCopy, type AuditCopy } from "./auditCopied.js";
import { companyStop, wireAirwallex } from "./awxWire.js";
import { acceptedOnly, companyKeyKept } from "./companyKeyKept.js";
import { filedRegister } from "./filedPayouts.js";
import { recordAlarm } from "../gatewayRecord.js";
import { LEDGER_BOOKS, LEDGER_SCHEMA } from "../../../src/db/ledgerSchema.js";
import { proofForGateway, tellKeys, gatewayWithRecord } from "./proofForGateway.js";
import { closedWords } from "./closedCompany.js";
import { pilotOver } from "../pilotWindow.js";
import { companySaidClaudeOff } from "../pilotReads.js";
import { madeUpThere } from "../pilotAgreement.js";
import { askedBefore, otherDeciders } from "../deciders.js";
import { withLiveFx, type LiveFxSource } from "./liveFx.js";
import { sandboxPayout, simulatePayout, withAlonePayout, type PayoutSource } from "./livePayout.js";
import { on, readSwitches } from "../try/switches.js";
import { halted } from "../../../src/policy/rules.js";
import { useGatewayAloneCap } from "../../../src/policy/aloneCap.js";
import { notaryGenesisFor } from "../../../src/notary/policyChain.js";
import { isTestIban } from "../../../src/config/testIbans.js";
import { companyMode } from "../pilot.js";
import { pilotFiveEngineOptions } from "../try/pilotFiveCompany.js";
import { openableCompany } from "./openable.js";

/** What the host needs of the object: its storage (sync: the writes so far are on disk; absent in tests' storage). */
export interface HostCtx { storage: DoStorage & { deleteAll(): Promise<void>; sync?(): Promise<void> } }
/** What the host needs of the Worker's bindings: the cloud's database and document store, and the passkeys' relying party. */
/** DOCS absent (a deployment without R2): the read model's documents and the archive are kept in D1, as the Worker keeps them; encrypted, both, under the company's key (../sealedFiles.ts), with the Worker's own secrets for it (../sealingEnv.ts). */
export interface HostEnv extends CheckpointSecrets, AnchorSignerEnv, FileStoreEnv, SealingEnv {
  DB: D1Like; RP_ID: string; ORIGIN: string;
  /** The Worker's static files: the committed sanctions list is taken from there after a deploy (./sanctionsLoad.ts). */
  ASSETS?: { fetch(req: Request): Promise<Response> };
  /**
   * The notary policies' genesis pins, per company (a Worker secret): {"<tenant id>": ["<sha256 hex>", ...]}. Each
   * company's engine gets its own entry only (src/notary/policyChain.ts notaryGenesisFor). Unset: no company has one.
   */
  PURSER_NOTARY_GENESIS_BY_TENANT?: string;
  /** Where each company's engine puts its own sealed copy at night, and to whose key (./nightlyCopy.ts): one secret, JSON. Unset: none is made. */
  PURSER_NIGHTLY_COPY?: string;
  /** "on" in tests that run the real Worker only: a company starts with the test's values (src/policy/companyDefaults.ts TEST_RUN_DEFAULTS). Never set by a deployment. */
  ENGINE_TEST_DEFAULTS?: string;
  /** One more opinion on an invoice's words, handed in by a host outside Cloudflare (src/ap/textOpinion.ts). It can only hold. No Worker has one. */
  TEXT_OPINION?: TextOpinion;
  /** "on": the engine may read with Claude, under the caps (./claudeAccess.ts). Unset: the parser reads, as before. */
  ENGINE_CLAUDE?: string;
  /** Who reads and who keeps the data on a host outside Cloudflare (../aiReader.ts). No Worker has one. */
  ELSEWHERE?: Placed["ELSEWHERE"];
  /** The demo's own capped Claude key, a secret of the Worker (wrangler secret put); never in a file or a log. */
  KIT11_ANTHROPIC_API_KEY?: string;
  /** Optional, not a secret: the owner's AI Gateway for Claude (src/lib/anthropicBase.ts); unset: api.anthropic.com. */
  ANTHROPIC_GATEWAY_URL?: string;
  /** Optional, off unless all three are set (src/lib/aiChain.ts): Claude through Amazon Bedrock when Anthropic's API is down. Plain vars, and one secret. */
  AI_BEDROCK_REGION?: string;
  AI_BEDROCK_MODELS?: string;
  AWS_BEARER_TOKEN_BEDROCK?: string;
  /**
   * /try's live FX quote (./liveFx.ts): a service binding to the kit11 Worker's AwxFx entrypoint, which holds the
   * Airwallex sandbox key (cloud/wrangler.try.jsonc). purser-try only; never the product's deployment.
   */
  AWX_FX?: LiveFxSource & PayoutSource;
  /**
   * The Airwallex gateway: a service binding to kit11's AwxGateway entrypoint (cloud/wrangler.try.jsonc). Absent: every
   * action runs on the simulated bank, labelled. The kit11 Worker holds the sandbox key; this Worker never does.
   */
  AWX_GATEWAY?: GatewayPort;
  /** What the Worker mails with (its own secrets, or Cloudflare's binding and its sender; ../mailOut.ts): owners are e-mailed when the company's checkpoints start afresh. */
  RESEND_API_KEY?: string;
  ALERT_EMAIL_FROM?: string;
  ALERT_EMAIL?: SendEmailBinding;
  ALERT_EMAIL_SENDER?: string;
  /** A copy of each company's audit log outside this cloud, on a host that has one (./auditCopied.ts). Never on Cloudflare. */
  AUDIT_COPY?: AuditCopy;
}

/** The Airwallex route table and notes in the object's own SQLite (ids and labels only: never a key, never an account). */
function doActStore(storage: DoStorage): ActStore {
  storage.sql.exec("CREATE TABLE IF NOT EXISTS awx_routes (key TEXT PRIMARY KEY, bank TEXT NOT NULL, twin TEXT) WITHOUT ROWID");
  storage.sql.exec("CREATE TABLE IF NOT EXISTS awx_notes (seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, ref TEXT NOT NULL, what TEXT NOT NULL, bank TEXT NOT NULL, label TEXT NOT NULL)");
  return {
    get: (key) => {
      const r = storage.sql.exec("SELECT bank, twin FROM awx_routes WHERE key = ?", key).toArray()[0] as { bank: Bank; twin: string | null } | undefined;
      return r ? { bank: r.bank, twin: r.twin ?? null } : null;
    },
    set: (key, row) => { storage.sql.exec("INSERT INTO awx_routes (key, bank, twin) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET bank = excluded.bank, twin = excluded.twin", key, row.bank, row.twin); },
    note: (n) => { storage.sql.exec("INSERT INTO awx_notes (at, ref, what, bank, label) VALUES (?, ?, ?, ?, ?)", n.at, n.ref, n.what, n.bank, n.label.slice(0, 400)); },
    notes: (limit = 50) => storage.sql.exec("SELECT at, ref, what, bank, label FROM awx_notes ORDER BY seq DESC LIMIT ?", limit).toArray() as unknown as ActNote[],
  };
}

const FX_NOTES = "CREATE TABLE IF NOT EXISTS awx_fx_notes (quote_id TEXT PRIMARY KEY, note TEXT NOT NULL)";
const PAYOUT_NOTES = "CREATE TABLE IF NOT EXISTS awx_payout_notes (proposal_id TEXT PRIMARY KEY, note TEXT NOT NULL)";

let runtimeReady = false;
/**
 * Once per isolate: the PDF reader without a worker thread, and the fonts the engine's PDFs use (pdfkit's browser build
 * carries none): Helvetica for the archive's and the records', Courier for the records' fingerprints (14 Nov: without
 * it the records PDF failed in the Worker), Times for the practice invoices of firms that use it (29 Dec; test/engine-pdf-fonts.test.ts holds the two lists equal).
 */
function prepareRuntime(): void {
  if (runtimeReady) return;
  usePdfReader(readPdfInline);
  (pdfkit as unknown as { registerStdFonts(...fonts: unknown[]): void }).registerStdFonts(Helvetica, HelveticaBold, HelveticaOblique, Courier, CourierBold, TimesRoman, TimesBold, TimesItalic);
  runtimeReady = true;
}

export async function openHost(ctx: HostCtx, env: HostEnv, tenantId: string): Promise<EngineHandle> {
  // The same answer as the Worker's to who reads and keeps the data, or this engine does not open (../aiReader.ts).
  useDeployment(env);
  prepareRuntime();
  const { storage } = ctx;
  const sql = d1Sql(env.DB);
  // The keys files are encrypted with at rest: this object is an isolate of its own, so the Worker's own setting is not here.
  // Wrapped by an outside KMS, they are opened first (../wrappedEnv.ts); one that does not open: this engine does not start.
  await useSealingKeys(await openedEnv(env), sql).ready();
  // A closed company, or a test company past its time or swept, opens no engine (./openable.ts; money-path re-review M3).
  const company = await openableCompany(sql, tenantId, new Date());

  const db = doDb(storage, "company");
  prepareDb(db, LEDGER_SCHEMA, LEDGER_BOOKS);
  // P14-002: every audit row from here on names this company, hashed into the chain.
  useLedgerTenant(db, tenantId);
  // 21 Dec 2026: the official sanctions list the engine's gates screen against (src/compliance/sanctions/gate.ts), from
  // the cloud's D1, stored there from this deployment's own file or by the platform owner (./sanctionsLoad.ts), checked
  // before every action below; with none, the list counts as missing and payments above the limit to pay alone are held (fail closed).
  const files = env.ASSETS;
  const sanctions = cloudSanctionsList(sql, Date.now, files ? (path) => files.fetch(new Request(new URL(path, env.ORIGIN))) : undefined);
  await sanctions.ensure();
  // A post-quantum (ML-DSA) passkey's signature is checked again synchronously by the execution guard, and a Worker
  // cannot load code synchronously: load it here, once per isolate, only for a company that has one enrolled.
  if (hasMlDsaKey(db)) await loadPasskeyMlDsa();
  // After a restore (24 Dec 2026): whether this ledger may be another company's (./companyKeyKept.ts). Asked before the
  // checkpoints and the key log, which would write its keys and its anchor to D1 under this company.
  const otherLedger = companyKeyKept({ db, sql, tenantId });
  // On a host that keeps a copy of the audit logs elsewhere: whether this ledger is older than its copy (./auditCopied.ts).
  const copy = env.AUDIT_COPY ? await env.AUDIT_COPY.follow(tenantId, db) : null;
  // Before the engine writes a row: the company's signed audit checkpoints, or off as before (./checkpoints.ts). The
  // secrets are read here and nowhere else; the derived key stays in this isolate's memory.
  // Security review item 4: a start afresh is told to every owner, and each new checkpoint goes to the company's webhook.
  const outbound = (url: string, init: RequestInit) => fetch(url, init);
  const email = mailOf(env, outbound);
  const notice = { outbound, retryDelayMs: 500, ...(email ? { alerts: { email } } : {}) };
  // 5 Dec (L1, B4): the anchors are signed, by the company's checkpoint key or by Purser's anchor key in AWS KMS when the
  // owner chose it (PURSER_SIGNER); since 10 Dec their ML-DSA-65 half by a key in Google Cloud KMS when
  // PURSER_GCP_KMS_ML_DSA_KEY and PURSER_GCP_KMS_CREDENTIALS are set. A KMS that cannot be used, or stops signing, makes
  // the ledger fail closed, as a missing secret does; no local key signs in its place.
  const checkpoints = await companyCheckpoints({ db, sql, tenantId, secrets: checkpointSecretsOf(env), otherLedger, notice, anchorSigner: await anchorSignerFrom(env) });
  // 4 Dec, key transparency (../keylog/setup.ts): the company's approver-key log, its key derived from the same secret
  // (its own salt); off without it. The execution guard then counts a passkey only as the log holds it.
  const logSecrets = { secret: env.PURSER_CLOUD_CHECKPOINT_KEY, previousSecret: env.PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS, pqSecret: env.PURSER_CLOUD_CHECKPOINT_PQ_KEY, pqPreviousSecret: env.PURSER_CLOUD_CHECKPOINT_PQ_KEY_PREVIOUS };
  // 25 Dec, the approval log (../approvallog/setup.ts): each decision on a payment, logged after the action that made it.
  const keyLog = bothLogs(await companyKeyLog({ db, sql, tenantId, ...logSecrets, otherLedger, notice }), await companyApprovalLog({ db, sql, tenantId, ...logSecrets, otherLedger, notice }));
  // The object's own table, do_state (./object.ts made it and keeps the company's id in it): the bank and the seed's mark live there too.
  const state = {
    get: (key: string): string | null => (storage.sql.exec("SELECT value FROM do_state WHERE key = ?", key).toArray()[0]?.value as string | undefined) ?? null,
    set: (key: string, value: string): void => { storage.sql.exec("INSERT INTO do_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, value); },
  };
  // 22 Dec 2026: the documents it keeps, and the text read from them, encrypted under the company's file key (./fileKey.ts),
  // which is fetched before each action; without it no document is filed, and none that is encrypted opens.
  const companyFiles = engineFiles({ storage, sql, tenantId, state, production: env.DEPLOYMENT === "production", plainRefused: env.PURSER_PLAIN_FILES_REFUSED === "1" });
  useDocStore(db, companyFiles.docs);
  useLedgerSeal(db, companyFiles.seal);
  await companyFiles.enter();
  // A company that chose to read without AI sends nothing here either. Whether it did is not guessed: unread, there is no opinion, and the invoice waits.
  // And only of a made-up company does the text leave (30 Dec 2026): asked again at each text, since the list of them can change. Of any other the invoice waits.
  const opinion = env.TEXT_OPINION;
  if (opinion) useTextOpinion(db, { name: opinion.name, ask: async (text) => { if (!(await madeUpThere(sql, tenantId))) throw new NoTextOpinion("not_made_up"); return opinion.ask(text); }, off: () => companySaidClaudeOff(sql, tenantId) });
  // 24 Dec 2026: its accounts as marks and its account numbers encrypted, once and in one transaction, before anything else
  // here reads or holds one (../../../src/db/accountConvert.ts). A failure leaves the ledger as it was, working, and is said.
  if (env.PURSER_SEAL_ACCOUNTS === "on") {
    try {
      const r = convertAccounts(db);
      if (r) logEvent("info", "ledger_accounts_marked", { tenant: tenantId, ...r });
    } catch (e) { logEvent("error", "ledger_accounts_not_marked", { tenant: tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }
  }
  // A sandbox company (../pilot.ts): test IBANs only, also on what is uploaded or mailed, and test euros enough for its
  // practice invoices. Read when the engine opens; a company never leaves the sandbox, so what was read stays true.
  const sandbox = (await companyMode(sql, tenantId))?.sandbox ? { ibanAllowed: isTestIban, freeEurCents: PRACTICE_FREE_CENTS } : undefined;
  // The stand-in bank: the one this object kept, when it has been here before; kept as it acts (2 Dec), so an object
  // that dies inside a payment comes back with the bank that did what the ledger recorded, as a bank outside would.
  const bankStore = { load: () => state.get("bank"), save: (text: string) => state.set("bank", text) };
  const bank = keptAsItActs(standInBank(bankStore, sandbox && EUR_FLOOR_CENTS + PRACTICE_FREE_CENTS), bankStore);
  const keepBank = () => state.set("bank", bankToText(bank));
  const blobs = cloudBlobs(env, sql);
  const books = readModel({ tenant: new TenantDb(sql, tenantId), blobs, now: () => new Date(), sql, notice, accepted: () => accepted(), told: { out: outbound, ...(notice.alerts ? { providers: notice.alerts } : {}), retryDelayMs: 500, origin: env.ORIGIN } });
  const own = { rpId: env.RP_ID, origin: env.ORIGIN };
  // A test company with the AwxFx binding: its quotes asked of the Airwallex sandbox (./liveFx.ts), under the switch
  // awx_fx; each quote it locks noted (live, or the recorded rate and why) in the object's own table, and logged.
  storage.sql.exec(FX_NOTES);
  const fx = env.AWX_FX && tenantId.startsWith("t_try_")
    ? withLiveFx(bank, {
      company: tenantId, source: env.AWX_FX, db,
      // On unless the owner set awx_fx to "off" (14 Nov): the quote is read-only and capped in kit11 (AWX_FX=off there stops it too).
      allowed: async () => (await readSwitches(sql)).awx_fx !== "off",
      keep: {
        get: (id) => (storage.sql.exec("SELECT note FROM awx_fx_notes WHERE quote_id = ?", id).toArray()[0]?.note as string | undefined) ?? null,
        set: (id, note) => { storage.sql.exec("INSERT INTO awx_fx_notes (quote_id, note) VALUES (?, ?) ON CONFLICT(quote_id) DO UPDATE SET note = excluded.note", id, note); },
      },
    })
    : null;
  const rail = fx ? fx.rail : bank;
  storage.sql.exec(PAYOUT_NOTES);
  // A trial (../try/pilotFiveCompany.ts) is read once here: its options below, and no Airwallex sandbox transfer of its
  // test copies (money-path review, L6: a trial's data stays where its erasure reaches; the simulated bank pays it).
  const pilotFive = await pilotFiveEngineOptions(sql, tenantId, TRIAL_DEFAULTS);
  const payoutOn = !!env.AWX_FX && tenantId.startsWith("t_try_") && !("maxDocuments" in pilotFive);
  const payoutKit = {
    company: tenantId, source: env.AWX_FX ?? null, db,
    // A trial is never allowed, whatever the switch says (re-review: by name, not only by payoutOn below).
    allowed: async () => !("maxDocuments" in pilotFive) && on(await readSwitches(sql), "awx_payout"),
    // The company's emergency stop, asked last before the sandbox is asked (src/policy/emergencyStop.ts).
    stopped: () => halted(db),
    keep: {
      get: (pid: string) => (storage.sql.exec("SELECT note FROM awx_payout_notes WHERE proposal_id = ?", pid).toArray()[0]?.note as string | undefined) ?? null,
      set: (pid: string, note: string) => { storage.sql.exec("INSERT INTO awx_payout_notes (proposal_id, note) VALUES (?, ?) ON CONFLICT(proposal_id) DO UPDATE SET note = excluded.note", pid, note); },
    },
  };
  const payoutFor = payoutOn
    ? (proposalId: string, termsSha256: string, terms: Record<string, unknown>) => sandboxPayout({ ...payoutKit, proposalId, termsSha256, terms })
    : null;
  // Purser Cloud's Airwallex actions: the simulated bank and the Airwallex sandbox behind one rail, the Cloud's guard in front.
  // The simulated side is /try's quoting bank when it has one (./liveFx.ts), else the stand-in itself.
  const actStore = doActStore(storage);
  const guard = cloudGuard({ sql: d1Sql(env.DB), tenantId, gateway: !!env.AWX_GATEWAY });
  // The emergency stop is asked at the rail too, immediately before every create at either bank (src/policy/emergencyStop.ts),
  // and first whether the company is still open: a payment under way while it closes stops there (./closedCompany.ts).
  // A pilot past its last day pays nothing at either bank, also not what was signed before it (../pilotWindow.ts).
  const over = () => pilotOver(sql, tenantId, new Date());
  // An engine with another company key plans and sends nothing either (otherLedger, above), and the files this ledger
  // holds are written back to D1 before anything is planned (./filedPayouts.ts). Asked now, so both stand from the start;
  // a D1 that does not answer stops the payments, not the engine: each payment asks again.
  // Until its key is accepted it writes nothing there, or its own files would prove it right the next time.
  const accepted = acceptedOnly(otherLedger);
  const register = filedRegister(sql, tenantId, { db, accepted });
  if (!await otherLedger()) await register.refill().catch((e: unknown) => logEvent("error", "filed_payouts_refill_failed", { tenant: tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }));
  const awx = wireAirwallex({ bank: rail, store: actStore, guard, port: gatewayWithRecord(env.AWX_GATEWAY, db, tenantId, recordAlarm({ sql: sql, ...notice }, tenantId)), proof: proofForGateway(db, tenantId), stop: companyStop(db, async () => await closedWords(sql, tenantId) ?? await over() ?? await otherLedger()), filed: { ...register, over, otherLedger } });
  // With a copy, nothing is planned, begun or sent while this ledger may be older than it.
  if (copy) askCopy(awx.routed, { sql, guard, copy, otherLedger, over: async () => await closedWords(sql, tenantId) ?? await over() });
  // Above what the gateway lets through without a signature the CFO signs, whatever the limit to pay alone.
  useGatewayAloneCap(db, () => awx.routed.current === "airwallex");
  // The policy the company starts with, decided in one place (src/policy/companyDefaults.ts companyDefaultsFor): the
  // demo's own values for a /try test company; for a real one Purser Cloud's secure defaults (among them the call-back
  // on, X-PLAN-062), or a test run's own values where ENGINE_TEST_DEFAULTS is on.
  const defaults = companyDefaultsFor(tenantId, env.ENGINE_TEST_DEFAULTS === "on" ? TEST_RUN_DEFAULTS : CLOUD_COMPANY_DEFAULTS);
  const onDisk = async (): Promise<void> => { await ctx.storage.sync?.(); };
  const rule = keptSelfPay({ sql, tenantId, otherLedger });
  const host = new EngineHost({
    keepSelfPay: rule.keep,
    ...(sandbox ? { sandbox } : {}), keep: onDisk,
    bankNow: () => awx.routed.current, supplierBank: () => supplierBank(guard),
    // Which bank a payment is planned at, and whose its payee is: only the simulated one of both counts as practice.
    planBank: (payee: string) => (awx.routed.current === "simulated" && awx.routed.bankOfId("ben", payee) === "simulated" ? "simulated" : "airwallex"),
    others: (person: string | null) => otherDeciders(sql, tenantId, person, new Date()),
    decidesLong: (person: string) => askedBefore(sql, tenantId, person, new Date()),
    db, over, reader: parserOnly, rails: awx.rails, afterMoney: keepBank, payeeVerifier: awx.verifier,
    rp: { rpId: env.RP_ID, origin: env.ORIGIN }, company: { name: company.name, lang: company.language === "en" ? "en" : "nl", ...(company.country ? { country: company.country } : {}) }, tenantId,
    vault: blobVault(blobs, tenantId, accepted), feed: books.feed,
    ...withClaude(env, sql, tenantId),
    // The hands-on demo: the sample invoices, and a visitor's test company holds at most 8 documents.
    // Speed (12 Nov): on Pay no Claude review note for a try company; code writes it (the Payer agent's reason is on screen).
    // Open item A: a try company's approvals are held for its Pay step (cloud/src/engine/routes.ts), so its resume never begins one.
    samples: SAMPLES, ...(tenantId.startsWith("t_try_") ? { maxDocuments: 8, reviewNoteOnPay: false, seedPaid: true, fxMarkupBps: TRY_FX_QUOTE_MAX_MARKUP_BPS, aloneLimit: TRY_ALONE_LIMIT, approvalsHeldForPay: true } : {}),
    companyDefaults: defaults,
    demoCompany: isDemoCompany(tenantId),
    // Speed (13 Nov, the owner's yes): the Payer proposes while the invoice is filed; Pay reads that answer when it is
    // finished and the plan is the same case. Its calls count against the same caps, and it runs only with room to spare.
    earlyPayer: true,
    // 1 Jan 2027: and held invoices are worked out beside everything else (src/engine/casework.ts), on the same terms.
    casework: true,
    notaryGenesis: notaryGenesisFor(env.PURSER_NOTARY_GENESIS_BY_TENANT, tenantId),
    // The pilot in 5 minutes (../try/pilotFiveCompany.ts), last so it wins: its document cap, no seeded history, the
    // visitor's own limit, and a real company's "require Face ID and a post-quantum key".
    ...pilotFive,
  });
  // A payment that went to a bank after that point is unknown until the bank is read, never "not started" (./payoutsKept.ts).
  // Before the revocations: a key revoked since does not send a payment back that may be paid.
  await reapplyKeptPayouts({ db, sql, tenantId, atAirwallex: (id) => actStore.set(`req:${id}`, { bank: "airwallex", twin: null }) });
  // P07-023: approval keys revoked after the point this object was restored to are revoked again before it acts, with
  // the key log on or off. A D1 that cannot be read fails the open (cloud/src/keylog/revocations.ts).
  const keptRevocations = await reapplyKeptRevocations({ db, sql, tenantId, host, notice, otherLedger });
  // A person's stop set after the point this object was restored to stands again before it acts (./stopsKept.ts).
  const keptStops = await reapplyKeptStops({ db, sql, tenantId, otherLedger });
  // And a signed payment taken back after that point goes back again (./approvalsKept.ts).
  const keptEnds = await reapplyKeptEnds({ db, sql, tenantId, otherLedger });
  // And so does every payee Sentinel Guard froze (./freezesKept.ts).
  await reapplyKeptFreezes({ db, sql, tenantId, otherLedger });
  // The treasury's test money, once in the object's life (the Node engine seeds at its start, which is once in its life too).
  if (state.get("seeded") === null) {
    await host.seed();
    state.set("seeded", new Date().toISOString());
  } else if (!isDemoCompany(tenantId)) {
    // A company seeded before a secure default existed gets it at the engine's next start (5 Dec, controls A2: four eyes
    // above EUR 10,000.00; 10 Dec, X-PLAN-062: the call-back on), labelled, only where it has no value yet: a value the
    // CFO signed is never overwritten. The same defaults as a fresh seed (companyDefaultsFor, above).
    applyCompanyDefaults(db, defaults, new Date());
  }
  // And invoices are paid by themselves only where the ledger's rule is the one Purser Cloud kept (./selfPayKept.ts).
  await rule.reapply(db, new Date());
  const acts = airwallexActions({ host, db, rail: awx.routed, guard, store: actStore, caps: () => guard.caps() });
  // A key enrolled while the gateway did not answer is told now (./proofForGateway.ts); the start does not wait for it.
  if (env.AWX_GATEWAY && !await otherLedger()) void tellKeys(db, tenantId, env.AWX_GATEWAY, false);
  /** After an action that followed payments: the bank as it stands now is the one kept. */
  const kept = async <T>(action: Promise<T>): Promise<T> => { try { return await action; } finally { keepBank(); } };
  const propose = async (invoiceId: string, via?: ProposeVia, from?: "own_bank", personFirst?: string, by?: "pressed" | "self") => withAlonePayout(await afterProposal(await kept(acts.propose(invoiceId, via, from, personFirst, by)), tenantId, () => kept(host.sync())), (id) => host.terms(id),
      (proposalId, termsSha256, terms) => sandboxPayout({ ...payoutKit, source: payoutOn ? payoutKit.source : null, proposalId, termsSha256, terms }));
  const api: EngineApi = {
    // The company's checkpoint starts afresh, from D1, with the rest of its checkpoints' state (security review item 4).
    status: async () => {
      const st = await host.status();
      return checkpoints.on ? { ...st, audit_checkpoints: { ...st.audit_checkpoints, resets: await checkpointResets(sql, tenantId) } } : st;
    },
    seed: async () => host.seed(),
    upload: async (doc) => host.upload(doc),
    invoices: async (o) => { await host.askSupplierBank(); return host.invoices(o); },
    peers: async () => host.peers(),
    finder: async (paid, refused) => host.finder(paid, refused),
    scanName: async (id) => host.scanName(id),
    monthEnd: async (m) => host.monthEnd(m),
    monthEndPress: async (p) => host.monthEndPress(p),
    monthEndLook: async (m) => host.monthEndLook(m),
    monthEndPackage: async (m, names, lang) => host.monthEndPackage(m, names, lang),
    statement: async (id, paid, refused, unsure) => host.statement(id, paid, refused, unsure),
    statementText: async (text, paid, refused, unsure) => host.statementText(text, paid, refused, unsure),
    invoice: async (id) => { await host.askSupplierBank(); return host.invoice(id); },
    // 16 Nov: the agent's own payment within the limit, once paid on the simulated bank, also asked of the Airwallex
    // sandbox as the signed one is (./livePayout.ts withAlonePayout); without the binding, the note says why not.
    // 2 Dec (should-fix 6): an outside agent's key id is checked before anything is filed, and written by the engine in the
    // proposal's own transaction (src/engine/requestedBy.ts).
    propose: async (invoiceId, via, from, personFirst, by) => propose(invoiceId, via, from, personFirst, by),
    // 1 Jan 2027: the same propose, started by the CFO's signed rule (src/engine/selfPay.ts), which only makes it stricter.
    selfPay: async (invoiceId) => host.selfPay(invoiceId, () => propose(invoiceId, undefined, undefined, undefined, "self")),
    selfPayState: async (of) => host.selfPayState(of),
    proposal: async (id) => host.proposal(id),
    // The Worker hands the request's relying party (../hostOrigin.ts); one it may not use is not taken: the object's own is.
    passkeyStart: async (rp, add, by) => host.passkeyStart(rp && rpAllowed(rp, own) ? { rpId: rp.rpId, origin: rp.origin } : undefined, add ? { person: add.person } : undefined, by ? { person: by.person } : undefined),
    passkeyFinish: async (a) => { const out = await host.passkeyFinish(a); if (out.ok && env.AWX_GATEWAY) await tellKeys(db, tenantId, env.AWX_GATEWAY, false); return out; },
    securityKeyStart: async (a) => host.securityKeyStart({ label: a.label, person: a.person, ...(a.rp && rpAllowed(a.rp, own) ? { rp: { rpId: a.rp.rpId, origin: a.rp.origin } } : {}) }),
    securityKeyFinish: async (a) => host.securityKeyFinish(a),
    proposeSecondKey: async (changes, by, byId) => host.proposeSecondKey(changes, by, byId),
    emergencyStop: async (stop, by, byId) => host.emergencyStop(stop, by, byId),
    paymentStop: async (a) => host.paymentStop(a),
    paymentStart: async (by, byId) => host.paymentStart(by, byId),
    approve: async (a) => kept(acts.approve(a)),
    securitySettings: async () => host.securitySettings(),
    moneySlo: async (d) => host.moneySlo(d),
    sealedCount: async () => ledgerSealed(db),
    changeSecurity: async (changes, a) => host.changeSecurity(changes, a),
    proposeCooldown: async (minutes, by, byId) => host.proposeCooldown(minutes, by, byId),
    policyWaits: async () => host.policyWaits(),
    policyWaitConfirm: async (a) => host.policyWaitConfirm(a),
    policyWaitStop: async (a) => host.policyWaitStop(a),
    cancel: async (proposalId, by) => host.cancel(proposalId, by),
    removeLine: async (a) => kept(host.removeLine(a)),
    retry: async (proposalId, o) => kept(acts.retry(proposalId, o)),
    confirmation: async (a) => host.confirmation(a),
    releaseHold: async (a) => host.releaseHold(a),
    guardHold: async (a) => host.guardHold(a),
    guardFreeze: async (a) => host.guardFreeze(a),
    guardFrozen: async () => frozenForRows(host.guardFrozen(), otherLedger),
    guardPause: async (a) => host.guardPause(a),
    guardPaused: async () => frozenForRows(host.guardPaused(), otherLedger),
    alarmPause: async (a) => host.alarmPause(a),
    sync: async () => kept(host.sync()),
    syncBeside: async () => kept(host.syncBeside()),
    ...books.actions(host),
    events: async (after, limit) => host.events(after, limit),
    newestEvent: async () => host.newestEvent(),
    vaultFiles: async () => host.vaultFiles(),
    vaultFile: async (path) => host.vaultFile(path),
    forgetPasskey: async (person, o) => host.forgetPasskey(person, o),
    admitPasskey: async (person) => host.admitPasskey(person),
    notaryRevoke: async (revocations, lost) => host.notaryRevoke(revocations, lost),
    notaryDevice: async (a) => host.notaryDevice(a),
    notaryReenrolRequest: async (a) => host.notaryReenrolRequest(a),
    notaryReenrolments: async () => host.notaryReenrolments(),
    notaryReenrolTold: async (id) => host.notaryReenrolTold(id),
    notaryReenrolProve: async (a) => host.notaryReenrolProve(a),
    notaryReenrolConfirm: async (a) => host.notaryReenrolConfirm(a),
    notaryReenrolCancel: async (a) => host.notaryReenrolCancel(a),
    notaryEvidence: async (device) => host.notaryEvidence(device),
    notaryWithdraw: async (a) => host.notaryWithdraw(a),
    notaryAttestNonce: async (device) => host.notaryAttestNonce(device),
    notaryTakenBack: async () => host.notaryTakenBack(),
    notaryDeviceView: async () => host.notaryDeviceView(),
    notaryAttest: async (a) => host.notaryAttest(a),
    revokeKey: async (a) => host.revokeKey(a),
    pqLegStart: async (a) => { const rp = a.rp && rpAllowed(a.rp, own) ? a.rp : { rpId: own.rpId, origin: own.origin }; return host.pqLegStart({ person: a.person, rpId: rp.rpId, origin: rp.origin }); },
    pqLegFinish: async (a) => host.pqLegFinish(a),
    pqLegWraps: async (person) => host.pqLegWraps(person),
    pqLegRevoke: async (a) => host.pqLegRevoke(a),
    pqLegRecoveryRequest: async (a) => host.pqLegRecoveryRequest(a),
    pqLegRecoveryConfirm: async (a) => host.pqLegRecoveryConfirm(a),
    pqLegRecoveryCancel: async (a) => host.pqLegRecoveryCancel(a),
    samples: async () => host.samples(),
    uploadSample: async (key) => host.uploadSample(key),
    clearHold: async (id, twins) => host.clearHold(id, twins),
    rejectHold: async (id, credential) => host.rejectHold(id, credential),
    rejectInvoice: async (a) => host.rejectInvoice(a),
    acceptCredit: async (a) => host.acceptCredit(a),
    changeBooking: async (a) => host.changeBooking(a),
    booking: async (a) => host.booking(a),
    rejectionFrees: async (id) => host.rejectionFrees(id),
    releaseCopyMatch: async (a) => host.releaseCopyMatch(a),
    // The clerk who corrects an invoice may not start a sync: the read model is fed here, so the page shows it at once.
    reconExceptions: async () => host.reconExceptions(),
    reconException: async (a) => host.reconException(a),
    exceptionsOverdue: async (told) => host.exceptionsOverdue(told),
    purchaseOrders: async () => host.purchaseOrders(),
    recordOrder: async (a) => { const r = await host.recordOrder(a); if (r.ok) await kept(host.sync()); return r; },
    correctInvoice: async (a) => { const r = await host.correctInvoice(a); if (r.ok) await kept(host.sync()); return r; },
    readInvoiceAgain: async (a) => { const r = await host.readInvoiceAgain(a); if (r.ok && r.read) await kept(host.sync()); return r; },
    stoppedFiles: async () => host.stoppedFiles(),
    deleteStoppedFile: async (a) => host.deleteStoppedFile(a),
    letFileIn: async (a) => { const r = await host.letFileIn(a); if (r.ok) await kept(host.sync()); return r; },
    askPayeeBank: async (a) => host.askPayeeBank(a),
    payees: async () => host.payees(),
    payeeOnFile: async (id) => host.payeeOnFile(id),
    negotiated: async (r, f) => host.negotiated(r, f),
    agreed: async (x, f) => host.agreed(x, f),
    suppliers: async () => host.suppliers(),
    compose: async (input) => host.compose(input),
    fileSandbox: async (doc, inbox, sha, practice) => host.fileSandbox(doc, inbox, sha, practice),
    sandboxPaper: async (doc) => host.sandboxPaper(doc),
    sandboxDocument: async (doc, earlier) => host.sandboxDocument(doc, earlier),
    readFiled: async (sha) => host.readFiled(sha),
    knownMailSender: async (address) => host.knownMailSender(address),
    // Never a wipe (money-path review): refused while a payout at Airwallex is not reconciled, or any payment is unsettled.
    doNotPay: async (a) => host.doNotPay(a),
    outside: async (a) => host.outside(a),
    clearInvoiceHold: async (a) => host.clearInvoiceHold(a),
    releaseDebit: async (a) => host.releaseDebit(a),
    practiceCopy: async (id, by) => host.practiceCopy(id, by),
    practiceLimit: async (by, on) => host.practiceLimit(by, on),
    sandboxReset: async (by) => host.sandboxReset(by, acts.reconcilable()),
    // The terms, and beside them the note on the quote they carry (live from the Airwallex sandbox, or the recorded rate).
    terms: async (id) => {
      const t = host.terms(id);
      const note = t && fx ? fx.noteFor(t.terms) : null;
      return t && note ? { ...t, fx_quote: note } : t;
    },
    // Step 2 (./livePayout.ts): a paid test payment, once its signature was verified, also asked of the Airwallex sandbox
    // as one transfer (test money), under the switch awx_payout; the note on it comes with the answer.
    paySigned: async (id, sent, credential, pq) => {
      const out = await kept(acts.runAt(id, () => host.paySigned(id, sent, credential, pq)));
      if (!payoutFor || !out || "bad" in out || (out.outcome !== "paid" && out.outcome !== "paid_once")) return out;
      const t = host.terms(id);
      if (!t) return out;
      const note = await payoutFor(id, t.terms_sha256, t.terms as unknown as Record<string, unknown>);
      return { ...out, airwallex_payout: note };
    },
    payoutSimulate: async (proposalId) => payoutOn ? simulatePayout({ ...payoutKit, proposalId }) : { ok: false as const, reason: "no_binding" as const, note: null },
    addSupplier: async (invoiceId, v) => kept(acts.addSupplier(invoiceId, v)),
    practiceSupplier: async (invoiceId, v) => kept(acts.practiceSupplier(invoiceId, v)),
    proposeBatch: async (ids) => afterProposal(await kept(acts.proposeBatch(ids)), tenantId, () => kept(host.sync())),
    depositIn: async (a) => kept(acts.depositIn(a)),
    airwallex: async () => acts.view(),
    exportBatch: async () => host.exportBatch(),
    exportPdf: async () => host.exportPdf(),
    bankFile: async (id, by) => host.bankFile(id, by),
    ownBankFlags: async (id, answer) => host.ownBankFlags(id, answer),
    clearOwnBankCheck: async (a) => host.clearOwnBankCheck(a),
    fileToThrow: async (id) => host.fileToThrow(id),
    throwAwayFile: async (a) => host.throwAwayFile(a),
    ownAccount: async () => host.ownAccount(),
    setOwnAccount: async (a) => host.setOwnAccount(a),
    dossier: async (id) => host.dossier(id),
    dossierPdf: async (id) => host.dossierPdf(id),
    proofOutline: async (period, maxRows) => host.proofOutline(period, maxRows),
    proofRows: async (a) => host.proofRows(a),
    evidence: async (id) => host.evidence(id),
    evidenceReveal: async (id) => host.evidenceReveal(id),
    shadow: async (csv, o) => host.shadow(csv, o),
    importBankStatement: async (xml, by, onlyWithFile) => host.importBankStatement(xml, by, onlyWithFile),
    keyLog: async (q) => keyLogAnswer(db, q ?? {}, new Date()),
    approvalLog: async (q) => approvalLogAnswer(db, q ?? {}),
    callbacks: async () => host.callbacks(),
    phoneOnFile: async (id) => host.phoneOnFile(id),
    callbackContactAdd: async (a) => host.callbackContactAdd(a),
    callbackPhoneFound: async (a) => host.callbackPhoneFound(a),
    callbackContactExport: async (id) => host.callbackContactExport(id),
    accountTokens: async (hashes) => host.accountTokens(hashes),
    personSearch: async (q, after) => host.personSearch(q, after),
    mailsWithDocument: async (ids) => host.mailsWithDocument(ids),
    callbackContactErase: async (a) => host.callbackContactErase(a),
    callbackOpen: async (a) => host.callbackOpen(a),
    callbackStatement: async (a) => host.callbackStatement(a),
    callbackRecord: async (a) => host.callbackRecord(a),
    billCalls: async () => host.billCalls(),
    billCall: async (id) => host.billCall(id),
    billCallWithdrawStatement: async (a) => host.billCallWithdrawStatement(a),
    billCallWithdraw: async (a) => host.billCallWithdraw(a),
    billCallStatement: async (a) => host.billCallStatement(a),
    billCallRecord: async (a) => host.billCallRecord(a),
    // The object does this itself (it must also forget this host); here for the interface's sake.
    wipe: async () => { await storage.deleteAll(); },
  };
  // Open item A: a restart's resume, for the object's alarm only (not one of the actions the Worker may ask for): each
  // proposal at the bank it was planned at (src/engine/awxActions.ts), the bank kept after it, its checkpoint anchored.
  // Items D and E in the Cloud: the hourly reconciliation of the payouts open at Airwallex, for the object's alarm only,
  // reads only (src/payouts/reconcileOpen.ts through src/engine/awxActions.ts), but for a refused batch's draft, which it
  // deletes there (src/executors/batchDrafts.ts); the simulated bank is never read.
  const restart = canaryReporting(anchoring({
    resume: async () => kept(acts.resume()),
    settleLeft: async () => { await kept(acts.settleLeft()); },
    // The PDFs a busy isolate did not get to (22 Dec 2026), then where the payments stand and the read model, as after an upload.
    readAgain: async () => { if (await host.readAgain({ keep: onDisk })) await kept(host.sync()); },
    reconcile: async () => ({ adopted: (await acts.reconcile()).adopted.filter((a) => a.outcome === "adopted").length }),
  }, checkpoints), { db, sql, tenantId, state });
  // With checkpoints on, after each action the latest checkpoint it wrote is kept in D1 too. After each action, a canary
  // account found in it (src/policy/canary.ts) is this company's tamper alarm in the security log (./canaryAlarm.ts).
  // After each action too, the key log's new heads go to the witness and D1, and its new events and alarms to the owners.
  // And after each action, any revocation it made is mirrored to D1 before it answers (fail closed when D1 refuses).
  // Every action, the resume and the reconciliation run after the sanctions list in force was checked (./sanctionsLoad.ts).
  // And each with the company's file key fetched before it, and what did not open told after it (./fileKey.ts).
  // 26 Dec 2026: and after the FIDO Alliance's list of unsafe kinds of approval key was (./keyModelsLoad.ts).
  await companyFiles.leave();
  const keyModels = cloudKeyModels({ db, sql, tenantId, notice, otherLedger });
  const lists = { ensure: async () => { await sanctions.ensure(); await keyModels.ensure(); } };
  const screened = withAuditCopy(withEngineFiles(withSanctionsList(restart, lists), companyFiles), copy);
  return { api: withAuditCopy(withEngineFiles(withSanctionsList(canaryReporting(endMirroring(revocationMirroring(stopMirroring(keyLogging(anchoring(api, checkpoints), keyLog), { sql, tenantId, at: () => ({ db, stops: keptStops.known }) }), { db: () => db, sql, tenantId, known: () => keptRevocations.known, held: () => keptRevocations.held }), { sql, tenantId, at: () => ({ db, ended: keptEnds.known }) }), { db, sql, tenantId, state }), lists), companyFiles), copy), resume: screened.resume, pending: () => host.resumable(), reconcile: screened.reconcile, reconcilable: () => acts.toRead(), settleLeft: screened.settleLeft, unsettled: () => host.unsettled(), readAgain: screened.readAgain, notesSettled: () => host.notesSettled(), readAgainAt: () => host.readAgainAt() };
}

/** Claude under the caps when the Worker says so (ENGINE_CLAUDE "on"); otherwise nothing, and the parser reads. */
function withClaude(env: HostEnv, sql: ReturnType<typeof d1Sql>, tenantId: string) {
  // The demo's own switches and the company's pool (./tryClaude.ts), the ones the start answer's mode is read from.
  const claude = tryClaudeAccess({
    OTHER_READER: otherReader() ?? undefined, ENGINE_CLAUDE: env.ENGINE_CLAUDE, KIT11_ANTHROPIC_API_KEY: env.KIT11_ANTHROPIC_API_KEY ?? process.env.KIT11_ANTHROPIC_API_KEY, ANTHROPIC_GATEWAY_URL: env.ANTHROPIC_GATEWAY_URL ?? process.env.ANTHROPIC_GATEWAY_URL,
    AI_BEDROCK_REGION: env.AI_BEDROCK_REGION ?? process.env.AI_BEDROCK_REGION, AI_BEDROCK_MODELS: env.AI_BEDROCK_MODELS ?? process.env.AI_BEDROCK_MODELS, AWS_BEARER_TOKEN_BEDROCK: env.AWS_BEARER_TOKEN_BEDROCK ?? process.env.AWS_BEARER_TOKEN_BEDROCK,
  }, sql, tenantId);
  return claude ? { claude } : {};
}
