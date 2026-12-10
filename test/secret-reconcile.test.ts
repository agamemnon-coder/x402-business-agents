// P04-021: a deployed secret missing from the inventory is a finding; the inventory itself parses.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { documentedSecrets, reconcileSecrets } from "../src/ops/secretReconcile.js";

describe("secret inventory reconciliation", () => {
  const doc = documentedSecrets(readFileSync("docs/security/key-management.md", "utf8"));
  it("reads the inventory's names", () => {
    for (const n of ["SESSION_SECRET", "ADMIN_KEYS", "LOG_SINK_TOKEN", "OAUTH_TOKEN_KEY"]) expect(doc.has(n)).toBe(true);
  });
  it("flags a deployed secret nobody documented, and passes a documented one", () => {
    expect(reconcileSecrets(doc, [{ name: "SESSION_SECRET" }, { name: "MYSTERY_TOKEN" }])).toEqual({ undocumented: ["MYSTERY_TOKEN"], ok: false });
    expect(reconcileSecrets(doc, [{ name: "ADMIN_KEYS" }]).ok).toBe(true);
  });
  it("every secret purser-cloud is known to have is documented", () => {
    for (const n of ["SESSION_SECRET", "OAUTH_TOKEN_KEY", "PURSER_CLOUD_CHECKPOINT_KEY", "PURSER_ENROLMENT_SEAL_KEY", "ADMIN_KEYS", "LOG_SINK_URL", "LOG_SINK_TOKEN"]) expect({ n, documented: doc.has(n) }).toEqual({ n, documented: true });
  });
});
