// npm run secrets: the runner's secrets in the OS keychain (ASVS V1.6.2, V6.4.1; src/ops/startGate.ts reads them at
// start). macOS Keychain (`security`, service "purser") or the Linux Secret Service (`secret-tool`). A value is read
// from standard input, never from the command line (where other processes could see it), and never printed.
//
//   npm run secrets -- set <NAME>              reads the value from stdin (one line) and stores it
//   npm run secrets -- list                    which runner secrets the keychain holds (names only)
//   npm run secrets -- delete <NAME>
//   npm run secrets -- import <.env file>      moves every secret in the file into the keychain, then rewrites the
//                                               file without those lines (other lines kept); nothing is removed from
//                                               the file unless every secret was stored and read back
//
// Exit codes: 0 done, 1 refused or failed, 2 usage.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { nodeGateDeps } from "../ops/gateDeps.js";
import { isSecretName, plaintextSecrets, readSecret, RUNNER_SECRETS, type GateDeps } from "../ops/startGate.js";

const USAGE = "npm run secrets -- set <NAME> | list | delete <NAME> | import <.env file>";

/** Stores one value in the keychain, the value going to the tool on stdin. */
export function storeSecret(deps: GateDeps, name: string, value: string): boolean {
  if (!/^[A-Z][A-Z0-9_]{1,80}$/.test(name)) throw new Error(`${JSON.stringify(name.slice(0, 40))} is not a secret's name (A-Z, 0-9, _)`);
  if (!value || /[\r\n]/.test(value)) throw new Error("the value must be one non-empty line");
  if (deps.platform === "darwin") {
    // security -i reads its commands from stdin, so the value is never in a command line.
    const quoted = `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
    return deps.exec("security", ["-i"], `add-generic-password -U -s purser -a ${name} -w ${quoted}\n`) !== null;
  }
  if (deps.platform === "linux") return deps.exec("secret-tool", ["store", `--label=Purser ${name}`, "service", "purser", "account", name], value) !== null;
  throw new Error(`no keychain this tool can use on ${deps.platform}: use a secret manager (PURSER_SECRET_STORE=command)`);
}

export function deleteSecret(deps: GateDeps, name: string): boolean {
  if (deps.platform === "darwin") return deps.exec("security", ["delete-generic-password", "-s", "purser", "-a", name]) !== null;
  if (deps.platform === "linux") return deps.exec("secret-tool", ["clear", "service", "purser", "account", name]) !== null;
  return false;
}

/** The value of NAME on a `.env` line, or null. */
function valueOf(text: string, name: string): string | null {
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(raw);
    if (m?.[1] === name) return m[2]!.replace(/\s+#.*$/, "").trim().replace(/^(['"])(.*)\1$/, "$2");
  }
  return null;
}

/**
 * Moves every secret of a `.env` text into the keychain; returns the text without those lines. Throws, leaving the file
 * as it was, when any one cannot be stored and read back the same.
 */
export function importEnvText(deps: GateDeps, text: string): { text: string; moved: string[] } {
  const names = plaintextSecrets(text);
  for (const n of names) {
    const v = valueOf(text, n)!;
    if (!storeSecret(deps, n, v) || readSecret("keychain", n, {}, deps) !== v) throw new Error(`${n} could not be stored in the keychain and read back; the file is unchanged`);
  }
  const kept = text.split(/(?<=\n)/).filter((line) => {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    return !(m && names.includes(m[1]!));
  });
  return { text: kept.join(""), moved: names };
}

function main(argv: string[]): number {
  const deps = nodeGateDeps();
  const [cmd, arg] = argv;
  try {
    if (cmd === "set" && arg) {
      const value = readFileSync(0, "utf8").replace(/\r?\n$/, "");
      if (!isSecretName(arg)) console.warn(`note: ${arg} does not look like a secret's name; stored all the same`);
      if (!storeSecret(deps, arg, value)) { console.error(`${arg}: the keychain refused it`); return 1; }
      console.log(`${arg}: stored in the keychain`);
      return 0;
    }
    if (cmd === "list") {
      for (const n of RUNNER_SECRETS) if (readSecret("keychain", n, {}, deps)) console.log(n);
      return 0;
    }
    if (cmd === "delete" && arg) { console.log(deleteSecret(deps, arg) ? `${arg}: deleted` : `${arg}: not in the keychain`); return 0; }
    if (cmd === "import" && arg) {
      const r = importEnvText(deps, readFileSync(arg, "utf8"));
      writeFileSync(arg, r.text, { mode: 0o600 });
      console.log(r.moved.length ? `moved to the keychain: ${r.moved.join(", ")}; ${arg} keeps its other lines` : `${arg} holds no secret`);
      return 0;
    }
  } catch (e) {
    console.error((e as Error).message);
    return 1;
  }
  console.error(USAGE);
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(main(process.argv.slice(2)));
