// purser-key-info (purser-key-info@.service, one run per connection to /run/purser-key-info/info.sock): CTAP 2
// authenticatorGetInfo from each FIDO security key plugged in, read only. The desktop user cannot open a key
// (72-purser-security-keys.rules); this sandboxed service, in the trusted prompt's group, can, and does exactly two
// things per key: CTAPHID INIT on the broadcast channel (nonce checked) and getInfo (0x04) on the channel the key gives.
// What the caller sends is never read: no command, PIN, challenge or device name comes from it, so nothing here can make
// a credential, ask for a touch or sign. It prints the keys' raw answers as one JSON line, {"keys":[{dev, frame}]};
// purser-desk decodes and parses them (src/purserKey.ts parseGetInfo), never this program. A key that does not answer
// blocks this run only: the unit's RuntimeMaxSec ends it.
import { closeSync, openSync, readSync, writeSync } from "node:fs";
import { CTAPHID, DEV_RE, findKeys, getInfoExchange } from "../src/purserKey.js";

const keys: { dev: string; frame?: string; error?: string }[] = [];
for (const k of findKeys("/")) {
  if (!DEV_RE.test(k.dev)) continue;
  let fd: number | null = null;
  try {
    fd = openSync(k.dev, "r+");
    const h = fd;
    const frame = getInfoExchange({
      // hidraw takes the report id first: 0 for a device without numbered reports, as FIDO keys are.
      write: (report) => { writeSync(h, Buffer.concat([Buffer.of(0), report])); },
      read: () => { const b = Buffer.alloc(CTAPHID.REPORT); const n = readSync(h, b, 0, CTAPHID.REPORT, null); return new Uint8Array(b.subarray(0, n)); },
    });
    keys.push({ dev: k.dev, frame: Buffer.from(frame).toString("base64") });
  } catch (e) {
    keys.push({ dev: k.dev, error: (e as Error).message.replace(/[^\x20-\x7e]/g, "").slice(0, 200) });
  } finally {
    if (fd !== null) closeSync(fd);
  }
}
process.stdout.write(`${JSON.stringify({ keys })}\n`);
