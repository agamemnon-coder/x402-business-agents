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
  { id: "apps", title: "All apps", subtitle: "The app grid (Super+A)", keywords: "apps grid launcher programs alle", icon: "view-app-grid-symbolic", run: "apps" },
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

/** Rank items {title, subtitle?, keywords?} for a query: the best match of title, keywords and subtitle. */
export function rank(query, items, limit = 8) {
  const q = String(query ?? "").trim();
  const list = Array.isArray(items) ? items : [];
  if (!q) return list.slice(0, limit);
  return list
    .map((it, i) => ({ it, i, s: Math.max(score(q, it.title), score(q, it.keywords ?? "") - 50, score(q, it.subtitle ?? "") - 100) }))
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
  const appItems = (Array.isArray(apps) ? apps : [])
    .filter((a) => a && typeof a.id === "string" && typeof a.name === "string")
    .map((a) => ({ id: `app:${a.id}`, title: a.name, subtitle: a.id.startsWith("os.purser.") ? "Purser app" : "App", keywords: String(a.keywords ?? ""), icon: null, run: "app", app: a.id }))
    .sort((a, b) => Number(b.app.startsWith("os.purser.")) - Number(a.app.startsWith("os.purser.")));
  const out = [];
  const c = calc(q);
  if (c !== null) out.push({ id: "calc", title: `= ${c}`, subtitle: "Enter copies the answer", keywords: "", icon: "accessories-calculator-symbolic", run: "copy", text: String(c) });
  out.push(...rank(q, q ? [...ACTIONS, ...appItems] : [...appItems.filter((a) => a.app.startsWith("os.purser.")), ...ACTIONS], limit - out.length - (q ? 1 : 0)));
  if (q) out.push({ id: "search", title: `Search everything for “${q}”`, subtitle: "Apps, files, settings and Purser's search", keywords: "", icon: "system-search-symbolic", run: "search", text: q });
  return out;
}
