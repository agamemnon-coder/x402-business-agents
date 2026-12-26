// Purser's private CA for its own channels (src/crypto/pqCa.ts; docs/security/post-quantum.md, "Our own channels"):
// ML-DSA-65 certificates for N1's hub, N2 and the appliance, on a computer of the owner's.
//
//   npm run pq-ca -- init   --dir <ca folder>                      the CA: ca.seed (0600, the secret), ca.pem, roots.pem
//   npm run pq-ca -- issue  --dir <ca folder> --name <cn> --use server|client|both [--ip <a.b.c.d>]... [--dns <name>]...
//                           [--days <n>] --out <prefix>            <prefix>.pem (the certificate, then the CA's), <prefix>.key (0600)
//                                                                  and <prefix>.crl.pem; 90 days unless --days says another
//                           ... --hub-dir <folder>                 the same as N1's hub reads them: link-tls-cert.pem,
//                                                                  link-tls-key.pem, link-tls-crl.pem
//   npm run pq-ca -- renew  --dir <ca folder>                      every day, from a timer: renews each certificate past two
//                                                                  thirds of its life (a fresh key), signs a new revocation
//                                                                  list (it counts a week) and writes both where they were issued
//   npm run pq-ca -- revoke --dir <ca folder> --name <cn>          lists every certificate made for that name that has not ended
//                                                                  (a renewed one's too) and issues a new one at once
//   npm run pq-ca -- rollover --dir <ca folder> [--overlap-days <n>]
//                                                                  a new root beside the old one (60 days): every certificate
//                                                                  is issued again under it, roots.pem holds both
//   npm run pq-ca -- status --dir <ca folder>                      what ends when
//
// N2 pins the CA (roots.pem as HUB_CA_FILE: notary-n2 --configure-link <ip> <port> <key> --ca <file>), so a renewed
// certificate needs nothing on N2, and N1's hub reads the new files within a minute, without a restart. What the CA can
// do alone is little: above TLS each end also signs with its pinned notary key (notary/src/dialout.ts), so a stolen
// ca.seed impersonates nobody by itself. A place that cannot be written stops only itself: the others are done, the run
// ends as an error and says which. Never prints a secret; init and issue refuse to overwrite a file.

import { closeSync, existsSync, fchownSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { certDerFromPem, certInfo, certMlDsaKey, certSignedBy, issueCrl, issueEndpoint, makeCa, mlDsa65FromSeed, RENEW_AT, renewalDue, rolloverCa, type EndpointUse, type PurserCa } from "../src/crypto/pqCa.js";
import { z } from "zod";

const DAY = 86_400_000;
const Serial = z.string().regex(/^[0-9a-f]+$/);
const Issued = z.object({ name: z.string(), use: z.enum(["server", "client", "both"]), ip: z.array(z.string()), dns: z.array(z.string()), days: z.number(), cert: z.string(), key: z.string(), crl: z.string(),
  /** Every certificate made for this name that has not ended, and the root it is by: a renewed one's key can still be
   *  misused until its end, so revoke lists them all. */
  certs: z.array(z.object({ serial: Serial, ends: z.string(), root: z.string() }).strict()) }).strict();
const State = z.object({
  v: z.literal(1),
  /** The CA's name now (a rollover gives the new root its own), and the next revocation list's number. */
  common_name: z.string(), crl_number: z.number().int().min(1),
  issued: z.array(Issued),
  revoked: z.array(z.object({ serial: Serial, at: z.string() }).strict()),
  /** While a rollover's overlap lasts: the old root, whose lists are signed until then. */
  overlap: z.object({ until: z.string(), common_name: z.string(), revoked: z.array(z.object({ serial: Serial, at: z.string() }).strict()) }).strict().nullable(),
}).strict();
type State = z.infer<typeof State>;
type Issued = z.infer<typeof Issued>;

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
/**
 * Written whole beside its place, then moved there: a reader sees the old file or the new one, never half. Run as root
 * (a timer on N1), the file goes to the folder's owner: the hub reads its key as its own user, and a key only root can
 * read would leave it on the old certificate until that ends.
 */
function put(path: string, text: string, secret = false): void {
  rmSync(`${path}.part`, { force: true });
  const fd = openSync(`${path}.part`, "wx", secret ? 0o600 : 0o644);
  try {
    writeFileSync(fd, text);
    if (process.getuid?.() === 0) { const d = statSync(dirname(path)); fchownSync(fd, d.uid, d.gid); }
    fsyncSync(fd);
  } finally { closeSync(fd); }
  renameSync(`${path}.part`, path);
}
/** One run at a time in a CA folder: a renewal beside a revocation would write the state without it. Ten minutes old: left by a crash. */
function locked<T>(dir: string, run: () => T): T {
  const lock = join(dir, "lock");
  if (existsSync(lock) && Date.now() - statSync(lock).mtimeMs > 600_000) rmSync(lock, { force: true });
  try { closeSync(openSync(lock, "wx", 0o600)); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    throw new Error(`another pq-ca run is at work in ${dir}: try again in a minute`, { cause: e });
  }
  try { return run(); } finally { rmSync(lock, { force: true }); }
}
const fresh = (path: string, text: string, secret = false) => { if (existsSync(path)) throw new Error(`${path} exists: refusing to overwrite it`); put(path, text, secret); };
const crlPem = (der: Uint8Array) => `-----BEGIN X509 CRL-----\n${Buffer.from(der).toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END X509 CRL-----\n`;

/** The CA in the folder: its key from the seed, its certificate as it was made. */
function readCa(dir: string, name: string, file = "ca"): PurserCa {
  const hex = readFileSync(join(dir, `${file}.seed`), "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error(`${file}.seed is not 32 bytes of hex`);
  const key = mlDsa65FromSeed(new Uint8Array(Buffer.from(hex, "hex")));
  const certPem = readFileSync(join(dir, `${file}.pem`), "utf8"), info = certInfo(certDerFromPem(certPem));
  if (!certSignedBy(certDerFromPem(certPem), key.publicKey) || info.subject !== name) throw new Error(`${file}.pem is not the certificate of ${file}.seed under the name on record`);
  return { commonName: name, key, certPem };
}
/** The CA in force. A rollover that stopped before it was on record left the new seed or certificate in its place: the old pair, kept beside it, goes back. */
function caInForce(dir: string, s: State): PurserCa {
  try { return readCa(dir, s.common_name); } catch (e) {
    if (s.overlap) throw e;
    let old: PurserCa;
    try { old = readCa(dir, s.common_name, "ca-old"); } catch { throw e; }
    put(join(dir, "ca.seed"), readFileSync(join(dir, "ca-old.seed"), "utf8"), true);
    put(join(dir, "ca.pem"), old.certPem);
    return old;
  }
}
function readState(dir: string): State {
  const f = join(dir, "state.json");
  if (!existsSync(f)) return { v: 1, common_name: certInfo(certDerFromPem(readFileSync(join(dir, "ca.pem"), "utf8"))).subject, crl_number: 1, issued: [], revoked: [], overlap: null };
  return State.parse(JSON.parse(readFileSync(f, "utf8")));
}
const save = (dir: string, s: State) => put(join(dir, "state.json"), `${JSON.stringify(s, null, 2)}\n`);

/** What stands after an endpoint's own certificate: its CA, and during an overlap that CA's key certified by the old root. */
const chainAfter = (dir: string, ca: PurserCa, s: State) => (s.overlap ? readFileSync(join(dir, "new-by-old.pem"), "utf8") : "") + ca.certPem;
function writeEndpoint(dir: string, ca: PurserCa, s: State, i: Issued, now: Date, first = false): void {
  const e = issueEndpoint(ca, { commonName: i.name, use: i.use, ...(i.ip.length ? { ip: i.ip } : {}), ...(i.dns.length ? { dns: i.dns } : {}), days: i.days, now });
  const info = certInfo(certDerFromPem(e.certPem)), w = first ? fresh : put;
  // On record before it is anywhere else, so no certificate exists that revoke does not know.
  i.certs = [...i.certs.filter((c) => Date.parse(c.ends) > now.getTime()), { serial: info.serial, ends: info.notAfter.toISOString(), root: ca.commonName }];
  save(dir, s);
  // The key first: a hub that reads between the two finds a pair that does not match, and keeps its old one.
  w(i.key, e.keyPem, true);
  w(i.cert, e.certPem + chainAfter(dir, ca, s));
}
/** Whether the key file is the certificate's: a run that stopped between the two leaves a pair no hub takes. */
function pairs(i: Issued): boolean {
  const der = Buffer.from(readFileSync(i.key, "utf8").replace(/-----[^-]+-----|\s+/g, ""), "base64"), key = certMlDsaKey(certDerFromPem(readFileSync(i.cert, "utf8")));
  return key !== null && der.length >= 32 && Buffer.from(mlDsa65FromSeed(new Uint8Array(der.subarray(-32))).publicKey).equals(Buffer.from(key));
}
/** What went wrong with one place, so the others still get theirs; main says it at the end, as an error. */
type Problems = string[];
const attempt = (p: Problems, what: string, run: () => void): void => { try { run(); } catch (e) { p.push(`${what}: ${(e as Error).message}`); } };
/** A new revocation list by each CA in force, numbered on, written beside every certificate and as crl.pem. */
function writeCrls(dir: string, ca: PurserCa, s: State, now: Date, problems: Problems): void {
  s.crl_number += 1;
  save(dir, s); // the number is used up before a list carries it
  const lists = [crlPem(issueCrl(ca, s.revoked.map((r) => ({ serial: r.serial, at: new Date(r.at) })), { now, number: s.crl_number }))];
  if (s.overlap) lists.push(crlPem(issueCrl(readCa(dir, s.overlap.common_name, "ca-old"), s.overlap.revoked.map((r) => ({ serial: r.serial, at: new Date(r.at) })), { now, number: s.crl_number })));
  for (const f of new Set([join(dir, "crl.pem"), ...s.issued.map((i) => i.crl)])) attempt(problems, "the revocation list was not written", () => put(f, lists.join("")));
}
/** Puts every certificate of a name that has not ended on the list of the root it is by. */
function revokeAll(s: State, i: Issued, now: Date): string[] {
  const done: string[] = [];
  for (const c of i.certs) {
    const list = c.root === s.common_name ? s.revoked : c.root === s.overlap?.common_name ? s.overlap.revoked : null; // a root that no longer counts needs no list
    if (!list || Date.parse(c.ends) <= now.getTime() || list.some((r) => r.serial === c.serial)) continue;
    list.push({ serial: c.serial, at: now.toISOString() });
    done.push(c.serial);
  }
  return done;
}
const endOf = (pemFile: string) => certInfo(certDerFromPem(readFileSync(pemFile, "utf8"))).notAfter.toISOString().slice(0, 10);

export function main(argv: string[], now = new Date()): string {
  const { cmd, o } = args(argv);
  const usage = "usage: pq-ca init|issue|renew|revoke|rollover|status --dir <ca folder> (see the head of scripts/pq-ca.ts)";
  if (!["init", "issue", "renew", "revoke", "rollover", "status"].includes(cmd)) throw new Error(usage);
  const dir = one(o, "dir");
  if (cmd === "init") mkdirSync(dir, { recursive: true });
  const problems: Problems = [];
  const said = locked(dir, () => run(cmd, dir, o, now, problems));
  if (problems.length) throw new Error([said, ...problems.map((p) => `NOT DONE: ${p}`)].join("\n"));
  return said;
}

function run(cmd: string, dir: string, o: Record<string, string[]>, now: Date, problems: Problems): string {
  if (cmd === "init") {
    const seed = randomBytes(32);
    const ca = makeCa(seed, { now });
    fresh(join(dir, "ca.seed"), `${seed.toString("hex")}\n`, true);
    fresh(join(dir, "ca.pem"), ca.certPem);
    fresh(join(dir, "roots.pem"), ca.certPem);
    save(dir, { v: 1, common_name: ca.commonName, crl_number: 1, issued: [], revoked: [], overlap: null });
    return `CA made: ${join(dir, "ca.pem")} (ML-DSA-65, ten years); its seed is ${join(dir, "ca.seed")}: only this computer needs it. The peers pin ${join(dir, "roots.pem")}`;
  }
  const s = readState(dir);
  const ca = caInForce(dir, s);
  if (cmd === "status") {
    return [`root    ${ca.commonName}, ends ${endOf(join(dir, "ca.pem"))}${s.overlap ? `; the old root counts until ${s.overlap.until.slice(0, 10)}` : ""}`,
      ...s.issued.map((i) => `issued  ${i.name} (${i.use}), ends ${endOf(i.cert)}: ${i.cert}`), `revoked ${s.revoked.length}; last list no ${s.crl_number}`].join("\n");
  }
  if (cmd === "issue") {
    const use = one(o, "use");
    if (!["server", "client", "both"].includes(use)) throw new Error("--use is server, client or both");
    const name = one(o, "name"), days = Number(o.days?.[0] ?? 90);
    if (!Number.isInteger(days) || days < 7 || days > 397) throw new Error("--days is 7 to 397");
    if (s.issued.some((i) => i.name === name)) throw new Error(`${name} has a certificate already: renew or revoke it`);
    const hub = o["hub-dir"]?.[0] ? resolve(o["hub-dir"][0]) : null, out = hub ? null : resolve(one(o, "out"));
    const i: Issued = { name, use: use as EndpointUse, ip: o.ip ?? [], dns: o.dns ?? [], days, certs: [],
      cert: hub ? join(hub, "link-tls-cert.pem") : `${out}.pem`, key: hub ? join(hub, "link-tls-key.pem") : `${out}.key`, crl: hub ? join(hub, "link-tls-crl.pem") : `${out}.crl.pem` };
    for (const f of [i.cert, i.key]) if (existsSync(f)) throw new Error(`${f} exists: refusing to overwrite it`);
    s.issued.push(i);
    try { writeEndpoint(dir, ca, s, i, now, true); } catch (e) { s.issued.pop(); save(dir, s); throw e; }
    writeCrls(dir, ca, s, now, problems);
    return `issued ${name} (${use}), ${days} days: ${i.cert} (certificate, then the CA's), ${i.key} (0600) and ${i.crl}; run renew every day`;
  }
  if (cmd === "revoke") {
    const i = s.issued.find((x) => x.name === one(o, "name"));
    if (!i) throw new Error(`no certificate of that name was issued here`);
    const listed = revokeAll(s, i, now);
    save(dir, s);
    // Where the new pair cannot be written, the list still goes out: the revocation counts all the same.
    attempt(problems, `no new certificate for ${i.name}`, () => writeEndpoint(dir, ca, s, i, now));
    writeCrls(dir, ca, s, now, problems);
    return `revoked ${i.name}: every certificate made for it that has not ended (${listed.map((x) => x.slice(0, 16)).join(", ") || "none new"})${problems.length ? "" : `, and issued a new one: ${i.cert}`}`;
  }
  if (cmd === "rollover") {
    if (s.overlap) throw new Error(`a rollover is under way until ${s.overlap.until}`);
    const overlapDays = Number(o["overlap-days"]?.[0] ?? 60);
    const seed = randomBytes(32);
    const gen = Number(/ \(gen (\d+)\)$/.exec(ca.commonName)?.[1] ?? 1) + 1;
    const r = rolloverCa(ca, seed, { now, overlapDays, commonName: `${ca.commonName.replace(/ \(gen \d+\)$/, "")} (gen ${gen})` });
    put(join(dir, "ca-old.seed"), readFileSync(join(dir, "ca.seed"), "utf8"), true);
    put(join(dir, "ca-old.pem"), ca.certPem);
    put(join(dir, "new-by-old.pem"), r.newByOld);
    const next: State = { ...s, common_name: r.next.commonName, revoked: [], overlap: { until: new Date(now.getTime() + overlapDays * DAY).toISOString(), common_name: ca.commonName, revoked: s.revoked } };
    put(join(dir, "ca.seed"), `${seed.toString("hex")}\n`, true);
    put(join(dir, "ca.pem"), r.next.certPem);
    save(dir, next);
    put(join(dir, "roots.pem"), r.next.certPem + ca.certPem);
    for (const i of next.issued) attempt(problems, `no new certificate for ${i.name}`, () => writeEndpoint(dir, r.next, next, i, now));
    writeCrls(dir, r.next, next, now, problems);
    return `new root ${r.next.commonName}; every certificate is issued again under it. Before ${next.overlap!.until.slice(0, 10)}: put ${join(dir, "roots.pem")} (both roots) at each peer (HUB_CA_FILE). Until then the old root still counts there`;
  }
  // renew
  const did: string[] = [];
  const over = s.overlap !== null && Date.parse(s.overlap.until) <= now.getTime();
  if (over) {
    for (const f of ["ca-old.seed", "new-by-old.pem"]) rmSync(join(dir, f), { force: true });
    s.overlap = null;
    save(dir, s);
    did.push(`the overlap is over: only ${ca.commonName} counts, the old root's seed is removed; put ${join(dir, "roots.pem")} at each peer`);
  }
  // Written each time, as is a certificate the old root still signs: a rollover that stopped half way is finished here.
  put(join(dir, "roots.pem"), ca.certPem + (s.overlap ? readFileSync(join(dir, "ca-old.pem"), "utf8") : ""));
  if (s.overlap) did.push(`both roots count until ${s.overlap.until.slice(0, 10)}: before then, put ${join(dir, "roots.pem")} at each peer that does not hold it yet`);
  for (const i of s.issued) attempt(problems, `${i.name} was not renewed`, () => {
    const der = certDerFromPem(readFileSync(i.cert, "utf8"));
    // After an overlap: again without the cross-certificate, which has ended.
    if (!over && !renewalDue(der, now) && certSignedBy(der, ca.key.publicKey) && pairs(i)) return;
    writeEndpoint(dir, ca, s, i, now);
    did.push(`renewed ${i.name}, ends ${endOf(i.cert)}`);
  });
  writeCrls(dir, ca, s, now, problems);
  if (renewalDue(certDerFromPem(ca.certPem), now, RENEW_AT)) did.push(`the root itself ends ${endOf(join(dir, "ca.pem"))}: run rollover`);
  return [...did, `revocation list no ${s.crl_number} signed, counts until ${new Date(now.getTime() + 7 * DAY).toISOString().slice(0, 10)}`].join("\n");
}

if (process.argv[1]?.endsWith("pq-ca.ts")) {
  try { process.stdout.write(`${main(process.argv.slice(2))}\n`); } catch (e) { process.stderr.write(`pq-ca: ${(e as Error).message}\n`); process.exitCode = 1; }
}
