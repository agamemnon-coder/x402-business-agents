// Purser OS Workstation: the Purser Key page and the post-quantum status page (appliance/workstation/src/purserKey.ts,
// src/pqcStatus.ts, bin/purser-key-info.ts, ui/key.js, ui/pqc.js). Refusals first: a key's getInfo that is not strict,
// bounded CBOR of CTAP's shape is refused whole, never shown in part; no credential id, key handle, public key or PIN
// record reaches the page; the desktop user still cannot open a key (the helper service runs only INIT and getInfo);
// a post-quantum line is never green without the configuration that proves it. Then the success paths, on the
// record's getInfo (docs/runs/2026-12-19-purser-key-solo2-hardware.md) and the image's own committed files.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PROGRAMS } from "../appliance/workstation/scripts/bundle.js";
import { ACTIONS, CALL_IDS } from "../appliance/workstation/src/actions.js";
import { loadDeskAssets } from "../appliance/workstation/src/desk.js";
import { pqSign, pqVerify } from "../appliance/workstation/src/forge.js";
import {
  CborError, CTAPHID, ctaphidAnswer, ctaphidPackets, decodeCbor, enrolPlan, findKeys, GET_INFO, getInfoExchange, keyReader, mergeKeys,
  parseGetInfo, parseOperatorKey, parseU2fMappings, PURSER_AAGUID,
} from "../appliance/workstation/src/purserKey.js";
import {
  browserRow, firstKex, imageRow, keyRow, pmodFirstGroup, pqcReader, samplePqc, scanRow, sshClientRow, sshServerRow, summarise, tlsRow, vpnRow,
} from "../appliance/workstation/src/pqcStatus.js";
import { sampleBackend } from "../appliance/workstation/branding/sample.js";

const WS = join(process.cwd(), "appliance/workstation");
const R = (p: string) => readFileSync(join(WS, "rootfs", p), "utf8");

// --- A minimal CBOR encoder for the tests (canonical, as an authenticator writes it) ------------------------------------
type C = number | string | boolean | null | Uint8Array | C[] | Map<number | string, C>;
const head = (major: number, n: number): number[] => n < 24 ? [(major << 5) | n] : n < 256 ? [(major << 5) | 24, n] : n < 65536 ? [(major << 5) | 25, n >> 8, n & 255] : [(major << 5) | 26, (n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
function enc(v: C): number[] {
  if (v === false) return [0xf4]; if (v === true) return [0xf5]; if (v === null) return [0xf6];
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") { const b = [...Buffer.from(v, "utf8")]; return [...head(3, b.length), ...b]; }
  if (v instanceof Uint8Array) return [...head(2, v.length), ...v];
  if (Array.isArray(v)) return [...head(4, v.length), ...v.flatMap(enc)];
  return [...head(5, v.size), ...[...v.entries()].flatMap(([k, x]) => [...enc(k), ...enc(x)])];
}
const aaguidBytes = (u: string) => new Uint8Array(Buffer.from(u.replace(/-/g, ""), "hex"));
/** The record's getInfo: FIDO_2_1, purser and purser-approval, the Purser AAGUID, rk false, up true, 7,609, -49 and -7. */
const recordInfo = (over: (m: Map<number, C>) => void = () => undefined) => {
  const m = new Map<number, C>([[1, ["FIDO_2_1"]], [2, ["purser", "purser-approval"]], [3, aaguidBytes(PURSER_AAGUID)], [4, new Map<string, C>([["rk", false], ["up", true], ["clientPin", false]])], [5, 7609], [6, [2, 1]],
    [10, [new Map<string, C>([["alg", -49], ["type", "public-key"]]), new Map<string, C>([["alg", -7], ["type", "public-key"]])]]]);
  over(m);
  return Uint8Array.from([0, ...enc(m)]);
};

describe("the key's getInfo: strict CBOR and CTAP's shape, or refused whole", () => {
  const refuse = (bytes: number[] | Uint8Array, why: RegExp) => expect(() => parseGetInfo(Uint8Array.from(bytes))).toThrow(why);
  it("a refusal status, an empty answer or a body that is not a map with integer keys is refused", () => {
    refuse([0x01], /no getInfo answer/);
    refuse([0x01, 0xa0], /refused getInfo \(CTAP status 0x01: invalid command\)/);
    refuse([0xf1, ...enc(new Map())], /0xf1: terms changed after display/);
    refuse([0, ...enc([1, 2])], /not a map with integer keys/);
    refuse([0, ...enc(new Map<string, C>([["1", ["FIDO_2_1"]]]))], /not a map with integer keys/);
  });
  it("malformed CBOR is refused: indefinite lengths, tags, floats, undefined, duplicate keys, non-minimal integers, bad UTF-8, trailing or truncated bytes, too deep, too long", () => {
    const good = [...recordInfo()];
    refuse([...good, 0x00], /bytes after the end/);
    refuse(good.slice(0, -3), /truncated/);
    refuse([0, 0xbf, 0x01, 0x80, 0xff], /indefinite length/);
    refuse([0, 0xa1, 0x01, 0xc0, 0x61, 0x41], /tag/);
    refuse([0, 0xa1, 0x05, 0xfa, 0, 0, 0, 0], /float, undefined or simple value/);
    refuse([0, 0xa1, 0x05, 0xf7], /float, undefined or simple value/);
    refuse([0, 0xa2, 0x05, 0x01, 0x05, 0x02], /duplicate map key/);
    refuse([0, 0xa1, 0x18, 0x05, 0x01], /not the shortest encoding/);
    refuse([0, 0xa1, 0x01, 0x81, 0x62, 0xc3, 0x28], /not UTF-8/);
    refuse([0, 0xa1, 0x01, 0x5a, 0xff, 0xff, 0xff, 0xff], /byte string too long/);
    refuse([0, 0xa1, 0x01, 0x99, 0x01, 0x00], /array too long/);
    refuse([0, ...Array(8).fill(0x81), 0x01], /nested too deep/);
    refuse([0, 0xa1, 0x01, 0x1b, 0x00, 0x20, 0, 0, 0, 0, 0, 0], /integer too large/);
    expect(() => decodeCbor(Uint8Array.of(0xa1, 0x01))).toThrow(CborError);
  });
  it("well-formed CBOR without CTAP's shape is refused: a 15-byte AAGUID, no versions, a control character in a name, an option that is not a boolean", () => {
    refuse(recordInfo((m) => m.set(3, new Uint8Array(15))), /does not have CTAP's shape: 3 AAGUID is not 16 bytes/);
    refuse(recordInfo((m) => m.delete(1)), /does not have CTAP's shape: 1/);
    refuse(recordInfo((m) => m.set(2, ["purser\u202eevil"])), /does not have CTAP's shape: 2/);
    refuse(recordInfo((m) => m.set(4, new Map<string, C>([["up", 1]]))), /does not have CTAP's shape: 4/);
  });
  it("the record's getInfo: Purser firmware, ML-DSA-65 (-49) and ES256 (-7), the approval extension, 7,609 bytes", () => {
    const i = parseGetInfo(recordInfo());
    expect(i).toMatchObject({ versions: ["FIDO_2_1"], extensions: ["purser", "purser-approval"], aaguid: PURSER_AAGUID, purserFirmware: true, postQuantum: true, purserExtensions: true, maxMsgSize: 7609, pinProtocols: [2, 1], options: { rk: false, up: true, clientPin: false } });
    expect(i.algorithms).toEqual([{ alg: -49, name: "ML-DSA-65", pq: true }, { alg: -7, name: "ES256", pq: false }]);
    const other = parseGetInfo(recordInfo((m) => { m.set(3, new Uint8Array(16).fill(7)); m.set(10, [new Map<string, C>([["alg", -7], ["type", "public-key"]])]); m.set(9, ["usb"]); }));
    expect(other).toMatchObject({ purserFirmware: false, postQuantum: false });
  });
});

describe("CTAPHID: only INIT and getInfo are ever sent", () => {
  /** A fake key: answers INIT with the nonce and channel 0x01020304, getInfo with the record (after a keepalive). */
  const fakeKey = (frame: Uint8Array, o: { error?: boolean; badNonce?: boolean } = {}) => {
    const sent: { cid: number; cmd: number; payload: number[] }[] = [], queue: Uint8Array[] = [];
    return { sent, io: {
      write: (p: Buffer) => {
        expect(p.length).toBe(64);
        const cid = p.readUInt32BE(0), cmd = p[4]! & 0x7f, len = p.readUInt16BE(5);
        sent.push({ cid, cmd, payload: [...p.subarray(7, 7 + len)] });
        if (cmd === CTAPHID.INIT) { const nonce = o.badNonce ? new Uint8Array(8) : p.subarray(7, 15); for (const q of ctaphidPackets(CTAPHID.BROADCAST, CTAPHID.INIT, Uint8Array.from([...nonce, 1, 2, 3, 4, 2, 1, 0, 0, 5]))) queue.push(q); }
        else if (o.error) { const e = Buffer.alloc(64); e.writeUInt32BE(cid, 0); e[4] = 0x80 | CTAPHID.ERROR; e.writeUInt16BE(1, 5); e[7] = 0x7f; queue.push(e); }
        else { const ka = Buffer.alloc(64); ka.writeUInt32BE(cid, 0); ka[4] = 0x80 | CTAPHID.KEEPALIVE; ka.writeUInt16BE(1, 5); queue.push(ka); for (const q of ctaphidPackets(cid, CTAPHID.CBOR, frame)) queue.push(q); }
      },
      read: () => { const q = queue.shift(); if (!q) throw new Error("the fake key has nothing to say"); return q; },
    } };
  };
  it("the exchange is INIT on the broadcast channel, then getInfo (0x04) alone on the key's channel; its answer parses", () => {
    const k = fakeKey(recordInfo());
    const frame = getInfoExchange(k.io, new Uint8Array(8).fill(9));
    expect(k.sent.map((s) => [s.cid, s.cmd])).toEqual([[CTAPHID.BROADCAST, CTAPHID.INIT], [0x01020304, CTAPHID.CBOR]]);
    expect(k.sent[1]!.payload).toEqual([GET_INFO]);
    expect(parseGetInfo(frame).purserFirmware).toBe(true);
  });
  it("a CTAPHID error, a wrong nonce, a continuation out of order or a message longer than CTAP allows is refused", () => {
    expect(() => getInfoExchange(fakeKey(recordInfo(), { error: true }).io)).toThrow(/CTAPHID error 0x7f/);
    expect(() => getInfoExchange(fakeKey(recordInfo(), { badNonce: true }).io)).toThrow();
    const ps = ctaphidPackets(5, CTAPHID.CBOR, new Uint8Array(200).fill(1));
    expect(ps.length).toBe(4);
    expect(ctaphidAnswer(((q) => () => q.shift()!)([...ps]), 5, CTAPHID.CBOR)).toEqual(new Uint8Array(200).fill(1));
    expect(() => ctaphidAnswer(((q) => () => q.shift()!)([ps[0]!, ps[2]!, ps[1]!, ps[3]!]), 5, CTAPHID.CBOR)).toThrow(/out of order/);
    const long = Buffer.from(ps[0]!); long.writeUInt16BE(9000, 5);
    expect(() => ctaphidAnswer(() => long, 5, CTAPHID.CBOR)).toThrow(/longer than CTAP allows/);
    expect(() => ctaphidPackets(5, CTAPHID.CBOR, new Uint8Array(8000))).toThrow(/too long/);
  });
  it("the desktop user still cannot open a key: the udev rule stands, the service is in the prompt's group, reads nothing from its caller and is bundled", () => {
    const rule = readFileSync(join(WS, "rootfs/usr/lib/udev/rules.d/72-purser-security-keys.rules"), "utf8");
    expect(rule).toMatch(/ATTRS\{idVendor\}=="1209", ATTRS\{idProduct\}=="beee", GROUP="purser-vaultui", MODE="0660", TAG-="uaccess"/);
    const unit = R("usr/lib/systemd/system/purser-key-info@.service"), sock = R("usr/lib/systemd/system/purser-key-info.socket");
    expect(unit).toMatch(/^SupplementaryGroups=purser-vaultui$/m);
    expect(unit).toMatch(/^PrivateNetwork=yes$/m);
    expect(unit).toMatch(/^DeviceAllow=char-hidraw rw$/m);
    expect(unit).toMatch(/^RuntimeMaxSec=\d+$/m);
    expect(sock).toMatch(/^SocketGroup=purser-desktop$/m);
    expect(sock).toMatch(/^SocketMode=0660$/m);
    expect(sock).toMatch(/^Accept=yes$/m);
    const helper = readFileSync(join(WS, "bin/purser-key-info.ts"), "utf8").split("\n").filter((l) => !l.trimStart().startsWith("//")).join("\n");
    expect(helper).not.toMatch(/process\.stdin|process\.argv|readFileSync\(0|parseGetInfo/);
    expect((PROGRAMS as readonly string[]).includes("purser-key-info")).toBe(true);
    expect(readFileSync(join(WS, "Containerfile"), "utf8")).toMatch(/purser-key-info\.socket/);
  });
});

describe("the Key page: found in /sys, read through the service, never a secret part", () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
  const sysfs = () => {
    const root = mkdtempSync(join(tmpdir(), "purser-key-")); dirs.push(root);
    const dev = (n: string, desc: number[], uevent: string) => { const d = join(root, "sys/class/hidraw", n, "device"); mkdirSync(d, { recursive: true }); writeFileSync(join(d, "report_descriptor"), Buffer.from(desc)); writeFileSync(join(d, "uevent"), uevent); };
    dev("hidraw3", [0x06, 0xd0, 0xf1, 0x09, 0x01, 0xa1, 0x01], "DRIVER=hid-generic\nHID_ID=0003:00001209:0000BEEE\nHID_NAME=SoloKeys Solo 2 \u001b[31mPurser\n");
    dev("hidraw1", [0x05, 0x01, 0x09, 0x06, 0xa1, 0x01], "HID_ID=0003:000005AC:0000024F\nHID_NAME=USB Keyboard\n");
    mkdirSync(join(root, "etc/security"), { recursive: true }); mkdirSync(join(root, "etc/purser/workstation"), { recursive: true });
    return root;
  };
  const KH = "Zm9vYmFyS2V5SGFuZGxlU2VjcmV0SWRlbnRpZmllcg", PK = "BPubKeyMaterialAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==", CRED = "Q3JlZGVudGlhbElkT2ZUaGVPcGVyYXRvcktleUFCQ0Q=";
  it("only FIDO hidraw devices are listed; the device's own name is cleaned of control characters", () => {
    const keys = findKeys(sysfs());
    expect(keys).toEqual([{ dev: "/dev/hidraw3", vid: "1209", pid: "beee", name: "SoloKeys Solo 2 [31mPurser", purserUsb: true }]);
  });
  it("a service answer that is not its shape, a frame that is not getInfo, or no frame, shows why and no info", () => {
    const found = findKeys(sysfs());
    expect(mergeKeys(found, { keys: "no" })[0]).toMatchObject({ info: null, error: expect.stringMatching(/did not answer/) });
    expect(mergeKeys(found, { keys: [{ dev: "/dev/hidraw3", frame: Buffer.from([0, 0xbf]).toString("base64") }] })[0]).toMatchObject({ info: null, error: expect.stringMatching(/^refused: malformed CBOR/) });
    expect(mergeKeys(found, { keys: [{ dev: "/dev/hidraw3", error: "EACCES" }] })[0]).toMatchObject({ info: null, error: expect.stringMatching(/could not be read: EACCES/) });
    expect(mergeKeys(found, { keys: [{ dev: "/dev/hidraw3", frame: "!!" }] })[0]!.info).toBeNull();
    expect(mergeKeys(found, { keys: [{ dev: "/dev/hidraw3", frame: "AA==", extra: 1 }] })[0]!.info).toBeNull();
  });
  it("the whole page from a machine: getInfo parsed, unlock counted, the gate's key fingerprinted; no key handle, public key, credential id or PIN record in what is shown", async () => {
    const root = sysfs();
    writeFileSync(join(root, "etc/security/purser-u2f-keys"), `owner:${KH},${PK},es256,+presence:${KH}2,${PK},es256,+presence+pin\nother:${KH}3,${PK},es256,+presence\n# comment\n`);
    writeFileSync(join(root, "etc/purser/workstation/operator-key.json"), JSON.stringify({ rp_id: "purser-os.settings", credential_id: CRED, public_key_pem: `-----BEGIN PUBLIC KEY-----\n${PK}\n-----END PUBLIC KEY-----\n`, type: "es256" }));
    writeFileSync(join(root, "etc/purser/workstation/operator-pin"), "scrypt$secret-record");
    const page = await keyReader({ root, user: "owner", ask: async () => ({ keys: [{ dev: "/dev/hidraw3", frame: Buffer.from(recordInfo()).toString("base64") }] }) }).read();
    expect(page.keys[0]!.info).toMatchObject({ purserFirmware: true, postQuantum: true });
    expect(page.unlock.credentials.map((c) => [c.type, c.presence, c.pinOrUv])).toEqual([["es256", true, false], ["es256", true, true]]);
    expect(page.unlock.otherUsers).toBe(1);
    expect(page.gate).toMatchObject({ enrolled: true, rp: "purser-os.settings", type: "es256" });
    expect(page.gate.id).toMatch(/^[0-9a-f]{16}$/);
    const shown = JSON.stringify(page);
    for (const secret of [KH, PK, CRED, "scrypt", "BEGIN PUBLIC KEY"]) expect(shown).not.toContain(secret);
  });
  it("no mappings, no operator key, a broken operator record: not enrolled, and said so", () => {
    expect(parseU2fMappings(null, "owner")).toMatchObject({ file: false, credentials: [] });
    expect(parseU2fMappings("other:x,y,es256,+presence\n", "owner").credentials).toEqual([]);
    expect(parseOperatorKey(null)).toMatchObject({ enrolled: false, note: expect.stringMatching(/purser-operator-setup/) });
    expect(parseOperatorKey("{not json")).toMatchObject({ enrolled: false });
    expect(parseOperatorKey(JSON.stringify({ rp_id: "x", credential_id: "short", type: "es256" }))).toMatchObject({ enrolled: false });
  });
  it("the guided enrol opens only the existing commands; the gate's key is never replaced from a button, and nothing else is accepted", () => {
    expect(enrolPlan({ for: "unlock" }, "owner", true)).toEqual({ ok: true, argv: ["run0", "/usr/libexec/purser/purser-unlock-enrol", "owner"] });
    expect(enrolPlan({ for: "gate" }, "owner", false)).toEqual({ ok: true, argv: ["run0", "/usr/libexec/purser/purser-operator-setup"] });
    expect(enrolPlan({ for: "gate" }, "owner", true)).toMatchObject({ ok: false, code: "already" });
    expect(enrolPlan({ for: "unlock", user: "root" }, "owner", true)).toMatchObject({ ok: false, code: "bad_request" });
    expect(enrolPlan({ for: "approve" }, "owner", true)).toMatchObject({ ok: false, code: "bad_request" });
    expect(enrolPlan({ for: "unlock" }, "owner; rm -rf /", true)).toMatchObject({ ok: false, code: "no_user" });
    expect(ACTIONS.find((a) => a.id === "call.key.enrol")!.roles).toEqual(["operator"]);
    for (const id of ["key.read", "key.enrol", "pqc.read"]) expect((CALL_IDS as readonly string[]).includes(id)).toBe(true);
  });
});

describe("post-quantum status: a line is green only when the configuration proves it", () => {
  const PMOD = R("etc/crypto-policies/policies/modules/PURSER-PQ.pmod");
  const BACKEND_PQ = "Groups = *X25519MLKEM768:*X25519:SecP256r1MLKEM768:secp256r1\n", BACKEND_CL = "Groups = *X25519:secp256r1:secp384r1\n";
  const SUP = ["mlkem768x25519-sha256", "sntrup761x25519-sha512", "sntrup761x25519-sha512@openssh.com", "curve25519-sha256"];
  it("TLS: green with PURSER-PQ in force, the module putting ML-KEM first and the back-end offering it first; otherwise never", () => {
    expect(pmodFirstGroup(PMOD)).toBe("MLKEM768-X25519");
    expect(tlsRow({ policy: "DEFAULT:PURSER-PQ\n", pmod: PMOD, backend: BACKEND_PQ }).level).toBe("pq");
    expect(tlsRow({ policy: "DEFAULT\n", pmod: PMOD, backend: BACKEND_PQ }).level).toBe("partial");
    expect(tlsRow({ policy: "DEFAULT:PURSER-PQ\n", pmod: PMOD, backend: null }).level).toBe("partial");
    expect(tlsRow({ policy: "DEFAULT:PURSER-PQ\n", pmod: null, backend: BACKEND_PQ }).level).toBe("partial");
    expect(tlsRow({ policy: "DEFAULT:PURSER-PQ\n", pmod: PMOD, backend: BACKEND_CL }).level).toBe("classical");
    expect(tlsRow({ policy: null, pmod: PMOD, backend: BACKEND_PQ }).level).toBe("unknown");
    expect(tlsRow({ policy: "DEFAULT:PURSER-PQ; rm\n", pmod: PMOD, backend: BACKEND_PQ }).level).not.toBe("pq");
  });
  it("SSH client: green only with hybrid-only key exchange in force AND this OpenSSH having it; the image's drop-in proves it", () => {
    const dropIn: [string, string][] = [["/etc/ssh/ssh_config.d/05-purser-pq.conf", R("etc/ssh/ssh_config.d/05-purser-pq.conf")]], main = "Include /etc/ssh/ssh_config.d/*.conf\nHost *\n";
    expect(sshClientRow({ sshG: null, supported: SUP, main, dropIns: dropIn }).level).toBe("pq");
    expect(sshClientRow({ sshG: "user owner\nkexalgorithms mlkem768x25519-sha256,sntrup761x25519-sha512\n", supported: SUP, main: null, dropIns: [] }).level).toBe("pq");
    expect(sshClientRow({ sshG: null, supported: null, main, dropIns: dropIn }).level).toBe("partial");
    expect(sshClientRow({ sshG: "kexalgorithms mlkem768x25519-sha256,curve25519-sha256\n", supported: SUP, main: null, dropIns: [] }).level).toBe("partial");
    expect(sshClientRow({ sshG: "kexalgorithms curve25519-sha256,mlkem768x25519-sha256\n", supported: SUP, main: null, dropIns: [] }).level).toBe("classical");
    expect(sshClientRow({ sshG: null, supported: SUP, main: null, dropIns: [] }).level).toBe("classical");
    expect(sshClientRow({ sshG: "kexalgorithms mlkem768x25519-sha256\n", supported: ["curve25519-sha256"], main: null, dropIns: [] }).level).toBe("bad");
    expect(sshClientRow({ sshG: "kexalgorithms +mlkem768x25519-sha256\n", supported: SUP, main: null, dropIns: [] }).level).toBe("partial");
    // The first value read wins: a classical line in the main file before the Include beats the drop-in.
    expect(firstKex("KexAlgorithms curve25519-sha256\nInclude /etc/ssh/ssh_config.d/*.conf\n", dropIn)!.kex).toEqual(["curve25519-sha256"]);
    expect(firstKex("Include /etc/ssh/ssh_config.d/*.conf\n", [["/etc/ssh/ssh_config.d/50-redhat.conf", "KexAlgorithms curve25519-sha256\n"], ...dropIn])!.from).toBe("/etc/ssh/ssh_config.d/05-purser-pq.conf");
  });
  it("SSH server: the image's drop-in proves hybrid only; off is said, and a Match block's value is never taken for the whole", () => {
    const main = "Include /etc/ssh/sshd_config.d/*.conf\nSubsystem sftp /usr/libexec/openssh/sftp-server\n", d: [string, string][] = [["/etc/ssh/sshd_config.d/05-purser-pq.conf", R("etc/ssh/sshd_config.d/05-purser-pq.conf")]];
    const row = sshServerRow({ active: false, supported: SUP, main, dropIns: d });
    expect(row.level).toBe("pq");
    expect(row.state).toMatch(/^Off · hybrid pq only if turned on$/);
    expect(sshServerRow({ active: true, supported: SUP, main: "Match User x\nKexAlgorithms mlkem768x25519-sha256\n", dropIns: [] }).level).toBe("classical");
  });
  it("VPN: green only while the ML-KEM PSK is renewed; no tunnel is off, not green", () => {
    expect(vpnRow({ mode: "pq-psk", detail: "post-quantum" }).level).toBe("pq");
    expect(vpnRow({ mode: "classical-only", detail: "classical only" }).level).toBe("classical");
    expect(vpnRow({ mode: "unknown", detail: "not WireGuard" }).level).toBe("unknown");
    expect(vpnRow(null).level).toBe("off");
  });
  it("scans: green only when the newest report verifies with ML-DSA-65; a changed byte, another algorithm or none is not", () => {
    const body = JSON.stringify({ score: 92 }), s = pqSign({ text: body }, new Uint8Array(32).fill(3));
    const file = (b: string, alg = "ML-DSA-65") => ({ name: "2026-12-19.json", raw: JSON.stringify({ body: b, algorithm: alg, publicKey: s.publicKey, signature: s.signature }) });
    expect(scanRow(file(body), pqVerify).level).toBe("pq");
    expect(scanRow(file(body.replace("92", "99")), pqVerify).level).toBe("bad");
    expect(scanRow(file(body, "Ed25519"), pqVerify).level).toBe("classical");
    expect(scanRow({ name: "x.json", raw: "{" }, pqVerify).level).toBe("bad");
    expect(scanRow(null, pqVerify).level).toBe("off");
  });
  it("browsers: the image's Firefox and Chromium policies prove ML-KEM; a missing or false policy does not", () => {
    expect(browserRow("firefox", [R("etc/firefox/policies/policies.json")]).level).toBe("pq");
    expect(browserRow("chromium", [R("etc/chromium/policies/managed/purser-cloud.json")]).level).toBe("pq");
    expect(browserRow("chromium", ['{"BrowserSignin":0}']).level).toBe("partial");
    expect(browserRow("chromium", ['{"PostQuantumKeyAgreementEnabled":false}', '{"PostQuantumKeyAgreementEnabled":true}']).level).toBe("classical");
    expect(browserRow("firefox", [null]).level).toBe("unknown");
  });
  it("the image's signature is classical and says so; certificates are classical; the Key is green only with an ML-DSA algorithm read from it", () => {
    const img = imageRow(R("etc/containers/policy.json"));
    expect(img).toMatchObject({ level: "classical", state: "Classical: sigstore ECDSA" });
    expect(imageRow(null).level).toBe("bad");
    expect(keyRow([]).level).toBe("off");
    expect(keyRow([{ info: null }]).level).toBe("unknown");
    expect(keyRow([{ info: { postQuantum: false, purserFirmware: false, algorithms: [{ name: "ES256", pq: false }] } }]).level).toBe("classical");
    expect(keyRow([{ info: parseGetInfo(recordInfo()) }])).toMatchObject({ level: "pq", state: "ML-DSA-65" });
  });
  it("a machine with nothing readable and no commands has no green line at all", async () => {
    const empty = mkdtempSync(join(tmpdir(), "purser-pqc-"));
    try {
      const r = await pqcReader({ root: empty, run: () => ({ status: null, stdout: "" }), scansDir: join(empty, "scans"), vpnPq: () => null, keys: async () => [], verify: pqVerify }).read();
      expect(r.rows.filter((x) => x.level === "pq")).toEqual([]);
      expect(r.summary.pq).toBe(0);
      expect(r.rows.find((x) => x.id === "image")!.level).toBe("bad");
    } finally { rmSync(empty, { recursive: true, force: true }); }
  });
  it("the image's own files, read as the machine reads them, make TLS, SSH and the browsers green; the image signature stays classical", async () => {
    const root = mkdtempSync(join(tmpdir(), "purser-pqc-"));
    try {
      const put = (p: string, t: string) => { mkdirSync(join(root, p, ".."), { recursive: true }); writeFileSync(join(root, p), t); };
      for (const p of ["etc/ssh/ssh_config.d/05-purser-pq.conf", "etc/ssh/sshd_config.d/05-purser-pq.conf", "etc/crypto-policies/policies/modules/PURSER-PQ.pmod", "etc/firefox/policies/policies.json", "etc/chromium/policies/managed/purser-cloud.json", "etc/containers/policy.json"]) put(p, R(p));
      put("etc/crypto-policies/config", "DEFAULT:PURSER-PQ\n"); put("etc/crypto-policies/back-ends/opensslcnf.config", BACKEND_PQ);
      put("etc/ssh/sshd_config", "Include /etc/ssh/sshd_config.d/*.conf\n"); put("etc/ssh/ssh_config", "Include /etc/ssh/ssh_config.d/*.conf\n");
      const run = (c: string, a: string[]) => c === "ssh" && a[0] === "-Q" ? { status: 0, stdout: SUP.join("\n") } : c === "systemctl" ? { status: 3, stdout: "inactive\n" } : { status: 255, stdout: "" };
      const r = await pqcReader({ root, run, scansDir: join(root, "none"), vpnPq: () => null, keys: async () => [], verify: pqVerify }).read();
      const lv = Object.fromEntries(r.rows.map((x) => [x.id, x.level]));
      expect(lv).toMatchObject({ tls: "pq", "ssh-client": "pq", "ssh-server": "pq", firefox: "pq", chromium: "pq", image: "classical", certs: "classical", vpn: "off", scans: "off", key: "off" });
      expect(summarise(r.rows)).toMatchObject({ pq: 5, of: 7 });
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe("the pages in the Workstation: served, wired, and the sample machine", () => {
  it("key.js and pqc.js are served and loaded; Devices has the three pages; the pages show no credential material", () => {
    const assets = loadDeskAssets(join(WS, "ui"));
    expect(assets.has("/key.js")).toBe(true);
    expect(assets.has("/pqc.js")).toBe(true);
    const html = readFileSync(join(WS, "ui/index.html"), "utf8");
    expect(html).toMatch(/<script src="\/key\.js" defer><\/script>/);
    expect(html).toMatch(/<script src="\/pqc\.js" defer><\/script>/);
    const desk = readFileSync(join(WS, "ui/desk.js"), "utf8");
    expect(desk).toMatch(/\["Purser Key", "PurserKey"\]/);
    for (const f of ["ui/key.js", "ui/pqc.js"]) { const js = readFileSync(join(WS, f), "utf8"); expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|credential_id|public_key|keyHandle/); }
  });
  it("the sample backend answers key.read and pqc.read, and refuses to replace the gate's key", async () => {
    const b = sampleBackend(Date.parse("2026-12-19T10:00:00Z"));
    const k = await b.calls["key.read"](null, { role: "operator" });
    expect(k).toMatchObject({ ok: true, data: { keys: [{ info: { purserFirmware: true, postQuantum: true } }] } });
    const p = await b.calls["pqc.read"](null, { role: "operator" });
    expect(p.ok).toBe(true);
    expect(samplePqc("2026-12-19T10:00:00Z").rows.find((r) => r.id === "image")!.level).toBe("classical");
    expect(await b.calls["key.enrol"]({ for: "gate" }, { role: "operator" })).toMatchObject({ ok: false, code: "already" });
  });
});
