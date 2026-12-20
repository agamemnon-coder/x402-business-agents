// Purser OS Workstation without Fedora on screen (ROADMAP P0 8, 28-33, 36; P1 121-149): the image build's visible-name
// check (purser-nofedora-check) and its allowlist of internal IDs, the build step that debrands the desktop image
// (purser-brand-image), the per-boot machine step (purser-brand-machine: host name, Fedora's Flatpak remote, the boot
// menu, the file system's label) and the syntax of every config they add. Checked as files and with faked tools:
// GRUB, GNOME, Flatpak and the firmware cannot run here. Refusals: a launcher, os-release, a dconf default, a console
// greeting or the splash that names Fedora fails the check; an owner's own GRUB file, a Flatpak with no verified copy
// on Flathub and a file system named by its label are left alone.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const WS = "appliance/workstation";
const ROOT = `${WS}/rootfs`;
const LIBEXEC = `${ROOT}/usr/libexec/purser`;
const read = (p: string) => readFileSync(p, "utf8");
const temp = () => mkdtempSync(join(tmpdir(), "purser-nofedora-"));
const put = (root: string, p: string, body: string) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), body); };
const check = (root: string) => spawnSync("bash", [`${LIBEXEC}/purser-nofedora-check`, root], { encoding: "utf8" });

/** A small image root that passes: Purser's os-release (ID stays fedora), its logo icons, a GDM logo, a Purser launcher. */
function cleanRoot() {
  const r = temp();
  put(r, "usr/lib/os-release", 'NAME="Purser OS Workstation"\nID=fedora\nPRETTY_NAME="Purser OS Workstation 45 (dev)"\nLOGO=purser-logo\nREDHAT_SUPPORT_PRODUCT="Fedora"\n');
  for (const n of ["purser-logo", "purser-logo-text", "purser-logo-text-dark"]) put(r, `usr/share/icons/hicolor/scalable/apps/${n}.svg`, "<svg/>");
  put(r, "etc/dconf/db/gdm.d/00-purser", "[org/gnome/login-screen]\nlogo='/usr/share/pixmaps/purser-login-logo.png'\n");
  put(r, "usr/share/applications/os.purser.Status.desktop", "[Desktop Entry]\nType=Application\nName=Purser Status\nExec=purser-app status\n");
  return r;
}

describe("purser-nofedora-check: the visible-name check", () => {
  it("passes on the image's own files (every launcher, dconf default, unit, greeting, browser page and the boot menu config)", () => {
    const r = check(ROOT);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("no Fedora name where a person looks");
    expect(check(cleanRoot()).status).toBe(0);
  });

  it("passes on the image's shape: GDM's dconf folder with its locks folder, and Purser's bookmarks where the browser reads them", () => {
    const r = cleanRoot();
    put(r, "etc/dconf/db/gdm.d/locks/00-purser", "/org/gnome/login-screen/logo\n");
    put(r, "usr/share/bookmarks/default-bookmarks.html", read(`${ROOT}/usr/share/purser/brand/default-bookmarks.html`));
    const out = check(r);
    expect(out.status, out.stderr).toBe(0);
  });

  it("allows only internal IDs: org.fedoraproject.* and the \\EFI\\fedora loader path; ID=fedora and REDHAT_* are not read", () => {
    const s = read(`${LIBEXEC}/purser-nofedora-check`);
    expect(s).toContain("ALLOW='org\\.fedoraproject\\.[A-Za-z0-9._-]+|\\\\EFI\\\\fedora\\\\?'");
    expect(s).toMatch(/grep -E '\^\(NAME\|PRETTY_NAME\|VARIANT\|LOGO\|DEFAULT_HOSTNAME\)='/);
    const r = cleanRoot();
    put(r, "etc/dconf/db/local.d/00-purser", "# Fedora's own apps are hidden (a comment is not shown)\n[org/gnome/shell]\nfavorite-apps=['org.fedoraproject.MediaWriter.desktop', 'org.mozilla.firefox.desktop']\n");
    put(r, "usr/lib/purser/grub/custom.cfg", "# chainloads nothing from \\EFI\\fedora\\\nset color_normal=light-gray/black\n");
    expect(check(r).status, check(r).stderr).toBe(0);
  });

  it("refuses a visible launcher named Fedora (any language, or an action), and lets a hidden one or one not shown in GNOME pass", () => {
    const cases: [string, number][] = [
      ["[Desktop Entry]\nName=Fedora Media Writer\nExec=x\n", 1],
      ["[Desktop Entry]\nName=Writer\nName[nl]=Fedora Schrijver\nExec=x\n", 1],
      ["[Desktop Entry]\nName=Writer\nComment=Write Fedora to a USB stick\nExec=x\n", 1],
      ["[Desktop Entry]\nName=Writer\nActions=docs;\n\n[Desktop Action docs]\nName=Fedora Docs\nExec=x\n", 1],
      ["[Desktop Entry]\nName=Fedora Media Writer\nNoDisplay=true\nExec=x\n", 0],
      ["[Desktop Entry]\nName=Fedora Media Writer\nHidden=true\n", 0],
      ["[Desktop Entry]\nName=Fedora Media Writer\nNotShowIn=GNOME;\n", 0],
      ["[Desktop Entry]\nName=Fedora Media Writer\nOnlyShowIn=KDE;\n", 0],
      ["[Desktop Entry]\nName=Writer\nExec=/usr/bin/fedora-writer\nIcon=org.fedoraproject.MediaWriter\n", 0],
    ];
    for (const [body, status] of cases) {
      const r = cleanRoot();
      put(r, "usr/share/applications/org.fedoraproject.MediaWriter.desktop", body);
      const out = check(r);
      expect(out.status, body).toBe(status);
      if (status) expect(out.stderr).toMatch(/\/usr\/share\/applications\/org\.fedoraproject\.MediaWriter\.desktop: .*Fedora/);
    }
  });

  it("refuses Fedora in os-release's names, /etc/system-release, a missing About logo, dconf and GDM, greetings, units and the splash", () => {
    const bad: [string, string][] = [
      ["usr/lib/os-release", 'NAME="Fedora Linux"\nID=fedora\nPRETTY_NAME="Fedora Linux 45 (Silverblue)"\nLOGO=purser-logo\n'],
      ["usr/lib/os-release", 'NAME="Purser OS Workstation"\nPRETTY_NAME="Purser OS"\nLOGO=fedora-logo-icon\n'],
      ["etc/system-release", "Fedora release 45 (Forty Five)\n"],
      ["etc/dconf/db/local.d/10-x", "[org/gnome/login-screen]\nbanner-message-text='Welcome to Fedora'\n"],
      ["etc/dconf/db/gdm.d/00-purser", "[org/gnome/login-screen]\nlogo='/usr/share/pixmaps/fedora-gdm-logo.png'\n"],
      ["etc/dconf/db/gdm.d/00-purser", "[org/gnome/desktop/interface]\ncolor-scheme='prefer-dark'\n"],
      ["etc/issue", "Fedora Linux 45 (Silverblue)\nKernel \\r on \\m\n"],
      ["usr/lib/motd.d/50-x", "Welcome to Fedora\n"],
      ["usr/lib/systemd/system/purser-x.service", "[Unit]\nDescription=Rename the Fedora entry\n"],
      ["etc/plymouth/plymouthd.conf", "[Daemon]\nTheme=bgrt\n"],
      ["boot/loader/entries/ostree-1.conf", "title Fedora Linux 45 (Silverblue) (ostree:0)\nlinux /x\n"],
      ["usr/lib64/firefox/distribution/distribution.ini", "[Global]\nid=fedora\nabout=Mozilla Firefox for Fedora\n"],
      ["etc/firefox/policies/policies.json", '{"policies":{"Homepage":{"URL":"https://start.fedoraproject.org/"}}}'],
    ];
    for (const [p, body] of bad) {
      const r = cleanRoot();
      put(r, p, body);
      const out = check(r);
      expect(out.status, `${p}: ${body}`).toBe(1);
      expect(out.stderr).toMatch(/visible Fedora name\(s\)/);
    }
    const noLogo = cleanRoot();
    spawnSync("rm", [join(noLogo, "usr/share/icons/hicolor/scalable/apps/purser-logo-text-dark.svg")]);
    expect(check(noLogo).stderr).toContain("LOGO icon purser-logo-text-dark.svg is missing");
  });

  it("warns, without failing, on Fedora artwork left under /usr/share", () => {
    const r = cleanRoot();
    put(r, "usr/share/pixmaps/fedora-gdm-logo.png", "x");
    const out = check(r);
    expect(out.status).toBe(0);
    expect(out.stderr).toMatch(/warning: 1 Fedora artwork file/);
  });
});

describe("purser-brand-image and the Containerfile: the desktop image debranded, then checked", () => {
  const cf = read(`${WS}/Containerfile`);
  const s = read(`${LIBEXEC}/purser-brand-image`);
  it("runs after the splash theme is set and before the initramfs, and enables the per-boot step", () => {
    expect(cf).toMatch(/plymouth-set-default-theme purser; \\\n\s+\/usr\/libexec\/purser\/purser-brand-image; \\\n\s+kver=/);
    expect(cf).toMatch(/systemctl enable [^;]*purser-brand-machine\.service/s);
    expect(cf).toMatch(/dnf -y swap \$ca --setopt=install_weak_deps=False fedora-logos generic-logos \|\| echo/);
    expect(s.trimEnd().split("\n").at(-1)).toBe("/usr/libexec/purser/purser-nofedora-check /");
    expect(spawnSync("bash", ["-n", `${LIBEXEC}/purser-brand-image`]).status).toBe(0);
  });
  it("names the system, the browsers and Software Purser's: system-release, Firefox's About line and bookmarks, Flatpaks only", () => {
    expect(s).toContain("printf 'Purser OS Workstation release %s (Purser)\\n'");
    expect(s).toContain('install -m 0644 "$B/firefox-distribution.ini" "$d/distribution.ini"');
    expect(s).toMatch(/libgs_plugin_fedora-pkgdb-collections\.so .*libgs_plugin_rpm-ostree\.so/);
    expect(s).toContain("systemctl mask flatpak-add-fedora-repos.service");
    // A package goes only when nothing needs it; GNOME Initial Setup's greeter mode stays, its first-login pages go.
    expect(s).toMatch(/rpm -e --test "\$p" >\/dev\/null 2>&1; then rpm -e "\$p"/);
    expect(s).toContain("gnome-initial-setup-first-login.desktop");
    expect(s).not.toMatch(/rpm -e[^\n]*gnome-initial-setup|dnf -y remove/);
    expect(s).toContain("grub2-script-check /usr/lib/purser/grub/custom.cfg");
  });
});

describe("the new config files' syntax", () => {
  it("the boot menu config: Purser's marker first, colours, the quiet boot, balanced blocks, no menu entry, no Fedora", () => {
    const g = read(`${ROOT}/usr/lib/purser/grub/custom.cfg`);
    expect(g.split("\n")[0]).toMatch(/^# purser-grub: /);
    for (const l of ["set color_normal=light-gray/black", "set menu_color_highlight=white/blue", "set timeout_style=hidden", "set timeout=1", "save_env boot_success"]) expect(g).toContain(l);
    const code = g.split("\n").filter((l) => l.trim() && !l.trim().startsWith("#")).map((l) => l.trim());
    expect(code.filter((l) => /^if /.test(l)).length).toBe(code.filter((l) => l === "fi").length);
    for (const l of code) expect(l, l).toMatch(/^(if \[ .* \]; then|elif \[ .* \]; then|else|fi|set [a-z_]+=[\w/.-]+|unset [a-z_]+|save_env [a-z_]+)$/);
    expect(code.join("\n")).not.toMatch(/menuentry|chainloader|insmod|terminal_output|fedora/i);
    // Hidden only after a good boot; a person's "show the menu once" wins.
    expect(g).toMatch(/if \[ -n "\$\{menu_show_once\}" \]; then[\s\S]*elif \[ "\$\{boot_success\}" = "1" -o "\$\{boot_indeterminate\}" = "1" \]; then\s+set timeout_style=hidden/);
  });
  it("JSON and JSONC parse: Firefox's policy (start page, no Fedora bookmarks), Chromium's, its first-run preferences, fastfetch", () => {
    const ff = JSON.parse(read(`${ROOT}/etc/firefox/policies/policies.json`)) as { policies: Record<string, unknown> };
    expect(ff.policies).toMatchObject({ Homepage: { URL: "file:///usr/share/purser/start/index.html", StartPage: "homepage" }, NewTabPage: false, NoDefaultBookmarks: true, OverrideFirstRunPage: "" });
    expect(existsSync(`${ROOT}/usr/share/purser/start/index.html`)).toBe(true);
    expect(JSON.parse(read(`${ROOT}/etc/chromium/policies/managed/purser-brand.json`))).toMatchObject({ HomepageIsNewTabPage: true, RestoreOnStartup: 5 });
    expect(JSON.parse(read(`${ROOT}/usr/share/purser/brand/chromium-initial_preferences.json`))).toMatchObject({ homepage_is_newtabpage: true });
    const ffc = JSON.parse(read(`${ROOT}/etc/xdg/fastfetch/config.jsonc`).replace(/^\s*\/\/.*$/gm, "")) as { logo: { source: string } };
    expect(existsSync(`${ROOT}${ffc.logo.source}`)).toBe(true);
  });
  it("the start page is one static file: a CSP with no script, nothing fetched", () => {
    const h = read(`${ROOT}/usr/share/purser/start/index.html`);
    expect(h).toContain(`content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"`);
    expect(h).not.toMatch(/<script|\son[a-z]+\s*=|<img|<link|src=|url\((?!#)/i);
    expect(h).toContain("Test money only.");
  });
  it("Firefox's distribution file and default bookmarks are Purser's; the dconf keyfile is groups and key=value lines", () => {
    const ini = read(`${ROOT}/usr/share/purser/brand/firefox-distribution.ini`);
    expect(ini).toMatch(/^\[Global\]\nid=purser-os\nversion=1\.0\nabout=Firefox for Purser OS$/m);
    expect(read(`${ROOT}/usr/share/purser/brand/default-bookmarks.html`)).toMatch(/^<!DOCTYPE NETSCAPE-Bookmark-file-1>/);
    const d = read(`${ROOT}/etc/dconf/db/local.d/10-purser-brand`);
    for (const l of d.split("\n").filter((x) => x.trim() && !x.startsWith("#"))) expect(l, l).toMatch(/^\[[a-zA-Z0-9/._-]+\]$|^[a-z0-9-]+=('[^']*'|\[('[^']*'(, )?)*\]|true|false|uint32 \d+)$/);
    // The terminal's one profile, named Purser, is the default; Software never offers the system's updates.
    expect(d).toMatch(/default-profile-uuid='([0-9a-f]{32})'\nprofile-uuids=\['\1'\][\s\S]*\[org\/gnome\/Ptyxis\/Profiles\/\1\]\nlabel='Purser'\npalette='purser'/);
    expect(d).toMatch(/\[org\/gnome\/software\][^[]*download-updates-notify=false/);
  });
  it("the console greets as Purser; the About page's logo exists as -text and -text-dark, self-contained", () => {
    expect(read(`${ROOT}/etc/issue`)).toMatch(/^Purser OS Workstation \\r \(\\m\) on \\l/);
    expect(read(`${ROOT}/usr/lib/motd.d/10-purser`)).toMatch(/^Purser OS Workstation/);
    for (const n of ["purser-logo-text", "purser-logo-text-dark"]) {
      const svg = read(`${ROOT}/usr/share/icons/hicolor/scalable/apps/${n}.svg`);
      expect(svg).toMatch(/^<svg[^>]*\sviewBox="0 0 120 30"/);
      expect(svg).toContain(">Purser OS</text>");
      expect(svg).not.toMatch(/<script|\son[a-z]+\s*=|\shref\s*=|<image|<foreignObject|url\((?!#)/i);
    }
    expect(read(`${ROOT}/usr/libexec/purser/purser-brand-os-release`)).toContain("LOGO=purser-logo");
  });
  it("the per-boot unit runs the script, which parses; no Purser unit description names Fedora", () => {
    const u = read(`${ROOT}/usr/lib/systemd/system/purser-brand-machine.service`);
    expect(u).toMatch(/^ExecStart=\/usr\/libexec\/purser\/purser-brand-machine$/m);
    expect(u).toMatch(/^Type=oneshot$/m);
    for (const f of ["purser-brand-machine", "purser-nofedora-check", "purser-brand-image"]) expect(spawnSync("bash", ["-n", `${LIBEXEC}/${f}`]).status, f).toBe(0);
    expect(read(`${ROOT}/usr/lib/systemd/system/purser-efi-label.service`)).not.toMatch(/Description=.*Fedora/);
  });
});

/** Fake flatpak, hostnamectl, findmnt, btrfs, grub2-editenv, mount in PATH; every call recorded. */
function fakeMachine(opts: { hostname?: string; flathubHas?: boolean; fstab?: string; customCfg?: string } = {}) {
  const dir = temp(), bin = join(dir, "bin"), log = join(dir, "calls.log"), boot = join(dir, "boot"), etc = join(dir, "etc");
  mkdirSync(bin); mkdirSync(join(boot, "grub2"), { recursive: true }); mkdirSync(etc);
  writeFileSync(join(etc, "hostname"), `${opts.hostname ?? "fedora"}\n`);
  writeFileSync(join(etc, "fstab"), opts.fstab ?? "UUID=1234 / btrfs subvol=root 0 0\n");
  writeFileSync(join(boot, "grub2", "grubenv"), "# GRUB Environment Block\n");
  if (opts.customCfg !== undefined) writeFileSync(join(boot, "grub2", "custom.cfg"), opts.customCfg);
  const state = join(dir, "flatpaks");
  writeFileSync(state, "org.gnome.Calculator fedora\norg.gnome.Maps fedora\n");
  const exe = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/bash\necho "${name} $*" >> "${log}"\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  exe("flatpak", `case "$1" in
  remotes) printf 'fedora\\nflathub\\n' ;;
  info) grep -q "^$3 " "${state}" ;;
  uninstall) [ "$2" = --system ] && [ -n "\${@: -1}" ] && sed -i "/^\${@: -1} /d" "${state}" ;;
  remote-info) ${opts.flathubHas === false ? "exit 1" : "exit 0"} ;;
  install) app=$(basename "$(dirname "$(dirname "\${@: -1}")")"); sed -i "s/^$app fedora$/$app flathub/" "${state}" ;;
  list) if [[ " $* " == *" --all "* ]]; then cut -d' ' -f2 "${state}"; else cat "${state}"; fi ;;
esac`);
  exe("hostnamectl", "");
  exe("findmnt", `case "$*" in *OPTIONS*) echo rw,relatime ;; *SOURCE,FSTYPE,LABEL*) echo "/dev/mapper/luks-1 btrfs fedora" ;; *TARGET*) echo /sysroot ;; esac`);
  exe("btrfs", "");
  exe("grub2-editenv", `[ "$2" = list ] && cat "$1" | grep -v '^#'; [ "$2" = set ] && echo "$3" >> "$1"; exit 0`);
  exe("grub2-script-check", "exit 0");
  exe("mount", "");
  const r = spawnSync("bash", [`${LIBEXEC}/purser-brand-machine`], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PURSER_BOOT: boot, PURSER_ETC: etc, PURSER_GRUB_CFG: `${ROOT}/usr/lib/purser/grub/custom.cfg` } });
  const calls = existsSync(log) ? read(log).trim().split("\n") : [];
  return { r, calls, boot, flatpaks: () => read(state) };
}

describe("purser-brand-machine: this machine's own names, at each boot", () => {
  it("renames Fedora's host name, moves kept Flatpaks to Flathub, removes the rest and deletes the fedora remote", () => {
    const m = fakeMachine();
    expect(m.r.status, m.r.stderr).toBe(0);
    expect(m.calls).toContain("hostnamectl set-hostname purser");
    expect(m.calls.join("\n")).toMatch(/flatpak uninstall --system --noninteractive -y org\.gnome\.Maps/);
    expect(m.calls).toContain("flatpak install --system --noninteractive -y --reinstall flathub app/org.gnome.Calculator/x86_64/stable");
    expect(m.flatpaks()).toBe("org.gnome.Calculator flathub\n");
    expect(m.calls).toContain("flatpak remote-delete --system --force fedora");
    // The same removal list as the first boot.
    const fb = read(`${LIBEXEC}/purser-ws-firstboot`), bm = read(`${LIBEXEC}/purser-brand-machine`);
    for (const app of /for app in ([^;]+);/.exec(fb)![1]!.replace(/\\\n/g, " ").split(/\s+/).filter(Boolean)) expect(bm, app).toContain(app);
  });
  it("writes Purser's boot menu config and hides the menu through the grub environment", () => {
    const m = fakeMachine();
    expect(read(join(m.boot, "grub2/custom.cfg"))).toBe(read(`${ROOT}/usr/lib/purser/grub/custom.cfg`));
    expect(read(join(m.boot, "grub2/grubenv"))).toContain("menu_auto_hide=2");
    expect(m.calls).toContain("btrfs filesystem label /sysroot purser");
  });
  it("refuses to touch what is not Fedora's: a host name the owner chose, an owner's custom.cfg, an app Flathub has no copy of, a label in use", () => {
    const m = fakeMachine({ hostname: "cfo-thinkpad", flathubHas: false, fstab: "LABEL=fedora / btrfs subvol=root 0 0\n", customCfg: "set timeout=10\n" });
    expect(m.r.status).toBe(0);
    expect(m.calls.join("\n")).not.toMatch(/hostnamectl set-hostname|--reinstall|remote-delete|btrfs filesystem label/);
    expect(m.flatpaks()).toBe("org.gnome.Calculator fedora\n");
    expect(read(join(m.boot, "grub2/custom.cfg"))).toBe("set timeout=10\n");
    expect(m.r.stdout).toContain("is the owner's own; kept");
    expect(m.r.stdout).toContain("remote fedora kept: something is still installed from it");
  });
});
