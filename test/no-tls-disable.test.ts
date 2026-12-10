// P02-023: no code, script or config turns TLS validation off.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("TLS validation is never switched off", () => {
  it("no NODE_TLS_REJECT_UNAUTHORIZED=0 and no rejectUnauthorized: false outside tests", () => {
    let hits = "";
    try { hits = execFileSync("git", ["grep", "-nE", "NODE_TLS_REJECT_UNAUTHORIZED|rejectUnauthorized\\s*:\\s*false", "--", ".", ":!test/", ":!docs/"], { encoding: "utf8" }).trim(); }
    catch (e) { if ((e as { status?: number }).status !== 1) throw e; } // 1: git grep found nothing
    expect(hits).toBe("");
  });
});
