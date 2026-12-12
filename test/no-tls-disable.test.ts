// P02-023: no code, script or config turns TLS validation off.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("TLS validation is never switched off", () => {
  it("no NODE_TLS_REJECT_UNAUTHORIZED=0 and no rejectUnauthorized: false outside tests", () => {
    let hits = "";
    // Any setting of the variable (a value of 0 or empty in code, config or a shell line, or an assignment to it through
    // process.env in any form) and any rejectUnauthorized: false. Reading it to refuse it (src/ops/startGate.ts) is allowed.
    const set = [
      "NODE_TLS_REJECT_UNAUTHORIZED[\"']?\\s*[:=]\\s*[\"']?(0|false|no)?[\"']?\\s*($|[,;})#])",
      "NODE_TLS_REJECT_UNAUTHORIZED[\"']?\\]?\\s*=[^=]",
      "rejectUnauthorized\\s*:\\s*false",
    ].join("|");
    try { hits = execFileSync("git", ["grep", "-nE", set, "--", ".", ":!test/", ":!docs/"], { encoding: "utf8" }).trim(); }
    catch (e) { if ((e as { status?: number }).status !== 1) throw e; } // 1: git grep found nothing
    expect(hits).toBe("");
  });
});
