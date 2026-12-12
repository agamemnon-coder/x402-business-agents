// Files' explorer (appliance/workstation/src/files/explorer.ts): confined to the home and the user's own drives, links
// that lead out never followed, keys and sealed stores never opened, the freedesktop.org trash. The refusals first.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPath, explorer, modeString, parseLsblk, parseMounts, pdfMeta, sniffImage } from "../appliance/workstation/src/files/explorer.js";
import { sampleHome, samplePng } from "../appliance/workstation/branding/sampleHome.js";

const NOW = Date.UTC(2026, 11, 12, 12, 0, 0);
function world() {
  const base = mkdtempSync(join(tmpdir(), "purser-explorer-")), home = join(base, "max"), media = join(base, "media"), outside = join(base, "outside");
  for (const d of ["Documents/Deep/Deeper", "Pictures", ".ssh", ".local/share/purser", "Purser/Files"]) mkdirSync(join(home, d), { recursive: true });
  mkdirSync(join(media, "USB"), { recursive: true }); mkdirSync(outside, { recursive: true });
  writeFileSync(join(home, "Documents/a.txt"), "hello\n");
  writeFileSync(join(home, "Documents/Deep/Deeper/needle.md"), "# needle\n");
  writeFileSync(join(home, ".ssh/id_ed25519"), "not a real key, a test placeholder\n");
  writeFileSync(join(home, ".local/share/purser/files.key"), Buffer.alloc(32, 1));
  writeFileSync(join(outside, "secret.txt"), "outside the home\n");
  writeFileSync(join(media, "USB/photo.png"), samplePng(20, 10));
  symlinkSync(outside, join(home, "Documents/out"));
  symlinkSync(join(outside, "secret.txt"), join(home, "Documents/out.txt"));
  symlinkSync(join(home, ".ssh"), join(home, "Documents/keys"));
  symlinkSync(join(home, "Pictures"), join(home, "Documents/pics"));
  const ex = explorer({ home, user: "max", media: [media], mounts: () => "", lsblk: () => null, statfs: () => null, now: () => new Date(NOW) });
  return { base, home, media, outside, ex };
}
const refuses = (f: () => unknown, re: RegExp) => expect(f).toThrow(re);

describe("Files' explorer: confined to the home and the user's own drives", () => {
  it("refuses a path that is not absolute, has . or .., or a control character, before anything touches the disk", () => {
    for (const p of ["Documents", "", "/home/max/../../etc", "/home/max/./x", "/home/max/a\u0000b", "/home/max/a\nb", 42, null]) expect(() => checkPath(p), String(p)).toThrow();
    expect(checkPath("/home//max/")).toBe("/home/max");
  });
  it("refuses anything outside the home, even an existing folder, and lists the home", () => {
    const w = world();
    refuses(() => w.ex.list({ path: "/etc" }), /Outside your home/);
    refuses(() => w.ex.list({ path: w.outside }), /Outside your home/);
    refuses(() => w.ex.preview({ path: "/etc/passwd" }), /Outside your home/);
    refuses(() => w.ex.list({ path: `${w.home}/../outside` }), /\.\./);
    const l = w.ex.list({ path: w.home });
    expect(l.entries.map((e) => e.name).sort()).toEqual(["Documents", "Pictures", "Purser"]);
    expect(l.hiddenCount).toBeGreaterThanOrEqual(2);
    expect(l.crumbs[0]).toEqual({ name: "Home", path: w.home });
  });
  it("a symlink that leads out is listed as one and never followed; a link inside the home is", () => {
    const w = world();
    const d = w.ex.list({ path: join(w.home, "Documents") }), by = Object.fromEntries(d.entries.map((e) => [e.name, e]));
    expect(by.out).toMatchObject({ kind: "link", escapes: true });
    expect(by["out.txt"]).toMatchObject({ kind: "link", escapes: true });
    expect(by.keys).toMatchObject({ kind: "link", escapes: true });
    expect(by.pics).toMatchObject({ kind: "link", target: "dir" });
    refuses(() => w.ex.list({ path: join(w.home, "Documents/out") }), /leads outside your home/);
    refuses(() => w.ex.preview({ path: join(w.home, "Documents/out.txt") }), /leads outside your home/);
    refuses(() => w.ex.stat({ path: join(w.home, "Documents/out.txt"), hash: true }), /leads outside your home/);
    refuses(() => w.ex.preview({ path: join(w.home, "Documents/keys/id_ed25519") }), /sealed/);
    expect(w.ex.list({ path: join(w.home, "Documents/pics") }).entries).toEqual([]);
    // Renaming or trashing the link moves the link, never what it points at.
    w.ex.rename({ path: join(w.home, "Documents/out.txt"), name: "renamed-link.txt" });
    expect(readFileSync(join(w.outside, "secret.txt"), "utf8")).toBe("outside the home\n");
  });
  it("keys and sealed stores are listed, marked, and never opened, renamed or trashed", () => {
    const w = world();
    expect(w.ex.list({ path: w.home, hidden: true }).entries.find((e) => e.name === ".ssh")).toMatchObject({ sealed: true });
    refuses(() => w.ex.list({ path: join(w.home, ".ssh") }), /sealed/);
    refuses(() => w.ex.preview({ path: join(w.home, ".ssh/id_ed25519") }), /sealed/);
    refuses(() => w.ex.stat({ path: join(w.home, ".local/share/purser/files.key") }), /sealed/);
    refuses(() => w.ex.list({ path: join(w.home, "Purser/Files") }), /sealed/);
    refuses(() => w.ex.rename({ path: join(w.home, ".ssh"), name: "x" }), /sealed/);
    const t = w.ex.trash({ paths: [join(w.home, ".ssh/id_ed25519"), join(w.home, ".local/share/purser")] });
    expect(t.moved).toEqual([]);
    expect(t.refused.map((r) => r.why)).toEqual(["Keys and sealed stores are not changed here.", "Keys and sealed stores are not changed here."]);
    expect(existsSync(join(w.home, ".ssh/id_ed25519"))).toBe(true);
    expect(w.ex.search({ path: w.home, q: "id_", hidden: true }).results).toEqual([]);
  });
  it("a name is a name: a slash, .., a control character or 256 bytes are refused; the home and the trash stay put", () => {
    const w = world(), a = join(w.home, "Documents/a.txt");
    for (const name of ["../x", "a/b", "..", ".", "a\u0000", "a\u0007", "x".repeat(256)]) expect(() => w.ex.rename({ path: a, name }), name).toThrow();
    for (const name of ["../x", "a/b"]) expect(() => w.ex.mkdir({ path: w.home, name }), name).toThrow();
    refuses(() => w.ex.rename({ path: w.home, name: "elsewhere" }), /Outside your home|leads outside|stays where it is/);
    refuses(() => w.ex.rename({ path: join(w.home, "Documents/a.txt"), name: "Deep" }), /already there/);
    expect(w.ex.trash({ paths: [w.home] }).moved).toEqual([]);
    expect(existsSync(a)).toBe(true);
  });
  it("drives are read and previewed, never changed", () => {
    const w = world(), usb = join(w.media, "USB");
    expect(w.ex.list({ path: usb })).toMatchObject({ writable: false, crumbs: [{ name: "media", path: w.media }, { name: "USB", path: usb }] });
    expect(w.ex.preview({ path: join(usb, "photo.png") })).toMatchObject({ kind: "image", mime: "image/png", width: 20, height: 10 });
    refuses(() => w.ex.mkdir({ path: usb }), /read-only/);
    refuses(() => w.ex.rename({ path: join(usb, "photo.png"), name: "x.png" }), /read-only/);
    expect(w.ex.trash({ paths: [join(usb, "photo.png")] }).refused[0]!.why).toMatch(/read-only/);
  });
  it("new folders get a free name; a rename keeps the folder", () => {
    const w = world();
    expect(w.ex.mkdir({ path: w.home }).name).toBe("New folder");
    expect(w.ex.mkdir({ path: w.home }).name).toBe("New folder 2");
    expect(w.ex.rename({ path: join(w.home, "New folder"), name: "Invoices" })).toEqual({ path: join(w.home, "Invoices"), name: "Invoices" });
    expect(existsSync(join(w.home, "Invoices"))).toBe(true);
  });
});

describe("the desktop's own trash (freedesktop.org)", () => {
  it("moves into ~/.local/share/Trash/files with an info record; a second of the same name gets a new one; restores", () => {
    const w = world(), a = join(w.home, "Documents/a.txt");
    const r = w.ex.trash({ paths: [a] });
    expect(r.moved).toEqual([{ from: a, name: "a.txt" }]);
    const info = readFileSync(join(w.home, ".local/share/Trash/info/a.txt.trashinfo"), "utf8");
    expect(info).toMatch(/^\[Trash Info\]\nPath=\/.+\/Documents\/a\.txt\nDeletionDate=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\n$/);
    writeFileSync(a, "again\n");
    expect(w.ex.trash({ paths: [a] }).moved[0]!.name).toBe("a.2.txt");
    const t = w.ex.list({ path: join(w.home, ".local/share/Trash/files") });
    expect(t.trash).toBe(true);
    expect(t.entries.find((e) => e.name === "a.txt")!.trashed!.from).toBe(a);
    expect(w.ex.trash({ paths: [join(w.home, ".local/share/Trash/files/a.txt")] }).refused[0]!.why).toBe("Already in the trash.");
    writeFileSync(a, "third\n");
    refuses(() => w.ex.restore({ name: "a.txt" }), /there now/);
    w.ex.rename({ path: a, name: "b.txt" });
    expect(w.ex.restore({ name: "a.txt" })).toEqual({ path: a });
    expect(readFileSync(a, "utf8")).toBe("hello\n");
    expect(readdirSync(join(w.home, ".local/share/Trash/info"))).toEqual(["a.2.txt.trashinfo"]);
  });
  it("a restore record that points out of the home, or into a sealed place, is refused", () => {
    const w = world(), files = join(w.home, ".local/share/Trash/files"), info = join(w.home, ".local/share/Trash/info");
    mkdirSync(files, { recursive: true }); mkdirSync(info, { recursive: true });
    writeFileSync(join(files, "x"), "x"); writeFileSync(join(info, "x.trashinfo"), `[Trash Info]\nPath=${w.outside}/x\nDeletionDate=2026-12-01T10:00:00\n`);
    refuses(() => w.ex.restore({ name: "x" }), /not in your home/);
    writeFileSync(join(info, "x.trashinfo"), `[Trash Info]\nPath=${w.home}/.ssh/authorized_keys\nDeletionDate=2026-12-01T10:00:00\n`);
    refuses(() => w.ex.restore({ name: "x" }), /sealed/);
    writeFileSync(join(info, "x.trashinfo"), `[Trash Info]\nPath=${w.home}/Documents/../../outside/x\nDeletionDate=2026-12-01T10:00:00\n`);
    refuses(() => w.ex.restore({ name: "x" }), /\.\./);
    refuses(() => w.ex.restore({ name: "../x" }), /name|path/i);
  });
});

describe("search, details and previews: real answers, nothing run", () => {
  it("searches the folder or everything under it, skipping sealed places", () => {
    const w = world();
    expect(w.ex.search({ path: w.home, q: "needle", recursive: false }).results).toEqual([]);
    const r = w.ex.search({ path: w.home, q: "NEEDLE" });
    expect(r.results.map((x) => x.path)).toEqual([join(w.home, "Documents/Deep/Deeper/needle.md")]);
    expect(r.capped).toBeNull();
  });
  it("details: permissions as ls shows them, the owner, and the SHA-256 on demand", () => {
    const w = world(), a = join(w.home, "Documents/a.txt");
    const s = w.ex.stat({ path: a, hash: true });
    expect(s.sha256).toBe(createHash("sha256").update("hello\n").digest("hex"));
    expect(s.mode).toMatch(/^-[r-][w-][x-]/);
    expect(w.ex.stat({ path: a }).sha256).toBeNull();
    expect(modeString({ mode: 0o40750, isDirectory: () => true, isSymbolicLink: () => false })).toBe("drwxr-x---");
    expect(modeString({ mode: 0o104755, isDirectory: () => false, isSymbolicLink: () => false })).toBe("-rwsr-xr-x");
  });
  it("text as text, an image only by its magic number (never SVG), a PDF as its metadata, the rest as bytes", () => {
    const w = world(), d = join(w.home, "Documents");
    writeFileSync(join(d, "pic.svg"), "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");
    writeFileSync(join(d, "fake.png"), "not a png at all");
    writeFileSync(join(d, "blob.bin"), Buffer.from([0, 1, 2, 3, 255]));
    expect(w.ex.preview({ path: join(d, "a.txt") })).toMatchObject({ kind: "text", text: "hello\n" });
    expect(w.ex.preview({ path: join(d, "pic.svg") })).toMatchObject({ kind: "text" });
    expect(w.ex.preview({ path: join(d, "fake.png") })).toMatchObject({ kind: "text" });
    expect(w.ex.preview({ path: join(d, "blob.bin") })).toMatchObject({ kind: "binary", head: "00010203ff" });
    expect(sniffImage(Buffer.from("GIF89a\x10\x00\x08\x00", "latin1"))).toEqual({ mime: "image/gif", width: 16, height: 8 });
    expect(sniffImage(Buffer.from("<svg>"))).toBeNull();
    const m = pdfMeta(Buffer.from("%PDF-1.7\n1 0 obj << /Type /Page >> 2 0 obj << /Type /Pages >> 3 0 obj << /Type /Page /AA << /JS (x) >> >> << /Title (Board \\(Q4\\)) >>", "latin1"));
    expect(m).toMatchObject({ version: "1.7", pages: 2, javascript: true, encrypted: false, info: { Title: "Board (Q4)" } });
  });
  it("drives from /proc/mounts and lsblk: each device once, escapes undone, virtual ones left out", () => {
    const m = parseMounts("/dev/nvme0n1p3 /sysroot btrfs ro 0 0\n/dev/nvme0n1p3 / btrfs ro 0 0\n/dev/sda1 /run/media/max/MY\\040USB exfat rw 0 0\nproc /proc proc rw 0 0\n/dev/loop0 /var/lib/snap squashfs ro 0 0\n");
    expect(m).toEqual([{ dev: "/dev/nvme0n1p3", mount: "/", fs: "btrfs", ro: true }, { dev: "/dev/sda1", mount: "/run/media/max/MY USB", fs: "exfat", ro: false }]);
    expect(parseLsblk("{\"blockdevices\":[{\"name\":\"sda\",\"rm\":true,\"size\":100,\"children\":[{\"name\":\"sda1\",\"label\":\"MY USB\",\"size\":\"90\",\"rm\":false}]}]}").get("/dev/sda1")).toEqual({ label: "MY USB", size: 90, removable: true });
    expect(parseLsblk("not json").size).toBe(0);
  });
  it("the sample machine's home: places, Purser's folders, a removable drive that can be browsed, the trash", () => {
    const ex = explorer(sampleHome(NOW)), r = ex.roots();
    expect(r.places.map((p) => p.label)).toEqual(["Home", "Desktop", "Documents", "Downloads", "Pictures", "Music", "Videos"]);
    expect(r.purser.map((p) => p.label)).toEqual(["Purser", "Knowledge", "Office", "Exports"]);
    expect(r.drives.find((d) => d.dev === "/dev/sda1")).toMatchObject({ label: "MOVE", removable: true, browsable: true });
    expect(r.drives.find((d) => d.mount === "/")).toMatchObject({ browsable: false, readOnly: true });
    expect(r.trash.count).toBe(1);
    expect(ex.preview({ path: join(ex.home, "Documents/Finance/Board pack (sample).pdf") })).toMatchObject({ kind: "pdf", pages: 2, info: { Title: "Board pack, December (sample)" } });
  });
});
