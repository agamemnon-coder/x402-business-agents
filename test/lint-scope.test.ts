// What npm run lint covers (eslint.config.js, package.json): the product's code everywhere it lives. Until 2 December the
// relay Worker (worker/src, the site's edge: /try/sign, the Airwallex gateway and payout) was in eslint's ignores and
// outside the lint script; linted, it had 8 errors (unused values and needless escapes). It is linted like the rest now.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The flat config, as eslint loads it (a plain JavaScript module, so read through its URL: it has no type declarations).
const config = (await import(new URL("../eslint.config.js", import.meta.url).href) as { default: unknown }).default;
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { scripts: Record<string, string> };

describe("npm run lint", () => {
  it("lints the relay Worker's source with the rest, and ignores only what is not source", () => {
    const lint = pkg.scripts.lint!.split(/\s+/);
    for (const dir of ["src", "test", "cloud/src", "scripts", "worker/src"]) expect(lint).toContain(dir);
    const ignores = (config as { ignores?: string[] }[]).flatMap((c) => (Object.keys(c).length === 1 && c.ignores ? c.ignores : []));
    expect(ignores).not.toContain("worker/");
    expect(ignores.some((g) => /^worker\/?$|^worker\/src/.test(g))).toBe(false);
    expect(ignores).toContain("node_modules/");
  });

  it("holds the Worker to the same no-`any` rule as src/", () => {
    const block = (config as { files?: string[]; rules?: Record<string, unknown> }[]).find((c) => c.files?.includes("worker/src/**/*.ts") && c.rules?.["@typescript-eslint/no-explicit-any"]);
    expect(block?.rules?.["@typescript-eslint/no-explicit-any"]).toBe("error");
  });
});
