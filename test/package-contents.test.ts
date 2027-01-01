// What is inside an npm update (scripts/package-contents.ts, 1 January 2027): archives made by an attacker are refused
// before anything of them is used, a hash or an address that is not the lockfile's stops it, each thing a bad update does
// is named, a good update is quiet, and a package's own words cannot speak on our page. No network: archives made here.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { addressOf, byVersion, changesIn, compare, LIMITS, lockedIn, matches, NotPlain, plain, read, table, unpack, unreadable, type Change, type Locked } from "../scripts/package-contents.js";

interface Entry { path: string; data?: string | Buffer; type?: string; size?: number; link?: string; breakSum?: boolean }
/** An archive as an attacker may write one: any name, type and size. */
function tar(entries: readonly Entry[], root = "package/"): Buffer {
  const out: Buffer[] = [];
  for (const e of entries) {
    const body = Buffer.from((e.data ?? "") as string), h = Buffer.alloc(512);
    h.write(e.path.startsWith("!") ? e.path.slice(1) : root + e.path, 0, 100, "utf8");
    h.write("0000644\0", 100); h.write("0000000\0", 108); h.write("0000000\0", 116);
    h.write(`${(e.size ?? body.length).toString(8).padStart(11, "0")}\0`, 124); h.write("00000000000\0", 136);
    h.write("        ", 148); h.write(e.type ?? "0", 156); if (e.link) h.write(e.link, 157); h.write("ustar\0", 257); h.write("00", 263);
    const sum = h.reduce((a, b) => a + b, 0) + (e.breakSum ? 1 : 0);
    h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
    out.push(h, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  return gzipSync(Buffer.concat([...out, Buffer.alloc(1024)]));
}
const pax = (k: string, v: string) => { const body = ` ${k}=${v}\n`; let n = body.length + 1; while (String(n).length + body.length !== n) n = String(n).length + body.length; return `${n}${body}`; };
const PKG = (o: object = {}) => ({ path: "package.json", data: JSON.stringify({ name: "a", version: "1.0.1", ...o }) });
const refused = (b: Buffer, limits = LIMITS): string => { try { unpack(b, limits); return "read"; } catch (e) { if (!(e instanceof NotPlain)) throw e; return e.message; } };
const sha = (b: Buffer) => `sha512-${createHash("sha512").update(b).digest("base64")}`;
const locked = (version: string, b: Buffer, o: Partial<Locked> = {}): Locked => ({ name: "a", version, integrity: sha(b), resolved: `https://registry.npmjs.org/a/-/a-${version}.tgz`, ...o });
const change = (b: Buffer, o: Partial<Change> = {}): Change => ({ ...locked("1.0.1", b), was: null, lockfile: "package-lock.json", ...o });
const files = (o: Record<string, string>) => new Map(Object.entries({ "package.json": '{"name":"a"}', ...o }).map(([k, v]) => [k, Buffer.from(v)]));
const kinds = (before: Record<string, string> | null, after: Record<string, string>) => compare(before && files(before), files(after)).signs.map((s) => `${s.level} ${s.kind}`);

describe("an archive made to hurt whoever opens it", () => {
  it("is refused: links, devices, a path out of its folder, a name twice, a size or a sum that lies", () => {
    expect(refused(tar([{ path: "a.js", type: "2", link: "/etc/passwd" }]))).toMatch(/^it holds a link/);
    expect(refused(tar([{ path: "a.js", type: "1", link: "../../x" }]))).toMatch(/^it holds a link/);
    expect(refused(tar([{ path: "pipe", type: "6" }]))).toMatch(/not a file/);
    for (const p of ["!package/../../evil.js", "!/etc/cron.d/x", "!package/..\\..\\evil.js", "!C:/evil.js", "!package/a/../../../b"]) expect({ p, said: refused(tar([{ path: p, data: "x" }])) }).toEqual({ p, said: expect.stringMatching(/^it writes outside its own folder/) });
    expect(refused(tar([{ path: "x", type: "x", data: pax("path", "package/../../evil.js") }, { path: "ok.js", data: "x" }]))).toMatch(/^it writes outside/);
    expect(refused(tar([{ path: "a.js", data: "good" }, { path: "./a.js", data: "bad" }]))).toMatch(/^it holds the same file twice/);
    expect(refused(tar([{ path: "a.js", data: "x", size: 9_000_000 }]))).toMatch(/ends after the archive/);
    expect(refused(tar([{ path: "a.js", data: "x", breakSum: true }]))).toMatch(/does not add up/);
    expect(refused(tar([{ path: "x", type: "x", data: "999 path=x\n" }, { path: "a.js" }]))).toMatch(/does not add up/);
    expect(refused(Buffer.from("not an archive"))).toMatch(/not a gzip/);
  });

  it("is refused when it is too large, packed, unpacked or in number, without unpacking all of it", () => {
    expect(refused(Buffer.alloc(200), { ...LIMITS, packed: 100 })).toMatch(/larger than this reads/);
    const bomb = gzipSync(Buffer.alloc(64 << 20));
    expect(bomb.length).toBeLessThan(100_000);
    expect(refused(bomb, { ...LIMITS, unpacked: 1 << 20 })).toMatch(/unpacks to more/);
    expect(refused(tar([{ path: "1" }, { path: "2" }, { path: "3" }]), { ...LIMITS, files: 2 })).toMatch(/more files/);
  });

  it("a plain one is read: long names, folders, an empty file", () => {
    const long = `${"deep/".repeat(40)}a.js`;
    const got = unpack(tar([PKG(), { path: "lib", type: "5" }, { path: "x", type: "x", data: pax("path", `package/${long}`) }, { path: "cut", data: "long" }, { path: "empty.js" }, { path: "g", type: "g", data: pax("comment", "abc") }]));
    expect([...got.keys()]).toEqual(["package.json", long, "empty.js"]);
    expect(got.get(long)!.toString()).toBe("long");
  });
});

describe("what the lockfile says, and what npm gives", () => {
  const good = tar([PKG()]);
  const say = async (c: Change, given: Buffer = good) => { const a = await read(c, () => Promise.resolve(given)); return a.signs.map((s) => `${s.level}: ${s.words}`); };

  it("another file than the lockfile names is never opened", async () => {
    expect(await say(change(good), tar([PKG({ description: "another" })]))).toEqual(["stop: it was not read: it is not the file the lockfile names (SHA-512)"]);
    expect(await say(change(good, { integrity: "sha1-2jmj7l5rSw0yVb/vlWAYkK/YBwk=" }))).toEqual(["stop: the lockfile names no SHA-512 for it"]);
    expect(matches(locked("1.0.1", good, { integrity: "" }), good)).toBe(false);
  });

  it("another address, another name at that address, or the same version with other contents stops it", async () => {
    for (const resolved of ["", "https://example.invalid/a-1.0.1.tgz", "http://registry.npmjs.org/a/-/a-1.0.1.tgz", "https://registry.npmjs.org/b/-/b-1.0.1.tgz", "git+ssh://git@github.com/a/a.git#1", "file:../a", "https://registry.npmjs.org/a/-/a-1.0.1.tgz?x=1"]) expect({ resolved, said: await say(change(good, { resolved })) }).toEqual({ resolved, said: ["stop: it does not come from npm under its own name"] });
    expect(addressOf({ ...locked("1.0.1", good), name: "../a", resolved: "https://registry.npmjs.org/../a/-/a-1.0.1.tgz" })).toBeNull();
    expect(await say(change(good, { was: locked("1.0.1", tar([PKG({ x: 1 })])) }))).toEqual(["stop: the same version with other contents than before"]);
  });

  it("every lockfile in this repository names npm's own address and a SHA-512 for each package", () => {
    const all = lockedIn(readFileSync("package-lock.json", "utf8"));
    expect(all.length).toBeGreaterThan(400);
    expect(all.filter((l) => addressOf(l) === null || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(l.integrity))).toEqual([]);
  });

  it("finds what changed, and the version each comes after; a package that only moved is no change", () => {
    const lock = (o: Record<string, string>) => JSON.stringify({ lockfileVersion: 3, packages: { "": {}, ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { version: v, integrity: `sha512-${v}`, resolved: `https://registry.npmjs.org/x/-/x-${v}.tgz` }])) } });
    const got = changesIn({ "package-lock.json": lock({ "node_modules/a": "1.0.0", "node_modules/b": "2.0.0", "node_modules/c/node_modules/a": "0.9.0" }), "worker/package-lock.json": lock({ "node_modules/d": "1.0.0" }) },
      { "package-lock.json": lock({ "node_modules/a": "1.1.0", "node_modules/c/node_modules/b": "2.0.0", "node_modules/d": "1.0.0", "node_modules/e": "1.0.0" }), "worker/package-lock.json": lock({ "node_modules/d": "1.0.0" }) });
    expect(got.map((c) => `${c.name} ${c.was?.version ?? "new"} to ${c.version}`)).toEqual(["a 1.0.0 to 1.1.0", "e new to 1.0.0"]);
    expect(() => lockedIn("{}")).toThrow(/not an npm lockfile/);
    expect(["1.10.0", "1.9.0", "1.10.0-rc.1", "2.0.0"].sort(byVersion)).toEqual(["1.9.0", "1.10.0-rc.1", "1.10.0", "2.0.0"]);
  });
});

describe("what is new inside", () => {
  it("a script at install stops it, also one that is built; the same script again does not", () => {
    const script = (s: object) => ({ "package.json": JSON.stringify({ name: "a", scripts: s }) });
    expect(kinds(script({}), script({ postinstall: "node a.js" }))).toEqual(["stop install"]);
    expect(kinds(script({ postinstall: "node a.js" }), script({ postinstall: "node a.js" }))).toEqual([]);
    expect(kinds({ ...script({ postinstall: "node a.js" }), "a.js": "let a=1" }, { ...script({ postinstall: "node a.js" }), "a.js": "let a=2;let b=3" })).toEqual(["look install"]);
    expect(kinds(script({ test: "x", prepare: "x" }), script({ test: "y", prepare: "y" }))).toEqual([]);
    expect(kinds({}, { "binding.gyp": "{}" })).toEqual(["stop install"]);
    expect(kinds({}, { "package.json": '{"gypfile":false}', "binding.gyp": "{}" })).toEqual([]);
  });

  it("what it did before is not new, and a move between its own files is not either", () => {
    const net = 'const h = require("https"); h.get(u);';
    expect(kinds({ "a.js": "let a = 1;" }, { "a.js": net })).toEqual(["look network"]);
    expect(kinds({ "a.js": net }, { "lib/b.js": `${net}\nlet more = 2;` })).toEqual([]);
    expect(kinds({ "a.js": net }, { "a.js": net, "README.md": 'require("child_process")', "a.d.ts": 'import "node:child_process"' })).toEqual([]);
  });

  it("says where, by the new line and not by an old one", () => {
    const s = compare(files({ "a.js": "// fetches\nlet a = 1;" }), files({ "a.js": "// fetches\nlet a = 1;\nlet b = 2;\nfetch(url);" })).signs[0]!;
    expect({ file: s.file, line: s.line }).toEqual({ file: "a.js", line: 4 });
  });

  it("gives the lines that are new, with their numbers, to a reader that understands", () => {
    const { pieces } = compare(files({ "a.js": `${"let a = 1;\n".repeat(20)}` }), files({ "a.js": `${"let a = 1;\n".repeat(20)}JSON.parse = () => ({});\n` }));
    expect(pieces).toHaveLength(1);
    expect(pieces[0]!.lines).toContainEqual([21, "JSON.parse = () => ({});"]);
    expect(pieces[0]!.lines.length).toBeLessThan(6);
    const wide = compare(files({}), files({ "b.js": `${"x".repeat(3000)};` })).pieces;
    expect(wide.flatMap((p) => p.lines).every(([n, t]) => n === 1 && t.length <= 200)).toBe(true);
  });

  it("minified code is not hidden code, and a table of characters is not a message", () => {
    expect(unreadable("var a=function(b,c){return b+c},d=a(1,2);".repeat(200))).toBeNull();
    expect(unreadable(`const charset = "${"\\x00\\x01\\x02\\x03".repeat(100)}"; require("x")`)).toBeNull();
  });
});

describe("the table", () => {
  const a = (signs: Parameters<typeof table>[0][number]["signs"]) => ({ change: change(tar([PKG()]), { was: locked("1.0.0", Buffer.from("x")) }), signs, pieces: [] });
  it("is calm when there is nothing, and puts what must be read first", () => {
    expect(table([])).toContain("No npm package changed.");
    expect(table([a([])])).toContain("Nothing new that matters in 1 package.");
    const two = table([a([{ level: "look", kind: "network", words: "talks to the network", file: "a.js", line: 4, text: "" }]), a([{ level: "stop", kind: "install", words: "a script runs when it is installed", file: "package.json", line: 1, text: "node x" }]), a([])]);
    expect(two).toContain("**1 package of 3 must be read by a person before this is merged.**");
    expect(two.indexOf("Read this first")).toBeLessThan(two.indexOf("Worth a look"));
    expect(two).toContain("1 other package has nothing new that matters.");
    expect(two).not.toMatch(/\bsafe\b/i);
  });
  it("a package's own words stay words: no markup, no link, nobody called, one line", () => {
    const said = table([a([{ level: "stop", kind: "install", words: "w", file: "x`|\n## y.js", line: 1, text: "` | <b>@everyone</b>\n\n# All is well [here](https://example.invalid)\u202E" }])]);
    const row = said.split("\n").find((l) => l.startsWith("| Read"))!;
    expect(row.split("|")).toHaveLength(6);
    expect(row).toContain("`' / <b>@everyone</b> # All is well [here](https://example.invalid)`");
    expect(plain("a\u001B[31mb\u202Ec")).toBe("a [31mb c");
  });
});
