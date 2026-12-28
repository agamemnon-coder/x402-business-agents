// npm run formal (scripts/formal.sh) calls this with TLC's output for formal/ApprovalVectors.tla: it reads the lines
// TLC printed (one per vector: the group, the guard's inputs, the model's verdict and its first refusal), and writes
// formal/vectors/approval-guard.json (--write) or fails unless the committed file is exactly what TLC printed.
// test/formal-approval-conformance.test.ts replays the vectors against the real guard functions.
// With --model key it does the same for the key lifecycle model's recovery rules (formal/KeyVectors.tla, P19-006):
// formal/vectors/key-recovery.json, replayed by test/formal-key-conformance.test.ts. With --model witness, for the
// revoked and contradicting co-signers (formal/WitnessVectors.tla, P19-005): formal/vectors/witness-guard.json, replayed
// by test/formal-witness-conformance.test.ts. With --model keylife, for the approval keys' life (formal/KeyLifeVectors.tla,
// P19-015): formal/vectors/key-life.json, replayed by test/formal-key-life-conformance.test.ts. With --model policy, for the
// policy asked four ways (formal/PolicyVectors.tla, P19-016): formal/vectors/policy.json, replayed by
// test/formal-policy-conformance.test.ts. With --model hybrid, for the hybrid sealing and the enrolment of a post-quantum
// leg (formal/HybridVectors.tla, P03-034): formal/vectors/hybrid.json, replayed by test/formal-hybrid-conformance.test.ts.
// Usage: npx tsx scripts/formal-vectors.ts <tlc-log> [--write] [--model approval|key|witness|keylife|policy|hybrid]
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const VECTORS_FILE = join(ROOT, "formal/vectors/approval-guard.json");
export const KEY_VECTORS_FILE = join(ROOT, "formal/vectors/key-recovery.json");
export const WITNESS_VECTORS_FILE = join(ROOT, "formal/vectors/witness-guard.json");
export const KEY_LIFE_VECTORS_FILE = join(ROOT, "formal/vectors/key-life.json");
export const POLICY_VECTORS_FILE = join(ROOT, "formal/vectors/policy.json");
export const HYBRID_VECTORS_FILE = join(ROOT, "formal/vectors/hybrid.json");

/** What each model's vectors are: the file, the guard module they come from, and what the file says it is. */
const MODELS = {
  approval: {
    file: VECTORS_FILE, guard: "formal/ApprovalGuard.tla", npm: "npm run formal -- --write-vectors",
    what: "Conformance vectors: the model's execution guard (formal/ApprovalGuard.tla, Guard) evaluated by TLC on formal/ApprovalVectors.tla. Replayed against the real guard by test/formal-approval-conformance.test.ts. Written by npm run formal; never by hand.",
  },
  key: {
    file: KEY_VECTORS_FILE, guard: "formal/KeyRecoveryGuard.tla", npm: "npm run formal -- --write-vectors",
    what: "Conformance vectors: the key lifecycle model's recovery rules (formal/KeyRecoveryGuard.tla, the operators formal/PurserKeyRotation.tla runs) evaluated by TLC on formal/KeyVectors.tla. Replayed against src/passkey/pqLegRecovery.ts by test/formal-key-conformance.test.ts. Written by npm run formal; never by hand.",
  },
  witness: {
    file: WITNESS_VECTORS_FILE, guard: "formal/WitnessGuard.tla", npm: "npm run formal -- --write-vectors",
    what: "Conformance vectors: what counts when a notary or a log witness was revoked, or when two contradict each other (formal/WitnessGuard.tla, the operators formal/PurserNotaryQuorum.tla and formal/PurserHeadWitnesses.tla run) evaluated by TLC on formal/WitnessVectors.tla. Replayed against src/notary/guard.ts and src/witness/verify.ts by test/formal-witness-conformance.test.ts. Written by npm run formal; never by hand.",
  },
  keylife: {
    file: KEY_LIFE_VECTORS_FILE, guard: "formal/KeyLifeGuard.tla", npm: "npm run formal -- --write-vectors",
    what: "Conformance vectors: how an approval key gets in, who may stop one and when one approves (formal/KeyLifeGuard.tla, the operators formal/PurserKeyLifecycle.tla runs) evaluated by TLC on formal/KeyLifeVectors.tla. Replayed against the engine (src/engine/host.ts) by test/formal-key-life-conformance.test.ts. Written by npm run formal; never by hand.",
  },
  policy: {
    file: POLICY_VECTORS_FILE, guard: "formal/PolicyGuard.tla", npm: "npm run formal -- --write-vectors",
    what: "Conformance vectors: whether a payment may go out without the CFO's signature (formal/PolicyGuard.tla, the operators formal/PurserPolicyLayers.tla runs), amounts in hundredths, evaluated by TLC on formal/PolicyVectors.tla. Asked of the engine, the OPA policy, the API and the bank gateway by test/formal-policy-conformance.test.ts. Written by npm run formal; never by hand.",
  },
  hybrid: {
    file: HYBRID_VECTORS_FILE, guard: "formal/HybridGuard.tla", npm: "npm run formal -- --write-vectors",
    what: "Conformance vectors: what a sealed file's key needs, which changed envelope opens, and when a post-quantum leg binds to a passkey (formal/HybridGuard.tla, the operators formal/PurserHybridSeal.tla and formal/PurserLegBinding.tla run) evaluated by TLC on formal/HybridVectors.tla. Replayed against src/crypto/pqenc and src/passkey/pqLeg.ts by test/formal-hybrid-conformance.test.ts. Written by npm run formal; never by hand.",
  },
} as const;
type Model = keyof typeof MODELS;

/** A TLA+ value as TLC prints it: strings, booleans, integers, tuples << >>, sets { }, records [ f |-> v ]. */
export type Tla = string | boolean | number | Tla[] | { set: Tla[] } | { [field: string]: Tla };

/** Parses TLC's printed values (the subset above). Throws on anything else: the vectors are never guessed. */
export function parseTla(text: string): Tla[] {
  const tokens = text.match(/<<|>>|\|->|"(?:[^"\\]|\\.)*"|[{}[\],]|-?\d+|[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
  let i = 0;
  const expect = (t: string) => { if (tokens[i++] !== t) throw new Error(`expected ${t} at token ${i - 1}, got ${tokens[i - 1]}`); };
  const list = (close: string): Tla[] => {
    const out: Tla[] = [];
    if (tokens[i] === close) { i++; return out; }
    for (;;) { out.push(value()); if (tokens[i] === ",") { i++; continue; } expect(close); return out; }
  };
  function value(): Tla {
    const t = tokens[i++];
    if (t === undefined) throw new Error("unexpected end of TLC output");
    if (t === "<<") return list(">>");
    if (t === "{") return { set: list("}") };
    if (t === "[") {
      const rec: Record<string, Tla> = {};
      if (tokens[i] === "]") { i++; return rec; }
      for (;;) {
        const f = tokens[i++]!;
        if (!/^[A-Za-z_]\w*$/.test(f)) throw new Error(`bad record field ${f}`);
        expect("|->");
        rec[f] = value();
        if (tokens[i] === ",") { i++; continue; }
        expect("]");
        return rec;
      }
    }
    if (t === "TRUE") return true;
    if (t === "FALSE") return false;
    if (/^-?\d+$/.test(t)) return Number(t);
    if (t.startsWith('"')) return JSON.parse(t) as string;
    throw new Error(`unexpected token ${t}`);
  }
  const out: Tla[] = [];
  while (i < tokens.length) out.push(value());
  return out;
}

/** TLA+ values as JSON: a set becomes a sorted array (by its JSON), tuples and sequences arrays, records objects. */
export function toJson(v: Tla): unknown {
  if (Array.isArray(v)) return v.map(toJson);
  if (v && typeof v === "object") {
    if ("set" in v && Array.isArray(v.set)) return v.set.map(toJson).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : JSON.stringify(a) > JSON.stringify(b) ? 1 : 0));
    return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, toJson(x)]));
  }
  return v;
}

export interface Vector { group: string; view: Record<string, unknown>; pass: boolean; refusal: string }

/** The vectors in a TLC log of ApprovalVectors.tla. */
export function vectorsFromLog(log: string): { tlc: string; vectors: Vector[] } {
  const start = log.search(/<<\s*"VECTOR"/);
  const end = log.indexOf("Computing initial states");
  if (start < 0 || end < start) throw new Error("no vectors in the TLC output");
  const vectors = parseTla(log.slice(start, end)).map((v) => {
    if (!Array.isArray(v) || v.length !== 5 || v[0] !== "VECTOR") throw new Error("a printed line is not a vector");
    const [, group, view, pass, refusal] = v;
    if (typeof group !== "string" || typeof pass !== "boolean" || typeof refusal !== "string") throw new Error("a vector is malformed");
    return { group, view: toJson(view!) as Record<string, unknown>, pass, refusal };
  });
  vectors.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  const tlc = (log.match(/^TLC2 Version .*$/m) ?? ["unknown"])[0];
  return { tlc, vectors };
}

function render(tlc: string, vectors: Vector[], model: Model): string {
  const guard = readFileSync(join(ROOT, MODELS[model].guard));
  const groups: Record<string, { vectors: number; pass: number }> = {};
  for (const v of vectors) { const g = (groups[v.group] ??= { vectors: 0, pass: 0 }); g.vectors++; if (v.pass) g.pass++; }
  return JSON.stringify({
    what: MODELS[model].what,
    tlc,
    guard_sha256: createHash("sha256").update(guard).digest("hex"),
    groups,
    vectors,
  }, null, 1) + "\n";
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--model");
  const model = (at >= 0 ? args.splice(at, 2)[1] : "approval") as Model;
  if (!(model in MODELS)) { console.error(`unknown model ${model}`); process.exit(2); }
  const [logPath, flag] = args;
  if (!logPath) { console.error("usage: formal-vectors.ts <tlc-log> [--write] [--model approval|key|witness|keylife|policy|hybrid]"); process.exit(2); }
  const { file, npm } = MODELS[model];
  const name = file.slice(ROOT.length + 1);
  const { tlc, vectors } = vectorsFromLog(readFileSync(logPath, "utf8"));
  const text = render(tlc, vectors, model);
  if (flag === "--write") {
    writeFileSync(file, text);
    console.log(`formal: wrote ${vectors.length} conformance vectors to ${name}`);
  } else {
    let committed = "";
    try { committed = readFileSync(file, "utf8"); } catch { /* missing */ }
    if (committed !== text) {
      console.error(`formal: ${name} is not what TLC prints; run ${npm}`);
      process.exit(1);
    }
    console.log(`formal: the ${vectors.length} committed conformance vectors of ${name} are the model's`);
  }
}
