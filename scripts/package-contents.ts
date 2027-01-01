// node scripts/package-contents.ts <folder with the lockfiles before> <folder with them after> [--pieces <file>]
//
// What is new inside the npm packages a change brings in (1 January 2027; .github/workflows/package-contents.yml;
// docs/dependencies.md, "What is inside an update"). npm-trust, OSV-Scanner and dependency review look at a package's
// name, its publisher, its signature and its known holes. This looks at what is in it: for each package a lockfile
// changes, the old and the new archive are fetched from npm, held to the SHA-512 the lockfile names, unpacked in memory,
// and compared. Nothing in them is ever run, and nothing is written but the answer.
//   stop   the run is red and a person reads it: a script that runs at install, a hash or an address that is not the
//          lockfile's, an archive that is not plain files, code made unreadable, code that plants a hook in an editor or
//          an AI tool, code that reads keys and talks to the network.
//   look   the package does for the first time what it did not do before: network, other programs, code made while it
//          runs, names of keys, native programs, a packed file, a new package under it. Green, and said in the table.
// The archives are an attacker's own work, so the reader is small, has limits, and refuses what it does not know.
// Node's own modules only: it runs without an install, from the base commit's copy.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { gunzipSync } from "node:zlib";

/** The most an archive may be, packed and unpacked, and the most files in it. The largest in use: 130 MB unpacked. */
export const LIMITS = { packed: 120 << 20, unpacked: 400 << 20, files: 30_000, packages: 400 };

// ---------- the lockfiles ----------

export interface Locked { name: string; version: string; integrity: string; resolved: string }
export interface Change { name: string; version: string; integrity: string; resolved: string; was: Locked | null; lockfile: string }

/** What an npm lockfile (version 2 or 3) installs; our own folders and what a package brings inside itself left out. */
export function lockedIn(text: string): Locked[] {
  const packages = (JSON.parse(text) as { packages?: unknown } | null)?.packages;
  if (typeof packages !== "object" || packages === null) throw new Error("not an npm lockfile with packages");
  const out = new Map<string, Locked>();
  for (const [at, v] of Object.entries(packages as Record<string, unknown>)) {
    const i = at.lastIndexOf("node_modules/"), p = (v ?? {}) as Record<string, unknown>;
    const s = (k: string) => (typeof p[k] === "string" ? p[k] : "");
    if (i < 0 || p.link === true || (p.inBundle === true && !s("resolved"))) continue;
    const l = { name: s("name") || at.slice(i + "node_modules/".length), version: s("version"), integrity: s("integrity"), resolved: s("resolved") };
    out.set(`${l.name} ${l.version} ${l.integrity} ${l.resolved}`, l);
  }
  return [...out.values()];
}

const parts = (v: string) => v.split(/[.+-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : -1));
/** Oldest first; a pre-release before its release. */
export function byVersion(a: string, b: string): number {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return Number(b.includes("-")) - Number(a.includes("-")) || a.localeCompare(b);
}

/** Every package the lockfiles hold after the change and did not hold before, with the version it comes after. */
export function changesIn(before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>): Change[] {
  const key = (l: Locked) => `${l.name}@${l.version} ${l.integrity} ${l.resolved}`;
  const old = Object.fromEntries(Object.entries(before).map(([f, t]) => [f, lockedIn(t)]));
  const everywhere = Object.values(old).flat(), known = new Set(everywhere.map(key));
  const out = new Map<string, Change>();
  for (const [lockfile, text] of Object.entries(after)) for (const l of lockedIn(text)) {
    if (known.has(key(l)) || out.has(key(l))) continue;
    const mine = (from: readonly Locked[]) => from.filter((o) => o.name === l.name).sort((a, b) => byVersion(a.version, b.version));
    const same = mine(old[lockfile] ?? []), all = same.length ? same : mine(everywhere);
    out.set(key(l), { ...l, was: all.findLast((o) => byVersion(o.version, l.version) <= 0) ?? all.at(0) ?? null, lockfile });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name) || byVersion(a.version, b.version));
}

// ---------- the archive ----------

/** Why an archive is not read: it is not what an npm package is made of. */
export class NotPlain extends Error {}

const field = (b: Buffer, from: number, n: number) => { const s = b.subarray(from, from + n), z = s.indexOf(0); return s.subarray(0, z < 0 ? n : z).toString("utf8"); };
const octal = (b: Buffer, from: number, n: number) => { const t = field(b, from, n).trim(); if (t && !/^[0-7]+$/.test(t)) throw new NotPlain("a number in it is not one"); return t ? parseInt(t, 8) : 0; };

/** The files of a package's archive, by their path in the package, in memory. Throws NotPlain on anything but plain files. */
export function unpack(archive: Buffer, limits = LIMITS): Map<string, Buffer> {
  if (archive.length > limits.packed) throw new NotPlain("it is larger than this reads");
  let tar: Buffer;
  try { tar = gunzipSync(archive, { maxOutputLength: limits.unpacked }); } catch (e) { throw new NotPlain((e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? "it unpacks to more than this reads" : "it is not a gzip archive"); }
  const files = new Map<string, Buffer>(), seen = new Set<string>();
  let at = 0, longName = "", longSize = -1;
  while (at + 512 <= tar.length) {
    const h = tar.subarray(at, at + 512);
    if (h.every((x) => x === 0)) break;
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i]!;
    if (sum !== octal(h, 148, 8)) throw new NotPlain("a header in it does not add up");
    const type = String.fromCharCode(h[156]!), size = longSize >= 0 ? longSize : octal(h, 124, 12);
    if (at + 512 + size > tar.length) throw new NotPlain("a file in it ends after the archive does");
    const body = tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === "g") continue; // a remark of the program that made it
    if (type === "x") {
      for (let i = 0; i < body.length; ) {
        const sp = body.indexOf(32, i), n = Number(body.subarray(i, sp).toString("latin1"));
        if (sp < 0 || !Number.isInteger(n) || n <= 0 || i + n > body.length) throw new NotPlain("an extra header in it does not add up");
        const line = body.subarray(sp + 1, i + n - 1).toString("utf8"), eq = line.indexOf("=");
        if (line.slice(0, eq) === "path") longName = line.slice(eq + 1);
        if (line.slice(0, eq) === "size") { longSize = Number(line.slice(eq + 1)); if (!Number.isInteger(longSize) || longSize < 0) throw new NotPlain("a number in it is not one"); }
        i += n;
      }
      continue;
    }
    if (type === "L") { longName = body.toString("utf8").replace(/\0+$/, ""); continue; }
    const prefix = h.subarray(257, 262).toString("latin1") === "ustar" ? field(h, 345, 155) : "";
    const full = longName || (prefix ? `${prefix}/` : "") + field(h, 0, 100);
    longName = ""; longSize = -1;
    if (type === "5") continue;
    if (type === "1" || type === "2") throw new NotPlain(`it holds a link (${full.slice(0, 80)})`);
    if (type !== "0" && type !== "\0" && type !== "7") throw new NotPlain(`it holds something that is not a file (${full.slice(0, 80)})`);
    const segments = full.split("/").filter((s) => s !== "" && s !== ".");
    if (full.startsWith("/") || full.includes("\\") || full.includes("\0") || segments.includes("..") || /^[a-z]:/i.test(full)) throw new NotPlain(`it writes outside its own folder (${full.slice(0, 80)})`);
    const path = segments.slice(1).join("/");
    if (!path) continue;
    // Two files under one name: which one counts depends on who unpacks it.
    if (seen.has(path)) throw new NotPlain(`it holds the same file twice (${path.slice(0, 80)})`);
    seen.add(path);
    if (seen.size > limits.files) throw new NotPlain("it holds more files than this reads");
    files.set(path, body);
  }
  return files;
}

// ---------- what is new inside ----------

export type Level = "stop" | "look";
export interface Sign { level: Level; kind: string; words: string; file: string; line: number; text: string }
/** New lines for a reader that understands, each with its number in the file (docs/security/sealed-reader.md). */
export interface Piece { package: string; version: string; file: string; lines: [number, string][] }

const CODE = /\.(?:[cm]?[jt]sx?|node\.js|sh|bash|ps1|bat|cmd|py|rb|pl)$/i;
const isCode = (path: string, b: Buffer) => (CODE.test(path) && !/\.d\.[cm]?ts$/.test(path)) || (!/\.[a-z0-9]+$/i.test(path) && b.subarray(0, 2).toString("latin1") === "#!");

/** A package's powers: what its code can do, found by the words that do it. */
const POWERS: readonly { kind: string; words: string; re: RegExp }[] = [
  { kind: "network", words: "talks to the network", re: /(?:\brequire\s*\(|\bfrom|\bimport\s*\(?)\s*["'`](?:node:)?(?:https?|http2|net|tls|dgram|dns|undici|axios|node-fetch|got|ws)(?:\/promises)?["'`]|(?<![.\w])fetch\s*\(|\bnew\s+(?:WebSocket|XMLHttpRequest|EventSource)\b|\bsendBeacon\s*\(|\b(?:curl|wget)\s+-?\S*\s*https?:/ },
  { kind: "programs", words: "starts other programs", re: /["'`](?:node:)?child_process["'`]|\bprocess\.binding\s*\(\s*["'`](?:spawn_sync|process_wrap)/ },
  { kind: "made-code", words: "makes code while it runs", re: /(?<![.\w])eval\s*\(|\bnew\s+Function\s*\(|(?<![.\w])Function\s*\(\s*["'`]|["'`](?:node:)?vm["'`]|\._compile\s*\(/ },
  { kind: "keys", words: "names keys or where they are kept", re: /\b(?:NPM_TOKEN|NODE_AUTH_TOKEN|GITHUB_TOKEN|GH_TOKEN|AWS_SECRET_ACCESS_KEY|AWS_SESSION_TOKEN|AZURE_CLIENT_SECRET|GOOGLE_APPLICATION_CREDENTIALS|ANTHROPIC_API_KEY|OPENAI_API_KEY|CLOUDFLARE_API_TOKEN)\b|_authToken|\.npmrc\b|\.netrc\b|\.git-credentials\b|\bid_(?:rsa|ed25519)\b|\.aws\/credentials|\.kube\/config|\.docker\/config\.json|169\.254\.169\.254|metadata\.google\.internal|\bwallet\.dat\b/ },
  { kind: "environment", words: "reads every environment variable at once", re: /(?:JSON\.stringify|Object\.(?:entries|assign|fromEntries))\s*\([^;{}]{0,40}\bprocess\.env\s*[),]/ },
  { kind: "tools", words: "names the settings of an editor, an AI tool or a shell", re: /\.claude\/(?:settings|hooks|commands)|\.vscode\/(?:tasks|settings)|\.cursor\/(?:mcp|rules)|\.gemini\/settings|\.git\/hooks|\.github\/workflows|\.(?:bashrc|zshrc|bash_profile)\b|authorized_keys|LaunchAgents|\bcrontab\b/ },
];
const powerOf = (kind: string) => POWERS.find((p) => p.kind === kind)!.re;
const KEY = powerOf("keys"), KEYS = new RegExp(KEY, "g"), ENVIRONMENT = powerOf("environment");
const WRITES = /\b(?:writeFile|appendFile|copyFile|createWriteStream|cpSync|outputFile)\w*\s*\(|>>?\s*["'~$/.]/;
/** The words by which those settings start something: a hook of an AI tool, a task of an editor. */
const STARTS = new RegExp(["Session" + "Start", "PreTool" + "Use", "PostTool" + "Use", "UserPrompt" + "Submit", "folder" + "Open"].join("|"));

const distinct = (text: string, re: RegExp) => new Set(text.match(re) ?? []).size;
/** Whether code was made unreadable on purpose (not minified: that keeps the words it uses). */
export function unreadable(text: string): string | null {
  if (distinct(text, /\b_0x[0-9a-f]{4,}\b/gi) >= 12) return "its names are numbers, as a program that hides code writes them";
  if ((text.match(/\\x[0-9a-f]{2}\\x[0-9a-f]{2}\\x[0-9a-f]{2}/gi) ?? []).length >= 60 && /\beval\b|\bFunction\b|\brequire\b/.test(text) && !/charset|unicode|codepage|entities/i.test(text.slice(0, 4000))) return "its words are written as numbers";
  // eslint-disable-next-line no-misleading-character-class
  if (/[\u200B-\u200F\u2060-\u206F\uFE00-\uFE0F\u{E0000}-\u{E0FFF}]{12,}/u.test(text)) return "it carries a message in characters nobody can see";
  return null;
}
/** Code unpacked while it runs, in one expression: text that is no code until this runs it. */
const UNPACKS = /(?:\beval|\bFunction|\._compile|\brunIn\w*Context)\s*\(\s*(?:[\w$.]+\s*\(\s*){0,3}(?:atob|Buffer\.from|unescape|String\.fromCharCode|\w*[dD]ecipher\w*|\w*inflate\w*|\w*gunzip\w*|\w*brotli\w*)\b/;

const INSTALL = ["preinstall", "install", "postinstall"] as const;
interface Manifest { scripts: Record<string, string>; dependencies: string[]; gyp: boolean }
function manifest(files: ReadonlyMap<string, Buffer>): Manifest {
  let p: Record<string, unknown> = {};
  try { p = (JSON.parse((files.get("package.json") ?? Buffer.from("{}")).toString("utf8").replace(/^\uFEFF/, "")) ?? {}) as Record<string, unknown>; } catch { throw new NotPlain("its package.json is not JSON"); }
  const obj = (k: string) => (typeof p[k] === "object" && p[k] !== null ? (p[k] as Record<string, unknown>) : {});
  const scripts = Object.fromEntries(Object.entries(obj("scripts")).filter((e): e is [string, string] => typeof e[1] === "string"));
  return { scripts, dependencies: [...Object.keys(obj("dependencies")), ...Object.keys(obj("optionalDependencies"))], gyp: p.gypfile !== false && files.has("binding.gyp") && !scripts.install && !scripts.preinstall };
}

/** A text's statements: its lines, and a packed line cut at its own ends, so that a move between files is not new. */
const statements = (text: string) => text.split(/\n|(?<=[;{}])/).map((s) => s.trim()).filter((s) => s.length > 3);
/** Lines no longer than this, and pieces no longer than that, so that a reader can point at a line. */
const WIDE = 200, PIECE = 5_000;
/** The lines that are wanted with two on either side, cut into pieces. */
function cut(file: string, text: string, wanted: (line: string) => boolean): Omit<Piece, "package" | "version">[] {
  const rows = text.split("\n").flatMap((l, i): [number, string][] => (l.length <= WIDE ? [[i + 1, l]] : Array.from({ length: Math.ceil(l.length / WIDE) }, (_, k): [number, string] => [i + 1, l.slice(k * WIDE, (k + 1) * WIDE)])));
  const keep = new Set<number>();
  rows.forEach(([, l], i) => { if (wanted(l)) for (let k = Math.max(0, i - 2); k <= Math.min(rows.length - 1, i + 2); k++) keep.add(k); });
  const out: Omit<Piece, "package" | "version">[] = [];
  let lines: [number, string][] = [], size = 0, last = -2;
  const end = () => { if (lines.length) out.push({ file, lines }); lines = []; size = 0; };
  for (const i of [...keep].sort((a, b) => a - b)) { if ((i !== last + 1 && size > PIECE / 2) || size + rows[i]![1].length > PIECE) end(); lines.push(rows[i]!); size += rows[i]![1].length + 1; last = i; }
  end();
  return out;
}
const place = (text: string, at: number) => { let n = 1; for (let i = text.indexOf("\n"); i >= 0 && i < at; i = text.indexOf("\n", i + 1)) n++; return n; };
const longest = (text: string) => text.split("\n").reduce((n, l) => Math.max(n, l.length), 0);
const around = (text: string, at: number, n: number) => text.slice(Math.max(0, at - n), at + n);
const NATIVE = [[0x7f, 0x45, 0x4c, 0x46], [0x4d, 0x5a], [0xcf, 0xfa, 0xed, 0xfe], [0xca, 0xfe, 0xba, 0xbe], [0, 0x61, 0x73, 0x6d]];
const isNative = (b: Buffer) => NATIVE.some((m) => m.every((x, i) => b[i] === x));

/** What the new version holds that the old one did not. Without an old one, everything is new. */
export function compare(before: ReadonlyMap<string, Buffer> | null, after: ReadonlyMap<string, Buffer>): { signs: Sign[]; pieces: Omit<Piece, "package" | "version">[] } {
  const signs: Sign[] = [], pieces: Omit<Piece, "package" | "version">[] = [];
  const add = (level: Level, kind: string, words: string, file: string, line = 1, text = "") => signs.push({ level, kind, words, file, line, text });
  const was = before ? manifest(before) : null, now = manifest(after);
  for (const s of INSTALL) if (now.scripts[s] && now.scripts[s] !== was?.scripts[s]) add("stop", "install", was?.scripts[s] ? "another script runs when it is installed" : "a script runs when it is installed", "package.json", 1, now.scripts[s]);
  if (now.gyp && !was?.gyp) add("stop", "install", "it is built when it is installed (binding.gyp)", "binding.gyp");
  // The script it runs at install, when only that file changed.
  for (const s of INSTALL) if (was && now.scripts[s] && now.scripts[s] === was.scripts[s]) for (const f of now.scripts[s].match(/[\w./-]+\.[cm]?js\b/g) ?? []) {
    const p = f.replace(/^\.\//, ""), b = after.get(p);
    if (b && !before!.get(p)?.equals(b)) add("look", "install", "the script that runs at install changed", p);
  }
  if (was) { const more = now.dependencies.filter((d) => !was.dependencies.includes(d)); if (more.length) add("look", "needs", `brings in ${more.length === 1 ? "another package" : `${more.length} other packages`}`, "package.json", 1, more.join(", ")); }

  const old = new Set<string>(), oldText: string[] = [], oldHashes = new Set<string>();
  const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
  if (before) for (const [p, b] of before) { oldHashes.add(hash(b)); if (isCode(p, b)) { const t = b.toString("utf8"); oldText.push(t); for (const s of statements(t)) old.add(s); } }
  const had = new Map(POWERS.map((p) => [p.kind, oldText.some((t) => p.re.test(t))]));
  const hadUnreadable = oldText.some((t) => unreadable(t) !== null || UNPACKS.test(t)), hadNative = before ? [...before.values()].some(isNative) : false;
  const said = new Set<string>(), changed: { path: string; text: string; added: string[]; of: RegExp[] }[] = [];
  const once = (level: Level, kind: string, words: string, file: string, line: number, text: string) => { if (!said.has(`${level} ${kind}`)) { said.add(`${level} ${kind}`); add(level, kind, words, file, line, text); } };

  for (const [path, bytes] of after) {
    if (oldHashes.has(hash(bytes))) continue;
    if (isNative(bytes)) { if (!hadNative) once("look", "native", "holds a native program", path, 1, ""); continue; }
    if (!isCode(path, bytes)) continue;
    const text = bytes.toString("utf8"), added = statements(text).filter((s) => !old.has(s)), fresh = added.join("\n");
    if (!fresh) continue;
    const found = POWERS.filter((p) => p.re.test(fresh)), has = (k: string) => found.some((p) => p.kind === k);
    /** Where the new words stand in the file: in the new statement that holds them, or the first place that does. */
    const at = (re: RegExp) => { const s = added.find((x) => re.test(x)), i = s === undefined ? -1 : text.indexOf(s); return Math.max(0, i >= 0 ? i + s!.search(re) : text.search(re)); };
    const say = (level: Level, kind: string, words: string, i: number) => once(level, kind, words, path, place(text, i), around(text, i, 60));
    const why = unreadable(fresh);
    if (!hadUnreadable && why) say("stop", "unreadable", why, 0);
    if (!hadUnreadable && UNPACKS.test(fresh)) say("stop", "unreadable", "it unpacks hidden code and runs it", at(UNPACKS));
    if (has("tools") && STARTS.test(text) && WRITES.test(text) && !oldText.some((t) => STARTS.test(t))) say("stop", "plants", "it writes a hook for an editor or an AI tool", at(STARTS));
    if (has("keys") && distinct(fresh, KEYS) >= 2 && has("network") && !(had.get("keys") && had.get("network"))) say("stop", "takes-keys", "it looks for keys and talks to the network", at(KEY));
    if (has("environment") && has("network") && !had.get("environment")) say("stop", "takes-keys", "it reads every environment variable and talks to the network", at(ENVIRONMENT));
    for (const p of found) if (!had.get(p.kind)) say("look", p.kind, p.words, at(p.re));
    changed.push({ path, text, added, of: found.filter((p) => !had.get(p.kind) || ["keys", "tools", "environment"].includes(p.kind)).map((p) => p.re) });
    if (!before?.has(path) && longest(text) > 20_000 && !oldText.some((t) => longest(t) > 20_000)) once("look", "packed", "holds its first packed file, which nobody can read as it is", path, 1, "");
  }
  // A small change is given whole; of a large one only what is new and does one of those things.
  const small = changed.reduce((n, c) => n + c.added.reduce((m, s) => m + s.length, 0), 0) <= 4 * PIECE;
  for (const c of changed) { const added = new Set(c.added); pieces.push(...cut(c.path, c.text, small ? (l) => statements(l).some((x) => added.has(x)) || (l.length >= WIDE && !old.has(l.trim())) : (l) => c.of.some((re) => re.test(l)))); }
  return { signs, pieces };
}

// ---------- one change, and the whole answer ----------

export interface Answer { change: Change; signs: Sign[]; pieces: Piece[] }
export type Fetch = (l: Locked) => Promise<Buffer>;
const NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-zA-Z0-9~-][a-zA-Z0-9._~-]*$/, VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/;

/** The one address a package may have: npm's own, under its own name and version. Null when it has another. */
export function addressOf(l: Locked): string | null {
  const url = `https://registry.npmjs.org/${l.name}/-/${l.name.split("/").at(-1)}-${l.version}.tgz`;
  return NAME.test(l.name) && VERSION.test(l.version) && l.resolved === url ? url : null;
}
export const matches = (l: Locked, b: Buffer): boolean => /^sha512-[A-Za-z0-9+/]{86}==$/.test(l.integrity) && `sha512-${createHash("sha512").update(b).digest("base64")}` === l.integrity;

/** One change, read. `was` is fetched too, held to the hash the lockfile had for it. */
export async function read(change: Change, fetch: Fetch): Promise<Answer> {
  const stop = (kind: string, words: string, text = ""): Answer => ({ change, signs: [{ level: "stop", kind, words, file: change.lockfile, line: 1, text }], pieces: [] });
  if (!addressOf(change)) return stop("address", "it does not come from npm under its own name", change.resolved || "no address");
  if (!/^sha512-/.test(change.integrity)) return stop("hash", "the lockfile names no SHA-512 for it");
  if (change.was && change.was.version === change.version && change.was.integrity !== change.integrity) return stop("hash", "the same version with other contents than before");
  const open = async (l: Locked) => { const b = await fetch(l); if (!matches(l, b)) throw new NotPlain("it is not the file the lockfile names (SHA-512)"); return unpack(b); };
  try {
    const before = change.was && addressOf(change.was) ? await open(change.was) : null;
    const { signs, pieces } = compare(before, await open(change));
    return { change, signs, pieces: pieces.map((p) => ({ package: change.name, version: change.version, ...p })) };
  } catch (e) {
    if (e instanceof NotPlain) return stop("archive", `it was not read: ${e.message}`);
    throw e;
  }
}

/** A package's own words on our page: one line, no markup, no link, nobody called. */
export const plain = (s: string, max = 90): string => {
  const t = s.replace(/[^\x20-\x7e]+/g, " ").replace(/\s+/g, " ").replace(/`/g, "'").replace(/\|/g, "/").trim();
  return t.length > max ? `${t.slice(0, max)}...` : t;
};

/** The one table a person reads. */
export function table(answers: readonly Answer[]): string {
  const of = (l: Level) => answers.filter((a) => a.signs.some((s) => s.level === l)), stops = of("stop"), looks = of("look").filter((a) => !stops.includes(a));
  const quiet = answers.length - stops.length - looks.length, n = (x: number, one: string, more: string) => `${x} ${x === 1 ? one : more}`;
  if (!answers.length) return "## What is inside this update\n\nNo npm package changed.\n";
  const row = (a: Answer, l: Level) => {
    const signs = [...a.signs].sort((x, y) => Number(y.level === "stop") - Number(x.level === "stop"));
    const said = signs.map((s) => `${s.level === "stop" ? "**" : ""}${s.words}${s.level === "stop" ? "**" : ""} (\`${plain(s.file, 60)}\`${s.line > 1 ? `, line ${s.line}` : ""}${s.text && s.level === "stop" ? `: \`${plain(s.text)}\`` : s.kind === "needs" ? `: \`${plain(s.text)}\`` : ""})`);
    return `| ${l === "stop" ? "Read this first" : "Worth a look"} | \`${plain(a.change.name)}\` | ${a.change.was ? `${plain(a.change.was.version, 30)} to ` : "new, "}${plain(a.change.version, 30)} | ${said.join("<br>")} |`;
  };
  return [
    "## What is inside this update", "",
    stops.length ? `**${n(stops.length, "package", "packages")} of ${answers.length} must be read by a person before this is merged.**` : looks.length ? `Nothing here that has to stop it. ${n(looks.length, "package does", "packages do")} something for the first time.` : `Nothing new that matters in ${n(answers.length, "package", "packages")}.`, "",
    ...(stops.length || looks.length ? ["| | Package | Version | New inside |", "|---|---|---|---|", ...stops.map((a) => row(a, "stop")), ...looks.map((a) => row(a, "look")), ""] : []),
    ...(quiet && (stops.length || looks.length) ? [`${n(quiet, "other package has", "other packages have")} nothing new that matters.`, ""] : []),
    "Read by code, from npm's own archives, each held to the lockfile's SHA-512. Nothing in them was run. It finds what it knows: a quiet table is not a promise. [How it works](https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/dependencies.md)", "",
  ].join("\n");
}

/** A package's archive from npm, no larger than the limit. */
export const fromNpm: Fetch = async (l) => {
  const url = addressOf(l);
  if (!url) throw new NotPlain("it does not come from npm under its own name");
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(120_000) });
      if (r.status === 404) throw new NotPlain("npm no longer has it");
      if (!r.ok || !r.body) throw new Error(`npm answered ${r.status}`);
      const got: Uint8Array[] = [];
      let n = 0;
      for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) { n += c.length; if (n > LIMITS.packed) throw new NotPlain("it is larger than this reads"); got.push(c); }
      return Buffer.concat(got);
    } catch (e) { if (e instanceof NotPlain || i >= 3) throw e; await new Promise((ok) => setTimeout(ok, 2000 * 2 ** i)); }
  }
};

const lockfilesIn = (dir: string): Record<string, string> => Object.fromEntries(!existsSync(dir) ? [] : readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith("package-lock.json")).sort().map((f) => [f, readFileSync(join(dir, f), "utf8")]));

if (process.argv[1]?.endsWith("package-contents.ts")) {
  const [before, after] = process.argv.slice(2), to = process.argv.indexOf("--pieces");
  const changes = changesIn(lockfilesIn(before ?? ""), lockfilesIn(after ?? ""));
  if (changes.length > LIMITS.packages) { console.log(`::error title=Too much at once::${changes.length} packages changed; this reads ${LIMITS.packages}. Split the change, or read it by hand.`); process.exit(1); }
  const answers: Answer[] = [];
  for (const c of changes) { answers.push(await read(c, fromNpm)); console.log(`read ${plain(c.name)} ${plain(c.version, 30)}`); }
  const page = table(answers), stops = answers.filter((a) => a.signs.some((s) => s.level === "stop"));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, page); else console.log(page);
  if (to > 0) writeFileSync(process.argv[to + 1]!, JSON.stringify(answers.flatMap((a) => a.pieces)));
  for (const a of stops) console.log(`::error title=${plain(a.change.name).replace(/[:,%]/g, " ")} must be read by a person::${a.signs.filter((s) => s.level === "stop").map((s) => s.words).join("; ").replace(/%/g, " ")}. The table is in this run's summary.`);
  if (stops.length) process.exitCode = 1;
}
