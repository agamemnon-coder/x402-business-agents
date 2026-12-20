// Purser Files and Purser Terminal on the Workstation's desk (appliance/workstation/ui/files.js, ui/terminal.js,
// src/files/explorer.ts). The refusals first: a path with .., a link that leads out of the home, ~/.ssh and the other
// sealed places (the vault, Purser's key folders) are refused by the backend, and the page's Ctrl+L goes through the
// same call. Names are data: the pages set them with textContent only. The Terminal page (Purser Terminal's commands
// cheat-sheet) runs nothing: it copies a documented read-only command, or opens purser-terminal through terminal.open.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { ACTIONS, APPS } from "../appliance/workstation/src/actions.js";
import { explorer, LIMITS, SEALED } from "../appliance/workstation/src/files/explorer.js";
import { liveBackend } from "../appliance/workstation/src/live.js";
import { sampleBackend } from "../appliance/workstation/branding/sample.js";
import { FakeDocument, textOf, type FakeElement } from "./support/fakeDom.js";

const WS = "appliance/workstation";
const NOW = Date.UTC(2026, 11, 12, 12, 0, 0);
const read = (p: string) => readFileSync(p, "utf8");

/** A home with every sealed place, a link out of it, a link into ~/.ssh and a name that looks like markup. */
function world() {
  const base = mkdtempSync(join(tmpdir(), "purser-ws-files-")), home = join(base, "max"), outside = join(base, "outside");
  for (const d of ["Documents/Contracts", ".ssh", ".gnupg", ".local/share/purser", ".config/purser", ".config/credstore", "Purser/Files", "Purser/Passwords"]) mkdirSync(join(home, d), { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(home, "Documents/Contracts/Pilot contract.md"), "# Pilot contract\n\nSample.\n");
  writeFileSync(join(home, "Documents/<img src=x onerror=alert(1)>.txt"), "a name that looks like markup\n");
  writeFileSync(join(home, ".ssh/id_ed25519"), "a test placeholder, not a key\n");
  writeFileSync(join(home, ".gnupg/key-secret.gpg"), "a test placeholder\n");
  writeFileSync(join(home, ".local/share/purser/files.key"), Buffer.alloc(32, 1));
  writeFileSync(join(home, "Purser/Files/index.pqenc"), Buffer.alloc(16, 7));
  writeFileSync(join(outside, "secret.txt"), "outside the home\n");
  symlinkSync(outside, join(home, "Documents/out"));
  symlinkSync(join(outside, "secret.txt"), join(home, "Documents/out.txt"));
  symlinkSync(join(home, ".ssh"), join(home, "Documents/keys"));
  const ex = explorer({ home, user: "max", media: [], mounts: () => "", lsblk: () => null, statfs: () => null, now: () => new Date(NOW) });
  return { home, outside, ex };
}

describe("the backend refuses what Files must never open", () => {
  it("a path with .. (or .) is refused before anything touches the disk, whichever call carries it", () => {
    const w = world();
    for (const p of [`${w.home}/Documents/../.ssh`, `${w.home}/../outside`, `${w.home}/Documents/./Contracts`, `${w.home}/..`]) {
      expect(() => w.ex.list({ path: p }), p).toThrow(/\. or \.\./);
      expect(() => w.ex.preview({ path: p }), p).toThrow(/\. or \.\./);
      expect(() => w.ex.stat({ path: p }), p).toThrow(/\. or \.\./);
      expect(() => w.ex.search({ path: p, q: "secret" }), p).toThrow(/\. or \.\./);
    }
    expect(() => w.ex.list({ path: "Documents" })).toThrow(/absolute/);
    expect(() => w.ex.list({ path: "/etc" })).toThrow(/Outside your home/);
  });
  it("a link out of the home is listed and marked, never followed: not opened, not previewed, not searched", () => {
    const w = world();
    const docs = w.ex.list({ path: join(w.home, "Documents") }).entries;
    expect(docs.find((e) => e.name === "out")).toMatchObject({ kind: "link", escapes: true });
    expect(docs.find((e) => e.name === "out.txt")).toMatchObject({ kind: "link", escapes: true });
    expect(() => w.ex.list({ path: join(w.home, "Documents/out") })).toThrow(/link that leads outside/);
    expect(() => w.ex.preview({ path: join(w.home, "Documents/out.txt") })).toThrow(/link that leads outside/);
    expect(() => w.ex.stat({ path: join(w.home, "Documents/out.txt"), hash: true })).toThrow(/link that leads outside/);
    expect(w.ex.stat({ path: join(w.home, "Documents/out.txt") })).toMatchObject({ kind: "link", escapes: true, target: null });
    expect(w.ex.search({ path: w.home, q: "secret", hidden: true }).results).toEqual([]);
  });
  it("~/.ssh, ~/.gnupg, the vault and Purser's key folders are refused, also through a link, and skipped by search", () => {
    const w = world();
    for (const rel of [".ssh", ".gnupg", "Purser/Files", "Purser/Passwords", ".local/share/purser", ".config/purser", ".config/credstore"]) {
      expect(SEALED as readonly string[]).toContain(rel);
      expect(() => w.ex.list({ path: join(w.home, rel), hidden: true }), rel).toThrow(/Keys and sealed stores/);
    }
    expect(() => w.ex.preview({ path: join(w.home, ".ssh/id_ed25519") })).toThrow(/Keys and sealed stores/);
    expect(() => w.ex.stat({ path: join(w.home, ".ssh/id_ed25519") })).toThrow(/Keys and sealed stores/);
    expect(() => w.ex.preview({ path: join(w.home, ".local/share/purser/files.key") })).toThrow(/Keys and sealed stores/);
    expect(() => w.ex.list({ path: join(w.home, "Documents/keys") })).toThrow(/Keys and sealed stores/);
    expect(() => w.ex.search({ path: join(w.home, ".ssh"), q: "id" })).toThrow(/Keys and sealed stores/);
    const found = w.ex.search({ path: w.home, q: "e", hidden: true }).results.map((r) => r.path);
    expect(found.length).toBeGreaterThan(0);
    for (const p of found) for (const s of SEALED) expect(p.startsWith(join(w.home, s) + "/") || p === join(w.home, s), `${p} is in ${s}`).toBe(false);
    const home = w.ex.list({ path: w.home, hidden: true }).entries;
    expect(home.find((e) => e.name === ".ssh")).toMatchObject({ sealed: true });
  });
  it("search by name stays inside the folder and stops at its cap, saying so", () => {
    const w = world(), many = join(w.home, "Documents/Many");
    mkdirSync(many);
    for (let i = 0; i < LIMITS.results + 40; i++) writeFileSync(join(many, `match-${i}.txt`), "");
    const r = w.ex.search({ path: join(w.home, "Documents"), q: "match" });
    expect(r.results).toHaveLength(LIMITS.results);
    expect(r.capped).toBe(`the first ${LIMITS.results} matches`);
    expect(r.results.every((x) => x.path.startsWith(join(w.home, "Documents") + "/"))).toBe(true);
    expect(w.ex.search({ path: join(w.home, "Documents"), q: "Pilot" }).results.map((x) => x.name)).toEqual(["Pilot contract.md"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// The pages, run on the stand-in DOM with the desk's helpers (h, ui, act) as desk.js makes them.
type Ev = { key: string; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean; metaKey?: boolean };
function kit(doc: FakeDocument, actions: Set<string>, call: (id: string, body: unknown, done?: (r: Reply) => void) => void, toasts: string[]) {
  const add = (el: FakeElement, c: unknown) => { if (c === null || c === undefined || c === false) return; if (Array.isArray(c)) { c.forEach((x) => add(el, x)); return; } el.appendChild(typeof c === "string" || typeof c === "number" ? doc.createTextNode(String(c)) : c as FakeElement); };
  const h = (tag: string, attrs?: Record<string, unknown> | null, ...kids: unknown[]) => {
    const el = doc.createElement(tag), a = attrs ?? {};
    Object.assign(el, { style: {}, select: () => undefined, insertBefore: (n: FakeElement) => el.prepend(n) });
    for (const k of Object.keys(a)) {
      const v = a[k];
      if (k === "text") el.textContent = String(v);
      else if (k === "cls") el.className = String(v);
      else if (k === "style") continue;
      else if (k === "on") for (const [e, fn] of Object.entries(v as Record<string, () => void>)) el.addEventListener(e, fn);
      else if (k === "hidden") el.hidden = !!v;
      else if (k === "value") el.value = String(v);
      else if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v === true ? "" : String(v));
    }
    add(el, kids);
    return el;
  };
  const ui = (kind: string, label: unknown, fn: (ev: unknown) => void, extra?: Record<string, unknown>) => { const b = h("button", { type: "button", "data-ui": kind, ...(extra ?? {}) }); b.addEventListener("click", (e) => fn({ currentTarget: b, ...e })); add(b, label); return b; };
  const act = (id: string, run: (b: FakeElement) => void, o: { label?: string } = {}) => { if (!actions.has(id)) return null; const b = h("button", { type: "button", "data-action": id }); b.addEventListener("click", () => run(b)); add(b, o.label ?? id); return b; };
  return { h, ui, act, call, peek: call, toast: (m: string) => { toasts.push(m); }, upload: () => undefined, icon: () => h("i") };
}
interface Reply { ok: boolean; data?: unknown; message?: string }
function page(file: string, name: string, backend: (id: string, body: unknown) => Reply, actions = new Set(ACTIONS.map((a) => a.id)), extra: Record<string, unknown> = {}) {
  const doc = new FakeDocument(), toasts: string[] = [], copied: string[] = [], calls: { id: string; body: unknown }[] = [];
  const window: Record<string, unknown> = { localStorage: { getItem: () => null, setItem: () => undefined }, navigator: { clipboard: { writeText: (t: string) => { copied.push(t); return { then: (ok: () => void) => ok() }; } } }, getSelection: () => ({ removeAllRanges: () => undefined, addRange: () => undefined }), atob: (s: string) => Buffer.from(s, "base64").toString("latin1"), ...extra };
  Object.assign(doc, { createRange: () => ({ selectNodeContents: () => undefined }) });
  runInNewContext(read(join(WS, "ui", file)), { window, document: doc, setTimeout: (f: () => void) => { f(); return 0; }, clearTimeout: () => undefined, Blob: class {}, URL: {}, FileReader: class {} });
  const call = (id: string, body: unknown, done?: (r: Reply) => void) => { calls.push({ id, body }); const r = backend(id, body); if (done) done(r); };
  const box = doc.createElement("div");
  doc.body.append(box);
  (window[name] as { mount: (b: FakeElement, k: unknown) => void }).mount(box, kit(doc, actions, call, toasts));
  const key = (el: FakeElement, e: Ev) => { for (const fn of el.listeners.get("keydown") ?? []) fn({ type: "keydown", target: el, isTrusted: true, preventDefault: () => undefined, stopPropagation: () => undefined, ...e } as never); };
  return { doc, box, toasts, copied, calls, key, window };
}
/** The explorer behind the page, as purser-desk answers: a refusal is { ok: false, message }. */
const via = (ex: ReturnType<typeof explorer>) => (id: string, body: unknown): Reply => {
  const fns: Record<string, (b: unknown) => unknown> = { "explorer.roots": () => ex.roots(), "explorer.list": (b) => ex.list(b), "explorer.search": (b) => ex.search(b), "explorer.stat": (b) => ex.stat(b), "explorer.preview": (b) => ex.preview(b), "files.list": () => [] };
  try { return { ok: true, data: fns[id] ? fns[id]!(body) : null }; } catch (e) { return { ok: false, message: (e as Error).message }; }
};

describe("Files opens where another app asked (purser-app files <folder>, \"Show in Files\"), confined like Ctrl+L", () => {
  const at = (q: (home: string) => string) => { const w = world(); const p = page("files.js", "PurserFiles", via(w.ex), undefined, { location: { search: q(w.home) }, URLSearchParams }); return { ...w, ...p }; };
  const crumbsOf = (box: FakeElement) => textOf(box.querySelector(".fx-crumbs"));
  it("?at= opens that folder, &select= selects the item in it", () => {
    const f = at((h) => `?window=files&at=${encodeURIComponent(`${h}/Documents/Contracts`)}&select=${encodeURIComponent(`${h}/Documents/Contracts/Pilot contract.md`)}`);
    expect(crumbsOf(f.box)).toContain("Contracts");
    expect(f.calls.find((c) => c.id === "explorer.list")?.body).toMatchObject({ path: join(f.home, "Documents/Contracts") });
    const row = f.box.querySelectorAll(".fx-row").find((r) => r.getAttribute("title") === join(f.home, "Documents/Contracts/Pilot contract.md"));
    expect(row?.getAttribute("aria-selected")).toBe("true");
  });
  it("a folder the explorer refuses (~/.ssh, outside the home) opens the home instead, and says so", () => {
    for (const bad of [(h: string) => `${h}/.ssh`, () => "/etc"]) {
      const f = at((h) => `?window=files&at=${encodeURIComponent(bad(h))}`);
      expect(f.calls.filter((c) => c.id === "explorer.list").map((c) => (c.body as { path: string }).path)).toEqual([bad(f.home), f.home]);
      expect(f.toasts.join(" ")).toContain("Not opened here");
      expect(crumbsOf(f.box)).toContain("Home");
    }
  });
});

describe("Files: Ctrl+L, keyboard, Copy path; names are text", () => {
  const open = () => { const w = world(); const p = page("files.js", "PurserFiles", via(w.ex)); return { ...w, ...p, list: p.box.querySelector(".fx-list")!, loc: p.box.querySelector(".fx-loc")!, crumbs: p.box.querySelector(".fx-crumbs")! }; };
  const rowOf = (box: FakeElement, path: string) => box.querySelectorAll(".fx-row").find((r) => r.getAttribute("title") === path);
  it("opens the home; Ctrl+L shows the path as text, Enter goes there; ~/ is the home", () => {
    const f = open();
    expect(textOf(f.crumbs)).toContain("Home");
    expect(f.loc.hidden).toBe(true);
    f.key(f.box, { key: "l", ctrlKey: true });
    expect(f.loc.hidden).toBe(false);
    expect(f.crumbs.hidden).toBe(true);
    expect(f.loc.value).toBe(f.home);
    f.loc.value = "~/Documents/Contracts/";
    f.key(f.loc, { key: "Enter" });
    expect(f.calls.at(-1)).toEqual({ id: "explorer.list", body: { path: join(f.home, "Documents/Contracts"), hidden: false } });
    expect(f.loc.hidden).toBe(true);
    expect(textOf(f.crumbs)).toBe("Home/Documents/Contracts");
  });
  it("a typed path outside the home, with .., or into ~/.ssh is refused by the backend; the field stays open, the folder unchanged", () => {
    const f = open();
    for (const typed of ["/etc", "~/../outside", "~/.ssh", "~/Documents/out", "~/Purser/Files"]) {
      f.key(f.box, { key: "l", ctrlKey: true });
      f.loc.value = typed;
      f.key(f.loc, { key: "Enter" });
      expect(f.loc.hidden, typed).toBe(false);
      expect(textOf(f.crumbs), typed).toBe("Home");
      f.key(f.loc, { key: "Escape" });
      expect(f.loc.hidden).toBe(true);
    }
  });
  it("arrows select, Enter opens a folder, Backspace goes up", () => {
    const f = open();
    f.key(f.list, { key: "ArrowDown" });
    expect(rowOf(f.box, join(f.home, "Documents"))!.getAttribute("aria-selected")).toBe("true");
    f.key(f.list, { key: "Enter" });
    expect(textOf(f.crumbs)).toBe("Home/Documents");
    f.key(f.list, { key: "Backspace" });
    expect(textOf(f.crumbs)).toBe("Home");
  });
  it("the details pane: size, modified and type; Copy path (and Ctrl+Shift+C) copies the exact path, nothing is opened elsewhere", async () => {
    const f = open(), file = join(f.home, "Documents/Contracts/Pilot contract.md");
    f.loc.value = "~/Documents/Contracts"; f.key(f.box, { key: "l", ctrlKey: true }); f.loc.value = "~/Documents/Contracts"; f.key(f.loc, { key: "Enter" });
    await rowOf(f.box, file)!.click();
    const pane = f.box.querySelector(".fx-pane")!;
    expect(textOf(pane)).toContain("Pilot contract.md");
    for (const k of ["Size", "Modified", "Kind", "Path"]) expect(pane.querySelectorAll("dt").map((d) => textOf(d)), k).toContain(k);
    expect(textOf(pane)).toContain("Markdown");
    expect(textOf(pane)).toContain("hands no file to another app");
    const copyBtn = pane.querySelectorAll("button").find((b) => textOf(b) === "Copy path")!;
    await copyBtn.click();
    expect(f.copied).toEqual([file]);
    f.key(f.list, { key: "C", ctrlKey: true, shiftKey: true });
    expect(f.copied).toEqual([file, file]);
    expect(f.calls.map((c) => c.id).every((id) => id.startsWith("explorer.") || id === "files.list")).toBe(true);
  });
  it("a file name that looks like markup is text: no element is made from it", () => {
    const f = open();
    f.key(f.box, { key: "l", ctrlKey: true }); f.loc.value = "~/Documents"; f.key(f.loc, { key: "Enter" });
    const row = rowOf(f.box, join(f.home, "Documents/<img src=x onerror=alert(1)>.txt"))!;
    expect(textOf(row)).toContain("<img src=x onerror=alert(1)>.txt");
    expect(f.box.querySelectorAll("img")).toHaveLength(0);
    expect(textOf(rowOf(f.box, join(f.home, "Documents/out")))).toContain("LEADS OUT");
  });
  it("the pages never write markup", () => {
    for (const file of ["files.js", "terminal.js"]) expect(read(join(WS, "ui", file)), file).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  });
});

describe("Terminal: the documented commands, read-only, one Copy away; the system terminal through terminal.open", () => {
  const sample = sampleBackend(NOW);
  const backend = (id: string, body: unknown): Reply => id === "stack.commands" ? { ok: true, data: { commands: ["/usr/bin/purser-doctor", "/usr/libexec/purser/<b>purser-app</b>"] } } : id === "terminal.open" ? { ok: true, data: body } : { ok: false, message: "not here" };
  it("each command is documented where it says, and none of them changes anything", () => {
    const p = page("terminal.js", "PurserTerminal", backend);
    const cmds = (p.window.PurserTerminal as { COMMANDS: { cmd: string; doc: string }[] }).COMMANDS;
    expect(cmds.map((c) => c.cmd)).toEqual(expect.arrayContaining(["purser doctor", "run0 bootc status", "purser status"]));
    for (const c of cmds) {
      expect(read(c.doc), `${c.cmd} in ${c.doc}`).toContain(c.cmd.replace(/^run0 /, ""));
      expect(c.cmd, c.cmd).not.toMatch(/\b(rollback|switch|upgrade|restart|stop|rm|reset|enable|disable|--stage|--save)\b|[;&|<>`$]/);
    }
    expect(p.box.querySelectorAll(".tm-row").map((r) => r.getAttribute("data-cmd"))).toEqual(cmds.map((c) => c.cmd));
  });
  it("Copy copies the exact command; nothing is run", async () => {
    const p = page("terminal.js", "PurserTerminal", backend);
    const row = p.box.querySelectorAll(".tm-row").find((r) => r.getAttribute("data-cmd") === "run0 bootc status")!;
    await row.querySelector("button")!.click();
    expect(p.copied).toEqual(["run0 bootc status"]);
    expect(p.calls.map((c) => c.id)).toEqual(["stack.commands"]);
  });
  it("the terminal opens through the registry's terminal.open, in the home or the repository only", async () => {
    const p = page("terminal.js", "PurserTerminal", backend);
    const btns = p.box.querySelectorAll('[data-action="call.terminal.open"]');
    expect(btns.map((b) => textOf(b))).toEqual(["Open in your home", "Open in the repository"]);
    await btns[0]!.click(); await btns[1]!.click();
    expect(p.calls.slice(1)).toEqual([{ id: "terminal.open", body: { where: "home" } }, { id: "terminal.open", body: { where: "repo" } }]);
    await expect(liveBackend().calls["terminal.open"]({ where: "/etc" }, { role: "operator" })).rejects.toThrow();
    await expect(liveBackend().calls["terminal.open"]({ where: "home; rm -rf ~" }, { role: "operator" })).rejects.toThrow();
    expect((await sample.calls["terminal.open"]({ where: "home" }, { role: "operator" })).ok).toBe(true);
  });
  it("a role without terminal.open sees no button, and says so", () => {
    const p = page("terminal.js", "PurserTerminal", backend, new Set(ACTIONS.map((a) => a.id).filter((id) => id !== "call.terminal.open")));
    expect(p.box.querySelectorAll('[data-action="call.terminal.open"]')).toHaveLength(0);
    expect(textOf(p.box)).toContain("This role cannot open a terminal from here.");
  });
  it("the machine's program names are text, never markup", () => {
    const p = page("terminal.js", "PurserTerminal", backend);
    expect(textOf(p.box.querySelector(".tm-progs"))).toContain("/usr/libexec/purser/<b>purser-app</b>");
    expect(p.box.querySelectorAll("b")).toHaveLength(0);
  });
});

describe("Terminal is an app of the desk: a view, a window, a launcher, an icon", () => {
  it("is registered everywhere an app must be", () => {
    expect(APPS).toContain("terminal");
    expect(ACTIONS.find((a) => a.id === "open.terminal")).toMatchObject({ app: "terminal", kind: "open" });
    const desk = read(join(WS, "ui/desk.js"));
    expect(desk).toMatch(/\["terminal", viewTerminal\]/);
    expect(desk).toMatch(/terminal: "Terminal"/);
    expect(read(join(WS, "rootfs/usr/libexec/purser/purser-app"))).toMatch(/\bterminal: "Terminal"/);
    // The launcher starts the real terminal (purser-terminal); the page is its menu's cheat-sheet, a desktop action too.
    const dt = read(join(WS, "rootfs/usr/share/applications/os.purser.Terminal.desktop"));
    expect(dt).toMatch(/^Exec=\/usr\/libexec\/purser\/purser-terminal$/m);
    expect(dt).toMatch(/^Icon=os\.purser\.Terminal$/m);
    expect(dt).toMatch(/^Categories=System;TerminalEmulator;$/m);
    expect(dt).toMatch(/\[Desktop Action commands\]\nName=Commands cheat-sheet\nExec=\/usr\/libexec\/purser\/purser-app terminal$/m);
    expect(readdirSync(join(WS, "rootfs/usr/share/icons/hicolor/scalable/apps"))).toContain("os.purser.Terminal.svg");
    expect(read(join(WS, "ui/index.html"))).toContain('<script src="/terminal.js" defer></script>');
    expect(read(join(WS, "src/desk.ts"))).toContain('"terminal.js"');
  });
});
