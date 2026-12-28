// The secure screen (P06-026): where the operator types the settings PIN. Not in the kiosk's page: a page that was
// taken over could read what is typed into it, or ask for a PIN itself. purser-settingsd switches the display to a
// text console of its own (tty8), which the kiosk cannot draw on and whose keyboard it does not get (a session that is
// not in front has its input taken away by logind), shows what is about to change, reads the PIN there, waits for the
// key's touch and switches back. Nothing typed is shown, kept, logged or sent anywhere.
//
// It fails closed and never strands anyone: when the display does not switch, nothing is asked and nothing changes; a
// minute without a key pressed, Escape or Ctrl+C ends it, and the display goes back to where it was in every case.
import { spawnSync } from "node:child_process";
import { closeSync, constants, openSync, readFileSync, readSync, writeSync } from "node:fs";
import { join } from "node:path";

export const SCREEN_VT = 8;
export const PIN_WAIT_MS = 60_000;
/** The longest one answer may take, also when keys keep coming: something may lie on the keyboard. */
export const PIN_TOTAL_MS = 120_000;
/** After a prompt nobody answered, the next one waits: a page cannot keep pulling the display away. */
export const COOL_DOWN_MS = 30_000;

export interface Ask { subject: Record<string, unknown>; who: "operator" | "auditor"; code: boolean }
export type Answer = { ok: true; pin: string; code?: string; close: (line?: string) => void } | { ok: false; /** For the page, which says it in the reader's language. */ why: "no_screen" | "no_answer" | "wait"; reason: string };
export type SecureScreen = (a: Ask) => Answer;

/** The console, as little of it as is needed (the tests pass a pseudo terminal or a script of key presses). */
export interface Tty { write: (s: string) => void; /** One byte, or null after about a second without one. */ key: () => number | null; close: () => void }

const plain = (s: string) => s.replace(/[^\x20-\x7e]/g, "?").slice(0, 160);
/** What is about to change, one plain line each: control characters from a name can never draw on this screen. */
export function describe(subject: Record<string, unknown>): string[] {
  return Object.entries(subject).slice(0, 12).map(([k, v]) => `  ${plain(k).padEnd(12)} ${plain(typeof v === "string" ? v : JSON.stringify(v) ?? "")}`);
}

/** A line of digits, shown as stars: Backspace takes one back; Escape, Ctrl+C, Ctrl+D or a minute of nothing gives up. */
export function readDigits(tty: Tty, max: number, now: () => number, waitMs = PIN_WAIT_MS): string | null {
  const start = now();
  let line = "", last = start;
  for (;;) {
    const c = tty.key();
    if (now() - start >= PIN_TOTAL_MS) return null;
    if (c === null) { if (now() - last >= waitMs) return null; continue; }
    last = now();
    if (c === 0x1b || c === 0x03 || c === 0x04) return null;
    if (c === 0x0d || c === 0x0a) { if (line) { tty.write("\r\n"); return line; } continue; }
    if (c === 0x7f || c === 0x08) { if (line) { line = line.slice(0, -1); tty.write("\b \b"); } continue; }
    if (c >= 0x30 && c <= 0x39 && line.length < max) { line += String.fromCharCode(c); tty.write("*"); }
  }
}

const WIPE = "\x1b[0m\x1b[2J\x1b[3J\x1b[H"; // the screen and what scrolled off it

export interface Display { active: () => string | null; show: (vt: number) => boolean; open: () => Tty | null; now: () => number }

/** When settingsd starts and its own screen is still in front (it stopped halfway through a question), the kiosk's
 *  display (tty1) comes back: nobody is left before an empty screen. */
export function giveBack(d: Display): void { if (d.active() === `tty${SCREEN_VT}`) d.show(1); }

/** One question at a time, on this display. */
export function secureScreen(d: Display): SecureScreen {
  let quietUntil = 0;
  return (a) => {
    if (d.now() < quietUntil) return { ok: false, why: "wait", reason: "The secure screen was just closed without an answer. Wait half a minute and try again." };
    const from = Number(/^tty([1-9]\d?)$/.exec(d.active() ?? "")?.[1] ?? 0);
    if (!from || from === SCREEN_VT) return { ok: false, why: "no_screen", reason: "The secure screen could not open: nothing was asked or changed." };
    // The console first, then the display: whatever fails, the PIN is never asked anywhere else.
    const tty = d.open();
    if (!tty) return { ok: false, why: "no_screen", reason: "The secure screen could not open: nothing was asked or changed." };
    let open = true;
    const close = (line?: string) => {
      if (!open) return;
      open = false;
      try { tty.write(WIPE + (line ? `${plain(line)}\r\n` : "")); } catch { /* the display still goes back */ }
      try { tty.close(); } finally { d.show(from); }
    };
    const stop = (reason: string): Answer => { quietUntil = d.now() + COOL_DOWN_MS; close(); return { ok: false, why: "no_answer", reason }; };
    try {
      if (!d.show(SCREEN_VT) || d.active() !== `tty${SCREEN_VT}`) { close(); return { ok: false, why: "no_screen", reason: "The secure screen could not open: nothing was asked or changed." }; }
      tty.write([WIPE, "  PURSER OS", "  Secure screen / Beveiligd scherm", "",
        "  This makes the machine less strict. Read it before you type.", "  Dit maakt de machine minder streng. Lees het voordat u typt.", "",
        ...describe(a.subject), "", "  Esc: change nothing / niets wijzigen", "", ""].join("\r\n"));
      tty.write(a.who === "auditor" ? "  PIN (auditor): " : "  PIN: ");
      const pin = readDigits(tty, 32, d.now);
      if (pin === null) return stop("Nothing was typed on the secure screen: nothing changed.");
      let code: string | undefined;
      if (a.code) {
        tty.write("  Code from your phone / Code van uw telefoon: ");
        const c = readDigits(tty, 6, d.now);
        if (c === null) return stop("Nothing was typed on the secure screen: nothing changed.");
        code = c;
      } else tty.write("\r\n  Touch your security key now / Raak nu uw beveiligingssleutel aan\r\n");
      return { ok: true, pin, code, close };
    } catch { return stop("The secure screen stopped: nothing changed."); }
  };
}

/** The device's own display: chvt (kbd) and /dev/tty8, raw, without echo and without signals. */
export function deviceDisplay(o: { dev?: string; sysRoot?: string; chvt?: (vt: number) => boolean } = {}): Display {
  const dev = o.dev ?? `/dev/tty${SCREEN_VT}`;
  const stty = (args: string[]) => spawnSync("stty", ["-F", dev, ...args], { encoding: "utf8", timeout: 5_000 }).status === 0;
  return {
    now: () => Date.now(),
    active: () => { try { return readFileSync(join(o.sysRoot ?? "/sys", "class/tty/tty0/active"), "utf8").trim() || null; } catch { return null; } },
    show: o.chvt ?? ((vt) => spawnSync("chvt", [String(vt)], { timeout: 5_000 }).status === 0),
    open: () => {
      let fd: number;
      // O_NOCTTY: this console never becomes the daemon's controlling terminal, so no key on it can signal the daemon.
      try { fd = openSync(dev, constants.O_RDWR | constants.O_NOCTTY); } catch { return null; }
      // Without this the PIN would be echoed: no console, no question. A read returns after a second with nothing.
      if (!stty(["-echo", "-icanon", "-isig", "-ixon", "min", "0", "time", "10"])) { closeSync(fd); return null; }
      const b = Buffer.alloc(1);
      return {
        write: (s) => { writeSync(fd, s); },
        key: () => (readSync(fd, b, 0, 1, null) === 1 ? b[0]! : null),
        close: () => { stty(["sane"]); closeSync(fd); },
      };
    },
  };
}
