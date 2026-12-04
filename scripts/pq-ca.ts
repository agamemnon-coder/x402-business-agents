// Purser's private CA for its own channels (src/crypto/pqCa.ts; docs/security/post-quantum.md, "Our own channels"):
// ML-DSA-65 certificates for N1's hub, N2 and the appliance, run on the owner's own computer, offline.
//
//   npm run pq-ca -- init  --dir <ca folder>                       the CA: ca.seed (0600, the secret; keep it offline) and ca.pem
//   npm run pq-ca -- issue --dir <ca folder> --name <cn> --use server|client|both [--ip <a.b.c.d>]... [--dns <name>]... --out <prefix>
//                                                                   <prefix>.pem (the certificate, then the CA's) and <prefix>.key (0600)
//
// For the notary dial-out: issue `n1-hub` (--use server), put <prefix>.pem and <prefix>.key in N1's key folder as
// link-tls-cert.pem and link-tls-key.pem (notary/src/selfCert.ts reads them), and pin the same <prefix>.pem in N2's
// notary-link.conf (HUB_CERT): N2 then trusts only this CA and only this certificate, and asks for an ML-DSA-65
// CertificateVerify. Never prints a secret; refuses to overwrite a file.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { issueEndpoint, makeCa, type EndpointUse } from "../src/crypto/pqCa.js";

function args(argv: string[]): { cmd: string; o: Record<string, string[]> } {
  const [cmd = "", ...rest] = argv;
  const o: Record<string, string[]> = {};
  for (let i = 0; i < rest.length; i++) {
    const k = rest[i]!;
    if (!k.startsWith("--") || !rest[i + 1] || rest[i + 1]!.startsWith("--")) throw new Error(`${k} needs a value`);
    (o[k.slice(2)] ??= []).push(rest[++i]!);
  }
  return { cmd, o };
}
const one = (o: Record<string, string[]>, k: string) => { const v = o[k]?.[0]; if (!v) throw new Error(`--${k} is required`); return v; };
const write = (path: string, text: string, secret = false) => {
  if (existsSync(path)) throw new Error(`${path} exists: refusing to overwrite it`);
  writeFileSync(path, text, secret ? { mode: 0o600 } : {});
};
const readSeed = (dir: string) => {
  const hex = readFileSync(join(dir, "ca.seed"), "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error("ca.seed is not 32 bytes of hex");
  return new Uint8Array(Buffer.from(hex, "hex"));
};

export function main(argv: string[]): string {
  const { cmd, o } = args(argv);
  const dir = one(o, "dir");
  if (cmd === "init") {
    mkdirSync(dir, { recursive: true });
    const seed = randomBytes(32);
    const ca = makeCa(seed);
    write(join(dir, "ca.seed"), `${seed.toString("hex")}\n`, true);
    write(join(dir, "ca.pem"), ca.certPem);
    return `CA made: ${join(dir, "ca.pem")} (ML-DSA-65, ten years); its seed is ${join(dir, "ca.seed")}: keep it offline`;
  }
  if (cmd === "issue") {
    const ca = makeCa(readSeed(dir));
    const caPem = readFileSync(join(dir, "ca.pem"), "utf8");
    const use = one(o, "use");
    if (!["server", "client", "both"].includes(use)) throw new Error("--use is server, client or both");
    const e = issueEndpoint(ca, { commonName: one(o, "name"), use: use as EndpointUse, ...(o.ip ? { ip: o.ip } : {}), ...(o.dns ? { dns: o.dns } : {}) });
    const out = one(o, "out");
    write(`${out}.pem`, e.certPem + caPem);
    write(`${out}.key`, e.keyPem, true);
    return `issued ${e.commonName} (${use}): ${out}.pem (certificate, then the CA's) and ${out}.key (0600)`;
  }
  throw new Error("usage: pq-ca init --dir <dir> | pq-ca issue --dir <dir> --name <cn> --use server|client|both [--ip ...] [--dns ...] --out <prefix>");
}

if (process.argv[1]?.endsWith("pq-ca.ts")) {
  try { process.stdout.write(`${main(process.argv.slice(2))}\n`); } catch (e) { process.stderr.write(`pq-ca: ${(e as Error).message}\n`); process.exitCode = 1; }
}
