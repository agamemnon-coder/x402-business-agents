// npm run recon -- list | assign <id> <owner> | resolve <id> "<note>" | close <YYYY-MM-DD>
// The reconciliation's exceptions queue and the daily close (P13-045, P13-051; src/finance/exceptions.ts) on this ledger
// (KIT11_DB). Who acts is PURSER_USER (a person's name): the owner of an exception never signs it off alone.
import { openDb } from "../db/open.js";
import { assignException, closeDay, ExceptionRefused, openExceptions, resolveException } from "../finance/exceptions.js";

const [cmd, ...a] = process.argv.slice(2);
const db = openDb(process.env.KIT11_DB ?? "data/kit11.sqlite");
const by = process.env.PURSER_USER ?? "";
const now = new Date();
try {
  if (cmd === "assign" && a.length === 2) assignException(db, a[0]!, { owner: a[1]!, by }, now);
  else if (cmd === "resolve" && a.length === 2) resolveException(db, a[0]!, { by, note: a[1]! }, now);
  else if (cmd === "close" && a.length === 1) { const r = closeDay(db, a[0]!, by, now); console.log(`closed ${r.day}: ${r.reconciliations} reconciliation(s), ${r.resolved} exception(s) signed off`); process.exit(0); }
  else if (cmd !== "list") { console.error("usage: npm run recon -- list | assign <id> <owner> | resolve <id> \"<note>\" | close <YYYY-MM-DD>   (PURSER_USER=<your name>)"); process.exit(2); }
  for (const x of openExceptions(db)) console.log(`${x.id}  ${x.area}  ${x.ref}  seen ${x.times_seen}x since ${x.first_seen}  owner ${x.owner ?? "-"}\n    ledger: ${x.ledger}\n    outside: ${x.outside}`);
} catch (e) {
  if (e instanceof ExceptionRefused) { console.error(`refused: ${e.message}`); process.exit(1); }
  throw e;
}
