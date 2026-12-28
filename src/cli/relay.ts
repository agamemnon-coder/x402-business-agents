// npm run relay [-- --enrol [--replace]] [-- --local] [-- --once]
// Connects this ledger (KIT11_DB) to the relay Worker, so the dashboard and passkey approvals work on a phone at
// one fixed address. Every approval the phone sends is verified here, against the pinned passkey and the exact
// terms hash, before anything is decided; then the executor runs as with the local approval page.
//   --enrol    opens a ten-minute window and prints a one-time code for enrolling the approver's passkey
//   --replace  with --enrol: the new passkey replaces the enrolled one once it is enrolled
//   --local    no Cloudflare: serves the same relay on http://localhost:4400 (KIT11_RELAY_PORT) for a laptop
//   --ended-checked=<id>   a new machine without its list of what was ended: a person looked (src/cloudsync/ended.ts)
//   --once     one sync (and the executions it starts), then exit

// First: secrets from the store, none in a .env in the clear, the ledger on an encrypted volume (src/ops/startGate.ts).
import "../ops/runnerStart.js";
import { envWithoutOrigin, MONEY_EVENTS } from "../provenance/origin.js";
import { displayKey, displayKeyFingerprint } from "../relay/sign.js";
import { reconcile } from "../finance/reconcile.js";
import { certifyPending } from "../metal/finality.js";
import { adoptRailFromEnv, reconcileSourcesFromEnv } from "../finance/sources.js";
import { adoptRequested } from "../payouts/webhookAdopt.js";
import { resolveSettlements } from "../finance/settlements.js";
import { redactSecrets } from "../lib/redact.js";
import { keyPath } from "../metal/agentCli.js";
import { randomBytes } from "node:crypto";
import { openDb } from "../db/open.js";
import { execute } from "../executors/index.js";
import { useNotaryLinkFromEnv } from "../notary/client.js";
import { recoverHolds } from "../policy/holds.js";
import { recoverRecordPulls } from "../agents/sourcing.js";
import { resumeInterrupted } from "../policy/saga.js";
import { health, RECONCILE_EVERY_MS } from "../ops/health.js";
import { ownerChannels } from "../ops/alarmNotice.js";
import { mdsFeedTick } from "../passkey/mdsFeed.js";
import { checkpointStatus, checkpointTick } from "../audit/checkpointer.js";
import { audit as auditRow } from "../audit/log.js";
import { MONEY_SLI_EVERY_MS, recordMoneySli } from "../ops/moneySli.js";
import { openEnrolment } from "../passkey/ledger.js";
import { loadRunnerSealKey } from "../passkey/sealKeyFile.js";
import { cryptoPosture, cryptoPostureWarning } from "../ops/cryptoPosture.js";
import { enrolLink, relayConfig, viewerLink, type RelayConfig, mfaOn } from "../relay/config.js";
import { startLocalRelay } from "../relay/local.js";
import { RELAY_KEY_FILE_ENV, RunnerKeyFile } from "../relay/runnerKey.js";
import { RelayRunner } from "../relay/runner.js";
import { refreshSecureTime, secureTimeRequired } from "../time/secureClock.js";
import { udpThenTcp } from "../time/roughtimeTransport.js";
import { approvalNotifierFromEnv, NOTIFY_ENV, notifyTargetsFromEnv } from "../integrations/approvalNotify.js";
import { CONFIRMATION_KEY, recordConfirmationChannels } from "../policy/confirmationGate.js";
import { policyValue } from "../policy/rules.js";
import { Tools } from "../claude/tools.js";
import { draftPolicyFromText, draftSummary } from "../policy/fromText.js";
import { recoverTaskCards, relayAsk } from "../agents/askPurser.js";
import { pollQuarantine } from "../policy/quarantine.js";
import { LiveReceivePolicy } from "../metal/receivePolicy.js";
import { issuingFromEnv } from "../airwallex/issuing.js";
import { assertRoleKeys } from "../airwallex/keyScopes.js";
import { recordRoleKeys, roleKeyStates } from "../airwallex/roleKeysAudit.js";
import { cardPollMs, cardRows, pollCardTransactions, recoverCardWindows, syncCardsIfChanged } from "../policy/cards.js";
import { readCardMoney } from "../policy/cardMoney.js";
import { cardAskLoop } from "../relay/cardAsks.js";
import { secretsOfFile } from "../lib/secretOverlap.js";
import { changeCheckpointKeyWhenDue, finishCheckpointKeyChange } from "../audit/checkpointRotation.js";
import { cloudTargetFromEnv } from "../lib/cloudTokens.js";
import { renewCloudKey } from "../cloudsync/keyRenewal.js";
import { CloudKeyFile } from "../lib/cloudKeyFile.js";
import { bringEnded, EndedUnknown, sendEnded } from "../cloudsync/ended.js";
import { ENDED_FILE, EndedKept } from "../ops/endedKept.js";
import { REMOTE_AUTH_SECRET_FILE } from "../airwallex/remoteAuthConfig.js";
import { handleAirwallexHook } from "../policy/cardHooks.js";
import { WEBHOOK_SECRET_FILE } from "../airwallex/webhooks.js";
import { existsSync, readFileSync } from "node:fs";
import { agentsOn, autonomyOn, passkeyOwnersOn } from "../config/agents.js";
import { ownersBudget, ownersRefusals } from "../metal/ownersBudget.js";
import { spawn, type ChildProcess } from "node:child_process";
import { resolve } from "node:path";
import { meetNewDeclines } from "../agents/declineTrigger.js";
import { pausedCredential, pausesNotRevoked, resumesUnknown, syncPauses } from "../policy/pause.js";
import { LivePauseChain } from "../metal/pauseChain.js";
import { osProcesses } from "../ops/processes.js";
import { asWorldGroup, holdRunnerLock } from "../ops/runnerLock.js";
import { openDecisions } from "../agents/disputeDecision.js";
import { HubLoop } from "../hub/consult.js";
import { cooldownMinutes } from "../policy/cooldown.js";
import { t0Enabled, t0SinkFor } from "../accounting/t0Sink.js";
import { hubDecisionsEnabled, hubPushEnabled } from "../hub/config.js";

// One world, one runner, one process group (2 November: a stop reached only a wrapper, another world's runner ran on).
// Outside a world's group this starts itself again as the leader of a new one; then it takes the ledger's runner lock,
// so a second runner on the same ledger refuses to start. `npm run stop -- <world>` stops exactly this group.
// The ledger is always named (as `up` requires): a runner on a default path would be a world nobody can find to stop.
if (!process.env.KIT11_DB) {
  console.error("npm run relay needs KIT11_DB (the world's ledger), so the world can be found and stopped (npm run stop -- <world>).");
  process.exit(2);
}
const group = await asWorldGroup();
const db = openDb();
holdRunnerLock(db, db.name, "relay", group, osProcesses);
// What was removed on this runner, kept beside its keys (src/ops/endedKept.ts): an older copy of the ledger put back in
// place brings back no removed passkey, revoked agent, replaced key or payment that was taken back. Before anything runs.
// A machine whose file is gone or older takes the missing lines from Purser Cloud first (src/cloudsync/ended.ts).
const endedTarget = process.argv.includes("--local") ? null : cloudTargetFromEnv();
try {
  const checked = process.argv.find((a) => a.startsWith("--ended-checked="))?.slice("--ended-checked=".length);
  const n = await bringEnded(db, keyPath(ENDED_FILE), endedTarget, checked ? { checked } : {});
  if (n) console.warn(`${new Date().toISOString().slice(11, 19)} ended    ${n} line(s) of what was ended on this runner came from Purser Cloud: this machine did not have them`);
} catch (e) {
  if (!(e instanceof EndedUnknown)) throw e;
  console.error(`the runner waits for you: ${e.message}`);
  process.exit(3);
}
const ended = new EndedKept(db, keyPath(ENDED_FILE));
for (const e of ended.open()) console.warn(`${new Date().toISOString().slice(11, 19)} ended    ${e.kind.replace(/_/g, " ")} ${e.ref.slice(0, 16)} was live again in this ledger and is ended again: the ledger is an earlier copy. Compare it with the bank before anything is paid (npm run reconcile)`);
// A change of the checkpoint key that a crash cut off is finished before anything is signed (src/audit/checkpointRotation.ts).
if (await finishCheckpointKeyChange(db)) console.warn(`${new Date().toISOString().slice(11, 19)} audit    the change of the checkpoint key was finished: the new key signs`);
// The enrolment seal key, from outside the ledger (src/passkey/sealKeyFile.ts): only sealed passkeys decide anything.
loadRunnerSealKey();
// The post-quantum notary link (src/notary/linkSetup.ts): configured, every co-signature ask and bank-key release goes
// over it, never in plaintext; a half or malformed configuration refuses them (payments wait). Not configured: HTTPS.
const notaryLink = useNotaryLinkFromEnv(db);

const args = process.argv.slice(2);
const once = args.includes("--once");
let cfg: RelayConfig;
if (args.includes("--local")) {
  // A fresh token each start, unless the caller keeps one across restarts (the dry run restarts the runner on purpose;
  // a new token would void the phones' viewer link). The hosted relay keeps its own token anyway.
  const kept = process.env.KIT11_LOCAL_RELAY_TOKEN ?? "";
  if (kept && !/^[0-9a-f]{64}$/.test(kept)) throw new Error("KIT11_LOCAL_RELAY_TOKEN must be 64 hex characters");
  const token = kept || randomBytes(32).toString("hex");
  const { url } = await startLocalRelay({ port: Number(process.env.KIT11_RELAY_PORT ?? 4400), token });
  cfg = { url, origin: url, rpId: new URL(url).hostname, token };
} else {
  cfg = await relayConfig();
}

const label = process.env.KIT11_APPROVER ?? "max";
const stamp = () => new Date().toISOString().slice(11, 19);
console.log(`relay    ${cfg.url}/  (approvals ${cfg.url}/approve/<id>; ledger ${process.env.KIT11_DB ?? "data/kit11.sqlite"})`);
console.log(`notaries ${notaryLink === "link" ? "over the post-quantum link (PURSER_NOTARY_LINK_SEED, _PINS)" : "over HTTPS (no notary link configured)"}`);
const signer = displayKey(keyPath("relay-display-key.pem"));
console.log(`viewer   ${viewerLink(cfg, signer.publicSpki)}  (open once on each device: it unlocks the dashboard and pins this runner's key; it approves nothing${mfaOn() ? "; with MFA on it reads only and expires after next week: the CFO's actions need a passkey sign-in" : ""})`);
console.log(`key      ${displayKeyFingerprint(signer.publicSpki)}  (this runner's key; each run has its own, and a phone that knew another asks once before it uses this one)`);
// Outside audit 1.4: signed audit checkpoints (src/audit/checkpointer.ts), on when PURSER_CHECKPOINT_KEY_FILE is set.
console.log(`audit    checkpoints ${checkpointStatus(db)}`);
// Posture review (4 Dec): an integrity key unset is never silent (src/ops/cryptoPosture.ts; /health crypto_posture too).
const postureWarning = cryptoPostureWarning(cryptoPosture(db));
if (postureWarning) console.warn(postureWarning);
// D20: under MFA the viewer link changes every Monday; print the new one, so devices can renew without a restart.
if (mfaOn()) {
  let shown = viewerLink(cfg, signer.publicSpki);
  setInterval(() => {
    const next = viewerLink(cfg, signer.publicSpki);
    if (next !== shown) { shown = next; console.log(`${stamp()} viewer   a new week, a new link (last week's still works for seven days): ${next}`); }
  }, 3_600_000).unref();
}
if (args.includes("--enrol")) {
  const { window, code } = openEnrolment(db, { rpId: cfg.rpId, origin: cfg.origin, replace: args.includes("--replace") });
  // One link: the enrolment page with the viewer key and this runner's pin, so the phone needs no viewer link first.
  console.log(`ENROL    on the phone open ${enrolLink(cfg, signer.publicSpki)} and type ${code} (valid until ${window.expires_at.slice(11, 19)} UTC, five tries)`);
}

// Block 1 (KIT11_PASSKEY_OWNERS=on): an approved owners_execute is relayed behind the owners call budget
// (src/metal/ownersBudget.ts). Said at the start, so a missing setting shows before anyone signs with Face ID.
if (passkeyOwnersOn()) {
  const missing = ownersRefusals(process.env);
  if (missing.length) console.log(`owners   on-chain signing is on, but nothing is relayed until this runner has ${missing.join("; ")}. An approved proposal stays approved and runs at the next start.`);
  else { const b = ownersBudget(); console.log(`owners   relays behind the call budget: ${b.used()} of ${b.budget} lines in the call log used in this world`); }
}

// Airwallex's webhooks reach the relay; with the secret here too, the runner checks each one again and records it.
// While a new subscription takes over the file holds two, and either signature is taken (src/lib/secretOverlap.ts).
const secretFile = (name: string) => (existsSync(keyPath(name)) ? secretsOfFile(readFileSync(keyPath(name), "utf8"), name) : []);
const hookSecret = secretFile(WEBHOOK_SECRET_FILE);
console.log(`webhooks ${hookSecret.length ? "on: card transactions arrive from Airwallex as they happen" : "off (npm run cards -- webhook); card transactions come from the poll"}`);
// Block 5.2: with the agents on, a new card decline (from a webhook or the poll) starts the agent whose card it is.
// One at a time; each decline is claimed once, so the CLI that caused it and this runner never both act on it.
let declines: Promise<void> = Promise.resolve();
const meetDeclines = () => {
  if (!agentsOn()) return;
  declines = declines.then(async () => {
    for (const m of await meetNewDeclines(db, { by: "runner" })) console.log(`${stamp()} agent    ${m.source === "claude" ? "card decline met by the agent" : "card decline met by code"}${m.proposal_id ? `: ${m.proposal_id} waits for the CFO` : ": no raise"}`);
  }).catch((e: Error) => console.log(`${stamp()} agent    card decline: ${redactSecrets(e.message).slice(0, 200)}`));
};
// Open item D (docs/security/approval-resilience.md): a payout webhook that names the request_id of a payout row never
// answered asks for it to be read at Airwallex; it is adopted only if it is exactly this payout (src/payouts/webhookAdopt.ts).
// Made after each webhook and with each reconciliation, one at a time, with the read role's key (GETs only).
let adoptRail: ReturnType<typeof adoptRailFromEnv> | undefined;
let adopting: Promise<void> = Promise.resolve();
const adoptDue = () => {
  adoptRail ??= adoptRailFromEnv();
  const rail = adoptRail;
  if (!rail) return;
  adopting = adopting.then(async () => {
    for (const a of await adoptRequested(db, rail)) {
      if (a.outcome !== "not_found") console.log(`${stamp()} adopt    payout ${a.request_id.slice(0, 8)}… ${a.outcome}${"transfer_id" in a ? ` (${a.transfer_id})` : ""}${"reason" in a ? `: ${redactSecrets(a.reason).slice(0, 200)}` : ""}`);
    }
  }).catch((e: Error) => console.error(`${stamp()} adopt    ${redactSecrets(e.message).slice(0, 200)}`));
};
const onHook = hookSecret.length ? (h: Parameters<typeof handleAirwallexHook>[1]) => { const line = handleAirwallexHook(db, h, hookSecret); meetDeclines(); adoptDue(); return line; } : undefined;
// The CFO's policy in plain words from the phone (P2): Opus drafts, code checks, and only tightening can come this way.
const draftPolicy = async (text: string) => {
  const r = await draftPolicyFromText(db, new Tools(db), text, new Date(), { tightenOnly: true });
  return { proposalId: r.proposal?.proposal_id ?? null, message: draftSummary(r) };
};
// Ask Purser (G): a chat message through the relay (the phone, or anyone with the viewer link) becomes, at most, a
// task card proposal that waits for Face ID; it never issues a card itself (review 30 Oct, HIGH-1).
const ask = (text: string, ticket: string) => relayAsk(db, new Tools(db))(text, ticket);
// Slack or Teams hears of each proposal that waits for the CFO, with a link to its passkey page and nothing that approves
// (src/integrations/approvalNotify.ts). The webhook URLs come from the environment only and are never printed.
const notify = approvalNotifierFromEnv(process.env, { fetch: (u, i) => fetch(u, i), link: (id) => `${cfg.url}/approve/${encodeURIComponent(id)}`, log: (line) => console.log(`${stamp()} ${line}`) }) ?? undefined;
console.log(`notify   ${notify ? "on: Slack or Teams hears of each proposal that waits for you, with a link to its passkey page; nothing in a message approves" : `off (${NOTIFY_ENV.slack}, ${NOTIFY_ENV.teams})`}`);
// 30 Nov (security review finding 2): the confirmation channels this runner has, recorded in the ledger. With none, a
// payment for a person is not filed unless the CFO opted out (approval.confirmation, src/policy/confirmationGate.ts).
recordConfirmationChannels(db, notifyTargetsFromEnv().targets.map((t) => t.channel));
if (!notify && policyValue(db, CONFIRMATION_KEY) !== "opted_out") console.log("confirm  no Slack or Teams webhook: a payment for a person to approve is not filed until one is set, or the CFO opts out (approval.confirmation)");
// 4 Dec (secure time): with time.secure_required on, Roughtime is measured before each approved proposal runs.
const secureTime = async (d: typeof db) => {
  if (!secureTimeRequired(d)) return;
  const r = await refreshSecureTime(d, { transport: udpThenTcp() });
  console.log(`${stamp()} time     ${r.ok ? `verified by ${r.outvoted.length ? "a quorum (outvoted: " + r.outvoted.join(", ") + ")" : "every server asked"}` : `no quorum: ${r.reason}`}`);
};
// The runner's own key for its syncs, replaced on a schedule (src/relay/runnerKey.ts). Never for the relay on this machine:
// it starts empty, with a new token, each time.
const syncKey = args.includes("--local") ? null : RunnerKeyFile.fromEnv({ root: resolve(import.meta.dirname, "../.."), relay: cfg.url, log: (line) => { console.log(`${stamp()} ${line}`); auditRow(db, "system", "relay_key", null, { line }); } });
console.log(`sync     ${syncKey ? "signed by this runner's own key too, replaced on a schedule" : `signed under the relay token alone (${RELAY_KEY_FILE_ENV} gives this runner a key of its own)`}`);
const runner = new RelayRunner({ db, cfg, fetch, execute, label, signer, onHook, draftPolicy, ask, notify, secureTime, syncKey, log: (line) => console.log(`${stamp()} ${line}`) });
let stopping = false;
// P13-026: Airwallex asks about each card charge while the shop waits; the relay hands the question here and this runner
// answers from its ledger, beside its syncs. Without the secret nothing is asked for, and the relay answers 503.
const cardAskSecret = secretFile(REMOTE_AUTH_SECRET_FILE);
console.log(`cards    ${cardAskSecret.length ? "asked first: Airwallex asks this runner about every card charge; no answer in time is a decline" : "not asked first (npm run cards -- remote-auth on); a card is frozen outside a purchase all the same"}`);
if (cardAskSecret.length && !once) void cardAskLoop({ db, cfg, fetch, secret: cardAskSecret, syncKey, stopped: () => stopping, log: (line) => console.log(`${stamp()} ${line}`) });
// D19: with the autonomous agents on, each agent runs as its own process beside the runner (npm run agent -- <name>);
// their lines go to this log, prefixed. They stop with the runner. They start after the recovery below, so the
// Support agent never carries out a dispute decision while the runner's own resume does.
let agentProcs: ChildProcess[] = [];
const startAgents = () => autonomyOn() ? (["sourcing", "support", "treasury"] as const).map((n) => {
  const child = spawn(process.execPath, ["--import", "tsx", resolve(import.meta.dirname, "agent.ts"), n], { env: envWithoutOrigin(), stdio: ["ignore", "pipe", "pipe"] });
  const out = (b: Buffer) => { for (const l of b.toString().split("\n")) if (l.trim() && !/ExperimentalWarning|trace-warnings/.test(l)) console.log(`agent    ${redactSecrets(l).slice(0, 400)}`); };
  child.stdout.on("data", out);
  child.stderr.on("data", out);
  return child;
}) : [];
const stop = () => {
  if (stopping) return;
  stopping = true;
  for (const c of agentProcs) c.kill("SIGTERM");
  console.log(`${stamp()} stopping; waiting for running executions`);
  // Deliver the last verdicts (an execution may just have finished) before leaving.
  void runner.idle().then(() => runner.syncOnce()).catch(() => undefined).then(() => process.exit(0));
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

// The agents' cards (K2): every few seconds, a limit the CFO changed goes to Airwallex, and new authorisations come
// in (the webhook, once set up, brings them sooner). A failure here is logged and tried again; it never stops the relay.
// Scoped Airwallex keys (src/airwallex/keyScopes.ts): a role key that Purser's code would use outside its scopes stops
// the runner here, at its start, before any card or payout call.
assertRoleKeys(process.env);
// Which role keys this runner holds, in its audit log (A8): only whether each is set, recorded when that changes.
if (recordRoleKeys(db, process.env)) console.log(`airwallex role keys ${Object.entries(roleKeyStates(process.env)).map(([r, s]) => `${r}: ${s}`).join(", ")} (recorded in the audit log)`);
const issuing = issuingFromEnv(db);
// awx-1: KIT11_CARD_POLL_MS=off leaves the transactions to the webhooks (each poll is a counted call); limits still sync.
const pollEvery = cardPollMs();
if (issuing) console.log(`cards    ${pollEvery === null ? "poll off: card transactions come from the webhooks" : `polled every ${pollEvery / 1000} s`}`);
let cardsAt = 0;
let polledAt = 0;
let cardsError = "";
// Card drill (20 Nov): at the start, every card is read back from Airwallex once and any purchase window a process left
// open when it died is closed, so a card thawed before a crash is frozen now. Retried at each tick until it succeeds.
let cardsRecovered = false;
async function cardsTick(): Promise<void> {
  if (!issuing || cardRows(db).length === 0 || Date.now() - cardsAt < 5000) return;
  cardsAt = Date.now();
  try {
    if (!cardsRecovered) {
      const r = await recoverCardWindows(db, issuing.rail);
      cardsRecovered = true;
      if (r.closed.length || r.changed.length) console.log(`${stamp()} cards    at start: ${r.closed.length ? `window(s) left open closed: ${r.closed.join(", ")}; ` : ""}synced at Airwallex: ${r.changed.join(", ") || "none"}`);
    }
    const synced = await syncCardsIfChanged(db, issuing.rail);
    if (synced.length) console.log(`${stamp()} cards    limits updated at Airwallex: ${synced.join(", ")}`);
    const fresh = pollEvery !== null && Date.now() - polledAt >= pollEvery ? (polledAt = Date.now(), await pollCardTransactions(db, issuing.rail)) : 0;
    // With the poll off, what a webhook asked for (settled in part, refunded, charged back) is still read.
    if (pollEvery === null) await readCardMoney(db, issuing.rail);
    if (fresh) console.log(`${stamp()} cards    ${fresh} new card transaction(s) from Airwallex`);
    if (fresh) meetDeclines();
    const orphans = await recoverTaskCards(db, issuing.rail);
    if (orphans) console.log(`${stamp()} cards    ${orphans} unfinished task card(s) frozen at Airwallex`);
    cardsError = "";
  } catch (e) {
    const message = redactSecrets((e as Error).message);
    if (message !== cardsError) console.error(`${stamp()} cards    ${message}`);
    cardsError = message;
  }
}

// A pull recording Metal's refusal (src/agents/sourcing.ts) runs in the world's process, not under this runner's lock:
// one left without an outcome by a process that ended is resolved here, at start and on every poll, once its timeout
// has passed (a started pull: an incident, its hold kept; one never started: not sent, its hold released).
function recordPullsTick(): void {
  try {
    const r = recoverRecordPulls(db);
    if (r.incidents + r.notSent) console.log(`${stamp()} recover  record pulls without an outcome: ${r.incidents} incident(s) (the Sourcing agent is stopped), ${r.notSent} never sent`);
  } catch (e) {
    console.error(`${stamp()} recover  ${redactSecrets((e as Error).message)}`);
  }
}

// The light reconciliation (finance item 5): a minute after start, then every hour (RECONCILE_EVERY_MS). Read-only;
// a difference is logged, raises an alarm and is shown on the dashboard.
let reconcileAt = Date.now() - RECONCILE_EVERY_MS + 60_000;
async function reconcileTick(): Promise<void> {
  if (Date.now() - reconcileAt < RECONCILE_EVERY_MS) return;
  reconcileAt = Date.now();
  try {
    const r = await reconcile(db, reconcileSourcesFromEnv(db));
    console.log(`${stamp()} reconcile ${r.checked} flows checked, ${r.differences.length} difference(s)${r.skipped.length ? `; not checked: ${r.skipped.join(", ")}` : ""}`);
  } catch (e) {
    console.error(`${stamp()} reconcile ${redactSecrets((e as Error).message)}`);
  }
  // A look-up a webhook asked for that found nothing yet, or failed, is made again here.
  adoptDue();
}

// The money SLIs (P20-032; docs/ops/slo.md 4 to 6): an hour after start, then daily, recorded in the audit log; a miss
// is an alarm on /health (money_sli_missed) until a later measurement meets every one again.
let sloAt = Date.now() - MONEY_SLI_EVERY_MS + 3_600_000;
function sloTick(): void {
  if (Date.now() - sloAt < MONEY_SLI_EVERY_MS) return;
  sloAt = Date.now();
  try {
    const s = recordMoneySli(db, new Date(), (event, payload) => auditRow(db, "system", event, null, payload));
    const missed = Object.entries(s.met).filter(([, v]) => !v).map(([k]) => k);
    console.log(`${stamp()} slo      money SLIs over ${s.window.days} days: ${missed.length ? `MISSED ${missed.join(", ")}` : "every one met"}`);
  } catch (e) {
    console.error(`${stamp()} slo      ${redactSecrets((e as Error).message)}`);
  }
}

// The FIDO Metadata Service, daily (P08-007; src/passkey/mdsFeed.ts): a key model reported revoked or compromised stops
// for new approvals and the owner is told; a late or unreachable feed changes nothing. It never holds up this loop.
const ownerNotify = ownerChannels(process.env, (url, init) => fetch(url, init));
let mdsRunning = false;
function mdsTick(): void {
  if (mdsRunning || once) return; // --once ends before a fetch would: it would only count as a failure
  mdsRunning = true;
  void mdsFeedTick(db, { fetchFn: (url, init) => fetch(url, init), now: new Date(), notify: ownerNotify }).then((r) => {
    if (r.ran) console.log(`${stamp()} mds      ${r.ok ? `FIDO metadata no ${r.applied.no} applied${r.applied.keys.length + r.applied.revoked.length ? `; ${r.applied.keys.length + r.applied.revoked.length} key(s) STOPPED` : ""}` : `not renewed (no key changes): ${redactSecrets(r.error)}`}`);
  }, (e: unknown) => console.error(`${stamp()} mds      ${redactSecrets((e as Error).message)}`)).finally(() => { mdsRunning = false; });
}

// Customer payments left "being settled" (src/finance/settlements.ts): every 5 minutes, not only with the hourly
// reconciliation, so a sale whose row a crash cut off is closed, or charged-with-no-delivery goes to the CFO, soon.
let settlementsAt = 0;
async function settlementsTick(): Promise<void> {
  if (Date.now() - settlementsAt < 5 * 60_000) return;
  settlementsAt = Date.now();
  try {
    const r = await resolveSettlements(db, reconcileSourcesFromEnv(db));
    for (const x of r.resolved) console.log(`${stamp()} settle   ${x.key.slice(0, 10)}… ${x.outcome}${x.outcome === "CHARGED" ? ": charged with no delivery recorded, owed back unless a person finds it was delivered" : ""}`);
  } catch (e) {
    console.error(`${stamp()} settle   ${redactSecrets((e as Error).message)}`);
  }
}

// Enterprise item 3: Metal's finality certificate for each new chain transaction in the ledger, every minute. Nodes keep
// them about 2 hours on testnet, so this must not wait for the hourly reconciliation. Read-only towards the chain.
let finalityAt = 0;
async function finalityTick(): Promise<void> {
  if (Date.now() - finalityAt < 60_000) return;
  finalityAt = Date.now();
  try {
    const r = await certifyPending(db);
    if (r.reported || r.not_kept || r.failed) console.log(`${stamp()} finality ${r.reported} reported certificate(s) stored${r.not_kept ? `, ${r.not_kept} no longer kept by the node` : ""}${r.failed ? `, ${r.failed} FAILED a check` : ""}`);
  } catch (e) {
    console.error(`${stamp()} finality ${redactSecrets((e as Error).message)}`);
  }
}

// B1: payments to the sweep wallet held in quarantine by Metal's receive policy, once it is set up; every 30 s.
let quarantineAt = 0;
let quarantineError = "";
async function quarantineTick(): Promise<void> {
  if (Date.now() - quarantineAt < 30_000 || !db.prepare("SELECT 1 FROM audit_log WHERE event = 'receive_policy.set'").get()) return;
  quarantineAt = Date.now();
  try {
    const held = await pollQuarantine(db, new LiveReceivePolicy());
    if (held) console.log(`${stamp()} metal    ${held} payment(s) from an unknown sender held in quarantine; return or accept with Face ID`);
    quarantineError = "";
  } catch (e) {
    const message = redactSecrets((e as Error).message);
    if (message !== quarantineError) console.error(`${stamp()} metal    ${message}`);
    quarantineError = message;
  }
}

// After a crash (backend review B2): first settle or release the holds the ledger can explain, then finish every
// money action left executing, from its last finished step. Nothing is sent twice: each step is keyed.
{
  const holds = recoverHolds(db);
  if (holds.settled + holds.released + holds.open) console.log(`${stamp()} recover  holds: ${holds.settled} settled, ${holds.released} released, ${holds.open} still open`);
  recordPullsTick();
  for (const r of await resumeInterrupted(db, execute)) console.log(`${stamp()} recover  ${r.id} resumed after a restart: ${redactSecrets(r.outcome)}`);
  // The Airi rail (KIT11_AIRI_RAIL=on): purchases a crash left open are looked up at the checkout or cancelled at Airi.
  if (process.env.KIT11_AIRI_RAIL === "on") {
    const { liveAiriDeps, fileLinkSink } = await import("../airi/deps.js");
    const { recoverAiriPurchases } = await import("../airi/purchase.js");
    const log = (line: string) => console.log(`${stamp()} ${line}`);
    const deps = liveAiriDeps(fileLinkSink(log), log);
    if (deps) {
      try {
        for (const r of await recoverAiriPurchases(db, deps)) console.log(`${stamp()} recover  Airi ${r.actionId}: ${r.status}`);
      } catch (e) {
        console.error(`${stamp()} recover  Airi purchases: ${redactSecrets((e as Error).message)}`);
      }
    }
  }
  // A dispute decision a restart cut off (refunds partly paid, the CFO's proposal not yet made): carried out now, once,
  // by the dispute flow from the ledger (npm run s2 -- --resume-only). It is never decided again.
  const undone = openDecisions(db);
  if (undone.length) {
    console.log(`${stamp()} recover  dispute decision(s) not fully carried out: ${undone.map((d) => d.dispute_id).join(", ")}; carrying out what is left`);
    // At most ten minutes: a hung refund or review must not keep the runner from starting (the alarm stays on /health).
    const code = await new Promise<number | string | null>((ok) => {
      const child = spawn(process.execPath, [resolve(import.meta.dirname, "../../node_modules/tsx/dist/cli.mjs"), resolve(import.meta.dirname, "s2.ts"), "--resume-only"], { env: envWithoutOrigin(), stdio: ["ignore", "pipe", "pipe"], timeout: 10 * 60_000 });
      const out = (b: Buffer) => { for (const l of b.toString().split("\n")) if (l.trim() && !/ExperimentalWarning|trace-warnings/.test(l)) console.log(`${stamp()} recover  ${redactSecrets(l).slice(0, 300)}`); };
      child.stdout.on("data", out);
      child.stderr.on("data", out);
      child.on("error", (e) => ok(e.message));
      child.on("exit", (c, sig) => ok(c ?? sig));
    });
    if (code !== 0) console.error(`${stamp()} recover  the dispute decision was not carried out (${code}); /health shows it until it is`);
  }
  // 4.2 A pause whose revoke failed or was cut off by a crash: finish it now (review of 4.2). Purser refused the agent
  // all along; this makes the chain refuse it too. A failure here stays a health alarm until it succeeds.
  if (agentsOn() && pausesNotRevoked(db).length + resumesUnknown(db).length) {
    try {
      const done = await syncPauses(db, new LivePauseChain(() => "resume-sync", (agent) => pausedCredential(db, agent)));
      if (done.length) console.log(`${stamp()} recover  paused agent(s) revoked on chain: ${done.join(", ")}`);
    } catch (e) {
      console.error(`${stamp()} recover  revoke of a paused agent failed: ${redactSecrets((e as Error).message)}`);
    }
  }
}

// Agents of this run left behind by a relay that crashed (its exit handler sends them SIGTERM): give them half a minute
// to go; if any still runs, start none beside it (two Support agents could act on the same dispute) and say so.
if (!stopping && autonomyOn()) {
  const leftAgents = () => osProcesses.list().filter((p) => p.token === group.token && p.pid !== process.pid && !p.state.startsWith("Z") && /src\/cli\/agent\.ts/.test(p.cmd));
  for (let i = 0; i < 30 && leftAgents().length; i++) await new Promise((r) => setTimeout(r, 1000));
  const left = leftAgents();
  if (left.length) console.error(`${stamp()} ALARM    agent process(es) of the previous relay still run (pids ${left.map((p) => p.pid).join(", ")}); no new agents started beside them. npm run stop -- <world> stops the whole run.`);
  else agentProcs = startAgents();
}
// The agents stop with this relay however it ends (a crash too), so a restarted relay never runs beside them.
process.on("exit", () => { for (const c of agentProcs) try { c.kill("SIGTERM"); } catch { /* gone */ } });

// Monitoring (B7): each alarm is logged once when it is raised and once when it clears; the relay's /health shows them.
let standing = new Set<string>();
function alarmsTick(): void {
  const now = health(db);
  const codes = new Set(now.alerts.map((a) => `${a.code}:${a.words}`));
  for (const a of now.alerts) if (!standing.has(`${a.code}:${a.words}`)) console.error(`${stamp()} ALARM    ${a.severity}: ${a.words}`);
  for (const c of standing) if (!codes.has(c)) console.log(`${stamp()} alarm    cleared: ${c.slice(c.indexOf(":") + 1)}`);
  standing = codes;
}

// Phase D (src/hub): Max's hub and Cardputer, each part behind its own switch. The push never holds up this loop; the
// hub's decisions only add a gate (src/hub/gate.ts). Neither the hub's address nor its token is ever printed.
const hub = new HubLoop(db, { fetch, log: (line) => console.log(`${stamp()} ${line}`) }, execute);
if (hubPushEnabled() || hubDecisionsEnabled()) console.log(`hub      push ${hubPushEnabled() ? "on" : "off"}, decisions ${hubDecisionsEnabled() ? "on (an extra gate after Face ID)" : "off"}`);
async function hubTick(): Promise<void> {
  void hub.pushIfChanged();
  try {
    for (const id of await hub.tick()) console.log(`${stamp()} hub      ${id}: the hub decided; handed to the executor`);
  } catch (e) {
    console.error(`${stamp()} hub      tick failed: ${redactSecrets((e as Error).message).slice(0, 200)}`);
  }
}

// 30 Nov (layer 4): the CFO's cancel window (approval.cooldown_minutes, src/policy/cooldown.ts). An approved payment in
// it waits; once it is over, this tick hands it to the executor, whose guard checks the window and everything else again.
const windowMinutes = cooldownMinutes(db);
console.log(`window   ${windowMinutes ? `${windowMinutes} minutes: an approved payment waits this long before it runs; cancel it with npm run cancel` : "off (approval.cooldown_minutes): an approved payment runs at once"}${notify ? "; each approval is confirmed on Slack or Teams" : "; no Slack or Teams webhook, so no confirmation on a second channel"}`);
async function windowTick(): Promise<void> {
  try {
    await runner.runDueAfterWindow();
  } catch (e) {
    console.error(`${stamp()} window   tick failed: ${redactSecrets((e as Error).message).slice(0, 200)}`);
  }
}

// Phase E (T0_ENABLED): after money moved (a new money event in the audit log), the books go to T:0 in the background.
// Idempotent per journal entry; a failure is logged and dropped, and the next movement tries again.
const moneyEvents = [...MONEY_EVENTS];
let lastMoneySeq = -1;
function t0Tick(): void {
  if (!t0Enabled()) return;
  const seq = (db.prepare(`SELECT MAX(seq) AS s FROM audit_log WHERE event IN (${moneyEvents.map(() => "?").join(", ")})`).get(...moneyEvents) as { s: number | null }).s ?? 0;
  if (seq === lastMoneySeq) return;
  lastMoneySeq = seq;
  void t0SinkFor(db, { log: (line) => console.log(`${stamp()} ${line}`) }).afterMoney();
}

// The scheduled audit checkpoint (outside audit 1.4): every PURSER_CHECKPOINT_EVERY_MS, besides the one after each
// money action. A refusal (the ledger no longer matches) is logged; /health already carries the alarm.
function auditCheckpointTick(): void {
  try {
    const r = checkpointTick(db);
    if (r && !r.ok) console.error(`${stamp()} ALARM    audit checkpoint not written: ${redactSecrets(r.reason).slice(0, 300)}`);
  } catch (e) {
    console.error(`${stamp()} ALARM    audit checkpoint failed: ${redactSecrets((e as Error).message).slice(0, 300)}`);
  }
}

/** What was ended goes to Purser Cloud when something was, and every ten minutes while a send did not arrive. */
let endedDue = true, endedNext = 0, endedSaid = "";
function endedSend(): void {
  if (!endedTarget || !endedDue || Date.now() < endedNext) return;
  endedDue = false;
  endedNext = Date.now() + 600_000;
  void sendEnded(db, keyPath(ENDED_FILE), endedTarget).then(() => { endedSaid = ""; endedNext = 0; }, (e: unknown) => {
    endedDue = true;
    const why = redactSecrets((e as Error).message).slice(0, 200);
    if (why !== endedSaid) console.error(`${stamp()} ALARM    what was removed on this runner did not reach Purser Cloud: ${why}`);
    endedSaid = why;
  });
}

/** The checkpoint key changes by itself each year (src/audit/checkpointRotation.ts): looked at once a day. */
let checkpointKeyNext = 0;
async function checkpointKeyTick(): Promise<void> {
  if (Date.now() < checkpointKeyNext) return;
  checkpointKeyNext = Date.now() + 86_400_000;
  try {
    const r = await changeCheckpointKeyWhenDue(db);
    if (r.changed) console.log(`${stamp()} audit    the checkpoint key was in use for a year and handed over: ${r.to} signs, ${r.from} signs nothing more`);
    else if (r.why) console.error(`${stamp()} ALARM    the checkpoint key is due to change and does not yet: ${redactSecrets(r.why).slice(0, 240)}`);
  } catch (e) { console.error(`${stamp()} ALARM    the checkpoint key is not changed yet: ${redactSecrets((e as Error).message).slice(0, 240)}`); }
}

/** The runner's key to Purser Cloud renews itself (src/cloudsync/keyRenewal.ts): looked at every six hours. */
const cloudKey = endedTarget?.channelSeed ? CloudKeyFile.fromEnv(process.env) : null;
let cloudKeyNext = 0;
function cloudKeyTick(): void {
  if (!cloudKey || !endedTarget || Date.now() < cloudKeyNext) return;
  cloudKeyNext = Date.now() + 6 * 3_600_000;
  void renewCloudKey(cloudKey, endedTarget).then((r) => { if (r === "renewed") { console.log(`${stamp()} cloud    this runner's key to Purser Cloud was renewed`); auditRow(db, "system", "cloud_key", null, { renewed: true }); } },
    (e: unknown) => console.error(`${stamp()} ALARM    this runner's key to Purser Cloud is not renewed yet: ${redactSecrets((e as Error).message).slice(0, 200)}`));
}

let lastError = "";
while (!stopping) {
  cloudKeyTick();
  await checkpointKeyTick();
  try { if (ended.keep()) endedDue = true; endedSend(); } catch (e) { console.error(`${stamp()} ALARM    what was removed on this runner is not written beside its keys: ${redactSecrets((e as Error).message).slice(0, 200)}`); }
  auditCheckpointTick();
  alarmsTick();
  await cardsTick();
  await quarantineTick();
  recordPullsTick();
  await reconcileTick();
  sloTick();
  mdsTick();
  await settlementsTick();
  await finalityTick();
  await hubTick();
  await windowTick();
  t0Tick();
  try {
    await runner.syncOnce();
    if (lastError) console.log(`${stamp()} relay reachable again`);
    lastError = "";
    if (once) {
      await runner.idle();
      await runner.syncOnce();
      break;
    }
  } catch (e) {
    const message = (e as Error).message;
    if (message !== lastError) console.error(`${stamp()} relay unreachable: ${message}`);
    lastError = message;
    if (once) process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 2000));
}
process.exit(0);
