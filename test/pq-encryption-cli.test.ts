// npm run export-sealed and npm run ledger-backup (src/cli/exportSealed.ts, src/cli/ledgerBackup.ts;
// docs/security/pq-encryption.md): an export or an audit pack sealed to a recipient's X-Wing key opens only with that
// key, for that tenant and purpose; a ledger backup sealed with the owner's local key (or to a recipient key) restores
// to a database that passes its integrity check. Secret keys are mode 0600, never inside a git working tree, never read
// from a file others can read; nothing is written over an existing file; a refusal writes nothing.
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { verifyAuditPack } from "../src/audit/pack.js";
import { rawPublicKey } from "../src/audit/checkpoint.js";
import { run as exportSealed } from "../src/cli/exportSealed.js";
import { run as ledgerBackup } from "../src/cli/ledgerBackup.js";
import { openDb } from "../src/db/open.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "purser-pqenc-")); dirs.push(d); return d; };
const posix = process.platform !== "win32";
const mode = (p: string) => statSync(p).mode & 0o777;
const repo = resolve(import.meta.dirname, "..");

type Run = (argv: string[], out: (l: string) => void, err: (l: string) => void) => number;
function cli(run: Run, ...argv: string[]) {
  const out: string[] = [], err: string[] = [];
  const status = run(argv, (l) => out.push(l), (l) => err.push(l));
  return { status, out: out.join("\n"), err: err.join("\n") };
}
const xs = (...argv: string[]) => cli(exportSealed, ...argv);

function recipient(dir: string, name = "auditor") {
  expect(xs("keygen", "--out", dir, "--name", name).status).toBe(0);
  return { pub: join(dir, `${name}.pub`), key: join(dir, `${name}.key`) };
}

describe("npm run export-sealed", () => {
  it("keygen writes a public file and a secret one (mode 0600), never over an existing file, never in a git working tree", () => {
    const d = tmp();
    const r = recipient(d);
    expect(JSON.parse(readFileSync(r.pub, "utf8"))).toMatchObject({ format: "purser.pqenc.recipient/v1", suite: "purser.pqenc/x-wing-aes256gcm/v1", kems: ["x-wing"] });
    expect(readFileSync(r.pub, "utf8")).not.toContain("secret_key");
    if (posix) expect(mode(r.key)).toBe(0o600);
    const again = xs("keygen", "--out", d, "--name", "auditor");
    expect(again.status).toBe(1);
    expect(again.err).toMatch(/exists: not overwritten/);
    const inRepo = xs("keygen", "--out", join(repo, "data"), "--name", "never");
    expect(inRepo.status).toBe(1);
    expect(inRepo.err).toMatch(/inside a git working tree/);
    expect(existsSync(join(repo, "data", "never.key"))).toBe(false);
  });

  it("seals a file to a recipient; inspect shows the header; open gives it back, byte for byte, mode 0600", () => {
    const d = tmp();
    const r = recipient(d);
    const file = join(d, "evidence.json");
    writeFileSync(file, '{"invoice":"BTX-2026-11","iban":"DE89370400440532013000"}\n');
    const sealed = xs("--to", r.pub, "--tenant", "co_northwind", "--in", file, "--purpose", "evidence");
    expect(sealed.status).toBe(0);
    expect(readFileSync(`${file}.pqenc`).includes(Buffer.from("DE89"))).toBe(false);
    expect(xs("inspect", `${file}.pqenc`).out).toMatch(/purser\.pqenc\/x-wing-aes256gcm\/v1; tenant co_northwind; purpose evidence; application\/json/);
    const out = join(d, "opened.json");
    const opened = xs("open", "--key", r.key, "--in", `${file}.pqenc`, "--tenant", "co_northwind", "--purpose", "evidence", "--out", out);
    expect(opened.status).toBe(0);
    expect(readFileSync(out, "utf8")).toBe(readFileSync(file, "utf8"));
    if (posix) expect(mode(out)).toBe(0o600);
  });

  it("refuses to open for another tenant or purpose, with another key, a changed envelope, or a key file others can read; writes nothing", () => {
    const d = tmp();
    const r = recipient(d), other = recipient(d, "other");
    const file = join(d, "pack.json");
    writeFileSync(file, "{}\n");
    expect(xs("--to", r.pub, "--tenant", "co_a", "--in", file, "--purpose", "audit-pack").status).toBe(0);
    const out = join(d, "out.json");
    const attempt = (key: string, env: string, tenant = "co_a", purpose = "audit-pack") => xs("open", "--key", key, "--in", env, "--tenant", tenant, "--purpose", purpose, "--out", out);
    expect(attempt(r.key, `${file}.pqenc`, "co_b")).toMatchObject({ status: 1, err: expect.stringMatching(/tenant_mismatch/) });
    expect(attempt(r.key, `${file}.pqenc`, "co_a", "evidence")).toMatchObject({ status: 1, err: expect.stringMatching(/purpose_mismatch/) });
    expect(attempt(other.key, `${file}.pqenc`)).toMatchObject({ status: 1, err: expect.stringMatching(/wrong_recipient/) });
    const changed = readFileSync(`${file}.pqenc`);
    changed[changed.length - 3]! ^= 1;
    writeFileSync(join(d, "changed.pqenc"), changed);
    expect(attempt(r.key, join(d, "changed.pqenc"))).toMatchObject({ status: 1, err: expect.stringMatching(/decrypt_failed/) });
    if (posix) {
      chmodSync(r.key, 0o644);
      expect(attempt(r.key, `${file}.pqenc`)).toMatchObject({ status: 1, err: expect.stringMatching(/can be read by others/) });
    }
    expect(existsSync(out)).toBe(false);
  });

  it("refuses a sealed file over an existing one, an unknown purpose, and a key on the command line", () => {
    const d = tmp();
    const r = recipient(d);
    const file = join(d, "x.json");
    writeFileSync(file, "{}");
    writeFileSync(`${file}.pqenc`, "already here");
    expect(xs("--to", r.pub, "--tenant", "co_a", "--in", file, "--purpose", "evidence")).toMatchObject({ status: 1, err: expect.stringMatching(/exists: not overwritten/) });
    expect(readFileSync(`${file}.pqenc`, "utf8")).toBe("already here");
    expect(xs("--to", r.pub, "--tenant", "co_a", "--in", file, "--purpose", "gossip", "--out", join(d, "y")).status).toBe(2);
    expect(xs("open", "--secret-key", "abc").status).toBe(2);
  });

  it("--audit-pack builds the period's signed pack in memory and seals it; opened, the pack verifies", () => {
    const d = tmp();
    const r = recipient(d);
    const db = openDb(":memory:");
    audit(db, "system", "reconcile.done", null, { checked: "3", differences: "0" }, new Date("2026-11-20T09:00:00Z"));
    const key = generateKeyPairSync("ed25519").privateKey;
    const out = join(d, "nov.pqenc");
    const deps = { db: () => db, signer: () => ({ key }), now: () => new Date("2026-12-04T08:00:00Z") };
    const sealed = exportSealed(["--to", r.pub, "--tenant", "co_northwind", "--audit-pack", "2026-11-01..2026-11-30", "--out", out], () => {}, () => {}, deps);
    expect(sealed).toBe(0);
    const opened = join(d, "nov.json");
    expect(xs("open", "--key", r.key, "--in", out, "--tenant", "co_northwind", "--purpose", "audit-pack", "--out", opened).status).toBe(0);
    const pack = JSON.parse(readFileSync(opened, "utf8")) as unknown;
    expect(verifyAuditPack(pack, { trusted: [rawPublicKey(key)] }).ok).toBe(true);
    const noSigner = exportSealed(["--to", r.pub, "--tenant", "co_northwind", "--audit-pack", "2026-11-01..2026-11-30", "--out", join(d, "n2")], () => {}, () => {}, { ...deps, signer: () => null });
    expect(noSigner).toBe(2);
  });
});

/** A small ledger: Purser's own schema, one audit row. */
function ledger(dir: string): string {
  const path = join(dir, "kit11.sqlite");
  const db = openDb(path);
  audit(db, "system", "reconcile.done", null, { checked: "1", differences: "0" }, new Date("2026-12-01T09:00:00Z"));
  db.close();
  return path;
}

describe("npm run ledger-backup", () => {
  const lb = (env: Record<string, string>, ...argv: string[]) => {
    const out: string[] = [], err: string[] = [];
    const status = ledgerBackup(argv, (l) => out.push(l), (l) => err.push(l), env);
    return { status, out: out.join("\n"), err: err.join("\n") };
  };

  it("with the owner's local key file: seal, verify, restore to a new file that holds the same rows", () => {
    const d = tmp();
    const db = ledger(d);
    const keyFile = join(d, "ledger.key");
    expect(lb({}, "keygen", "--out", keyFile).status).toBe(0);
    if (posix) expect(mode(keyFile)).toBe(0o600);
    const env = { PURSER_LEDGER_KEY_FILE: keyFile };
    const backup = join(d, "backup.pqenc");
    expect(lb(env, "seal", "--db", db, "--out", backup)).toMatchObject({ status: 0, out: expect.stringMatching(/local key/) });
    expect(readFileSync(backup).includes(Buffer.from("SQLite format 3"))).toBe(false);
    expect(lb(env, "verify", "--in", backup)).toMatchObject({ status: 0, out: expect.stringMatching(/integrity ok/) });
    const restored = join(d, "restored.sqlite");
    expect(lb(env, "restore", "--in", backup, "--out", restored).status).toBe(0);
    if (posix) expect(mode(restored)).toBe(0o600);
    const a = new Database(db, { readonly: true }), b = new Database(restored, { readonly: true });
    expect(b.prepare("SELECT event, payload_json, row_hash FROM audit_log ORDER BY seq").all()).toEqual(a.prepare("SELECT event, payload_json, row_hash FROM audit_log ORDER BY seq").all());
    a.close(); b.close();
    expect(lb(env, "restore", "--in", backup, "--out", restored)).toMatchObject({ status: 1, err: expect.stringMatching(/never overwrites/) });
  });

  it("refuses another key, another tenant, a changed backup, no key, and a key file in a git working tree", () => {
    const d = tmp();
    const db = ledger(d);
    const k1 = join(d, "k1"), k2 = join(d, "k2");
    lb({}, "keygen", "--out", k1);
    lb({}, "keygen", "--out", k2);
    const backup = join(d, "b.pqenc");
    expect(lb({ PURSER_LEDGER_KEY_FILE: k1 }, "seal", "--db", db, "--out", backup).status).toBe(0);
    expect(lb({ PURSER_LEDGER_KEY_FILE: k2 }, "verify", "--in", backup)).toMatchObject({ status: 1, err: expect.stringMatching(/wrong_recipient/) });
    expect(lb({ PURSER_LEDGER_KEY_FILE: k1 }, "verify", "--in", backup, "--tenant", "co_other")).toMatchObject({ status: 1, err: expect.stringMatching(/tenant_mismatch/) });
    const t = readFileSync(backup);
    t[t.length - 100]! ^= 1;
    writeFileSync(join(d, "t.pqenc"), t);
    expect(lb({ PURSER_LEDGER_KEY_FILE: k1 }, "restore", "--in", join(d, "t.pqenc"), "--out", join(d, "r.sqlite"))).toMatchObject({ status: 1, err: expect.stringMatching(/decrypt_failed/) });
    expect(existsSync(join(d, "r.sqlite"))).toBe(false);
    expect(lb({}, "seal", "--db", db, "--out", join(d, "c.pqenc"))).toMatchObject({ status: 2, err: expect.stringMatching(/no ledger key/) });
    expect(lb({}, "keygen", "--out", join(repo, "data", "never.key"))).toMatchObject({ status: 1, err: expect.stringMatching(/inside a git working tree/) });
  });

  it("the key may come inline (PURSER_LEDGER_KEY), as hex or base64url", () => {
    const d = tmp();
    const db = ledger(d);
    const env = { PURSER_LEDGER_KEY: "0123456789abcdef".repeat(4) };
    expect(lb(env, "seal", "--db", db, "--out", join(d, "b")).status).toBe(0);
    expect(lb(env, "verify", "--in", join(d, "b")).status).toBe(0);
  });

  it("sealed to the owner's recipient key (--to): the machine that backs up holds no key that opens it", () => {
    const d = tmp();
    const db = ledger(d);
    const r = recipient(d, "owner");
    const backup = join(d, "b.pqenc");
    expect(lb({}, "seal", "--db", db, "--to", r.pub, "--out", backup)).toMatchObject({ status: 0, out: expect.stringMatching(/x-wing/) });
    expect(lb({}, "verify", "--in", backup)).toMatchObject({ status: 2, err: expect.stringMatching(/no ledger key/) });
    expect(lb({}, "verify", "--in", backup, "--key", r.key)).toMatchObject({ status: 0, out: expect.stringMatching(/integrity ok/) });
  });

  it("refuses a backup that opens but is not a SQLite database", () => {
    const d = tmp();
    const r = recipient(d);
    const notDb = join(d, "x.json");
    writeFileSync(notDb, "{}");
    // An export sealed as an evidence file is refused as a ledger backup by its purpose, before anything else.
    expect(xs("--to", r.pub, "--tenant", "runner", "--in", notDb, "--purpose", "evidence").status).toBe(0);
    expect(lb({}, "verify", "--in", `${notDb}.pqenc`, "--key", r.key)).toMatchObject({ status: 1, err: expect.stringMatching(/purpose_mismatch/) });
    // Sealed as a ledger backup, it opens, and is refused as no database.
    expect(xs("--to", r.pub, "--tenant", "runner", "--in", notDb, "--purpose", "ledger-backup", "--out", join(d, "lb.pqenc")).status).toBe(0);
    expect(lb({}, "verify", "--in", join(d, "lb.pqenc"), "--key", r.key)).toMatchObject({ status: 1, err: expect.stringMatching(/not a SQLite database|integrity/) });
  });
});
