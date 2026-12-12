// Purser Office, the store and exports (appliance/workstation/src/office/store.ts, md.ts): files parsed on the way in
// and out, ids that cannot leave the folder, kinds that do not change, files written 0600; exports load and run
// nothing: every text escaped, no script, no link to click, no image to fetch, a page CSP of default-src 'none'.
import { describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { officeStore } from "../appliance/workstation/src/office/store.js";
import { mdToHtml } from "../appliance/workstation/src/office/md.js";

const NOW = () => new Date("2026-12-12T08:00:00Z");

describe("Purser Office's store", () => {
  it("creates, saves, lists and opens each kind; files are 0600 in its folder", () => {
    const dir = mkdtempSync(join(tmpdir(), "office-")), st = officeStore({ dir, now: NOW });
    const d = st.create({ kind: "doc", title: "Board memo" }), s = st.create({ kind: "sheet", title: "Budget" }), p = st.create({ kind: "slides", title: "Pilot" });
    expect(st.list().map((x) => x.kind).sort()).toEqual(["doc", "sheet", "slides"]);
    const saved = st.save({ file: { ...d, body: "# Board memo\n\nHello" } });
    expect(st.open({ id: d.id })).toMatchObject({ body: "# Board memo\n\nHello", updated: saved.updated });
    for (const f of readdirSync(dir)) expect(statSync(join(dir, f)).mode & 0o777).toBe(0o600);
    expect(s.kind).toBe("sheet"); expect(p.kind).toBe("slides");
  });

  it("refuses an id that could leave the folder, a changed kind, an oversized or unknown shape", () => {
    const st = officeStore({ dir: null, now: NOW });
    const d = st.create({ kind: "doc", title: "x" });
    for (const id of ["../etc/passwd", "doc-../../x", "DOC-ABCDEF", "a"]) expect(() => st.open({ id })).toThrow();
    expect(() => st.save({ file: { kind: "sheet", id: d.id, title: "x", updated: "", cells: {} } })).toThrow(/keeps its kind/);
    expect(() => st.save({ file: { ...d, body: "x".repeat(500_001) } })).toThrow();
    expect(() => st.save({ file: { ...d, macro: "run()" } })).toThrow();
    expect(() => st.save({ file: { kind: "sheet", id: "sheet-abcdef12", title: "t", updated: "", cells: { ZZ9999: "1" } } })).toThrow();
  });

  it("computes a sheet's values without running anything", () => {
    const st = officeStore({ dir: null, now: NOW });
    expect(st.compute({ cells: { A1: "2", A2: "3", A3: "=A1*A2" } })).toMatchObject({ A3: "6" });
  });

  it("exports: a sheet as CSV (defused) or HTML, a doc as Markdown or HTML, slides as one page or Markdown", () => {
    const st = officeStore({ dir: null, now: NOW });
    const s = st.save({ file: { ...st.create({ kind: "sheet", title: "Budget" }), cells: { A1: "=\"=cmd\"", B1: "<script>x</script>" } } });
    expect(st.export({ id: s.id, format: "csv" }).content).toBe("'=cmd,<script>x</script>\r\n");
    const html = st.export({ id: s.id, format: "html" }).content;
    expect(html).not.toContain("<script>"); expect(html).toContain("&lt;script&gt;");
    const d = st.save({ file: { ...st.create({ kind: "doc", title: "Memo" }), body: "# Hi\n\n<img src=x onerror=alert(1)> [click](https://evil.example) ![p](https://evil.example/p.png)" } });
    const page = st.export({ id: d.id, format: "html" }).content;
    expect(page).toContain("default-src 'none'");
    expect(page).not.toMatch(/<img|<a |<script|onerror=alert\(1\)>/i);
    expect(page).toContain("click <span class=\"addr\">(https://evil.example)</span>");
    expect(page).toContain("[image: p]");
    const p = st.create({ kind: "slides", title: "Pilot" });
    const deck = st.export({ id: p.id, format: "html" });
    expect(deck.filename).toBe("Pilot.html"); expect(deck.content.match(/<section>/g)).toHaveLength(1);
  });

  it("Markdown: headings, lists, quotes, code, tables; every text escaped", () => {
    const h = mdToHtml("# A <b>\n\n- one **two** *three* `four`\n1. x\n> quoted\n\n```\n<raw>\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |");
    expect(h).toContain("<h1>A &lt;b&gt;</h1>");
    expect(h).toContain("<li>one <strong>two</strong> <em>three</em> <code>four</code></li>");
    expect(h).toContain("<ol><li>x</li></ol>");
    expect(h).toContain("<blockquote>quoted</blockquote>");
    expect(h).toContain("<pre><code>&lt;raw&gt;</code></pre>");
    expect(h).toContain("<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table>");
  });
});
