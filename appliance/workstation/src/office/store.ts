/**
 * Purser Office (OFFICE.md): documents, sheets and slides made on this machine, kept in ~/Purser/Office inside the
 * TPM-sealed home, one JSON file each (mode 0600, written whole then renamed). Every file is parsed with zod on the way
 * in and out, ids are fixed in form so a path cannot leave the folder, sizes are capped, and exports load nothing and run
 * nothing (./md.ts, ./sheet.ts). Nothing is sent anywhere: Office has no network call.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { htmlPage, mdToHtml, esc } from "./md.js";
import { evaluate, parseRef, show, toCsv } from "./sheet.js";
import { docx, pptx, xlsx } from "./ooxml.js";
import { readDocx, readPptx, readXlsx, READ_LIMITS } from "./ooxmlRead.js";

export const KINDS = ["doc", "sheet", "slides"] as const;
export type Kind = (typeof KINDS)[number];
const Id = z.string().regex(/^[a-z0-9]{3,12}-[a-z0-9]{6,24}$/);
const Title = z.string().trim().min(1).max(120);
const Stamp = z.string().max(40);
const Doc = z.strictObject({ kind: z.literal("doc"), id: Id, title: Title, updated: Stamp, body: z.string().max(500_000) });
const Sheet = z.strictObject({ kind: z.literal("sheet"), id: Id, title: Title, updated: Stamp, cells: z.record(z.string().refine((k) => parseRef(k) !== null, "a cell name"), z.string().max(2000)).refine((c) => Object.keys(c).length <= 5200, "at most 5,200 cells") });
export const LAYOUTS = ["bullets", "title", "two", "quote", "number"] as const;
const Slide = z.strictObject({ title: z.string().max(200), body: z.string().max(4000), notes: z.string().max(4000).default(""), layout: z.enum(LAYOUTS).default("bullets") });
const Slides = z.strictObject({ kind: z.literal("slides"), id: Id, title: Title, updated: Stamp, theme: z.enum(["night", "paper", "purser"]).default("purser"), slides: z.array(Slide).min(1).max(200) });
export const OfficeFile = z.discriminatedUnion("kind", [Doc, Sheet, Slides]);
export type OfficeFile = z.infer<typeof OfficeFile>;
export interface Listed { id: string; kind: Kind; title: string; updated: string; size: number }

const fresh = (kind: Kind) => `${kind}-${randomBytes(9).toString("hex")}`;
export function blank(kind: Kind, title: string, now: Date): OfficeFile {
  const base = { id: fresh(kind), title: Title.parse(title), updated: now.toISOString() };
  if (kind === "doc") return { kind, ...base, body: `# ${title}\n\n` };
  if (kind === "sheet") return { kind, ...base, cells: { A1: "Item", B1: "Count", A2: "", B2: "", B5: "=SUM(B2:B4)", A5: "Total" } };
  return { kind, ...base, theme: "purser", slides: [{ title, body: "- The point\n- The proof\n- The ask", notes: "", layout: "title" }] };
}

export function officeStore(o: { dir: string | null; now: () => Date; seed?: OfficeFile[] }) {
  const mem = new Map<string, OfficeFile>((o.seed ?? []).map((f) => [f.id, f]));
  const path = (id: string) => join(o.dir!, `${Id.parse(id)}.json`);
  const read = (id: string): OfficeFile | null => {
    if (!o.dir) return mem.get(id) ?? null;
    try { return OfficeFile.parse(JSON.parse(readFileSync(path(id), "utf8"))); } catch { return null; }
  };
  const write = (f: OfficeFile) => {
    const ok = OfficeFile.parse(f);
    if (!o.dir) { mem.set(ok.id, ok); return ok; }
    mkdirSync(o.dir, { recursive: true, mode: 0o700 });
    const tmp = `${path(ok.id)}.${randomBytes(4).toString("hex")}.tmp`;
    writeFileSync(tmp, JSON.stringify(ok), { mode: 0o600 }); renameSync(tmp, path(ok.id));
    return ok;
  };
  return {
    list(): Listed[] {
      const files = !o.dir ? [...mem.values()] : (() => { try { return readdirSync(o.dir).filter((n) => /^[a-z0-9]{3,12}-[a-z0-9]{6,24}\.json$/.test(n)).map((n) => read(n.slice(0, -5))).filter((x): x is OfficeFile => !!x); } catch { return []; } })();
      return files.map((f) => ({ id: f.id, kind: f.kind, title: f.title, updated: f.updated, size: JSON.stringify(f).length })).sort((a, b) => b.updated.localeCompare(a.updated));
    },
    open(body: unknown): OfficeFile | null { return read(z.object({ id: Id }).parse(body).id); },
    create(body: unknown): OfficeFile { const b = z.object({ kind: z.enum(KINDS), title: Title.default("Untitled") }).parse(body ?? {}); return write(blank(b.kind, b.title, o.now())); },
    save(body: unknown): OfficeFile {
      const f = OfficeFile.parse(z.object({ file: z.unknown() }).parse(body).file);
      const old = read(f.id); if (old && old.kind !== f.kind) throw new Error("a file keeps its kind");
      return write({ ...f, updated: o.now().toISOString() });
    },
    compute(body: unknown): Record<string, string> {
      const { cells } = z.object({ cells: Sheet.shape.cells }).parse(body);
      const v = evaluate(cells); return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, show(x)]));
    },
    /**
     * A Word, Excel or PowerPoint file opened into a new doc, sheet or slides (./ooxmlRead.ts: bounded, text only,
     * nothing run or fetched); the file itself is not kept. `notes` says what was left out.
     */
    import(body: unknown): { file: OfficeFile; notes: string[] } {
      const b = z.strictObject({ name: z.string().min(1).max(255), data: z.string().max(Math.ceil(READ_LIMITS.fileBytes / 3) * 4).regex(/^[A-Za-z0-9+/]*={0,2}$/) }).parse(body);
      const ext = /\.(docx|xlsx|pptx)$/i.exec(b.name)?.[1]?.toLowerCase();
      if (!ext) throw new Error("Purser Office opens .docx, .xlsx and .pptx files (a file with macros, .docm .xlsm .pptm, is not opened)");
      const bytes = Buffer.from(b.data, "base64");
      const now = o.now().toISOString();
      const named = (t: string) => Title.parse(t.trim() || b.name.replace(/\.[^.]+$/, "") || "Opened file");
      if (ext === "docx") { const r = readDocx(bytes); return { file: write({ kind: "doc", id: fresh("doc"), title: named(r.title), updated: now, body: r.body }), notes: r.notes }; }
      if (ext === "xlsx") {
        const r = readXlsx(bytes);
        const keys = Object.keys(r.cells);
        const cells = keys.length > 5200 ? Object.fromEntries(keys.slice(0, 5200).map((k) => [k, r.cells[k]!])) : r.cells;
        return { file: write({ kind: "sheet", id: fresh("sheet"), title: named(r.title), updated: now, cells }), notes: keys.length > 5200 ? [...r.notes, `only the first 5,200 of ${keys.length} cells were opened`] : r.notes };
      }
      const r = readPptx(bytes);
      return { file: write({ kind: "slides", id: fresh("slides"), title: named(r.title), updated: now, theme: "purser", slides: r.slides }), notes: r.notes };
    },
    export(body: unknown): { filename: string; mime: string; content: string; encoding?: "base64" } {
      const { id, format } = z.object({ id: Id, format: z.enum(["csv", "html", "md", "docx", "xlsx", "pptx"]) }).parse(body);
      const f = read(id); if (!f) throw new Error("no such file");
      return exportFile(f, format);
    },
  };
}

const CSS_DOC = "body{font:16px/1.6 system-ui,sans-serif;max-width:760px;margin:48px auto;padding:0 20px;color:#111}h1,h2,h3{line-height:1.25}code,pre{font-family:ui-monospace,monospace;background:#f4f4f6;border-radius:4px}pre{padding:12px;overflow:auto}blockquote{border-left:3px solid #ccc;margin:0;padding-left:12px;color:#444}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:4px 8px}.addr{color:#666;font-size:.9em}";
const CSS_SLIDES = "body{margin:0;background:#0b0c12;font:22px/1.5 system-ui,sans-serif}section{width:100vw;height:100vh;box-sizing:border-box;padding:8vh 9vw;display:flex;flex-direction:column;justify-content:center;scroll-snap-align:start;border-bottom:1px solid #222}html{scroll-snap-type:y mandatory}.night section{background:#06070b;color:#e8eaf4}.paper section{background:#fbfaf7;color:#16161a}.purser section{background:radial-gradient(1200px 600px at 70% 20%,#231d48,#07080d);color:#eeeaff}h1{font-size:2.4em;margin:0 0 .5em}li{margin:.3em 0}.n{position:absolute;right:3vw;bottom:3vh;opacity:.5;font-size:.6em}.addr{opacity:.7;font-size:.8em}";

/** Word, Excel and PowerPoint (./ooxml.ts), each only for its own kind: the bytes as base64. */
const OOXML = { docx: ["doc", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"], xlsx: ["sheet", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"], pptx: ["slides", "application/vnd.openxmlformats-officedocument.presentationml.presentation"] } as const;
export function exportFile(f: OfficeFile, format: "csv" | "html" | "md" | "docx" | "xlsx" | "pptx"): { filename: string; mime: string; content: string; encoding?: "base64" } {
  const base = f.title.replace(/[^\w .-]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || f.kind;
  if (format === "docx" || format === "xlsx" || format === "pptx") {
    const [kind, mime] = OOXML[format];
    z.literal(kind, { message: `a ${f.kind} is not written as .${format}` }).parse(f.kind);
    const bytes = f.kind === "doc" ? docx(f.title, f.body) : f.kind === "sheet" ? xlsx(f.title, f.cells) : pptx(f.title, f.theme, f.slides);
    return { filename: `${base}.${format}`, mime, content: bytes.toString("base64"), encoding: "base64" };
  }
  if (f.kind === "sheet") {
    if (format === "csv") return { filename: `${base}.csv`, mime: "text/csv", content: toCsv(f.cells) };
    const v = evaluate(f.cells);
    let maxR = 0, maxC = 0; for (const k of Object.keys(f.cells)) { const r = parseRef(k); if (r) { maxR = Math.max(maxR, r.row); maxC = Math.max(maxC, r.col); } }
    const rows = Array.from({ length: maxR + 1 }, (_, r) => `<tr>${Array.from({ length: maxC + 1 }, (_, c) => `<td>${esc(show(v[`${String.fromCharCode(65 + c)}${r + 1}`] ?? ""))}</td>`).join("")}</tr>`).join("");
    return { filename: `${base}.html`, mime: "text/html", content: htmlPage(f.title, `<h1>${esc(f.title)}</h1><table>${rows}</table>`, CSS_DOC) };
  }
  if (f.kind === "doc") {
    if (format === "md") return { filename: `${base}.md`, mime: "text/markdown", content: f.body };
    return { filename: `${base}.html`, mime: "text/html", content: htmlPage(f.title, mdToHtml(f.body), CSS_DOC) };
  }
  if (format === "md") return { filename: `${base}.md`, mime: "text/markdown", content: f.slides.map((s) => `# ${s.title}\n\n${s.body}\n`).join("\n---\n\n") };
  const body = `<div class="${f.theme}">${f.slides.map((s, i) => `<section><h1>${esc(s.title)}</h1>${mdToHtml(s.body)}<span class="n">${i + 1} / ${f.slides.length}</span></section>`).join("")}</div>`;
  return { filename: `${base}.html`, mime: "text/html", content: htmlPage(f.title, body, CSS_SLIDES) };
}
