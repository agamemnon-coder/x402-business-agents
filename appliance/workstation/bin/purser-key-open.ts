// purser-key-open (purser-key-open@.service, root, one run per connection to /run/purser-key-open/open.sock): what the
// owner's desktop may ask of the key: open the passwords, show one most secret password, sign a text, and how the screen
// looks. Each but the look is shown on the key screen and needs the owner there. Nothing here says yes by itself, and
// nothing here is a payment. The caller must be the desktop owner: systemd names the caller's uid in the unit's instance.
import { readSync, writeSync } from "node:fs";
import { answer, OpenRequest } from "../src/key/open.js";
import { calm, fileHost, ownerHere, takeTurn, uidOf, withScreen } from "../src/key/host.js";

const say = (v: unknown) => { const b = Buffer.from(`${JSON.stringify(v)}\n`); for (let o = 0; o < b.length;) o += writeSync(1, b, o); };
const user = ownerHere(), caller = Number(/-(\d+)$/.exec(process.argv[2] ?? "")?.[1] ?? NaN);
if (!user || !Number.isInteger(caller) || caller !== uidOf(user)) { say({ ok: false, code: "not_owner", say: "Only the owner of this laptop can ask this." }); process.exit(0); }
const parts: Buffer[] = []; let size = 0;
for (let end = false; !end && size < 12_000_000;) { const buf = Buffer.alloc(65536), n = readSync(0, buf, 0, buf.length, null); if (n <= 0) break; parts.push(buf.subarray(0, n)); size += n; end = buf.subarray(0, n).includes(10); }
let body: unknown; try { body = JSON.parse(Buffer.concat(parts).toString("utf8").split("\n")[0]!); } catch { body = null; }
const p = OpenRequest.safeParse(body);
say(p.success ? await answer(p.data, { calm: calm(), host: fileHost(user), screen: (work) => withScreen(user, work), turn: () => takeTurn() }) : { ok: false, code: "bad_request", say: "This is not something the key can be asked." });
process.exit(0);
