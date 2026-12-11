// npm run keys:due [-- --tenant <id>]: the keys of this ledger (KIT11_DB) whose crypto-period ends within their class's
// lead time and which no rotation has started for (src/crypto/rotation/engine.ts dueKeysIn). Reads only; rotating is
// npm run's rotation commands and the CFO's passkey (docs/security/key-rotation.md). Exits 1 when a key is due, so a
// timer or CI can alert on it.
import { dueKeysIn } from "../crypto/rotation/engine.js";
import { openDb } from "../db/open.js";
import { ledgerTenant } from "../fraudmodel/gate.js";

const args = process.argv.slice(2);
const i = args.indexOf("--tenant");
const db = openDb(process.env.KIT11_DB ?? "data/kit11.sqlite");
const tenant = i >= 0 && args[i + 1] ? args[i + 1]! : ledgerTenant(db);
const due = dueKeysIn(db, tenant, new Date());
for (const d of due) console.log(`due   ${d.cls}  ${d.key_id}  ${d.age_days} days old`);
console.log(due.length ? `${due.length} key(s) due for rotation (docs/security/key-rotation.md)` : "no key is due for rotation");
process.exit(due.length ? 1 : 0);
