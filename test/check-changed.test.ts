// npm run check:changed (scripts/check-changed.ts): the quick check before a push, on what changed since a base (HEAD by
// default: the working tree's changes, untracked files included). The type check is the whole project's (a change can
// break a file it does not touch), lint runs on the changed files npm run lint covers, and vitest runs the tests that
// the changed files reach (vitest --changed).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lintable, plan } from "../scripts/check-changed.js";

describe("npm run check:changed", () => {
  it("lints only changed TypeScript files inside the lint script's folders", () => {
    expect(lintable(["src/policy/rules.ts", "worker/src/core.ts", "docs/README.md", "cloud/src/app.ts", "fixtures/x.ts", "test/a.test.ts", "scripts/b.ts", "src/x.json", "cloud/README.md"]))
      .toEqual(["src/policy/rules.ts", "worker/src/core.ts", "cloud/src/app.ts", "test/a.test.ts", "scripts/b.ts"]);
  });

  it("runs the type check, lint on those files, and vitest on what they reach, in that order; no lint step when none changed", () => {
    expect(plan(["src/a.ts", "docs/x.md"], "HEAD")).toEqual([
      ["npx", ["tsc", "--noEmit", "-p", "."]],
      ["npx", ["eslint", "src/a.ts"]],
      ["npx", ["vitest", "run", "--changed", "HEAD"]],
    ]);
    expect(plan(["docs/x.md"], "origin/main").map(([, a]) => a[0])).toEqual(["tsc", "vitest"]);
    expect(plan([], "HEAD").at(-1)).toEqual(["npx", ["vitest", "run", "--changed", "HEAD"]]);
  });

  it("is an npm script", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { scripts: Record<string, string> };
    expect(pkg.scripts["check:changed"]).toBe("tsx scripts/check-changed.ts");
  });
});
