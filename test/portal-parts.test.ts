// The portal in parts (cloud/src/parts/, docs/portal-parts.md): what the page is cut into, what can never be late, what
// happens when a part does not come, and that the parts together are the console's one script and stylesheet, no more, no less.
import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { createContext, Script } from "node:vm";
import { DATA_NL } from "../src/ui/i18n.js";
import { FINDING_SENTENCES } from "../src/ui/findingsNl.js";
import ts from "typescript";
import { consoleCsp, consolePage, consoleResponse } from "../cloud/src/console.js";
import { NL_EXACT, NL_JS, NL_PATTERNS } from "../cloud/src/consoleNl.js";
import { UNUSED_WORDS } from "../cloud/src/parts/unusedWords.js";
import { UNUSED_CLASSES } from "../cloud/src/parts/unusedCss.js";
import { itemsOf, splitCss } from "../cloud/src/parts/css.js";
import { blocksOf } from "../cloud/src/parts/lex.js";
import { HINT_JS, LOADER_JS, PART_WORDS } from "../cloud/src/parts/loader.js";
import { cutPage, documentOf, inOneLanguage, pieces, portalPage, rulesIn, type Portal, type PortalLang } from "../cloud/src/parts/page.js";
import { CEREMONY, LATE_WITH_PASSKEY, SHELL_ROOTS, SIGNS, splitScript } from "../cloud/src/parts/split.js";
import type { CloudEnv } from "../cloud/src/app.js";

const cfg = { origin: "https://portal.test", rpId: "portal.test", mailDomain: "in.test", engine: true };
const page = (n: string) => consolePage(n, cfg), html = page("PORTAL-NONCE"), one = pieces(html);
const p: Portal = await cutPage(html), LANGS: PortalLang[] = ["en", "nl"];
const text = (f: { body: string | Uint8Array }) => String(f.body);

describe("the reader of the console's script", () => {
  it("finds the statements, names and doings a real parser finds", () => {
    const ast = ts.createSourceFile("portal.js", one.script, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS), names: string[] = [];
    const nameOf = (n: ts.BindingName): string[] => ts.isIdentifier(n) ? [n.text] : n.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : nameOf(e.name)));
    let acting = 0;
    for (const n of ast.statements) {
      if (ts.isVariableStatement(n)) names.push(...n.declarationList.declarations.flatMap((d) => nameOf(d.name)));
      else if (ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n)) names.push(n.name!.text);
      else if (!ts.isEmptyStatement(n)) acting++;
    }
    expect(blocksOf(one.script).flatMap((b) => b.names).sort()).toEqual(names.sort());
    expect(acting).toBeGreaterThan(0);
    // Each block's mark of doing something when the page opens is the parser's too.
    const wrong = blocksOf(one.script).filter((b) => b.acts !== ts.createSourceFile("b.js", b.text, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS).statements.some((x) => !(ts.isVariableStatement(x) || ts.isFunctionDeclaration(x) || ts.isClassDeclaration(x) || ts.isEmptyStatement(x))));
    expect(wrong.map((b) => b.text.slice(0, 80))).toEqual([]);
  });
  it("refuses what it cannot read, instead of guessing", () => {
    expect(() => blocksOf("const a=`x${1}`;")).toThrow(/template/);
    expect(() => blocksOf("const a='x\n';")).toThrow(/does not end/);
    for (const [what, src, why] of [
      ["a template in a template", "const a=`x${`y${1}`}`;", /template/], ["a string that does not end", 'const a="x\n";', /does not end/], ["a comment that does not end", "const a=1;/* const b=2;", /comment that does not end/],
      ["a '/' after a '}'", "function a(){if(1){}/x'/.test('')}", /divide or start/], ["a statement before without its ';'", "const a=1\nfunction b(){}", /without its ';'/],
      ["a call after a statement without its ';'", "const a=1\nfoo();", /without its ';'/], ["a bracket too many", "function a(){}}\nconst b=1;", /nothing opened/], ["a bracket too few", "function a(){\nconst b=1;", /not closed/],
    ] as const) expect(() => blocksOf(src), what).toThrow(why);
    expect(() => splitScript("function route(){}\nconst a=1;\nconst a=2;")).toThrow(/twice/);
  });
});

describe("what a table of words asks for", () => {
  const long = "a".repeat(4_000), of = (table: string) => { const s = splitScript(`const W=${table};\nfunction timeline(){return '${long}'}\nfunction aView(){return timeline()}\nfunction start(){return W}\nfunction route(){return aView()}\nstart();`); return s.shell.some((b) => b.names[0] === "timeline"); };
  it("a sentence that happens to hold a function's name brings nothing into the first script; a table that calls it does", () => {
    expect(of('{"en":{"a":"the timeline of it"},"nl":{"a":"de tijdlijn"}}')).toBe(false);
    expect(of('{"en":{"a":timeline},"nl":{"a":"de tijdlijn"}}')).toBe(true);
    // Not a table of words: a name in a string may be asked for by that name.
    expect(of('{"first":"timeline"}')).toBe(true);
  });
});

describe("one language a file", () => {
  it("every table of words answers in each file as the whole one does in that language", () => {
    const src = blocksOf(one.script), run = (text: string, name: string) => { try { return JSON.stringify(new Script(`${text}\n;${name}`).runInContext(createContext({}))); } catch { return null; } };
    let cut = 0;
    const alone: string[] = [];
    for (const lang of LANGS) {
      const served = new Map([p.shell, ...p.late.values()].flatMap((f) => blocksOf(text(f[lang])).flatMap((b) => b.names.map((n) => [n, b.text] as const))));
      for (const b of src) for (const n of b.names) {
        if (!new RegExp(`\\b${n} ?= ?\\{\\s*"?(?:en|nl)"?:`).test(b.text) || n === "LS") continue;
        const was = run(b.text, n), is = run(served.get(n)!, n);
        if (was === null) { alone.push(n); continue; }
        expect(is, n).not.toBeNull();
        const w = JSON.parse(was) as Record<string, Record<string, unknown>>, s = JSON.parse(is!) as typeof w;
        if (is !== was) cut++;
        // The page's own language word for word; asked in English for a word, there is one in the same cases.
        for (const [k, v] of Object.entries(w[lang]!)) expect(s[lang]![k], `${n} ${k}`).toEqual(v);
        for (const k of new Set([...Object.keys(w.en!), ...Object.keys(s.en!)])) expect(!!s.en![k], `${n}.en ${k}`).toBe(!!w.en![k]);
      }
    }
    expect(cut).toBeGreaterThan(60);
    // Those that need more than themselves to be made: named, so a new one is looked at.
    expect([...new Set(alone)].sort()).toEqual([]);
    // The read-aloud of the signed terms takes its own language: both, in both files.
    for (const lang of LANGS) for (const n of ["SAY_W", "SAY_CUR"]) {
      const b = src.find((x) => x.names.includes(n))!, there = blocksOf(text(p.shell[lang])).find((x) => x.names.includes(n))!;
      expect(run(there.text, n), `${n} ${lang}`).toBe(run(b.text, n));
    }
  });
  it("a table asked for a language of its own choice keeps both", () => {
    const both = "const T={en:{a:'one'},nl:{a:'een'}};";
    for (const [use, left] of [["T[NL?'nl':'en'].a", false], ["T.en.a", false], ["T[lang].a", true], ["f(T)", true]] as const) {
      const all = blocksOf(`${both}\nconst x=()=>${use};`), s = inOneLanguage(all[0]!, "nl", all);
      expect(s.includes("one"), use).toBe(left);
    }
  });
});

describe("awkward code it does read", () => {
  const read = (src: string) => blocksOf(src).map((b) => [b.names.join(), b.text]);
  it.each([
    ["a regular expression after a condition", "function a(s){if(s)/['\"{]/.test(s)}\nconst b=1;", ["a", "b"]],
    ["one after an opening bracket, with a '/' in its set", "const a=[/[/'\"]\\/}/g,(/\\)\\{/)];\nconst b=1;", ["a", "b"]],
    ["a division after a bracket, and after ++", "const a=(1+2)/3+'}'.length/2;let i=0;const q=i++/2+'/'.length;\nconst b=1;", ["a,i,q", "b"]],
    ["a property named as a word of the language", "const a=x.in/2/y.return;\nconst b='{';", ["a", "b"]],
    ["a comment that looks like code, and code that looks like a comment", "const a='/* not one */ // nor this';\n// function c(){ '\n/* const d=`\n*/\nconst b='*/';", ["a", "b"]],
    ["brackets in strings and templates", "const a='(['+\"{\"+`}\n'\n`;\nconst b=1;", ["a", "b"]],
    ["names from patterns", "const {a,b:c,d=2}=x,[e,,f]=y;\nasync function* g(){}", ["a,c,d,e,f", "g"]],
  ])("%s", (_what, src, names) => { expect(read(src).map(([n]) => n)).toEqual(names); new Script(src); });
  it("a comment goes, a text that looks like one stays", () => {
    expect(read("const a='/* x */';// y\nconst b=1;/* z */")).toEqual([["a", "const a='/* x */';"], ["b", "const b=1;"]]);
  });
  it("a screen or a function it has no place for goes to the shell, not to nowhere", () => {
    const s = splitScript(`function route(){return aView}\nroute();\nfunction aView(){return '${"a".repeat(3000)}'}\nfunction newView(){return 1}\nfunction nobody(){return 2}`);
    expect(s.shell.flatMap((b) => b.names)).toEqual(expect.arrayContaining(["newView", "nobody"]));
    expect([...s.views.keys()]).toEqual(["aView"]);
  });
});

describe("what can be late", () => {
  const shell = new Set(p.split.shell.flatMap((b) => b.names));
  it("never a statement that asks for a passkey or a payment confirmation, but the platform admin's own page", () => {
    const late = p.split.late.flatMap((f) => f.blocks).filter((b) => CEREMONY.test(b.text)).flatMap((b) => b.names);
    expect(late).toEqual([...LATE_WITH_PASSKEY]);
    expect(p.split.blocks.filter((b) => CEREMONY.test(b.text)).length).toBeGreaterThan(5);
    // The admin's page signs no payment: it knows neither the terms' hash nor the approval's challenge.
    expect(p.split.by.get("platformView")!.text).not.toMatch(/terms_sha256|approve\/v1|awxSign|paySign/);
  });
  it("nor one that calls such a statement, has terms signed or sends an approval; a view that does is not cut off", () => {
    const asks = new Set(p.split.blocks.filter((b) => CEREMONY.test(b.text) && !p.views.has(b.names[0] ?? "")).flatMap((b) => b.names));
    const signs = p.split.blocks.filter((b) => SIGNS.test(b.text)).flatMap((b) => b.names);
    for (const n of ["payCard", "awxSign", "approvalCredential"]) expect(shell.has(n), n).toBe(true);
    expect(signs).toContain("awxSign");
    for (const n of signs) expect(shell.has(n), n).toBe(true);
    const late = p.split.late.flatMap((f) => f.blocks);
    // Only a view itself, or a page of its own (REC_PAGES.x = function…), may name one: a whole card of the shell's placed on its page, or a session opened a step further.
    const named = Object.fromEntries(late.map((b) => [b.names.join() || b.text.split("=")[0]!, [...b.words].filter((w) => asks.has(w)).sort()] as const).filter(([, w]) => w.length));
    // 25 Dec 2026: Agent passports and Call-backs load late; each names its one signature, which is here. So does taking a payment out of a batch (26 Dec), which pays nothing.
    expect(named).toEqual({ startView: ["enrolPasskey", "hasPasskeys", "signIn"], callbacksView: ["passkeyFor"], batchOutView: ["passkeyFor"], passportsView: ["agpSignAsk", "agpSignPassport"], securityView: ["stopCard"], settingsView: ["securityCard", "stepUp"], laptopsView: ["lpLock"],
      "REC_PAGES.access": ["signAccess", "stepUp"], "REC_PAGES.monthly": ["stepUp"], "REC_PAGES.data": ["stepUp"] });
    // The same found in a script of its own: the wrapper goes to the shell, a view that signs stays there whole.
    const own = splitScript(`function route(){return [aView,bView]}\nroute();\nfunction approvalCredential(){return navigator.credentials.get({})}\nfunction wrap(){return approvalCredential()}\nfunction send(){return api('/x/approve')}\nfunction aView(){return [wrap(),send(),'${"a".repeat(3000)}']}\nfunction bView(){return approvalCredential()}`);
    expect([...own.views.keys()]).toEqual(["aView"]);
    expect(own.late.flatMap((f) => f.blocks.flatMap((b) => b.names))).toEqual(["aView"]);
  });
  it("never signing, stop-all or the sign-in, nor anything they use", () => {
    for (const n of SHELL_ROOTS) expect(shell.has(n), n).toBe(true);
    // Every word a shell statement says that is a name of the script is in the shell too, or a late view's stand-in.
    const missing = new Set<string>();
    for (const b of p.split.shell) for (const w of b.words) if (p.split.by.has(w) && !shell.has(w) && !p.views.has(w)) missing.add(w);
    expect([...missing]).toEqual([]);
  });
  it("and signing never reaches a late view: what a signature needs is there before the page opens", () => {
    // From each ceremony and each signing root, follow every name; route() and the views' own stand-ins are navigation.
    const by = p.split.by, seen = new Set<string>(), found: string[] = [];
    const todo = [...SHELL_ROOTS.slice(0, 8), ...p.split.shell.filter((b) => CEREMONY.test(b.text)).flatMap((b) => b.names)];
    const stop = new Set(["route", "settingsView"]);
    for (let n = todo.pop(); n; n = todo.pop()) {
      if (seen.has(n) || stop.has(n)) continue;
      seen.add(n);
      if (p.views.has(n)) { found.push(n); continue; }
      for (const w of by.get(n)?.words ?? []) if (by.has(w)) todo.push(w);
    }
    expect(found).toEqual([]);
  });
  it("a file needs only the shell and the files before it, for every view that loads it", () => {
    const home = new Map(p.split.late.flatMap((f) => f.blocks.flatMap((b) => b.names.map((n) => [n, f.id] as const))));
    for (const [view, ids] of p.views) for (const [k, id] of ids.entries()) {
      const have = new Set(ids.slice(0, k + 1));
      for (const b of p.split.late.find((f) => f.id === id)!.blocks) for (const w of b.words) {
        const at = home.get(w);
        if (at && !p.views.has(w)) expect(have.has(at), `${view}: ${b.names[0]} in ${id} needs ${w} of ${at}`).toBe(true);
      }
    }
  });
});

describe("nothing is lost", () => {
  it("every statement is in the shell or in one late file", () => {
    const count = new Map<number, number>();
    for (const b of [...p.split.shell, ...p.split.late.flatMap((f) => f.blocks)]) count.set(b.i, (count.get(b.i) ?? 0) + 1);
    expect(count.size).toBe(p.split.blocks.length);
    expect([...count.values()].every((n) => n === 1)).toBe(true);
  });
  it("every file runs as a script beside the others, in both languages, and makes no name the browser keeps for itself", () => {
    for (const lang of LANGS) {
      new Script([text(p.shell[lang]), ...[...p.late.values()].map((f) => text(f[lang]).replace(/^function (\w+View)\(/m, "function $1("))].join("\n;"));
      for (const f of [p.shell, ...p.late.values()]) expect(text(f[lang]).startsWith("'use strict';\n")).toBe(true);
    }
    const fixed = ["window", "document", "location", "top", "undefined", "NaN", "Infinity"];
    expect([...p.split.by.keys()].filter((n) => fixed.includes(n))).toEqual([]);
  });
  it("every rule of the stylesheet is in the shell's or comes back in its own place", () => {
    const plain = (css: string, out: string[] = [], at = ""): string[] => { for (const x of itemsOf(css)) { if (x.body !== null && /^@(?:media|supports|container)\b/.test(x.head)) plain(x.body, out, `${at}${x.head.replace(/\s+/g, " ")}|`); else out.push(`${at}${x.head.replace(/\s+/g, " ")}{${(x.body ?? ";").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\s+/g, " ").trim()}`); } return out; };
    // The shell's stylesheet with each gap filled again reads as the whole one, rule by rule, in order.
    const late = new Map<number, Map<number, string>>();
    for (const rules of p.rules.values()) for (const r of rules) (late.get(r.gap) ?? late.set(r.gap, new Map()).get(r.gap)!).set(r.order, r.text);
    let gap = 0;
    const whole = text(p.look).replace(/@media all\{\}/g, () => [...late.get(gap++)!].sort((a, b) => a[0] - b[0]).map((x) => x[1]).join(""));
    expect(gap).toBe(late.size);
    // But for the selectors of classes nothing carries any more (cloud/src/parts/unusedCss.ts).
    const has = (sel: string) => (sel.replace(/\([^()]*\)/g, "").match(/\.[A-Za-z_][\w-]*/g) ?? []).some((c) => UNUSED_CLASSES.has(c.slice(1)));
    const used = (list: string[]) => list.flatMap((r) => { const at = r.lastIndexOf("|", r.indexOf("{")) + 1, to = r.indexOf("{", at), left = r.slice(at, to).split(/,(?![^(]*\))/).filter((x) => !has(x)); return left.length ? [r.slice(0, at) + left.map((x) => x.trim()).join(",") + r.slice(to)] : []; });
    // White space round a declaration's signs says nothing; everywhere else it is compared.
    const tidy = (list: string[]) => list.map((r) => r.replace(/("[^"]*"|'[^']*'|url\([^)]*\))|\s*([;:,{}])\s*/g, (_m, q: string | undefined, c: string) => q ?? c).replace(/;(\}?)$/, "$1"));
    expect(tidy(used(plain(whole)))).toEqual(tidy(used(plain(one.css))));
    for (const r of plain(whole)) expect(has(r.slice(0, r.indexOf("{"))), r.slice(0, 80)).toBe(false);
    for (const c of UNUSED_CLASSES) expect(new RegExp(`(?<![\\w-])${c}(?![\\w-])`).test(one.head + one.body + one.script), `${c} is named again: take it off the list`).toBe(false);
  });
  it("a rule stays with the shell when any of its selectors may match without a late file", () => {
    const css = ".late .x{a:b}.shell,.late{c:d}:is(.late){e:f}@media print{.late{g:h}.shell{i:j}}h1{k:l}";
    const s = splitCss(css, (n) => (n === "late" ? ["one"] : null));
    expect(s.shell).toBe("@media all{}.shell,.late{c:d}:is(.late){e:f}@media all{}@media print{.shell{i:j}}h1{k:l}");
    expect(s.late.get("one")).toEqual([{ gap: 0, order: 0, text: ".late .x{a:b}" }, { gap: 1, order: 0, text: "@media print{.late{g:h}}" }]);
    expect(rulesIn(css)).toBe(6);
  });
  it("each language's words are whole: the shell's and the late files' together", () => {
    const LS = JSON.parse(/^const LS=(\{[\s\S]*\});?$/.exec(p.split.by.get("LS")!.text)![1]!) as Record<PortalLang, { m: Record<string, string> }>;
    const code = p.split.blocks.filter((b) => b.names[0] !== "LS").map((b) => b.text).join("\n") + one.head + one.body;
    for (const lang of LANGS) {
      const own = JSON.parse(/const LS=\(\(x\)=>\(\{en:x,nl:x\}\)\)\((\{.*\})\);/.exec(text(p.shell[lang]))![1]!) as { lang: string; m: Record<string, string> };
      const moved = Object.assign({}, ...[...p.late.values()].map((f) => JSON.parse(/^partWords\((\{.*\})\);$/m.exec(text(f[lang]))?.[1] ?? "{}") as object)) as Record<string, string>;
      expect(own.lang).toBe(lang);
      // What the page's own markup says is there from the start: the menu, and the ribbon that says it is test money.
      const frame = [...(one.head + one.body).matchAll(/data-t="([^"]+)"/g)].map((m) => m[1]!);
      expect(frame.length).toBeGreaterThan(5);
      for (const k of frame) expect(k in own.m, k).toBe(true);
      // All but the words nobody says any more (cloud/src/parts/unusedWords.ts), and none of those is said by the script.
      expect({ ...own.m, ...moved }).toEqual(Object.fromEntries(Object.entries(LS[lang].m).filter(([k]) => !UNUSED_WORDS.has(k) || k in own.m || k in moved)));
      for (const k of UNUSED_WORDS) if (new RegExp(`['"\`]${k.replace(/[\\.]/g, "\\$&")}['"\`]`).test(code)) expect(k in own.m || k in moved, k).toBe(true);
      expect(Object.keys(moved).length).toBeGreaterThan(500);
    }
  });
});

describe("the document", () => {
  const doc = documentOf(html, p);
  it("carries no words, no script of the console and no style, only the list of parts, each with its SHA-384", () => {
    for (const f of [p.look, p.shell.en, p.shell.nl, ...[...p.late.values()].flatMap((x) => [x.en, x.nl])]) {
      expect(doc).toContain(f.path);
      expect(doc).toContain(f.sri);
      expect(f.sri).toBe(`sha384-${createHash("sha384").update(f.body).digest("base64")}`);
      expect(f.path).toContain(createHash("sha256").update(f.body).digest("hex").slice(0, 12));
    }
    expect(doc).not.toContain("async function route(");
    expect(doc).not.toMatch(/<style/);
  });
  it("a Dutch page brings the server's sentences in a file of their own, whole; what the page puts in Dutch as it starts needs none of them", async () => {
    expect(doc).toContain(p.dutch.path);
    expect(doc).toContain(p.dutch.sri);
    const got: unknown[] = [], L: { data: Record<string, unknown>; f?: unknown } = { data: {} }, ctx = { L, nlSentences: (x: unknown[]) => got.push(x), partIn: (...x: unknown[]) => got.push(x[0]) };
    new Script(text(p.dutch)).runInNewContext(ctx);
    expect(JSON.parse(JSON.stringify(got))).toEqual([JSON.parse(JSON.stringify(NL_PATTERNS)), "dutch"]);
    // What a check wrote down comes with them, and the first script holds none of it (29 Dec 2026).
    const same = (x: unknown) => JSON.parse(JSON.stringify(x)) as unknown;
    expect(same(L.f)).toEqual(same(FINDING_SENTENCES)); expect(Object.keys(L.data).sort()).toEqual(Object.keys(DATA_NL).filter((k) => k.startsWith("finding.")).sort());
    expect(text(p.shell.nl)).not.toContain(FINDING_SENTENCES["finding.overdue"]![0]![1]); expect(text(p.shell.nl)).toContain("const saidNl=");
    // The engine's own words the shell puts in Dutch as it starts (nxOwn at the top level) read the same without the patterns.
    const consts = p.split.blocks.filter((b) => /^const \w+=nxOwn\(/.test(b.text));
    expect(consts.length).toBeGreaterThan(1);
    const own = (L: object) => new Script(`const NL=true,L=${JSON.stringify(L)};${NL_JS};${consts.map((b) => b.text).join("\n")}\nJSON.stringify([${consts.flatMap((b) => b.names).join()}])`).runInNewContext({}) as string;
    expect(own({ x: NL_EXACT }).length).toBeGreaterThan(1_000);
    expect(own({ x: NL_EXACT })).toBe(own({ x: NL_EXACT, p: NL_PATTERNS }));
  });
  it("an answer is put in Dutch once that file is in; when it does not come the answer goes on, in English", async () => {
    const world = (partOne: unknown, nl = true) => new Script(`const NL=${nl},L={x:{}};${NL_JS};({nx,nlReady,nlSentences})`).runInNewContext({ partOne, setTimeout: (f: () => void) => setTimeout(f, 5) }) as { nx: (s: string) => string; nlReady: () => Promise<void>; nlSentences: (x: unknown) => void };
    let asked = 0;
    const good = world(async () => { asked++; good.nlSentences(NL_PATTERNS); });
    await good.nlReady(); await good.nlReady();
    expect([asked, good.nx("too many requests; wait a minute")]).toEqual([1, "Te veel aanvragen. Wacht een minuut"]);
    for (const lost of [() => Promise.reject(new Error("lost")), () => new Promise(() => {})]) {
      const w = world(lost);
      await w.nlReady();
      expect(w.nx("too many requests; wait a minute")).toBe("too many requests; wait a minute");
    }
    await world(() => { throw new Error("an English page asks for nothing"); }, false).nlReady();
    expect(p.split.by.get("api")!.text).toMatch(/if\(NL\)await nlReady\(\);\s*if\(NL&&j/);
  });
  it("lets the policy pass the exact addresses of the parts and what the one page allowed, nothing else", () => {
    const list = JSON.parse(/return (\[[^\]]*\])\.indexOf\(u\)/.exec(doc)![1]!) as string[];
    expect(new Set(list)).toEqual(new Set([...one.urls, ...[p.shell, ...p.late.values()].flatMap((f) => [f.en.path, f.nl.path]), p.dutch.path]));
    expect(consoleCsp("n")).toContain("require-trusted-types-for 'script'");
    expect(consoleCsp("n")).toContain("script-src 'nonce-n' 'self'");
  });
  it("has every script and the stylesheet under the request's nonce", async () => {
    const own = await portalPage("abc123", "test", page);
    expect(own).not.toContain("PORTAL-NONCE");
    expect(own.match(/<script[^>]*>/gi)).toEqual(['<script nonce="abc123">', '<script nonce="abc123">']);
    expect(own.match(/<link id="look"[^>]*>/)![0]).toMatch(/nonce="abc123".*integrity="sha384-.*crossorigin="anonymous"/);
  });
  it("says what happened, in both languages, when a part does not come", () => {
    expect(PART_WORDS.en.p).toContain("Opening this page signed or paid nothing; what you did before stands");
    expect(PART_WORDS.nl.p).toContain("niets getekend of betaald; wat je eerder deed, blijft staan");
    for (const s of Object.values(PART_WORDS)) expect(doc).toContain(s.h);
  });
});

describe("the loader", () => {
  /** A page that is only what the loader touches; `come` says which files arrive. */
  function world(come: (id: string) => boolean, o: { a?: string; gaps?: number; status?: number } = {}) {
    const drawn: string[] = [], added: { id: string; integrity: string }[] = [];
    const code = `${HINT_JS.replace("partHint('shell');", "")}${LOADER_JS}
const btn=()=>({});const stateBox=(k,i,h,p)=>({h,p});const el=()=>({});const t=(k)=>k;const L={m:{}};let RUN=0;const running=()=>{const n=RUN;return()=>n===RUN};
const box={querySelector:()=>null,replaceChildren:(x)=>drawn.push(x.h||'loading')};const view=()=>box;
function aView(...a){return PART_VIEW.aView?PART_VIEW.aView(...a):partView('aView',a)}
({aView,leave:()=>{RUN++}})`;
    const files: Record<string, string> = { s1: "const shared=1;partIn('s1',[]);", a: o.a ?? "function aViewOwn(x){drawn.push('a '+x+shared)}partIn('a',[],{aView:aViewOwn});" };
    const g: Record<string, unknown> = { drawn, AbortSignal, addEventListener() {}, fetch: async () => ({ status: o.status ?? 503 }), setTimeout, clearTimeout, console, location: { hash: "", reload() {} }, sessionStorage: { getItem: () => null }, PARTS: { files: { s1: ["/s1", "x"], a: ["/a", "y"] }, views: { aView: ["s1", "a"] }, pages: {}, under: {}, wait: 50, gaps: o.gaps ?? 0, words: PART_WORDS.en } };
    g.document = { addEventListener() {}, getElementById: () => ({ sheet: { cssRules: [] } }), createElement: () => ({ remove() {} }), head: { append: (x: { src?: string; integrity: string; onload?: () => void; onerror?: () => void }) => {
      if (!x.src) return;
      const id = x.src.slice(1); added.push({ id, integrity: x.integrity });
      setTimeout(() => { if (come(id)) { try { new Script(files[id]!).runInContext(ctx); } catch { /* the browser reports it and goes on: onload still comes */ } x.onload?.(); } else x.onerror?.(); }, 1);
    } } };
    const ctx = createContext(g);
    return { api: new Script(code).runInContext(ctx) as { aView(x: string): Promise<void>; leave(): void }, drawn, added, again: () => (new Script("aView('two ')").runInContext(ctx)) as Promise<void> };
  }
  it("runs a view once all its files are in, each asked for once, with its integrity", async () => {
    const w = world(() => true);
    await w.api.aView("one ");
    await w.again();
    expect(w.drawn).toEqual(["loading", "a one 1", "a two 1"]);
    expect(w.added).toEqual([{ id: "s1", integrity: "x" }, { id: "a", integrity: "y" }]);
  });
  it("shows a sentence and no part of the screen when one file does not come", async () => {
    for (const lost of ["s1", "a"]) {
      const w = world((id) => id !== lost);
      await w.api.aView("one ");
      expect(w.drawn).toEqual(["loading", PART_WORDS.en.h]);
    }
  });
  it("never draws a screen whose file stopped halfway, or whose rules have no place: not the second time either", async () => {
    const half = "function aViewOwn(x){drawn.push('a '+x)}const a=nowhere.x;partIn('a',[],{aView:aViewOwn});";
    for (const o of [{ a: half }, { gaps: 1 }]) {
      const w = world(() => true, o);
      await w.api.aView("one ");
      await w.again();
      expect(w.drawn).toEqual(["loading", PART_WORDS.en.h, "loading", PART_WORDS.en.h]);
    }
  });
  it("a view's name stays the shell's stand-in: no late file makes a name the shell has", () => {
    const names = new Set(blocksOf(text(p.shell.en)).flatMap((b) => b.names));
    for (const v of p.views.keys()) expect(names.has(v), v).toBe(true);
    for (const f of p.late.values()) for (const n of blocksOf(text(f.en)).flatMap((b) => b.names)) expect(names.has(n), n).toBe(false);
  });
  it("says Purser was renewed when the file is gone from the server, and that it did not load otherwise", async () => {
    for (const [status, says] of [[404, PART_WORDS.en.renewed], [503, PART_WORDS.en.h], [200, PART_WORDS.en.h]] as const) {
      const w = world((id) => id !== "a", { status });
      await w.api.aView("one ");
      expect(w.drawn).toEqual(["loading", says]);
    }
  });
  it("draws nothing over the page the person opened meanwhile", async () => {
    for (const come of [true, false]) {
      const w = world(() => come), going = w.api.aView("one ");
      w.api.leave();
      await going;
      expect(w.drawn).toEqual(["loading"]);
    }
  });
});

describe("what a shared cache may keep", () => {
  it("no file holds anything of a deployment, a company or a person: two deployments get the same files", async () => {
    const other = { origin: "https://zebra-77.example", rpId: "zebra-77.example", mailDomain: "post.zebra-77.example", engine: false, trial: true, idps: ["google"], guest: true, tells: { email: true, push: true } };
    const q = await cutPage(consolePage("PORTAL-NONCE", other as never));
    expect([...q.files.keys()].sort()).toEqual([...p.files.keys()].sort());
    for (const f of q.files.values()) expect(Buffer.from(f.body as string).includes("zebra-77"), f.path).toBe(false);
  });
  it("the document names every script and the stylesheet with its hash, so the published record covers them all", () => {
    const own = documentOf(html, p);
    for (const f of p.files.values()) if (!f.type.startsWith("image/")) { expect(own.includes(f.path), f.path).toBe(true); expect(own.includes(f.sri), f.path).toBe(true); }
    // A picture is named by its own hash in a file the document names.
    const all = [own, ...[...p.files.values()].map((f) => (typeof f.body === "string" ? f.body : ""))].join("");
    for (const f of p.files.values()) if (f.type.startsWith("image/")) expect(all.includes(f.path), f.path).toBe(true);
  });
});

describe("served", () => {
  const env = { origin: cfg.origin, rpId: cfg.rpId, engine: undefined, noSamples: true } as unknown as CloudEnv;
  const get = (path: string) => { const u = new URL(path, cfg.origin); return consoleResponse(new Request(u), u, env); };
  it("a part for ever, as itself; an address that is not one of them as not found and never kept", async () => {
    const r = await get(p.shell.en.path);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("content-type")).toMatch(/^text\/javascript/);
    expect(createHash("sha384").update(new Uint8Array(await r.arrayBuffer())).digest("base64")).toBe(p.shell.en.sri.slice(7));
    for (const path of ["/assets/portal/shell-en.000000000000.js", "/assets/portal/", "/assets/portal/../console"]) {
      const n = await get(path);
      expect([200, 302].includes(n.status), path).toBe(false);
      expect(n.headers.get("cache-control") ?? "no-store").toBe("no-store");
    }
  });
  it("Cloudflare's cache, where there is one, answers first: an old version's file still there, else a 404", async () => {
    const kept = new Map<string, Response>(), old = "/assets/portal/books.0123456789ab.js", g = globalThis as { caches?: unknown }, had = g.caches;
    g.caches = { default: { match: async (u: string) => kept.get(u)?.clone(), put: async (u: string, r: Response) => { kept.set(u, r); } } };
    try {
      expect((await get(old)).status).toBe(404);
      expect(kept.size).toBe(0);
      expect((await get(p.look.path)).status).toBe(200);
      expect([...kept.keys()]).toEqual([`${cfg.origin}${p.look.path}`]);
      kept.set(`${cfg.origin}${old}`, new Response("its own version"));
      expect(await (await get(old)).text()).toBe("its own version");
    } finally { g.caches = had; }
  });
  it("a visitor who leaves while the page is cut does not take the next ones down", async () => {
    vi.resetModules();
    const fresh = await import("../cloud/src/parts/page.js"), real = crypto.subtle.digest.bind(crypto.subtle);
    const hang = vi.spyOn(crypto.subtle, "digest").mockImplementation(() => new Promise<never>(() => {}));
    void fresh.portalPage("n1", "k", page);
    hang.mockImplementation(real);
    const next = await Promise.race([fresh.portalPage("n2", "k", page), new Promise<string>((r) => setTimeout(() => r("stuck"), 10_000))]);
    hang.mockRestore();
    expect(next).toContain('<script nonce="n2">');
  }, 20_000);
  it("a script it cannot cut is served as the one page it was", async () => {
    // A settings key of its own, and a page whose document cannot be made.
    let first = true;
    const own = await portalPage("n1", "broken", (n) => { if (first) { first = false; return "<p>not a console</p>"; } return page(n); });
    expect(own).toContain('<script type="module" nonce="n1">');
    expect(own).toContain("async function route(");
  });
});
