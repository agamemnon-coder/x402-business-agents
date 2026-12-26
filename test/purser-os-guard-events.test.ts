// P06-030: the guard's events are kept on the laptop, each line naming the one before it, and leave it only when the
// owner chose where to. Refusals first: a line changed, cut out or put in shows; without the owner's file nothing is
// sent and nothing is even read; a choice that does not read, or a collector that refuses, sends or skips nothing.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { emptyState, KINDS, STATE } from "../appliance/shell/src/guard.js";
import { checkSeal, eventsView, keepSealed, SEALS, type SealTpm, tpmSeal } from "../appliance/shell/src/eventSeal.js";
import { hardening } from "../appliance/hardening/src/service.js";
import { appendEvents, EVENTS, type Fresh, freshEvents, KEEP_LINES, MAX_BYTES, parseTarget, readEvents, SEND_CONF, type SendIo, sendEvents, ZERO } from "../appliance/workstation/src/guardEvents.js";
import { PROGRAMS } from "../appliance/workstation/scripts/bundle.js";

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "guard-events-")); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const at = "2026-12-25T10:00:00.000Z";
const ev = (n: number, x: Partial<Fresh> = {}): Fresh => ({ at, type: "finding", kind: "usb-burst", severity: "high", text: `event ${n}`, ...x });
const log = (d: string) => readFileSync(join(d, EVENTS), "utf8");

describe("P06-030: kept", () => {
  it("one line for each finding and action of a pass, in order, each naming the line before", () => {
    const d = tmp();
    const st = { ...emptyState(), findings: [{ id: "a", kind: "pin-burst" as const, severity: "critical" as const, at, summary: "locked\u001b[2J out" }, { id: "b", kind: "link-drop" as const, severity: "medium" as const, at: "2026-12-25T09:59:00.000Z", summary: "older" }], actions: [{ id: "x", action: "lock_screen" as const, finding: "a", reason: "someone is guessing", at, status: "failed" as const }] };
    const fresh = freshEvents(st, at);
    expect(fresh).toEqual([{ at, type: "finding", kind: "pin-burst", severity: "critical", text: "locked?[2J out" }, { at, type: "action", kind: "lock_screen", severity: "high", text: "failed: someone is guessing" }]);
    expect(appendEvents(d, fresh)).toBe(2); expect(appendEvents(d, [ev(3)])).toBe(1); expect(appendEvents(d, [])).toBe(0);
    const r = readEvents(log(d));
    expect(r.whole).toBe(true); expect(r.entries.map((e) => e.seq)).toEqual([1, 2, 3]); expect(r.entries[0]!.prev).toBe(ZERO);
    expect(existsSync(join(d, "events.lock"))).toBe(false);
  });
  it("a line changed, taken out, put in or cut short shows, and what is after it is not trusted", () => {
    const d = tmp(); appendEvents(d, [1, 2, 3, 4].map((n) => ev(n)));
    const l = log(d).trim().split("\n");
    expect(readEvents([l[0], l[1]!.replace("event 2", "nothing"), l[2], l[3]].join("\n"))).toMatchObject({ whole: false, entries: [{ seq: 1 }, { seq: 2 }] });
    expect(readEvents([l[0], l[2], l[3]].join("\n"))).toMatchObject({ whole: false, entries: [{ seq: 1 }] });
    expect(readEvents([l[0], l[1], l[1], l[2]].join("\n")).whole).toBe(false);
    expect(readEvents(`${l[0]}\n${l[1]!.slice(0, 40)}`).whole).toBe(false);
  });
  it("a damaged log is put aside as it is, and the new one begins by saying so", () => {
    const d = tmp(); appendEvents(d, [ev(1), ev(2), ev(3)]);
    const damaged = log(d).replace("event 2", "event x"); writeFileSync(join(d, EVENTS), damaged);
    appendEvents(d, [ev(4)]);
    const aside = readdirSync(d).find((f) => f.startsWith("events-damaged-"))!;
    expect(readFileSync(join(d, aside), "utf8")).toBe(damaged);
    const r = readEvents(log(d)); expect(r.whole).toBe(true);
    expect(r.entries).toMatchObject([{ kind: "journal-integrity", severity: "critical", text: expect.stringContaining(aside) }, { text: "event 4" }]);
  });
  it("a full log moves away and its last lines stay, for a collector that was away", () => {
    const d = tmp(), big = "x".repeat(380);
    for (let i = 0; i < 9; i++) appendEvents(d, Array.from({ length: 200 }, (_, n) => ev(i * 200 + n, { text: big })));
    expect(existsSync(join(d, "events-1.jsonl"))).toBe(true);
    const r = readEvents(log(d)); expect(r.whole).toBe(true); expect(r.entries.at(-1)!.seq).toBe(1800); expect(r.entries.length).toBeGreaterThanOrEqual(KEEP_LINES);
    expect(Buffer.byteLength(log(d))).toBeLessThan(MAX_BYTES + 200 * 700);
  });
  it("a lock someone left behind does not stop the log for good, and one in use is waited for, not broken", () => {
    const d = tmp(); writeFileSync(join(d, "events.lock"), "");
    expect(appendEvents(d, [ev(1)], () => Date.now() + 60_000)).toBe(1);
    writeFileSync(join(d, "events.lock"), ""); let t = Date.now();
    expect(appendEvents(d, [ev(2)], () => (t += 1_000))).toBe(0); expect(readEvents(log(d)).entries).toHaveLength(1);
  });
});

describe("P06-030: a disk that takes no lock file", () => {
  it("stops the log, never the guard: it gives up after a few seconds instead of trying for ever", () => {
    let t = Date.now();
    expect(appendEvents(join(tmp(), "not-there"), [ev(1)], () => (t += 500))).toBe(0);
  });
});

describe("P06-030: sent on only when the owner chose it", () => {
  const d = tmp(); appendEvents(d, [ev(1), ev(2, { text: "key sk-ant-abcdefghijkl in a name" }), ev(3, { type: "action", kind: "alert", severity: "low" })]);
  const text = log(d), conf = JSON.stringify({ host: "logs.example.com", port: 4318 });
  const io = (x: Partial<SendIo> = {}, status: number | Error = 200) => { const posts: Parameters<SendIo["post"]>[0][] = []; return { posts, io: { conf, log: text, cursor: 0, host: "purser", token: null, post: (o: Parameters<SendIo["post"]>[0]) => { posts.push(o); return status instanceof Error ? Promise.reject(status) : Promise.resolve(status); }, ...x } }; };
  it("without the owner's file, or with one that does not read, nothing leaves", async () => {
    for (const c of [null, "", "{}", '{"host":"logs.example.com"}', '{"host":"http://x","port":1}', '{"host":"a.example.com","port":443,"also":"b.example.com"}']) {
      const m = io({ conf: c }); expect(await sendEvents(m.io)).toMatchObject({ sent: 0, cursor: 0, ok: c === null }); expect(m.posts).toEqual([]);
    }
  });
  it("sends what is new to that one host, once, with credentials cut out", async () => {
    const m = io({ token: "tok" }); const r = await sendEvents(m.io);
    expect(r).toMatchObject({ sent: 3, cursor: 3, ok: true });
    expect(m.posts).toHaveLength(1); expect(m.posts[0]).toMatchObject({ host: "logs.example.com", port: 4318, path: "/v1/logs", headers: { authorization: "Bearer tok" } });
    expect(m.posts[0]!.body).toContain("event 1"); expect(m.posts[0]!.body).toContain("[redacted]"); expect(m.posts[0]!.body).not.toContain("sk-ant-");
    const again = io({ cursor: 3 }); expect(await sendEvents(again.io)).toMatchObject({ sent: 0, cursor: 3, ok: true }); expect(again.posts).toEqual([]);
    const one = io({ cursor: 2 }); await sendEvents(one.io); expect(one.posts[0]!.body).not.toContain("event 1");
  });
  it("a collector that refuses, redirects or does not answer: the same events are tried again later", async () => {
    for (const s of [500, 403, 302, new Error("connect ECONNREFUSED")]) expect(await sendEvents(io({}, s).io)).toMatchObject({ sent: 0, cursor: 0, ok: false });
  });
  it("never sends past a line that was tampered with; a log that began again is sent from its start", async () => {
    const m = io({ log: text.replace("event 1", "event !") }); await sendEvents(m.io); expect(m.posts[0]?.body ?? "").not.toContain('"seq\\":3');
    expect(await sendEvents(io({ cursor: 900 }).io)).toMatchObject({ sent: 3, cursor: 3 });
  });
  it("takes one host name and a port, nothing else", () => {
    expect(parseTarget("logs.example.com")).toEqual({ host: "logs.example.com", port: 443 });
    expect(parseTarget("https://Logs.Example.com:4318/")).toEqual({ host: "logs.example.com", port: 4318 });
    for (const x of [undefined, "", "http://logs.example.com", "logs.example.com/path", "localhost", "10.0.0.1", "a b.example.com", "logs.example.com:99999", "user@logs.example.com"]) expect(parseTarget(x), String(x)).toBeNull();
  });
  it("the unit does not start without the owner's file, reads only what it is handed, and only root can write the choice", () => {
    const R = (f: string) => readFileSync(join("appliance/workstation", f), "utf8");
    const unit = R("rootfs/usr/lib/systemd/system/purser-guard-send.service");
    for (const w of [`ConditionPathExists=${SEND_CONF}`, `LoadCredential=purser-guard-choice:${SEND_CONF}`, "LoadCredential=purser-guard-log:/var/lib/purser/guard/events.jsonl", "DynamicUser=yes", "InaccessiblePaths=-/var/lib/purser ", "ProtectHome=yes", "SocketBindDeny=any", "SELinuxContext=-system_u:system_r:purserws_send_t:s0"]) expect(unit).toContain(w);
    const cli = R("bin/purser-guard-events.ts");
    expect(cli.indexOf('root("on <host>")')).toBeGreaterThan(0); expect(cli.indexOf('root("on <host>")')).toBeLessThan(cli.indexOf("writeAtomic(SEND_CONF"));
    // It says that it checks the certificate, and from which TLS version (test/no-tls-disable.test.ts), and nothing that could switch that off.
    expect(cli).toContain('rejectUnauthorized: true, minVersion: "TLSv1.2"');
    expect(cli.replaceAll("rejectUnauthorized: true", "")).not.toMatch(/rejectUnauthorized|NODE_TLS/);
    expect(existsSync("appliance/workstation/rootfs/etc/purser/guard-events.json")).toBe(false);
    expect((PROGRAMS as readonly string[]).includes("purser-guard-events")).toBe(true);
    expect(R("Containerfile")).toMatch(/systemctl enable [^;]*purser-guard-send\.timer/s);
  });
});

// The appliance: the same log, its head sealed by the TPM after each batch (appliance/shell/src/eventSeal.ts), so that a
// whole log written anew, or an older copy of it, shows too.
describe("P06-030: the appliance's guard seals its log in the TPM", () => {
  const T = (n: number) => `2026-12-25T10:${String(n).padStart(2, "0")}:00.000Z`;
  const found = (n: number, summary = `event ${n}`) => ({ findings: [{ id: `f${n}`, kind: "usb-burst" as const, severity: "high" as const, at: T(n), summary }], actions: [] });
  /** An index of type "extend", as a TPM keeps it; `dead`: it does not answer; `lost`: it says yes and keeps nothing. */
  function chip() {
    const t = { held: null as string | null, dead: false, refuses: false, tpm: null as unknown as SealTpm };
    t.tpm = { read: () => (t.dead ? undefined : t.held), extend: (h) => { if (t.dead || t.refuses) return false; t.held = createHash("sha256").update(Buffer.from((t.held ?? ZERO) + h, "hex")).digest("hex"); return true; } };
    return t;
  }
  const pass = (d: string, t: SealTpm, n: number, summary?: string) => keepSealed(d, found(n, summary), T(n), t);
  const filled = (n = 3) => { const d = tmp(), c = chip(); for (let i = 1; i <= n; i++) pass(d, c.tpm, i); return { d, c }; };
  /** A log and its seals written anew from nothing by someone without the TPM's old value. */
  const forged = () => { const f = filled(2); return f.d; };

  it("says sealed only when the log on disk is the one the TPM holds; quiet passes change nothing", () => {
    const { d, c } = filled();
    expect(checkSeal(d, c.tpm)).toEqual({ state: "sealed", why: "", upTo: 3 });
    const held = c.held;
    expect(keepSealed(d, { findings: [], actions: [] }, T(9), c.tpm)).toMatchObject({ state: "sealed", upTo: 3 });
    expect(c.held).toBe(held);
    expect(checkSeal(tmp(), chip().tpm)).toMatchObject({ state: "not_sealed", upTo: 0 });
  });

  it.each<[string, (d: string) => void, RegExp]>([
    ["a line taken out", (d) => { const l = log(d).split("\n"); writeFileSync(join(d, EVENTS), [l[0], l[2], ""].join("\n")); }, /changed or taken out after event 1/],
    ["the last line taken off", (d) => { const l = log(d).split("\n"); writeFileSync(join(d, EVENTS), [l[0], l[1], ""].join("\n")); }, /events 3 to 3 were sealed and are gone/],
    ["the whole log and its seals written anew", (d) => { const f = forged(); for (const x of [EVENTS, SEALS]) copyFileSync(join(f, x), join(d, x)); }, /older copy, or was written anew/],
    ["the log written anew, the seals left", (d) => { const f = filled(3).d; writeFileSync(join(f, EVENTS), ""); rmSync(join(f, SEALS)); for (let n = 1; n <= 3; n++) appendEvents(f, [ev(n)]); copyFileSync(join(f, EVENTS), join(d, EVENTS)); }, /is not the one that was sealed/],
    ["the log taken away", (d) => { rmSync(join(d, EVENTS)); }, /were sealed and are gone/],
    ["the log and the seals taken away", (d) => { rmSync(join(d, EVENTS)); rmSync(join(d, SEALS)); }, /that log is not here/],
    ["the seals changed", (d) => { writeFileSync(join(d, SEALS), readFileSync(join(d, SEALS), "utf8").replace('"seq":2', '"seq":1')); }, /not the one that was sealed|seals was changed/],
  ])("finds it: %s; tells it once as critical, keeps what it found, and goes on", (_, harm, why) => {
    const { d, c } = filled();
    harm(d);
    expect(checkSeal(d, c.tpm)).toMatchObject({ state: "changed", why: expect.stringMatching(why) as string });
    expect(pass(d, c.tpm, 4).state).toBe("changed");
    const now = readEvents(log(d)).entries;
    expect(now[0]).toMatchObject({ kind: "journal-integrity", severity: "critical", text: expect.stringMatching(/own log was changed/) as string });
    expect(now.at(-1)).toMatchObject({ text: "event 4" });
    expect(eventsView(d).status).toMatchObject({ state: "sealed", changed_at: T(4) });
    expect(pass(d, c.tpm, 5).state).toBe("sealed");
    expect(readEvents(log(d)).entries.filter((e) => e.kind === "journal-integrity")).toHaveLength(1);
    expect(eventsView(d).status).toMatchObject({ state: "sealed", changed_at: T(4) });
  });

  it("finds an older copy of both, which is whole in itself", () => {
    const { d, c } = filled(2), old = tmp();
    for (const x of [EVENTS, SEALS]) copyFileSync(join(d, x), join(old, x));
    pass(d, c.tpm, 3);
    for (const x of [EVENTS, SEALS]) copyFileSync(join(old, x), join(d, x));
    expect(readEvents(log(d)).whole).toBe(true);
    expect(checkSeal(d, c.tpm)).toMatchObject({ state: "changed", why: expect.stringMatching(/older copy/) as string });
  });

  it("a TPM that does not answer is said, not hidden, and the events are kept; the next pass seals what was left", () => {
    const { d, c } = filled(2);
    c.dead = true;
    expect(pass(d, c.tpm, 3)).toMatchObject({ state: "tpm_silent" });
    expect(eventsView(d)).toMatchObject({ status: { state: "tpm_silent", why: expect.stringMatching(/did not answer/) as string }, last: [{ text: "event 3" }, { text: "event 2" }, { text: "event 1" }] });
    c.dead = false; c.refuses = true;
    expect(pass(d, c.tpm, 4)).toMatchObject({ state: "not_sealed", why: "events 3 to 4 are not sealed yet", upTo: 2 });
    c.refuses = false;
    expect(keepSealed(d, { findings: [], actions: [] }, T(5), c.tpm)).toEqual({ state: "sealed", why: "", upTo: 4 });
    // An index that is gone (someone removed it) while a sealed log is here.
    c.held = null;
    expect(checkSeal(d, c.tpm)).toMatchObject({ state: "changed", why: expect.stringMatching(/no longer holds/) as string });
  });

  it("cut off between the TPM and the disk is no false alarm: the first seal and a later one", () => {
    for (const n of [0, 2]) {
      const { d, c } = filled(n);
      const seals = existsSync(join(d, SEALS)) ? readFileSync(join(d, SEALS), "utf8") : null;
      pass(d, c.tpm, n + 1);
      // The TPM took it, the note of it never reached the disk.
      writeFileSync(join(d, SEALS), seals ?? JSON.stringify({ from: ZERO, seals: [] }));
      expect(checkSeal(d, c.tpm), String(n)).toMatchObject({ state: "sealed", upTo: n + 1 });
      expect(pass(d, c.tpm, n + 2).state).toBe("sealed");
    }
  });

  it("a long life: the log moves away when it is full and the list of seals stays short, and both still hold", () => {
    const d = tmp(), c = chip();
    for (let i = 0; i < 1000; i++) { const x = found(1, "x".repeat(390)); keepSealed(d, { ...x, findings: [...x.findings, ...x.findings] }, T(1), c.tpm); }
    expect(existsSync(join(d, "events-1.jsonl"))).toBe(true);
    expect((JSON.parse(readFileSync(join(d, SEALS), "utf8")) as { seals: unknown[] }).seals).toHaveLength(400);
    expect(checkSeal(d, c.tpm)).toEqual({ state: "sealed", why: "", upTo: 2000 });
  }, 60_000);

  const has = (x: string) => spawnSync("sh", ["-c", `command -v ${x}`]).status === 0;
  it.skipIf(!has("swtpm") || !has("tpm2_nvextend"))("on a software TPM: the seal is taken and read back, a log written anew shows, and the TPM lets nothing put the old value back", () => {
    const t = tmp(), d = tmp();
    execFileSync("swtpm", ["socket", "--tpm2", "--tpmstate", `dir=${t}`, "--server", `type=unixio,path=${t}/s`, "--ctrl", `type=unixio,path=${t}/s.ctrl`, "--flags", "not-need-init,startup-clear", "--daemon", "--pid", `file=${t}/pid`]);
    try {
      const env = { PATH: process.env.PATH!, TPM2TOOLS_TCTI: `swtpm:path=${t}/s` };
      const real = tpmSeal((c, input) => { const r = spawnSync(c[0]!, c.slice(1), { env, input }); return { status: r.status, stdout: r.stdout }; });
      expect(real.read()).toBeNull();
      for (const n of [1, 2, 3]) expect(pass(d, real, n)).toMatchObject({ state: "sealed", upTo: n });
      const f = forged();
      for (const x of [EVENTS, SEALS]) copyFileSync(join(f, x), join(d, x));
      expect(pass(d, real, 4).state).toBe("changed");
      expect(pass(d, real, 5).state).toBe("sealed");
      expect(spawnSync("tpm2_nvwrite", ["-C", "o", "-i", "-", "0x1500103"], { env, input: Buffer.alloc(32) }).status).not.toBe(0);
      const gone = tpmSeal(() => ({ status: 1, stdout: Buffer.alloc(0) }));
      expect(gone.read()).toBeUndefined();
      expect(pass(d, gone, 6).state).toBe("tpm_silent");
    } finally { spawnSync("kill", [readFileSync(join(t, "pid"), "utf8").trim()]); }
  }, 60_000);

  it("is wired: the guard's own run keeps and seals, its unit may use the TPM, and the Security Center's read carries it", () => {
    const main = readFileSync("appliance/shell/src/settingsd.ts", "utf8"), at0 = main.indexOf('argv[0] === "--guard"');
    expect(main.slice(at0, at0 + 1200)).toMatch(/guardPass\([\s\S]*keepSealed\(/);
    expect(readFileSync("appliance/mkosi.extra/usr/lib/systemd/system/purser-guard.service", "utf8")).toMatch(/^DeviceAllow=\/dev\/tpmrm0 rw$/m);
    const root = tmp(), dir = join(root, STATE, "..");
    mkdirSync(dir, { recursive: true });
    pass(dir, chip().tpm, 1, "<b>bold</b>");
    const svc = hardening({ p: (x: string) => join(root, x), run: () => ({ status: 1, stdout: "", stderr: "" }), log: () => {}, now: () => 0 } as unknown as Parameters<typeof hardening>[0]);
    expect(svc.read("hardening")).toMatchObject({ events: { status: { state: "sealed", up_to: 1 }, last: [{ text: "<b>bold</b>" }] } });
  });

  // The page: its own script run with stand-in helpers that keep what they are given.
  type Node0 = { tag: string; props: Record<string, unknown>; kids: unknown[] };
  const page = (lang: "en" | "nl", events: unknown) => {
    const win: { PurserExtraScreens?: { words: Record<string, Record<string, string>>; view: (api: unknown, res: unknown[]) => Node0 }[]; addEventListener: () => void } = { addEventListener: () => {} };
    new Function("window", readFileSync("appliance/shell/ui/security.js", "utf8"))(win);
    const s = win.PurserExtraScreens![0]!, h = (tag: string, props: Record<string, unknown> | null, ...kids: unknown[]): Node0 => ({ tag, props: props ?? {}, kids: kids.flat(9) });
    const missing: string[] = [];
    const t = (k: string) => { const w = s.words[lang]![k]; if (w === undefined) missing.push(k); return w ?? k; };
    const tree = s.view({ h, t, icon: () => null, kvs: () => null, tile: () => null, act: () => {} }, [{ events }, {}]);
    const texts: string[] = [], tags: string[] = [];
    const walk = (n: unknown) => { if (n && typeof n === "object" && "tag" in n) { const x = n as Node0; tags.push(x.tag); if (typeof x.props.text === "string") texts.push(x.props.text); x.kids.forEach(walk); } };
    walk(tree);
    return { texts, tags, missing: missing.filter((k) => /^(events|noEvents|log|e_|a_)/.test(k)), words: s.words };
  };
  it("the page names every kind and every action in both languages, and shows a name from outside as text", () => {
    const events = { status: { at: T(1), state: "sealed", why: "", up_to: 9, changed_at: null }, last: [...KINDS.map((kind) => ({ at: T(1), type: "finding", kind, severity: "high", text: "<img src=x onerror=alert(1)>" })), ...["alert", "lock_screen", "block_usb", "drop_link", "block_radios"].map((kind) => ({ at: T(1), type: "action", kind, severity: "low", text: "done" })), { at: T(1), type: "finding", kind: "constructor", severity: "low", text: "x" }] };
    for (const lang of ["en", "nl"] as const) {
      const p = page(lang, events);
      expect(p.missing).toEqual([]);
      expect(p.texts.filter((x) => x === "<img src=x onerror=alert(1)>")).toHaveLength(KINDS.length);
      expect(p.tags).not.toContain("img");
      expect(p.texts.filter((x) => x === p.words[lang]!.e_other)).toHaveLength(1);
    }
    expect(Object.keys(page("nl", null).words.nl!).sort()).toEqual(Object.keys(page("en", null).words.en!).sort());
  });
  it("the page says when the log was changed, when the chip did not answer, and when there is no log", () => {
    const say = (state: string, changed_at: string | null = null) => page("nl", { last: [], status: { at: T(1), state, why: "", up_to: 2, changed_at } }).texts.join(" | ");
    expect(say("changed")).toMatch(/veranderd of weggehaald/);
    expect(say("sealed", T(3))).toMatch(/bleek veranderd op 2026-12-25 10:03/);
    expect(say("tpm_silent")).toMatch(/gaf geen antwoord/);
    expect(say("not_sealed")).toMatch(/nog niet verzegeld/);
    expect(page("nl", undefined).texts.join(" ")).toMatch(/Nog geen logboek/);
  });
});
