// Purser Browser: Firefox out of Purser OS Workstation, the Chromium the image already installs in its place, under
// Purser's managed policies (Chromium has full WebAuthn and passkey support, which Purser's sign-in and the Purser Key
// need). Checked as files and with faked programs: Chromium, GNOME and the image build cannot run here. Refusals: a
// Firefox left in the image, a Firefox launcher or a web handler other than Purser Browser fails the image's check; the
// wrapper refuses a flag that loosens the sandbox; the Cloud profile is never opened without its own policies.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { browserIcon } from "../appliance/workstation/branding/browserIcon.js";
import { FAMILY } from "../appliance/workstation/branding/icons.js";

const WS = "appliance/workstation";
const ROOT = `${WS}/rootfs`;
const read = (p: string) => readFileSync(p, "utf8");
const R = (p: string) => read(join(ROOT, p));
const temp = () => mkdtempSync(join(tmpdir(), "purser-browser-"));
const cf = read(`${WS}/Containerfile`);
const POLICY = "etc/chromium/policies/managed/purser.json";
const CLOUD = "usr/lib/purser/cloud-browser/zz-purser-cloud-profile.json";
const SLOT = "etc/chromium/policies/managed/zz-purser-cloud-profile.json";
const UBOL = "ddkjiahejlhfcafbddmgiahcphecmpfh";
const pol = () => JSON.parse(R(POLICY)) as Record<string, unknown>;

describe("Firefox is not in the image; Chromium is, and its own launcher is hidden", () => {
  it("the full profile installs chromium, removes firefox and firefox-langpacks, and fails the build if Firefox is still there", () => {
    expect(cf.split("\n").find((l) => /dnf -y install .*\$common chromium /.test(l))).toBeTruthy();
    expect(cf).toContain(`for p in firefox firefox-langpacks; do if rpm -q "$p" >/dev/null 2>&1; then dnf -y remove "$p"; fi; done; \\`);
    expect(cf).toContain("rm -rf /usr/lib64/firefox /usr/lib/firefox /etc/firefox;"); // what the package leaves behind (the build found /usr/lib64/firefox after dnf remove)
    expect(cf).toContain(`if rpm -q firefox >/dev/null 2>&1 || [ -e /usr/bin/firefox ]; then echo "Firefox is still in the image: Purser Browser is the browser" >&2; exit 1; fi; \\`);
    expect(cf).not.toMatch(/dnf[^\n]* install [^\n]*\bfirefox\b/);
    // Removed in the full profile only (the smoke profile has no desktop): after the install, before the profile's else.
    const full = cf.slice(cf.indexOf('if [ "$PROFILE" = full ]; then'), cf.indexOf("    else \\"));
    expect(full).toContain("dnf -y remove \"$p\"");
  });
  it("Chromium's own launcher is hidden at build (NoDisplay), and the build fails if it cannot be found", () => {
    expect(cf).toContain(`for f in /usr/share/applications/chromium-browser.desktop /usr/share/applications/chromium.desktop; do if [ -f "$f" ]; then desktop-file-edit --set-key=NoDisplay --set-value=true "$f"; hid=1; fi; done; \\`);
    expect(cf).toMatch(/\[ "\$hid" = 1 \] \|\| \{ echo "Chromium's own launcher was not found to hide/);
    expect(cf).toContain("      rpm -q chromium bubblewrap; test -x /usr/bin/bwrap; \\");
  });
  it("no Firefox policy, distribution file or launcher is left in the image's files", () => {
    for (const p of ["etc/firefox", "usr/lib64/firefox", "usr/share/purser/brand/firefox-distribution.ini", "usr/share/applications/firefox.desktop", "usr/share/applications/org.mozilla.firefox.desktop"]) expect(existsSync(join(ROOT, p)), p).toBe(false);
    expect(R("usr/libexec/purser/purser-brand-image")).not.toMatch(/firefox\/distribution|firefox-distribution/);
    expect(readdirSync(join(ROOT, "etc/chromium/policies/managed")).sort()).toEqual(["purser-brand.json", "purser.json", "zz-purser-cloud-profile.json"]);
  });
});

describe("Purser Browser is the default for the web", () => {
  const mime = R("etc/xdg/mimeapps.list");
  it("/etc/xdg/mimeapps.list names os.purser.Browser.desktop for http, https and HTML, in [Default Applications]", () => {
    const defaults = mime.slice(mime.indexOf("[Default Applications]"));
    for (const t of ["x-scheme-handler/http", "x-scheme-handler/https", "text/html", "application/xhtml+xml"]) expect(defaults).toMatch(new RegExp(`^${t.replace("/", "\\/").replace("+", "\\+")}=os\\.purser\\.Browser\\.desktop$`, "m"));
    const entries = mime.split("\n").filter((x) => x.trim() && !x.startsWith("#")).join("\n");
    expect(entries).not.toMatch(/firefox|chromium/i);
    for (const l of mime.split("\n").filter((x) => x.trim() && !x.startsWith("#"))) expect(l, l).toMatch(/^\[[A-Za-z ]+\]$|^[a-z0-9+./-]+=[A-Za-z0-9._;-]+$/);
  });
  it("the launcher: Purser Browser, a web browser, the wrapper, its own icon (the globe as a navy family tile), the web's types", () => {
    const d = R("usr/share/applications/os.purser.Browser.desktop");
    expect(d).toMatch(/^Name=Purser Browser$/m);
    expect(d).toMatch(/^GenericName=Web browser$/m);
    expect(d).toMatch(/^Exec=\/usr\/libexec\/purser\/purser-browser %U$/m);
    expect(d).toMatch(/^Icon=os\.purser\.Browser$/m);
    expect(d).toMatch(/^StartupWMClass=os\.purser\.Browser$/m);
    expect(d).toMatch(/^Categories=Network;WebBrowser;$/m);
    for (const t of ["text/html", "x-scheme-handler/http", "x-scheme-handler/https"]) expect(d).toMatch(new RegExp(`^MimeType=.*${t.replace("/", "\\/")};`, "m"));
    expect(d).not.toMatch(/^NoDisplay=/m);
    expect(R("usr/share/icons/hicolor/scalable/apps/os.purser.Browser.svg")).toBe(browserIcon());
    expect(browserIcon()).toContain(`stop-color="${FAMILY.navy.bg[0]}"`);
    const v = spawnSync("desktop-file-validate", [join(ROOT, "usr/share/applications/os.purser.Browser.desktop")], { encoding: "utf8" });
    if (!v.error) expect(v.status, v.stdout + v.stderr).toBe(0);
  });
  it("the dock and the grid: Purser Browser where Firefox was, in the Work folder; Chromium's launcher in no folder", () => {
    const d = R("etc/dconf/db/local.d/00-purser");
    const fav = /^favorite-apps=(.*)$/m.exec(d)![1]!;
    expect(fav).toContain("'os.purser.Browser.desktop'");
    expect(d).not.toMatch(/org\.mozilla\.firefox|chromium-browser\.desktop/);
    expect(d).toMatch(/\[org\/gnome\/desktop\/app-folders\/folders\/purser-work\]\nname='Work'\ntranslate=false\napps=\[[^\]]*'os\.purser\.Browser\.desktop'/);
  });
});

describe("Chromium's managed policy (/etc/chromium/policies/managed/purser.json)", () => {
  const START = "file:///usr/share/purser/start/index.html";
  const WANT: Record<string, unknown> = {
    HomepageLocation: START, NewTabPageLocation: START, HttpsOnlyMode: "force_enabled", PostQuantumKeyAgreementEnabled: true,
    // No telemetry, metrics or crash upload (crash reports ride on the metrics consent on Linux), no feedback.
    MetricsReportingEnabled: false, UrlKeyedAnonymizedDataCollectionEnabled: false, UserFeedbackAllowed: false, FeedbackSurveysEnabled: false, DomainReliabilityAllowed: false,
    SyncDisabled: true, BrowserSignin: 0,
    // Safe Browsing on its standard level: hash prefixes checked against a local list, no full URL sent; enhanced off.
    SafeBrowsingProtectionLevel: 1, SafeBrowsingExtendedReportingEnabled: false, SafeBrowsingProxiedRealTimeChecksAllowed: false, DownloadRestrictions: 4,
    DnsOverHttpsMode: "off", PasswordManagerEnabled: false, AutofillCreditCardEnabled: false, BlockThirdPartyCookies: true, BrowserThemeColor: "#0a1020",
    DefaultSearchProviderEnabled: true, DefaultSearchProviderName: "DuckDuckGo", DefaultSearchProviderSearchURL: "https://duckduckgo.com/?q={searchTerms}", SearchSuggestEnabled: false,
    ExtensionInstallBlocklist: ["*"], NativeMessagingBlocklist: ["*"], NativeMessagingAllowlist: ["com.purser.pq_key_host"], NativeMessagingUserLevelHosts: false,
    DefaultGeolocationSetting: 2, DefaultNotificationsSetting: 2, DefaultWebUsbGuardSetting: 2, DefaultWebHidGuardSetting: 2, DefaultSerialGuardSetting: 2,
  };
  it.each(Object.entries(WANT))("%s", (k, v) => expect(pol()[k]).toEqual(v));
  it("extensions: everything blocked but Purser's list, uBlock Origin Lite installed (Firefox had uBlock Origin) and the Purser Key allowed", () => {
    const p = pol();
    expect(p.ExtensionInstallAllowlist).toEqual([UBOL, "@EXTENSION_ID@"]);
    expect(p.ExtensionSettings).toMatchObject({ "*": { installation_mode: "blocked" }, [UBOL]: { installation_mode: "normal_installed", update_url: "https://clients2.google.com/service/update2/crx" } });
    expect(p.BlockExternalExtensions).toBe(true);
  });
  it("the Firefox policy's intent carried over: Purser's bookmarks, the start page, no saved forms or passwords, permissions asked", () => {
    const p = pol();
    expect(p.ManagedBookmarks).toEqual([{ toplevel_name: "Purser OS" }, expect.objectContaining({ name: "Purser OS Workstation" }), expect.objectContaining({ name: "Install and update" })]);
    expect(p).toMatchObject({ AutofillAddressEnabled: false, ImportSavedPasswords: false, PrivacySandboxAdTopicsEnabled: false, PrivacySandboxPromptEnabled: false });
    expect(existsSync(join(ROOT, "usr/share/purser/start/index.html"))).toBe(true);
  });
  it("it is an everyday browser: no fetch proxy, downloads only scanned (not blocked), and nothing turns WebAuthn or passkeys off", () => {
    const p = pol();
    expect(p).not.toHaveProperty("ProxySettings");
    expect(p).not.toHaveProperty("DeveloperToolsAvailability");
    expect(p.DownloadRestrictions).not.toBe(3);
    expect(Object.keys(p).filter((k) => /webauthn|securitykey|passkey/i.test(k))).toEqual([]);
    expect(p).not.toHaveProperty("DefaultJavaScriptJitSetting");
  });
  it("one file sets each policy: none of purser.json's keys is also in purser-brand.json (Chromium keeps the last file's on a conflict)", () => {
    const brand = JSON.parse(R("etc/chromium/policies/managed/purser-brand.json")) as Record<string, unknown>;
    expect(Object.keys(brand).filter((k) => k in pol())).toEqual([]);
    expect(brand).toMatchObject({ HomepageIsNewTabPage: true, RestoreOnStartup: 5 });
    expect(brand).not.toHaveProperty("ImportBookmarks"); // the owner's Migrate step imports ~/Windows/bookmarks.html
  });
  it("the build fills @EXTENSION_ID@ with a valid id, or removes it; either way the files parse and no placeholder is left", () => {
    expect(cf).toContain(`printf %s "$EXTENSION_ID" | grep -Eqx '[a-p]{32}' || { echo "EXTENSION_ID is not an extension id" >&2; exit 1; }; sed -i "s/@EXTENSION_ID@/$EXTENSION_ID/g" "$f"; \\`);
    expect(cf).toContain(`else sed -i -e 's/, "@EXTENSION_ID@"//g' -e 's/"@EXTENSION_ID@"//g' "$f"; fi; \\`);
    expect(cf).toContain(`for f in /etc/chromium/policies/managed/purser.json /usr/lib/purser/cloud-browser/zz-purser-cloud-profile.json; do \\`);
    const d = temp(), id = "a".repeat(32);
    for (const src of [POLICY, CLOUD]) {
      const filled = join(d, "filled.json"), empty = join(d, "empty.json");
      writeFileSync(filled, R(src)); writeFileSync(empty, R(src));
      expect(spawnSync("sed", ["-i", `s/@EXTENSION_ID@/${id}/g`, filled]).status).toBe(0);
      expect(spawnSync("sed", ["-i", "-e", 's/, "@EXTENSION_ID@"//g', "-e", 's/"@EXTENSION_ID@"//g', empty]).status).toBe(0);
      const f = JSON.parse(read(filled)) as Record<string, unknown>, e = JSON.parse(read(empty)) as Record<string, unknown>;
      expect(f.ExtensionInstallAllowlist, src).toContain(id);
      expect(e.ExtensionInstallAllowlist, src).toEqual(src === POLICY ? [UBOL] : []);
      expect(read(filled) + read(empty)).not.toContain("@EXTENSION_ID@");
    }
  });
});

describe("the Purser Cloud profile keeps its stricter policies, for that process alone", () => {
  const s = R("usr/libexec/purser/purser-cloud-browser");
  it("the overlay: the fetch proxy, no downloads, no developer tools, no clipboard reads, no screen capture, no extension but the Purser Key", () => {
    const c = JSON.parse(R(CLOUD)) as Record<string, unknown>;
    expect(c).toMatchObject({
      ProxySettings: { ProxyMode: "fixed_servers", ProxyServer: "127.0.0.1:8452", ProxyBypassList: "<-loopback>" }, ExtensionInstallAllowlist: ["@EXTENSION_ID@"],
      ExtensionSettings: { "*": { installation_mode: "blocked", blocked_install_message: expect.any(String) } },
      DeveloperToolsAvailability: 2, DownloadRestrictions: 3, DefaultClipboardSetting: 2, ScreenCaptureAllowed: false, RemoteDebuggingAllowed: false,
    });
    // What the Cloud profile must have does not rest on purser.json alone: each is in its own file too, with the same value.
    for (const k of ["DnsOverHttpsMode", "NativeMessagingBlocklist", "NativeMessagingAllowlist", "PasswordManagerEnabled", "AutofillAddressEnabled", "AutofillCreditCardEnabled", "BrowserSignin", "SyncDisabled", "MetricsReportingEnabled",
      "DefaultGeolocationSetting", "DefaultNotificationsSetting", "DefaultWebUsbGuardSetting", "DefaultWebHidGuardSetting", "DefaultSerialGuardSetting"]) expect(c[k], k).toEqual(pol()[k]);
    // The image's slot is empty (the everyday browser sees no Cloud rule) and sorts after purser.json, so it wins there.
    expect(JSON.parse(R(SLOT))).toEqual({});
    expect(["purser-brand.json", "purser.json", "zz-purser-cloud-profile.json"].sort().at(-1)).toBe("zz-purser-cloud-profile.json");
  });
  it("binds the overlay read-only over the slot with bwrap, and refuses without bwrap or the overlay; parses with sh -n", () => {
    expect(spawnSync("sh", ["-n", join(ROOT, "usr/libexec/purser/purser-cloud-browser")]).status).toBe(0);
    expect(s).toContain(`bwrap --dev-bind / / --ro-bind "$pol" "$slot" -- \\`);
    expect(s).toContain(`pol=/usr/lib/purser/cloud-browser/zz-purser-cloud-profile.json`);
    expect(s).toContain(`slot=/etc/chromium/policies/managed/zz-purser-cloud-profile.json`);
    expect(s).not.toMatch(/--no-sandbox|--disable-seccomp|--unshare-user-try|--disable-userns|--seccomp/);
    const home = temp(), bin = join(home, "bin");
    mkdirSync(join(home, ".config/purser"), { recursive: true }); mkdirSync(bin);
    writeFileSync(join(home, ".config/purser/settings.json"), '{"cloud_host": "cloud.purser.example"}');
    for (const b of ["systemd-run", "chromium-browser"]) { writeFileSync(join(bin, b), "#!/bin/sh\necho ran >&2\nexit 0\n"); chmodSync(join(bin, b), 0o755); }
    const run = (url: string) => spawnSync("sh", [join(ROOT, "usr/libexec/purser/purser-cloud-browser"), url], { encoding: "utf8", env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` } });
    expect(run("https://evil.example/").status).toBe(2);
    const noBwrap = run("https://cloud.purser.example/approve");
    if (!existsSync("/usr/lib/purser/cloud-browser/zz-purser-cloud-profile.json")) {
      expect(noBwrap.status).toBe(2);
      expect(noBwrap.stderr).toMatch(/the Cloud profile's policies cannot be put in place/);
      expect(noBwrap.stderr).not.toContain("ran");
    }
  });
});

describe("the wrapper /usr/libexec/purser/purser-browser", () => {
  const W = join(ROOT, "usr/libexec/purser/purser-browser");
  const s = read(W);
  /** The wrapper with chromium-browser and purser-cloud-browser replaced by fakes that record what they were given. */
  function fake(cloudHost?: string) {
    const d = temp(), home = join(d, "home"), log = join(d, "args"), cloud = join(d, "cloud");
    mkdirSync(home);
    if (cloudHost) { mkdirSync(join(home, ".config/purser"), { recursive: true }); writeFileSync(join(home, ".config/purser/settings.json"), `{"cloud_host": "${cloudHost}"}`); }
    writeFileSync(join(d, "chromium"), `#!/bin/sh\nprintf '%s\\n' "$@" > "${log}"\nprintf 'CHROME_DESKTOP=%s\\nCHROMIUM_FLAGS=%s\\nCHROMIUM_USER_FLAGS=[%s]\\nCHROME_DEVEL_SANDBOX=%s\\n' "$CHROME_DESKTOP" "$CHROMIUM_FLAGS" "$CHROMIUM_USER_FLAGS" "$CHROME_DEVEL_SANDBOX" >> "${log}"\n`); chmodSync(join(d, "chromium"), 0o755);
    writeFileSync(join(d, "cloud-browser"), `#!/bin/sh\nprintf '%s\\n' "$@" >> "${cloud}"\n`); chmodSync(join(d, "cloud-browser"), 0o755);
    const w = s.replace("  /usr/bin/chromium-browser --class", `  ${join(d, "chromium")} --class`).replace("/usr/libexec/purser/purser-cloud-browser \"$a\" &", `${join(d, "cloud-browser")} "$a" &`);
    expect(w).not.toContain("/usr/bin/chromium-browser --class");
    writeFileSync(join(d, "w"), w); chmodSync(join(d, "w"), 0o755);
    const run = (args: string[], env: Record<string, string> = {}) => spawnSync("bash", [join(d, "w"), ...args], { encoding: "utf8", env: { HOME: home, PATH: "/usr/bin:/bin", ...env } });
    return { home, log, cloud, run };
  }
  it("passes bash -n and shellcheck, is executable, and its chromium line adds no flag that loosens the sandbox", () => {
    expect(spawnSync("bash", ["-n", W]).status).toBe(0);
    const sc = spawnSync("shellcheck", ["-s", "bash", W], { encoding: "utf8" });
    if (!sc.error) expect(sc.status, sc.stdout).toBe(0);
    expect(statSync(W).mode & 0o111).toBe(0o111);
    const exec = s.slice(s.indexOf("exec env "));
    expect(exec).not.toMatch(/--no-sandbox|--disable-(setuid-|gpu-|seccomp-filter-|namespace-)?sandbox|--disable-web-security|--disable-site-isolation|--remote-debugging|--no-zygote|--single-process|--allow-running-insecure-content|--ignore-certificate-errors/);
    expect(s).toMatch(/full WebAuthn and passkey support/);
    expect(pol().RemoteDebuggingAllowed).toBe(false);
  });
  it("starts Chromium as os.purser.Browser, on Wayland, with its own 0700 profile under the owner's home, and passes the URL on", () => {
    const f = fake();
    const r = f.run(["--new-window", "https://example.org/"], { WAYLAND_DISPLAY: "wayland-0" });
    expect(r.status, r.stderr).toBe(0);
    const args = read(f.log).trim().split("\n");
    expect(args.slice(0, 7)).toEqual(["--class=os.purser.Browser", `--user-data-dir=${f.home}/.local/share/purser-browser`, "--ozone-platform=wayland", "--no-first-run", "--no-default-browser-check", "--new-window", "https://example.org/"]);
    expect(args).toContain("CHROME_DESKTOP=os.purser.Browser.desktop");
    expect(statSync(join(f.home, ".local/share/purser-browser")).mode & 0o777).toBe(0o700);
    // No Wayland session: Chromium chooses (it never forces X11 on its own).
    expect(f.run(["--incognito", "file:///home/x/page.html", "about:blank"]).status).toBe(0);
    expect(read(f.log)).toMatch(/--ozone-platform-hint=auto\n--no-first-run\n--no-default-browser-check\n--incognito\nfile:\/\/\/home\/x\/page\.html\nabout:blank\n/);
  });
  it("no switch reaches Chromium from the environment: CHROMIUM_FLAGS, a sandbox path or chromium.conf's flags (CHROMIUM_USER_FLAGS blank)", () => {
    const f = fake();
    const r = f.run(["https://example.org/"], { CHROMIUM_FLAGS: "--no-sandbox", CHROMIUM_USER_FLAGS: "--remote-debugging-port=9222", CHROME_DEVEL_SANDBOX: "/tmp/evil" });
    expect(r.status, r.stderr).toBe(0);
    const log = read(f.log);
    expect(log).toContain("CHROMIUM_FLAGS=\n");
    expect(log).toContain("CHROMIUM_USER_FLAGS=[ ]");
    expect(log).toContain("CHROME_DEVEL_SANDBOX=\n");
    expect(log).not.toMatch(/no-sandbox|remote-debugging|evil/);
  });
  it.each([
    "--no-sandbox", "-no-sandbox", "--disable-gpu-sandbox", "--disable-web-security", "--remote-debugging-port=9222", "-remote-debugging-port=9222",
    "--user-data-dir=/tmp/x", "-user-data-dir=/tmp/x", "--load-extension=/tmp/e", "-load-extension=/tmp/e", "--renderer-cmd-prefix=gdb", "--gpu-launcher=/tmp/x",
    "--utility-cmd-prefix=/tmp/x", "--browser-subprocess-path=/tmp/x", "--no-zygote", "--single-process", "--ignore-certificate-errors",
    "--allow-running-insecure-content", "--proxy-server=evil:1", "--host-resolver-rules=MAP * evil", "--disable-features=HttpsUpgrades", "-incognito",
    "javascript:alert(1)", "data:text/html,x", "chrome://settings", "/etc/passwd", "evil.example",
  ])("refuses %s from a caller (an allowlist), and starts nothing", (arg) => {
    const f = fake();
    const r = f.run([arg]);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("is not allowed");
    expect(existsSync(f.log)).toBe(false);
  });
  it("a link to the Purser Cloud host goes to purser-cloud-browser, never this profile; other links stay here", () => {
    const f = fake("cloud.purser.example");
    expect(f.run(["https://cloud.purser.example/approvals/P-1"]).status).toBe(0);
    expect(read(f.cloud)).toBe("https://cloud.purser.example/approvals/P-1\n");
    expect(existsSync(f.log)).toBe(false);
    expect(f.run(["https://cloud.purser.example"]).status).toBe(0);
    expect(read(f.cloud)).toContain("https://cloud.purser.example/\n");
    // A look-alike host is not the Cloud's; a mixed list splits.
    expect(f.run(["https://cloud.purser.example.evil.test/", "https://cloud.purser.example/x"]).status).toBe(0);
    expect(read(f.log)).toContain("https://cloud.purser.example.evil.test/\n");
    expect(read(f.log)).not.toContain("https://cloud.purser.example/x");
    expect(read(f.cloud)).toContain("https://cloud.purser.example/x\n");
  });
});

describe("the image's checks and the apps that opened Firefox", () => {
  const check = (root: string) => spawnSync("bash", [join(ROOT, "usr/libexec/purser/purser-nofedora-check"), root], { encoding: "utf8" });
  const put = (root: string, p: string, body: string) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), body); };
  it("purser-nofedora-check passes on the image's files and fails on a Firefox left in, or a web handler that is not Purser Browser", () => {
    const image = check(ROOT);
    expect(image.status, image.stderr).toBe(0);
    const cases: [string, string, RegExp][] = [
      ["usr/share/applications/org.mozilla.firefox.desktop", "[Desktop Entry]\nName=Firefox\nExec=firefox\n", /Firefox is in the image/],
      ["usr/bin/firefox", "#!/bin/sh\n", /Firefox is in the image/],
      ["etc/xdg/mimeapps.list", "[Default Applications]\nx-scheme-handler/http=chromium-browser.desktop\nx-scheme-handler/https=os.purser.Browser.desktop\ntext/html=os.purser.Browser.desktop\n", /x-scheme-handler\/http does not open in Purser Browser/],
      ["etc/xdg/gnome-mimeapps.list", "[Default Applications]\nx-scheme-handler/http=os.purser.Browser.desktop\n", /gnome-mimeapps\.list: outranks \/etc\/xdg\/mimeapps\.list/],
      ["usr/share/applications/os.purser.Browser.desktop", R("usr/share/applications/os.purser.Browser.desktop"), /mimeapps\.list: missing: nothing makes Purser Browser the default/],
    ];
    for (const [p, body, msg] of cases) {
      const r = temp();
      put(r, p, body);
      const out = check(r);
      expect(out.status, p).toBe(1);
      expect(out.stderr).toMatch(msg);
    }
    const ok = temp();
    put(ok, "etc/xdg/mimeapps.list", R("etc/xdg/mimeapps.list"));
    put(ok, "usr/share/applications/os.purser.Browser.desktop", R("usr/share/applications/os.purser.Browser.desktop"));
    const good = check(ok);
    expect(good.status, good.stderr).toBe(0);
  }, 60_000);
  it("Purser Meet opens a meeting in its own Chromium profile, never Firefox; the pages say Purser Browser", () => {
    const m = read(`${WS}/src/meet.ts`);
    expect(m).toMatch(/spawn\("chromium-browser", \[`--user-data-dir=\$\{profileDir\}`, "--class=os\.purser\.Meet"/);
    expect(m).not.toMatch(/spawn\("firefox"/);
    expect(m).not.toMatch(/no extensions/); // uBlock Origin Lite is installed by policy in every profile, Meet's too
    expect(read(`${WS}/ui/meet.js`)).not.toMatch(/no extensions/);
    expect(read(`${WS}/ui/meet.js`)).toContain("separate Purser Browser profile");
    expect(read(`${WS}/ui/desk.js`)).toContain("Bookmarks: in Purser Browser,");
    expect(R("usr/libexec/purser/purser-app")).toContain("the default browser (Purser Browser)");
  });
});
