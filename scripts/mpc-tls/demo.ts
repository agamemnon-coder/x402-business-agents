// npm run mpc-tls:demo: the MPC-TLS prototype end to end on this machine (docs/security/mpc-tls.md). The Purser prover
// and a notary run TLSNotary's MPC-TLS (v0.1.0-beta.1) to the local fake bank (scripts/mpc-tls/fakeBank.ts, the
// Airwallex fake behind HTTPS), fetch one transfer's status, and write a presentation that discloses four fields of the
// answer and never the bank credential. src/proof/mpcTls.ts then verifies it. It measures each session (time, bytes
// between prover and notary, peak memory) and writes:
//   mpctls/fixtures/   the presentations the tests verify and refuse (the test CA's certificate, public keys only)
//   docs/evidence/mpc-tls-<date>.json   the measurements, with --out
//
//   (cd mpctls && cargo build --locked --release -j2 -p purser-mpctls-demo)
//   npm run mpc-tls:demo [-- --runs 3] [-- --out docs/evidence/mpc-tls-<date>.json] [-- --fixtures]
//
// Prototype: it never approves or pays and touches no rail. It turns the prototype on for this process only
// (PURSER_MPC_TLS_PROTOTYPE=1); the crypto-agility switch can still refuse it (PURSER_CRYPTO_DISABLE=mpc-tls-proof:<id>).
// Test world only: the CA, the notary keys and the token are made for the run and deleted after it; no network beyond
// 127.0.0.1.

import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, loadavg, totalmem, tmpdir } from "node:os";
import { join } from "node:path";
import { MPC_TLS_PROTOTYPE_ENV } from "../../src/config/cryptoAgility.js";
import { MPC_TLS_WASM_URL, mpcTlsRefusal, verifyTransferReceipt, type MpcTlsPolicy } from "../../src/proof/mpcTls.js";
import { seededFake, startFakeBank } from "./fakeBank.js";

const ROOT = new URL("../../", import.meta.url).pathname;
const BIN = process.env.PURSER_MPCTLS_DEMO_BIN ?? join(ROOT, "mpctls/target/release/purser-mpctls-demo");
const FIX = join(ROOT, "mpctls/fixtures");
const BANK = "bank.purser.test";
const OTHER = "other-bank.purser.test";
const env = { ...process.env, [MPC_TLS_PROTOTYPE_ENV]: "1" };

function openssl(args: string[], cwd: string): void { execFileSync("openssl", args, { cwd, stdio: ["ignore", "ignore", "pipe"] }); }

/** A test CA and one leaf per name, ECDSA P-256, in dir. Returns the CA's DER and each leaf's PEM key and chain. */
function testPki(dir: string, names: string[]): { caDer: Buffer; otherCaDer: Buffer; leaves: Record<string, { key: string; cert: string }> } {
  openssl(["ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", "ca.key"], dir);
  openssl(["req", "-x509", "-new", "-key", "ca.key", "-sha256", "-days", "3650", "-subj", "/CN=Purser MPC-TLS test CA (not trusted anywhere)", "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign", "-out", "ca.pem"], dir);
  openssl(["x509", "-in", "ca.pem", "-outform", "DER", "-out", "ca.der"], dir);
  const leaves: Record<string, { key: string; cert: string }> = {};
  for (const n of names) {
    openssl(["ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", `${n}.key`], dir);
    openssl(["req", "-new", "-key", `${n}.key`, "-subj", `/CN=${n}`, "-out", `${n}.csr`], dir);
    writeFileSync(join(dir, `${n}.ext`), `basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:${n}\n`);
    openssl(["x509", "-req", "-in", `${n}.csr`, "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-days", "3650", "-sha256", "-extfile", `${n}.ext`, "-out", `${n}.pem`], dir);
    leaves[n] = { key: readFileSync(join(dir, `${n}.key`), "utf8"), cert: readFileSync(join(dir, `${n}.pem`), "utf8") + readFileSync(join(dir, "ca.pem"), "utf8") };
  }
  // A second CA that signed nothing here: the bank's chain must not reach it.
  openssl(["ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", "other-ca.key"], dir);
  openssl(["req", "-x509", "-new", "-key", "other-ca.key", "-sha256", "-days", "3650", "-subj", "/CN=Another test CA (not trusted anywhere)", "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign", "-outform", "DER", "-out", "other-ca.der"], dir);
  return { caDer: readFileSync(join(dir, "ca.der")), otherCaDer: readFileSync(join(dir, "other-ca.der")), leaves };
}

interface Metrics { session_ms: number; phases_ms: Record<string, number>; presentation_ms: number; prover_to_notary_bytes: number; notary_to_prover_bytes: number; presentation_bytes: number; peak_rss_kb_prover_and_notary: number; notary_key_alg: string; notary_key_hex: string }

/** One session, in its own process; asynchronous, since the fake bank answers from this process's event loop. */
async function session(o: { dir: string; port: number; name: string; transferId: string; keyFile: string; token: string; out: string }): Promise<Metrics> {
  const metrics = `${o.out}.metrics.json`;
  const child = spawn(BIN, ["127.0.0.1", String(o.port), o.name, join(o.dir, "ca.der"), o.transferId, o.keyFile, o.out, metrics], { env: { ...process.env, PURSER_MPCTLS_FAKE_TOKEN: o.token, RUST_LOG: "error" }, stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  child.stderr.on("data", (d: Buffer) => { err += d.toString(); });
  const code = await new Promise<number | null>((ok) => child.on("close", ok));
  if (code !== 0) throw new Error(`the MPC-TLS session failed (${code}): ${err.slice(-2000)}`);
  return JSON.parse(readFileSync(metrics, "utf8")) as Metrics;
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2; };

async function main(argv: string[]): Promise<void> {
  const arg = (k: string) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : undefined);
  const runs = Number(arg("--runs") ?? 3), out = arg("--out"), writeFixtures = argv.includes("--fixtures");
  const off = mpcTlsRefusal(env);
  if (off) { console.error(`mpc-tls:demo: ${off}`); process.exit(1); }
  if (!existsSync(BIN)) { console.error(`mpc-tls:demo: no ${BIN}; build it: (cd mpctls && cargo build --locked --release -j2 -p purser-mpctls-demo)`); process.exit(1); }

  const dir = mkdtempSync(join(tmpdir(), "purser-mpctls-"));
  const servers: { close(): void }[] = [];
  try {
    const pki = testPki(dir, [BANK, OTHER]);
    const token = `fake-sandbox-${randomBytes(12).toString("hex")}`;
    const { fake, transferId } = await seededFake();
    const bank = await startFakeBank({ ...pki.leaves[BANK]!, token, fake });
    const other = await startFakeBank({ ...pki.leaves[OTHER]!, token, fake });
    servers.push(bank.server, other.server);
    const keyA = join(dir, "notary-a.hex"), keyB = join(dir, "notary-b.hex");
    writeFileSync(keyA, randomBytes(32).toString("hex"), { mode: 0o600 });
    writeFileSync(keyB, randomBytes(32).toString("hex"), { mode: 0o600 });

    const loadAtStart = loadavg()[0]!;
    const measured: Metrics[] = [];
    for (let i = 0; i < runs; i++) {
      const m = await session({ dir, port: bank.port, name: BANK, transferId, keyFile: keyA, token, out: join(dir, `bank-${i}.tlsn`) });
      measured.push(m);
      console.log(`session ${i + 1}/${runs}: ${m.session_ms} ms, prover->notary ${(m.prover_to_notary_bytes / 1e6).toFixed(2)} MB, notary->prover ${(m.notary_to_prover_bytes / 1e6).toFixed(2)} MB, peak RSS ${(m.peak_rss_kb_prover_and_notary / 1024).toFixed(0)} MiB`);
    }
    await session({ dir, port: other.port, name: OTHER, transferId, keyFile: keyA, token, out: join(dir, "other-server.tlsn") });
    const otherNotary = await session({ dir, port: bank.port, name: BANK, transferId, keyFile: keyB, token, out: join(dir, "other-notary.tlsn") });
    const t = fake.transfers.find((x) => x.id === transferId)!;
    console.log(`the fake bank answered ${bank.requests.length + other.requests.length} requests: ${[...new Set([...bank.requests, ...other.requests])].join(", ")}`);

    // Verify the first presentation as a third party would: the pinned notary key, the bank's name, the test CA.
    const policy: MpcTlsPolicy = { notaryKeys: [{ alg: measured[0]!.notary_key_alg, hex: measured[0]!.notary_key_hex }], serverName: BANK, rootDer: pki.caDer };
    const v = await verifyTransferReceipt(readFileSync(join(dir, "bank-0.tlsn")), policy, { transferId, fields: { status: t.status, amount: "1850.00", currency: "EUR" } }, env);
    console.log(v.ok ? `verified: ${JSON.stringify(v.receipt)}` : `REFUSED: ${v.reason}`);
    if (!v.ok) process.exitCode = 1;
    // The third party's cost: 20 verifications of the receipt (WebAssembly + policy), after the module is loaded.
    const verifyMs: number[] = [];
    for (let i = 0; i < 20; i++) {
      const t0 = performance.now();
      await verifyTransferReceipt(readFileSync(join(dir, "bank-0.tlsn")), policy, { transferId, fields: { status: t.status, amount: "1850.00", currency: "EUR" } }, env);
      verifyMs.push(Math.round((performance.now() - t0) * 10) / 10);
    }
    console.log(`verify: median ${median(verifyMs)} ms over 20`);

    if (writeFixtures) {
      copyFileSync(join(dir, "bank-0.tlsn"), join(FIX, "transfer.presentation.tlsn"));
      copyFileSync(join(dir, "other-server.tlsn"), join(FIX, "other-server.presentation.tlsn"));
      copyFileSync(join(dir, "other-notary.tlsn"), join(FIX, "other-notary.presentation.tlsn"));
      writeFileSync(join(FIX, "test-ca.der"), pki.caDer);
      writeFileSync(join(FIX, "other-ca.der"), pki.otherCaDer);
      writeFileSync(join(FIX, "fixtures.json"), `${JSON.stringify({
        note: "Test world only: a test CA made for the run (its key deleted), notary keys made for the run (deleted), a fake token never written down. Made by npm run mpc-tls:demo -- --fixtures.",
        tlsn: "v0.1.0-beta.1", server_name: BANK, other_server_name: OTHER, transfer_id: transferId,
        answer: { status: t.status, amount: "1850.00", currency: "EUR" },
        notary_key: { alg: measured[0]!.notary_key_alg, hex: measured[0]!.notary_key_hex },
        other_notary_key: { alg: otherNotary.notary_key_alg, hex: otherNotary.notary_key_hex },
        test_ca_sha256: createHash("sha256").update(pki.caDer).digest("hex"),
      }, null, 2)}\n`);
      console.log(`fixtures written to ${FIX}`);
    }
    if (out) {
      const pick = (f: (m: Metrics) => number) => ({ median: median(measured.map(f)), runs: measured.map(f) });
      writeFileSync(join(ROOT, out), `${JSON.stringify({
        what: "One MPC-TLS session (TLSNotary v0.1.0-beta.1, MPC mode, TLS 1.2 ECDHE P-256 AES-128-GCM): the Purser prover and a notary jointly fetch one transfer from the local fake bank, then a presentation of four fields. Prover and notary in one process over an in-memory channel: no network latency or bandwidth limit, so the time is a floor; bytes are counted on the prover's end of the channel.",
        made: new Date().toISOString(), command: `npm run mpc-tls:demo -- --runs ${runs}${writeFixtures ? " --fixtures" : ""} --out ${out}`,
        machine: { cpus: cpus().length, cpu_model: cpus()[0]?.model ?? "unknown", mem_gb: Math.round(totalmem() / 2 ** 30), load_avg_1m_at_start: Math.round(loadAtStart * 10) / 10, note: "a shared machine: other builds ran at the same time, so times are not a clean benchmark" },
        max_sent_bytes: 2048, max_recv_bytes: 4096,
        session_ms: pick((m) => m.session_ms),
        phases_ms: Object.fromEntries(Object.keys(measured[0]!.phases_ms).map((k) => [k, pick((m) => m.phases_ms[k]!)])),
        presentation_ms: pick((m) => m.presentation_ms),
        prover_to_notary_bytes: pick((m) => m.prover_to_notary_bytes),
        notary_to_prover_bytes: pick((m) => m.notary_to_prover_bytes),
        peak_rss_kb_prover_and_notary: pick((m) => m.peak_rss_kb_prover_and_notary),
        presentation_bytes: pick((m) => m.presentation_bytes),
        verify_ms: { median: median(verifyMs), runs: verifyMs, what: "WebAssembly verifier + Purser's policy, in Node, module already loaded" },
        verifier_wasm_bytes: readFileSync(MPC_TLS_WASM_URL).length,
        verified: v.ok,
      }, null, 2)}\n`);
      console.log(`measurements written to ${out}`);
    }
  } finally {
    for (const s of servers) s.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

main(process.argv.slice(2)).catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
