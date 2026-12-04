// The Purser OS shell reads Purser Cloud's security routes (appliance/shell/src/cloudguard.ts): each path it asks for is
// one Purser Cloud's published API serves, as a GET (openapi/purser.yaml). Breaks if the shell guesses a route (the
// Guard screen's read was written before sentinel-guard's route existed) or Cloud renames one.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const shell = readFileSync("appliance/shell/src/cloudguard.ts", "utf8");
const spec = parse(readFileSync("openapi/purser.yaml", "utf8")) as { paths: Record<string, Record<string, unknown>> };

describe("the Purser OS shell's Cloud routes", () => {
  const asked = [...shell.matchAll(/get\(`https:\/\/\$\{o\.host\}(\/v1\/[^`?]+)`/g)].map((m) => m[1]!);

  it("reads the command centre's posture, signals and Sentinel Guard", () => {
    expect(asked.sort()).toEqual(["/v1/security/guard", "/v1/security/posture", "/v1/security/signals"]);
  });

  it("asks only for routes the published API serves as a GET", () => {
    for (const p of asked) expect({ p, get: Object.hasOwn(spec.paths[p] ?? {}, "get") }).toEqual({ p, get: true });
  });
});
