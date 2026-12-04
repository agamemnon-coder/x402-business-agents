// The external witness of each company's ledger (src/witness/; docs/security/long-term-evidence.md): checkpoint heads
// published as blinded commitments to Rekor, OpenTimestamps and the owner's cosigning witness, and the offline verifier
// that proves each head existed by a time and was never rewritten. Every party is faked (test/fakes/witnessParties.ts);
// no network. The refusals: a rewritten head, a receipt for another head, a receipt from an unknown log key, a missing
// receipt reported as not witnessed (never as fine).
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CHECKPOINT_SCHEMA, checkpointId, keyIdOf, rawPublicKey, signCheckpoint, type Checkpoint } from "../src/audit/checkpoint.js";
import { GENESIS } from "../src/audit/log.js";
import { batchOf, headCommitment, latestHead, newCompanySalt, WitnessError } from "../src/witness/heads.js";
import { logVkey } from "../src/witness/keys.js";
import { calendarAllowed, DEFAULT_CALENDAR_WHITELIST, parseDetached, serializeDetached, upgrade, verifyOts } from "../src/witness/ots.js";
import { publishHeads, publishTreeHeads, readWitnessList, WitnessStore, type BatchRecord, type CompanyInput, type HeadReceipt, type PublishDeps } from "../src/witness/publish.js";
import { formatVkey, parseVkey } from "../src/witness/tlog.js";
import { verifyTreeHead, verifyWitnessedChain, type WitnessTrust } from "../src/witness/verify.js";
import { FakeTsa } from "./fakes/tsa.js";
import { fakeRekor, FakeBitcoin, FakeCalendar, inProcessWitness } from "./fakes/witnessParties.js";

const ORIGIN = "purser.test/checkpoint-heads";
const CAL = "https://alice.btc.calendar.opentimestamps.org";
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "witness-test-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** A company's checkpoint chain of `count` checkpoints, Ed25519-signed, as src/audit/checkpoint.ts writes them. */
function chain(key: KeyObject, count: number, tweak?: (n: number) => string | undefined): Checkpoint[] {
  const out: Checkpoint[] = [];
  const pub = rawPublicKey(key);
  for (let n = 1; n <= count; n++) {
    const head = tweak?.(n) ?? `${n.toString(16).padStart(2, "0")}`.repeat(32);
    out.push(signCheckpoint({ v: CHECKPOINT_SCHEMA, n, entries: n * 10, head, ts: `2026-12-0${Math.min(n, 9)}T09:00:00.000Z`, key_id: keyIdOf(pub), public_key: pub, prev: n === 1 ? GENESIS : checkpointId(out[n - 2]!) }, key));
  }
  return out;
}
const file = (cps: Checkpoint[]) => cps.map((c) => `${JSON.stringify(c)}\n`).join("");

function world() {
  const a = generateKeyPairSync("ed25519").privateKey, b = generateKeyPairSync("ed25519").privateKey;
  const companies: CompanyInput[] = [
    { ref: "acme", salt: newCompanySalt(), checkpoints: file(chain(a, 3)), trusted: [rawPublicKey(a)] },
    { ref: "globex", salt: newCompanySalt(), checkpoints: file(chain(b, 2)), trusted: [rawPublicKey(b)] },
  ];
  const rekor = fakeRekor();
  const purser = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const purserPem = purser.publicKey.export({ type: "spki", format: "pem" }).toString();
  const bitcoin = new FakeBitcoin();
  const calendar = new FakeCalendar(CAL, bitcoin);
  const logKey = generateKeyPairSync("ed25519").privateKey;
  const lv = logVkey(ORIGIN, logKey);
  const witness = inProcessWitness("witness.example.fr/purser", { alg: "ml-dsa-44", seed: Buffer.alloc(32, 7) }, [formatVkey(lv)]);
  const tsa = new FakeTsa({ now: () => new Date("2026-12-04T12:00:05Z") });
  const deps = (o: Partial<PublishDeps> = {}): PublishDeps => ({
    now: new Date("2026-12-04T12:00:00Z"),
    rekor: { client: rekor.client, trust: rekor.trust, key: purser.privateKey, publicKeyPem: purserPem },
    tsa: { url: "https://tsa.fake.test", stamp: (d) => tsa.stamp(d, "sha256") },
    ots: { calendars: [calendar] },
    headLog: { state: { origin: ORIGIN, leaves: [], cosigned: {} }, key: logKey, witnesses: [{ client: witness.client, vkey: parseVkey(witness.vkey) }] },
    ...o,
  });
  const trust = (o: Partial<WitnessTrust> = {}): WitnessTrust => ({
    rekor: { purserKeyPem: purserPem, log: rekor.trust },
    tsa: { trustedCerts: [tsa.certSha256] },
    ots: { calendars: DEFAULT_CALENDAR_WHITELIST, headers: bitcoin.headers, network: "test" },
    headLog: { log: lv, witnesses: [parseVkey(witness.vkey)] },
    ...o,
  });
  return { a, b, companies, rekor, purserPem, bitcoin, calendar, logKey, lv, witness, tsa, deps, trust };
}

async function published() {
  const w = world();
  const r = await publishHeads(w.companies, w.deps());
  const batches = new Map<string, BatchRecord>([[r.batch!.digest, r.batch!]]);
  const receiptsOf = (ref: string) => r.receipts.filter((x) => x.source === ref);
  const verify = (ref: string, o: { checkpoints?: string; receipts?: HeadReceipt[]; trust?: WitnessTrust } = {}) => {
    const c = w.companies.find((x) => x.ref === ref)!;
    return verifyWitnessedChain({ checkpoints: o.checkpoints ?? c.checkpoints, trusted: c.trusted, salt: c.salt, receipts: o.receipts ?? receiptsOf(ref), batches: (d) => batches.get(d) ?? null, trust: o.trust ?? w.trust(), now: new Date("2026-12-04T13:00:00Z") });
  };
  return { ...w, r, batches, receiptsOf, verify };
}

describe("the blinded checkpoint head", () => {
  it("is H(domain || salt || n || checkpoint id): another salt gives another commitment, and no name or amount goes in", () => {
    const k = generateKeyPairSync("ed25519").privateKey;
    const cps = chain(k, 2);
    const s1 = newCompanySalt(), s2 = newCompanySalt();
    const h = latestHead("acme", file(cps), [rawPublicKey(k)], s1);
    expect(h).toMatchObject({ n: 2, checkpoint_id: checkpointId(cps[1]!), commitment: headCommitment(s1, 2, checkpointId(cps[1]!)) });
    expect(headCommitment(s2, 2, h.checkpoint_id)).not.toBe(h.commitment);
    expect(headCommitment(s1, 1, h.checkpoint_id)).not.toBe(h.commitment);
    const { statement } = batchOf([h.commitment]);
    expect(Object.keys(statement).sort()).toEqual(["root", "schema"]);
    expect(JSON.stringify(statement)).not.toContain("acme");
  });

  it("is never made for a chain that does not verify (a changed line, or no pinned key)", () => {
    const k = generateKeyPairSync("ed25519").privateKey;
    const cps = chain(k, 2);
    const bad = file(cps).replace(`"entries":20`, `"entries":21`);
    expect(() => latestHead("acme", bad, [rawPublicKey(k)], newCompanySalt())).toThrow(WitnessError);
    expect(() => latestHead("acme", file(cps), [rawPublicKey(generateKeyPairSync("ed25519").privateKey)], newCompanySalt())).toThrow(/untrusted/);
  });
});

describe("publishing a batch of heads", () => {
  it("sends one batch digest to Rekor, OpenTimestamps and the cosigning witness, checks each answer, and gives each company a receipt", async () => {
    const { r, rekor, witness } = await published();
    expect(r.batch).toBeTruthy();
    expect(r.receipts.map((x) => [x.source, x.n])).toEqual(expect.arrayContaining([["acme", 3], ["globex", 2]]));
    expect(r.batch!.rekor?.entry.logIndex).toBeGreaterThan(0);
    expect(rekor.proposed[0]!.spec.data.hash.value).toBe(r.batch!.digest);
    expect(r.batch!.ots?.calendars).toEqual([CAL]);
    expect(r.batch!.headlog).toMatchObject({ origin: ORIGIN, index: 0, size: 1 });
    expect(witness.w.state[ORIGIN]?.size).toBe(1);
    expect(r.batch!.missed).toEqual([]);
    // Nothing public names a company or a checkpoint.
    const pub = JSON.stringify(r.batch);
    for (const s of ["acme", "globex", ...r.receipts.map((x) => x.checkpoint_id), ...r.receipts.map((x) => x.commitment)]) expect(pub).not.toContain(s);
  });

  it("skips a company whose chain does not verify, naming it, and publishes the others", async () => {
    const w = world();
    w.companies[1]!.checkpoints = w.companies[1]!.checkpoints.replace(`"entries":20`, `"entries":29`);
    const r = await publishHeads(w.companies, w.deps());
    expect(r.receipts.map((x) => x.source)).toEqual(["acme"]);
    expect(r.skipped[0]).toMatchObject({ source: "globex" });
  });

  it("leaves out heads already published, and keeps nothing when no witness takes the batch", async () => {
    const w = world();
    const first = await publishHeads(w.companies, w.deps());
    const again = await publishHeads(w.companies, w.deps(), new Set(first.receipts.map((x) => x.commitment)));
    expect(again.batch).toBeNull();
    expect(again.skipped.map((s) => s.why)).toEqual(["head 3 is published already", "head 2 is published already"]);
    w.witness.w.down = true;
    await expect(publishHeads(w.companies, w.deps({ rekor: undefined, tsa: undefined, ots: { calendars: [new FakeCalendar(CAL, w.bitcoin, false)] } }))).rejects.toThrow(/no witness took the batch/);
  });

  it("refuses a Rekor answer that does not verify (kept as missed, not as a witness)", async () => {
    const w = world();
    const other = fakeRekor();
    const r = await publishHeads(w.companies, w.deps({ rekor: { client: other.client, trust: w.rekor.trust, key: generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey, publicKeyPem: w.purserPem } }));
    expect(r.batch!.rekor).toBeUndefined();
    expect(r.batch!.missed[0]).toMatch(/^rekor \(its answer does not verify/);
  });

  it("carries the head log on: the witness checks consistency from the size it cosigned last", async () => {
    const w = world();
    const d = w.deps();
    const one = await publishHeads(w.companies, d);
    w.companies[0]!.checkpoints = file(chain(w.a, 4));
    const two = await publishHeads(w.companies, { ...d, headLog: { ...d.headLog!, state: one.headLog! } }, new Set(one.receipts.map((x) => x.commitment)));
    expect(two.batch!.headlog).toMatchObject({ index: 1, size: 2 });
    expect(w.witness.w.state[ORIGIN]?.size).toBe(2);
    // A publisher that forgot the witness's size: the witness answers 409 with it, and the publisher retries from there.
    w.companies[0]!.checkpoints = file(chain(w.a, 5));
    const three = await publishHeads(w.companies, { ...d, headLog: { ...d.headLog!, state: { ...two.headLog!, cosigned: {} } } }, new Set([...one.receipts, ...two.receipts].map((x) => x.commitment)));
    expect(three.batch!.headlog?.size).toBe(3);
  });
});

describe("verifying a company's witnessed heads, offline", () => {
  it("proves the latest head existed by the witnesses' time, and every earlier one through it", async () => {
    const { verify } = await published();
    const r = verify("acme");
    expect(r.problems).toEqual([]);
    expect(r.verdict).toBe("witnessed");
    expect(r.heads.map((h) => h.status)).toEqual(["covered_by_later", "covered_by_later", "witnessed"]);
    expect(r.heads[2]!.witnesses.map((x) => x.kind).sort()).toEqual(["cosignature", "rekor", "tsa"]);
    expect(r.heads[2]!.pending).toEqual([CAL]);
    expect(r.heads[0]!.existed_by).toBe(r.heads[2]!.existed_by);
  });

  it("counts Bitcoin once the calendar's proof is upgraded and the block's header is kept", async () => {
    const p = await published();
    const b = p.r.batch!;
    const pendingOnly = p.verify("acme", { trust: { ots: p.trust().ots } });
    expect(pendingOnly.verdict).toBe("not_witnessed");
    expect(pendingOnly.problems.find((x) => x.code === "not_witnessed")?.detail).toMatch(/a promise is not a proof/);
    p.calendar.mineAll();
    const d = parseDetached(Buffer.from(b.ots!.proof, "base64"));
    expect(await upgrade(d, DEFAULT_CALENDAR_WHITELIST, () => p.calendar)).toBe(1);
    b.ots!.proof = serializeDetached(d).toString("base64");
    const r = p.verify("acme", { trust: { ots: p.trust().ots } });
    expect(r.verdict).toBe("witnessed");
    expect(r.heads[2]!.witnesses[0]).toMatchObject({ kind: "bitcoin" });
    // The same proof with Bitcoin's own rule (difficulty 1 at least): a regtest-difficulty header is refused.
    const strict = p.verify("acme", { trust: { ots: { ...p.trust().ots!, network: "bitcoin" } } });
    expect(strict.problems.map((x) => x.code)).toContain("bad_witness");
  });

  it("REFUSES a rewritten head: checkpoint 3 re-signed with other rows conflicts with the published commitment", async () => {
    const p = await published();
    const rewritten = file(chain(p.a, 3, (n) => (n === 3 ? "ee".repeat(32) : undefined)));
    const r = p.verify("acme", { checkpoints: rewritten });
    expect(r.ok).toBe(false);
    expect(r.verdict).toBe("conflict");
    expect(r.problems.map((x) => x.code)).toContain("rewritten");
  });

  it("REFUSES a head cut back: a published checkpoint the chain no longer has", async () => {
    const p = await published();
    const r = p.verify("acme", { checkpoints: file(chain(p.a, 2)) });
    expect(r.verdict).toBe("conflict");
    expect(r.problems.map((x) => x.code)).toContain("truncated");
  });

  it("REFUSES a receipt for another head (another company's, relabelled; or a commitment swapped in)", async () => {
    const p = await published();
    const theirs = p.receiptsOf("globex")[0]!;
    const relabelled = { ...theirs, source: "acme", n: 3 };
    expect(p.verify("acme", { receipts: [relabelled] }).problems.map((x) => x.code)).toContain("receipt_mismatch");
    const ours = p.receiptsOf("acme")[0]!;
    const swapped = { ...theirs, source: "acme", n: 3, commitment: ours.commitment, checkpoint_id: ours.checkpoint_id };
    const r = p.verify("acme", { receipts: [swapped] });
    expect(r.problems.map((x) => x.code)).toContain("receipt_mismatch");
    expect(r.verdict).toBe("conflict");
  });

  it("REFUSES a receipt from an unknown log key: Rekor's, or the head log's", async () => {
    const p = await published();
    const stranger = fakeRekor();
    const r = p.verify("acme", { trust: { rekor: { purserKeyPem: p.purserPem, log: stranger.trust } } });
    expect(r.problems.map((x) => x.code)).toContain("unknown_log_key");
    expect(r.verdict).toBe("conflict");
    const otherLog = logVkey(ORIGIN, generateKeyPairSync("ed25519").privateKey);
    const h = p.verify("acme", { trust: { headLog: { log: otherLog, witnesses: [parseVkey(p.witness.vkey)] } } });
    expect(h.problems.map((x) => x.code)).toContain("unknown_log_key");
  });

  it("does not count a cosignature by a witness whose key is not pinned, nor a calendar not allowed", async () => {
    const p = await published();
    const stranger = inProcessWitness("witness.example.fr/purser", { alg: "ml-dsa-44", seed: Buffer.alloc(32, 9) }, [formatVkey(p.lv)]);
    const r = p.verify("acme", { trust: { headLog: { log: p.lv, witnesses: [parseVkey(stranger.vkey)] } } });
    expect(r.problems.some((x) => x.code === "bad_witness" && /0 of the 1 pinned witness/.test(x.detail))).toBe(true);
    const o = p.verify("acme", { trust: { ots: { calendars: ["https://*.calendar.example.org"], headers: {}, network: "test" } } });
    expect(o.problems.some((x) => /unknown calendar/.test(x.detail))).toBe(true);
  });

  it("reports a head with no receipt as NOT WITNESSED, never as fine", async () => {
    const p = await published();
    const longer = file(chain(p.a, 4));
    const r = p.verify("acme", { checkpoints: longer });
    expect(r.ok).toBe(false);
    expect(r.verdict).toBe("not_witnessed");
    expect(r.heads.map((h) => h.status)).toEqual(["covered_by_later", "covered_by_later", "witnessed", "not_witnessed"]);
    expect(r.problems).toEqual([{ code: "not_witnessed", detail: "checkpoint 4: no witness vouches for it yet" }]);
    const none = p.verify("acme", { receipts: [] });
    expect(none.verdict).toBe("not_witnessed");
    expect(none.heads.every((h) => h.status === "not_witnessed")).toBe(true);
  });

  it("refuses a batch record whose statement was changed, and a receipt naming a batch that is not there", async () => {
    const p = await published();
    const b = p.r.batch!;
    p.batches.set(b.digest, { ...b, statement: { ...b.statement, root: "00".repeat(32) } });
    expect(p.verify("acme").problems.map((x) => x.code)).toContain("receipt_mismatch");
    p.batches.clear();
    expect(p.verify("acme").problems.map((x) => x.code)).toContain("unknown_batch");
  });
});

describe("OpenTimestamps", () => {
  it("allows a pending calendar only by the whitelist's patterns", () => {
    expect(calendarAllowed("https://alice.btc.calendar.opentimestamps.org", DEFAULT_CALENDAR_WHITELIST)).toBe(true);
    expect(calendarAllowed("https://alice.btc.calendar.opentimestamps.org.evil.example", DEFAULT_CALENDAR_WHITELIST)).toBe(false);
    expect(calendarAllowed("https://evil.example/x.calendar.opentimestamps.org", DEFAULT_CALENDAR_WHITELIST)).toBe(false);
  });

  it("refuses a proof for another digest, a header missing, and a header whose root differs", async () => {
    const p = await published();
    const proof = Buffer.from(p.r.batch!.ots!.proof, "base64");
    expect(verifyOts(proof, Buffer.alloc(32, 1), { calendars: DEFAULT_CALENDAR_WHITELIST, headers: {} }).problems[0]).toMatch(/the proof is for/);
    p.calendar.mineAll();
    const d = parseDetached(proof);
    await upgrade(d, DEFAULT_CALENDAR_WHITELIST, () => p.calendar);
    const up = serializeDetached(d);
    const digest = Buffer.from(p.r.batch!.digest, "hex");
    expect(verifyOts(up, digest, { calendars: DEFAULT_CALENDAR_WHITELIST, headers: {}, network: "test" }).problems[0]).toMatch(/no header kept/);
    const wrong = new FakeBitcoin();
    wrong.height = p.bitcoin.height - 1;
    wrong.mine(Buffer.alloc(32, 3));
    expect(verifyOts(up, digest, { calendars: DEFAULT_CALENDAR_WHITELIST, headers: wrong.headers, network: "test" }).problems[0]).toMatch(/Merkle root is not the attested message/);
    expect(verifyOts(up, digest, { calendars: DEFAULT_CALENDAR_WHITELIST, headers: p.bitcoin.headers, network: "test" })).toMatchObject({ problems: [], bitcoin: [{ height: p.bitcoin.height }] });
    // Serialization round-trips byte for byte.
    expect(serializeDetached(parseDetached(up)).equals(up)).toBe(true);
  });
});

describe("an RFC 3161 time-stamp beside Rekor (Rekor v2 gives no time of its own)", () => {
  it("witnesses the batch alone, with the TSA's time; a TSA whose certificate is not pinned is refused", async () => {
    const p = await published();
    const r = p.verify("acme", { trust: { tsa: { trustedCerts: [p.tsa.certSha256] } } });
    expect(r.verdict).toBe("witnessed");
    expect(r.heads[2]!.witnesses).toEqual([expect.objectContaining({ kind: "tsa", at: "2026-12-04T12:00:05.000Z" })]);
    const other = p.verify("acme", { trust: { tsa: { trustedCerts: [new FakeTsa().certSha256] } } });
    expect(other.problems.map((x) => x.code)).toContain("unknown_log_key");
    // Unpinned: it counts, and says the TSA's trust was not checked.
    expect(p.verify("acme", { trust: { tsa: {} } }).heads[2]!.witnesses[0]!.by).toMatch(/not checked offline/);
  });

  it("does not take a Rekor entry without its signed entry timestamp as a time", async () => {
    const p = await published();
    const b = p.r.batch!;
    p.batches.set(b.digest, { ...b, rekor: { ...b.rekor!, entry: { ...b.rekor!.entry, verification: { ...b.rekor!.entry.verification, signedEntryTimestamp: "" } } } });
    const r = p.verify("acme", { trust: { rekor: p.trust().rekor } });
    expect(r.problems.map((x) => x.code)).toContain("unknown_log_key");
    expect(r.verdict).toBe("conflict");
  });
});

describe("any tree's head through the same witnesses (the approver-key transparency log)", () => {
  it("publishes a log's tree head with the companies' heads, and verifies it alone", async () => {
    const w = world();
    const salt = newCompanySalt(), root = "ab".repeat(32);
    const r = await publishHeads(w.companies, w.deps(), new Set(), [{ source: "key-transparency", n: 42, id: root, salt }]);
    expect(r.receipts.map((x) => x.source).sort()).toEqual(["acme", "globex", "key-transparency"]);
    const kt = r.receipts.filter((x) => x.source === "key-transparency");
    const batches = (d: string) => (d === r.batch!.digest ? r.batch! : null);
    const ok = verifyTreeHead({ n: 42, id: root, salt, receipts: kt, batches, trust: w.trust() });
    expect(ok.verdict).toBe("witnessed");
    const forked = verifyTreeHead({ n: 42, id: "cd".repeat(32), salt, receipts: kt, batches, trust: w.trust() });
    expect(forked.problems.map((x) => x.code)).toEqual(["rewritten", "not_witnessed"]);
    expect(forked.verdict).toBe("conflict");
    const later = verifyTreeHead({ n: 43, id: root, salt, receipts: kt, batches, trust: w.trust() });
    expect(later).toMatchObject({ ok: false, verdict: "not_witnessed" });
  });

  it("refuses a malformed head and never publishes the same head twice in a batch", async () => {
    const w = world();
    const salt = newCompanySalt();
    const r = await publishTreeHeads([{ source: "kt", n: 1, id: "ab".repeat(32), salt }, { source: "kt", n: 1, id: "ab".repeat(32), salt }, { source: "kt", n: 0, id: "ab".repeat(32), salt }], w.deps());
    expect(r.receipts).toHaveLength(1);
    expect(r.skipped.map((s) => s.why)).toEqual(["head 1 is in this batch already", "a checkpoint number is a positive integer"]);
  });
});

describe("the named witness list", () => {
  it("is the owner's: each witness named, reached over HTTPS, its key pinned; nothing discovered", () => {
    const w = world();
    const other = inProcessWitness("linux.example.net/purser", { alg: "ed25519", pem: generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }) }, [formatVkey(w.lv)]);
    const list = readWitnessList(JSON.stringify([{ label: "vps-windows", url: "https://witness.example.fr/witness", vkey: w.witness.vkey }, { label: "linux-node", url: "https://linux.example.net/witness", vkey: other.vkey }]));
    expect(list.map((x) => [x.label, x.vkey.name, x.vkey.type])).toEqual([["vps-windows", "witness.example.fr/purser", 6], ["linux-node", "linux.example.net/purser", 4]]);
    expect(() => readWitnessList(JSON.stringify([{ label: "x", url: "http://witness.example.fr", vkey: w.witness.vkey }]))).toThrow(/each witness/);
    expect(() => readWitnessList(JSON.stringify([{ label: "a", url: "https://a", vkey: w.witness.vkey }, { label: "b", url: "https://b", vkey: w.witness.vkey }]))).toThrow(/share a cosigner name/);
    expect(() => readWitnessList(JSON.stringify([{ label: "a", url: "https://a", vkey: "witness+00000000+AQ==" }]))).toThrow();
  });

  it("with two witnesses and a quorum of two, one witness down leaves the head not proven by the quorum", async () => {
    const w = world();
    const second = inProcessWitness("linux.example.net/purser", { alg: "ed25519", pem: generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }) }, [formatVkey(w.lv)]);
    second.w.down = true;
    const d = w.deps({ rekor: undefined, tsa: undefined, ots: undefined });
    d.headLog!.witnesses.push({ client: second.client, vkey: parseVkey(second.vkey) });
    const r = await publishHeads(w.companies, d);
    expect(r.batch!.missed).toEqual(["linux.example.net/purser (no answer)"]);
    const c = w.companies[0]!;
    const v = verifyWitnessedChain({ checkpoints: c.checkpoints, trusted: c.trusted, salt: c.salt, receipts: r.receipts.filter((x) => x.source === "acme"), batches: () => r.batch!, trust: { headLog: { log: w.lv, witnesses: [parseVkey(w.witness.vkey), parseVkey(second.vkey)], quorum: 2 } } });
    expect(v.problems.some((p) => /1 of the 2 pinned witness\(es\) cosigned it; 2 needed/.test(p.detail))).toBe(true);
  });
});

describe("the store", () => {
  it("keeps salts (mode 0600), receipts, batches and the head log, outside the repository", async () => {
    const p = await published();
    const store = new WitnessStore(join(tmp, "store"));
    const s = store.salt("acme");
    expect(store.salt("acme")).toBe(s);
    if (process.platform !== "win32") expect(statSync(join(tmp, "store", "sources", "acme", "salt")).mode & 0o077).toBe(0);
    store.keep(p.r);
    expect(store.receipts("acme")).toHaveLength(1);
    expect(store.batch(p.r.batch!.digest)?.digest).toBe(p.r.batch!.digest);
    expect(store.headLog(ORIGIN).leaves).toEqual([p.r.batch!.digest]);
    expect(() => store.salt("../escape")).toThrow(/source reference/);
  });
});
