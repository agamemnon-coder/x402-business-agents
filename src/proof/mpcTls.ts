// The MPC-TLS prototype's verifier (docs/security/mpc-tls.md): checks a bank receipt made by TLSNotary's MPC-TLS, where
// the Purser engine (the prover) and a notary jointly ran the TLS session to the bank, so neither could send a request
// or forge the answer alone. Two layers:
//   1. the WebAssembly verifier (mpctls/verify, TLSNotary v0.1.0-beta.1, pinned here by SHA-256): the notary's signature
//      over the attestation, the server's certificate chain to the given root and its handshake signature, and every
//      disclosed byte against the notary-signed commitments. Undisclosed bytes come back as zero, listed as such;
//   2. Purser's policy, here, over what it returns: the notary's key is a pinned one, the server is the bank by name,
//      the request is GET /api/v1/transfers/<the claimed id>, the Authorization value is NOT disclosed (the bank key
//      never leaves), the answer is 200 and JSON whose top-level structure is disclosed, and each claimed field is a
//      disclosed top-level pair with exactly the claimed value. A field the presentation hides cannot be claimed.
// Off by default and off the money path: it needs the crypto-agility switch (kind mpc-tls-proof) and
// PURSER_MPC_TLS_PROTOTYPE=1, and its answer is evidence for a person or an auditor, never a payment's authority.
// Everything in a presentation is untrusted data (the prover chose what to disclose, the bank wrote the answer): it is
// parsed by zod and by the scanner below, never acted on.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { cryptoRefusal, MPC_TLS_PROTOTYPE_ENV } from "../config/cryptoAgility.js";

/** The scheme on the crypto-agility switch: TLSNotary v0.1.0-beta.1, TLS 1.2 ECDHE P-256 AES-128-GCM, a P-256 notary. */
export const MPC_TLS_SCHEME = "purser.mpctls/tlsn-0.1.0-beta.1/tls12-p256-aes128gcm+notary-p256/v0";
export const MPC_TLS_WASM_URL = new URL("../../mpctls/wasm/purser_mpctls_verify.wasm", import.meta.url);
/** SHA-256 of the committed WebAssembly verifier (npm run mpc-tls:wasm prints it); any other file is refused. */
export const MPC_TLS_WASM_SHA256 = "65c09961a2ab0aa2c4fafe0edf0e6c72ffcf7c418d87c06d5fb0391ce2ff5cb4";

export type GateEnv = Readonly<Record<string, string | undefined>>;

/** Why the prototype may not run now (the switch's reason first), or null when it may. Never throws. */
export function mpcTlsRefusal(env: GateEnv = process.env): string | null {
  const off = cryptoRefusal("mpc-tls-proof", MPC_TLS_SCHEME);
  if (off) return off;
  if (env[MPC_TLS_PROTOTYPE_ENV] !== "1") return `the MPC-TLS prototype is off (set ${MPC_TLS_PROTOTYPE_ENV}=1 to run it; docs/security/mpc-tls.md): refused`;
  return null;
}

/** A notary's verifying key as the presentation names it: TLSNotary's algorithm name and the SEC1 point in hex. */
export interface NotaryKey { alg: string; hex: string }

export interface MpcTlsPolicy {
  /** The notary keys Purser trusts, pinned; any other key is refused. */
  notaryKeys: readonly NotaryKey[];
  /** The bank's DNS name, exactly. */
  serverName: string;
  /** The root the bank's certificate chain must reach (DER). In the prototype, the test CA. */
  rootDer: Uint8Array;
  /** Refuse a session older than this many seconds before `now` (both in Unix seconds), when given. */
  maxAgeSeconds?: number;
  now?: number;
}

/** What is claimed: the transfer asked for, and the answer's top-level fields with their exact JSON string values. */
export interface TransferClaim { transferId: string; fields: Readonly<Record<string, string>> }

export interface TransferReceipt {
  serverName: string;
  notaryKey: NotaryKey;
  /** When the TLS session started, Unix seconds, as the notary attested. */
  time: number;
  transferId: string;
  fields: Record<string, string>;
  /** amount in integer cents, when the claim includes an amount. */
  amountCents?: number;
}

export type MpcTlsVerdict = { ok: true; receipt: TransferReceipt } | { ok: false; reason: string };

const Range = z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]);
const Verified = z.object({
  ok: z.literal(true),
  notary_key: z.object({ alg: z.string(), hex: z.string().regex(/^[0-9a-f]+$/) }).strict(),
  server_name: z.string().nullable(),
  time: z.number().int().nonnegative(),
  tls_version: z.string(),
  sent_len: z.number().int().nonnegative(),
  recv_len: z.number().int().nonnegative(),
  sent_hex: z.string().regex(/^([0-9a-f]{2})*$/),
  recv_hex: z.string().regex(/^([0-9a-f]{2})*$/),
  sent_authed: z.array(Range),
  recv_authed: z.array(Range),
  extensions: z.number().int().nonnegative(),
}).strict();
const Refused = z.object({ ok: z.literal(false), reason: z.string() }).strict();
export type VerifiedPresentation = z.infer<typeof Verified>;

interface Exports { memory: WebAssembly.Memory; input(len: number): number; verify(): number; output_ptr(): number; output_len(): number }

let loaded: Promise<Exports> | null = null;

/** The WebAssembly verifier, once per process; rejects when the file is missing or is not the pinned build. */
export function loadMpcTlsVerifier(bytes?: Uint8Array): Promise<Exports> {
  if (bytes) return instantiate(bytes);
  loaded ??= instantiate(readFileSync(MPC_TLS_WASM_URL));
  loaded.catch(() => { loaded = null; });
  return loaded;
}

async function instantiate(bytes: Uint8Array): Promise<Exports> {
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (sha !== MPC_TLS_WASM_SHA256) throw new Error(`the MPC-TLS verifier hashes to ${sha}, not the pinned ${MPC_TLS_WASM_SHA256}: rebuild it with npm run mpc-tls:wasm and pin the new hash`);
  // The module links wasm-bindgen's placeholders (through web-time in TLSNotary's core crate) but verifying never calls
  // them: each is given a function that throws, so a call would fail loudly. Any other import is refused.
  const module = await WebAssembly.compile(new Uint8Array(bytes));
  const imports: Record<string, Record<string, () => never>> = {};
  for (const i of WebAssembly.Module.imports(module)) {
    if (i.kind !== "function" || !["__wbindgen_placeholder__", "__wbindgen_externref_xform__"].includes(i.module)) throw new Error(`the MPC-TLS verifier asks for an unexpected import ${i.module}.${i.name}`);
    (imports[i.module] ??= {})[i.name] = () => { throw new Error(`the MPC-TLS verifier called ${i.module}.${i.name}, which verifying never needs`); };
  }
  const instance = await WebAssembly.instantiate(module, imports);
  return instance.exports as unknown as Exports;
}

/** Layer 1 alone: what the presentation cryptographically proves, or why not. No policy. */
export async function verifyPresentation(presentation: Uint8Array, rootDer: Uint8Array): Promise<{ ok: true; v: VerifiedPresentation } | { ok: false; reason: string }> {
  const x = await loadMpcTlsVerifier();
  const input = new Uint8Array(4 + rootDer.length + presentation.length);
  new DataView(input.buffer).setUint32(0, rootDer.length, true);
  input.set(rootDer, 4);
  input.set(presentation, 4 + rootDer.length);
  const ptr = x.input(input.length);
  new Uint8Array(x.memory.buffer, ptr, input.length).set(input);
  x.verify();
  const text = new TextDecoder().decode(new Uint8Array(x.memory.buffer, x.output_ptr(), x.output_len()).slice());
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, reason: "the verifier's answer is not JSON" }; }
  const no = Refused.safeParse(raw);
  if (no.success) return { ok: false, reason: no.data.reason };
  const yes = Verified.safeParse(raw);
  return yes.success ? { ok: true, v: yes.data } : { ok: false, reason: `the verifier's answer has an unexpected shape: ${yes.error.issues[0]?.message ?? "?"}` };
}

/** A transcript side with what was disclosed: bytes (zero where hidden) and a mask (1 = authenticated by the notary). */
interface Side { bytes: Buffer; authed: Uint8Array }

function side(hex: string, len: number, ranges: readonly (readonly [number, number])[]): Side | string {
  const bytes = Buffer.from(hex, "hex");
  if (bytes.length !== len) return "transcript length does not match the bytes returned";
  const authed = new Uint8Array(len);
  for (const [s, e] of ranges) {
    if (s > e || e > len) return "a disclosed range lies outside the transcript";
    authed.fill(1, s, e);
  }
  return { bytes, authed };
}

const allAuthed = (s: Side, from: number, to: number) => { for (let i = from; i < to; i++) if (!s.authed[i]) return false; return true; };
const noneAuthed = (s: Side, from: number, to: number) => { for (let i = from; i < to; i++) if (s.authed[i]) return false; return true; };
const text = (s: Side, from: number, to: number) => s.bytes.subarray(from, to).toString("latin1");

/** The disclosed CRLF-separated lines of an HTTP head ending at the first disclosed blank line. */
function headLines(s: Side): { lines: { from: number; to: number }[]; bodyStart: number } | string {
  const lines: { from: number; to: number }[] = [];
  let from = 0;
  for (let i = 0; i + 1 < s.bytes.length; i++) {
    if (s.bytes[i] === 0x0d && s.bytes[i + 1] === 0x0a && s.authed[i] && s.authed[i + 1]) {
      if (i === from) return { lines, bodyStart: i + 2 };
      lines.push({ from, to: i });
      from = i + 2;
      i++;
    }
  }
  return "the HTTP head's end is not disclosed";
}

/** The request: exactly one GET of /api/v1/transfers/<id> to the bank, its Authorization value hidden. */
function checkRequest(s: Side, serverName: string, transferId: string): string | null {
  const head = headLines(s);
  if (typeof head === "string") return `request: ${head}`;
  if (head.bodyStart !== s.bytes.length) return "request: bytes follow the request's head (a body or a second request)";
  const [first, ...headers] = head.lines;
  if (!first || !allAuthed(s, first.from, first.to)) return "request: the request line is not fully disclosed";
  const line = text(s, first.from, first.to);
  if (line !== `GET /api/v1/transfers/${transferId} HTTP/1.1`) return `request: the request line is not GET /api/v1/transfers/${transferId}`;
  let host = false;
  for (const h of headers) {
    const colon = s.bytes.indexOf(0x3a, h.from);
    if (colon < 0 || colon >= h.to || !allAuthed(s, h.from, colon + 1)) return "request: a header's name is not disclosed";
    const name = text(s, h.from, colon).toLowerCase();
    if (name === "authorization") {
      // The credential: its value must not be disclosed at all ("Authorization: " stays, every byte after it hidden).
      const valueFrom = s.bytes[colon + 1] === 0x20 && s.authed[colon + 1] ? colon + 2 : colon + 1;
      if (!noneAuthed(s, valueFrom, h.to)) return "request: the presentation discloses part of the Authorization value (the bank credential)";
    }
    if (name === "host") {
      if (!allAuthed(s, h.from, h.to)) return "request: the Host header is not fully disclosed";
      if (text(s, colon + 1, h.to).trim() !== serverName) return `request: the Host header is not ${serverName}`;
      host = true;
    }
  }
  return host ? null : "request: no disclosed Host header";
}

type Pair = { key: string; value: string | null };

/**
 * The answer's body: a JSON object whose top-level structure (braces, keys, colons, commas) is disclosed; each value
 * either wholly disclosed (a string, number, true, false or null) or wholly hidden. Returns the pairs, or why not. A
 * hidden value is opaque, so a key inside it cannot be mistaken for a top-level one (DECO's context integrity).
 */
function scanBody(s: Side, from: number, to: number): Pair[] | string {
  let i = from;
  const ws = () => { while (i < to && s.authed[i] && (s.bytes[i] === 0x20 || s.bytes[i] === 0x0a || s.bytes[i] === 0x0d || s.bytes[i] === 0x09)) i++; };
  const expect = (c: string) => { if (i >= to || !s.authed[i] || s.bytes[i] !== c.charCodeAt(0)) return false; i++; return true; };
  const disclosedString = (): string | null => {
    const start = i;
    if (!expect('"')) return null;
    while (i < to && s.authed[i] && s.bytes[i] !== 0x22) { if (s.bytes[i] === 0x5c) i++; i++; }
    if (!expect('"')) return null;
    try { return JSON.parse(text(s, start, i)) as string; } catch { return null; }
  };
  const pairs: Pair[] = [];
  ws();
  if (!expect("{")) return "the answer's body does not open with a disclosed {";
  ws();
  if (expect("}")) { ws(); return i === to ? pairs : "bytes follow the answer's object"; }
  for (;;) {
    ws();
    const key = disclosedString();
    if (key === null) return "a top-level key of the answer is not disclosed";
    ws();
    if (!expect(":")) return `the answer's "${key}" has no disclosed colon`;
    ws();
    let value: string | null;
    if (i < to && !s.authed[i]) {
      while (i < to && !s.authed[i]) i++;
      value = null;
    } else if (s.bytes[i] === 0x22 && i + 1 < to && !s.authed[i + 1]) {
      // A string whose quotes are disclosed and whose content is hidden whole. The closing quote is a real delimiter:
      // it must be followed by a disclosed , or } (an escaped quote inside a string never is, its next byte being
      // string content).
      i++;
      while (i < to && !s.authed[i]) i++;
      if (!expect('"')) return `the answer's "${key}" is partly disclosed (not accepted)`;
      value = null;
    } else if (s.bytes[i] === 0x22) {
      value = disclosedString();
      if (value === null) return `the answer's "${key}" is not a disclosed string`;
    } else {
      const start = i;
      while (i < to && s.authed[i] && /[-+.0-9a-zA-Z]/.test(String.fromCharCode(s.bytes[i]!))) i++;
      const lit = text(s, start, i);
      if (!/^(-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][-+]?[0-9]+)?|true|false|null)$/.test(lit)) return `the answer's "${key}" is a disclosed object or array, or not JSON (not accepted)`;
      value = lit;
    }
    if (pairs.some((p) => p.key === key)) return `the answer has "${key}" twice`;
    pairs.push({ key, value });
    ws();
    if (expect(",")) continue;
    if (expect("}")) break;
    return `the answer's "${key}" is not followed by a disclosed , or }`;
  }
  ws();
  return i === to ? pairs : "bytes follow the answer's object";
}

/** The answer: one HTTP/1.1 200 with a disclosed head, Content-Length to the end, JSON. */
function checkAnswer(s: Side): Pair[] | string {
  const head = headLines(s);
  if (typeof head === "string") return `answer: ${head}`;
  const [first, ...headers] = head.lines;
  if (!first || !allAuthed(s, first.from, first.to)) return "answer: the status line is not disclosed";
  if (!/^HTTP\/1\.1 200 /.test(text(s, first.from, first.to))) return "answer: the status is not 200";
  let length: number | null = null, json = false;
  for (const h of headers) {
    if (!allAuthed(s, h.from, h.to)) return "answer: a header is not fully disclosed";
    const line = text(s, h.from, h.to), colon = line.indexOf(":");
    const name = line.slice(0, colon).toLowerCase(), value = line.slice(colon + 1).trim();
    if (name === "content-length") length = /^[0-9]{1,7}$/.test(value) ? Number(value) : NaN;
    if (name === "transfer-encoding" || name === "content-encoding") return `answer: ${name} is not accepted`;
    if (name === "content-type") json = /^application\/json\b/i.test(value);
  }
  if (!json) return "answer: not application/json";
  if (length === null || head.bodyStart + length !== s.bytes.length) return "answer: Content-Length does not end at the transcript's end";
  const pairs = scanBody(s, head.bodyStart, s.bytes.length);
  return typeof pairs === "string" ? `answer: ${pairs}` : pairs;
}

/** Integer cents of a decimal amount string with at most two decimals, or null. */
export function amountCents(amount: string): number | null {
  const m = /^(0|[1-9][0-9]{0,11})(?:\.([0-9]{1,2}))?$/.exec(amount);
  return m ? Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0")) : null;
}

/** Layer 2 over layer 1's output: Purser's policy. Exported for the tests; verifyTransferReceipt is the entry. */
export function checkPolicy(v: VerifiedPresentation, policy: MpcTlsPolicy, claim: TransferClaim): MpcTlsVerdict {
  const no = (reason: string): MpcTlsVerdict => ({ ok: false, reason });
  if (!policy.notaryKeys.some((k) => k.alg === v.notary_key.alg && k.hex === v.notary_key.hex.toLowerCase())) return no(`the notary key (${v.notary_key.alg} ${v.notary_key.hex.slice(0, 16)}...) is not a pinned notary`);
  if (v.server_name === null) return no("the presentation does not prove the server's identity");
  if (v.server_name !== policy.serverName) return no(`the server is ${v.server_name}, not ${policy.serverName}`);
  if (v.tls_version !== "V1_2") return no(`TLS version ${v.tls_version} is not this scheme's`);
  if (policy.maxAgeSeconds !== undefined && policy.now !== undefined && (v.time > policy.now + 300 || policy.now - v.time > policy.maxAgeSeconds)) return no("the session is outside the accepted time window");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(claim.transferId)) return no("the claimed transfer id is not an id");
  const sent = side(v.sent_hex, v.sent_len, v.sent_authed), recv = side(v.recv_hex, v.recv_len, v.recv_authed);
  if (typeof sent === "string") return no(`request: ${sent}`);
  if (typeof recv === "string") return no(`answer: ${recv}`);
  const req = checkRequest(sent, policy.serverName, claim.transferId);
  if (req) return no(req);
  const pairs = checkAnswer(recv);
  if (typeof pairs === "string") return no(pairs);
  const fields: Record<string, string> = {};
  for (const [k, want] of Object.entries({ id: claim.transferId, ...claim.fields })) {
    const p = pairs.find((x) => x.key === k);
    if (!p) return no(`the answer has no "${k}"`);
    if (p.value === null) return no(`"${k}" is claimed but the presentation does not disclose it`);
    if (p.value !== want) return no(`"${k}" is ${JSON.stringify(p.value)} in the bank's answer, not ${JSON.stringify(want)}`);
    fields[k] = p.value;
  }
  let cents: number | undefined;
  if (fields.amount !== undefined) {
    const c = amountCents(fields.amount);
    if (c === null) return no("the disclosed amount is not a decimal amount");
    cents = c;
  }
  return { ok: true, receipt: { serverName: v.server_name, notaryKey: { alg: v.notary_key.alg, hex: v.notary_key.hex }, time: v.time, transferId: claim.transferId, fields, ...(cents !== undefined ? { amountCents: cents } : {}) } };
}

/** The entry: the gate, then the WebAssembly verifier, then Purser's policy. Never throws on a bad presentation. */
export async function verifyTransferReceipt(presentation: Uint8Array, policy: MpcTlsPolicy, claim: TransferClaim, env: GateEnv = process.env): Promise<MpcTlsVerdict> {
  const off = mpcTlsRefusal(env);
  if (off) return { ok: false, reason: off };
  let r: Awaited<ReturnType<typeof verifyPresentation>>;
  try { r = await verifyPresentation(presentation, policy.rootDer); } catch (e) { return { ok: false, reason: `the verifier is unavailable: ${e instanceof Error ? e.message : String(e)}` }; }
  if (!r.ok) return { ok: false, reason: r.reason };
  return checkPolicy(r.v, policy, claim);
}
