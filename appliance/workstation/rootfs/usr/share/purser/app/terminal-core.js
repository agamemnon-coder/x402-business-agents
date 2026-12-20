// Purser Terminal's own rules (purser-terminal, GJS + VTE): the profile (the Purser palette, JetBrains Mono, the
// padding), the command line it takes, the font zoom and what a finished command says. Plain ES module with no
// imports, so the GJS window and the tests (test/purser-os-ws-terminal.test.ts) share it.
//   - The 16 colours are the Purser palette (appliance/shell/src/brand.ts PALETTE): navy background, ink foreground,
//     the status colours for red, green, yellow, blue and violet; the tests hold the two together.
//   - The command line is Ptyxis's own subset (--working-directory, --new-window, --title, -- argv), so purser-desk's
//     terminal.open and xdg-terminal-exec (X-TerminalArgExec=--) call it the way they called Ptyxis.

/** Whether `s` has a control character (C0, DEL or C1) or a bidirectional mark or override (U+200E, U+200F,
 *  U+202A-U+202E, U+2066-U+2069): a path or a title that could show as something else is refused. */
const hasControl = (s) => Array.from(s).some((c) => { const n = c.codePointAt(0); return n < 0x20 || (n >= 0x7f && n <= 0x9f) || n === 0x200e || n === 0x200f || (n >= 0x202a && n <= 0x202e) || (n >= 0x2066 && n <= 0x2069); });

/** The one profile, named Purser. */
export const PROFILE = Object.freeze({
  name: "Purser",
  font: "JetBrains Mono",
  size: 11,
  /** Padding around the text, in pixels: top and bottom, left and right. */
  padding: Object.freeze([12, 14]),
  scrollback: 10000,
});

/** The Purser palette, dark (Purser OS has one theme). Color0-7 normal, Color8-15 bright. */
export const COLORS = Object.freeze({
  foreground: "#f3f6fc",
  background: "#05070d",
  cursor: "#6ea8ff",
  header: "#0a1020",
  palette: Object.freeze([
    "#0a1020", "#f87171", "#34d399", "#f5b544", "#6ea8ff", "#8b93ff", "#5eead4", "#a3aec4",
    "#334155", "#fca5a5", "#6ee7b7", "#fcd34d", "#a8c6ff", "#c4b5fd", "#99f6e4", "#f3f6fc",
  ]),
});

/** The stylesheet purser-terminal loads: the header and tab bar in the palette, the padding on the terminal. */
export function css() {
  const [py, px] = PROFILE.padding;
  return [
    `window.purser-terminal { background: ${COLORS.background}; }`,
    `window.purser-terminal headerbar, window.purser-terminal tabbar .box { background: ${COLORS.header}; color: ${COLORS.foreground}; box-shadow: none; }`,
    `window.purser-terminal tabbar tab:selected { background: rgba(110, 168, 255, 0.16); }`,
    `window.purser-terminal vte-terminal { padding: ${py}px ${px}px; }`,
    `window.purser-terminal .purser-profile { font-family: "${PROFILE.font}"; font-size: 9pt; letter-spacing: 0.12em; color: ${COLORS.cursor}; padding: 2px 8px; border-radius: 999px; background: rgba(110, 168, 255, 0.12); }`,
  ].join("\n");
}

/** The font zoom: a factor of the profile's size, one step at a time, between half and three times. */
export const ZOOM = Object.freeze({ min: 0.5, max: 3, step: 1.1 });
/** The next font scale: `dir` 1 in, -1 out, 0 back to the profile's size. */
export function zoom(scale, dir) {
  if (dir === 0) return 1;
  const next = dir > 0 ? scale * ZOOM.step : scale / ZOOM.step;
  return Math.round(Math.min(ZOOM.max, Math.max(ZOOM.min, next)) * 1000) / 1000;
}

/**
 * purser-terminal's command line: [--new-window] [--working-directory DIR | -d DIR] [--title TEXT] [-- argv...].
 * Anything else is an error (said, never guessed); the working directory is taken as given and checked by the window
 * (a folder that does not exist is the home instead). A command, when given, runs in place of the login shell.
 */
export function parseArgs(argv) {
  const out = { cwd: null, title: null, command: null, errors: [] };
  const args = Array.from(argv ?? [], String);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") { const rest = args.slice(i + 1); if (rest.length && rest[0] !== "") out.command = rest; else out.errors.push("-- needs a command after it"); break; }
    if (a === "--new-window" || a === "--tab") continue;
    const eq = /^(--working-directory|--title)=(.*)$/.exec(a);
    const key = eq ? eq[1] : a === "-d" ? "--working-directory" : a;
    if (key === "--working-directory" || key === "--title") {
      const v = eq ? eq[2] : args[++i];
      if (v === undefined || v === "" || hasControl(v)) { out.errors.push(`${key} needs a value`); continue; }
      if (key === "--working-directory") out.cwd = v; else out.title = v.slice(0, 120);
      continue;
    }
    out.errors.push(`unknown option: ${a.slice(0, 60)}`);
  }
  return out;
}

/** What a finished command says in its tab (the tab stays, so its output can be read): `status` is the wait status. */
export function exitNote(status) {
  const s = Number(status) | 0;
  const sig = s & 0x7f, code = (s >> 8) & 0xff;
  const what = sig ? `stopped by signal ${sig}` : code ? `exited with status ${code}` : "finished";
  return `\r\n\x1b[2m[${what}. Ctrl+Shift+W closes this tab.]\x1b[0m\r\n`;
}

/** The header's subtitle: the profile, who and where, which shell. Plain text; GTK labels never read markup here. */
export function subtitle({ user, host, shell, cwd, home }) {
  const where = cwd && home && (cwd === home || cwd.startsWith(`${home}/`)) ? `~${cwd.slice(home.length)}` : cwd || "~";
  const sh = String(shell || "").split("/").pop() || "shell";
  return `${user || "you"}@${host || "purser"} · ${sh} · ${where}`;
}

/**
 * `path` with every symbolic link resolved (realpath), or null: `readlink(p)` answers a link's target, or null when p
 * is not a link (or does not exist). More than 40 links on the way is a loop, and null.
 */
export function realPath(path, readlink) {
  if (typeof path !== "string" || !path.startsWith("/") || path.length > 4096 || hasControl(path)) return null;
  const todo = path.split("/").filter((s) => s !== "");
  let out = [], hops = 0;
  while (todo.length) {
    const seg = todo.shift();
    if (seg === ".") continue;
    if (seg === "..") { out.pop(); continue; }
    const target = readlink(`/${[...out, seg].join("/")}`);
    if (target === null || target === undefined) { out.push(seg); continue; }
    if (++hops > 40 || typeof target !== "string" || target === "" || hasControl(target)) return null;
    if (target.startsWith("/")) out = [];
    todo.unshift(...target.split("/").filter((s) => s !== ""));
  }
  return `/${out.join("/")}`;
}

/**
 * The folder a new tab opens in, from what the shell reported (OSC 7, which any program in the terminal can print):
 * used only when, links resolved, it is a folder inside the home (resolved too: on Silverblue /home is /var/home).
 * Anything else answers null, and the tab opens in the window's starting folder.
 */
export function safeCwd(reported, home, readlink, isDir) {
  const p = realPath(reported, readlink), h = realPath(home, readlink);
  if (!p || !h || h === "/" || !(p === h || p.startsWith(`${h}/`))) return null;
  return isDir(p) ? p : null;
}
