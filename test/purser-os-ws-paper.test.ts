// Purser OS in the look of the site and Purser Cloud (22 Dec 2026): paper, ink, teal, the night; Mona Sans; the seal as
// the one ornament. What this holds:
//   - one system: the desk's tokens are Purser Cloud's PALETTE, byte for byte, light and dark; the apps' older
//     stylesheets are served through the console's own flatten(); the seal is the site's own module, served by the desk;
//   - the font is the repository's licensed Mona Sans, installed as a system font, and every font list falls back;
//   - nothing locks the owner out: the lock screen's rules are type and colour only (no rule moves, sizes or hides a
//     control), a failure in the lock status line leaves GNOME's own prompt, and red is only for what was refused;
//   - the Cockpit's first screen answers three questions from the same answers as its tiles, and its one main action
//     opens Purser Cloud: nothing on it signs, and its seal is only ever the unsigned one.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { request } from "node:http";
import { type AddressInfo } from "node:net";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PALETTE } from "../cloud/src/consoleLook.js";
import { SEAL_JS } from "../src/ui/seal.js";
import { createDesk } from "../appliance/workstation/src/desk.js";
import { GENERATED, pageRefs } from "../appliance/workstation/src/bundleCheck.js";
import { answers, cockpitView, dayWords, money, readyToSign, sampleCockpitInput } from "../appliance/workstation/src/cockpit.js";
import { cloudWaiting } from "../appliance/workstation/src/approvalsView.js";
import { lightStylesheet } from "../appliance/workstation/branding/shellLight.js";
import { sampleBackend } from "../appliance/workstation/branding/sample.js";

const ROOT = join(__dirname, "..");
const WS = join(ROOT, "appliance/workstation");
const read = (p: string) => readFileSync(join(WS, p), "utf8");
const paper = read("ui/paper.css");
const EXT = "rootfs/usr/share/gnome-shell/extensions/purser@purser.os";
const NOW = new Date("2026-12-22T08:41:00Z");

describe("one system with the site and Purser Cloud", () => {
  it("the desk's tokens are Purser Cloud's palette, light by default and dark by the system's setting", () => {
    const [light, dark] = paper.split("@media (prefers-color-scheme: dark)");
    for (const [k, v] of Object.entries(PALETTE.light)) expect(light, `light --${k}`).toContain(`--${k}: ${v};`);
    for (const [k, v] of Object.entries(PALETTE.dark)) expect(dark, `dark --${k}`).toContain(`--${k}: ${v};`);
    expect(paper).toContain('--face: "Mona Sans", "Mona Sans ExtraLight", "Inter", system-ui, sans-serif;');
    expect(paper).toMatch(/--r-pill: 12px;/);
    expect(paper).not.toMatch(/linear-gradient|#6ea8ff|#34d399/);
  });
  it("the page follows the system's light or dark, and paper.css is its last stylesheet", () => {
    const html = read("ui/index.html");
    expect(html).toContain('<meta name="color-scheme" content="light dark">');
    expect(html).not.toContain('data-theme="dark"');
    const css = pageRefs(html).filter((f) => f.endsWith(".css"));
    expect(css.at(-1)).toBe("paper.css");
    expect(pageRefs(html)).toContain("seal.js");
    expect(GENERATED).toContain("seal.js");
  });
  it("serves the older stylesheets flattened, paper.css as written, and the seal as the site's own module", async () => {
    const server = createDesk({ uiDir: join(WS, "ui"), backend: sampleBackend(NOW.getTime()), port: 0 });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    server.close();
    const s2 = createDesk({ uiDir: join(WS, "ui"), backend: sampleBackend(NOW.getTime()), port });
    await new Promise<void>((r) => s2.listen(port, "127.0.0.1", r));
    const get = (path: string) => new Promise<string>((resolve) => { const r = request({ host: "127.0.0.1", port, path, headers: { host: `127.0.0.1:${port}` } }, (res) => { let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve(b)); }); r.end(); });
    try {
      const desk = await get("/desk.css");
      expect(read("ui/desk.css")).toMatch(/linear-gradient\(/);
      expect(desk).not.toMatch(/background:[^;{}]*linear-gradient\(/);
      expect(desk).not.toMatch(/text-transform:\s*uppercase/);
      expect(await get("/paper.css")).toBe(paper);
      expect(await get("/seal.js")).toBe(SEAL_JS);
      // The face, same-origin: paper.css's @font-face asks the desk itself (the CSP allows 'self' fonts and nothing else).
      expect(paper).toContain('@font-face { font-family: "Mona Sans"; src: url(/mona-sans.woff2) format("woff2");');
      expect((await get("/mona-sans.woff2")).length).toBeGreaterThan(50_000);
    } finally { s2.close(); }
  });
});

describe("the font: licensed, installed, never in the way", () => {
  it("is the repository's Mona Sans, byte for byte, with its licence beside it, as a system font", () => {
    const sys = readFileSync(join(WS, "rootfs/usr/share/fonts/mona-sans/MonaSans.woff2"));
    expect(sys.equals(readFileSync(join(ROOT, "src/ui/mona-sans.woff2")))).toBe(true);
    expect(read("rootfs/usr/share/fonts/mona-sans/OFL.txt")).toBe(readFileSync(join(ROOT, "src/ui/mona-sans-LICENSE.txt"), "utf8"));
    expect(read("rootfs/usr/share/fonts/mona-sans/OFL.txt")).toMatch(/SIL Open Font License, Version 1\.1/);
  });
  const hasFc = spawnSync("sh", ["-c", "command -v fc-match"]).status === 0;
  it.skipIf(!hasFc)("a request for \"Mona Sans\" finds the installed font, not Inter (fontconfig, with the image's own rule)", () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-fc-"));
    try {
      const conf = join(dir, "fonts.conf");
      writeFileSync(conf, `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd"><fontconfig><dir>${join(WS, "rootfs/usr/share/fonts/mona-sans")}</dir><cachedir>${join(dir, "cache")}</cachedir><include>${join(WS, "rootfs/etc/fonts/conf.d/60-purser-mona-sans.conf")}</include></fontconfig>`);
      const fc = (q: string) => spawnSync("sh", ["-c", 'fc-match -f "%{file}|%{style}" "$1"', "sh", q], { env: { ...process.env, FONTCONFIG_FILE: conf }, encoding: "utf8" }).stdout;
      expect(fc("Mona Sans")).toMatch(/MonaSans\.woff2\|/);
      expect(fc("Mona Sans:weight=bold")).toMatch(/MonaSans\.woff2\|.*Bold/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("every font list on the lock screen and the desk ends in a generic family, so a missing font never hides a word", () => {
    const shell = read(`${EXT}/stylesheet.css`);
    // The @font-face names the file, it is not a list a word is set in.
    for (const css of [shell, paper.replace(/@font-face\s*\{[^}]*\}/g, "")]) for (const m of css.matchAll(/font-family:\s*([^;}]+)/g)) if (/Mona Sans/.test(m[1]!)) expect(m[1], m[0]).toMatch(/sans-serif\s*$/);
    for (const m of paper.matchAll(/font:\s*([^;}]+)/g)) if (/var\(--face\)/.test(m[1]!) || /Mona/.test(m[1]!)) expect(m[1]).toMatch(/var\(--face\)/);
  });
});

describe("the shell by day and by night", () => {
  it("stylesheet-light.css is the night stylesheet with paper for night, made by branding/shellLight.ts, the lock screen kept night", () => {
    const night = read(`${EXT}/stylesheet.css`), light = read(`${EXT}/stylesheet-light.css`);
    expect(light).toBe(lightStylesheet(night));
    const lock = (css: string) => css.slice(css.indexOf("/* The lock screen inside the session"), css.indexOf("/* ---------------------------------------------------------------------------------------------------------------\n * Purser's own parts of the shell"));
    expect(lock(light)).toBe(lock(night));
    // The top bar's icons over the lock screen stay light by day too: the lock screen is always dark.
    const barOverLock = light.split("\n").filter((l) => /^#panel\.unlock-screen .*color: #eef4f6/.test(l));
    expect(barOverLock).toHaveLength(2);
    const rest = barOverLock.reduce((css, l) => css.replace(l, ""), light.replace(lock(light), ""));
    expect(rest).toContain("#panel { background-color: rgba(238, 243, 244, 0.92);");
    expect(rest).not.toMatch(/#07121d|#0b1826|#eef4f6|#3fd0bf/i);
  });
});

describe("the lock screen keeps a plain way in", () => {
  const shell = read(`${EXT}/stylesheet.css`);
  const block = shell.slice(shell.indexOf("/* The lock screen inside the session"), shell.indexOf("/* ---------------------------------------------------------------------------------------------------------------\n * Purser's own parts of the shell"));
  it("GNOME's unlock rules set type and colour only: none moves, sizes or hides a control", () => {
    const unlock = [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /unlock-dialog|unlockDialog/.test(m[1]!));
    expect(unlock.length).toBeGreaterThan(15);
    for (const m of unlock) expect(m[2], m[1]!.trim()).not.toMatch(/(^|[;\s])(display|visibility|width|height|min-width|min-height|max-width|max-height|margin|position|opacity)\s*:/);
  });
  it("red is only for what was refused or wrong (a warning, caps lock, a bad state), never for the clock or a hint", () => {
    for (const m of block.matchAll(/([^{}]+)\{([^{}]*#ff7a52[^{}]*)\}/g)) expect(m[1], m[1]!.trim()).toMatch(/\.bad|warning|caps-lock/);
    expect(block).not.toMatch(/#6ea8ff|#34d399|#f5b544|999px/);
  });
  it("a failure in Purser's status line leaves GNOME's own unlock prompt, and the line takes no input", () => {
    const ext = read(`${EXT}/extension.js`), lock = read(`${EXT}/lockscreen.js`);
    expect(ext).toContain("try { this._lock = new LockStatus(readState, this._lastRaw); } catch (e) { console.error(`purser: lock status left out: ${e}`); this._lock = null; }");
    expect(lock).toContain("affectsInputRegion: false");
    expect(lock).toMatch(/reactive: false, can_focus: false/);
  });
});

describe("the Cockpit's first screen: three answers", () => {
  const v = cockpitView(sampleCockpitInput(NOW));
  it("what waits for my signature: what can be signed, the due first, written the way people write", () => {
    const s = v.answers.sign;
    expect(s.state).toBe("sample");
    expect(s.ready).toBe(2);
    expect(s.unreadable).toBe(1);
    expect(s.items).toEqual([
      { proposal_id: "P-0011", what: "Kanaalweg Transport B.V.", amount: "€3,120.00", due: "due 25 Dec", terms_sha256: null },
      { proposal_id: "P-0012", what: "Atelier Noord", amount: "€1,560.00", due: "due 28 Dec", terms_sha256: null },
    ]);
    expect(s.unreadableLine).toBe("One payment could not be read, so it is not counted. Open it in Purser Cloud.");
    expect(s.line).toMatch(/this laptop cannot approve/);
    // `at` is the machine's own stamp, sorted on and drawn as local time; every other string is what a person reads.
    expect(JSON.stringify(v.answers, (k, x: unknown) => (k === "at" ? undefined : x))).not.toMatch(/\(sample\)|EUR |\d{4}-\d{2}-\d{2}T?/);
  });
  it("money and dates as people write them", () => {
    expect(money(312000, "EUR")).toBe("€3,120.00");
    expect(money(-5, "EUR")).toBe("-€0.05");
    expect(money(1200, "CHF")).toBe("CHF 12.00");
    expect(dayWords("2026-12-25")).toBe("25 Dec");
    expect(dayWords("2026-13-01")).toBe("2026-13-01");
  });
  it("one number for one thing: the Cockpit, the status line, the Security Center and Purser Cloud's page count the same", async () => {
    const b = sampleBackend(NOW.getTime());
    const ready = readyToSign(cloudWaiting(sampleCockpitInput(NOW).approvals.raw, "cloud.purser.example")).length;
    const state = (await b.reads.state()) as { approvals: { waiting: number } };
    const security = (await b.reads.security()) as { state: { approvals: { waiting: number } } };
    const cloud = (await b.reads.cloud()) as { approvals_waiting: number };
    const ck = (await b.calls["cockpit.read"]({}, { role: "operator" })) as { ok: true; data: { answers: { sign: { ready: number } } } };
    expect([state.approvals.waiting, security.state.approvals.waiting, cloud.approvals_waiting, ck.data.answers.sign.ready]).toEqual([ready, ready, ready, ready]);
  });
  it("what the agents did: the newest first, at most five, each sentence after its actor in lower case", () => {
    const a = v.answers.agents;
    expect(a.items.length).toBeGreaterThan(0);
    expect(a.items.length).toBeLessThanOrEqual(5);
    for (let i = 1; i < a.items.length; i++) expect(a.items[i - 1]!.at >= a.items[i]!.at).toBe(true);
    expect(a.items[0]).toMatchObject({ who: "Payer", text: "proposed paying AP-0009 by bank transfer" });
  });
  it("the day's money in one row: cash, this week, due in seven days", () => {
    expect(v.answers.day.map((c) => [c.label, c.value])).toEqual([["Cash", "€48,210.37"], ["This week", expect.stringMatching(/^€[\d,.]+ in$/)], ["Due in 7 days", "€4,680.00"]]);
  });
  it("an answer not read or refused shows no figure, and the signature answer never says approved or signed", () => {
    const off = cockpitView({ ...sampleCockpitInput(NOW), approvals: { raw: null, why: "no connector" }, decisions: { raw: { items: "not a list" }, why: null } });
    expect(off.answers.sign).toMatchObject({ state: "not_read", ready: null, items: [], unreadableLine: null });
    expect(off.answers.sign.line).toBe("no connector");
    expect(off.answers.agents).toMatchObject({ state: "refused", count: null, items: [] });
    expect(answers({ tiles: off.tiles, sample: true }, null, null).sign.ready).toBeNull();
    for (const x of [v, off]) expect(JSON.stringify(x.answers.sign)).not.toMatch(/\bapproved\b|\bsigned\b/i);
  });
  it("its one main action opens Purser Cloud; the mark of the terms sits behind one function and is never a signed seal; the laptop card leaves payments out", () => {
    const js = read("ui/cockpit.js"), desk = read("ui/desk.js");
    expect(js).toContain('k.act("call.approvals.send_to_vault"');
    expect(js).toContain('label: "Open in Purser Cloud to sign"');
    expect(js.match(/Seal\.seal\(/g)).toHaveLength(1);
    expect(js).toContain("function signatureMark(el, sha)");
    expect(js).toContain('state: "waiting"');
    expect(js).not.toMatch(/state: "signed"/);
    // The laptop's card is the safe page's own answer (laptop.read, drawn by safe.js): one source, no second verdict.
    expect(js).toContain("window.PurserSafe.card(safe, k, r)");
    expect(js).not.toMatch(/"Safe"/);
    expect(desk).toContain('var safe = function (done) { peek("laptop.read", {}, done); };');
    // One clock: local time; UTC to the second only in the audit pages.
    expect(js.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "")).not.toMatch(/UTC/);
    expect(desk).toContain('if (APP === "audit") b.appendChild(clock);');
  });
});
