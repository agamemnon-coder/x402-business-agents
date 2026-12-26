// P06-030: the guard's events are kept on the laptop, each line naming the one before it, and leave it only when the
// owner chose where to. Refusals first: a line changed, cut out or put in shows; without the owner's file nothing is
// sent and nothing is even read; a choice that does not read, or a collector that refuses, sends or skips nothing.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { emptyState } from "../appliance/shell/src/guard.js";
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
