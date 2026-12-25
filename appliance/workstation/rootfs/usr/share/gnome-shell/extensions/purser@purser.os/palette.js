// Purser OS Workstation: the shell's launcher (Super+Space) and the Purser section of Quick Settings, as data and pure
// functions (no GNOME imports). extension.js draws them; test/purser-os-ws-shell.test.ts holds them to these rules:
//   - every app the shell opens is a desktop file the image installs, and every power action is GNOME's own dialog, the
//     screen shield, or purser-boot-windows.service behind the confirm dialog (never a direct reboot);
//   - nothing here approves, pays or signs: an approval is made only on the vault's own screen, with the security key;
//   - the calculator parses numbers and + - * / % ( ) itself: no eval, no Function, nothing else is read.

/** The Purser apps the Quick Settings section and the indicator open (desktop ids in /usr/share/applications). */
export const QUICK_APPS = [
  { id: "cockpit", desktop: "os.purser.Cockpit.desktop", label: "Cockpit", icon: "go-home-symbolic" },
  { id: "security", desktop: "os.purser.SecurityCenter.desktop", label: "Security Center", icon: "security-high-symbolic" },
  { id: "approvals", desktop: "os.purser.Approvals.desktop", label: "Approvals", icon: "emblem-ok-symbolic" },
  { id: "status", desktop: "os.purser.Status.desktop", label: "Status", icon: "utilities-system-monitor-symbolic" },
  { id: "devices", desktop: "os.purser.Devices.desktop", label: "Devices", icon: "computer-symbolic" },
  { id: "ask", desktop: "os.purser.Ask.desktop", label: "Ask Purser", icon: "dialog-question-symbolic" },
  { id: "agents", desktop: "os.purser.Agents.desktop", label: "Agents hub", icon: "system-run-symbolic" },
  { id: "meet", desktop: "os.purser.Meet.desktop", label: "Meet", icon: "camera-video-symbolic" },
  { id: "settings", desktop: "os.purser.Settings.desktop", label: "Purser Settings", icon: "emblem-system-symbolic" },
];

/**
 * Every app the desk has, in the desk's own order (ui/desk.js APPS; appliance/workstation/src/actions.ts APPS): the
 * launcher lists each one whether or not GNOME has indexed its desktop file yet. `desktop` is the file
 * /usr/libexec/purser/purser-app <id> runs from; test/purser-os-ws-palette.test.ts holds the three lists equal.
 */
export const DESK_APPS = [
  ["cockpit", "Cockpit", "Cockpit", "home cash brief dashboard owner today"],
  ["security", "SecurityCenter", "Security Center", "guard vault firewall selinux updates keys trust"],
  ["status", "Status", "Status", "uptime hosts monitor tpm"],
  ["approvals", "Approvals", "Approvals", "approve payment cfo vault face id"],
  ["cloud", "Cloud", "Purser Cloud", "console sentinel"],
  ["audit", "Audit", "Audit log", "signed hash chain log"],
  ["agents", "Agents", "Agents hub", "tasks catalogue graph"],
  ["hq", "HQ", "Agent HQ", "agents office characters runs kill switch"],
  ["paydemo", "PayDemo", "Agent payments demo", "turnstone passport kya spend limits receipt cfo face id revoke demo"],
  ["ask", "Ask", "Ask Purser", "question claude help citations"],
  ["kb", "Knowledge", "Knowledge", "notes markdown vault wiki backlinks obsidian"],
  ["brain", "Brain", "Brain", "notes graph memory recall"],
  ["docs", "Docs", "Docs", "document markdown writer word"],
  ["sheets", "Sheets", "Sheets", "spreadsheet formula excel"],
  ["slides", "Slides", "Slides", "presentation deck powerpoint"],
  ["files", "Files", "Files", "folders home drives trash preview explorer bestanden"],
  ["vps", "Vps", "VPS", "server contabo snapshot remote desktop rdp"],
  ["passwords", "Passwords", "Passwords", "logins 2fa totp generator wachtwoorden"],
  ["pulse", "Pulse", "Pulse", "cpu memory load disk temperature battery"],
  ["net", "Net", "Net", "network connections wifi ports"],
  ["journal", "Journal", "Journal", "log systemd events"],
  ["devices", "Devices", "Devices", "usb usbguard battery boot purser key"],
  ["scan", "Scan", "Scan", "security scan report score"],
  ["meet", "Meet", "Meet", "video call camera microphone meeting"],
  ["taskman", "TaskManager", "Task Manager", "processes cpu memory end kill"],
  ["vpn", "VPN", "VPN", "wireguard tunnel"],
  ["ai", "AI", "Local AI", "qwen llm model chat advisor"],
  ["stack", "Stack", "Stack", "github ci cloudflare workers d1 schema"],
  ["terminal", "Terminal", "Terminal", "shell commands console tabs doctor bootc"],
  ["observe", "Observability", "Observability", "traces opentelemetry otlp requests services resources"],
  ["forge", "Forge", "Forge", "hash base64 uuid jwt cidr unix time"],
  ["pilot", "Pilot", "Pilot", "acceptance onboarding rollback"],
  ["print", "Print", "Print", "pdf report paper"],
  ["office", "Office", "Office", "documents sheets slides"],
  ["releases", "Releases", "Release centre", "tags releases ci notes"],
  ["socials", "Socials", "Socials", "linkedin post draft"],
  ["settings", "Settings", "Settings", "claude integrations instellingen"],
  ["migrate", "Migrate", "Move from Windows", "import bookmarks wifi windows"],
  ["welcome", "Welcome", "Welcome", "first run setup"],
].map(([id, file, title, keywords]) => ({ id, desktop: `os.purser.${file}.desktop`, title, keywords: `${id} ${keywords}` }));

/**
 * The desk's views that live inside an app (ui/desk.js: the Security Center's red team, self-audit and tamper
 * timeline; ui/system.js: the whole machine's settings pages). The launcher opens one as `purser-app <app>/<sub>`,
 * which shows #<app>/<sub>; `sub` is a lowercase word only.
 */
export const DESK_PANES = [
  ["security", "redteam", "Red team", "Security Center", "redteam prompt injection attack corpus"],
  ["security", "selfaudit", "Self-audit", "Security Center", "self audit ports setuid selinux honeyfiles"],
  ["security", "tamper", "Tamper timeline", "Security Center", "tamper changed refused forced seal integrity"],
  ["settings", "wifi", "Wi-Fi", "System", "wifi wireless network wlan"],
  ["settings", "bluetooth", "Bluetooth", "System", "bluetooth paired devices"],
  ["settings", "display", "Display", "System", "display screen refresh scale night light"],
  ["settings", "sound", "Sound", "System", "sound volume audio microphone output"],
  ["settings", "power", "Power and battery", "System", "power battery profile"],
  ["settings", "keyboard", "Keyboard, shortcuts and language", "System", "keyboard shortcuts keys layout language clock sneltoetsen"],
  ["settings", "users", "Users and sign-in", "System", "users sign in fingerprint purser key password"],
  ["settings", "signin", "Sign-in", "System", "sign in login fingerprint keys gate pin"],
  ["settings", "yourkey", "Your key", "System", "security key solo fido spare lost paper recovery touch sign"],
  ["settings", "privacy", "Privacy and lock", "System", "privacy lock screen lockdown"],
  ["settings", "updates", "Updates", "System", "updates image bootc rollback"],
  ["settings", "apps", "Apps", "System", "apps flathub installed software"],
  ["settings", "about", "About this machine", "System", "about version digest hardware system"],
].map(([app, sub, title, under, keywords]) => ({ id: `${app}/${sub}`, app, sub, title, subtitle: `Purser ${under}`, keywords }));

/**
 * Power, in one place (roadmap 120). `run` names what extension.js does:
 *   lock       Main.screenShield.lock(true) (also Super+L, lid close, suspend and removing the security key)
 *   restart    gnome-session-quit --reboot     (GNOME's dialog: it asks, and lists apps with unsaved work)
 *   poweroff   gnome-session-quit --power-off  (the same dialog)
 *   logout     gnome-session-quit --logout     (the same dialog)
 *   windows    WindowsDialog: a confirm, then purser-boot-windows.service (BootNext once, then restart)
 */
export const POWER = [
  { id: "lock", label: "Vergrendelen  ·  Lock", icon: "system-lock-screen-symbolic", run: "lock" },
  { id: "logout", label: "Afmelden  ·  Log out", icon: "system-log-out-symbolic", run: "logout", argv: ["gnome-session-quit", "--logout"] },
  { id: "restart", label: "Herstarten  ·  Restart", icon: "system-reboot-symbolic", run: "restart", argv: ["gnome-session-quit", "--reboot"] },
  { id: "poweroff", label: "Afsluiten  ·  Shut down", icon: "system-shutdown-symbolic", run: "poweroff", argv: ["gnome-session-quit", "--power-off"] },
  { id: "windows", label: "Herstart naar Windows  ·  Restart into Windows", icon: "computer-symbolic", run: "windows", unit: "purser-boot-windows.service", confirm: true },
];

/** Shell actions the launcher offers besides apps. */
export const ACTIONS = [
  { id: "apps", title: "All apps", subtitle: "Purser's launcher (Super)", keywords: "apps grid launcher programs start alle", icon: "view-app-grid-symbolic", run: "apps" },
  { id: "overview", title: "Windows and workspaces", subtitle: "The overview", keywords: "overview workspaces windows activities vensters", icon: "focus-windows-symbolic", run: "overview" },
  { id: "display", title: "Sharp screen and highest refresh", subtitle: "The panel's own scale and its fastest rate (120 Hz)", keywords: "display scale 120hz hz refresh sharp 4k scherm beeld", icon: "video-display-symbolic", run: "display" },
  ...POWER.map((p) => ({ id: p.id, title: p.label, subtitle: p.confirm ? "Asks first; the next start is Windows, once" : p.run === "lock" ? "Super+L" : "GNOME asks first", keywords: `power ${p.id} ${p.run}`, icon: p.icon, run: p.run })),
];

const MAX_Q = 120;

/** A fuzzy score: every query character in order in the text; earlier, consecutive and word-start matches score more. */
export function score(query, text) {
  const q = String(query ?? "").toLowerCase().trim().slice(0, MAX_Q), t = String(text ?? "").toLowerCase().slice(0, 400);
  if (!q) return 0;
  if (t.startsWith(q)) return 1000 - t.length;
  const at = t.indexOf(q);
  if (at >= 0) return 800 - at - t.length / 10 + (at > 0 && /[\s.\-_·]/.test(t[at - 1]) ? 100 : 0);
  let s = 0, j = 0, run = 0;
  for (let i = 0; i < t.length && j < q.length; i++) {
    if (q[j] === " ") { j++; i--; continue; }
    if (t[i] === q[j]) { run++; s += 10 + run * 4 + (i === 0 || /[\s.\-_·]/.test(t[i - 1]) ? 20 : 0); j++; } else run = 0;
  }
  return j === q.length ? s : -1;
}

/** Rank items {title, subtitle?, keywords?, penalty?} for a query: the best match of title, keywords and subtitle. */
export function rank(query, items, limit = 8) {
  const q = String(query ?? "").trim();
  const list = Array.isArray(items) ? items : [];
  if (!q) return list.slice(0, limit);
  return list
    .map((it, i) => ({ it, i, s: Math.max(score(q, it.title), score(q, it.keywords ?? "") - 50, score(q, it.subtitle ?? "") - 100) }))
    .map((x) => (x.s >= 0 ? { ...x, s: Math.max(0, x.s - (x.it.penalty ?? 0)) } : x))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.it);
}

/** The calculator: + - * / % and parentheses over decimal numbers; null for anything else (never eval). */
export function calc(input) {
  const src = String(input ?? "").replace(/\s+/g, "").replace(/,/g, ".");
  if (!src || src.length > 80 || !/^[0-9.+\-*/%()]+$/.test(src) || !/[+\-*/%]/.test(src.replace(/^-/, ""))) return null;
  let i = 0;
  const peek = () => src[i];
  const num = () => {
    const m = /^\d+(\.\d+)?|^\.\d+/.exec(src.slice(i));
    if (!m) throw new Error("number");
    i += m[0].length;
    return Number(m[0]);
  };
  const atom = () => {
    if (peek() === "-") { i++; return -atom(); }
    if (peek() === "(") { i++; const v = sum(); if (peek() !== ")") throw new Error(")"); i++; return v; }
    return num();
  };
  const product = () => {
    let v = atom();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = src[i++], r = atom();
      v = op === "*" ? v * r : op === "/" ? v / r : v % r;
    }
    return v;
  };
  function sum() {
    let v = product();
    while (peek() === "+" || peek() === "-") { const op = src[i++], r = product(); v = op === "+" ? v + r : v - r; }
    return v;
  }
  try {
    const v = sum();
    if (i !== src.length || !Number.isFinite(v)) return null;
    return Math.round(v * 1e10) / 1e10;
  } catch {
    return null;
  }
}

/**
 * What the launcher lists for a query: the calculator's answer (Enter copies it), the best actions and apps, and last
 * "Search everything" (GNOME's overview search, with its providers). `apps` is [{id, name, keywords?}] from the
 * installed desktop files; Purser's own apps rank first on a tie.
 */
export function paletteResults(query, apps, limit = 8) {
  const q = String(query ?? "").trim().slice(0, MAX_Q);
  const installed = (Array.isArray(apps) ? apps : []).filter((a) => a && typeof a.id === "string" && typeof a.name === "string");
  const own = new Map(installed.filter((a) => a.id.startsWith("os.purser.")).map((a) => [a.id, a]));
  // Purser's apps: every desk app (DESK_APPS, also the ones GNOME has not indexed), then any other os.purser.* file,
  // then the desk's inner views; other installed apps after them.
  const desk = DESK_APPS.map((d) => ({ id: `app:${d.desktop}`, title: d.title, subtitle: "Purser app", keywords: `${d.keywords} ${own.get(d.desktop)?.name ?? ""} ${own.get(d.desktop)?.keywords ?? ""}`.trim(), icon: null, run: "app", app: d.desktop }));
  const known = new Set(DESK_APPS.map((d) => d.desktop));
  const rest = installed
    .filter((a) => !known.has(a.id))
    .map((a) => ({ id: `app:${a.id}`, title: a.name, subtitle: a.id.startsWith("os.purser.") ? "Purser app" : "App", keywords: String(a.keywords ?? ""), icon: null, run: "app", app: a.id }))
    .sort((a, b) => Number(b.app.startsWith("os.purser.")) - Number(a.app.startsWith("os.purser.")));
  const panes = DESK_PANES.map((p) => ({ id: `pane:${p.id}`, title: p.title, subtitle: p.subtitle, keywords: p.keywords, icon: p.app === "security" ? "security-high-symbolic" : "emblem-system-symbolic", run: "pane", pane: p.id, penalty: 10 }));
  const appItems = [...desk, ...rest.filter((a) => a.app.startsWith("os.purser.")), ...panes, ...rest.filter((a) => !a.app.startsWith("os.purser."))];
  const out = [];
  const c = calc(q);
  if (c !== null) out.push({ id: "calc", title: `= ${c}`, subtitle: "Enter copies the answer", keywords: "", icon: "accessories-calculator-symbolic", run: "copy", text: String(c) });
  out.push(...rank(q, q ? [...ACTIONS, ...appItems] : [...desk, ...ACTIONS], limit - out.length - (q ? 1 : 0)));
  if (q) out.push({ id: "search", title: `Search everything for “${q}”`, subtitle: "Apps, files, settings and Purser's search", keywords: "", icon: "system-search-symbolic", run: "search", text: q });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The Purser launcher (Super, the hot corner, the top bar's Purser button; launcher.js) and the Purser bar (bar.js).

const PURSER_APP = /^os\.purser\.[A-Za-z0-9]+\.desktop$/;

/**
 * The launcher's sections: GNOME's app folders (dconf 00-purser: Security, Work, Build, System) in their order, each with
 * its apps that are installed or are desk apps (purser-app opens a desk app before GNOME has indexed it). Every desk app
 * in no folder joins Work (or a "Purser" section when there are no folders at all); an app is listed once, in its first
 * folder. `installed` is [{id, name}] from the installed desktop files.
 */
export function launcherSections(folders, installed) {
  const names = new Map((Array.isArray(installed) ? installed : []).filter((a) => a && typeof a.id === "string" && typeof a.name === "string").map((a) => [a.id, a.name]));
  const desk = new Map(DESK_APPS.map((d) => [d.desktop, d]));
  const seen = new Set();
  const item = (id) => {
    seen.add(id);
    const d = desk.get(id);
    return d ? { desktop: id, title: d.title, desk: d.id } : { desktop: id, title: names.get(id), desk: null };
  };
  const sections = [];
  for (const f of Array.isArray(folders) ? folders : []) {
    if (!f || typeof f.id !== "string" || !Array.isArray(f.apps)) continue;
    const apps = [];
    for (const id of f.apps) if (typeof id === "string" && !seen.has(id) && (desk.has(id) || names.has(id))) apps.push(item(id));
    if (apps.length) sections.push({ id: f.id, title: String(f.name || f.id).slice(0, 40), apps });
  }
  const loose = DESK_APPS.filter((d) => !seen.has(d.desktop)).map((d) => item(d.desktop));
  if (loose.length) {
    const work = sections.find((s) => s.title === "Work");
    if (work) work.apps.push(...loose); else sections.push({ id: "purser", title: "Purser", apps: loose });
  }
  // Two tiles with one name in a section (Purser's Settings beside GNOME's): Purser's says it is Purser's.
  for (const s of sections) {
    const count = new Map();
    for (const a of s.apps) count.set(a.title, (count.get(a.title) ?? 0) + 1);
    for (const a of s.apps) if (a.desk && count.get(a.title) > 1) a.title = `Purser ${a.title}`;
  }
  return sections;
}

/** The Purser bar's pins: GNOME's favourites (dconf favorite-apps), Purser's own apps only, in order, at most 10. */
export function pinnedApps(favorites) {
  const out = [];
  for (const id of Array.isArray(favorites) ? favorites : []) if (typeof id === "string" && PURSER_APP.test(id) && !out.includes(id)) out.push(id);
  return out.slice(0, 10);
}
