// npm run export-sealed: an export sealed to its recipient with post-quantum encryption (src/crypto/pqenc/;
// docs/security/pq-encryption.md). What Purser hands out (an audit pack for an auditor, an evidence archive, a proof
// bundle, an invoice archive kept 7 to 10 years) leaves as an envelope only the recipient's secret key opens: RFC 9180
// HPKE with X-Wing (ML-KEM-768 + X25519) and AES-256-GCM, the tenant and the purpose bound into the key. Recorded today,
// it stays secret against a future quantum computer while ML-KEM-768 holds (harvest now, decrypt later).
//
//   npm run export-sealed -- keygen --out <dir> [--name recipient] [--suite <id>]
//   npm run export-sealed -- --to <recipient.pub> --tenant <id> --in <file> --purpose <purpose> [--out <file>]
//   npm run export-sealed -- --to <recipient.pub> --tenant <id> --audit-pack <YYYY-MM-DD>..<YYYY-MM-DD> [--out <file>]
//   npm run export-sealed -- open --key <recipient.key> --in <file.pqenc> --tenant <id> --purpose <purpose> --out <file> [--suite <id>]
//   npm run export-sealed -- inspect <file.pqenc> [...]
//
// keygen   writes <name>.pub (share it) and <name>.key (secret: mode 0600, never inside a git working tree, never over
//          an existing file). The recipient makes their own and sends you the .pub; their .key never leaves them.
// seal     (the default) seals a file, or builds the audit pack of a period in memory and seals it (its plaintext never
//          touches the disk: the same pack npm run audit-pack makes, signed by PURSER_CHECKPOINT_KEY_FILE, from KIT11_DB).
// open     checks the envelope is for this tenant and purpose (and suite, when given), then opens it; writes the
//          plaintext as a new file, mode 0600, outside any git working tree. Any change to the envelope is refused.
// inspect  prints an envelope's header (suite, tenant, purpose, recipient key id, sizes) without opening it.
//
// Exit codes: 0 done, 1 refused (nothing written), 2 usage or configuration.

import { existsSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildAuditPack, type PackSigner } from "../audit/pack.js";
import { checkpointSigner, CHECKPOINT_ENV } from "../audit/checkpointer.js";
import { openDb, type DB } from "../db/open.js";
import { parseEnvelope, PURPOSES, type Purpose } from "../crypto/pqenc/envelope.js";
import { generateRecipient, parsePublicKeyFile, parseSecretKeyFile, publicKeyFile, secretKeyFile } from "../crypto/pqenc/keys.js";
import { PqEncError } from "../crypto/pqenc/suites.js";
import { archivePolicyFrom, openArchive, sealArchive } from "../crypto/pqenc/archive.js";
import { parseArgs, readInput, readSecretFile, refuseInsideGit, Refusal, UsageError, writeNew } from "./sealedFiles.js";

const USAGE = `npm run export-sealed -- keygen --out <dir> [--name recipient] [--suite <id>]
npm run export-sealed -- --to <recipient.pub> --tenant <id> --in <file> --purpose <${PURPOSES.join("|")}> [--out <file>]
npm run export-sealed -- --to <recipient.pub> --tenant <id> --audit-pack <YYYY-MM-DD>..<YYYY-MM-DD> [--out <file>]
npm run export-sealed -- open --key <recipient.key> --in <file.pqenc> --tenant <id> --purpose <purpose> --out <file> [--suite <id>]
npm run export-sealed -- inspect <file.pqenc> [...]`;

type Print = (line: string) => void;

/** What the CLI reaches outside itself, so a test can give its own ledger and signer. */
export interface Deps { db?: () => DB; signer?: () => PackSigner | null; now?: () => Date }

const CONTENT_TYPES: Record<string, string> = { ".json": "application/json", ".jsonl": "application/jsonl", ".pdf": "application/pdf", ".zip": "application/zip", ".csv": "text/csv", ".xml": "application/xml", ".md": "text/markdown" };

function purposeOf(v: string | undefined): Purpose {
  if (v === undefined) throw new UsageError("--purpose is needed");
  if (!(PURPOSES as readonly string[]).includes(v)) throw new UsageError(`--purpose is one of ${PURPOSES.join(", ")}`);
  return v as Purpose;
}

function need(flags: Map<string, string>, name: string): string {
  const v = flags.get(name);
  if (v === undefined) throw new UsageError(`${name} is needed`);
  return v;
}

function keygen(argv: string[], out: Print): void {
  const { flags, positional } = parseArgs(argv, ["--out", "--name", "--suite"]);
  if (positional.length) throw new UsageError(`unexpected ${positional[0]}`);
  const dir = need(flags, "--out");
  const name = flags.get("--name") ?? "recipient";
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(name)) throw new UsageError("--name is letters, digits, . _ -");
  refuseInsideGit(dir, "--out");
  // --suite: a two-family key for archives (src/crypto/pqenc/archive.ts); refused while the kill switch keeps it off.
  const r = generateRecipient(flags.get("--suite"));
  const pub = join(dir, `${name}.pub`), key = join(dir, `${name}.key`);
  for (const p of [pub, key]) if (existsSync(p)) throw new Refusal(`${p} exists: not overwritten`);
  writeNew(key, secretKeyFile(r), true);
  writeNew(pub, publicKeyFile(r), false);
  out(`${pub}  public: give it to whoever seals to you (suite ${r.suite}, key id ${r.kid.slice(0, 16)}…)`);
  out(`${key}  SECRET (mode 0600): it alone opens what is sealed to this key; keep it offline`);
}

function seal(argv: string[], out: Print, deps: Deps): void {
  const { flags, positional } = parseArgs(argv, ["--to", "--tenant", "--in", "--purpose", "--audit-pack", "--out"]);
  if (positional.length) throw new UsageError(`unexpected ${positional[0]}`);
  const recipient = parsePublicKeyFile(new TextDecoder().decode(readInput(need(flags, "--to"), "--to")));
  const tenant = need(flags, "--tenant");
  const period = flags.get("--audit-pack");
  let plaintext: Uint8Array, purpose: Purpose, contentType: string, outPath: string;
  if (period !== undefined) {
    if (flags.has("--in") || flags.has("--purpose")) throw new UsageError("--audit-pack builds the pack itself: no --in or --purpose");
    const m = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(period);
    if (!m) throw new UsageError("--audit-pack is <YYYY-MM-DD>..<YYYY-MM-DD>");
    let signer: PackSigner | null;
    try { signer = (deps.signer ?? checkpointSigner)(); } catch (e) { throw new UsageError((e as Error).message); }
    if (!signer) throw new UsageError(`no signing key: set ${CHECKPOINT_ENV.keyFile} to the audit checkpoint key, as for npm run audit-pack`);
    let pack;
    try { pack = buildAuditPack((deps.db ?? openDb)(), { from: m[1]!, to: m[2]! }, signer, deps.now?.()); } catch (e) { throw new Refusal(`the audit pack was not made: ${(e as Error).message}`); }
    plaintext = new TextEncoder().encode(`${JSON.stringify(pack, null, 1)}\n`);
    purpose = "audit-pack";
    contentType = "application/json";
    outPath = flags.get("--out") ?? `purser-audit-pack-${m[1]}_${m[2]}.json.pqenc`;
  } else {
    const input = need(flags, "--in");
    plaintext = readInput(input, "--in");
    purpose = purposeOf(flags.get("--purpose"));
    contentType = CONTENT_TYPES[extname(input).toLowerCase()] ?? "application/octet-stream";
    outPath = flags.get("--out") ?? `${input}.pqenc`;
  }
  // An archive under PURSER_ARCHIVE_SECOND_FAMILY is sealed under its two-family suite, or refused (src/crypto/pqenc/archive.ts).
  const sealed = sealArchive({ plaintext, tenant, purpose, contentType, now: deps.now?.() }, recipient, archivePolicyFrom());
  writeNew(outPath, sealed, false);
  out(`${outPath}  sealed (${recipient.suite}) to key ${recipient.kid.slice(0, 16)}… for tenant ${tenant}, purpose ${purpose}: ${plaintext.length} bytes in, ${sealed.length} out`);
  out(`open it (the recipient): npm run export-sealed -- open --key <their .key> --in ${basename(outPath)} --tenant ${tenant} --purpose ${purpose} --out <file>`);
}

function open(argv: string[], out: Print): void {
  const { flags, positional } = parseArgs(argv, ["--key", "--in", "--tenant", "--purpose", "--out", "--suite"]);
  if (positional.length) throw new UsageError(`unexpected ${positional[0]}`);
  const key = parseSecretKeyFile(readSecretFile(need(flags, "--key"), "--key"));
  const outPath = need(flags, "--out");
  refuseInsideGit(outPath, "--out");
  const { plaintext, header } = openArchive(readInput(need(flags, "--in"), "--in"), key, { tenant: need(flags, "--tenant"), purpose: purposeOf(flags.get("--purpose")), suite: flags.get("--suite") }, archivePolicyFrom());
  writeNew(outPath, plaintext, true);
  out(`${outPath}  opened: ${header.plaintext_bytes} bytes of ${header.content_type}, sealed ${header.created_at} under ${header.suite} for tenant ${header.tenant}, purpose ${header.purpose}`);
}

function inspect(argv: string[], out: Print): void {
  const { positional } = parseArgs(argv, []);
  if (!positional.length) throw new UsageError("inspect needs envelope files");
  for (const p of positional) {
    const { header: h, body } = parseEnvelope(readInput(p, "envelope"));
    out(`${p}: ${h.suite}; tenant ${h.tenant}; purpose ${h.purpose}; ${h.content_type}, ${h.plaintext_bytes} bytes (${body.length} sealed); sealed ${h.created_at}; to key ${h.recipient.kid} (${h.recipient.kems.join("+") || "local key"}); carries ${h.enc.map((e) => e.kem).join("+") || "no KEM ciphertext"}`);
  }
}

/** Runs the CLI; returns the exit code. */
export function run(argv: string[], out: Print = (l) => console.log(l), err: Print = (l) => console.error(l), deps: Deps = {}): number {
  const [first, ...rest] = argv;
  try {
    if (first === "keygen") keygen(rest, out);
    else if (first === "open") open(rest, out);
    else if (first === "inspect") inspect(rest, out);
    else if (first === "seal") seal(rest, out, deps);
    else if (first?.startsWith("--")) seal(argv, out, deps);
    else throw new UsageError(first ? `unknown command ${first}` : "no command");
    return 0;
  } catch (e) {
    if (e instanceof UsageError) { err(`export-sealed: ${e.message}\n${USAGE}`); return 2; }
    if (e instanceof PqEncError) { err(`export-sealed: refused (${e.message})`); return 1; }
    if (e instanceof Refusal) { err(`export-sealed: refused: ${e.message}`); return 1; }
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(run(process.argv.slice(2)));
