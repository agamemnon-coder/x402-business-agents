// A real PostgreSQL on this machine's own address, where its programs are installed (they are on GitHub's Ubuntu runners);
// a test that needs it is skipped where they are not. Set up as Azure's is for what ./../../cloud/node-host/azure/ asks of
// it: TLS only, a password in the clear inside it (where Azure takes a token), no superuser for the administrator, and
// stand-ins for the two functions of Azure's own that tie a role to an identity.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { chownSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import type { Cert } from "./pgCert.js";

const HOME = "/usr/lib/postgresql";
const bin = (): string | null => (existsSync(HOME) ? readdirSync(HOME) : []).filter((v) => existsSync(join(HOME, v, "bin/postgres")) && existsSync(join(HOME, v, "bin/psql"))).sort((a, b) => Number(b) - Number(a)).map((v) => join(HOME, v, "bin"))[0] ?? null;

/** PostgreSQL does not run as root: then as the user its package made. */
function who(): { uid?: number; gid?: number } | null {
  if (process.getuid?.() !== 0) return {};
  try { const id = (what: string) => Number(execFileSync("id", [what, "postgres"], { stdio: ["ignore", "pipe", "ignore"] }).toString()); return { uid: id("-u"), gid: id("-g") }; } catch { return null; }
}
export const havePostgres = process.platform === "linux" && bin() !== null && who() !== null;

const freePort = (): Promise<number> => new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => { ok(port); }); }); });

export interface RealPg {
  port: number;
  version: string;
  /** As the machine's own superuser, over its own socket. */
  psql(sql: string, database?: string): string;
  stop(): Promise<void>;
}

/** `owner` and `token`: the administrator's name and what it signs in with; the server's role gets the same token when it is made. */
export async function startPostgres(o: { cert: Cert; owner: string; token: string; tls?: boolean }): Promise<RealPg> {
  const at = bin()!, as = who()!, dir = mkdtempSync("/tmp/purser-pg-"), data = join(dir, "data"), port = await freePort();
  const mine = (path: string) => { if (as.uid !== undefined) chownSync(path, as.uid, as.gid!); };
  mine(dir);
  const run = { ...as, cwd: dir, env: { PATH: process.env.PATH, HOME: dir, LC_ALL: "C" } };
  execFileSync(join(at, "initdb"), ["-D", data, "-U", "super", "-A", "trust", "-E", "UTF8", "--no-sync"], { ...run, stdio: "ignore" });
  for (const [name, text] of [["key", o.cert.key], ["cert", o.cert.cert]] as const) { writeFileSync(join(dir, name), text, { mode: 0o600 }); mine(join(dir, name)); }
  writeFileSync(join(data, "pg_hba.conf"), `local all super trust\n${o.tls === false ? "host" : "hostssl"} all all 127.0.0.1/32 password\n`);
  const child: ChildProcess = spawn(join(at, "postgres"), ["-D", data, "-p", String(port), "-h", "127.0.0.1", "-k", dir, "-c", "fsync=off",
    ...(o.tls === false ? [] : ["-c", "ssl=on", "-c", `ssl_cert_file=${join(dir, "cert")}`, "-c", `ssl_key_file=${join(dir, "key")}`])], { ...run, stdio: "ignore" });
  const gone = new Promise<void>((ok) => { child.once("exit", () => { ok(); }); });
  const psql = (sql: string, database = "postgres"): string => execFileSync(join(at, "psql"), ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-h", dir, "-p", String(port), "-U", "super", "-d", database], { ...run, input: sql, stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
  for (let i = 0; ; i++) {
    try { psql("SELECT 1"); break; } catch (e) { if (i > 100) throw e; await new Promise((ok) => setTimeout(ok, 100)); }
  }
  psql(`CREATE ROLE azure_pg_admin NOLOGIN;
    CREATE ROLE "${o.owner}" LOGIN CREATEDB CREATEROLE PASSWORD '${o.token}' IN ROLE azure_pg_admin;
    CREATE TABLE public.entra (rolename text, objectid text, isadmin integer);
    CREATE FUNCTION pg_catalog.pgaadauth_create_principal_with_oid(n text, id text, kind text, adm boolean, mfa boolean) RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $f$
      BEGIN EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L', n, '${o.token}'); INSERT INTO public.entra VALUES (n, id, adm::integer); RETURN 'Created role for ' || n; END $f$;
    CREATE FUNCTION pg_catalog.pgaadauth_list_principals(a boolean) RETURNS TABLE(rolename name, principaltype text, objectid text, tenantid text, ismfa integer, isadmin integer) LANGUAGE sql SECURITY DEFINER AS
      $f$ SELECT e.rolename::name, 'service', e.objectid, '', 0, e.isadmin FROM public.entra AS e $f$;`);
  return {
    port, psql, version: psql("SHOW server_version"),
    stop: async () => { child.kill("SIGINT"); await gone; rmSync(dir, { recursive: true, force: true }); },
  };
}
