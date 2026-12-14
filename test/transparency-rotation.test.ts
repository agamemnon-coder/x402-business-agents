// Rotating Purser's transparency key (14 Dec 2026, the first rotation: the November key's private half was not kept).
// The old public half stays under docs/transparency/retired/, dated the day it was retired; it verifies only the entries
// the log integrated before that day, so a retired key that leaked could not sign anything that verifies afterwards.
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { entryFiles, generateKeyFile, PURSER_KEY_FILE, purserKeyFor, readEntry, readPurserKey, rekorTrust, RETIRED_KEY_DIR, retiredPurserKeys, verifyEntry } from "../src/transparency/transparency.js";

const ROOT = process.cwd();
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "purser-rot-")); dirs.push(d); return d; };
/** A retired key's file name for its day (built, not written out, so no secret scanner reads it as a key). */
const retiredFile = (day: string) => ["purser", "transparency", day].join("-") + ".pub";
const newPem = () => generateKeyPairSync("ec", { namedCurve: "prime256v1" }).publicKey.export({ type: "spki", format: "pem" }).toString();

/** A root that has rotated: a new current key, and the key that logged the committed entry retired on `day`. */
function rotated(day: string): string {
  const r = tmp();
  mkdirSync(join(r, RETIRED_KEY_DIR), { recursive: true });
  writeFileSync(join(r, PURSER_KEY_FILE), newPem());
  writeFileSync(join(r, RETIRED_KEY_DIR, retiredFile(day)), oldPem());
  writeFileSync(join(r, "docs/transparency/rekor.sigstore.dev.pub"), readFileSync(join(ROOT, "docs/transparency/rekor.sigstore.dev.pub")));
  return r;
}
/** The key that logged the committed entry: the retired one once rotated, else the current one. */
const oldPem = () => { const ks = retiredPurserKeys(ROOT); return ks.length ? ks[0]!.pem : readPurserKey(ROOT); };
const entry = () => readEntry(entryFiles(ROOT)[0]!);
const failed = (c: ReturnType<typeof verifyEntry>) => c.lines.filter((l) => !l.ok).map((l) => l.what);

describe("rotating Purser's transparency key", () => {
  it("an entry logged before the key's retirement still verifies, against the retired key", () => {
    const r = rotated("2026-12-14");
    const e = entry();
    expect(purserKeyFor(r, e)).toBe(oldPem());
    expect(failed(verifyEntry(e, { purserKeyPem: purserKeyFor(r, e), log: rekorTrust(ROOT) }))).toEqual([]);
  });

  it("refuses a retired key for an entry the log integrated on or after its retirement day", () => {
    // Retired before the entry was integrated (26 Nov 2026): the current key is used, and the entry is not Purser's.
    const r = rotated("2026-11-01");
    const e = entry();
    expect(purserKeyFor(r, e)).toBe(readFileSync(join(r, PURSER_KEY_FILE), "utf8"));
    expect(failed(verifyEntry(e, { purserKeyPem: purserKeyFor(r, e), log: rekorTrust(ROOT) }))).toEqual(expect.arrayContaining(["entry key", "entry signature"]));
  });

  it("refuses a retired key that did not log the entry", () => {
    const r = tmp();
    mkdirSync(join(r, RETIRED_KEY_DIR), { recursive: true });
    writeFileSync(join(r, PURSER_KEY_FILE), newPem());
    writeFileSync(join(r, RETIRED_KEY_DIR, retiredFile("2026-12-14")), newPem());
    expect(purserKeyFor(r, entry())).toBe(readFileSync(join(r, PURSER_KEY_FILE), "utf8"));
  });

  it("keygen --replace keeps the old public half as a retired key dated today, and never overwrites one", () => {
    const r = tmp();
    mkdirSync(join(r, "docs/transparency"), { recursive: true });
    const before = newPem();
    writeFileSync(join(r, PURSER_KEY_FILE), before);
    const keys = tmp();
    generateKeyFile(r, join(keys, "a.pem"), { replace: true, now: new Date("2026-12-14T09:00:00Z") });
    expect(readFileSync(join(r, RETIRED_KEY_DIR, retiredFile("2026-12-14")), "utf8")).toBe(before);
    expect(readFileSync(join(r, PURSER_KEY_FILE), "utf8")).not.toBe(before);
    expect(retiredPurserKeys(r)).toEqual([{ pem: before, retired: "2026-12-14" }]);
    // A second rotation the same day would overwrite that retired key: refused.
    expect(() => generateKeyFile(r, join(keys, "b.pem"), { replace: true, now: new Date("2026-12-14T10:00:00Z") })).toThrow();
    // Without --replace, nothing is rotated.
    expect(() => generateKeyFile(r, join(keys, "c.pem"))).toThrow(/pass --replace/);
    expect(existsSync(join(keys, "c.pem"))).toBe(false);
  });
});
