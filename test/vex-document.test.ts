// The OpenVEX document (docs/security/vex/purser.openvex.json; its README) checked in CI on every change (v1.7.0): the
// fields OpenVEX v0.2.0 requires, each status with what it requires (not_affected a justification from the spec's list
// and an impact statement, affected an action statement), one statement per vulnerability and product, and the
// document's own version and timestamp raised with each change: never older than the newest statement in it.
// A structure check, not vexctl: it needs no download, and it runs in the test job like every other test.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const PATH = "docs/security/vex/purser.openvex.json";
interface Statement { vulnerability: { name: string }; products: { "@id": string }[]; status: string; justification?: string; impact_statement?: string; action_statement?: string; status_notes?: string; timestamp?: string }
const doc = JSON.parse(readFileSync(PATH, "utf8")) as { "@context": string; "@id": string; author: string; timestamp: string; version: number; statements: Statement[] };
const STATUSES = ["not_affected", "affected", "fixed", "under_investigation"];
const JUSTIFICATIONS = ["component_not_present", "vulnerable_code_not_present", "vulnerable_code_not_in_execute_path", "vulnerable_code_cannot_be_controlled_by_adversary", "inline_mitigations_already_exist"];
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

describe("the OpenVEX document", () => {
  it("has the document fields OpenVEX v0.2.0 requires", () => {
    expect(doc["@context"]).toBe("https://openvex.dev/ns/v0.2.0");
    expect(doc["@id"]).toMatch(/^https:\/\/github\.com\/agamemnon-coder\/x402-business-agents\/blob\/main\/docs\/security\/vex\/purser\.openvex\.json$/);
    expect(doc.author).toBeTruthy();
    expect(doc.timestamp).toMatch(ISO);
    expect(Number.isInteger(doc.version) && doc.version >= 1).toBe(true);
    expect(doc.statements.length).toBeGreaterThan(0);
  });

  it("each statement: a vulnerability, a product, a status and what that status requires", () => {
    for (const s of doc.statements) {
      const id = s.vulnerability?.name;
      expect({ id, name: /^(GHSA(-[23456789cfghjmpqrvwx]{4}){3}|CVE-\d{4}-\d{4,}|PYSEC-\d{4}-\d+)$/.test(id) }).toEqual({ id, name: true });
      expect({ id, products: s.products.length > 0 && s.products.every((p) => /^pkg:/.test(p["@id"])) }).toEqual({ id, products: true });
      expect({ id, status: STATUSES.includes(s.status) }).toEqual({ id, status: true });
      if (s.status === "not_affected") expect({ id, justification: JUSTIFICATIONS.includes(s.justification ?? ""), impact: (s.impact_statement ?? "").length > 20 }).toEqual({ id, justification: true, impact: true });
      if (s.status === "affected") expect({ id, action: (s.action_statement ?? "").length > 0 }).toEqual({ id, action: true });
      if (s.timestamp) expect({ id, ts: ISO.test(s.timestamp) }).toEqual({ id, ts: true });
    }
  });

  it("one statement per vulnerability and product", () => {
    const keys = doc.statements.flatMap((s) => s.products.map((p) => `${s.vulnerability.name} ${p["@id"]}`));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("its version and timestamp were raised with its last change: never older than a statement in it", () => {
    const newest = doc.statements.map((s) => s.timestamp ?? doc.timestamp).sort().at(-1)!;
    expect(doc.timestamp >= newest).toBe(true);
    expect(doc.version).toBeGreaterThanOrEqual(3);
  });
});
