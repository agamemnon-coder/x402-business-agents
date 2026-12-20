// The "starting" screen every Purser app shows while purser-desk does not answer (ROADMAP P0 12, 13), instead of
// WebKit's raw "Could not connect to 127.0.0.1". purser-app (GJS) loads it with load_html: local, no network, no
// script (its own Content-Security-Policy allows none), navy with the Purser mark, in Dutch and English. After a few
// seconds it offers "Fix it" links, purser-fix:<name>, which purser-app intercepts and runs from FIXES alone.
// Plain ES module with no imports, so the GJS window and the tests (test/purser-os-ws-doctor.test.ts) share it.

/** Seconds of waiting before the "Fix it" buttons appear. */
export const FIX_AFTER_S = 6;
/** How long purser-app waits for one load of the page before it counts as no answer. */
export const LOAD_TIMEOUT_MS = 20000;

/** The fixes, by name: exactly these argv lists, nothing from the page. `copy` puts the doctor's JSON (names and
 *  states, never a secret) on the clipboard; `retry` only loads the app again. */
export const FIXES = {
  retry: { label: "Opnieuw proberen · Try again", steps: [] },
  restart: { label: "Herstart de dienst · Restart the service", steps: [["systemctl", "--user", "reset-failed", "purser-desk.service", "purser-desk.socket"], ["systemctl", "--user", "start", "purser-desk.socket"], ["systemctl", "--user", "restart", "purser-desk.service"]] },
  doctor: { label: "Wat is er mis? · Run purser doctor", steps: [["/usr/bin/purser-doctor"]] },
  journal: { label: "Laatste logregels · Last log lines", steps: [["journalctl", "--user", "-u", "purser-desk.service", "-u", "purser-desk.socket", "-n", "40", "--no-pager", "-o", "short-iso"]] },
  copy: { label: "Kopieer diagnose · Copy the diagnosis", steps: [["/usr/bin/purser-doctor", "--json"]] },
  logs: { label: "Open Purser Journal", steps: [["/usr/libexec/purser/purser-app", "journal"]] },
};

/** The fix a purser-fix: link names, or null for anything else. */
export function fixFor(uri) {
  const m = /^purser-fix:([a-z]{1,16})$/.exec(String(uri));
  return m && Object.prototype.hasOwnProperty.call(FIXES, m[1]) ? m[1] : null;
}

/** Retry delay after `attempt` failed loads: 0.5 s, 1 s, 2 s, 4 s, then every 8 s. */
export function backoffMs(attempt) {
  const n = Math.max(0, Math.min(4, Math.floor(Number(attempt) || 0)));
  return 500 * 2 ** n;
}

export function escapeHtml(t) {
  return String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

const STYLE = [
  ":root{color-scheme:dark}",
  "body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(900px 500px at 50% 0%,#0d1a3a,transparent),#05070d;color:#e6ebf5;font:15px/1.55 Inter,system-ui,sans-serif}",
  "main{width:min(640px,calc(100vw - 48px));text-align:center}",
  ".mark{width:76px;height:76px;margin:0 auto 22px;position:relative;display:grid;place-items:center}",
  ".mark img{width:56px;height:56px;position:relative}",
  ".mark::before{content:'';position:absolute;inset:0;border-radius:50%;border:2px solid rgba(110,168,255,.45);animation:breathe 2.4s ease-in-out infinite}",
  "@keyframes breathe{0%,100%{transform:scale(.92);opacity:.35}50%{transform:scale(1.08);opacity:.9}}",
  "@media (prefers-reduced-motion:reduce){.mark::before{animation:none;opacity:.6}}",
  "h1{font-size:24px;font-weight:680;letter-spacing:-.01em;margin:0}",
  ".en{color:#8b95aa;margin:2px 0 0}",
  ".wait{margin:18px 0 0;color:#a8b3c7;font-variant-numeric:tabular-nums}",
  ".fix{margin:26px 0 0;display:flex;flex-wrap:wrap;gap:10px;justify-content:center}",
  ".fix a{color:#e6ebf5;text-decoration:none;background:#111a2e;border:1px solid #24314f;border-radius:10px;padding:9px 14px;font-weight:600;font-size:13.5px}",
  ".fix a.primary{background:#3d6bff;border-color:#3d6bff}",
  ".fix a:focus-visible{outline:2px solid #6ea8ff;outline-offset:2px}",
  "pre{margin:22px 0 0;text-align:left;max-height:42vh;overflow:auto;background:#0a1020;border:1px solid #1c2741;border-radius:10px;padding:12px 14px;font:12px/1.5 'JetBrains Mono',monospace;color:#c9d2e3;white-space:pre-wrap;word-break:break-word}",
  ".note{margin:10px 0 0;color:#8b95aa;font-size:12.5px}",
].join("");

/** The page. Every value from outside (the app's title, a command's output) is escaped; nothing runs in it. */
export function startingPage(o) {
  const seconds = Math.max(0, Math.floor(Number(o.seconds) || 0));
  const mark = typeof o.mark === "string" && /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]{1,200000}$/.test(o.mark) ? o.mark : null;
  const fixes = seconds >= FIX_AFTER_S || o.output;
  const links = fixes ? `<nav class="fix">${["restart", "doctor", "journal", "copy", "retry", "logs"].map((k) => `<a href="purser-fix:${k}"${k === "restart" ? ' class="primary"' : ""}>${escapeHtml(FIXES[k].label)}</a>`).join("")}</nav>` : "";
  const out = o.output ? `<pre aria-label="${escapeHtml(o.output.title)}">${escapeHtml(String(o.output.text).slice(-12000))}</pre>${o.output.note ? `<p class="note">${escapeHtml(o.output.note)}</p>` : ""}` : "";
  const csp = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";
  return `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="color-scheme" content="dark"><title>${escapeHtml(o.title)}</title><style>${STYLE}</style></head><body><main>`
    + `<div class="mark">${mark ? `<img alt="Purser" src="${mark}">` : ""}</div>`
    + `<h1>${escapeHtml(o.title)} start op</h1><p class="en">${escapeHtml(o.title)} is starting</p>`
    + `<p class="wait">Wacht op de Purser-dienst op 127.0.0.1:8470 · Waiting for Purser's service · ${seconds} s</p>`
    + (fixes ? `<p class="note">Duurt het te lang? Kies hieronder. · Taking too long? Pick a fix below.</p>` : "")
    + links + out + `</main></body></html>`;
}
