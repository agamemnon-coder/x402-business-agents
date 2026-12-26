// ASVS 4.0.3 V1.6.1 (docs/security/asvs-l2.md): the key-management policy (docs/security/key-management.md) follows a
// standard (NIST SP 800-57 Part 1) through each stage of a key's life, and lists every secret the code reads: each name
// read from the environment (process.env, a Worker's env or bindings) or declared in a Worker's env interface that names
// a secret, a token, a key or a passphrase. A new secret in the code without a row in the policy fails here.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const POLICY = readFileSync("docs/security/key-management.md", "utf8");
const SECRET_NAME = /(^|_)(SECRET|SECRETS|TOKEN|KEY|KEYS|PASSWORD|PASSPHRASE|CREDENTIALS?)(_|$)/;

function files(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) { if (n !== "node_modules") files(p, out); } else if (/\.(ts|mjs|js)$/.test(n) && !/\.gen\./.test(n)) out.push(p);
  }
  return out;
}

const CODE_DIRS = ["src", "cloud/src", "worker/src", "scripts"];

/**
 * The names held by string constants, across the code: `const X = "NAME"` gives X, and `const O = { p: "NAME" }` gives
 * O.p. The code often reads a secret through one (`process.env[SEAL_KEY_ENV]`, `env(CHECKPOINT_ENV.key)`), and a name
 * read that way is still a name the code reads (posture review, 4 Dec: three such keys were missing from the policy).
 */
function namedConstants(sources: Map<string, string>): Map<string, string> {
  const named = new Map<string, string>();
  for (const s of sources.values()) {
    for (const m of s.matchAll(/\bconst\s+([A-Za-z_]\w*)\s*(?::\s*[\w<>[\], ]+)?=\s*["']([A-Z][A-Z0-9_]{2,})["']/g)) named.set(m[1]!, m[2]!);
    for (const m of s.matchAll(/\bconst\s+([A-Za-z_]\w*)\s*=\s*\{([^{}]*)\}/g)) {
      for (const p of m[2]!.matchAll(/\b([A-Za-z_]\w*)\s*:\s*["']([A-Z][A-Z0-9_]{2,})["']/g)) named.set(`${m[1]}.${p[1]}`, p[2]!);
    }
  }
  return named;
}

/** Every secret-like name the code reads, with where. */
function secretsInCode(): Map<string, string> {
  const found = new Map<string, string>();
  const add = (name: string, where: string) => { if (SECRET_NAME.test(name) && !found.has(name)) found.set(name, where); };
  const sources = new Map(CODE_DIRS.flatMap((d) => files(d)).map((f) => [f, readFileSync(f, "utf8")] as const));
  const named = namedConstants(sources);
  for (const [f, s] of sources) {
    for (const m of s.matchAll(/\b(?:process\.env|env|b|bindings)\s*\??\.\s*([A-Z][A-Z0-9_]{2,})\b|process\.env\[\s*["']([A-Z][A-Z0-9_]+)["']\s*\]/g)) add(m[1] ?? m[2]!, f);
    // Read through a constant: process.env[X], env[X], env?.[O.p], or a reader function env(X) / env(O.p).
    for (const m of s.matchAll(/\b(?:process\.env|env|b|bindings)\s*\??\.?\s*\[\s*([A-Za-z_][\w.]*)\s*\]|\benv\(\s*([A-Za-z_][\w.]*)\s*\)/g)) {
      const name = named.get(m[1] ?? m[2]!);
      if (name) add(name, f);
    }
  }
  // The Workers' env interfaces: a secret read by destructuring is still declared there.
  for (const f of ["cloud/src/worker.ts", "worker/src/index.ts"]) {
    for (const m of readFileSync(f, "utf8").matchAll(/^\s+([A-Z][A-Z0-9_]+)\??:\s*string/gm)) add(m[1]!, f);
  }
  return found;
}

/** The names in the policy's inventory tables (a row's first cell, in backticks). */
const listed = new Set([...POLICY.slice(POLICY.indexOf("\n## Inventory")).matchAll(/^\| `([A-Z][A-Z0-9_]+)`/gm)].map((m) => m[1]!));

describe("the key-management policy (V1.6.1)", () => {
  it("follows a named standard through every stage of a key's life", () => {
    expect(POLICY).toMatch(/NIST SP 800-57 Part 1/);
    for (const h of ["Roles", "Generation", "Storage and distribution", "Use", "Rotation", "Compromise", "Destruction", "Algorithms", "Inventory"]) expect(POLICY, h).toMatch(new RegExp(`^## ${h}`, "m"));
  });

  it("lists every secret the code reads", () => {
    const code = secretsInCode();
    expect(code.size).toBeGreaterThan(30);
    const missing = [...code].filter(([n]) => !listed.has(n)).map(([n, f]) => `${n} (${f})`);
    expect(missing).toEqual([]);
  });

  // P16-012: the secrets GitHub's workflows are given, by the names the workflow files use.
  const workflowSecrets = (texts: string[]) => new Set(texts.flatMap((t) => [...t.matchAll(/\bsecrets\.([A-Za-z_]\w*)|\bsecrets\[\s*'([^']+)'\s*\]/g)].map((m) => m[1] ?? m[2]!)).filter((n) => n !== "GITHUB_TOKEN"));
  it("lists every secret a workflow names, and says it lives at GitHub", () => {
    const wf = readdirSync(".github/workflows").filter((f) => /\.ya?ml$/.test(f)).map((f) => readFileSync(join(".github/workflows", f), "utf8"));
    const names = workflowSecrets(wf);
    expect(names.size).toBeGreaterThan(15);
    // Its row in the inventory (five cells), not the one that says how it changes (three).
    const row = (n: string) => new RegExp(`^\\| \`${n}\` \\| [^|]+ \\| ([^|]+) \\| [^|]+ \\| [^|]+ \\|$`, "m").exec(POLICY)?.[1] ?? "no row";
    expect([...names].filter((n) => !/GitHub/.test(row(n))).map((n) => `${n}: ${row(n)}`)).toEqual([]);
    // No workflow hands every secret at once to another.
    for (const t of wf) expect(t).not.toMatch(/secrets:\s*inherit|toJSON\(\s*secrets\s*\)/i);
    expect([...workflowSecrets(["a: ${{ secrets.NEW_KEY }} ${{ secrets['OTHER'] }} ${{ secrets.GITHUB_TOKEN }}"])]).toEqual(["NEW_KEY", "OTHER"]);
  });

  it("finds a secret the code reads through a named constant", () => {
    const code = secretsInCode();
    for (const n of ["PURSER_CHECKPOINT_KEY", "PURSER_CHECKPOINT_KEY_FILE", "PURSER_ENROLMENT_SEAL_KEY"]) expect(code.has(n), n).toBe(true);
  });

  it("gives each listed secret an owner, where it lives and a rotation period", () => {
    const rows = [...POLICY.matchAll(/^\| `([A-Z][A-Z0-9_]+)` \| ([^|]+) \| ([^|]+) \| ([^|]+) \| ([^|]+) \|$/gm)];
    expect(rows.length).toBe(listed.size);
    for (const r of rows) for (const cell of r.slice(2)) expect(cell!.trim().length, r[1]).toBeGreaterThan(2);
  });

  it("says for every secret of the Workers how it changes without missing anything, or what stops (P04-022)", () => {
    const part = (from: string, to: string) => POLICY.slice(POLICY.indexOf(from), POLICY.indexOf(to));
    const ways = new Map([...part("### How each service secret changes", "### The company's files").matchAll(/^\| `([A-Z][A-Z0-9_]+)` \| ([^|]+) \| ([^|]+) \|$/gm)].map((m) => [m[1]!, { way: m[2]!.trim(), how: m[3]!.trim() }]));
    const rows = [...part("### Purser Cloud (`purser-cloud`", "### The runner and scripts").matchAll(/^\| `([A-Z][A-Z0-9_]+)` \| ([^|]+) \|/gm)].map((m) => ({ name: m[1]!, what: m[2]! }));
    // Not the public ids and halves, nor the names that exist only during a change: those are the way.
    const secrets = rows.filter((r) => (SECRET_NAME.test(r.name) || /_PEM$/.test(r.name)) && !/^(Not a secret|Public|The public id|Since 22 December, only after a loss|The legacy)/.test(r.what) && !/_(NEXT|PREVIOUS|NEXT_ID)$/.test(r.name) && !/_LOST$/.test(r.name)).map((r) => r.name);
    expect(secrets.length).toBeGreaterThan(40);
    expect(secrets.filter((n) => !ways.has(n))).toEqual([]);
    expect([...ways.keys()].filter((n) => !secrets.includes(n))).toEqual([]);
    for (const [n, w] of ways) { expect(["both count", "new beside old", "at once"], n).toContain(w.way); expect(w.how.length, n).toBeGreaterThan(15); }
    // A way that names a second name is only true when the code reads that name.
    const read = secretsInCode();
    for (const [n, w] of ways) for (const m of w.how.matchAll(/`([A-Z][A-Z0-9_]+_(?:NEXT|PREVIOUS))`/g)) expect({ secret: n, reads: read.has(m[1]!) ? m[1] : null }).toEqual({ secret: n, reads: m[1] });
  });

  it("puts no secret value in the policy", () => {
    expect(POLICY).not.toMatch(/\b(pck_k|pak_|sk-ant-|whsec_[A-Za-z0-9]{8}|-----BEGIN)/);
  });
});
