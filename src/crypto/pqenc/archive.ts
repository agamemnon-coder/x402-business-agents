// The archive path's second KEM family (X-PLAN-028, 12 Dec 2026; docs/security/pq-encryption.md, "Archives: a second
// family"): what an archive meant to last ten years or more (an invoice archive, a ledger or D1 backup and its manifest,
// compliance evidence) is sealed under, and what opening one demands, behind one setting.
//
//   PURSER_ARCHIVE_SECOND_FAMILY  unset or "off": archives are sealed under the recipient key's own suite (X-Wing for
//                                 every key Purser makes by default), as before.
//                                 "frodokem-976": every archive is sealed under X-Wing AND FrodoKEM-976-SHAKE
//                                 (purser.pqenc/x-wing+frodokem-976-shake-aes256gcm/v1, ./suites.ts): ML-KEM-768 and
//                                 X25519 (X-Wing) combined with plain, unstructured LWE (./frodokem.ts) by combineFamilies
//                                 (./kems.ts). X-Wing is always the first leg, so it is never weaker than X-Wing alone.
//
// Set, the setting is a floor, not a preference, both ways:
//   - sealing refuses a recipient key that is not a two-family key (it would seal under X-Wing alone: a downgrade), and
//     never quietly falls back;
//   - opening refuses an archive sealed under anything but the two-family suite (an X-Wing-only archive put in place of a
//     two-family one is a downgrade), besides what every open refuses (./envelope.ts: a two-family header carrying one
//     ciphertext, a ciphertext of the wrong length, a changed header).
//
// The setting does not switch the suite on. FrodoKEM is experimental (no NIST standard; Purser's own port, held to the
// reference KATs, not independently audited), so the suite stays off in the kill switch (src/config/cryptoAgility.ts)
// until an independent review lists it (src/config/experimentalGate.ts): until then sealing or opening under it is
// refused, fail closed (suite_disabled), whatever this setting says. A drill or a test names its own allowed list.

import { z } from "zod";
import { openWithRecipient, sealToRecipient, type OpenExpect, type Purpose, type RecipientPublic, type RecipientSecret, type SealInput, type EnvelopeHeader } from "./envelope.js";
import { PqEncError, SUITE_X_WING_FRODO, type SuiteOptions } from "./suites.js";

export const ARCHIVE_SETTING = "PURSER_ARCHIVE_SECOND_FAMILY";
/** The purposes that are archives: sealed for years, so recorded today and attacked later. */
export const ARCHIVE_PURPOSES: readonly Purpose[] = ["invoice-archive", "ledger-backup", "d1-backup", "backup-manifest", "compliance-evidence", "evidence"];

const Setting = z.enum(["off", "frodokem-976"]);
export type ArchiveSecondFamily = z.infer<typeof Setting>;
export interface ArchivePolicy { secondFamily: ArchiveSecondFamily }

/** The suite each setting requires; "off" requires none. */
const REQUIRED: Readonly<Record<ArchiveSecondFamily, string | null>> = { off: null, "frodokem-976": SUITE_X_WING_FRODO };

/** The policy from the environment: unset is off; any value but the known ones is refused (never read as off). */
export function archivePolicyFrom(env: Record<string, string | undefined> = process.env): ArchivePolicy {
  const raw = env[ARCHIVE_SETTING];
  if (raw === undefined || raw.trim() === "") return { secondFamily: "off" };
  const r = Setting.safeParse(raw.trim());
  if (!r.success) throw new PqEncError("suite_unknown", `${ARCHIVE_SETTING} is off or frodokem-976, not ${JSON.stringify(raw).slice(0, 60)}: refused, nothing sealed or opened`);
  return { secondFamily: r.data };
}

/** The suite an archive must be under with this policy, or null when any suite the key has will do. */
export function requiredArchiveSuite(p: ArchivePolicy): string | null {
  return REQUIRED[p.secondFamily];
}

function isArchive(purpose: Purpose): boolean { return ARCHIVE_PURPOSES.includes(purpose); }

/** Seals an archive: under the policy's two-family suite when set (a recipient key without it is refused), else as sealToRecipient. */
export function sealArchive(input: SealInput, recipient: RecipientPublic, p: ArchivePolicy, o: SuiteOptions = {}): Uint8Array {
  const need = isArchive(input.purpose) ? requiredArchiveSuite(p) : null;
  if (need && recipient.suite !== need) {
    throw new PqEncError("downgrade", `archives are sealed under ${need} here (${ARCHIVE_SETTING}=${p.secondFamily}); the recipient key ${recipient.kid.slice(0, 16)}… is a ${recipient.suite} key: make a two-family key (npm run export-sealed -- keygen --suite ${need}); nothing sealed`);
  }
  return sealToRecipient(input, recipient, o);
}

/** Opens an archive: with the policy set, only one sealed under its two-family suite; else as openWithRecipient. */
export function openArchive(bytes: Uint8Array, secret: RecipientSecret, expect: OpenExpect, p: ArchivePolicy, o: SuiteOptions = {}): { plaintext: Uint8Array; header: EnvelopeHeader } {
  const need = isArchive(expect.purpose) ? requiredArchiveSuite(p) : null;
  if (need && expect.suite !== undefined && expect.suite !== need) throw new PqEncError("downgrade", `${ARCHIVE_SETTING}=${p.secondFamily} requires ${need}; ${expect.suite} was asked for: refused`);
  try {
    return openWithRecipient(bytes, secret, need ? { ...expect, suite: need } : expect, o);
  } catch (e) {
    // A suite other than the one the policy requires is a downgrade, whatever suite it names.
    if (need && e instanceof PqEncError && e.code === "suite_mismatch") throw new PqEncError("downgrade", `${e.message.replace(/^suite_mismatch: /, "")} (${ARCHIVE_SETTING}=${p.secondFamily}: an archive under one family is a downgrade)`);
    throw e;
  }
}
