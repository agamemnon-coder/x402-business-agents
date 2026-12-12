// The archive path's second KEM family (X-PLAN-028; src/crypto/pqenc/archive.ts): behind PURSER_ARCHIVE_SECOND_FAMILY,
// an archive is sealed under X-Wing (ML-KEM-768 + X25519) AND FrodoKEM-976-SHAKE, combined; and a downgrade is refused
// every way it can come: a one-family recipient key, a one-family archive in place of a two-family one, a two-family
// header stripped of its second ciphertext, a header rewritten to X-Wing. Either leg changed and the archive does not
// open (the combined secret needs both). The setting never switches the experimental suite on: the kill switch keeps it
// off until an independent review lists it, and sealing or opening under it is refused meanwhile, fail closed.
import { afterAll, describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { ARCHIVE_SETTING, archivePolicyFrom, openArchive, requiredArchiveSuite, sealArchive, type ArchivePolicy } from "../src/crypto/pqenc/archive.js";
import { MAGIC, parseEnvelope } from "../src/crypto/pqenc/envelope.js";
import { FRODOKEM_976_SHAKE } from "../src/crypto/pqenc/frodokem.js";
import { generateRecipient } from "../src/crypto/pqenc/keys.js";
import { PqEncError, SUITE_X_WING, SUITE_X_WING_FRODO } from "../src/crypto/pqenc/suites.js";
import { openDb } from "../src/db/open.js";
import { backupSigner, makeBackup, openBackup } from "../src/ops/offsiteBackup.js";

const ALLOWED = { allowedSuites: [SUITE_X_WING, SUITE_X_WING_FRODO] };
const ON: ArchivePolicy = { secondFamily: "frodokem-976" };
const OFF: ArchivePolicy = { secondFamily: "off" };
const NOW = new Date("2026-12-12T09:00:00Z");
const twoFamily = generateRecipient(SUITE_X_WING_FRODO, ALLOWED);
const xwingOnly = generateRecipient(SUITE_X_WING, ALLOWED);
const archive = (s = "ten years of invoices") => ({ plaintext: new TextEncoder().encode(s), tenant: "acme", purpose: "invoice-archive" as const, contentType: "application/json", now: NOW });
const EXPECT = { tenant: "acme", purpose: "invoice-archive" as const };
const code = (f: () => unknown): string => { try { f(); return "opened"; } catch (e) { return e instanceof PqEncError ? e.code : `other: ${(e as Error).message}`; } };

/** The envelope again with its header changed (re-framed, canonical); the sealed body as it was. */
function reframe(bytes: Uint8Array, change: (h: Record<string, unknown>) => void): Uint8Array {
  const p = parseEnvelope(bytes);
  const h = JSON.parse(JSON.stringify(p.header)) as Record<string, unknown>;
  change(h);
  const header = new TextEncoder().encode(JSON.stringify(h));
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, header.length);
  return new Uint8Array(Buffer.concat([MAGIC, len, header, p.body]));
}

describe("the setting", () => {
  it("is off unless set, frodokem-976 when set so, and any other value is refused, never read as off", () => {
    expect(archivePolicyFrom({})).toEqual(OFF);
    expect(archivePolicyFrom({ [ARCHIVE_SETTING]: " " })).toEqual(OFF);
    expect(archivePolicyFrom({ [ARCHIVE_SETTING]: "frodokem-976" })).toEqual(ON);
    expect(() => archivePolicyFrom({ [ARCHIVE_SETTING]: "frodo" })).toThrow(/off or frodokem-976/);
    expect(requiredArchiveSuite(ON)).toBe(SUITE_X_WING_FRODO);
    expect(requiredArchiveSuite(OFF)).toBeNull();
  });
});

describe("set: archives are sealed under X-Wing AND FrodoKEM-976, combined", () => {
  it("seals and opens an archive whose header carries both KEMs' ciphertexts, X-Wing first", () => {
    const sealed = sealArchive(archive(), twoFamily, ON, ALLOWED);
    const h = parseEnvelope(sealed).header;
    expect(h.suite).toBe(SUITE_X_WING_FRODO);
    expect(h.enc.map((e) => e.kem)).toEqual(["x-wing", FRODOKEM_976_SHAKE.id]);
    expect(new TextDecoder().decode(openArchive(sealed, twoFamily, EXPECT, ON, ALLOWED).plaintext)).toBe("ten years of invoices");
  });

  it("either leg changed and it does not open: the key needs ML-KEM/X25519 AND FrodoKEM", () => {
    const sealed = sealArchive(archive(), twoFamily, ON, ALLOWED);
    for (const leg of [0, 1]) {
      const changed = reframe(sealed, (h) => {
        const e = (h.enc as { kem: string; value: string }[])[leg]!;
        const b = Buffer.from(e.value, "base64url");
        b[b.length >> 1]! ^= 0x01;
        e.value = b.toString("base64url");
      });
      expect(code(() => openArchive(changed, twoFamily, EXPECT, ON, ALLOWED))).toBe("decrypt_failed");
    }
  });
});

describe("downgrades refused", () => {
  it("sealing an archive to a one-family key while the setting is on: refused, nothing sealed", () => {
    expect(code(() => sealArchive(archive(), xwingOnly, ON, ALLOWED))).toBe("downgrade");
    // Not an archive (an audit pack sent to an auditor): the setting does not reach it.
    expect(parseEnvelope(sealArchive({ ...archive(), purpose: "audit-pack" }, xwingOnly, ON, ALLOWED)).header.suite).toBe(SUITE_X_WING);
  });

  it("a one-family archive where the setting wants two: refused as a downgrade (the same archive opens with the setting off)", () => {
    const old = sealArchive(archive(), xwingOnly, OFF, ALLOWED);
    expect(code(() => openArchive(old, xwingOnly, EXPECT, ON, ALLOWED))).toBe("downgrade");
    expect(code(() => openArchive(old, xwingOnly, { ...EXPECT, suite: SUITE_X_WING }, ON, ALLOWED))).toBe("downgrade");
    expect(code(() => openArchive(old, xwingOnly, EXPECT, OFF, ALLOWED))).toBe("opened");
  });

  it("a two-family header stripped of its FrodoKEM ciphertext, or rewritten to X-Wing: refused, whatever the setting", () => {
    const sealed = sealArchive(archive(), twoFamily, ON, ALLOWED);
    const stripped = reframe(sealed, (h) => { h.enc = (h.enc as { kem: string }[]).slice(0, 1); });
    for (const p of [ON, OFF]) expect(code(() => openArchive(stripped, twoFamily, EXPECT, p, ALLOWED))).toBe("downgrade");
    const relabelled = reframe(sealed, (h) => { h.suite = SUITE_X_WING; h.enc = (h.enc as { kem: string }[]).slice(0, 1); (h.recipient as { kems: string[] }).kems = ["x-wing"]; });
    expect(code(() => openArchive(relabelled, twoFamily, EXPECT, ON, ALLOWED))).toBe("downgrade");
    expect(code(() => openArchive(relabelled, twoFamily, EXPECT, OFF, ALLOWED))).not.toBe("opened");
  });
});

describe("the kill switch decides, not the setting", () => {
  it("while the experimental suite is off (Purser's default list), no two-family key is made and nothing is sealed or opened under it", () => {
    expect(code(() => generateRecipient(SUITE_X_WING_FRODO))).toBe("suite_disabled");
    expect(code(() => sealArchive(archive(), twoFamily, ON))).toBe("suite_disabled");
    const sealed = sealArchive(archive(), twoFamily, ON, ALLOWED);
    expect(code(() => openArchive(sealed, twoFamily, EXPECT, ON))).toBe("suite_disabled");
  });
});

describe("in the off-site backup (src/ops/offsiteBackup.ts)", () => {
  const signer = backupSigner(new Uint8Array(32).fill(9));
  const db = openDb(":memory:");
  for (let i = 0; i < 3; i++) audit(db, "system", "reconcile.done", null, { n: String(i) }, NOW);
  const image = new Uint8Array(db.serialize());
  afterAll(() => db.close());
  const expectRunner = { kind: "runner-ledger" as const, source: "runner", signer: { ed25519: signer.ed25519, ml_dsa_65: signer.ml_dsa_65 } };

  it("a backup and its manifest are sealed under both families and open as themselves", async () => {
    const { backup } = await makeBackup("runner-ledger", "runner", image, twoFamily, signer, NOW, { archive: ON, suites: ALLOWED });
    for (const f of [backup.data, backup.manifest]) expect(parseEnvelope(f).header.enc.map((e) => e.kem)).toEqual(["x-wing", FRODOKEM_976_SHAKE.id]);
    const out = openBackup({ index: new TextEncoder().encode(JSON.stringify(backup.index)), data: backup.data, manifest: backup.manifest }, twoFamily, expectRunner, { archive: ON, suites: ALLOWED });
    expect(Buffer.compare(Buffer.from(out.plaintext), Buffer.from(image))).toBe(0);
  });

  it("refused: a backup to a one-family owner key with the setting on, and a one-family backup opened with it on", async () => {
    await expect(makeBackup("runner-ledger", "runner", image, xwingOnly, signer, NOW, { archive: ON, suites: ALLOWED })).rejects.toThrow(/downgrade/);
    const { backup } = await makeBackup("runner-ledger", "runner", image, xwingOnly, signer, NOW, { archive: OFF, suites: ALLOWED });
    const files = { index: new TextEncoder().encode(JSON.stringify(backup.index)), data: backup.data, manifest: backup.manifest };
    expect(() => openBackup(files, xwingOnly, expectRunner, { archive: ON, suites: ALLOWED })).toThrow(/downgrade/);
    expect(openBackup(files, xwingOnly, expectRunner, { archive: OFF, suites: ALLOWED }).plaintext.length).toBe(image.length);
  });
});
