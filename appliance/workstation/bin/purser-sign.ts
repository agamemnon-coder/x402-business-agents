// purser-sign: the program git calls for SSH signatures (gpg.ssh.program, set by "Your key"). Signing goes to the key
// screen, which shows what is signed and waits for a touch (purser-key-open); everything else, checking included, is
// ssh-keygen's own work and is passed to it unchanged. It holds no key: the owner's programs can not open one.
import { spawnSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { askSocket } from "../src/io.js";
import { MAX_SIGN, OPEN_SOCKET, type OpenAnswer } from "../src/key/open.js";

const a = process.argv.slice(2), at = (f: string) => { const i = a.indexOf(f); return i >= 0 ? a[i + 1] : undefined; };
if (at("-Y") !== "sign") process.exit(spawnSync("ssh-keygen", a, { stdio: "inherit" }).status ?? 1);
const file = a.at(-1) ?? "";
if (at("-n") !== "git" || a.length < 5 || file.startsWith("-")) { console.error("purser-sign: signs for git only"); process.exit(1); }
if (statSync(file).size > MAX_SIGN) { console.error("purser-sign: too large to sign"); process.exit(1); }
console.error("Look at the key screen and touch your key.");
const r = await askSocket(OPEN_SOCKET, { op: "sign", ns: "git", name: "git", message: readFileSync(file).toString("base64") }, 600_000).catch(() => null) as OpenAnswer | null;
if (!r?.ok || !r.signature) { console.error(r && !r.ok ? r.say : "The key screen did not answer. Nothing was signed."); process.exit(1); }
writeFileSync(`${file}.sig`, r.signature);
