// P05-009: Measured Boot's event log replayed and held to the quote (src/attest/eventLog.ts). A crypto-agile TCG log is
// built here (TCG PFP 10: the Spec ID event, then TCG_PCR_EVENT2 records with SHA-1 and SHA-256 digests): its replay
// equals the PCRs the TPM quoted, so the boot it describes is accepted with the boot applications the verifier's own
// policy allows. Refused: a log that does not replay to the quote (a story), a boot application the policy does not
// know, a refused event type (an unknown option ROM), a PCR the quote does not cover, a cut or foreign log.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { EV, EventLogError, firmwareInventory, parseEventLog, replayEventLog, verifyBootLog } from "../src/attest/eventLog.js";
import { TPM_ALG } from "../src/attest/tpm2.js";

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const sha = (alg: "sha1" | "sha256", d: string | Buffer) => createHash(alg).update(d).digest();

function specId(): Buffer {
  const ev = Buffer.concat([Buffer.from("Spec ID Event03\0", "latin1"), u32(0), Buffer.from([0, 2, 0, 2]), u32(2), u16(TPM_ALG.SHA1), u16(20), u16(TPM_ALG.SHA256), u16(32), Buffer.from([0])]);
  return Buffer.concat([u32(0), u32(EV.NO_ACTION), Buffer.alloc(20), u32(ev.length), ev]);
}
function event(pcr: number, type: number, data: Buffer | string, measured?: Buffer | string): Buffer {
  const d = Buffer.from(data);
  const m = measured ?? d;
  return Buffer.concat([u32(pcr), u32(type), u32(2), u16(TPM_ALG.SHA1), sha("sha1", m), u16(TPM_ALG.SHA256), sha("sha256", m), u32(d.length), d]);
}
const locality = (l: number) => Buffer.concat([u32(0), u32(EV.NO_ACTION), u32(2), u16(TPM_ALG.SHA1), Buffer.alloc(20), u16(TPM_ALG.SHA256), Buffer.alloc(32), u32(17), Buffer.from("StartupLocality\0", "latin1"), Buffer.from([l])]);

/** The PCRs a TPM would hold after these SHA-256 measurements (what verifyQuote proved it quoted). */
function quoted(steps: { pcr: number; m: Buffer | string }[], loc = 0): Map<number, Buffer> {
  const out = new Map<number, Buffer>();
  for (const s of steps) {
    const start = Buffer.alloc(32); if (s.pcr === 0) start[31] = loc;
    out.set(s.pcr, sha("sha256", Buffer.concat([out.get(s.pcr) ?? start, sha("sha256", s.m)])));
  }
  return out;
}

const SHIM = "shimx64.efi bytes", UKI = "purser-45.3.efi bytes", EVIL = "an older, vulnerable UKI";
const policy = { applications: [sha("sha256", SHIM).toString("hex"), sha("sha256", UKI).toString("hex")], pcrs: [0, 4, 7], refusedTypes: [EV.EFI_BOOT_SERVICES_DRIVER] };
const steps = [{ pcr: 0, m: "firmware" }, { pcr: 7, m: "SecureBoot=1" }, { pcr: 7, m: "db cert" }, { pcr: 4, m: "Calling EFI Application from Boot Option" }, { pcr: 4, m: SHIM }, { pcr: 4, m: UKI }, { pcr: 0, m: "sep" }, { pcr: 4, m: "sep" }, { pcr: 7, m: "sep" }];
function goodLog(): Buffer {
  return Buffer.concat([specId(), locality(3),
    event(0, EV.EFI_PLATFORM_FIRMWARE_BLOB, "blob", "firmware"), event(7, EV.EFI_VARIABLE_DRIVER_CONFIG, "SecureBoot=1"), event(7, EV.EFI_VARIABLE_AUTHORITY, "db cert"),
    event(4, EV.EFI_ACTION, "Calling EFI Application from Boot Option"), event(4, EV.EFI_BOOT_SERVICES_APPLICATION, "path:shim", SHIM), event(4, EV.EFI_BOOT_SERVICES_APPLICATION, "path:uki", UKI),
    event(0, EV.SEPARATOR, "sep"), event(4, EV.SEPARATOR, "sep"), event(7, EV.SEPARATOR, "sep")]);
}

describe("Measured Boot: the event log replayed and held to the quote (P05-009)", () => {
  it("replays to exactly the quoted PCRs (with the startup locality on PCR 0) and lists the boot applications", () => {
    const log = parseEventLog(goodLog());
    expect(log.startupLocality).toBe(3);
    expect(replayEventLog(log).get(4)).toEqual(quoted(steps, 3).get(4));
    const v = verifyBootLog({ log: goodLog(), quoted: quoted(steps, 3), policy });
    expect(v.applications).toEqual(policy.applications);
    expect(v.pcrs.get(0)).toEqual(quoted(steps, 3).get(0));
    // P05-014: the firmware the log measured is listed with the verdict (here the platform blob; no option ROM).
    expect(v.firmware).toEqual([{ pcr: 0, kind: "firmware_blob", sha256: sha("sha256", "firmware").toString("hex") }]);
    // The SHA-1 bank replays too, from the same log.
    expect(replayEventLog(log, TPM_ALG.SHA1).get(4)!.length).toBe(20);
  });

  it("refuses a log that does not replay to the quote: one event left out, or the TPM booted something else", () => {
    const cut = Buffer.concat([specId(), locality(3), event(0, EV.EFI_PLATFORM_FIRMWARE_BLOB, "blob", "firmware"), event(7, EV.EFI_VARIABLE_DRIVER_CONFIG, "SecureBoot=1"), event(7, EV.EFI_VARIABLE_AUTHORITY, "db cert"),
      event(4, EV.EFI_ACTION, "Calling EFI Application from Boot Option"), event(4, EV.EFI_BOOT_SERVICES_APPLICATION, "path:shim", SHIM), event(4, EV.EFI_BOOT_SERVICES_APPLICATION, "path:uki", UKI),
      event(0, EV.SEPARATOR, "sep"), event(4, EV.SEPARATOR, "sep")]);
    expect(() => verifyBootLog({ log: cut, quoted: quoted(steps, 3), policy })).toThrow(/PCR 7: the event log replays/);
    const booted = steps.map((s) => (s.m === UKI ? { ...s, m: EVIL } : s));
    try { verifyBootLog({ log: goodLog(), quoted: quoted(booted, 3), policy }); throw new Error("accepted"); } catch (e) { expect((e as EventLogError).code).toBe("replay_mismatch"); }
  });

  it("refuses a boot application the verifier's policy does not allow, even when the log is honest", () => {
    const evil = steps.map((s) => (s.m === UKI ? { ...s, m: EVIL } : s));
    const log = Buffer.concat([specId(), locality(3), event(0, EV.EFI_PLATFORM_FIRMWARE_BLOB, "blob", "firmware"), event(7, EV.EFI_VARIABLE_DRIVER_CONFIG, "SecureBoot=1"), event(7, EV.EFI_VARIABLE_AUTHORITY, "db cert"),
      event(4, EV.EFI_ACTION, "Calling EFI Application from Boot Option"), event(4, EV.EFI_BOOT_SERVICES_APPLICATION, "path:shim", SHIM), event(4, EV.EFI_BOOT_SERVICES_APPLICATION, "path:uki", EVIL),
      event(0, EV.SEPARATOR, "sep"), event(4, EV.SEPARATOR, "sep"), event(7, EV.SEPARATOR, "sep")]);
    try { verifyBootLog({ log, quoted: quoted(evil, 3), policy }); throw new Error("accepted"); } catch (e) { expect((e as EventLogError).code).toBe("not_allowed"); }
  });

  it("refuses an event type the policy refuses (an option ROM it does not know) and a PCR the quote does not cover", () => {
    const rom = Buffer.concat([goodLog(), event(2, EV.EFI_BOOT_SERVICES_DRIVER, "rom", "unknown option ROM")]);
    expect(() => verifyBootLog({ log: rom, quoted: quoted(steps, 3), policy })).toThrow(/policy refuses/);
    expect(firmwareInventory(parseEventLog(rom)).filter((f) => f.kind === "driver")).toEqual([{ pcr: 2, kind: "driver", sha256: sha("sha256", "unknown option ROM").toString("hex") }]);
    const q = quoted(steps, 3); q.delete(7);
    expect(() => verifyBootLog({ log: goodLog(), quoted: q, policy })).toThrow(/does not cover PCR 7/);
    expect(() => verifyBootLog({ log: goodLog(), quoted: quoted(steps, 3), policy: { ...policy, pcrs: [0, 4] } })).toThrow(/PCR 4 and PCR 7/);
  });

  it("refuses a cut log, a log without the Spec ID event, and a digest count that differs from the declared banks", () => {
    const g = goodLog();
    expect(() => parseEventLog(g.subarray(0, g.length - 3))).toThrow(/cut short/);
    expect(() => parseEventLog(Buffer.concat([u32(0), u32(EV.NO_ACTION), Buffer.alloc(20), u32(16), Buffer.from("Spec ID Event02\0")]))).toThrow(/crypto-agile/);
    const odd = Buffer.concat([specId(), u32(4), u32(EV.ACTION), u32(1), u16(TPM_ALG.SHA256), Buffer.alloc(32), u32(0)]);
    expect(() => parseEventLog(odd)).toThrow(/1 digests/);
  });
});
