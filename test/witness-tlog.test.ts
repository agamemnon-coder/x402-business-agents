// The C2SP formats of src/witness/tlog.ts, checked against the specifications' own example and against the owner's
// witness service (witness-server/witness.mjs), written apart: RFC 6962 consistency proofs, signed notes and vkeys,
// Ed25519 and ML-DSA-44 checkpoint cosignatures, and add-checkpoint's answers. No network.
import { createPrivateKey, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  addCheckpointBody, b64, checkpointText, consistencyProof, cosignatureLine, cosignerVkey, EMPTY_ROOT, inclusionPath, leafHashOf, logSignatureLine, parseNote, parseVkey,
  readCheckpointText, treeHash, verifyConsistency, verifyCosignedCheckpoint, verifyInclusionPath, verifyNoteSig, witnessAddCheckpoint, type CheckpointText,
} from "../src/witness/tlog.js";
import { logVkey } from "../src/witness/keys.js";
import { addCheckpoint as serverAdd, consistent as serverConsistent, loadKey, parseLogVkey } from "../witness-server/witness.mjs";

const leaves = (n: number) => Array.from({ length: n }, (_, i) => leafHashOf(Buffer.from(`leaf ${i}`)));

describe("RFC 6962 trees", () => {
  it("every consistency proof between sizes 1..20 verifies, here and in the witness service; a changed one does not", () => {
    for (let n = 1; n <= 20; n++) {
      const all = leaves(n);
      for (let m = 0; m <= n; m++) {
        const p = consistencyProof(m, all);
        const a = treeHash(all.slice(0, m)), b = treeHash(all);
        expect(verifyConsistency(m, n, a, b, p), `${m}->${n}`).toBe(true);
        expect(serverConsistent(m, n, a, b, p), `${m}->${n} (service)`).toBe(true);
        if (p.length) {
          const bad = p.map((x, i) => (i === p.length - 1 ? Buffer.alloc(32, 1) : x));
          expect(verifyConsistency(m, n, a, b, bad)).toBe(false);
          expect(serverConsistent(m, n, a, b, bad)).toBe(false);
        }
        if (m > 0 && m < n) expect(verifyConsistency(m, n, Buffer.alloc(32, 2), b, p)).toBe(false);
      }
      for (let i = 0; i < n; i++) expect(verifyInclusionPath(all[i]!, i, n, inclusionPath(i, all), treeHash(all))).toBe(true);
    }
    expect(treeHash([]).equals(EMPTY_ROOT)).toBe(true);
  });
});

describe("signed notes (c2sp.org/signed-note)", () => {
  it("verifies the specification's own example with its vkey", () => {
    const v = parseVkey("example.com/foo+530d903a+AekyeRrm56hApGFkyQR4ZCbV54Id2LKaANYcrnKv3U2k");
    const note = parseNote("This is an example message.\n\n— example.com/foo Uw2QOkn8srV1yJGh2VYRlL1Tnagv1YEq6TfXppzi2ONncAlTgK7Ztg1ERYNZXsYjOBH3mFXmRKuwHjG1Yu72IneyaQM=\n")!;
    const cp = { text: note.text, origin: "", size: 0, root: Buffer.alloc(32) } as CheckpointText;
    expect(verifyNoteSig(cp, note.sigs[0]!, v)).toEqual({ ok: true });
    expect(verifyNoteSig({ ...cp, text: "This is another message.\n" }, note.sigs[0]!, v).ok).toBe(false);
  });

  it("refuses a vkey whose key ID does not match, and non-canonical base64", () => {
    expect(() => parseVkey("example.com/foo+530d903b+AekyeRrm56hApGFkyQR4ZCbV54Id2LKaANYcrnKv3U2k")).toThrow(/key ID/);
    expect(b64("AQ=")).toBeNull();
    expect(b64("AR==")).toBeNull();
    expect(parseNote("text\n\n— name AR==\n")).toBeNull();
  });
});

describe("checkpoint cosignatures (c2sp.org/tlog-cosignature)", () => {
  const root = treeHash(leaves(5));
  const cp = readCheckpointText(checkpointText("purser.test/heads", 5, root))!;
  const time = 1796385600;

  it("Ed25519 (0x04): the same bytes from Purser's code and the witness service, verified by the pinned vkey only", () => {
    const pem = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const ours = cosignatureLine("w.example/a", { alg: "ed25519", key: createPrivateKey(pem) }, cp, time);
    const svc = loadKey("w.example/a", { alg: "ed25519", pem });
    expect(svc.cosign(cp, time)).toBe(ours);
    expect(svc.vkey).toBe(cosignerVkey("w.example/a", { alg: "ed25519", key: createPrivateKey(pem) }));
    const s = parseNote(`${cp.text}\n${ours}`)!.sigs[0]!;
    expect(verifyNoteSig(cp, s, parseVkey(svc.vkey))).toEqual({ ok: true, time });
    expect(verifyNoteSig({ ...cp, size: 6, text: checkpointText("purser.test/heads", 6, root) }, s, parseVkey(svc.vkey)).ok).toBe(false);
  });

  it("ML-DSA-44 (0x06, post-quantum): the CosignedSubtree signed the same way by both; the timestamp is inside what is signed", () => {
    const seed = Buffer.alloc(32, 4);
    const ours = cosignatureLine("w.example/b", { alg: "ml-dsa-44", seed }, cp, time);
    const svc = loadKey("w.example/b", { alg: "ml-dsa-44", seed });
    expect(svc.cosign(cp, time)).toBe(ours);
    const v = parseVkey(svc.vkey);
    expect(v.type).toBe(6);
    expect(v.publicKey).toHaveLength(1312);
    const s = parseNote(`${cp.text}\n${ours}`)!.sigs[0]!;
    expect(verifyNoteSig(cp, s, v)).toEqual({ ok: true, time });
    const moved = Buffer.from(s.sig); moved.writeBigUInt64BE(BigInt(time + 1), 0);
    expect(verifyNoteSig(cp, { ...s, sig: moved }, v).ok).toBe(false);
  });

  it("a cosigned checkpoint counts only pinned witnesses, rejects a pinned key's bad signature, and wants the log's own signature", () => {
    const logKey = generateKeyPairSync("ed25519").privateKey;
    const lv = logVkey("purser.test/heads", logKey);
    const pinned = { alg: "ml-dsa-44" as const, seed: Buffer.alloc(32, 5) };
    const stranger = { alg: "ml-dsa-44" as const, seed: Buffer.alloc(32, 6) };
    const note = `${cp.text}\n${logSignatureLine("purser.test/heads", logKey, cp.text)}${cosignatureLine("w.example/c", stranger, cp, time)}${cosignatureLine("w.example/c", pinned, cp, time)}`;
    const ok = verifyCosignedCheckpoint(note, lv, [parseVkey(cosignerVkey("w.example/c", pinned))]);
    expect(ok).toMatchObject({ ok: true, logSigned: true, cosigners: [{ name: "w.example/c", time }] });
    expect(verifyCosignedCheckpoint(note, lv, [parseVkey(cosignerVkey("w.example/c", { alg: "ml-dsa-44", seed: Buffer.alloc(32, 8) }))]).ok).toBe(false);
    const noLog = `${cp.text}\n${cosignatureLine("w.example/c", pinned, cp, time)}`;
    expect(verifyCosignedCheckpoint(noLog, lv, [parseVkey(cosignerVkey("w.example/c", pinned))]).problems.join()).toMatch(/no valid signature by the pinned log key/);
    expect(verifyCosignedCheckpoint(note, lv, [parseVkey(cosignerVkey("w.example/c", pinned))], 1, new Date((time - 3600) * 1000)).problems.join()).toMatch(/dated in the future/);
  });
});

describe("add-checkpoint (c2sp.org/tlog-witness): Purser's model and the witness service answer alike", () => {
  const logKey = generateKeyPairSync("ed25519").privateKey;
  const lv = logVkey("purser.test/heads", logKey);
  const vk = `${lv.name}+${lv.keyId.toString("hex")}+${Buffer.concat([Buffer.from([1]), lv.publicKey]).toString("base64")}`;
  const key = { alg: "ml-dsa-44" as const, seed: Buffer.alloc(32, 3) };
  const signed = (size: number, all = leaves(size)) => { const t = checkpointText("purser.test/heads", size, treeHash(all)); return `${t}\n${logSignatureLine("purser.test/heads", logKey, t)}`; };
  const now = new Date("2026-12-04T12:00:00Z");
  const both = (state: Record<string, { size: number; root: string }>, body: string) => {
    const a = witnessAddCheckpoint(state, body, { name: "w.example/d", key, logs: [lv] }, now);
    const b = serverAdd(state, body, { logs: [parseLogVkey(vk)], signer: loadKey("w.example/d", key), now });
    expect(b.status, body.slice(0, 40)).toBe(a.status);
    if (a.status === 200) expect(b.body).toBe(a.body);
    return a;
  };

  it("cosigns from size 0, then on from the size it holds; 409 with that size otherwise", () => {
    const all = leaves(7);
    const first = both({}, addCheckpointBody(0, [], signed(4, all.slice(0, 4))));
    expect(first.status).toBe(200);
    const next = both(first.state, addCheckpointBody(4, consistencyProof(4, all), signed(7, all)));
    expect(next.status).toBe(200);
    expect(next.state["purser.test/heads"]?.size).toBe(7);
    const stale = both(next.state, addCheckpointBody(4, consistencyProof(4, all), signed(7, all)));
    expect(stale).toMatchObject({ status: 409, body: "7\n", contentType: "text/x.tlog.size" });
  });

  it("refuses: an unknown log (404), no or a bad log signature (403), old > new (400), a proof that does not verify or a fork at the same size (422)", () => {
    const all = leaves(6);
    const st = both({}, addCheckpointBody(0, [], signed(3, all.slice(0, 3)))).state;
    const other = generateKeyPairSync("ed25519").privateKey;
    const t = checkpointText("purser.test/heads", 6, treeHash(all));
    expect(both(st, addCheckpointBody(3, consistencyProof(3, all), `${checkpointText("someone.else/log", 6, treeHash(all))}\n${logSignatureLine("someone.else/log", other, checkpointText("someone.else/log", 6, treeHash(all)))}`)).status).toBe(404);
    expect(both(st, addCheckpointBody(3, consistencyProof(3, all), `${t}\n${logSignatureLine("purser.test/heads", other, t)}`)).status).toBe(403);
    const forged = logSignatureLine("purser.test/heads", logKey, t).replace(/.{6}=?\n$/, (m) => `${m.startsWith("A") ? "B" : "A"}${m.slice(1)}`);
    expect(both(st, addCheckpointBody(3, consistencyProof(3, all), `${t}\n${forged}`)).status).toBe(403);
    expect(both(st, addCheckpointBody(7, [], signed(6, all))).status).toBe(400);
    expect(both(st, addCheckpointBody(3, [Buffer.alloc(32, 9)], signed(6, all))).status).toBe(422);
    expect(both(st, addCheckpointBody(3, [], signed(3, leaves(4).slice(1)))).status).toBe(422);
    expect(both({}, addCheckpointBody(0, [], `${checkpointText("purser.test/heads", 0, Buffer.alloc(32, 1))}\n${logSignatureLine("purser.test/heads", logKey, checkpointText("purser.test/heads", 0, Buffer.alloc(32, 1)))}`)).status).toBe(422);
    expect(both(st, "old 3\nnot base64!\n\nx\n").status).toBe(400);
  });
});
