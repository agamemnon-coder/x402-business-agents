// npm run wrap-setting -- <SETTING> <file>: one of Purser Cloud's keys, wrapped by the owner's KMS (cloud/src/wrappedEnv.ts;
// docs/security/key-management.md, "Settings wrapped by a KMS"). On the owner's computer: it reads the value from a file only
// the owner may read, asks the KMS what the key is, wraps, opens it again and compares, and prints the wrapped value to set
// with wrangler. The value itself is never printed, sent anywhere or written.
//
// The KMS key and a credential allowed to wrap (AWS kms:DescribeKey, kms:GenerateDataKey, kms:Decrypt; Google
// cryptoKeyEncrypterDecrypter and viewer) come from the environment, under the names the Worker uses. The Worker's own
// credential needs no right to wrap. Exit codes: 0 done, 1 refused, 2 usage.
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { forgetOpened, openedEnv, settingsKek, WRAPPED_SETTINGS, wrapSetting, type WrappedEnv, type WrappedSetting } from "../../cloud/src/wrappedEnv.js";
import type { Fetch } from "../crypto/signer/awsKms.js";

const USAGE = `npm run wrap-setting -- <setting> <file>\n<setting> is one of ${WRAPPED_SETTINGS.join(", ")}`;

export async function wrapSettingCli(argv: string[], env: WrappedEnv, print: (line: string) => void = console.log, o: { fetch?: Fetch; now?: () => Date } = {}): Promise<number> {
  const [setting, given, extra] = argv;
  if (!setting || !given || extra !== undefined || !(WRAPPED_SETTINGS as readonly string[]).includes(setting)) { print(USAGE); return 2; }
  const name = setting as WrappedSetting, file = resolve(given);
  try {
    if (!env.PURSER_SETTINGS_KMS_KEY) throw new Error("set PURSER_SETTINGS_KMS_KEY to the KMS key (an AWS key's ARN, or a Cloud KMS key's full name)");
    if (process.platform !== "win32" && (statSync(file).mode & 0o077) !== 0) throw new Error(`${file} is readable by others: chmod 600 it`);
    const value = readFileSync(file, "utf8").trim(), { kek, problem } = settingsKek(env, o), wrong = await problem();
    if (wrong) throw new Error(`this KMS key may not hold Purser's settings: ${wrong}`);
    const wrapped = await wrapSetting(kek, name, value);
    forgetOpened();
    const only: WrappedEnv = { ...env };
    for (const s of WRAPPED_SETTINGS) delete only[s];
    const back = (await openedEnv({ ...only, [name]: wrapped } as WrappedEnv, o))[name];
    forgetOpened();
    if (back !== value) throw new Error("the wrapped value did not open to the same value again: nothing to use");
    print(wrapped);
    return 0;
  } catch (e) { print(`Refused: ${e instanceof Error ? e.message : String(e)}`); return 1; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await wrapSettingCli(process.argv.slice(2), process.env as WrappedEnv);
