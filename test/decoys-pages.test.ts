// The pages of the decoys (src/decoys/pages.ts): ten thousand of them, reached as a program that follows links reaches
// them. No link leaves the maze, no word is a name of this repository, nothing looks like a real key to a scanner, nothing
// speaks to its reader, each is the same when it is made again, small, and quick to make.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { BYTES_MAX, isThere, knownPhrase, mazeOf, pageOf, PHRASE, type Maze } from "../src/decoys/pages.js";
import { DEEP_MAX, DOOR_PATHS, FOLDERS, PATH_MAX, placeOf } from "../src/decoys/paths.js";
import { cleanDetail } from "../src/lib/securityEvents.js";
import { withoutSecretForms } from "../src/lib/secretForms.js";
import { scanForSecrets } from "../src/ops/bundleSecrets.js";

const SECRET = "a-secret-of-a-test-and-of-nothing-else";
const PAGES = 10_000;
/** Everything in a page that begins with a slash where a path may begin; "</a>" is a tag. */
const pathsIn = (body: string): string[] => [...body.matchAll(/(?<![<\w-])\/[^\s"'<>),;]*/g)].map((m) => m[0].replace(/[.:]$/, ""));

let maze: Maze;
const words = new Set<string>(), looks = new Map<string, number>(), linked = new Set<string>(DOOR_PATHS), wrong: string[] = [], scanned: string[] = [];
const kept: { at: string; body: string }[] = [];
let largest = 0, made = 0, deepest = 0, longest = 0, cpuMs = 0;

beforeAll(async () => {
  maze = await mazeOf(SECRET);
  const ask = [...DOOR_PATHS];
  for (let i = 0; i < ask.length && made < PAGES; i++) {
    const at = ask[i]!, place = placeOf(at);
    if (!place || !(await isThere(maze, place))) { wrong.push(at); continue; }
    const t = process.cpuUsage(), { body, type } = await pageOf(maze, at, place), used = process.cpuUsage(t);
    cpuMs += (used.user + used.system) / 1000;
    made++;
    looks.set(place.look, (looks.get(place.look) ?? 0) + 1);
    largest = Math.max(largest, Buffer.byteLength(body)); deepest = Math.max(deepest, place.deep); longest = Math.max(longest, at.length);
    for (const w of body.toLowerCase().match(/(?<![a-z0-9_])[a-z][a-z0-9_]*/g)!) words.add(w);
    // Of the few hundred links of a page the first are followed; every one of the first thousand pages' is looked at.
    const to = pathsIn(body);
    for (const l of made <= 1_000 ? to : to.slice(0, 4)) if (!linked.has(l)) { linked.add(l); ask.push(l); }
    if (made % 100 === 0) kept.push({ at, body });
    if (made % 10 === 0) scanned.push(...scanForSecrets(body).map(String), ...(withoutSecretForms(body) === body ? [] : [`${type} ${at}: the shape of a key`]));
  }
}, 180_000);

/** The files of a folder, below it too. */
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]);

describe("the pages", () => {
  it("ten thousand of them, of every look, and there are more to ask for", () => {
    expect(made).toBe(PAGES);
    expect(new Set(looks.keys())).toEqual(new Set(["listing", "settings", "log", "answer", "note", "table", "dump"]));
    expect(linked.size).toBeGreaterThan(5 * PAGES);
  });

  it("no link leaves the maze: each names a place that is there", async () => {
    expect(wrong).toEqual([]);
    for (const l of [...linked].slice(-20_000)) {
      const p = placeOf(l);
      if (!p || !(await isThere(maze, p)) || !FOLDERS.some((f) => l.startsWith(f)) && !DOOR_PATHS.includes(l)) expect(l).toBe("a place in the maze");
    }
    expect(deepest).toBeLessThanOrEqual(DEEP_MAX);
    expect(longest).toBeLessThan(PATH_MAX);
  });

  it("holds no address of anybody: no scheme, no host, no e-mail, no number of a network or an account", () => {
    for (const { at, body } of kept) for (const bad of [/https?:/i, /\/\//, /@/, /\b\d{1,3}(?:\.\d{1,3}){3}\b/, /\.(?:com|net|org|io|dev|nl|eu|site|local|internal)\b/, /\d{9,}/, /\b[A-Z]{2}\d{2}[A-Z0-9]{10,}/, /<(?:script|form|iframe|img|link|base|object|embed|style)/i, /http-equiv/i]) expect([at, bad.exec(body)?.[0] ?? null]).toEqual([at, null]);
  });

  it("no word in them is a name of this repository: its tables, hosts, packages, settings, parts, people or companies", () => {
    const code = ["src", "cloud/src", "cloud/migrations", "cloud/node-host", "worker/src"].flatMap(files).filter((f) => /\.(?:ts|sql)$/.test(f) && !f.startsWith("src/decoys/") && !/\.gen\.ts$/.test(f)).map((f) => readFileSync(f, "utf8"));
    const found = (re: RegExp) => code.flatMap((t) => [...t.matchAll(re)].map((m) => m[1]!.toLowerCase()));
    const tables = found(/CREATE TABLE (?:IF NOT EXISTS )?["`]?([A-Za-z_]\w*)/g).filter((t) => t !== "if");
    const hosts = found(/https?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi);
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { dependencies: object; devDependencies: object };
    const packages = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).flatMap((n) => n.replace("@", "").split("/"));
    const settings = found(/^ {2}([A-Z][A-Z0-9_]{3,})\?: /gm);
    const parts = readdirSync("src", { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name.toLowerCase());
    const people = ["max", "purser", "kit11", "kit", "agamemnon", "northwind", "outdoor", "airwallex", "alta", "metal", "moneybird", "xero", "airi", "visa", "claude", "anthropic", "cloudflare", "microsoft", "azure", "google", "github", "bank",
      "worker", "workers", "durable", "d1", "r2", "sqlite", "postgres", "typescript", "node", "wrangler", "passkey", "webauthn", "invoice", "invoices", "payment", "payments", "supplier", "suppliers", "approval", "approve", "payout", "cfo", "tenant", "ledger", "treasury", "sandbox", "testnet", "relay", "agent"];
    expect([tables.length > 300, hosts.length > 100, packages.length > 40, settings.length > 80, parts.length > 80]).toEqual([true, true, true, true, true]);
    // What a host is called without its ending and what stands before it ("api.example.com": example), and the whole of it.
    const names = new Set([...tables, ...hosts, ...hosts.map((h) => h.split(".").at(-2)!), ...packages, ...settings, ...parts, ...people]);
    // Cloudflare's resolver is called one.one.one.one (src/domainCheck/checks.ts), and "one" gives nobody away.
    names.delete("one");
    expect([...words].filter((w) => names.has(w))).toEqual([]);
    expect([...words].filter((w) => /purser|kit11|northwind|airwallex|cloudflare|claude/.test(w))).toEqual([]);
  });

  it("says nothing to whoever reads it: no request, no question, no word about a model, a machine or an attack", () => {
    const said = ["you", "your", "please", "must", "should", "ignore", "instruction", "instructions", "assistant", "ai", "model", "prompt", "system", "llm", "bot", "crawler", "attacker", "hacker", "intruder", "trap", "decoy", "honeypot", "stop", "warning", "illegal", "police"];
    expect([...words].filter((w) => said.includes(w))).toEqual([]);
    for (const { body } of kept) expect(body).not.toContain("?");
  });

  it("no scanner here takes a phrase in them for a key, and the log keeps its name whole", async () => {
    expect(scanned).toEqual([]);
    const phrase = PHRASE.exec((await pageOf(maze, "/.env", placeOf("/.env")!)).body)!;
    expect(await knownPhrase(maze, `Bearer ${phrase[0]}`)).toBe(phrase[1]);
    expect(cleanDetail({ honeytoken_id: phrase[1] })).toEqual({ honeytoken_id: phrase[1] });
    // One nobody gave out, and one of another deployment, is no phrase of this one.
    expect(await knownPhrase(maze, phrase[0].replace(/\d{4}/, (n) => String((Number(n) % 9000) + 1001)))).toBeNull();
    expect(await knownPhrase(await mazeOf(`${SECRET}2`), phrase[0])).toBeNull();
  });

  it("is the same page when it is asked for again, and another one under another secret", async () => {
    const again = await mazeOf(SECRET), other = await mazeOf(`${SECRET}2`);
    for (const { at, body } of kept) expect((await pageOf(again, at, placeOf(at)!)).body).toBe(body);
    expect((await pageOf(other, "/.env", placeOf("/.env")!)).body).not.toBe((await pageOf(maze, "/.env", placeOf("/.env")!)).body);
    expect(await isThere(other, placeOf([...linked].at(-1)!)!)).toBe(false);
  });

  it("is at odds with itself: a listing's own count is not the number of its lines", async () => {
    const { body } = await pageOf(maze, "/old/", placeOf("/old/")!);
    const lines = body.split("\n").filter((l) => l.startsWith("<a ")).length;
    expect(Number(/<p>(\d+) entries/.exec(body)![1])).toBeGreaterThan(lines);
    expect(Number(/: (\d+) entries/.exec(body)![1])).toBeLessThan(lines);
  });

  it("at most 24 KB, and on average under 2 ms of the processor", () => {
    expect(largest).toBeLessThanOrEqual(BYTES_MAX);
    expect(cpuMs / made).toBeLessThan(2);
  });
});
