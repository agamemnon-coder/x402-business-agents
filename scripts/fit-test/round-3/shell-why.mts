// npx tsx scripts/fit-test/round-3/shell-why.mts <tree> <out.json>: what the portal loads first, and by which call each piece got there.
const R = process.argv[2]!; const { consolePage } = await import(R + "/cloud/src/console.ts"); const { pieces } = await import(R + "/cloud/src/parts/page.ts"); const { splitScript, needsOf, CEREMONY, SIGNS, SHELL_ROOTS } = await import(R + "/cloud/src/parts/split.ts") as any;
import { gzipSync } from "node:zlib"; import { writeFileSync } from "node:fs";
const cfg = { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "in.cloud.test", engine: true };
let html = consolePage("PORTAL-NONCE", cfg); const p = pieces(html), s = splitScript(p.script), { needs, fills } = needsOf(s.blocks, s.by);
const shell = new Set(s.shell), name = (b: any) => b.names.join(",") || b.text.slice(0, 60).replace(/\n/g, " ");
console.log("script", p.script.length, "shell", s.shell.reduce((n: number, b: any) => n + b.text.length, 0), "gz", gzipSync(s.shell.map((b: any) => b.text).join("\n")).length, "views late", s.views.size);
const cut = new Set([...s.views.keys()].map((v: string) => s.by.get(v)));
const asks = new Set(s.blocks.filter((b: any) => CEREMONY.test(b.text) && !cut.has(b)).flatMap((b: any) => b.names)), kept = new Set(SHELL_ROOTS);
const why = (b: any) => b.acts && !fills.has(b) ? "acts" : CEREMONY.test(b.text) ? "ceremony" : SIGNS.test(b.text) ? "signs" : [...b.words].some((w: any) => asks.has(w)) ? "calls " + [...b.words].filter((w: any) => asks.has(w)).join() : b.names.some((n: string) => kept.has(n)) ? "kept" : "";
const from = new Map<any, any>(), todo = s.blocks.filter((b: any) => !cut.has(b) && why(b)); for (const b of todo) from.set(b, null);
for (let i = 0; i < todo.length; i++) for (const t of needs.get(todo[i])!) if (!from.has(t) && !cut.has(t)) { from.set(t, todo[i]); todo.push(t); }
const path = (b: any) => { const out = []; for (let x = b; x; x = from.get(x)) out.push(name(x).slice(0, 40)); let r = b; while (from.get(r)) r = from.get(r); return out.join(" < ") + (from.has(b) ? ` [${why(r)}]` : " [DEAD]"); };
const rows = s.shell.map((b: any) => ({ n: name(b), len: b.text.length, p: path(b) })); writeFileSync(process.argv[3]!, JSON.stringify(rows));
