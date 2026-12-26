// Who stands behind each npm package the products lock (P17-003, X-591-016; src/advisories/npmTrust.ts). The refusals
// first: a package nobody looked up, another file, no signature, a key that is not npm's, provenance that does not hold,
// and a change of hands nobody explained. Then the committed snapshot, verified again without the network.
import { createPrivateKey, generateKeyPairSync, sign, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { changesOf, Explained, EXPLAINED, keyIdOf, lockedNpm, NPM_KEYS, RECORD, Record_, trustProblems, type Described, type Explanation, type LockedNpm, type Row, type TrustRecord } from "../src/advisories/npmTrust.js";
import { fulcioAuthority, pae, readProvenance as read } from "../src/lib/npmProvenance.js";
import { carryOver, describe as described, lockedByProducts, productLockfiles } from "../scripts/npm-trust.js";

const rec = Record_.parse(JSON.parse(readFileSync(RECORD, "utf8"))), explained = Explained.parse(JSON.parse(readFileSync(EXPLAINED, "utf8"))).entries;
const locked = lockedByProducts();
const clone = <T>(x: T): T => structuredClone(x);
const zod = locked.find((p) => p.name === "zod")!;
const zodRow = rec.packages.find((r) => r.name === "zod" && r.version === zod.version)!;
const one = (row: Row, keys = rec.keys): TrustRecord => ({ ...rec, keys, packages: [row] });
const why = (p: LockedNpm, row: Row, e: Explanation[] = []) => trustProblems([p], one(row), e);

describe("the committed snapshot", () => {
  it("covers every npm package the products lock, each signed by npm, each change explained", () => {
    expect(trustProblems(locked, rec, explained)).toEqual([]);
    expect(locked.length).toBeGreaterThan(400);
  });
  it("reads the lockfiles of everything that ships: the runner, the relay, the notary and the browser extension", () => {
    expect(productLockfiles(readFileSync(".github/workflows/osv-scanner.yml", "utf8"))).toEqual(["package-lock.json", "worker/package-lock.json", "notary/package-lock.json", "pq-authenticator/package-lock.json"]);
  });
  it("keeps npm user names and no e-mail address", () => {
    expect(readFileSync(RECORD, "utf8")).not.toMatch(/[\w.+-]+@[\w-]+\.(?:com|org|io|net|dev)\b/i);
  });
});

describe("what does not pass", () => {
  it("a package bumped without looking it up", () => {
    expect(trustProblems([{ ...zod, version: "4.99.0" }], rec, [])).toEqual([expect.stringMatching(/^zod@4\.99\.0 \(package-lock\.json\) has not been looked up; run npm run npm-trust/)]);
  });
  it("a lockfile that locks another file than the registry's, or one from another place", () => {
    expect(why({ ...zod, integrity: `sha512-${Buffer.alloc(64, 1).toString("base64")}` }, zodRow)).toEqual([expect.stringMatching(/locks another file/)]);
    expect(why({ ...zod, resolved: "https://registry.example.com/zod.tgz" }, zodRow)).toEqual([expect.stringMatching(/does not come from the npm registry/)]);
    expect(why({ ...zod, resolved: "git+ssh://git@github.com/x/zod.git" }, zodRow)).toHaveLength(1);
  });
  it("no signature, one over another file, and one by a key that is not npm's though the record names it as npm's", () => {
    expect(why(zod, { ...zodRow, signatures: [] })).toEqual([expect.stringMatching(/no signature/)]);
    const other = `sha512-${Buffer.alloc(64, 2).toString("base64")}`;
    expect(why({ ...zod, integrity: other }, { ...zodRow, integrity: other })).toEqual([expect.stringMatching(/does not verify/)]);
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const forged = { ...rec.keys[0]!, keyid: NPM_KEYS[1]!, expires: null, key: publicKey.export({ type: "spki", format: "der" }).toString("base64") };
    const row = { ...zodRow, integrity: other, signatures: [{ keyid: NPM_KEYS[1]!, sig: sign("sha256", Buffer.from(`zod@${zod.version}:${other}`), privateKey).toString("base64") }] };
    const p = trustProblems([{ ...zod, integrity: other }], one(row, [forged]), []);
    expect(p.some((x) => /is not a registry key pinned/.test(x))).toBe(true);
    expect(p.some((x) => /no registry key/.test(x))).toBe(true);
    // The same key under its own name is no better: it is not pinned.
    const honest = { ...forged, keyid: keyIdOf(forged) };
    expect(trustProblems([{ ...zod, integrity: other }], one({ ...row, signatures: [{ ...row.signatures[0]!, keyid: honest.keyid }] }, [honest]), []).some((x) => /is not a registry key pinned/.test(x))).toBe(true);
    for (const k of rec.keys) expect(keyIdOf(k)).toBe(k.keyid);
  });
  it("a forged key with the real key's point written behind it, which would lend it the real key's name", () => {
    // OpenSSL reads the first key of the bytes and passes over the rest: the name must be of the key that verifies.
    const other = `sha512-${Buffer.alloc(64, 2).toString("base64")}`, real = rec.keys.find((k) => k.keyid === NPM_KEYS[1])!;
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const forged = { ...real, expires: null, key: Buffer.concat([publicKey.export({ type: "spki", format: "der" }), Buffer.from(real.key, "base64").subarray(-65)]).toString("base64") };
    const row = { ...zodRow, integrity: other, signatures: [{ keyid: real.keyid, sig: sign("sha256", Buffer.from(`zod@${zod.version}:${other}`), privateKey).toString("base64") }] };
    expect(trustProblems([{ ...zod, integrity: other }], one(row, [forged]), []).some((x) => /is not a registry key pinned/.test(x))).toBe(true);
  });
  it("a version the registry gives no day for: its key and its age cannot be judged", () => {
    expect(why(zod, { ...zodRow, published_at: null })).toEqual([expect.stringMatching(/does not say when it was published/)]);
  });
  it("provenance that did not hold: nothing explains that away", () => {
    const row = { ...zodRow, provenance: null, provenance_refused: "zod: its certificate is not one Sigstore issued" };
    expect(why(zod, row)).toEqual(["zod: its certificate is not one Sigstore issued"]);
  });
  it("a change nobody explained; one explained for another version or in other words; an explanation left behind", () => {
    const change = { change: "new_publisher" as const, detail: "mallory; 4.6.6 was published by colinhacks" };
    const row = { ...clone(zodRow), changes: [change] };
    const e: Explanation = { package: "zod", version: zod.version, ...change, why: "a made-up reason long enough to be one, for this test", looked_at: "2026-12-25" };
    expect(why(zod, row)).toEqual([expect.stringMatching(/new_publisher \(mallory; .*does not say why that is right/)]);
    expect(why(zod, row, [e])).toEqual([]);
    expect(why(zod, row, [{ ...e, detail: "someone else" }])).toHaveLength(2);
    expect(why(zod, row, [{ ...e, version: "4.0.0" }])).toHaveLength(2);
    expect(why(zod, { ...row, changes: [] }, [e])).toEqual([expect.stringMatching(/explains nothing any more/)]);
    expect(() => Explained.parse({ schema: "purser.npm-registry-explained/v1", note: "", entries: [{ ...e, why: "fine" }] })).toThrow();
  });
});

describe("the changes a person must read", () => {
  const d: Described = { published_by: "anna", published_at: "2026-10-01T00:00:00Z", maintainers: ["anna", "ben"], provenance: false, repository: "git+https://github.com/Acme/Left-Pad.git", previous: { version: "1.0.0", published_by: "anna", maintainers: ["anna", "ben"], provenance: false } };
  const proof = { repository: "github.com/acme/left-pad", workflow: ".github/workflows/release.yml" };
  const of = (x: Partial<Described>, p: Row["provenance"] = null, script = false, before: string[] | null = null) => changesOf({ ...d, ...x }, p, "2026-12-25", script, before).map((c) => c.change);
  it("nothing for the same hands, or for one who could already publish it", () => {
    expect(of({})).toEqual([]);
    expect(of({ published_by: "ben" })).toEqual([]);
    expect(of({ previous: null, published_by: "anyone" })).toEqual([]);
  });
  it("a new publisher; a CI only when it proves its build", () => {
    expect(of({ published_by: "mallory" })).toEqual(["new_publisher"]);
    expect(of({ published_by: "github actions" })).toEqual(["new_publisher"]);
    expect(of({ published_by: "github actions" }, proof)).toEqual([]);
  });
  it("a taker who puts out two versions in a row: held against the version locked before, not only the one just before it", () => {
    const last = { ...zodRow, name: "left-pad", version: "0.9.0", published_by: "anna", maintainers: ["anna", "ben"], provenance: proof };
    const twice: Described = { ...d, published_by: "mallory", maintainers: ["mallory"], previous: { version: "1.0.0", published_by: "mallory", maintainers: ["mallory"], provenance: false } };
    expect(changesOf(twice, null, "2026-12-25", false, null)).toEqual([]);
    expect(changesOf(twice, null, "2026-12-25", false, null, last).map((c) => [c.change, c.detail])).toEqual([["new_publisher", "mallory; 0.9.0, locked before, was published by anna"], ["provenance_dropped", "0.9.0, locked before, had it"]]);
    // One change is said once, and the same hands as before are none.
    expect(changesOf({ ...twice, previous: d.previous }, null, "2026-12-25", false, null, last).map((c) => c.change)).toEqual(["new_publisher", "provenance_dropped"]);
    expect(changesOf({ ...d, published_by: "ben" }, proof, "2026-12-25", false, null, last)).toEqual([]);
  });
  it("a build that moved to another repository, though the package now names that one itself", () => {
    const moved = { ...proof, repository: "github.com/mallory/left-pad" }, mine = { repository: "github.com/mallory/left-pad" };
    expect(of(mine, moved)).toEqual([]);
    expect(of({ ...mine, previous: { ...d.previous!, repository: "https://github.com/acme/left-pad" } }, moved)).toEqual(["built_elsewhere"]);
    const last = { ...zodRow, name: "left-pad", version: "0.9.0", published_by: "anna", maintainers: ["anna"], provenance: proof };
    expect(changesOf({ ...d, ...mine }, moved, "2026-12-25", false, null, last).map((c) => c.change)).toEqual(["built_elsewhere"]);
  });
  it("a name the registry leaves out: nobody named is not the same hands", () => {
    expect(of({ published_by: null })).toEqual(["new_publisher"]);
    expect(of({ published_by: null, previous: { ...d.previous!, published_by: null } })).toEqual([]);
  });
  it("provenance the version before had and this one lacks, or that names another repository", () => {
    expect(of({ previous: { ...d.previous!, provenance: true } })).toEqual(["provenance_dropped"]);
    expect(of({}, { ...proof, repository: "github.com/mallory/left-pad" })).toEqual(["built_elsewhere"]);
    for (const repository of ["acme/left-pad", "github:acme/left-pad", "git@github.com:acme/left-pad.git", "https://github.com/acme/left-pad/tree/main/packages/x"]) expect(of({ repository }, proof)).toEqual([]);
  });
  it("someone who can publish it since the last snapshot; one who left is no risk", () => {
    expect(of({ maintainers: ["anna", "ben", "carl"] }, null, false, ["anna", "ben"])).toEqual(["maintainer_added"]);
    expect(of({ maintainers: ["anna"] }, null, false, ["anna", "ben"])).toEqual([]);
  });
  it("a version out for less than five days, and a script that runs on install", () => {
    expect(of({ published_at: "2026-12-21T12:00:00Z" })).toEqual(["young"]);
    expect(of({ published_at: "2026-12-20T12:00:00Z" })).toEqual([]);
    expect(of({}, null, true)).toEqual(["install_script"]);
  });
  it("the next snapshot does not wash a change out, and holds a new version against the one locked before", () => {
    const row = (version: string, published_at: string, o: Partial<Row> = {}): Row => ({ ...zodRow, name: "left-pad", version, published_at, published_by: "anna", maintainers: ["anna"], provenance: null, changes: [], ...o });
    const p = { name: "left-pad", version: "1.0.1", script: false }, seen = { change: "new_publisher" as const, detail: "mallory; 0.9.0, locked before, was published by anna" };
    const now: Described = { ...d, published_by: "mallory", maintainers: ["mallory"], previous: { version: "1.0.0", published_by: "mallory", maintainers: ["mallory"], provenance: false } };
    expect(carryOver([row("0.9.0", "2026-01-01")], p, now, null, "2026-12-25", ["mallory"])).toEqual([seen]);
    // Looked at again: the older version is out of the snapshot, the change stays, once.
    expect(carryOver([row("1.0.1", now.published_at!, { changes: [seen] })], p, now, null, "2026-12-26", ["mallory"])).toEqual([seen]);
    // Two lines locked side by side for longer are no news.
    expect(carryOver([row("0.9.0", "2026-01-01"), row("1.0.1", now.published_at!)], p, now, null, "2026-12-26", ["mallory"])).toEqual([]);
    expect(carryOver([], { ...p, script: true }, now, null, "2026-12-26", null).map((c) => c.change)).toEqual(["install_script"]);
  });
  it("reads the version before by its day, leaving pre-releases out", () => {
    const v = (by: string, att = false) => ({ _npmUser: { name: by, email: "x@example.invalid" }, maintainers: [{ name: by }], dist: { integrity: "sha512-AA==", signatures: [], ...(att ? { attestations: {} } : {}) } });
    const doc = { maintainers: [{ name: "Anna" }], time: { "1.0.0": "2026-01-01", "2.0.0-beta.1": "2026-03-01", "1.0.1": "2026-02-01", "2.0.0": "2026-04-01" }, versions: { "1.0.0": v("anna"), "1.0.1": v("ben", true), "2.0.0-beta.1": v("carl"), "2.0.0": v("Anna") } };
    expect(described(doc, "2.0.0").previous).toEqual({ version: "1.0.1", published_by: "ben", maintainers: ["ben"], provenance: true, repository: null });
    expect(described(doc, "1.0.0")).toMatchObject({ previous: null, published_by: "anna" });
    expect(JSON.stringify(described(doc, "2.0.0"))).not.toContain("example.invalid");
  });
  it("leaves out what a lockfile links or bundles, and keeps an alias under its real name", () => {
    const text = JSON.stringify({ packages: { "": {}, "packages/a": { version: "1.0.0" }, "node_modules/a": { link: true, resolved: "packages/a" }, "node_modules/b": { version: "1.0.0", integrity: "i", resolved: "r", bundleDependencies: ["c"] }, "node_modules/b/node_modules/c": { version: "2.0.0", inBundle: true }, "node_modules/d": { name: "@x/real", version: "3.0.0", integrity: "j", resolved: "r", hasInstallScript: true } } });
    expect(lockedNpm("l", text).map((p) => [p.name, p.version, p.script])).toEqual([["b", "1.0.0", false], ["@x/real", "3.0.0", true]]);
  });
  it("does not take a lockfile's word that a package is bundled, or skip one without a version: npm installs both", () => {
    // npm fetches what a bundle turns out not to hold; a flag written by hand would only hide the entry from this check.
    const evil = { inBundle: true, integrity: "sha512-AA==", resolved: "https://registry.example.com/evil.tgz" };
    const text = JSON.stringify({ packages: { "": {}, "node_modules/evil": { version: "1.0.0", ...evil }, "node_modules/b": { version: "1.0.0", integrity: "i", resolved: "r", bundleDependencies: ["evil"] }, "node_modules/b/node_modules/evil": { version: "2.0.0", ...evil }, "node_modules/bare": { resolved: "https://registry.example.com/bare.tgz" } } });
    const found = lockedNpm("l", text);
    expect(found.map((p) => `${p.name}@${p.version}`)).toEqual(["evil@1.0.0", "b@1.0.0", "evil@2.0.0", "bare@"]);
    expect(trustProblems(found.filter((p) => p.name !== "b"), rec, [])).toHaveLength(3);
  });
});

describe("build provenance", () => {
  // A real answer of the registry (zod 4.6.7), cut to what is read: its certificate is Sigstore's.
  const fix = JSON.parse(readFileSync("test/fixtures/npm-provenance-zod.json", "utf8")) as { name: string; version: string; integrity: string; answer: { attestations: { predicateType: string; bundle: { verificationMaterial: { certificate: { rawBytes: string } }; dsseEnvelope: { payload: string; payloadType: string; signatures: { sig: string }[] } } }[] } };
  const pem = readFileSync("docs/security/sigstore-fulcio.pem", "utf8"), authority = fulcioAuthority(pem);
  const readProvenance = (p: { name: string; version: string; integrity: string }, answer: unknown, by = authority) => read(p, answer, by);
  const slsa = (a: typeof fix.answer) => a.attestations.find((x) => x.predicateType.startsWith("https://slsa.dev/"))!.bundle;
  it("names the repository and the workflow the certificate vouches for", () => {
    expect(readProvenance(fix, fix.answer)).toEqual({ repository: "github.com/colinhacks/zod", workflow: ".github/workflows/release.yml" });
  });
  it("refuses it for another version, another file, or with a changed statement", () => {
    expect(readProvenance({ ...fix, version: "4.6.8" }, fix.answer)).toMatchObject({ refused: expect.stringMatching(/another package or another file/) });
    expect(readProvenance({ ...fix, integrity: `sha512-${Buffer.alloc(64).toString("base64")}` }, fix.answer)).toMatchObject({ refused: expect.stringMatching(/another package or another file/) });
    const a = clone(fix.answer), e = slsa(a).dsseEnvelope;
    e.payload = Buffer.from(Buffer.from(e.payload, "base64").toString("utf8").replace("4.6.7", "4.6.8")).toString("base64");
    expect(readProvenance({ ...fix, version: "4.6.8" }, a)).toMatchObject({ refused: expect.stringMatching(/not signed by its certificate's key/) });
  });
  it("refuses a statement signed by someone with a certificate of their own", () => {
    // The attacker's key signs the right statement, but only Sigstore's certificate would vouch for that key.
    const a = clone(fix.answer), b = slsa(a);
    const key = createPrivateKey(generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }));
    b.dsseEnvelope.signatures = [{ sig: sign("sha256", pae(b.dsseEnvelope.payloadType, Buffer.from(b.dsseEnvelope.payload, "base64")), key).toString("base64") }];
    expect(readProvenance(fix, a)).toMatchObject({ refused: expect.stringMatching(/not signed by its certificate's key/) });
    // And with another authority than Sigstore's, even the real one is refused.
    expect(readProvenance(fix, fix.answer, [new X509Certificate(Buffer.from(b.verificationMaterial.certificate.rawBytes, "base64"))])).toMatchObject({ refused: expect.stringMatching(/not one Sigstore issued/) });
  });
  it("takes no other authority from the file than the pinned one, in its order", () => {
    const [issuer, root] = pem.split(/(?<=-----END CERTIFICATE-----\n)/);
    for (const x of ["", issuer!, root! + issuer!, pem + issuer!]) expect(() => fulcioAuthority(x)).toThrow(/pinned/);
  });
  it("refuses an answer without build provenance", () => {
    expect(readProvenance(fix, { attestations: [] })).toMatchObject({ refused: expect.stringMatching(/no build provenance/) });
    expect(readProvenance(fix, null)).toHaveProperty("refused");
    expect(readProvenance(fix, { attestations: [{ predicateType: "https://slsa.dev/provenance/v1", bundle: {} }] })).toMatchObject({ refused: expect.stringMatching(/not a Sigstore bundle/) });
  });
});
