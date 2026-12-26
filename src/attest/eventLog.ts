// Measured Boot, the verifier's side (P05-009): the firmware's TCG event log replayed into PCR values and held to the
// quote. verifyQuote (./tpm2.ts) proves which PCR values the TPM held when it signed our nonce; the event log says what
// was measured to get there (the shim, the boot loader, the UKI, Secure Boot's variables). A log is only worth what it
// replays to: each PCR the quote covers must equal the log's replay, or the log is a story and is refused. Then a
// reference policy, held by the verifier and not the device, says which measurements are allowed.
//
// The format is the TCG PC Client Platform Firmware Profile (TCG PFP, version 1.05, section 10: "Event Logging"): a
// first TCG_PCR_EVENT in the SHA-1 format carrying the Spec ID Event03 (the digest algorithms and their sizes), then
// TCG_PCR_EVENT2 records, each with one digest per algorithm, little-endian, as /sys/kernel/security/tpm0/
// binary_bios_measurements gives it. EV_NO_ACTION events are not extended; a StartupLocality event sets PCR 0's
// starting value (section 10.4.5.3). Pure parsing and hashing: no TPM, no file, no network. Independent of the device:
// the verifier needs only the log bytes, the quoted PCR values (already checked against the TPM's signature) and its
// own reference values.
import { createHash } from "node:crypto";
import { TPM_ALG } from "./tpm2.js";

export class EventLogError extends Error {
  constructor(readonly code: "malformed" | "unsupported" | "replay_mismatch" | "not_allowed" | "missing", message: string) { super(message); }
}

export const EV = { NO_ACTION: 0x3, SEPARATOR: 0x4, ACTION: 0x5, EVENT_TAG: 0x6, S_CRTM_VERSION: 0x8, POST_CODE: 0x1, EFI_VARIABLE_DRIVER_CONFIG: 0x80000001, EFI_VARIABLE_BOOT: 0x80000002, EFI_BOOT_SERVICES_APPLICATION: 0x80000003, EFI_BOOT_SERVICES_DRIVER: 0x80000004, EFI_RUNTIME_SERVICES_DRIVER: 0x80000005, EFI_ACTION: 0x80000007, EFI_PLATFORM_FIRMWARE_BLOB: 0x80000008, EFI_VARIABLE_AUTHORITY: 0x800000e0, IPL: 0x0d } as const;

const SIZES: Record<number, { name: string; size: number }> = {
  [TPM_ALG.SHA1]: { name: "sha1", size: 20 }, [TPM_ALG.SHA256]: { name: "sha256", size: 32 }, [TPM_ALG.SHA384]: { name: "sha384", size: 48 }, [TPM_ALG.SHA512]: { name: "sha512", size: 64 },
};
const MAX_EVENTS = 20_000;
const MAX_EVENT_BYTES = 1 << 20;
const SPEC_ID = "Spec ID Event03\0";
const STARTUP_LOCALITY = "StartupLocality\0";

export interface LogEvent { pcr: number; type: number; digests: Map<number, Buffer>; data: Buffer }
export interface EventLog { algorithms: Map<number, number>; startupLocality: number; events: LogEvent[] }

class LeReader {
  at = 0;
  constructor(readonly b: Buffer) {}
  need(n: number) { if (n < 0 || this.at + n > this.b.length) throw new EventLogError("malformed", "the event log is cut short"); }
  u8() { this.need(1); return this.b.readUInt8(this.at++); }
  u16() { this.need(2); const v = this.b.readUInt16LE(this.at); this.at += 2; return v; }
  u32() { this.need(4); const v = this.b.readUInt32LE(this.at); this.at += 4; return v; }
  bytes(n: number) { this.need(n); const v = Buffer.from(this.b.subarray(this.at, this.at + n)); this.at += n; return v; }
  done() { return this.at >= this.b.length; }
}

/** A crypto-agile event log's bytes, parsed. Refuses a log without the Spec ID event, an unknown algorithm, a cut. */
export function parseEventLog(bytes: Uint8Array): EventLog {
  const r = new LeReader(Buffer.from(bytes));
  // The first event: TCG_PCR_EVENT (SHA-1 format), EV_NO_ACTION, carrying TCG_EfiSpecIdEvent.
  const pcr0 = r.u32(), type0 = r.u32();
  r.bytes(20);
  const size0 = r.u32();
  if (size0 > MAX_EVENT_BYTES) throw new EventLogError("malformed", "the first event is too large");
  const spec = new LeReader(r.bytes(size0));
  if (pcr0 !== 0 || type0 !== EV.NO_ACTION || spec.bytes(16).toString("latin1") !== SPEC_ID) throw new EventLogError("unsupported", "not a crypto-agile log: no Spec ID Event03 first (TCG PFP 10.4.5.1)");
  spec.u32(); spec.u8(); spec.u8(); spec.u8(); spec.u8();
  const n = spec.u32();
  if (n < 1 || n > 8) throw new EventLogError("malformed", "the Spec ID event names no digest algorithm");
  const algorithms = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const alg = spec.u16(), size = spec.u16();
    const known = SIZES[alg];
    if (!known || known.size !== size) throw new EventLogError("unsupported", `digest algorithm 0x${alg.toString(16)} of ${size} bytes`);
    algorithms.set(alg, size);
  }
  const events: LogEvent[] = [];
  let startupLocality = 0;
  while (!r.done()) {
    if (events.length >= MAX_EVENTS) throw new EventLogError("malformed", `more than ${MAX_EVENTS} events`);
    const pcr = r.u32(), type = r.u32();
    if (pcr > 23) throw new EventLogError("malformed", `an event for PCR ${pcr}`);
    const count = r.u32();
    if (count !== algorithms.size) throw new EventLogError("malformed", `an event with ${count} digests; the log declares ${algorithms.size}`);
    const digests = new Map<number, Buffer>();
    for (let i = 0; i < count; i++) {
      const alg = r.u16();
      const size = algorithms.get(alg);
      if (size === undefined || digests.has(alg)) throw new EventLogError("malformed", `an event's digest of undeclared or repeated algorithm 0x${alg.toString(16)}`);
      digests.set(alg, r.bytes(size));
    }
    const size = r.u32();
    if (size > MAX_EVENT_BYTES) throw new EventLogError("malformed", "an event is too large");
    const data = r.bytes(size);
    if (type === EV.NO_ACTION && pcr === 0 && data.length === 17 && data.subarray(0, 16).toString("latin1") === STARTUP_LOCALITY) startupLocality = data[16]!;
    events.push({ pcr, type, digests, data });
  }
  return { algorithms, startupLocality, events };
}

/** The PCR values the log replays to, for one bank: each extended event in order, EV_NO_ACTION skipped (TCG PFP 10.2). */
export function replayEventLog(log: EventLog, bank: number = TPM_ALG.SHA256): Map<number, Buffer> {
  const h = SIZES[bank];
  if (!h || !log.algorithms.has(bank)) throw new EventLogError("unsupported", `the log has no bank 0x${bank.toString(16)}`);
  const pcrs = new Map<number, Buffer>();
  const start = (p: number) => { const z = Buffer.alloc(h.size); if (p === 0) z[h.size - 1] = log.startupLocality; return z; };
  for (const e of log.events) {
    if (e.type === EV.NO_ACTION) continue;
    const before = pcrs.get(e.pcr) ?? start(e.pcr);
    pcrs.set(e.pcr, createHash(h.name).update(before).update(e.digests.get(bank)!).digest());
  }
  return pcrs;
}

/** What a verifier allows (its own reference values, never the device's): per PCR, the events that may appear. */
export interface BootPolicy {
  /** Digests (hex, of the bank checked) an EV_EFI_BOOT_SERVICES_APPLICATION may have (the shim, the UKI, the loader). */
  applications: readonly string[];
  /** The PCRs that must be in the quote and replay exactly; PCR 4 (the boot path) and 7 (Secure Boot) at least. */
  pcrs: readonly number[];
  /** Event types refused anywhere (e.g. EV_EFI_BOOT_SERVICES_DRIVER: an option ROM the policy does not know). */
  refusedTypes?: readonly number[];
}

/**
 * P05-014: the firmware inventory the log itself gives, so it is part of the attestation: every UEFI driver loaded
 * (EV_EFI_BOOT_SERVICES_DRIVER: an option ROM of a graphics or network card, PCR 2) and every firmware blob (the
 * platform firmware's own volumes, PCR 0 and 2), by PCR and digest. Option ROMs no settings page lists appear here.
 */
export interface FirmwareItem { pcr: number; kind: "driver" | "firmware_blob"; sha256: string; /** Where the card sits, as the firmware wrote it (romPlace); absent when it wrote none. */ place?: string }

/**
 * Where an option ROM came from: UEFI_IMAGE_LOAD_EVENT's device path (TCG PFP 10.2.3; UEFI 10.3), its PCI steps as
 * "pci 1c.0 > 00.0". The TPM measured the driver, not this text: the hash is proven by the quote, the place is what the
 * firmware says of it. Undefined for anything that is not such a path.
 */
export function romPlace(data: Buffer): string | undefined {
  if (data.length < 32) return undefined;
  const n = Number(data.readBigUInt64LE(24)), path = data.subarray(32);
  if (n < 4 || n > path.length) return undefined;
  const steps: string[] = [];
  for (let at = 0; at + 4 <= n;) {
    const type = path[at]!, sub = path[at + 1]!, len = path.readUInt16LE(at + 2);
    if (type === 0x7f) return steps.length ? `pci ${steps.join(" > ")}` : undefined;
    if (len < 4 || at + len > n || steps.length > 16) return undefined;
    if (type === 1 && sub === 1 && len === 6) steps.push(`${path[at + 5]!.toString(16).padStart(2, "0")}.${path[at + 4]! & 7}`);
    at += len;
  }
  return undefined;
}

/**
 * The firmware of extra cards a boot loaded (option ROMs: EV_EFI_BOOT_SERVICES_DRIVER and EV_EFI_RUNTIME_SERVICES_DRIVER
 * in PCR 2), only when the log replays to the quoted PCR 2: a log that does not is refused, not believed in part.
 */
export function cardRoms(bytes: Uint8Array, quotedPcr2: Buffer, bank: number = TPM_ALG.SHA256): FirmwareItem[] {
  const log = parseEventLog(bytes), r = replayEventLog(log, bank).get(2) ?? Buffer.alloc(quotedPcr2.length);
  if (!r.equals(quotedPcr2)) throw new EventLogError("replay_mismatch", "PCR 2: the event log does not replay to what the TPM quoted: its list of cards is not believed");
  return firmwareInventory(log, bank).filter((f) => f.kind === "driver" && f.pcr === 2);
}
export function firmwareInventory(log: EventLog, bank: number = TPM_ALG.SHA256): FirmwareItem[] {
  return log.events.flatMap((e): FirmwareItem[] => {
    const kind = e.type === EV.EFI_BOOT_SERVICES_DRIVER || e.type === EV.EFI_RUNTIME_SERVICES_DRIVER ? "driver" : e.type === EV.EFI_PLATFORM_FIRMWARE_BLOB ? "firmware_blob" : null;
    const place = kind === "driver" ? romPlace(e.data) : undefined;
    return kind ? [{ pcr: e.pcr, kind, sha256: e.digests.get(bank)!.toString("hex"), ...(place ? { place } : {}) }] : [];
  });
}

export interface BootVerdict { pcrs: Map<number, Buffer>; applications: string[]; events: number; firmware: FirmwareItem[] }

/**
 * The independent check: the log parsed and replayed, each policy PCR equal to the quoted value (which verifyQuote
 * already tied to the TPM's signature over our nonce), every boot application one the policy allows, no refused event.
 * Throws EventLogError with the reason; on success, what was measured.
 */
export function verifyBootLog(o: { log: Uint8Array; quoted: ReadonlyMap<number, Buffer>; policy: BootPolicy; bank?: number }): BootVerdict {
  const bank = o.bank ?? TPM_ALG.SHA256;
  if (!o.policy.pcrs.includes(4) || !o.policy.pcrs.includes(7)) throw new EventLogError("malformed", "a boot policy checks PCR 4 and PCR 7 at least");
  const log = parseEventLog(o.log);
  const replayed = replayEventLog(log, bank);
  for (const p of o.policy.pcrs) {
    const q = o.quoted.get(p);
    if (!q) throw new EventLogError("missing", `the quote does not cover PCR ${p}`);
    const r = replayed.get(p);
    if (!r || !r.equals(q)) throw new EventLogError("replay_mismatch", `PCR ${p}: the event log replays to ${r ? r.toString("hex").slice(0, 16) : "nothing"}…, the TPM quoted ${q.toString("hex").slice(0, 16)}…: the log does not describe this boot`);
  }
  const allowed = new Set(o.policy.applications.map((d) => d.toLowerCase()));
  const applications: string[] = [];
  for (const e of log.events) {
    if (o.policy.refusedTypes?.includes(e.type)) throw new EventLogError("not_allowed", `an event of type 0x${e.type.toString(16)} in PCR ${e.pcr}, which the policy refuses`);
    if (e.type !== EV.EFI_BOOT_SERVICES_APPLICATION || !o.policy.pcrs.includes(e.pcr)) continue;
    const d = e.digests.get(bank)!.toString("hex");
    if (!allowed.has(d)) throw new EventLogError("not_allowed", `PCR ${e.pcr}: a boot application ${d.slice(0, 16)}… the policy does not allow`);
    applications.push(d);
  }
  return { pcrs: replayed, applications, events: log.events.length, firmware: firmwareInventory(log, bank) };
}
