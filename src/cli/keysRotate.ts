// npm run keys:rotate [-- --tenant <id>] [--check | --vkey | --log-key <file>]: runs the key-rotation schedule for this
// ledger (KIT11_DB) once (src/crypto/rotation/host.ts runRotationHost; docs/security/key-rotation.md), for a timer:
// open rotations resumed and witnessed, due keys the host holds rotated, ended windows swept, keys that need the CFO
// listed. Refuses to start without the owner's rotation-log key and pinned witnesses (one post-quantum).
//   --check           loads the configuration and says what is wrong, runs nothing;
//   --vkey            prints this company's log vkey, for the witnesses' configuration;
//   --log-key <file>  makes a new rotation-log key at <file> (outside the repository, 0600, never over a file).
// Exit 0: nothing waits; 1: a key waits for a person, a rotation is not yet witnessed, or one was refused; 2: refused
// to start (the reason names the setting, never a key).
import { resolve } from "node:path";
import { loadPq } from "../audit/pq.js";
import { loadRotationHost, loadRotationLogKey, rotationLogSigner, RotationHostError, ROTATION_LOG_KEY_FILE_ENV, ROTATION_ORIGIN_ENV, runRotationHost } from "../crypto/rotation/host.js";
import { openDb } from "../db/open.js";
import { ledgerTenant } from "../fraudmodel/gate.js";
import { generateLogKey } from "../witness/keys.js";
import { formatVkey, SIG_TYPE, ed25519Raw } from "../witness/tlog.js";

const root = resolve(import.meta.dirname, "../..");
const args = process.argv.slice(2);
const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const fail = (e: unknown): never => { console.error(`refused: ${(e as Error).message}`); process.exit(2); };

await loadPq();
const db = openDb(process.env.KIT11_DB ?? "data/kit11.sqlite");
const tenant = opt("--tenant") ?? ledgerTenant(db);

if (opt("--log-key")) {
  try {
    // The vkey generateLogKey returns names no company's log: the company's own is printed below.
    generateLogKey(root, opt("--log-key")!, "key-rotations");
    const key = loadRotationLogKey(root, { [ROTATION_LOG_KEY_FILE_ENV]: opt("--log-key") });
    const log = rotationLogSigner(key, tenant, process.env[ROTATION_ORIGIN_ENV]);
    console.log(formatVkey({ name: log.origin, type: SIG_TYPE.ed25519, publicKey: ed25519Raw(key) }));
  } catch (e) { fail(e); }
  process.exit(0);
}

let host: ReturnType<typeof loadRotationHost>;
try { host = loadRotationHost({ db, tenant, root }); } catch (e) { fail(e instanceof RotationHostError ? e : new Error("the rotation host could not start")); }
if (args.includes("--vkey")) { console.log(host!.logVkey); process.exit(0); }
if (args.includes("--check")) { console.log(`ok: ${host!.ctx.witnesses.length} pinned witness(es); log ${host!.ctx.log.origin}`); process.exit(0); }

const r = await runRotationHost(host!, new Date());
for (const x of r.resumed) console.log(`resumed   ${x.rotation_id.slice(0, 16)}  ${x.status}${x.detail ? `  ${x.detail}` : ""}`);
for (const x of r.rotated) console.log(`rotated   ${x.rotation_id.slice(0, 16)}  ${x.status}${x.detail ? `  ${x.detail}` : ""}`);
for (const k of r.revoked) console.log(`revoked   ${k.slice(0, 40)}  (its overlap window ended)`);
for (const w of r.waiting) console.log(`waiting   ${w.cls}  ${w.key_id.slice(0, 40)}  ${w.age_days} days old: ${w.why}`);
const pending = r.waiting.length + r.open.length;
console.log(pending ? `${pending} key(s) or rotation(s) need attention (docs/security/key-rotation.md)` : "nothing waits");
process.exit(pending ? 1 : 0);
