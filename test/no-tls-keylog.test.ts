// P09-024: TLS session keys are never logged: no code, script or config sets SSLKEYLOGFILE or Node's --tls-keylog.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("no TLS key logging", () => {
  it("SSLKEYLOGFILE and --tls-keylog appear nowhere outside tests and docs", () => {
    let hits = "";
    try { hits = execFileSync("git", ["grep", "-nE", "SSLKEYLOGFILE|--tls-keylog|keylog\\s*:\\s*true", "--", ".", ":!test/", ":!docs/"], { encoding: "utf8" }).trim(); }
    catch (e) { if ((e as { status?: number }).status !== 1) throw e; }
    expect(hits).toBe("");
  });
});
