// SECURITY-INSIGHTS.yml (30 November): the OpenSSF Security Insights file at the repository root. It parses; it has
// the shape of the specification's schema (v2.2.0, spec/schema.cue at tag v2.2.0: the required fields, types, enums and
// URL, date and version patterns, written out below as a JSON Schema and checked with Ajv; the official CUE schema itself
// is checked in CI by .github/workflows/security-insights.yml with `cue vet`); every link into this repository names a
// file that exists, and every workflow it names is in .github/workflows; and it publishes no e-mail address (contact is
// GitHub's private vulnerability reporting).
// The repository has no YAML library, so the file keeps to a small subset of YAML (block mappings and sequences, flow
// sequences and mappings of plain scalars, quoted strings), and the parser below refuses anything else.
import { Ajv } from "ajv";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const text = readFileSync(new URL("../SECURITY-INSIGHTS.yml", import.meta.url), "utf8");
const REPO = "https://github.com/agamemnon-coder/x402-business-agents";

type Y = string | number | boolean | null | Y[] | { [k: string]: Y };

function scalar(s: string): Y {
  const t = s.trim();
  if (/^"([^"\\]|\\.)*"$/.test(t)) return JSON.parse(t) as string;
  if (/^'([^']|'')*'$/.test(t)) return t.slice(1, -1).replace(/''/g, "'");
  if (t === "true" || t === "false") return t === "true";
  if (t === "null" || t === "~" || t === "") return null;
  if (/^-?\d+(\.\d+)?$/.test(t) && !/^\d+\.\d+\.\d+$/.test(t)) return Number(t);
  if (/^[[{]/.test(t)) return flow(t);
  if (/^[&*!|>%@`]/.test(t) || / #/.test(t) || /:\s/.test(t)) throw new Error(`unsupported YAML scalar: ${t}`);
  return t;
}
function flow(t: string): Y {
  const inner = t.slice(1, -1).trim();
  const parts = inner ? inner.split(",").map((p) => p.trim()) : [];
  if (t.startsWith("[") && t.endsWith("]")) return parts.map(scalar);
  if (t.startsWith("{") && t.endsWith("}")) return Object.fromEntries(parts.map((p) => { const i = p.indexOf(":"); return [p.slice(0, i).trim(), scalar(p.slice(i + 1))]; }));
  throw new Error(`unsupported flow value: ${t}`);
}

/** Block YAML (the subset above) to a value; throws on anything it does not understand. */
export function parseYamlSubset(src: string): Y {
  const lines = src.split("\n").map((raw, n) => ({ n: n + 1, raw })).filter(({ raw }) => raw.trim() !== "" && !raw.trimStart().startsWith("#"));
  for (const l of lines) if (/\t/.test(l.raw)) throw new Error(`line ${l.n}: a tab`);
  let i = 0;
  const indent = (k: number) => lines[k]!.raw.length - lines[k]!.raw.trimStart().length;
  function block(level: number): Y {
    if (lines[i]!.raw.trimStart().startsWith("- ")) {
      const out: Y[] = [];
      while (i < lines.length && indent(i) === level && lines[i]!.raw.trimStart().startsWith("- ")) {
        const rest = lines[i]!.raw.trimStart().slice(2);
        if (/^[A-Za-z0-9_-]+:(\s|$)/.test(rest)) {
          // A mapping as the item: its first key on the dash's line, the rest indented two more.
          lines[i] = { n: lines[i]!.n, raw: `${" ".repeat(level + 2)}${rest}` };
          out.push(block(level + 2));
        } else { out.push(scalar(rest)); i++; }
      }
      return out;
    }
    const out: { [k: string]: Y } = {};
    while (i < lines.length && indent(i) === level) {
      const line = lines[i]!.raw.trimStart();
      const m = /^([A-Za-z0-9_-]+):(?:\s+(.*))?$/.exec(line);
      if (!m) throw new Error(`line ${lines[i]!.n}: not a key: ${line}`);
      if (m[1]! in out) throw new Error(`line ${lines[i]!.n}: duplicate key ${m[1]}`);
      i++;
      if (m[2] !== undefined && m[2] !== "") out[m[1]!] = scalar(m[2]);
      else if (i < lines.length && indent(i) > level) out[m[1]!] = block(indent(i));
      else if (i < lines.length && indent(i) === level && lines[i]!.raw.trimStart().startsWith("- ")) out[m[1]!] = block(level);
      else out[m[1]!] = null;
    }
    if (i < lines.length && indent(i) > level) throw new Error(`line ${lines[i]!.n}: unexpected indentation`);
    return out;
  }
  const doc = block(0);
  if (i !== lines.length) throw new Error(`line ${lines[i]!.n}: not parsed`);
  return doc;
}

// The specification's schema (spec/schema.cue, ossf/security-insights-spec tag v2.2.0, commit 701ac2a), written out.
const URL_RE = "^https?://[^\\s]+$";
const url = { type: "string", pattern: URL_RE };
const date = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
const str = { type: "string" };
const bool = { type: "boolean" };
const obj = (required: string[], properties: Record<string, unknown>) => ({ type: "object", required, properties, additionalProperties: false });
const contact = obj(["name", "primary"], { name: str, primary: bool, affiliation: str, email: { type: "string", pattern: "^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}$" }, social: str });
const attestation = obj(["name", "location", "predicate-uri"], { name: str, location: url, "predicate-uri": str, comment: str });
const assessment = obj(["comment"], { comment: str, name: str, evidence: url, date });
const link = obj(["uri", "comment"], { uri: str, comment: str });
const SCHEMA = obj(["header"], {
  header: obj(["last-reviewed", "last-updated", "schema-version", "url"], { "last-reviewed": date, "last-updated": date, "schema-version": { type: "string", pattern: "^[1-9]+\\.[0-9]+\\.[0-9]+$" }, url, comment: str, "project-si-source": url }),
  project: obj(["name", "administrators", "repositories", "vulnerability-reporting"], {
    name: str, homepage: url, roadmap: url, funding: url, steward: link,
    administrators: { type: "array", minItems: 1, items: contact },
    repositories: { type: "array", minItems: 1, items: obj(["name", "comment", "url"], { name: str, comment: str, url }) },
    "vulnerability-reporting": obj(["reports-accepted", "bug-bounty-available"], {
      "reports-accepted": bool, "bug-bounty-available": bool, "bug-bounty-program": url, contact, comment: str, policy: url, "pgp-key": str,
      "in-scope": { type: "array", items: str }, "out-of-scope": { type: "array", items: str },
    }),
    documentation: obj([], Object.fromEntries(["design", "detailed-guide", "code-of-conduct", "quickstart-guide", "release-process", "support-policy", "signature-verification"].map((k) => [k, url]))),
  }),
  repository: obj(["status", "url", "accepts-change-request", "accepts-automated-change-request", "core-team", "license", "security"], {
    status: { enum: ["active", "abandoned", "concept", "inactive", "moved", "suspended", "unsupported", "WIP"] },
    url, "accepts-change-request": bool, "accepts-automated-change-request": bool, "bug-fixes-only": bool, "no-third-party-packages": bool,
    "core-team": { type: "array", minItems: 1, items: contact },
    license: obj(["url", "expression"], { url, expression: str }),
    documentation: obj([], Object.fromEntries(["contributing-guide", "dependency-management-policy", "governance", "review-policy", "security-policy"].map((k) => [k, url]))),
    release: obj(["automated-pipeline", "distribution-points"], {
      "automated-pipeline": bool, "distribution-points": { type: "array", minItems: 1, items: link }, changelog: url,
      license: obj(["url", "expression"], { url, expression: str }), attestations: { type: "array", items: attestation },
    }),
    security: obj(["assessments"], {
      assessments: obj(["self"], { self: assessment, "third-party": { type: "array", items: assessment } }),
      champions: { type: "array", items: contact },
      tools: { type: "array", items: obj(["name", "type", "rulesets", "integration", "results"], {
        name: str, type: { enum: ["fuzzing", "container", "secret", "SCA", "SAST", "other"] }, version: str, comment: str,
        rulesets: { type: "array", items: str },
        integration: obj(["adhoc", "ci", "release"], { adhoc: bool, ci: bool, release: bool }),
        results: obj([], { adhoc: attestation, ci: attestation, release: attestation }),
      }) },
    }),
  }),
});

const doc = parseYamlSubset(text) as Record<string, Record<string, unknown>>;
const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);

describe("SECURITY-INSIGHTS.yml", () => {
  it("parses, and the subset parser reads YAML as YAML does", () => {
    expect(parseYamlSubset("a:\n  b: [x, y]\n  c:\n    - d: 1\n      e: \"2026-11-30\"\n    - f\n  g: { h: true }\n")).toEqual({ a: { b: ["x", "y"], c: [{ d: 1, e: "2026-11-30" }, "f"], g: { h: true } } });
    expect(() => parseYamlSubset("a: &anchor x\n")).toThrow(/unsupported/);
    expect(() => parseYamlSubset("a: x # comment\n")).toThrow(/unsupported/);
    expect(doc.header!["schema-version"]).toBe("2.2.0");
  });

  it("has the shape of the Security Insights v2.2.0 schema", () => {
    const validate = new Ajv({ allErrors: true }).compile(SCHEMA);
    expect(validate(doc), JSON.stringify(validate.errors, null, 1)).toBe(true);
    // The written-out schema refuses what the CUE schema refuses.
    const bad = structuredClone(doc) as Record<string, Record<string, Record<string, unknown>>>;
    bad.project!["vulnerability-reporting"]!["reports-accepted"] = "yes";
    expect(validate(bad)).toBe(false);
    expect(new Date(String(doc.header!["last-reviewed"])).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("links only to files that exist here, and names only workflows that exist", () => {
    const all = strings(doc);
    const local = all.filter((s) => s.startsWith(`${REPO}/blob/main/`)).map((s) => s.slice(`${REPO}/blob/main/`.length).replace(/#.*$/, ""));
    expect(local.length).toBeGreaterThan(10);
    for (const p of local) expect({ p, exists: existsSync(new URL(`../${p}`, import.meta.url)) }).toEqual({ p, exists: true });
    for (const w of new Set(all.flatMap((s) => [...s.matchAll(/\.github\/workflows\/([a-z0-9-]+\.yml)/g)].map((m) => m[1]!)))) expect({ w, exists: existsSync(new URL(`../.github/workflows/${w}`, import.meta.url)) }).toEqual({ w, exists: true });
    for (const p of new Set(all.flatMap((s) => [...s.matchAll(/\b((?:docs|src|fuzz)\/[A-Za-z0-9_./-]+\/?)/g)].map((m) => m[1]!.replace(/[.)]$/, ""))))) expect({ p, exists: existsSync(new URL(`../${p}`, import.meta.url)) }).toEqual({ p, exists: true });
    expect(doc.header!.url).toBe("https://raw.githubusercontent.com/agamemnon-coder/x402-business-agents/main/SECURITY-INSIGHTS.yml");
  });

  it("reports through GitHub's private advisories, publishes no e-mail address, and claims no bug bounty or outside audit", () => {
    expect(text).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
    const vr = doc.project!["vulnerability-reporting"] as Record<string, unknown>;
    expect(vr["reports-accepted"]).toBe(true);
    expect(vr["bug-bounty-available"]).toBe(false);
    expect((vr.contact as { social: string }).social).toBe(`${REPO}/security/advisories/new`);
    expect(readFileSync(new URL("../SECURITY.md", import.meta.url), "utf8")).toContain(`${REPO}/security/advisories/new`);
    const sec = (doc.repository as Record<string, { assessments: Record<string, unknown> }>).security!;
    expect(sec.assessments["third-party"]).toBeUndefined();
    expect(String((sec.assessments.self as { comment: string }).comment)).toContain("No third-party audit or penetration test has been done.");
  });
});
