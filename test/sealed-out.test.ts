// The sealed export (src/sealedout/, docs/security/sealed-export.md): what opens it, and above all what does not. The
// console seals and the offline opener opens with exactly this code.
import { describe, expect, it, beforeAll } from "vitest";
import { COMPOSITE_CONTEXT, compositeSigner, publicOf } from "../src/crypto/compositeSig.js";
import { zipStore, unzipStore } from "../src/lib/zip.js";
import { newAccountantKey, openKeyFile, readPublicFile } from "../src/sealedout/accountantKey.js";
import { b64u, concat, heard, readU32, sha256Hex, spoken, u32, utf8 } from "../src/sealedout/bytes.js";
import { decapsulate, encapsulate, kemPublic } from "../src/sealedout/kem.js";
import { buildPack, readPack, safePath, type PackFile } from "../src/sealedout/pack.js";
import { newPassphrase, weakPassphrase } from "../src/sealedout/passphrase.js";
import { newFileId, openAsAccountant, openOwn, prfInput, readHeader, sealForAccountant, sealOwn } from "../src/sealedout/seal.js";
import { senderFingerprint, STATEMENT_CONTEXT, statementBytes, type SealedStatement, type StatementBody } from "../src/sealedout/statement.js";
import { zipOut } from "../src/sealedout/zipOut.js";

const NOW = new Date("2026-12-24T10:00:00.000Z");
const PASS = "correct horse battery staple 24";
const about = { company: { id: "t_northwind", name: "Northwind Outdoor" }, export_id: "x_abcdefghijkl", made_at: NOW.toISOString() };
const files: PackFile[] = [
  { path: "books/manifest.json", content: utf8('{"a":1}') },
  { path: "documents/big.pdf", content: new Uint8Array(1024 * 1024 + 7).map((_, i) => i * 31) },
  { path: "documents/empty.txt", content: new Uint8Array(0) },
];
const code = async (p: Promise<unknown>) => p.then(() => "opened", (e: { code?: string }) => e.code ?? String(e));
const flip = (b: Uint8Array, at: number) => { const c = new Uint8Array(b); c[at]! ^= 1; return c; };
/** A file with its header replaced by other JSON, its length field kept right. */
interface AnyHeader { format: string; kind: string; bytes: number; ways: Record<string, unknown>[] }
const reheader = (f: Uint8Array, change: (h: AnyHeader) => unknown) => {
  const at = 23 + 4, len = readU32(f, 23), h = JSON.parse(new TextDecoder().decode(f.subarray(at, at + len))) as AnyHeader;
  const head = utf8(JSON.stringify(change(h) ?? h));
  return concat(f.subarray(0, 23), u32(head.byteLength), head, f.subarray(at + len));
};

let pack: Uint8Array, own: Uint8Array, id: string;
const prf = { credentialId: "Y3JlZGVudGlhbC1pZC0x", output: new Uint8Array(32).fill(7) };
beforeAll(async () => { pack = await buildPack(about, files); id = newFileId(); own = await sealOwn({ id, pack, passphrase: PASS, passkey: prf, now: NOW }); });

describe("a company's own sealed export", () => {
  it("opens with the passphrase, and with the passkey it was also sealed for, to the same bytes", async () => {
    for (const o of [await openOwn(own, { passphrase: `  ${PASS} ` }), await openOwn(own, { passkey: prf })]) {
      expect(o.index.company.name).toBe("Northwind Outdoor");
      expect(o.files.map((f) => f.path)).toEqual(files.map((f) => f.path));
      for (const [i, f] of o.files.entries()) expect(await sha256Hex(f.content)).toBe(await sha256Hex(files[i]!.content));
    }
  });
  it("shows no company name and no file name to whoever only holds it", () => {
    const seen = new TextDecoder("latin1").decode(own);
    for (const w of ["Northwind", "documents/", "t_northwind", "x_abcdefghijkl"]) expect(seen).not.toContain(w);
  });
  it("refuses a wrong passphrase and another passkey", async () => {
    expect(await code(openOwn(own, { passphrase: `${PASS}5` }))).toBe("wrong_secret");
    expect(await code(openOwn(own, { passkey: { ...prf, output: new Uint8Array(32).fill(8) } }))).toBe("wrong_secret");
    expect(await code(openOwn(own, { passkey: { ...prf, credentialId: "YW5vdGhlci1jcmVkZW50" } }))).toBe("wrong_secret");
  });
  it("refuses one changed byte anywhere: the frame, the header, the commitment, each segment, each tag", async () => {
    const head = 27 + readU32(own, 23);
    const at = [0, 22, 23, 26, 27, 60, head - 1, head, head + 31, head + 32, head + 32 + 1024 * 1024 + 15, head + 32 + 1024 * 1024 + 16, own.byteLength - 1];
    for (let i = 27; i < head; i += 41) at.push(i);
    for (const i of at) expect(await code(openOwn(flip(own, i), { passkey: prf })), `byte ${i}`).not.toBe("opened");
  });
  it("refuses a file cut short, longer, or with its segments swapped", async () => {
    const head = 27 + readU32(own, 23) + 32, seg = 1024 * 1024 + 16;
    for (const n of [0, 10, 24, 26, 40, head, head + seg, own.byteLength - 1]) expect(await code(openOwn(own.slice(0, n), { passkey: prf })), `cut at ${n}`).toMatch(/cut_or_longer|not_sealed_export/);
    expect(await code(openOwn(concat(own, new Uint8Array(1)), { passkey: prf }))).toBe("cut_or_longer");
    // The first segment alone, with a header that says so: the last segment is missing, and the header is not the one sealed.
    const alone = reheader(own.slice(0, head + seg), (h) => { h.bytes = 1024 * 1024; });
    expect(await code(openOwn(alone, { passkey: prf }))).toBe("changed");
  });
  it("is never a passkey alone, not when made and not when opened", async () => {
    expect(await code(sealOwn({ id, pack, passphrase: "", passkey: prf, now: NOW }))).toBe("weak_passphrase");
    expect(await code(openOwn(reheader(own, (h) => { h.ways = [h.ways[1]!]; }), { passkey: prf }))).toBe("prf_alone");
  });
  it("says in plain words what opens it, and only what is true", async () => {
    expect(readHeader(own).header.needs).toBe("passphrase or passkey");
    expect(readHeader(await sealOwn({ id, pack, passphrase: PASS, now: NOW })).header.needs).toBe("passphrase");
    for (const w of ["passphrase", "the accountant's own key", undefined]) expect(await code(openOwn(reheader(own, (h) => { (h as { needs?: string }).needs = w; }), { passkey: prf }))).toBe(w === undefined ? "changed" : "malformed");
  });
  it("refuses a header that asks for a faster or an endless key derivation, another format, or a second spelling", async () => {
    for (const n of [1, 600_000, 2_000_000_000]) expect(await code(openOwn(reheader(own, (h) => { h.ways[0]!.iterations = n; }), { passphrase: PASS }))).toBe("malformed");
    expect(await code(openOwn(reheader(own, (h) => { h.format = "purser.sealed-export/v0"; }), { passkey: prf }))).toBe("malformed");
    expect(await code(openOwn(reheader(own, (h) => { const { bytes, ...rest } = h; return { bytes, ...rest }; }), { passkey: prf }))).toBe("malformed");
    expect(await code(openOwn(reheader(own, (h) => { h.kind = "accountant"; }), { passkey: prf }))).toBe("malformed");
    expect(await code(openOwn(reheader(own, (h) => { h.ways = [h.ways[0]!, h.ways[0]!]; }), { passphrase: PASS }))).toBe("malformed");
  });
  it("shares no key, salt or nonce between two files of the same contents and passphrase", async () => {
    const again = await sealOwn({ id: newFileId(), pack, passphrase: PASS, passkey: prf, now: NOW });
    const a = readHeader(own).header, b = readHeader(again).header, vals = (h: typeof a) => h.ways.flatMap((w) => [w.nonce, w.key, ..."salt" in w ? [w.salt] : []]);
    expect(new Set([...vals(a), ...vals(b)]).size).toBe(vals(a).length * 2);
    // A way of one file does not open the other.
    expect(await code(openOwn(reheader(again, (h) => { h.ways = a.ways; }), { passkey: prf }))).toBe("wrong_secret");
    expect(b64u(await prfInput(a.id))).not.toBe(b64u(await prfInput(b.id)));
  });
  it("refuses a weak passphrase, and proposes one of 125 random bits", () => {
    for (const p of ["short", "aaaaaaaaaaaaaaaaaaaaaaaa", "abababababababababab", "               x"]) expect(weakPassphrase(p), p).not.toBeNull();
    const many = new Set(Array.from({ length: 50 }, newPassphrase));
    expect(many.size).toBe(50);
    for (const p of many) { expect(p).toMatch(/^([A-HJ-NP-Z2-9]{5}-){4}[A-HJ-NP-Z2-9]{5}$/); expect(weakPassphrase(p)).toBeNull(); }
  });
});

describe("the pack inside", () => {
  it("refuses names that would be written elsewhere or over each other", async () => {
    for (const p of ["../x.txt", "a/../b.txt", "/etc/x.txt", "a\\b.txt", "C:x.txt", ".hidden.txt", "a//b.txt", "con.txt", "a/NUL.txt", "x.txt.", "a\u00a0b.txt", ".txt", ""]) expect(safePath(p), p).toBe(false);
    expect(safePath("a/b-1.txt")).toBe(true);
    const f = (path: string) => ({ path, content: utf8("x") });
    for (const [two, why] of [[["a.txt", "a.txt"], /same name/], [["A.txt", "a.txt"], /same name/], [["a.txt", "a.txt/b.txt"], /named as a folder/]] as const) await expect(buildPack(about, two.map(f))).rejects.toThrow(why);
    await expect(buildPack(about, Array.from({ length: 20_001 }, (_, i) => f(`${i}.txt`)))).rejects.toThrow(/more than 20000 files/);
  });
  it("refuses a pack whose index and bytes differ, in either direction", async () => {
    expect(await code(readPack(concat(pack, utf8("x"))))).toBe("bad_pack");
    expect(await code(readPack(pack.slice(0, -1)))).toBe("bad_pack");
    expect(await code(readPack(flip(pack, pack.byteLength - 1)))).toBe("bad_pack");
  });
  it("saves as the same zip bytes src/lib/zip.ts writes", () => {
    const z = zipOut(files, NOW.toISOString());
    expect(Buffer.compare(Buffer.from(z), zipStore(files, NOW.toISOString()))).toBe(0);
    expect(unzipStore(Buffer.from(z)).every((e) => e.crcOk)).toBe(true);
  });
});

describe("a passphrase for a new file", () => {
  it("is not short in disguise, a row of keys, a count, or one word again and again", () => {
    for (const p of ["1234567890123456", "abcdefghijklmnop", "qwertyuiopasdfgh", "zxcvbnmasdfghjkl", "password12345678", "Password123Password123!", "welkom welkom welkom 1", "wachtwoord123456", "1qaz2wsx3edc4rfv", "1q2w3e4r5t6y7u8i", "Northwind1Northwind1", "\ufdfa", "\ud800".repeat(16), "aaaaaaaaaaaaaaaa", "short"]) expect([p, weakPassphrase(p)]).not.toEqual([p, null]);
    for (const p of ["de kat zit op het dak van de buren", "Correct horse 7 battery", newPassphrase(), newPassphrase()]) expect([p, weakPassphrase(p)]).toEqual([p, null]);
  });
});

describe("what a pack may hold", () => {
  const one = (path: string) => buildPack(about, [{ path, content: utf8("x") }]);
  const reindex = (change: (text: string) => string) => { const at = 33, len = readU32(pack, 29), head = utf8(change(new TextDecoder().decode(pack.subarray(at, at + len)))); return concat(pack.subarray(0, 29), u32(head.byteLength), head, pack.subarray(at + len)); };
  it("only the kinds of file Purser writes: nothing that runs, nothing a folder obeys", async () => {
    for (const p of ["documents/changed-bank-account.pdf.hta", "setup.exe", "autorun.inf", "desktop.ini", "a.lnk", "noextension"]) expect(await code(one(p)), p).toBe("bad_pack");
  });
  it("one way of writing its list: no padding, no second key of a name, no day that does not exist, not too many files", async () => {
    expect(await code(readPack(reindex((t) => t)))).toBe("opened");
    for (const [what, f] of [["padding", (t: string) => `${t}   `], ["twice", (t: string) => t.replace('{"format"', '{"format":"x","format"')], ["day", (t: string) => t.replace(about.made_at, "9999-99-99T99:99:99.999Z")], ["year", (t: string) => t.replace(about.made_at, "+012026-01-01T00:00:00.000Z")], ["many", (t: string) => t.replace('"files":[', `"files":[${"{},".repeat(20_001)}`)]] as const) expect(await code(readPack(reindex(f))), what).toBe("bad_pack");
  });
});

describe("sealed for an accountant", () => {
  const KEYPASS = "an accountant's own long words";
  const signer = compositeSigner(new Uint8Array(32).fill(3)), other = compositeSigner(new Uint8Array(32).fill(4));
  let pub: { publicKey: Uint8Array; fingerprint: string }, seed: Uint8Array, keyFile: string, sender: string, sealed: Uint8Array, fid: string;
  const state = async (o: Partial<StatementBody> = {}, by = signer): Promise<SealedStatement> => {
    const b: StatementBody = { format: "purser.sealed-export-statement/v1", company_id: about.company.id, company_name: about.company.name, file_id: fid, recipient: pub.fingerprint, pack_sha256: await sha256Hex(pack), signed_at: NOW.toISOString(), signer: publicOf(by), ...o };
    return { ...b, signatures: by.sign("sealedExport", statementBytes(b)) };
  };
  beforeAll(async () => {
    const k = await newAccountantKey(KEYPASS);
    keyFile = k.keyFile; pub = await readPublicFile(k.publicFile); seed = (await openKeyFile(keyFile, KEYPASS)).seed; fid = newFileId();
    sender = (await senderFingerprint(signer)).slice(0, 32);
    sealed = await sealForAccountant({ id: fid, pack, publicKey: pub.publicKey, statement: await state(), now: NOW });
  });

  it("opens with that accountant's key and the company's code, and says who sent it", async () => {
    const o = await openAsAccountant(sealed, seed, heard(spoken(await senderFingerprint(signer)))!);
    expect(o.statement.company_name).toBe("Northwind Outdoor");
    expect(o.files).toHaveLength(3);
  });
  it("refuses another key, another sender, and a file for the company itself", async () => {
    expect(await code(openAsAccountant(sealed, new Uint8Array(32).fill(9), sender))).toBe("wrong_recipient");
    expect(await code(openAsAccountant(sealed, seed, (await senderFingerprint(other)).slice(0, 32)))).toBe("wrong_sender");
    expect(await code(openAsAccountant(sealed, seed, ""))).toBe("wrong_sender");
    expect(await code(openAsAccountant(own, seed, sender))).toBe("not_this_kind");
    expect(await code(openOwn(sealed, { passphrase: PASS }))).toBe("not_this_kind");
  });
  it("refuses a swapped accountant: the fingerprint, the key share or the whole way of another", async () => {
    const them = await readPublicFile((await newAccountantKey(KEYPASS)).publicFile);
    expect(await code(openAsAccountant(reheader(sealed, (h) => { h.ways[0]!.fingerprint = them.fingerprint; }), seed, sender))).toBe("wrong_recipient");
    expect(await code(openAsAccountant(reheader(sealed, (h) => { h.ways[0]!.enc = b64u(encapsulate(pub.publicKey).enc); }), seed, sender))).toBe("changed");
    // The company signed for this accountant: it cannot be sealed on to another.
    expect(await code(sealForAccountant({ id: fid, pack, publicKey: them.publicKey, statement: await state(), now: NOW }))).toBe("bad_statement");
  });
  it("refuses a statement with one signature, for another file, other contents or another company", async () => {
    const s = await state(), go = (statement: SealedStatement) => code(sealForAccountant({ id: fid, pack, publicKey: pub.publicKey, statement, now: NOW }));
    expect(await go({ ...s, signatures: { ...s.signatures, ml_dsa_65: "" } })).toBe("bad_statement");
    expect(await go({ ...s, signatures: { ...s.signatures, ed25519: "" } })).toBe("bad_statement");
    expect(await go({ ...s, company_name: "Another" })).toBe("bad_statement");
    expect(await go({ ...s, signatures: { ...s.signatures, ml_dsa_65: (await state({}, other)).signatures.ml_dsa_65 } })).toBe("bad_statement");
    for (const o of [{ file_id: newFileId() }, { pack_sha256: "0".repeat(64) }, { company_id: "t_another1" }, { company_name: "Another" }]) expect(await go(await state(o))).toBe("bad_statement");
  });
  it("needs both halves of the key exchange: a change in the ML-KEM or the X25519 share gives another secret", () => {
    const { enc, secret } = encapsulate(pub.publicKey);
    expect(b64u(decapsulate(enc, seed))).toBe(b64u(secret));
    for (const at of [0, 1567, 1568, 1590]) expect(b64u(decapsulate(flip(enc, at), seed)), `byte ${at}`).not.toBe(b64u(secret));
    expect(() => decapsulate(concat(enc.subarray(0, 1568), new Uint8Array(32)), seed)).toThrow();
    expect(kemPublic(seed).byteLength).toBe(1600);
  });
  it("keeps the secret under the accountant's passphrase, and never takes a fingerprint from a file", async () => {
    expect(keyFile).not.toContain(b64u(seed));
    expect(await code(openKeyFile(keyFile, `${KEYPASS}!`))).toBe("wrong_secret");
    const j = JSON.parse(keyFile), another = await newAccountantKey(KEYPASS), k = JSON.parse(another.publicFile);
    expect(await code(readPublicFile(JSON.stringify({ ...k, fingerprint: j.fingerprint })))).toBe("bad_key");
    expect(await code(openKeyFile(JSON.stringify({ ...j, public_key: k.public_key }), KEYPASS))).toBe("bad_key");
    expect(await code(openKeyFile(JSON.stringify({ ...j, iterations: 1 }), KEYPASS))).toBe("malformed");
  });
  it("signs under the context compositeSig.ts names, which no other record uses", () => {
    expect(STATEMENT_CONTEXT).toBe(COMPOSITE_CONTEXT.sealedExport);
    expect(Object.values(COMPOSITE_CONTEXT).filter((c) => c === STATEMENT_CONTEXT)).toHaveLength(1);
  });
});
