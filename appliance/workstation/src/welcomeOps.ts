// purser-desk's Welcome and Move from Windows, wired to the machine through a small set of dependencies (live.ts gives
// the real ones; the tests give stand-ins). Welcome reads; its only writes are the person's skips. Move from Windows
// starts purser-migrate@… as a user unit (read-only mounts) and reads its progress; the only files the desk itself
// writes are under ~/Windows (checked by writeAllowed) and its own state under ~/.local/state/purser/migrate.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import type { DoctorReport } from "./doctor.js";
import { doctorView } from "./doctor.js";
import { bookmarksToHtml } from "./migrate.js";
import { checkStep, readMigrateSummary, readSkips, recheckCommand, StepIdSchema, welcomeView, withSkip, WELCOME_PATHS, type MigrateSummary, type WelcomeProbe } from "./welcome.js";
import { BITLOCKER_HELP, classify, ImportBody, LastRun, LSBLK_ARGS, parseInventory, parseMountinfo, parseRsync, SOURCES, unitInstance, unitState, WHATS, wifiReport, writeAllowed, type ImportState, type What } from "./winmove.js";

type Reply = { ok: true; data?: unknown; message?: string; open?: string } | { ok: false; code: string; message: string };
const ok = (data?: unknown, message?: string): Reply => ({ ok: true, data, message });
/** A call with no body at all asks what it can do; anything else must parse exactly. */
const empty = (b: unknown) => b === null || b === undefined || (typeof b === "object" && !Array.isArray(b) && Object.keys(b as object).length === 0);
const no = (code: string, message: string): Reply => ({ ok: false, code, message: message.slice(0, 200) });

export interface OpsDeps {
  home: string;
  user: string;
  run: (cmd: string, args: string[]) => { status: number | null; stdout: string };
  read: (p: string) => string | null;
  write: (p: string, text: string, mode: number) => void;
  exists: (p: string) => boolean;
  isLink: (p: string) => boolean;
  list: (dir: string) => string[];
  doctor: () => DoctorReport | null;
  settings: () => { cloud_host: string | null; claude_model: string | null };
  sealed: (name: string) => boolean;
  now: () => Date;
}

/** The file system half of OpsDeps, for live.ts: bounded reads, atomic writes, links seen as links. */
export function fsDeps(): Pick<OpsDeps, "read" | "write" | "exists" | "isLink" | "list"> {
  return {
    read: (p) => { try { return readFileSync(p, "utf8").slice(0, 1 << 20); } catch { return null; } },
    write: (p, text, mode) => { mkdirSync(dirname(p), { recursive: true, mode: 0o700 }); writeFileSync(`${p}.part`, text, { mode }); renameSync(`${p}.part`, p); },
    exists: existsSync,
    isLink: (p) => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } },
    list: (dir) => { try { return readdirSync(dir).slice(0, 500); } catch { return []; } },
  };
}

export function welcomeOps(d: OpsDeps) {
  const probe: WelcomeProbe = { user: d.user, home: d.home, exists: d.exists, read: d.read, run: d.run, doctor: d.doctor, settings: d.settings, sealed: d.sealed, now: d.now };
  const skipsFile = join(d.home, WELCOME_PATHS.skips);
  return {
    read: async () => ({ ...welcomeView(probe), doctor: doctorView(d.doctor()) }),
    calls: {
      /** Skip a step, or bring it back. Never marks anything done. */
      "welcome.skip": async (b: unknown): Promise<Reply> => {
        if (empty(b)) return ok({ skipped: [...readSkips(d.read(skipsFile))] }, "Name a step to skip or bring back");
        let text: string;
        try { text = withSkip(readSkips(d.read(skipsFile)), b); } catch { return no("bad_step", "not a Welcome step"); }
        d.write(skipsFile, text, 0o644);
        const step = StepIdSchema.parse((b as { step: unknown }).step);
        const v = checkStep(probe, step, readSkips(text));
        return ok(v, v.state === "skipped" ? "Skipped; it stays on the checklist" : v.state === "done" ? "Done" : "Back on the checklist");
      },
      /** Check one step again, now. Only the disk's list and the doctor's own run happen first; nothing is enrolled. */
      "welcome.check": async (b: unknown): Promise<Reply> => {
        if (empty(b)) { const v = welcomeView(probe); return ok(v, `${v.progress.done} of ${v.progress.total} steps done`); }
        const p = z.strictObject({ step: StepIdSchema }).safeParse(b);
        if (!p.success) return no("bad_step", "not a Welcome step");
        const rc = recheckCommand(p.data.step);
        if (rc) d.run(rc.cmd, rc.args);
        const v = checkStep(probe, p.data.step, readSkips(d.read(skipsFile)));
        return ok(v, v.state === "done" ? `${v.title}: done` : `${v.title}: ${v.evidence}`);
      },
    },
  };
}

export function migrateOps(d: OpsDeps) {
  const state = join(d.home, ".local/state/purser/migrate");
  const summaryFile = join(state, "summary.json"), windows = join(d.home, "Windows");
  const mounts = () => parseMountinfo(d.read("/proc/self/mountinfo") ?? "");
  const guard = (p: string) => writeAllowed(p, d.home, mounts(), d.isLink);
  const scan = () => { const r = d.run("lsblk", [...LSBLK_ARGS]); if (r.status !== 0) return null; try { return classify(r.stdout); } catch { return null; } };
  const lastRun = (w: What) => { const t = d.read(join(state, `last-${w}.json`)); if (t === null) return null; try { const p = LastRun.safeParse(JSON.parse(t)); return p.success ? p.data : null; } catch { return null; } };

  /** One import's progress; when it has just finished, its summary is recorded once (and bookmarks converted). */
  const progress = (w: What) => {
    const last = lastRun(w);
    if (!last) return { what: w, source: null, state: "idle" as ImportState, percent: null, files: null, bytes: null, skipped: 0, at: null };
    const st = unitState(d.run("systemctl", ["--user", "show", "-p", "ActiveState,Result", last.unit]).stdout);
    const r = parseRsync(d.read(join(state, `${w}.log`)) ?? "");
    if ((st === "done" || st === "failed") && !last.recorded) {
      let okRun = st === "done";
      if (okRun && w === "bookmarks") {
        const src = join(windows, "Bookmarks"), dst = join(windows, "bookmarks.html"), g = guard(dst), t = d.read(src);
        if (g.ok && t !== null) { try { d.write(dst, bookmarksToHtml(t).html, 0o600); } catch { okRun = false; } } else okRun = false;
      }
      const s = readMigrateSummary(d.read(summaryFile));
      const next: MigrateSummary = { v: 1, imports: [...s.imports, { what: w, source: last.source, at: last.at, files: r.files ?? 0, bytes: r.bytes ?? 0, skipped: r.skipped, ok: okRun }].slice(-100) };
      d.write(summaryFile, `${JSON.stringify(next)}\n`, 0o600);
      d.write(join(state, `last-${w}.json`), `${JSON.stringify({ ...last, recorded: true })}\n`, 0o600);
    }
    return { what: w, source: last.source, state: st, percent: st === "done" ? 100 : r.percent, files: r.files, bytes: r.bytes, skipped: r.skipped, at: last.at };
  };
  const wifi = () => wifiReport(d.list(join(windows, "wifi")).filter((f) => /^Wi-Fi-[^/]{1,80}\.xml$/.test(f)).map((f) => ({ name: f, xml: d.read(join(windows, "wifi", f)) ?? "" })));
  const inventory = (s: (typeof SOURCES)[number]) => parseInventory(d.read(join(state, `inventory-${s}.tsv`)) ?? "");

  return {
    read: async () => {
      const v = scan();
      return {
        volumes: v?.windows ?? [], sticks: v?.sticks ?? [], bitlocker_help: BITLOCKER_HELP,
        inventory: { windows: inventory("windows"), stick: inventory("stick") },
        progress: WHATS.map(progress), wifi: wifi(), summary: readMigrateSummary(d.read(summaryFile)).imports.slice(-12).reverse(),
        items: [
          { id: "documents", title: "Documents", detail: "Documents, Desktop, Pictures, Music and Videos into ~/Windows" },
          { id: "bookmarks", title: "Bookmarks", detail: "Edge's or Chrome's Bookmarks as a file Purser Browser imports (~/Windows/bookmarks.html)" },
          { id: "wifi", title: "Wi-Fi", detail: "The networks you exported to the stick (netsh wlan export profile key=clear)" },
        ],
      };
    },
    calls: {
      "migrate.scan": async (): Promise<Reply> => { const v = scan(); return v ? ok(v, `Found ${v.windows.length} Windows volume${v.windows.length === 1 ? "" : "s"} and ${v.sticks.length} stick${v.sticks.length === 1 ? "" : "s"}; BitLocker is left untouched`) : no("failed", "lsblk did not answer"); },
      /** Count what a source holds; nothing is copied. */
      "migrate.inventory": async (b: unknown): Promise<Reply> => {
        const p = z.strictObject({ source: z.enum(SOURCES).default("windows"), dev: ImportBody.shape.dev }).safeParse(b ?? {});
        if (!p.success) return no("bad_request", "a source (windows or stick) and, for a stick, its partition");
        if (p.data.source === "stick" && !p.data.dev) return no("bad_request", "name the stick's partition");
        const unit = unitInstance({ what: "documents", ...p.data }).replace("@documents.", "@inventory.");
        d.run("systemctl", ["--user", "reset-failed", unit]);
        const r = d.run("systemctl", ["--user", "start", unit]);
        if (r.status !== 0) return no("failed", "the volume could not be read (BitLocker volumes are never opened)");
        const items = inventory(p.data.source);
        return ok(items, items.length ? `${items.reduce((n, i) => n + i.files, 0)} files found; nothing copied yet` : "Nothing to import found there");
      },
      "migrate.import": async (b: unknown): Promise<Reply> => {
        if (empty(b)) return ok({ choices: WHATS, sources: SOURCES }, "Choose what to import: documents, bookmarks or Wi-Fi");
        const p = ImportBody.safeParse(b);
        if (!p.success) return no("bad_request", "documents, bookmarks or wifi, from windows or a stick");
        if (p.data.source === "stick" && !p.data.dev) return no("bad_request", "name the stick's partition");
        const g = guard(windows);
        if (!g.ok) return no("refused", `~/Windows cannot take the import: ${g.reason}`);
        if (progress(p.data.what).state === "running") return no("running", "that import is already running");
        const unit = unitInstance(p.data);
        d.run("systemctl", ["--user", "reset-failed", unit]);
        const r = d.run("systemctl", ["--user", "start", "--no-block", unit]);
        if (r.status !== 0) return no("failed", `${unit} did not start`);
        d.write(join(state, `last-${p.data.what}.json`), `${JSON.stringify({ unit, what: p.data.what, source: p.data.source, at: d.now().toISOString(), recorded: false })}\n`, 0o600);
        return ok({ unit }, `Importing ${p.data.what} from ${p.data.source === "stick" ? "the stick" : "Windows"}, read-only`);
      },
      "migrate.progress": async (): Promise<Reply> => ok({ progress: WHATS.map(progress), wifi: wifi(), summary: readMigrateSummary(d.read(summaryFile)).imports.slice(-12).reverse() }),
    },
  };
}
