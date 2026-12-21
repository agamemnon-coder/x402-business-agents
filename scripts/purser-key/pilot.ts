// npm run purser-key:pilot [-- --device /dev/hidrawN] [--out run.json]
//
// The pilot ceremony (ceremony.ts) on the owner's real Purser Key over USB (Linux hidraw, CTAPHID vendor command
// 0x50): getInfo, the PIN (its tries read first; asked once; a wrong PIN stops the run), enrol the key's ES256
// credential as the CFO's passkey, make and bind its ML-DSA credential as the post-quantum leg, show that the key and
// Purser each refuse one cent changed, approve a fictional EUR 1,850.00 payment and run the execution guard. Against
// Purser's own code on an in-memory ledger: nothing reaches Purser Cloud or a bank. Test money only.
//
// The key's RP and origin are compiled into its firmware (PURSER_RP_ID, PURSER_ORIGIN; default purser.localhost and
// https://purser.localhost): --rp-id and --origin must match them or the key refuses (0xF4, 0xF8).
// Linux: the hidraw node must be readable and writable by you (on Purser OS only the trusted prompt's group may open a
// security key: run it with run0, or on another Linux machine with a udev rule for 1209:beee).
// The record (--out) holds no secret: the credential ids are fingerprinted, the PIN is not in it.

import { writeFileSync } from "node:fs";
import { CeremonyStop, runCeremony } from "./ceremony.js";
import { findPurserKeys, openHidraw, PurserKeyHid } from "./hid.js";

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] ?? null : null; };

/** The PIN from the terminal without echo. */
function askHidden(prompt: string): Promise<string | null> {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) { resolve(null); return; }
    process.stdout.write(prompt);
    stdin.setRawMode(true); stdin.resume();
    let s = "";
    const done = (v: string | null) => { stdin.setRawMode(false); stdin.pause(); stdin.off("data", on); process.stdout.write("\n"); resolve(v); };
    const on = (d: Buffer) => {
      for (const c of d.toString("utf8")) {
        if (c === "\r" || c === "\n") return done(s);
        if (c === "\u0003" || c === "\u001b") return done(null);
        if (c === "\u007f") s = s.slice(0, -1); else if (c >= " " && s.length < 63) s += c;
      }
    };
    stdin.on("data", on);
  });
}

const devices = opt("--device") ? [opt("--device")!] : findPurserKeys();
if (devices.length !== 1) {
  console.error(devices.length ? `more than one Purser Key: ${devices.join(", ")}; say which with --device` : "no Purser Key (USB 1209:beee) found; plug it in, or give --device /dev/hidrawN");
  process.exit(1);
}
const io = openHidraw(devices[0]!);
const key = new PurserKeyHid(io, { timeoutMs: 45_000 });
console.log(`Purser Key on ${devices[0]} (test money only; nothing reaches Purser Cloud or a bank)`);
try {
  const record = await runCeremony(key, {
    rpId: opt("--rp-id") ?? "purser.localhost",
    origin: opt("--origin") ?? "https://purser.localhost",
    pin: (left) => askHidden(`PIN of the key (${left} tries left; asked once, a wrong PIN stops the run): `),
    touch: (what) => console.log(`  -> touch the key when it blinks: ${what}`),
  });
  for (const s of record.steps) console.log(`  ${s.ok ? "ok  " : "FAIL"} ${s.step}: ${s.detail}`);
  const out = opt("--out");
  if (out) writeFileSync(out, `${JSON.stringify({ ...record, at: new Date().toISOString(), device: "Purser Key over USB HID" }, null, 2)}\n`);
} catch (e) {
  console.error(e instanceof CeremonyStop ? `Stopped: ${e.message}` : `Failed: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  io.close();
}
