import { randomBytes } from "node:crypto";
// "Your key", the page and what stands behind it (appliance/workstation/src/key/{facts,desk,open,screen,host,away}.ts,
// ui/your-key.js, the units). Refusals first: what was not read is never guessed, a locked vault stays locked, a cancelled
// question can not be repeated at once, nobody but the owner is answered, and nothing starts when a key comes back.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { OPEN, pause } from "../appliance/workstation/src/agentControl.js";
import { awayState } from "../appliance/workstation/src/key/away.js";
import { IDLE_MS, readRecord, signer, vaultHolder, yourKeyCalls, type Exec, type YourKeyDeps } from "../appliance/workstation/src/key/desk.js";
import { diskFacts, emptyRecord, FlowId, loginGuard, NOT_READ, PAPER_AT_START, yourKeyView, type KeyRecord, type YourKeyInput } from "../appliance/workstation/src/key/facts.js";
import { desktopOpen, fileHost, matchKept, mayAsk, settingUp, takeTurn, xkbEnv } from "../appliance/workstation/src/key/host.js";
import { answer, OpenRequest, signedWords } from "../appliance/workstation/src/key/open.js";
import { socketScreen } from "../appliance/workstation/src/key/screen.js";
import { make, openDeep, sealDeep } from "../appliance/workstation/src/key/vaultKey.js";
import { ACTIONS } from "../appliance/workstation/src/actions.js";
import { CTAPHID, ctaphidPackets, getInfoExchange, type KeyInfo } from "../appliance/workstation/src/purserKey.js";
import { passwordVault } from "../appliance/workstation/src/passwords/vault.js";
import { PROGRAMS } from "../appliance/workstation/scripts/bundle.js";

const WS = join(import.meta.dirname, "../appliance/workstation"), R = (f: string) => readFileSync(join(WS, "rootfs", f), "utf8");
const tmp = mkdtempSync(join(tmpdir(), "purser-your-key-")); afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0; const dir = () => { const d = join(tmp, String(n++)); mkdirSync(d); return d; };
const NOW = new Date("2026-12-24T10:00:00Z");
const info = (o: Partial<KeyInfo> = {}) => ({ aaguid: "00000000-0000-0000-0000-000000000000", versions: ["FIDO_2_0", "FIDO_2_1"], extensions: ["hmac-secret"], options: { rk: true, clientPin: true }, algorithms: [{ alg: -7 }, { alg: -8 }], ...o }) as unknown as KeyInfo;
const disk = (at = NOW) => JSON.stringify({ v: 1, at: at.toISOString(), devices: [{ dev: "/dev/x", list: "SLOT TYPE\n   0 password\n   1 recovery\n", tokens: [] }] });

describe("the page says only what was read now", () => {
  const nothing: YourKeyInput = { now: NOW, keys: null, loginKeys: null, disk: null, record: null };
  it("nothing read: every line says so, no button to press, no next step", () => {
    const v = yourKeyView(nothing);
    expect(v.steps.map((s) => [s.state, s.say, s.button])).toEqual(v.steps.map(() => ["unknown", NOT_READ, null])); expect(v).toMatchObject({ plugged: null, next: null, sound: null, used: NOT_READ, spare: { state: "unknown" } });
  });
  it("a slot list older than two minutes, from the future, garbled or of two disks is not used", () => {
    expect(diskFacts(disk(), NOW)).toEqual({ keys: 0, paper: 1, password: 1, chipPin: false });
    for (const t of [null, "{", disk(new Date(+NOW - 121_000)), disk(new Date(+NOW + 60_000)), disk().replace("recovery", "surprise"), disk().replace("SLOT", "SLOTS")]) expect(diskFacts(t, NOW)).toBeNull();
    const two = JSON.parse(disk()); two.devices.push(two.devices[0]); expect(diskFacts(JSON.stringify(two), NOW)).toBeNull();
  });
  it("a record of someone else, or one that does not parse, is not read; no record is a first day", () => {
    expect(readRecord(() => JSON.stringify(emptyRecord("other")), "owner")).toMatchObject({ owner: "owner", vault: null }); expect(readRecord(() => "{", "owner")).toBeNull(); expect(readRecord(() => null, "owner")).toEqual(emptyRecord("owner"));
  });
  it("one login key is not called safe, and Purser's own firmware is told apart from a login key", () => {
    const v = yourKeyView({ now: NOW, keys: [{ name: "Solo 2", info: info({ aaguid: "b7e32be4-9f7b-4120-affa-7eb8bafd3f2a", extensions: ["purser"], purserFirmware: true }) }], loginKeys: 1, disk: diskFacts(disk(), NOW), record: emptyRecord("owner") });
    expect(v.spare).toMatchObject({ state: "wait" }); expect(v.plugged![0]).toMatchObject({ ok: false }); expect(v.plugged![0]!.say).toMatch(/can sign approvals, but it can not sign you in/);
  });
  it("the guard: one key needs the paper; the same key twice is one key", () => {
    expect(loginGuard({ enrolledBefore: 0, newKeys: 1, distinct: true, paperTyped: false }).ok).toBe(false); expect(loginGuard({ enrolledBefore: 1, newKeys: 1, distinct: false, paperTyped: true }).ok).toBe(false);
    expect(loginGuard({ enrolledBefore: 0, newKeys: 2, distinct: true, paperTyped: false }).ok && loginGuard({ enrolledBefore: 0, newKeys: 1, distinct: true, paperTyped: true }).ok).toBe(true);
  });
});

describe("the passwords' key in the desk's memory", () => {
  const world = (rec: KeyRecord | null) => {
    const d = dir(), keyFile = join(d, "old.key"), s = { now: +NOW, away: null as number | null, locked: false, rec };
    const holder = vaultHolder({ dir: d, keyFile, record: () => s.rec, now: () => s.now, awayAt: () => s.away, screenLocked: () => s.locked });
    return { d, keyFile, s, holder, vault: passwordVault({ dir: d, keyFile, key: holder.key, now: () => new Date(s.now) }) };
  };
  const on = { ...emptyRecord("owner"), vault: { at: NOW.toISOString(), keys: 1, paper: true } } as KeyRecord, K = new Uint8Array(32).fill(7);
  it("the lock of a backup goes back over a key file made here, and that file is kept, not destroyed", () => {
    const w = world(on); w.holder.take(K, "pub"); w.vault.save({ title: "Bank", password: "p" }); writeFileSync(w.keyFile, Buffer.alloc(32, 9));
    expect(w.holder.take(K, "pub", undefined, true)).toBe(true); expect(existsSync(w.keyFile)).toBe(false); expect(readFileSync(`${w.keyFile}.other`)).toEqual(Buffer.alloc(32, 9)); expect(w.vault.list()).toHaveLength(1);
  });
  it("locked: nothing is listed, no new key is made, and an unreadable record counts as locked", () => {
    for (const rec of [on, null]) { const w = world(rec); expect(() => w.vault.list()).toThrow(/Open them with your key/); expect(() => w.vault.save({ title: "x" })).toThrow(); expect(existsSync(w.keyFile)).toBe(false); }
  });
  it("a vault whose key file is gone is never given a fresh key", () => { const w = world(emptyRecord("owner")); writeFileSync(join(w.d, "vault.pqenc"), "sealed"); expect(() => w.vault.list()).toThrow(/with your key/); expect(existsSync(w.keyFile)).toBe(false); });
  it("the first opening moves the vault to the key and takes the old key file away; a wrong key moves nothing", () => {
    const w = world(emptyRecord("owner")); w.vault.save({ title: "Bank", password: "p-1" }); const before = readFileSync(join(w.d, "vault.pqenc"));
    w.s.rec = on; expect(w.holder.take(new Uint8Array(5), "pub")).toBe(false); expect(readFileSync(join(w.d, "vault.pqenc"))).toEqual(before);
    const lock = JSON.stringify(make("a paper").doors); expect(w.holder.take(K, "pub", lock)).toBe(true); expect(readFileSync(join(w.d, "vault-lock.json"), "utf8")).toBe(`${lock}\n`); expect(existsSync(w.keyFile)).toBe(false); expect(w.vault.list().map((e) => e.title)).toEqual(["Bank"]);
    expect(world(on).holder.take(K, "pub")).toBe(true); w.holder.forget(); expect(w.holder.take(new Uint8Array(32).fill(8), "pub")).toBe(false); expect(() => w.vault.list()).toThrow();
  });
  it("closes on a taken key, a locked screen, ten idle minutes and a clock put back", () => {
    for (const f of [(s: { away: number | null }) => { s.away = +NOW + 1; }, (s: { locked: boolean }) => { s.locked = true; }, (s: { now: number }) => { s.now += IDLE_MS + 1; }, (s: { now: number }) => { s.now -= 1; }]) {
      const w = world(on); w.holder.take(K, "pub"); expect(w.vault.list()).toEqual([]); f(w.s as never); expect(() => w.vault.list()).toThrow(/with your key/);
    }
  });
  it("a most secret entry: its secrets are not in the list, the reveal, the code or the export, and it can not be changed closed", () => {
    const w = world(on); w.holder.take(K, "pub"); const keys = make("paper"), e = w.vault.save({ title: "Bank", password: "p-secret-1", notes: "n-secret-2", totp: "JBSWY3DPEHPK3PXP" });
    expect(w.vault.deepen({ id: e.id }, (title, t) => sealDeep(keys.doors.pub, title, t, NOW))).toMatchObject({ deep: true, has: { password: true } });
    expect(() => w.vault.reveal({ id: e.id })).toThrow(/most secret/); expect(w.vault.code({ id: e.id })).toBeNull(); expect(() => w.vault.save({ id: e.id, title: "Bank", password: "x" })).toThrow(/most secret/); expect(() => w.vault.deepen({ id: e.id }, (t) => t)).toThrow();
    expect(JSON.stringify([w.vault.export(), w.vault.list(), w.vault.health()])).not.toMatch(/p-secret-1|n-secret-2/);
    w.vault.undeepen({ id: e.id }, openDeep(keys.secrets, w.vault.sealedOf({ id: e.id })!.title, w.vault.sealedOf({ id: e.id })!.sealed)!); expect(w.vault.reveal({ id: e.id })).toMatchObject({ password: "p-secret-1", notes: "n-secret-2" });
  });
});

describe("what the desktop may ask of the key", () => {
  const deps = (o: { may?: boolean; busy?: boolean; locked?: boolean } = {}) => { const d = dir(), host = fileHost("owner", d), log: string[] = []; return { log, host, d: { unlocked: async () => !o.locked, stillOpen: async () => !o.locked, calm: { may: () => o.may ?? true, cancelled: () => { log.push("cancelled"); }, fine: () => { log.push("fine"); } }, turn: () => (o.busy ? null : () => undefined), host, screen: async () => { log.push("screen"); return { ok: false, why: "cancelled" } as never; } } }; };
  it("nothing else parses: no approval, no payment, no other field", () => {
    for (const b of [null, {}, { op: "approve" }, { op: "pay", amount: 1 }, { op: "vault.open", pin: "1" }, { op: "sign", ns: "payment", name: "x", message: "" }, { op: "vault.secret", title: "x", sealed: "<script>" }]) expect(OpenRequest.safeParse(b).success, JSON.stringify(b)).toBe(false);
  });
  it("a locked vault that is not set up, or a pause after a cancel, never reaches the screen; a cancel is counted", async () => {
    const a = deps(); expect(await answer({ op: "vault.open" }, a.d)).toMatchObject({ ok: false, code: "not_set_up" }); const b = deps({ may: false }); expect(await answer({ op: "sign", ns: "file", name: "x", message: "" }, b.d)).toMatchObject({ code: "wait" }); expect([...a.log, ...b.log]).toEqual([]);
    const s = deps(); expect(await answer({ op: "sign", ns: "file", name: "x", message: "" }, s.d)).toMatchObject({ ok: false, code: "not_set_up" }); expect(s.log).toEqual([]);
    const c = deps(); writeFileSync(c.host.signer.file, "x"); expect(await answer({ op: "sign", ns: "file", name: "x", message: "" }, c.d)).toMatchObject({ ok: false, code: "cancelled" }); expect(c.log).toEqual(["screen", "cancelled"]);
  });
  it("the look is written only by whoever holds the turn, so it can not put an old record back", async () => {
    const look = { ...emptyRecord("owner").look, dark: true }, a = deps({ busy: true }); expect(await answer({ op: "look", look }, a.d)).toMatchObject({ code: "busy" }); expect(a.host.record.read()!.look.dark).toBe(false);
    const b = deps(); expect(await answer({ op: "look", look }, b.d)).toEqual({ ok: true }); expect(b.host.record.read()!.look.dark).toBe(true);
  });
  it("whatever ended a step, the owner is back where they were and nothing typed stays; a living step is left alone", () => {
    const d = dir(), bin = dir(), log = join(bin, "log"), run = () => spawnSync(join(WS, "rootfs/usr/libexec/purser/purser-key-tidy"), [d], { env: { PATH: `${bin}:/usr/bin:/bin` } }).status;
    for (const c of ["chvt", "systemctl"]) writeFileSync(join(bin, c), `#!/bin/sh\necho "${c} $*" >> ${log}\n`, { mode: 0o755 }); writeFileSync(join(bin, "fido2-token"), "#!/bin/sh\n", { mode: 0o755 });
    const left = () => { mkdirSync(join(d, "in-a"), { recursive: true }); writeFileSync(join(d, "in-a/pin"), "x"); writeFileSync(join(d, "from"), "2"); };
    const living = spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)", "purser-key-setup.mjs"]);
    left(); writeFileSync(join(d, "busy"), String(living.pid)); writeFileSync(join(d, "pulled"), ""); expect(run()).toBe(0); expect(existsSync(log)).toBe(false); expect(existsSync(join(d, "in-a"))).toBe(true);
    living.kill(); writeFileSync(join(d, "busy"), String(process.pid)); // a number used again by another program expect(run()).toBe(0); expect(readFileSync(log, "utf8").split("\n").slice(0, 3)).toEqual(["chvt 2", "systemctl stop purser-key-screen.service", "systemctl start --no-block purser-key-away.service"]); expect(readdirSync(d)).toEqual([]);
    for (const u of ["purser-key-setup@.service", "purser-key-open@.service"]) expect(R(`usr/lib/systemd/system/${u}`), u).toMatch(/^ExecStopPost=\/usr\/libexec\/purser\/purser-key-tidy$/m);
  });
  it("the pause grows: 5 seconds, 30, then two minutes", () => {
    expect(mayAsk(null, 0)).toBe(true); for (const [k, s] of [[1, 5], [2, 30], [3, 120], [9, 120]] as const) { expect(mayAsk({ n: k, at: 0 }, s * 1000 - 1), String(k)).toBe(false); expect(mayAsk({ n: k, at: 0 }, s * 1000)).toBe(true); }
  });
  it("one question at a time, until its turn is given back; only the owner's own step keeps agents going", () => {
    const d = dir(), a = takeTurn(d, 11)!; expect(a).not.toBeNull(); expect(takeTurn(d, 12)).toBeNull();
    expect(settingUp(d, () => "/usr/bin/node\0/usr/lib/purser/workstation/purser-key-setup.mjs\0login\0")).toBe(true); expect(settingUp(d, () => "/usr/bin/node\0/usr/lib/purser/workstation/purser-key-setup.mjs\0lost\0")).toBe(false); expect(settingUp(d, () => "/usr/bin/node\0/x/purser-key-open.mjs\x000-1-1000\0")).toBe(false);
    a!(); expect(takeTurn(d, 13)).not.toBeNull(); expect(readdirSync(d)).toEqual(["busy"]); expect(settingUp(dir(), () => "purser-key-setup.mjs\0")).toBe(false);
  });
  it("the bytes are named for what they are, not for what the caller says", () => {
    const commit = Buffer.from(`tree ${"a".repeat(40)}\nauthor x\n\nFix the door\n`); expect(signedWords("git", "harmless", commit)[0]).toBe("A code change (git commit): Fix the door"); expect(signedWords("git", "a commit", Buffer.from("anything"))[0]).toBe("Something from git: without a title");
    expect(signedWords("file", "x.pdf", commit)).toEqual(["A file. The program that asks calls it: x.pdf", expect.stringMatching(/^Its SHA-256: ([0-9a-f]{8} ?){8}$/)]);
  });
  it("files of root: the doors and the signer are 0600 in 0700 folders", () => {
    const d = dir(), h = fileHost("owner", d); mkdirSync(join(d, "etc/security"), { recursive: true }); h.doors.write(make("paper").doors); h.setAside("owner:x"); h.mappings.write("owner:x\n");
    const mode = (f: string) => statSync(join(d, f)).mode & 0o777; expect([mode("var/lib/purser-key/vault"), mode("var/lib/purser-key/vault/owner.json"), mode("var/lib/purser-key/aside"), mode("etc/security/purser-u2f-keys")]).toEqual([0o700, 0o600, 0o700, 0o644]);
  });
  it("no key left means no file: an older pam_u2f refuses everyone when the file is there without their line", () => {
    const d = dir(), h = fileHost("owner", d), f = join(d, "etc/security/purser-u2f-keys"); mkdirSync(join(d, "etc/security"), { recursive: true });
    h.mappings.write("owner:x\n"); expect(existsSync(f)).toBe(true); h.mappings.write("# none\n\n"); expect(existsSync(f)).toBe(false); expect(h.mappings.read()).toBe("");
  });
  it("a layout that is not plainly there sets nothing", () => { expect(xkbEnv('Option "XkbLayout" "us"\nOption "XkbVariant" "intl"')).toBe("XKB_DEFAULT_LAYOUT=us\nXKB_DEFAULT_VARIANT=intl\n"); expect(xkbEnv('Option "XkbLayout" "us\nLD_PRELOAD=x"')).toBe(""); });
});

describe("the key screen's socket", () => {
  const open = async () => { const path = join(dir(), "s"); let c!: ReturnType<typeof connect>; const got: Record<string, unknown>[] = []; const s = await socketScreen({ path, gid: null, look: emptyRecord("x").look, words: null, start: async () => { c = connect(path); c.on("data", (d) => { for (const l of d.toString().split("\n").filter(Boolean)) got.push(JSON.parse(l)); }); } }); return { s, c, got, path }; };
  const until = async (f: () => boolean) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 5)); };
  it("an old answer, a strange one and a second screen are ignored; hidden characters never reach the screen; a gone screen is a cancel", async () => {
    const { s, c, got, path } = await open(), a = s.ask({ kind: "choice", title: "Pay\u202e x\n", say: ["a\u0000b"], primary: "Go" }); await until(() => got.length === 1);
    expect(got[0]).toMatchObject({ id: 1, view: { title: "Pay x", say: ["a b"] } });
    const other = connect(path); other.on("error", () => undefined); other.write('{"id":1,"reply":{"t":"yes"}}\n'); await new Promise((r) => other.once("close", r));
    c.write('{"id":0,"reply":{"t":"yes"}}\n{"id":1,"reply":{"t":"approve"}}\nnot json\n'); let done = false; void a.then(() => { done = true; }); await new Promise((r) => setTimeout(r, 30)); expect(done).toBe(false);
    c.destroy(); expect(await a).toEqual({ t: "cancel" }); expect(await s.ask({ kind: "choice", title: "x", say: [] })).toEqual({ t: "cancel" }); s.close();
  });
  it("cancel during a touch stops the work and waits until it has stopped", async () => {
    const { s, c, got } = await open(); let stopped = false; const r = s.touch({ title: "Touch your key", say: [] }, (sig) => new Promise<string>((ok) => sig.addEventListener("abort", () => { stopped = true; ok("late"); })));
    await until(() => got.length === 1); c.write('{"id":1,"reply":{"t":"cancel"}}\n'); expect(await r).toEqual({ t: "cancel" }); expect(stopped).toBe(true); s.close();
  });
  it("a screen that does not start is an error, never a yes", async () => { await expect(socketScreen({ path: join(dir(), "s"), gid: null, look: emptyRecord("x").look, words: null, start: async () => undefined, waitMs: 20 })).rejects.toThrow(/did not start/); });
});

describe("signing on the desk", () => {
  const exec: Exec = (c, a, input) => { const r = spawnSync(c, a, { input, encoding: "utf8", env: { ...process.env, HOME: home, GIT_CONFIG_GLOBAL: join(home, ".gitconfig") } }); return { status: r.status, stdout: r.stdout }; };
  const home = dir(), key = join(home, "k"); mkdirSync(join(home, "Documents")); const has = spawnSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", key]).status === 0, pub = has ? readFileSync(`${key}.pub`, "utf8").split(" ").slice(0, 2).join(" ") : "x y";
  const s = signer({ home, exec, pub: () => pub, repo: join(home, "none") }), file = join(home, "Documents/a.txt");
  const sign = (k: string, f: string) => spawnSync("ssh-keygen", ["-Y", "sign", "-f", k, "-n", "file"], { input: readFileSync(f), encoding: "utf8" }).stdout;
  it.skipIf(!has)("yours only while the file is unchanged and the key is yours; a bad signature is not kept", () => {
    writeFileSync(file, "one cent"); expect(s.files()[0]).toMatchObject({ name: "a.txt", state: "unsigned" });
    const other = join(home, "k2"); spawnSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", other]); expect(s.keep(file, sign(other, file))).toBe(false); expect(existsSync(`${file}.sig`)).toBe(false);
    expect(s.keep(file, sign(key, file))).toBe(true); expect(s.files()[0]!.state).toBe("yours"); writeFileSync(file, "two cents"); expect(s.files()[0]!.state).toBe("changed");
  });
  it("only a file of Documents or Downloads, by its own name", () => { for (const b of [{ dir: "Documents", name: "../k" }, { dir: ".ssh", name: "id" }, { dir: "Documents", name: ".." }, { dir: "Documents", name: "none" }, null]) expect(s.path(b), JSON.stringify(b)).toBeNull(); });
  it("git goes back exactly to how it was", () => {
    exec("git", ["config", "--global", "gpg.format", "x509"]); const was = readFileSync(join(home, ".gitconfig"), "utf8"); expect(s.setGit(true) && s.gitOn()).toBe(true); expect(s.setGit(true)).toBe(true);
    expect(s.setGit(false)).toBe(true); expect(exec("git", ["config", "--global", "gpg.format"]).stdout.trim()).toBe("x509"); expect(exec("git", ["config", "--global", "commit.gpgsign"]).stdout).toBe(""); expect(was).toContain("x509");
  });
  it("without a signature key of yours there is nothing to switch on", () => { expect(signer({ home, exec, pub: () => null, repo: home }).setGit(true)).toBe(false); });
});

describe("the calls of the page", () => {
  const world = (o: Partial<YourKeyDeps> = {}) => { const started: string[] = [], asked: unknown[] = []; const holder = { waits: () => false, copy: () => null as string | null, on: () => true, isOpen: () => false, forget: () => undefined, sweep: () => undefined, pub: () => null, key: () => null, take: () => false }; return { started, asked, c: yourKeyCalls({ now: () => NOW, look: async () => ({ keys: null, loginKeys: null }), disk: async () => null, record: () => emptyRecord("owner"), desktopLook: () => ({ dark: false, contrast: false, reader: false, scale: 1 }), start: async (u) => { started.push(u); return true; }, ask: async (q) => { asked.push(q); return { ok: true }; }, holder, vault: { deepen: () => { throw new Error("no"); }, sealedOf: () => null, undeepen: () => { throw new Error("no"); } }, sign: signer({ home: tmp, exec: () => ({ status: 1, stdout: "" }), pub: () => null, repo: "/none" }), ...o }) }; };
  it("only the steps of the list start, and the lost-key step not from here", async () => {
    const w = world(); for (const flow of ["lost", "login; reboot", "../x", ""]) expect((await w.c["yourkey.start"]({ flow })).ok).toBe(false); expect(w.started).toEqual([]);
    await w.c["yourkey.start"]({ flow: "disk" }); expect(w.started).toEqual(["purser-key-setup@disk.service"]);
  });
  it("a yes from the key that does not open the passwords is not a yes; a silent key screen opens nothing", async () => {
    expect(await world({ ask: async () => ({ ok: true, key: "AAAA", pub: "x" }) }).c["yourkey.vault_open"](null)).toMatchObject({ ok: false }); expect(await world({ ask: async () => ({ ok: false, code: "unavailable", message: "x" }) as never }).c["yourkey.vault_open"](null)).toMatchObject({ ok: false, code: "no_answer" });
    expect(await world({ ask: async () => { throw new Error("gone"); } }).c["yourkey.vault_open"](null)).toMatchObject({ ok: false, code: "no_answer" });
  });
  it("reading asks the key for nothing", async () => { const w = world(); expect((await w.c["yourkey.read"](null)).ok).toBe(true); expect([...w.asked, ...w.started]).toEqual([]); });
});

describe("the key leaves, the key comes back", () => {
  it("leaving pauses all agents; an owner's own pause and its reason stay", () => {
    expect(awayState(OPEN, NOW)?.global).toMatchObject({ reason: "the security key was taken out" }); expect(awayState(pause(OPEN, "all", "system", "mine", NOW), NOW)).toBeNull();
  });
  it("no rule and no unit acts on a key that comes back", () => {
    const rule = R("usr/lib/udev/rules.d/91-purser-key-away.rules").split("\n").filter((l) => l && !l.startsWith("#")); expect(rule).toEqual(['ACTION=="remove", SUBSYSTEM=="hidraw", ENV{ID_SECURITY_TOKEN}=="1", RUN+="/usr/bin/systemctl start --no-block purser-key-away.service"']);
    expect(readFileSync(join(WS, "bin/purser-key-away.ts"), "utf8")).not.toMatch(/agents\.resume|lift\(/);
  });
});

describe("getInfo from our own firmware", () => {
  /** A key that answers INIT, then refuses standard messages with `error` and answers ours. */
  const exchange = (error: number) => { const seen: number[][] = []; let queue: Buffer[] = []; return { seen, run: () => getInfoExchange({ write: (r) => { const b = r, cid = b.readUInt32BE(0), cmd = b[4]! & 0x7f; seen.push([cmd, b[7]!]); if (cmd === CTAPHID.INIT) { const p = Buffer.alloc(17); b.copy(p, 0, 7, 15); p.writeUInt32BE(5, 8); queue = ctaphidPackets(cid, CTAPHID.INIT, p); } else queue = (cmd === CTAPHID.PURSER ? ctaphidPackets(cid, CTAPHID.PURSER, new Uint8Array([0, 0xa0])) : ctaphidPackets(cid, CTAPHID.ERROR, new Uint8Array([error]))); }, read: () => queue.shift()! }) }; };
  it("asks once more on our own command, only after 'invalid command', and only ever getInfo", () => {
    const a = exchange(0x01); expect(Buffer.from(a.run())).toEqual(Buffer.from([0, 0xa0])); expect(a.seen.slice(1)).toEqual([[CTAPHID.CBOR, 0x04], [CTAPHID.PURSER, 0x04]]);
    const b = exchange(0x7f); expect(() => b.run()).toThrow(); expect(b.seen).toHaveLength(2);
  });
});

describe("wired into the image, in plain words", () => {
  const files = readdirSync(join(WS, "rootfs/usr/lib/systemd/system")).filter((f) => /^(purser-key-(setup|open|away|screen)|autovt@tty5)/.test(f));
  it("the programs are bundled, the door is enabled and the owner's group's only, the steps have no install section", () => {
    for (const p of ["purser-key-setup", "purser-key-open", "purser-key-away", "purser-sign"]) expect(PROGRAMS as readonly string[]).toContain(p);
    expect(readFileSync(join(WS, "Containerfile"), "utf8")).toContain("purser-key-open.socket"); expect(R("usr/lib/systemd/system/purser-key-open.socket")).toMatch(/SocketGroup=purser-desktop\nSocketMode=0660/);
    expect(files).toHaveLength(6); for (const f of files.filter((x) => x.endsWith(".service"))) expect(R(`usr/lib/systemd/system/${f}`), f).not.toMatch(/\[Install\]/);
    expect(R("usr/lib/systemd/system/autovt@tty5.service")).toMatch(/^ExecStart=\/usr\/libexec\/purser\/purser-lost-key$/m); expect(R("usr/lib/systemd/system/purser-key-open@.service")).toMatch(/purser-key-open\.mjs %i/);
  });
  it("the trial ends before the sign-in screen, at each start", () => {
    expect(readFileSync(join(WS, "Containerfile"), "utf8")).toContain("purser-key-trial.service"); expect(PROGRAMS as readonly string[]).toContain("purser-key-trial"); expect(R("usr/lib/systemd/system/purser-key-trial.service")).toMatch(/^Before=display-manager\.service/m);
    const v = yourKeyView({ now: NOW, keys: [], loginKeys: 2, disk: diskFacts(disk(), NOW), record: { ...emptyRecord("owner"), paper: { at: NOW.toISOString(), slot: 1 }, login: { at: NOW.toISOString(), trial: true } } }); expect(v.steps.find((s) => s.id === "keep")).toMatchObject({ button: "Keep it" }); expect(v.next).toBe("keep");
    // A lost key that still opens the disk is said, and is the next step.
    const list = JSON.stringify({ v: 1, at: NOW.toISOString(), devices: [{ dev: "/dev/x", list: "SLOT TYPE\n   0 password\n   1 recovery\n   2 fido2\n", tokens: [] }] }), old = "2026-12-01T00:00:00.000Z", rec = { ...emptyRecord("owner"), paper: { at: old, slot: 1 }, login: { at: old, trial: false }, disk: { at: old }, lost: { at: NOW.toISOString() }, stale: { disk: true, vault: false, sign: false } };
    const l = yourKeyView({ now: NOW, keys: [], loginKeys: 1, disk: diskFacts(list, NOW), record: rec }); expect(l.next).toBe("disk-lost"); expect(l.steps.find((s) => s.id === "disk-lost")).toMatchObject({ flow: "disk-off", state: "off" });
    expect(yourKeyView({ now: NOW, keys: [], loginKeys: 1, disk: diskFacts(list, NOW), record: { ...rec, stale: { disk: false, vault: false, sign: false } } }).steps.some((s) => s.id === "disk-lost")).toBe(false);
  });
  it("the page has no innerHTML, no PIN field and no Terminal; it says it never approves a payment; every call is in the registry", () => {
    const js = readFileSync(join(WS, "ui/your-key.js"), "utf8"); expect(js).not.toMatch(/innerHTML|"input"|password"|terminal/i); expect(js).toMatch(/d\.never/); expect(js).toMatch(/Ctrl and Alt and press F5/);
    for (const m of js.matchAll(/"(?:call\.)?(yourkey\.[a-z_]+)"/g)) expect(ACTIONS.map((a) => a.id), m[1]).toContain(`call.${m[1]}`);
    const words = js + readFileSync(join(WS, "src/key/setup.ts"), "utf8"); expect(words).not.toMatch(/approve (?:a|the|this) payment"/i);
    expect(yourKeyView({ now: NOW, keys: [], loginKeys: 0, disk: null, record: null }).never).toMatch(/never approves a payment/);
  });
  it("the screen: named fields, Esc cancels, no countdown, sound only when switched on", () => {
    const s = R("usr/libexec/purser/purser-key-screen"); expect(s).toMatch(/KEY_Escape/); expect(s).toMatch(/AccessibleProperty\.LABEL/); expect(s).toMatch(/look\.sound === true/); expect(s).not.toMatch(/timeout_add|setInterval|countdown\(/); expect(FlowId.options).toHaveLength(11);
  });
});

describe("after the attack of 24 December", () => {
  it("a locked laptop with the key in it is asked nothing: no signature, no passwords, no three words", async () => {
    const d = dir(), host = fileHost("owner", d), log: string[] = []; writeFileSync(host.signer.file, "x");
    for (const q of [{ op: "sign", ns: "file", name: "x", message: "" }, { op: "vault.open" }, { op: "vault.restore", doors: "{}" }] as const) expect(await answer(q, { unlocked: async () => false, stillOpen: async () => false, calm: { may: () => true, cancelled: () => { log.push("c"); }, fine: () => undefined }, host, screen: async () => { log.push("screen"); throw new Error(); }, turn: () => null })).toMatchObject({ ok: false, code: "locked" });
    expect(log).toEqual([]);
    const say = (id: string, s: string) => async (a: string[]) => (a[0] === "show-user" ? id : s);
    expect(await desktopOpen("owner", say("2\n", "Active=yes\nLockedHint=no\n"))).toBe(true);
    for (const [id, s] of [["2", "Active=yes\nLockedHint=yes"], ["2", "Active=no\nLockedHint=no"], ["2", ""], ["", "Active=yes\nLockedHint=no"], ["2 x", "Active=yes\nLockedHint=no"]] as const) expect(await desktopOpen("owner", say(id, s)), s).toBe(false);
    expect(await desktopOpen("owner", async () => { throw new Error("no loginctl"); })).toBe(false);
    expect(readFileSync(join(WS, "bin/purser-key-setup.ts"), "utf8")).toMatch(/flow\.data !== "lost" && !\(await desktopOpen\(user\)\)\) \{[^}]*process\.exit\(1\)/);
  });
  it("the laptop locks while the question waits: a touch gives no signature, and the question can not come back at once", async () => {
    const d = dir(), host = fileHost("owner", d); writeFileSync(host.signer.file, "x");
    for (const still of [true, false]) {
      const log: string[] = [];
      const r = await answer({ op: "sign", ns: "file", name: "x", message: "" }, { unlocked: async () => true, stillOpen: async () => still, calm: { may: () => true, cancelled: () => { log.push("c"); }, fine: () => { log.push("f"); } }, host, screen: async () => ({ ok: true, v: { signature: "SIG" } }) as never, turn: () => null });
      expect(r.ok).toBe(still); expect(JSON.stringify(r).includes("SIG")).toBe(still); expect(log).toEqual([still ? "f" : "c"]);
    }
    // While the key screen is in front the desktop is not: only the lock is asked then, and what can not be read is locked.
    const say = (s: string) => async (a: string[]) => (a[0] === "show-user" ? "2" : s);
    expect(await desktopOpen("owner", say("Active=no\nLockedHint=no"), false)).toBe(true);
    for (const s of ["Active=no\nLockedHint=yes", ""]) expect(await desktopOpen("owner", say(s), false)).toBe(false);
    expect(readFileSync(join(WS, "bin/purser-key-open.ts"), "utf8")).toContain("stillOpen: () => desktopOpen(user, undefined, false)");
  });
  it("the list of login keys is this laptop's own, in /var, and an older system's list does not count; the first list found is kept", () => {
    const d = dir(), h = fileHost("owner", d), f = join(d, "etc/security/purser-u2f-keys"); mkdirSync(join(d, "etc/security"), { recursive: true });
    writeFileSync(f, "guest:a\nowner:one\n"); expect(h.mappings.kept()).toBeNull(); expect(matchKept(h)).toBe(false); expect(h.mappings.kept()).toBe("owner:one\n");
    writeFileSync(f, "guest:a\nowner:lost\n"); expect(matchKept(h)).toBe(true); expect(readFileSync(f, "utf8")).toBe("guest:a\nowner:one\n");
    h.mappings.write("guest:a\n"); writeFileSync(f, "owner:lost\n"); expect(matchKept(h)).toBe(true); expect(existsSync(f)).toBe(false); expect(statSync(join(d, "var/lib/purser-key/login/owner")).mode & 0o777).toBe(0o600);
    expect(R("usr/lib/systemd/system/purser-key-trial.service")).toMatch(/^Before=display-manager\.service/m); expect(readFileSync(join(WS, "bin/purser-key-trial.ts"), "utf8")).toMatch(/endTrial\(host\)[\s\S]*matchKept\(host\)/);
  });
  const base = { now: NOW, keys: [], loginKeys: 1, disk: diskFacts(disk(), NOW), record: emptyRecord("owner") };
  it("one key and no paper is the first thing on the page; what is not on yet is not called on; agents that could not start again are not said to pause", () => {
    const none = JSON.stringify({ v: 1, at: NOW.toISOString(), devices: [{ dev: "/dev/x", list: "SLOT TYPE\n   0 password\n", tokens: [] }] });
    expect(yourKeyView({ ...base, disk: diskFacts(none, NOW) })).toMatchObject({ next: "paper", warning: expect.stringMatching(/can not get in/) }); expect(yourKeyView(base).warning).toBeNull();
    const r = { ...emptyRecord("owner"), vault: { at: NOW.toISOString(), keys: 1, paper: true } }; const st = (w: boolean) => yourKeyView({ ...base, record: r, vaultWaits: w }).steps.find((s) => s.id === "vault")!; expect(st(true)).toMatchObject({ state: "wait", say: expect.stringMatching(/One more step/) }); expect(st(false).state).toBe("on");
    expect([true, false, null].map((agentsResume) => yourKeyView({ ...base, agentsResume }).away.say.slice(0, 20))).toEqual(["Put it back and noth", "Your agents go on wo", "Could not read wheth"]);
    expect(readFileSync(join(WS, "bin/purser-key-away.ts"), "utf8")).toMatch(/if \(!operator\) \{[^}]*process\.exit\(0\); \}\nconst next/);
  });
  it("the page offers no key for the disk at start, says why, and never makes it the next step; a lost key's way in can still be taken off", () => {
    const v = yourKeyView({ ...base, record: { ...emptyRecord("owner"), paper: { at: NOW.toISOString(), slot: 1 } }, loginKeys: 2 }), s = v.steps.find((x) => x.id === "disk")!;
    expect(s).toMatchObject({ flow: null, button: null, say: expect.stringMatching(/^Not in this version\./) }); expect(v.next).toBe("vault");
    expect(v.steps.some((x) => x.id === "disk-off")).toBe(diskFacts(disk(), NOW)!.keys > 0);
  });
  it("the passwords of another laptop: the copy of their lock is offered only while this laptop has none", () => {
    const d = dir(), keyFile = join(d, "k"), s = { rec: emptyRecord("owner") as KeyRecord | null }, h = vaultHolder({ dir: d, keyFile, record: () => s.rec, now: () => +NOW, awayAt: () => null, screenLocked: () => false }), lock = JSON.stringify(make("p").doors);
    expect(h.copy()).toBeNull(); writeFileSync(join(d, "vault.pqenc"), "x"); writeFileSync(join(d, "vault-lock.json"), "{}"); expect(h.copy()).toBeNull(); writeFileSync(join(d, "vault-lock.json"), lock); expect(h.copy()).toBe(lock);
    // A password was saved here before the backup came back: that key file does not fit, so the way back is still offered, and it is kept.
    writeFileSync(keyFile, randomBytes(32)); expect(h.copy()).toBe(lock); expect(h.on()).toBe(true); s.rec = null; expect(h.copy()).toBeNull();
    // The key file that does open the passwords: nothing came from elsewhere.
    const o = dir(), kf = join(o, "k"), own = vaultHolder({ dir: o, keyFile: kf, record: () => emptyRecord("owner"), now: () => +NOW, awayAt: () => null, screenLocked: () => false }); passwordVault({ dir: o, keyFile: kf, key: own.key, now: () => NOW }).save({ title: "a", password: "b" }); writeFileSync(join(o, "vault-lock.json"), lock);
    expect(own.copy()).toBeNull(); expect(own.on()).toBe(false);
  });
  it("while a backup's lock waits, the page offers that and never a new lock, which would not fit the passwords", async () => {
    const rec = { ...emptyRecord("owner"), paper: { at: NOW.toISOString(), slot: 1 } }, v = yourKeyView({ ...base, record: rec, loginKeys: 2, lockCopy: true });
    expect(v.steps.find((x) => x.id === "vault")).toMatchObject({ flow: null, button: null, say: expect.stringMatching(/Put it back/) }); expect(v.next).toBe("vault");
    const started: string[] = [], gone: string[] = [], h = (copy: string | null) => ({ waits: () => false, copy: () => copy, on: () => true, isOpen: () => false, forget: () => { gone.push("x"); }, sweep: () => undefined, pub: () => null, key: () => null, take: () => false });
    const calls = (copy: string | null) => yourKeyCalls({ start: async (u: string) => { started.push(u); return true; }, holder: h(copy) } as unknown as YourKeyDeps);
    expect(await calls("{}")["yourkey.start"]({ flow: "vault" })).toMatchObject({ ok: false, code: "lock_copy" }); expect(started).toEqual([]);
    // After a new paper key the passwords are closed, so the next opening writes the copy of the lock as it is now.
    await calls(null)["yourkey.start"]({ flow: "paper" }); expect(started).toEqual(["purser-key-setup@paper.service"]); expect(gone).toHaveLength(1);
  });
  it("the paper key is shown as the start wants it, and every text about the start says so", () => {
    expect(R("usr/libexec/purser/purser-key-screen")).toContain('map((x) => x.join("-")).join("-\\n")');
    expect(PAPER_AT_START).toMatch(/small letters and with the dashes/);
    for (const f of ["YOUR-KEY.md", "FIRST-TRY.md"]) expect(readFileSync(join(WS, f), "utf8")).toMatch(/Enter the disk PIN[\s\S]*Type your recovery key or disk password[\s\S]*small letters, with the/);
    const s = readFileSync(join(WS, "../mkosi.extra/usr/share/plymouth/themes/purser/purser.script"), "utf8"), either = s.indexOf('"passphrase or recovery key")) return "panel-either.png"');
    expect(either).toBeGreaterThan(0); expect(either).toBeLessThan(s.indexOf('"recovery key")) return "panel-recovery.png"')); expect(existsSync(join(WS, "../mkosi.extra/usr/share/plymouth/themes/purser/panel-either.png"))).toBe(true);
  });
  it("console 5 always says something, ends a desktop question first, and never cuts off a step of the owner", () => {
    const bin = dir(), log = join(bin, "log"), run = (start: number, code: string) => { writeFileSync(join(bin, "systemctl"), `#!/bin/sh\necho "$*" >> ${log}\ncase "$1" in start) exit ${start};; show) echo ${code};; esac\n`, { mode: 0o755 }); rmSync(log, { force: true }); return spawnSync(join(WS, "rootfs/usr/libexec/purser/purser-lost-key"), [], { encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin` } }); };
    expect(run(0, "0").stdout).toMatch(/One moment\.\.\.[\s\S]*has ended/); expect(run(1, "75").stdout).toMatch(/Another step[\s\S]*F8[\s\S]*Esc[\s\S]*files are safe/); expect(run(1, "1").stdout).toMatch(/did not work\. Nothing was changed[\s\S]*Restart/);
    const calls = readFileSync(log, "utf8"); expect(calls).toMatch(/^stop purser-key-open@\*\.service\nstart purser-key-setup@lost\.service\n/); expect(calls).not.toMatch(/stop purser-key-setup/);
    const u = R("usr/lib/systemd/system/autovt@tty5.service"); expect(u).toMatch(/^StandardOutput=tty$/m); expect(u).toMatch(/^TTYPath=\/dev\/tty5$/m); expect(u).toMatch(/^StandardInput=null$/m);
  });
  it("the way back stands at the sign-in screen, the lock screen and the page, with and without Fn", () => {
    for (const t of [R("etc/dconf/db/gdm.d/20-purser-lost-key"), R("usr/share/gnome-shell/extensions/purser@purser.os/lockscreen.js"), readFileSync(join(WS, "ui/your-key.js"), "utf8"), readFileSync(join(WS, "YOUR-KEY.md"), "utf8")]) expect(t).toMatch(/[Hh]old Ctrl and Alt and press F5\. If nothing happens, hold Fn too\./);
  });
  it("a key of any maker belongs to the key screen, not to the desktop", () => { expect(R("usr/lib/udev/rules.d/72-purser-security-keys.rules")).toMatch(/^SUBSYSTEM=="hidraw", ENV\{ID_SECURITY_TOKEN\}=="1", GROUP="purser-vaultui", MODE="0660", TAG-="uaccess"$/m); });
});
