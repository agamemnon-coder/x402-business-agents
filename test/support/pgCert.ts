// A certificate for a made-up server name, made at the moment with openssl: for the stand-ins of Azure's PostgreSQL.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface Cert { key: string; cert: string }

export function certFor(name: string): Cert {
  const at = mkdtempSync(join(tmpdir(), "purser-pg-cert-"));
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=made-up", "-addext", `subjectAltName=DNS:${name}`, "-keyout", join(at, "key"), "-out", join(at, "cert")], { stdio: "ignore" });
    return { key: readFileSync(join(at, "key"), "utf8"), cert: readFileSync(join(at, "cert"), "utf8") };
  } finally { rmSync(at, { recursive: true, force: true }); }
}
