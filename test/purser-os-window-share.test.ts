// P06-023: a throwaway window shares no clipboard, no folder and no network unless a person asks for it, for that one
// window (appliance/hardening/src/windowShare.ts). Over what is really started: the VM's own start file, and the .rdp file
// a remote desktop opens. An option it does not know, or one that kind of window never has, stops the start.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { convert, type RunEnv, vmSpec } from "../appliance/hardening/src/dispvm.js";
import { CLOSED, closedVm, sharesFor, ShareError, type WindowKind } from "../appliance/hardening/src/windowShare.js";
import { rdpFile, rdpName } from "../appliance/workstation/src/vps.js";

const SERVER = { ip: "203.0.113.25", user: "Administrator", name: "N1" };
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

describe("the choice for one window", () => {
  it("nothing asked is nothing shared, for every kind of window", () => {
    for (const k of ["document", "remote_desktop"] as const) for (const a of [undefined, {}, { clipboard: false, folder: false, network: false }]) expect(sharesFor(k, a)).toEqual(CLOSED);
  });
  it("a document window never shares anything, a remote desktop only the clipboard; anything else stops the start", () => {
    for (const s of ["clipboard", "folder", "network"]) expect(() => sharesFor("document", { [s]: true }), s).toThrow(/never shares its/);
    for (const s of ["folder", "network"]) expect(() => sharesFor("remote_desktop", { [s]: true }), s).toThrow(/never shares its/);
    for (const a of [{ printer: true }, { clipboard: "yes" }, { clipboard: 1 }, null, "clipboard", ["clipboard"], { Clipboard: true }]) expect(() => sharesFor("remote_desktop", a), JSON.stringify(a)).toThrow(ShareError);
    expect(() => sharesFor("toString" as WindowKind)).toThrow(/not known/);
    expect(sharesFor("remote_desktop", { clipboard: true })).toEqual({ clipboard: true, folder: false, network: false });
  });
});

describe("the throwaway VM's start file", () => {
  type Spec = Record<string, unknown> & { "boot-source": Record<string, unknown>; drives: Record<string, unknown>[] };
  const with_ = (f: (s: Spec) => void) => { const s = structuredClone(vmSpec()) as unknown as Spec; f(s); return () => closedVm(s); };
  it("the one that is started is closed", () => { expect(closedVm(vmSpec())).toEqual(vmSpec()); });
  it.each<[string, (s: Spec) => void]>([
    ["a network card", (s) => { s["network-interfaces"] = [{ iface_id: "eth0", host_dev_name: "tap0" }]; }],
    ["a socket to this machine (vsock)", (s) => { s.vsock = { guest_cid: 3, uds_path: "/v.sock" }; }],
    ["a metadata service", (s) => { s["mmds-config"] = { network_interfaces: ["eth0"] }; }],
    ["a fourth disk", (s) => { s.drives.push({ drive_id: "home", path_on_host: "/home.img", is_root_device: false, is_read_only: true }); }],
    ["a disk from outside its jail", (s) => { s.drives[1]!.path_on_host = "/../../home/anna/x"; }],
    ["its input writable", (s) => { s.drives[1]!.is_read_only = false; }],
    ["a disk that is a socket of another program", (s) => { s.drives[1]!.socket = "/run/vhost.sock"; }],
    ["a network on the kernel's line", (s) => { s["boot-source"].boot_args = "console=ttyS0 ip=dhcp"; }],
    ["a shared folder on the kernel's line", (s) => { s["boot-source"].boot_args = "rootfstype=virtiofs root=home"; }],
    ["more processor than it needs", (s) => { (s["machine-config"] as Record<string, unknown>).vcpu_count = 64; }],
  ])("%s stops the start", (_, f) => { expect(with_(f)).toThrow(/is not started/); });

  it("a conversion asked to share anything starts nothing and makes no jail; asked for nothing, what it writes is closed", () => {
    const root = mkdtempSync(join(tmpdir(), "window-")); dirs.push(root);
    const inbox = join(root, "var/lib/purser/dispvm/inbox"); mkdirSync(inbox, { recursive: true }); writeFileSync(join(inbox, "a.pdf"), "%PDF-1.7 x");
    let started: string | null = null;
    const env: RunEnv = { run: () => ({ status: 0, stdout: "", stderr: "" }), now: () => 0, log: () => {}, bootAndWait: (_, jail) => { started = readFileSync(join(jail, "vm-config.json"), "utf8"); return { ok: false, reason: "test" }; } };
    for (const share of [{ clipboard: true }, { network: true }, { folder: true }, { gpu: true }]) expect(() => convert("/var/lib/purser/dispvm/inbox/a.pdf", env, { root, share })).toThrow(ShareError);
    expect(started).toBeNull();
    expect(existsSync(join(root, "run")) ? readdirSync(join(root, "run")) : []).toEqual([]);
    convert("/var/lib/purser/dispvm/inbox/a.pdf", env, { root });
    expect(closedVm(JSON.parse(started!))).toEqual(vmSpec());
  });
});

describe("a remote desktop to the owner's own server", () => {
  const lines = (share?: unknown) => rdpFile(SERVER, share).split("\r\n").filter(Boolean);
  it("shares nothing: every direction the format knows is written as off, also those a program turns on by itself", () => {
    const l = lines();
    for (const k of ["redirectclipboard", "redirectdrives", "redirectprinters", "redirectcomports", "redirectsmartcards", "redirectwebauthn", "redirectlocation", "audiocapturemode"]) expect(l, k).toContain(`${k}:i:0`);
    for (const k of ["drivestoredirect", "usbdevicestoredirect", "devicestoredirect", "camerastoredirect"]) expect(l, k).toContain(`${k}:s:`);
    expect(new Set(l.map((x) => x.split(":")[0])).size).toBe(l.length);
  });
  it("the clipboard when asked, for that file alone; the next one is closed; anything else gives no file", () => {
    const open = lines({ clipboard: true });
    expect(open.filter((x) => !lines().includes(x))).toEqual(["redirectclipboard:i:1"]);
    expect(lines()).toContain("redirectclipboard:i:0");
    // The file stays on the disk: its name says which one shares.
    expect([rdpName(SERVER), rdpName(SERVER, { clipboard: false }), rdpName(SERVER, { clipboard: true })].map((x) => x.endsWith("-with-clipboard.rdp"))).toEqual([false, false, true]);
    for (const s of [{ folder: true }, { network: true }, { drives: true }]) expect(() => rdpFile(SERVER, s)).toThrow(ShareError);
  });
});
