// @purser/pq-scan on Purser itself, with the repository's own .pq-scan.json: it must agree with Purser's committed
// CBOM (docs/security/cbom.cdx.json, npm run cbom) and with the Crypto Steward's findings (src/crypto/steward/).
//
// Agreement, exactly:
// - every asset the CBOM lists with occurrences is found, in every file the CBOM lists for it, with the same
//   classical strength, quantum category and OID; the scanner finds no asset the CBOM lacks;
// - the only files the scanner adds are browser scripts inside TypeScript strings that call SHA-256 in single quotes
//   (crypto.subtle.digest('SHA-256', ...)), which scripts/cbom.ts's double-quote patterns do not look for: each extra is
//   checked to be exactly that;
// - the only CBOM assets out of its reach are platform TLS that no file configures (assets with no occurrences);
// - the steward's algorithm findings (ids and severities) are the scanner's, today, in 2031 and in 2036.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { computeFindings } from "../../../src/crypto/steward/findings.js";
import { readCbom, type StewardFacts } from "../../../src/crypto/steward/facts.js";
import { analyse, CATALOGUE, findings, readiness } from "../src/index.js";

const ROOT = resolve(import.meta.dirname, "../../..");
const CBOM_PATH = "docs/security/cbom.cdx.json";
/** Purser's name for the TLS its runner configures in code, and the scanner's. */
const REF_MAP: Record<string, string> = { "crypto/protocol/tls-1.3-runner-outbound": "crypto/protocol/tls-key-exchange" };

interface Component { "bom-ref": string; name: string; cryptoProperties: { assetType: string; oid?: string; algorithmProperties?: { primitive: string; classicalSecurityLevel?: number; nistQuantumSecurityLevel: number } }; evidence?: { occurrences: { location: string }[] } }
const committed = (JSON.parse(readFileSync(join(ROOT, CBOM_PATH), "utf8")) as { components: Component[] }).components;
const today = analyse(ROOT, { asOf: new Date("2026-12-04T00:00:00Z") });

describe("purser-pq-scan on Purser agrees with docs/security/cbom.cdx.json", () => {
  it("finds every asset the CBOM lists in code, in every file it lists, and no asset the CBOM lacks", () => {
    const seen = new Set<string>();
    for (const c of committed) {
      const want = (c.evidence?.occurrences ?? []).map((o) => o.location);
      if (!want.length) continue;
      const ref = REF_MAP[c["bom-ref"]] ?? c["bom-ref"];
      seen.add(ref);
      const got = new Set((today.scan.occurrences.get(ref) ?? []).map((o) => o.location));
      expect({ asset: c.name, missing: want.filter((f) => !got.has(f)) }).toEqual({ asset: c.name, missing: [] });
    }
    expect([...today.scan.occurrences.keys()].filter((ref) => !seen.has(ref))).toEqual([]);
  });

  it("adds only browser scripts' single-quoted SHA-256 calls, which the CBOM generator's patterns do not see", () => {
    const extras: [string, string][] = [];
    for (const c of committed) {
      const ref = REF_MAP[c["bom-ref"]] ?? c["bom-ref"];
      const want = new Set((c.evidence?.occurrences ?? []).map((o) => o.location));
      for (const o of today.scan.occurrences.get(ref) ?? []) if (!want.has(o.location)) extras.push([c.name, o.location]);
    }
    for (const [asset, file] of extras) {
      const text = readFileSync(join(ROOT, file), "utf8");
      expect({ asset, file, singleQuoted: /digest\('SHA-256'|createHash\('sha256'/.test(text), doubleQuoted: /digest\("SHA-256"|createHash\("sha256"|hash: "SHA-256"/.test(text) })
        .toEqual({ asset: "SHA-256", file, singleQuoted: true, doubleQuoted: false });
    }
  });

  it("leaves out only the platform's TLS (no file configures it), and agrees on strength, quantum category and OID", () => {
    expect(committed.filter((c) => !c.evidence?.occurrences.length).map((c) => c.cryptoProperties.assetType)).toEqual(expect.arrayContaining(["protocol"]));
    for (const c of committed.filter((x) => !x.evidence?.occurrences.length)) expect({ asset: c.name, type: c.cryptoProperties.assetType }).toEqual({ asset: c.name, type: "protocol" });
    for (const c of committed.filter((x) => x.cryptoProperties.algorithmProperties && x.evidence?.occurrences.length)) {
      const mine = CATALOGUE.find((a) => a.ref === c["bom-ref"])!;
      const p = c.cryptoProperties.algorithmProperties!;
      expect({ ref: c["bom-ref"], name: mine.name, primitive: mine.algorithm!.primitive, classical: mine.algorithm!.classicalSecurityLevel, quantum: mine.algorithm!.nistQuantumSecurityLevel, oid: mine.oid })
        .toEqual({ ref: c["bom-ref"], name: c.name, primitive: p.primitive, classical: p.classicalSecurityLevel, quantum: p.nistQuantumSecurityLevel, oid: c.cryptoProperties.oid });
    }
  });
});

describe("purser-pq-scan on Purser agrees with the Crypto Steward's algorithm findings", () => {
  const facts: StewardFacts = {
    cbom: readCbom(join(ROOT, CBOM_PATH), ROOT), keys: [], keySources: { checkpoint: ["-"], "agent-identity": ["-"] }, tls: [], libraries: [], advisorySource: null,
  };
  it.each(["2026-12-04", "2031-06-01", "2036-06-01"])("on %s: the same ids and severities", (day) => {
    const at = new Date(`${day}T00:00:00Z`);
    const steward = computeFindings(facts, at).filter((f) => f.kind === "classical-asset" || f.kind === "below-minimum").map((f) => [f.id, f.severity]);
    // The same scan, measured on that day.
    const mine = findings(readiness(today.scan, at), today.scan).map((f) => [f.id, f.severity]);
    expect(steward.length).toBeGreaterThan(5);
    expect(mine).toEqual(steward);
  });
});
