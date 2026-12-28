// The models of revoked and contradicting co-signers and the code cannot drift apart silently (P19-005,
// docs/evidence/formal-model.md). formal/vectors/witness-guard.json is what formal/WitnessGuard.tla decides, as TLC printed
// it for formal/WitnessVectors.tla; here every vector is replayed against the REAL code:
//   notary   notaryRefusalDetail (src/notary/guard.ts) on a ledger with a notary policy adopted the real way: genuine
//            co-signatures over these terms, or over other terms under the same request id (a contradiction), and keys
//            revoked by a lost-laptop report, on a laptop reported lost, or on one that has not attested;
//   witness  verifyBatch (src/witness/verify.ts) on batches cosigned by the witness service itself, time-stamped by a
//            pinned authority or not, with a witness revoked from an hour before, at or after each of those times;
//   twin     verifyTreeHead with receipts for the head at hand and for another head of the same number.
import { createHash, generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { cosign, type Cosignature } from "../notary/src/cosign.js";
import { termsHash, type Terms } from "../src/lib/terms.js";
import { cosignatureSha256, NOTARY_TABLES, notaryRefusalDetail, notaryRequirement, recordNotaryRevocations, registerDeviceKey } from "../src/notary/guard.js";
import { newCompanySalt } from "../src/witness/heads.js";
import { logVkey } from "../src/witness/keys.js";
import { publishTreeHeads, type BatchRecord, type HeadReceipt } from "../src/witness/publish.js";
import { formatVkey, parseVkey } from "../src/witness/tlog.js";
import { verifyBatch, verifyTreeHead, type WitnessTrust } from "../src/witness/verify.js";
import { FakeTsa } from "./fakes/tsa.js";
import { inProcessWitness } from "./fakes/witnessParties.js";
import { notaryTierWorld } from "./support/formalWorld.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
type N = "N1" | "N2" | "N3";
interface NotaryView { tier: "B" | "C"; cos: Record<N, "none" | "this" | "other">; gone: Record<N, "no" | "revoked" | "lost" | "unattested"> }
interface WitnessView { c1: number; w2: boolean; from: number; ind: number; quorum: number }
interface TwinView { own: string[]; twin: string[]; quorum: number }
interface V<T> { group: string; view: T; pass: boolean; refusal: string }
const file = JSON.parse(readFileSync(join(ROOT, "formal/vectors/witness-guard.json"), "utf8")) as { guard_sha256: string; groups: Record<string, { vectors: number; pass: number }>; vectors: V<unknown>[] };
const group = <T>(g: string) => file.vectors.filter((v) => v.group === g) as V<T>[];

describe("the models of revoked and contradicting co-signers and the real code decide alike (formal/vectors/witness-guard.json)", () => {
  it("the vectors are the model's operators', each group with both verdicts", () => {
    expect(file.guard_sha256).toBe(createHash("sha256").update(readFileSync(join(ROOT, "formal/WitnessGuard.tla"))).digest("hex"));
    expect(Object.keys(file.groups).sort()).toEqual(["notary", "twin", "witness"]);
    for (const [g, n] of Object.entries(file.groups)) {
      expect(group(g)).toHaveLength(n.vectors);
      expect([g, n.pass > 0 && n.pass < n.vectors]).toEqual([g, true]);
    }
  });

  it(`replays the ${group("notary").length} notary vectors: a revoked key, a lost laptop, a contradicting co-signature`, async () => {
    let passed = 0;
    for (const tier of ["B", "C"] as const) {
      const w = await notaryTierWorld(tier);
      const { db, proposalId } = w;
      db.exec(NOTARY_TABLES);
      const terms = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string }).terms_json) as Terms & { transfer_request_id: string };
      const sha = termsHash(terms), other = termsHash({ ...terms, amount: "9999.00" } as Terms), policy = notaryRequirement(db)!.policySha256;
      const now = new Date(), at = new Date(now.getTime() - 60_000).toISOString();
      const made = new Map<string, Cosignature>();
      for (const n of ["N1", "N2", "N3"] as const) for (const [what, h] of [["this", sha], ["other", other]] as const) made.set(`${n} ${what}`, cosign(w.notaries[n].keys, h, policy, terms.transfer_request_id, at));
      const empty = ["notary_cosignatures", "notary_key_revocations", "notary_device_revocations", "notary_device_keys", "notary_device_attestations"].map((t) => `DELETE FROM ${t};`).join("");
      for (const v of group<NotaryView>("notary").filter((x) => x.view.tier === tier)) {
        db.exec(empty);
        for (const n of ["N1", "N2", "N3"] as const) {
          const { keys } = w.notaries[n], said = v.view.cos[n], gone = v.view.gone[n];
          if (said !== "none") {
            const json = JSON.stringify(made.get(`${n} ${said}`));
            // A co-signature over other terms, filed under these: how a contradiction reaches this payment's ledger.
            db.prepare("INSERT INTO notary_cosignatures VALUES (?, ?, ?, ?, ?, ?, ?)").run(cosignatureSha256(json), proposalId, sha, terms.transfer_request_id, keys.keyId, json, at);
          }
          const device = `laptop-${n.toLowerCase()}`, report = { device, revoked_at: at, report_sha256: "e".repeat(64) };
          if (gone === "revoked") recordNotaryRevocations(db, [{ key_id: keys.keyId, kind: "notary", ...report }]);
          if (gone === "lost") { registerDeviceKey(db, keys.keyId, device, now); recordNotaryRevocations(db, [], report); }
          if (gone === "unattested") registerDeviceKey(db, keys.keyId, device, now);
        }
        const got = notaryRefusalDetail(db, proposalId, now);
        expect({ view: v.view, check: got?.check ?? "none", why: got?.reason }).toEqual({ view: v.view, check: v.refusal, why: got?.reason });
        expect(got === null).toBe(v.pass);
        if (v.pass) passed++;
      }
      db.close();
    }
    expect(passed).toBe(file.groups.notary!.pass);
  }, 300_000);

  const ORIGIN = "purser.test/checkpoint-heads";
  const logKey = generateKeyPairSync("ed25519").privateKey, lv = logVkey(ORIGIN, logKey);
  /** The model's hour t (1, 2, 3), as a time; the witness writes its cosignature a minute into it. */
  const hour = (t: number, s = 0) => new Date(Date.UTC(2026, 11, 4, 9 + t, 0, s));
  const seedOf: Record<string, number> = { w1: 21, w2: 22 };
  const witness = (name: string, at: Date) => inProcessWitness(`${name}.example/purser`, { alg: "ml-dsa-44", seed: Buffer.alloc(32, seedOf[name]) }, [formatVkey(lv)], () => at);
  const vkeyOf = (name: string) => parseVkey(witness(name, hour(1)).vkey);
  const tsa = new FakeTsa();
  /** One head published: cosigned by each witness at its time, time-stamped at `ind` (0: no independent time). */
  async function published(head: { n: number; id: string; salt: string }, signers: [string, Date][], ind: number): Promise<{ batch: BatchRecord; receipt: HeadReceipt }> {
    if (ind) tsa.now = () => hour(ind);
    const r = await publishTreeHeads([{ source: "log", ...head }], {
      now: hour(3),
      ...(ind ? { tsa: { url: "https://tsa.fake.test", stamp: (d: Buffer) => tsa.stamp(d, "sha256") } } : {}),
      headLog: { state: { origin: ORIGIN, leaves: [], cosigned: {} }, key: logKey, witnesses: signers.map(([name, at]) => { const w = witness(name, at); return { client: w.client, vkey: parseVkey(w.vkey) }; }) },
    });
    return { batch: r.batch!, receipt: r.receipts[0]! };
  }

  it(`replays the ${group("witness").length} witness vectors: a revoked witness counts only on what an independent time saw before its revocation`, async () => {
    const batches = new Map<string, BatchRecord>();
    let passed = 0;
    for (const { view: v, pass, refusal } of group<WitnessView>("witness")) {
      const k = `${v.c1} ${v.w2} ${v.ind}`;
      if (!batches.has(k)) {
        const signers: [string, Date][] = [...(v.c1 ? [["w1", hour(v.c1)] as [string, Date]] : []), ...(v.w2 ? [["w2", hour(3)] as [string, Date]] : [])];
        batches.set(k, (await published({ n: 7, id: "ab".repeat(32), salt: newCompanySalt() }, signers, v.ind)).batch);
      }
      const trust: WitnessTrust = {
        tsa: { trustedCerts: [tsa.certSha256] },
        headLog: { log: lv, witnesses: [...(v.from ? [] : [vkeyOf("w1")]), vkeyOf("w2")], quorum: v.quorum, revoked: v.from ? [{ vkey: vkeyOf("w1"), from: hour(v.from).toISOString() }] : [] },
      };
      const got = verifyBatch(batches.get(k)!, trust, hour(10));
      expect({ view: v, ok: got.problems.length === 0, problems: got.problems }).toEqual({ view: v, ok: pass, problems: got.problems });
      if (pass) {
        // Who counted, by name: the model's own set.
        expect({ view: v, by: got.witnessed.filter((w) => w.kind === "cosignature").map((w) => w.by.split(".")[0]).sort().join(" ") }).toEqual({ view: v, by: refusal });
        passed++;
      }
    }
    expect(passed).toBe(file.groups.witness!.pass);
  }, 300_000);

  it(`replays the ${group("twin").length} twin vectors: two heads for one number are a conflict, whoever cosigned which`, async () => {
    const salt = newCompanySalt(), n = 7, mine = "ab".repeat(32), theirs = "cd".repeat(32);
    const made = new Map<string, Awaited<ReturnType<typeof published>>>();
    for (const [side, id] of [["own", mine], ["twin", theirs]] as const) for (const who of [["w1"], ["w2"], ["w1", "w2"]]) made.set(`${side} ${who.join(" ")}`, await published({ n, id, salt }, who.map((w) => [w, hour(2)]), 0));
    for (const { view: v, pass, refusal } of group<TwinView>("twin")) {
      const kept = (["own", "twin"] as const).flatMap((side) => (v[side][0] === "absent" ? [] : [made.get(`${side} ${v[side].join(" ")}`)!]));
      const r = verifyTreeHead({ n, id: mine, salt, receipts: kept.map((x) => x.receipt), batches: (d) => kept.find((x) => x.batch.digest === d)?.batch ?? null, now: hour(10),
        trust: { headLog: { log: lv, witnesses: [vkeyOf("w1"), vkeyOf("w2")], quorum: v.quorum } } });
      expect({ view: v, verdict: r.verdict, ok: r.ok }).toEqual({ view: v, verdict: refusal, ok: pass });
      if (v.twin[0] !== "absent") expect(r.problems.map((p) => p.code)).toContain("rewritten");
    }
  }, 120_000);
});
