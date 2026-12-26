// What purser-desk and `purser doctor` check before they trust the installed files (ROADMAP P0 14): the apps' page
// (/usr/share/purser/desk: index.html and every script and stylesheet it names) and the bundled programs
// (/usr/lib/purser/workstation: manifest.json, written by scripts/bundle.ts, names every .mjs). A missing file is named,
// never guessed around: the first real boot showed what a silent gap costs ("Could not connect to 127.0.0.1").
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

/** The files the page cannot do without, whatever index.html says. */
export const DESK_CORE = ["index.html", "desk.js", "desk.css"] as const;
export const MANIFEST = "manifest.json";
/** Files purser-desk makes itself at start (the globe's script, the seal's: src/ui/seal.ts), never installed. */
export const GENERATED = ["globe.js", "seal.js"] as const;

/** The bundle's manifest (scripts/bundle.ts): program names only, each one `<name>.mjs` beside it. */
export const Manifest = z.strictObject({
  v: z.literal(1),
  programs: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)).min(1).max(200),
  files: z.array(z.string().regex(/^[a-z0-9][a-z0-9.-]{0,63}$/)).max(400),
});
export type Manifest = z.infer<typeof Manifest>;

export interface BundleCheck { ok: boolean; missing: string[]; notes: string[] }

/** The same-origin files index.html names (`src="/x.js"`, `href="/x.css"`), plain names only. */
export function pageRefs(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/\b(?:src|href)="\/([a-z0-9][a-z0-9._-]{0,63}\.(?:js|css))"/g)) out.add(m[1]!);
  return [...out];
}

/** The apps' page: every core file and every file index.html names, present in `uiDir`. */
export function checkUi(uiDir: string, exists: (p: string) => boolean = existsSync, read: (p: string) => string | null = readText): BundleCheck {
  const html = read(join(uiDir, "index.html"));
  const want = new Set<string>([...DESK_CORE, ...(html ? pageRefs(html) : [])]);
  const missing = [...want].filter((f) => !(GENERATED as readonly string[]).includes(f) && !exists(join(uiDir, f))).map((f) => join(uiDir, f));
  return { ok: missing.length === 0, missing, notes: [] };
}

/** The bundled programs: manifest.json, then every program and file it names. Without a manifest, the programs every
 *  app and unit needs at least (purser-desk, purser, purser-doctor) are looked for, and the gap is said. */
export function checkPrograms(distDir: string, exists: (p: string) => boolean = existsSync, read: (p: string) => string | null = readText): BundleCheck {
  const raw = read(join(distDir, MANIFEST));
  let m: Manifest | null = null;
  if (raw !== null) { try { const p = Manifest.safeParse(JSON.parse(raw)); if (p.success) m = p.data; } catch { m = null; } }
  const notes: string[] = [];
  const want = m ? [...m.programs.map((p) => `${p}.mjs`), ...m.files] : ["purser-desk.mjs", "purser.mjs", "purser-doctor.mjs"];
  if (!m) notes.push(raw === null ? `${join(distDir, MANIFEST)} is missing: only the core programs were checked` : `${join(distDir, MANIFEST)} is not a valid manifest: only the core programs were checked`);
  const missing = want.filter((f) => !exists(join(distDir, f))).map((f) => join(distDir, f));
  return { ok: missing.length === 0 && m !== null, missing, notes };
}

function readText(p: string): string | null { try { return readFileSync(p, "utf8"); } catch { return null; } }
