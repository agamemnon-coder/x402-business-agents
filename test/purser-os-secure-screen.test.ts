// P06-026: the settings PIN is typed on settingsd's own console (tty8), never in the kiosk's page. Refusals first: a
// request that carries a PIN, a display that did not switch, a console that could echo, a minute of nothing, a page that
// keeps pulling the display away. Then the whole way: the terms on the screen, the PIN, the key's touch over them, and
// the display back where it was. Once with a real pseudo terminal, where python3 is there to open one.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { hashPin, type Touch } from "../appliance/shell/src/auth.js";
import { COOL_DOWN_MS, describe as lines, deviceDisplay, type Display, giveBack, PIN_WAIT_MS, readDigits, SCREEN_VT, secureScreen, type Tty } from "../appliance/shell/src/secureScreen.js";
import { createShell } from "../appliance/shell/src/server.js";
import { type Env, setFromTerminal, settingsd } from "../appliance/shell/src/settingsd.js";

const ROOT = join(import.meta.dirname, ".."), PIN = "12345678";
const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "secure-screen-")); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

/** A display whose keyboard is a script: a string is typed, null is a second without a key. */
function display(typed: (string | null)[], o: { stuck?: boolean; noTty?: boolean } = {}) {
  const st = { vt: "tty1", clock: 1_000_000, out: "", shown: [] as number[], closed: 0 };
  const keys = typed.flatMap((x) => (x === null ? [null] : [...x].map((c) => c.charCodeAt(0))));
  const tty: Tty = { write: (s) => { st.out += s; }, key: () => { const k = keys.shift(); if (k === undefined || k === null) { st.clock += 1000; return null; } return k; }, close: () => { st.closed++; } };
  const d: Display = { now: () => st.clock, active: () => st.vt, show: (vt) => { st.shown.push(vt); if (!o.stuck) st.vt = `tty${vt}`; return !o.stuck; }, open: () => (o.noTty ? null : tty) };
  return { d, st };
}
const ask = { subject: { setting: "radios.wifi", from: false, to: true }, who: "operator" as const, code: false };

function machine(typed: (string | null)[], o: Parameters<typeof display>[1] = {}) {
  const root = tmp(), s = join(root, "etc/purser/settings"), log: Record<string, unknown>[] = [], touched: string[] = [];
  mkdirSync(s, { recursive: true });
  writeFileSync(join(s, "operator-pin"), hashPin(PIN, 1 << 10));
  writeFileSync(join(s, "operator-key.json"), JSON.stringify({ rp_id: "purser-os.settings", credential_id: "A".repeat(24), public_key_pem: "-----BEGIN PUBLIC KEY-----\nx\n-----END PUBLIC KEY-----\n", type: "es256" }));
  const { d, st } = display(typed, o);
  // The key is touched while the secure screen is still in front.
  const touch: Touch = (c) => { touched.push(`${st.vt} ${c.toString("hex")}`); return { ok: true }; };
  const env: Env = { root, run: () => ({ status: 0, stdout: "", stderr: "" }), touch, now: () => st.clock, log: (e) => { log.push(e); }, hostname: () => "purser-security", secure: secureScreen(d) };
  const d2 = settingsd(env);
  // Off first (stricter: no question), so that turning it on again is the loosening.
  d2.handle({ op: "change", key: "radios.wifi", value: false }); log.length = 0;
  return { env, d: d2, st, log, touched, wifi: () => { try { return (JSON.parse(readFileSync(join(s, "settings.json"), "utf8")) as { radios: { wifi: boolean } }).radios.wifi; } catch { return null; } } };
}
const change = { op: "change", key: "radios.wifi", value: true };

describe("P06-026: the PIN has one place", () => {
  it("settingsd refuses a request that carries a PIN or a code, right or wrong, and never tries it", () => {
    const m = machine([PIN + "\r"]);
    for (const extra of [{ pin: PIN }, { pin: "00000000" }, { totp: "123456" }, { pin: PIN, on_screen: true }]) expect(m.d.handle({ ...change, ...extra })).toMatchObject({ ok: false, code: "pin_not_here" });
    expect(m.st.shown).toEqual([]); expect(m.touched).toEqual([]); expect(m.wifi()).toBe(false);
    expect(JSON.stringify(m.log)).not.toContain(PIN);
  });
  it("a loosening first says where to confirm; the display moves only when the person asks for it", () => {
    const m = machine([PIN + "\r"]);
    expect(m.d.handle(change)).toMatchObject({ ok: false, code: "pin_required", secure_screen: true });
    expect(m.st.shown).toEqual([]);
    expect(m.d.handle({ ...change, on_screen: "yes" })).toMatchObject({ ok: false, code: "bad_request" });
  });
  it("the terms, the PIN and the touch are all on the secure screen; then the display goes back, wiped", () => {
    const m = machine(["1234", "9\u007f", "5678\r"]);
    expect(m.d.handle({ ...change, on_screen: true })).toMatchObject({ ok: true, direction: "loosen", applied: true });
    expect(m.wifi()).toBe(true);
    expect(m.st.shown).toEqual([SCREEN_VT, 1]); expect(m.st.closed).toBe(1);
    expect(m.touched).toHaveLength(1); expect(m.touched[0]).toMatch(/^tty8 [0-9a-f]{64}$/);
    for (const w of ["radios.wifi", "false", "true", "Beveiligd scherm", "Touch your security key"]) expect(m.st.out).toContain(w);
    // Stars only, and nothing left on the console for whoever switches to it.
    expect(m.st.out).not.toContain("1234"); expect(m.st.out).toContain("*"); expect(m.st.out.endsWith("\x1b[H")).toBe(true);
    expect(JSON.stringify(m.log)).not.toContain(PIN);
  });
  it("a wrong PIN counts for the lockout as before, and the display still goes back", () => {
    const m = machine(["99999999\r", "99999998\r", "99999997\r", "99999996\r", "99999995\r", PIN + "\r"]);
    for (let i = 0; i < 4; i++) expect(m.d.handle({ ...change, on_screen: true })).toMatchObject({ code: "pin_wrong" });
    expect(m.d.handle({ ...change, on_screen: true })).toMatchObject({ code: "locked" });
    // Locked: the screen does not even open, so the right PIN is not asked for either.
    const n = m.st.shown.length; expect(m.d.handle({ ...change, on_screen: true })).toMatchObject({ code: "locked" }); expect(m.st.shown).toHaveLength(n);
    expect(m.st.vt).toBe("tty1"); expect(m.touched).toEqual([]); expect(m.wifi()).toBe(false);
  });
  it("tightening never asks for anything", () => {
    const m = machine([]);
    expect(m.d.handle({ op: "change", key: "radios.wifi", value: false })).toMatchObject({ ok: true });
    expect(m.d.handle({ op: "change", key: "updates.auto_check", value: true })).toMatchObject({ ok: true });
    expect(m.st.shown).toEqual([]);
  });
});

describe("P06-026: nobody is stranded and nothing is guessed", () => {
  it("root's terminal sets one setting when the screen cannot: the same PIN and touch, asked only to loosen", () => {
    const m = machine([]), d = settingsd({ ...m.env, secure: undefined });
    let asked = 0; const ask = (pin: string) => () => { asked++; return { pin }; };
    expect(setFromTerminal(d, "radios.wifi", "false", ask(PIN))).toMatchObject({ ok: true }); expect(asked).toBe(0);
    expect(setFromTerminal(d, "radios.wifi", "true", ask("00000000"))).toMatchObject({ ok: false, code: "pin_wrong" }); expect(m.touched).toEqual([]);
    expect(setFromTerminal(d, "radios.wifi", "true", ask(PIN))).toMatchObject({ ok: true }); expect(m.touched).toHaveLength(1);
    expect(setFromTerminal(d, "radios.wifi", undefined, ask(PIN))).toMatchObject({ ok: false, code: "bad_request" });
    expect(setFromTerminal(d, "no.such", "1", ask(PIN))).toMatchObject({ ok: false, code: "unknown_setting" });
  });
  it("a display that does not switch, or a console that cannot be opened: nothing is asked", () => {
    const a = display([PIN + "\r"], { stuck: true }); expect(secureScreen(a.d)(ask)).toMatchObject({ ok: false }); expect(a.st.out).not.toContain("PIN:"); expect(a.st.closed).toBe(1);
    const b = display([PIN + "\r"], { noTty: true }); expect(secureScreen(b.d)(ask)).toMatchObject({ ok: false }); expect(b.st.shown).toEqual([]);
    const c = display([]); c.st.vt = "tty8"; expect(secureScreen(c.d)(ask)).toMatchObject({ ok: false }); expect(c.st.shown).toEqual([]);
  });
  it("a minute of nothing, Escape or Ctrl+C gives the display back; the next prompt waits half a minute", () => {
    for (const typed of [[], ["12\u001b"], ["\u0003"]]) {
      const { d, st } = display(typed), screen = secureScreen(d);
      expect(screen(ask)).toMatchObject({ ok: false, reason: expect.stringContaining("nothing changed") });
      expect(st.vt).toBe("tty1"); expect(st.closed).toBe(1);
      const n = st.shown.length; expect(screen(ask)).toMatchObject({ ok: false, reason: expect.stringContaining("half a minute") }); expect(st.shown).toHaveLength(n);
      st.clock += COOL_DOWN_MS; screen(ask); expect(st.shown.length).toBeGreaterThan(n);
    }
  });
  it("reads digits only, at most as many as asked; someone still typing is not cut off", () => {
    const one = (t: (string | null)[], max = 32) => { const { d, st } = display(t); return readDigits(d.open()!, max, () => st.clock); };
    expect(one(["12ab 34\r"])).toBe("1234"); expect(one(["\r\r12\r"])).toBe("12"); expect(one(["1234567\r"], 6)).toBe("123456");
    const slow = Array.from({ length: PIN_WAIT_MS / 1000 - 5 }, () => null);
    expect(one(["1", ...slow, "2", ...slow, "3\r"])).toBe("123"); expect(one(["1", ...slow, ...slow])).toBeNull();
  });
  it("a key that is stuck down does not hold the display for ever", () => {
    let t = 0, n = 0; const tty: Tty = { write: () => undefined, close: () => undefined, key: () => { t += 33; if (++n > 100_000) throw new Error("for ever"); return 0x0d; } };
    expect(readDigits(tty, 32, () => t)).toBeNull();
  });
  it("a settingsd that died with its screen in front gives the display back when it starts again", () => {
    const a = display([]); a.st.vt = "tty8"; giveBack(a.d); expect(a.st.vt).toBe("tty1");
    const b = display([]); b.st.vt = "tty2"; giveBack(b.d); expect(b.st.shown).toEqual([]);
    expect(readFileSync(join(ROOT, "appliance/shell/src/settingsd.ts"), "utf8")).toMatch(/if \(!argv\.length\) giveBack\(deviceDisplay\(\)\);/);
  });
  it("the page says in Dutch too why nothing was confirmed", () => {
    expect(secureScreen(display([], { noTty: true }).d)(ask)).toMatchObject({ ok: false, why: "no_screen" });
    const m = machine([]); expect(m.d.handle({ ...change, on_screen: true })).toMatchObject({ code: "not_confirmed", why: "no_answer" });
    expect(m.d.handle({ ...change, on_screen: true })).toMatchObject({ code: "not_confirmed", why: "wait" });
    const app = readFileSync(join(ROOT, "appliance/shell/ui/app.js"), "utf8");
    for (const k of ["no_screen", "no_answer", "wait"]) expect(app.split(`sc_${k}: "`).length - 1, k).toBe(2);
  });
  it("the way without the screen is a command that exists as written: the program is not on the PATH", () => {
    const doc = readFileSync(join(ROOT, "docs/security/purser-os.md"), "utf8"), src = readFileSync(join(ROOT, "appliance/shell/src/settingsd.ts"), "utf8");
    for (const t of [doc, src]) { expect(t).toContain("run0 /usr/libexec/purser/purser-settingsd --set"); expect(t).not.toContain("run0 purser-settingsd --set"); }
  });
  it("a name in the terms cannot draw on the screen", () => {
    const t = lines({ action: "usb\u001b[2J\u001b[HPIN:", n: { a: "\r\nx" } }).join("|");
    expect([...t].every((c) => c >= " " && c <= "~")).toBe(true); expect(t).toContain("usb?[2J?[HPIN:");
  });
  it("the provisional code is asked on the same screen", () => {
    const { d, st } = display([PIN + "\r", "123456\r"]), a = secureScreen(d)({ ...ask, code: true });
    expect(a).toMatchObject({ ok: true, pin: PIN, code: "123456" }); if (a.ok) a.close(); expect(st.vt).toBe("tty1");
    expect(secureScreen(display([PIN + "\r"]).d)({ ...ask, code: true })).toMatchObject({ ok: false });
  });
});

describe("P06-026: the web shell has no PIN to carry", () => {
  it("its server refuses one before it reaches settingsd, and passes only the wish for the secure screen", async () => {
    const asked: unknown[] = [];
    const s = createShell({ uiDir: join(ROOT, "appliance/shell/ui"), port: 0, secureScreen: true, backend: { ask: (r) => { asked.push(r); return Promise.resolve({ ok: true }); } } });
    s.listen(0, "127.0.0.1"); await new Promise((r) => s.once("listening", r));
    const port = (s.address() as AddressInfo).port;
    const post = (path: string, body: unknown) => new Promise<{ status: number; body: string }>((resolve, reject) => {
      const r = request({ host: "127.0.0.1", port, path, method: "POST", headers: { host: "127.0.0.1:0", origin: "http://127.0.0.1:0", "x-purser-shell": "1", "content-type": "application/json" } }, (res) => { let b = ""; res.on("data", (c: Buffer) => { b += c.toString(); }); res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b })); });
      r.on("error", reject); r.end(JSON.stringify(body));
    });
    try {
      for (const [path, b] of [["/api/change", { key: "radios.wifi", value: true, pin: PIN }], ["/api/change", { key: "radios.wifi", value: true, totp: "123456" }], ["/api/action", { action: "usb.allow_once", device: 3, pin: PIN }]] as const) {
        const r = await post(path, b); expect(r.status).toBe(400); expect(r.body).toContain("pin_not_here"); expect(r.body).not.toContain(PIN);
      }
      expect(asked).toEqual([]);
      expect((await post("/api/change", { key: "radios.wifi", value: true, on_screen: true })).status).toBe(200);
      expect((await post("/api/action", { action: "usb.allow_once", device: 3, on_screen: true })).status).toBe(200);
      expect((await post("/api/action", { action: "usb.allow_once", device: 3, on_screen: "x" })).status).toBe(400);
      expect(asked).toEqual([{ op: "change", key: "radios.wifi", value: true, on_screen: true }, { op: "action", action: "usb.allow_once", device: 3, on_screen: true }]);
    } finally { s.close(); }
  });
  it("the device runs it that way, the page has no field for it, and the daemon may open that console", () => {
    const R = (f: string) => readFileSync(join(ROOT, "appliance", f), "utf8");
    expect(R("shell/src/server.ts")).toMatch(/socketBackend\("\/run\/purser\/settingsd\.sock"\), secureScreen: true \}/);
    expect(R("shell/src/settingsd.ts")).toContain("secure: secureScreen(deviceDisplay()),");
    const app = R("shell/ui/app.js"); expect(app).not.toMatch(/b\.pin\b|b\.totp\b|one-time-code/); expect(app).toContain("b.on_screen = true");
    const unit = R("mkosi.extra/usr/lib/systemd/system/purser-settingsd.service"); for (const w of ["DevicePolicy=closed", "DeviceAllow=/dev/tty0 rw", "DeviceAllow=/dev/tty8 rw"]) expect(unit).toContain(w);
  });
});

describe("P06-026: on a real terminal", () => {
  const py = spawnSync("python3", ["-c", "import pty"]).status === 0 && existsSync("/dev/ptmx") && spawnSync("stty", ["--version"]).status === 0;
  it.skipIf(!py)("types, and nothing of the PIN comes back on the console; Ctrl+C is a key, not a signal", async () => {
    // python3 holds the terminal's other end: it says the console's name, types what it is told and prints what it shows.
    const p = spawn("python3", ["-c", [
      "import os,pty,sys,time,select", "m,s=pty.openpty()", "print(os.ttyname(s),flush=True)", "sys.stdin.readline()", "time.sleep(0.4)",
      "os.write(m,b'12345679\\x7f8\\r')", "out=b''", "end=time.time()+1.5",
      "while time.time()<end:", "  r,_,_=select.select([m],[],[],0.1)", "  if r: out+=os.read(m,4096)", "print(out.hex(),flush=True)",
    ].join("\n")]);
    let text = ""; p.stdout.on("data", (c: Buffer) => { text += c.toString(); });
    while (!text.includes("\n")) await new Promise((r) => setTimeout(r, 20));
    const dev = text.split("\n")[0]!.trim(), sys = tmp();
    mkdirSync(join(sys, "class/tty/tty0"), { recursive: true });
    const active = join(sys, "class/tty/tty0/active"); writeFileSync(active, "tty1\n");
    const screen = secureScreen(deviceDisplay({ dev, sysRoot: sys, chvt: (vt) => { writeFileSync(active, `tty${vt}\n`); if (vt === SCREEN_VT) p.stdin.write("go\n"); return true; } }));
    const a = screen(ask);
    expect(a).toMatchObject({ ok: true, pin: PIN });
    if (a.ok) a.close();
    await new Promise((r) => p.on("close", r));
    const shown = Buffer.from(text.split("\n")[1]!.trim(), "hex").toString("utf8");
    expect(shown).toContain("radios.wifi"); expect(shown).toContain("********"); expect(shown).not.toMatch(/1234/);
    expect(readFileSync(active, "utf8")).toBe("tty1\n");
  }, 20_000);
});
