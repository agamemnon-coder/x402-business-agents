// purser-key-open (purser-key-open@.service, root, one run per connection to /run/purser-key-open/open.sock): what the
// owner's desktop may ask of the key: open the passwords, show one most secret password, sign a text, and how the screen
// looks. Each but the look is shown on the key screen and needs the owner there. Nothing here says yes by itself, and
// nothing here is a payment. The caller must be the desktop owner: systemd names the caller's uid in the unit's instance.
import { writeSync } from "node:fs";
import { answer, OpenRequest } from "../src/key/open.js";
import { calm, desktopOpen, fileHost, ownerHere, takeTurn, uidOf, withScreen } from "../src/key/host.js";

const say = (v: unknown) => { const b = Buffer.from(`${JSON.stringify(v)}\n`); for (let o = 0; o < b.length;) o += writeSync(1, b, o); };
const user = ownerHere(), caller = Number(/-(\d+)$/.exec(process.argv[2] ?? "")?.[1] ?? NaN);
if (!user || !Number.isInteger(caller) || caller !== uidOf(user)) { say({ ok: false, code: "not_owner", say: "Only the owner of this laptop can ask this." }); process.exit(0); }
// A caller that sends nothing holds one of the door's four places, for ten seconds and no longer.
const slow = setTimeout(() => { say({ ok: false, code: "slow", say: "The question did not come in time." }); process.exit(0); }, 10_000);
const parts: Buffer[] = []; let size = 0;
for await (const b of process.stdin as AsyncIterable<Buffer>) { parts.push(b); size += b.length; if (b.includes(10) || size >= 12_000_000) break; }
clearTimeout(slow);
let body: unknown; try { body = JSON.parse(Buffer.concat(parts).toString("utf8").split("\n")[0]!); } catch { body = null; }
const p = OpenRequest.safeParse(body);
// A question nobody answered counts as cancelled, so it can not come back at once. A minute before systemd's own limit;
// purser-key-tidy then brings the owner back, as after any end.
setTimeout(() => { calm().cancelled(); say({ ok: false, code: "cancelled", say: "Nobody answered on the key screen. Nothing was opened or signed." }); process.exit(0); }, 14 * 60_000).unref();
say(p.success ? await answer(p.data, { unlocked: () => desktopOpen(user), stillOpen: () => desktopOpen(user, undefined, false), calm: calm(), host: fileHost(user), screen: (work) => withScreen(user, work), turn: () => takeTurn() }) : { ok: false, code: "bad_request", say: "This is not something the key can be asked." });
process.exit(0);
