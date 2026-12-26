// npm run cloud:typecheck (after tsc -p cloud): every binding cloud/wrangler.jsonc and cloud/wrangler.try.jsonc declare
// is a property of the Worker's env, of its kind: cloud/src/worker.ts Bindings (the Worker's) or
// cloud/src/engine/hostWorker.ts HostEnv (the engine's Durable Object's, which gets the same env). A D1 database must be
// typed D1Like, an R2 bucket R2Like, the Durable Object EngineNamespace, the assets an object with fetch, a service
// binding an object, an e-mail binding SendEmailBinding, a var a string. Exit 1 with each mismatch. The types are read from the source's syntax (no
// program), so the check takes a second; cloud/types/workers.check.ts holds those hand-written types to Cloudflare's.
// test/cloud-bindings.test.ts runs it.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import ts from "typescript";

export type BindingKind = "d1" | "r2" | "durable_object" | "assets" | "service" | "queue" | "kv" | "send_email" | "var";
export interface Binding { name: string; kind: BindingKind }

/** JSON with comments, as wrangler reads it: // and block comments outside strings are dropped. */
function stripComments(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "\"") {
      const from = i++;
      while (i < text.length && text[i] !== "\"") i += text[i] === "\\" ? 2 : 1;
      out += text.slice(from, i + 1);
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2) + 1;
    } else out += c;
  }
  return out;
}

type Config = {
  d1_databases?: { binding: string }[]; r2_buckets?: { binding: string }[]; kv_namespaces?: { binding: string }[];
  durable_objects?: { bindings: { name: string }[] }; assets?: { binding?: string }; services?: { binding: string }[];
  queues?: { producers?: { binding: string }[] }; send_email?: { name: string }[]; vars?: Record<string, unknown>;
};

/** A configuration's bindings, by name and kind (what is commented out is not one). */
export function bindingsOfConfig(text: string): Binding[] {
  const c = JSON.parse(stripComments(text)) as Config;
  return [
    ...(c.d1_databases ?? []).map((b) => ({ name: b.binding, kind: "d1" as const })),
    ...(c.r2_buckets ?? []).map((b) => ({ name: b.binding, kind: "r2" as const })),
    ...(c.kv_namespaces ?? []).map((b) => ({ name: b.binding, kind: "kv" as const })),
    ...(c.durable_objects?.bindings ?? []).map((b) => ({ name: b.name, kind: "durable_object" as const })),
    ...(c.assets?.binding ? [{ name: c.assets.binding, kind: "assets" as const }] : []),
    ...(c.services ?? []).map((b) => ({ name: b.binding, kind: "service" as const })),
    ...(c.queues?.producers ?? []).map((b) => ({ name: b.binding, kind: "queue" as const })),
    ...(c.send_email ?? []).map((b) => ({ name: b.name, kind: "send_email" as const })),
    ...Object.keys(c.vars ?? {}).map((name) => ({ name, kind: "var" as const })),
  ];
}

/** Where the env's interfaces are declared: the Worker's, the engine's and what the engine's extends. */
const ENV_SOURCES: [file: string, iface: string][] = [["cloud/src/worker.ts", "Bindings"], ["cloud/src/engine/hostWorker.ts", "HostEnv"], ["cloud/src/engine/checkpoints.ts", "CheckpointSecrets"]];

/** The env's properties and their declared types (as written), the Worker's first; an optional one without "| undefined". */
export function envProperties(sources = ENV_SOURCES): Map<string, string> {
  const out = new Map<string, string>();
  for (const [file, iface] of sources) {
    const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const decl = sf.statements.find((s): s is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(s) && s.name.text === iface);
    if (!decl) throw new Error(`${file} declares no interface ${iface}`);
    for (const m of decl.members) {
      if (!ts.isPropertySignature(m) || !m.name || !(ts.isIdentifier(m.name) || ts.isStringLiteral(m.name))) continue;
      if (!out.has(m.name.text)) out.set(m.name.text, (m.type?.getText(sf) ?? "any").replace(/\s+/g, " "));
    }
  }
  return out;
}

const WANT: Record<BindingKind, { test: (type: string) => boolean; says: string }> = {
  d1: { test: (t) => /\bD1Like\b|\bD1Database\b/.test(t), says: "a D1 database (D1Like)" },
  r2: { test: (t) => /\bR2Like\b|\bR2Bucket\b/.test(t), says: "an R2 bucket (R2Like)" },
  kv: { test: (t) => /\bKVNamespace\b/.test(t), says: "a KV namespace" },
  durable_object: { test: (t) => /\bEngineNamespace\b|\bDurableObjectNamespace\b/.test(t), says: "a Durable Object namespace (EngineNamespace)" },
  assets: { test: (t) => /\bfetch\s*\(/.test(t), says: "the assets' fetcher (an object with fetch)" },
  service: { test: (t) => t !== "string" && !/^["']/.test(t), says: "a service binding (an object)" },
  queue: { test: (t) => /Queue\b/.test(t), says: "a queue" },
  send_email: { test: (t) => /\bSendEmail(?:Binding)?\b/.test(t), says: "an e-mail binding (SendEmailBinding)" },
  var: { test: (t) => t === "string" || t.split("|").every((p) => /^\s*(["'])[^"']*\1\s*$/.test(p)), says: "a string" },
};

/** Each configuration's bindings against the env: what is missing or of another kind, one line each. Empty: all fit. */
export function checkBindings(configs: { name: string; text: string }[], env = envProperties()): string[] {
  const problems: string[] = [];
  for (const c of configs) {
    for (const b of bindingsOfConfig(c.text)) {
      const type = env.get(b.name);
      if (type === undefined) problems.push(`${c.name}: ${b.kind} ${b.name} is not in the Worker's env (cloud/src/worker.ts Bindings or cloud/src/engine/hostWorker.ts HostEnv)`);
      else if (!WANT[b.kind].test(type)) problems.push(`${c.name}: ${b.kind.replace("_", " ")} ${b.name} is typed ${type} in the Worker's env, not ${WANT[b.kind].says}`);
    }
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = ["cloud/wrangler.jsonc", "cloud/wrangler.try.jsonc"];
  const problems = checkBindings(files.map((name) => ({ name, text: readFileSync(name, "utf8") })));
  for (const p of problems) console.error(p);
  console.log(problems.length ? `${problems.length} binding(s) do not fit the Worker's env` : `the bindings of ${files.join(" and ")} fit the Worker's env`);
  process.exitCode = problems.length ? 1 : 0;
}
