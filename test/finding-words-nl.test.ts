// Every finding code has words in both languages (24 Dec 2026, the pilot walk: English sentences inside a Dutch page).
// The codes are read out of the source that makes them, so a new code fails here until it has its Dutch.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { FINDING_CODES } from "../src/ap/checkerCore.js";
import { CHECKS } from "../src/ap/detail.js";
import { DATA_NL, I18N_JS, MESSAGES } from "../src/ui/i18n.js";

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
/** Where findings are made. Other objects with a code and a detail live there too: each is named below with what it is. */
const SOURCE = ["src/ap", "src/policy", "src/engine", "src/compliance", "src/lib"].flatMap(files).map((f) => ({ f, s: readFileSync(f, "utf8") }));
const all = SOURCE.map((x) => x.s).join("\n");

/** Pure: the codes a source gives a finding: written out, or a constant looked up by its name. */
function codesIn(src: string, constants: string): { codes: Set<string>; unknown: string[] } {
  const codes = new Set<string>(), unknown: string[] = [];
  for (const m of src.matchAll(/\bcode:\s*(?:"([a-z0-9_]+)"|([A-Z][A-Z0-9_]+))\s*(?:as const\s*)?,\s*(?:level|detail|of|twin_of)\b/g)) {
    if (m[1]) codes.add(m[1]);
    else { const c = new RegExp(`\\b${m[2]}\\b(?::[^=]+)?\\s*=\\s*"([a-z0-9_]+)"`).exec(constants); if (c) codes.add(c[1]!); else unknown.push(m[2]!); }
  }
  for (const m of src.matchAll(/\bconst code = [^;\n]*?"([a-z_]+)" : "([a-z_]+)";/g)) if (/not_paid/.test(m[0])) { codes.add(m[1]!); codes.add(m[2]!); }
  return { codes, unknown };
}

describe("a finding on a Dutch page", () => {
  const { codes, unknown } = codesIn(all, all);
  // "other" is only the agent's own word for none of these; it never reaches an invoice's findings.
  const want = [...new Set([...codes, ...CHECKS.flatMap((c) => c.codes), ...FINDING_CODES])].filter((c) => c !== "other").sort();

  it("finds the codes where they are made, a new one too", () => {
    expect(unknown).toEqual([]);
    for (const c of ["new_supplier", "direct_debit", "sandbox_real_iban", "sandbox_second_account", "peppol_rule", "ksef_third_party", "text_not_read", "country_not_paid"]) expect(want).toContain(c);
    expect([...codesIn('f.push({ code: "brand_new", level: "warn", detail: "x" }); g({ code: NEWER, detail: "y" })', 'const NEWER = "newer_still";').codes]).toEqual(["brand_new", "newer_still"]);
  });

  it("has words of its own in Dutch and in English", () => {
    const has = (l: "en" | "nl") => want.filter((c) => !(MESSAGES[l] as Record<string, string>)[`finding.${c}`]);
    expect({ en: has("en"), nl: has("nl") }).toEqual({ en: [], nl: [] });
    expect(want.filter((c) => (MESSAGES.nl as Record<string, string>)[`finding.${c}`] === (MESSAGES.en as Record<string, string>)[`finding.${c}`])).toEqual([]);
  });

  it("the page shows those words, never the engine's English", () => {
    const { finding } = runInNewContext(`const L=${JSON.stringify({ lang: "nl", m: MESSAGES.nl, data: DATA_NL })};${I18N_JS};({finding})`, {}) as { finding(f: { code: string; detail: string }): string };
    for (const c of want) expect(finding({ code: c, detail: "the engine's own English" }), c).not.toContain("English");
  });
});
