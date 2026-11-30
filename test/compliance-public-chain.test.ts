// The public chain's invariant (30 Nov, compliance review item 11): an address Purser writes to Alta's public testnet
// belongs to a company or to one of its AI agents, never to a natural person. The schema has no natural-person flag, so
// the roles it allows for on-chain addresses (src/db/schema.sql, metal_accounts) are each classed in
// src/compliance/publicChain.ts, none as a person; a role the schema gains fails here until it is classed. The DPIA
// and the data inventory state the same rule.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NATURAL_PERSON_ROLES, NEVER_ON_CHAIN, onChainParty, ONCHAIN_PARTIES } from "../src/compliance/publicChain.js";

const schemaRoles = () => {
  const sql = readFileSync("src/db/schema.sql", "utf8");
  const table = sql.slice(sql.indexOf("CREATE TABLE IF NOT EXISTS metal_accounts"));
  const check = /role TEXT NOT NULL CHECK \(role IN \(([^)]*)\)\)/.exec(table.slice(0, table.indexOf(");")))!;
  return [...check[1]!.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
};

describe("on-chain addresses belong to companies and agents, never to a natural person", () => {
  it("classes every role the ledger allows for an on-chain address, each a company's", () => {
    const roles = schemaRoles();
    expect(roles.length).toBeGreaterThanOrEqual(6);
    expect(roles.sort()).toEqual(Object.keys(ONCHAIN_PARTIES).sort());
    for (const r of roles) expect(["company", "agent"], r).toContain(onChainParty(r).party);
    expect(NATURAL_PERSON_ROLES).toEqual([]);
    for (const r of roles) expect(r, "a role named for a person").not.toMatch(/person|individual|employee|personal|cfo|user|holder|sole/i);
  });

  it("refuses a role it does not know, so a person cannot slip in", () => {
    expect(() => onChainParty("individual")).toThrow(/never to a natural person/);
    expect(() => onChainParty("cfo")).toThrow(/never to a natural person/);
  });

  it("is stated in the DPIA and the data inventory", () => {
    const dpia = readFileSync("docs/compliance/dpia-purser-cloud.md", "utf8").replace(/\s+/g, " ");
    expect(dpia).toContain("never to a natural person");
    expect(dpia).toContain("src/compliance/publicChain.ts");
    for (const x of NEVER_ON_CHAIN) expect(dpia, x).toContain(x);
    expect(readFileSync("docs/privacy/retention.md", "utf8").replace(/\s+/g, " ")).toContain("never to a natural person");
  });
});
