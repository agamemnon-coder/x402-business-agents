// npm run autopilot [-- --once] [--interval <seconds>] [--folder <dir>]... [--erp <exact|bc|odoo|moneybird>]
// npm run autopilot -- --retry <item>      a person puts an item the autopilot parked back in line
// npm run autopilot -- --parked            lists the parked items with their reasons
//
// Takes every pending supplier invoice one step forward until nothing can move without a person (src/ap/autopilot.ts,
// docs/autopilot.md): files new documents from the folders (default <KIT11_AP_DIR or data/ap>/inbox), books them, asks
// for new suppliers, plans payments for the CFO, executes what the CFO approved, follows the payments, posts the
// ledger and files the vault (KIT11_VAULT=off: no vault). --once drains and exits; otherwise it runs every --interval
// seconds (default 30) until Ctrl-C. One autopilot per ledger. Test money only: the Airwallex sandbox.

// First: secrets from the store, none in a .env in the clear, the ledger on an encrypted volume (src/ops/startGate.ts).
import "../ops/runnerStart.js";
import { join } from "node:path";
import { airwallexFromEnv } from "../airwallex/adapter.js";
import { payablesSink } from "../ap/books.js";
import { autopilotPass, defaultOwner, drain, parkedItems, releaseLease, retryItem, type AutopilotDeps } from "../ap/autopilot.js";
import { isolatePdfs } from "../ap/pdfReaderChoice.js";
import { ClaudeReader } from "../claude/reader.js";
import { openDb } from "../db/open.js";
import { aloneLimitInForce } from "../policy/aloneLimit.js";
import { CONNECTOR_NAMES, type ConnectorName } from "../erp/connector.js";
import { liveConnector } from "../erp/registry.js";
import { execute } from "../executors/index.js";
import { loadRunnerSealKey } from "../passkey/sealKeyFile.js";
import { LocalSink } from "../vault/sink.js";
import { runAgent } from "../agents/loop.js";
import { GUARD_EVERY_MS, runnerGuardPass, wireGuardSignals } from "../guard/runner.js";
import { ownerChannels } from "../ops/alarmNotice.js";

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const all = (name: string) => args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1]!] : []));

async function main(): Promise<number> {
  isolatePdfs();
  const db = openDb();
  // Sentinel Guard hears the process's CSPRNG and post-quantum verifier alarms through this ledger's audit log.
  // The owner's alert channels (UPTIME_NTFY_URL and the others, src/ops/alarmNotice.ts): told at once when a critical
  // alarm pauses every payment (src/policy/alarmPause.ts), and when the pause ends.
  const notify = ownerChannels(process.env, (url, init) => fetch(url, init));
  if (process.env.PURSER_GUARD !== "off") wireGuardSignals(db, { notify });
  // The enrolment seal key, from outside the ledger (src/passkey/sealKeyFile.ts), as npm run relay loads it: the execution
  // guard re-checks a passkey approval's seal here, and without the key that check would pass anything (posture review, 4 Dec).
  loadRunnerSealKey();
  if (args.includes("--parked")) {
    const parked = parkedItems(db);
    for (const p of parked) console.log(`${p.item}  ${p.step}, ${p.attempts} tries: ${p.reason ?? ""}`);
    console.log(parked.length ? `${parked.length} parked: put one back with npm run autopilot -- --retry <item>` : "nothing is parked");
    return 0;
  }
  const retry = flag("--retry");
  if (retry !== undefined) {
    const ok = retryItem(db, retry, "a person at the terminal");
    console.log(ok ? `${retry} is back in line: the next pass tries it again` : `${retry} is not parked`);
    return ok ? 0 : 1;
  }
  const dir = process.env.KIT11_AP_DIR ?? "data/ap";
  const folders = all("--folder");
  const erpName = flag("--erp");
  if (erpName !== undefined && !(CONNECTOR_NAMES as readonly string[]).includes(erpName)) throw new Error(`--erp takes one of ${CONNECTOR_NAMES.join(", ")}`);
  const awx = await airwallexFromEnv();
  const owner = defaultOwner();
  const deps: AutopilotDeps = {
    inbox: { dir, reader: new ClaudeReader(db), sink: payablesSink() },
    folders: folders.length ? folders : [join(dir, "inbox")],
    rail: awx?.rail ?? null,
    payeeNames: await (await import("../airwallex/payeeName.js")).payeeVerifierFromEnv(),
    execute: (d, id) => execute(d, id),
    vault: process.env.KIT11_VAULT === "off" ? null : new LocalSink(process.env.KIT11_VAULT_DIR ?? "data/vault"),
    erp: erpName ? liveConnector(erpName as ConnectorName, process.env) : null,
    gate: null,
    // The agent's task token, from the environment (never printed): what it pays alone stands on that mandate only.
    taskToken: process.env.KIT11_TASK_TOKEN || null,
    owner,
  };
  console.log("Every supplier payment waits for the CFO's Face ID: this ledger's policy has no limit for paying alone.");
  if (!awx) console.log("Airwallex sandbox keys are not set: payments are not planned or executed.");
  if (deps.taskToken) console.log("A task token is set (KIT11_TASK_TOKEN): a payment paid alone stands on its task mandate only.");
  console.log(`Watching ${deps.folders.join(", ")}${deps.vault ? "; filing the vault" : ""}${erpName ? `; syncing the books to ${erpName}` : ""}.`);
  const stop = () => { releaseLease(db, owner.id); db.close(); };

  if (args.includes("--once")) {
    const r = await drain(db, deps);
    stop();
    if (r.lease === "busy") { console.log(`another autopilot runs on this ledger (${r.holder ? `pid ${r.holder.pid} on ${r.holder.host}` : "unknown"}); nothing was done`); return 2; }
    console.log(`${r.moved} step(s) in ${r.passes} pass(es); the rest waits for a person or the CFO`);
    return 0;
  }
  const seconds = Number(flag("--interval") ?? 30);
  if (!Number.isFinite(seconds) || seconds < 5) throw new Error("--interval is at least 5 seconds");
  let running = false, guardAt = 0;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await autopilotPass(db, deps);
      if (r.lease === "busy") console.log(`another autopilot holds this ledger (${r.holder ? `pid ${r.holder.pid} on ${r.holder.host}` : "unknown"}); waiting`);
      else if (r.moved) console.log(`${new Date().toISOString()}  ${r.moved} step(s)`);
      // Sentinel Guard (src/guard/runner.ts, docs/security/sentinel-guard.md) every five minutes: it only tightens.
      // PURSER_GUARD=off leaves it out; with no Claude key it runs on its detectors alone.
      if (process.env.PURSER_GUARD !== "off" && Date.now() - guardAt >= GUARD_EVERY_MS) {
        guardAt = Date.now();
        const limit = aloneLimitInForce(db), g = await runnerGuardPass(db, { aloneEur: limit ? Number(limit.amount) : null, run: process.env.KIT11_ANTHROPIC_API_KEY ? (spec) => runAgent(db, spec) : null, notify });
        const acted = g.report.tenants.reduce((n, t) => n + t.done.length, 0), proposed = g.report.tenants.reduce((n, t) => n + t.proposals.length, 0);
        if (acted || proposed || g.drift.missed) console.log(`${new Date().toISOString()}  Sentinel Guard: ${acted} action(s), ${proposed} emergency-stop proposal(s) for the CFO${g.drift.missed ? `; DRIFT: ${g.drift.why}` : ""}`);
      }
    } catch (e) {
      console.error((e as Error).message);
    } finally {
      running = false;
    }
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => { stop(); process.exit(0); });
  await tick();
  setInterval(() => void tick(), seconds * 1000);
  console.log(`running every ${seconds} s (Ctrl-C stops)`);
  return -1;
}

main().then((code) => { if (code >= 0) process.exit(code); }, (e: unknown) => { console.error((e as Error).message); process.exit(1); });
