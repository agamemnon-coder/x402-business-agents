// zod as Purser Cloud's Worker carries it (cloud/src/zodLean.ts, the alias in cloud/wrangler.jsonc): the same functions as
// zod's own, less its messages in other languages. A new zod with another export fails here, not in the Worker.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as real from "zod";
import lean, * as all from "../cloud/src/zodLean.js";
import { cloudWranglerConfig } from "./support/wranglerConfig.js";

const LEFT_OUT = ["core", "locales"];
const kept = (o: object) => Object.keys(o).filter((k) => !LEFT_OUT.includes(k)).sort();

describe("zod without its other languages", () => {
  it("has every export of zod and each is zod's own", () => {
    expect(kept(all.z)).toEqual(kept(real.z));
    expect(Object.keys(all).sort()).toEqual(Object.keys(real).filter((k) => !LEFT_OUT.includes(k)).sort());
    for (const k of kept(real.z)) if (typeof (real.z as Record<string, unknown>)[k] === "function") expect((all.z as Record<string, unknown>)[k], k).toBe((real.z as Record<string, unknown>)[k]);
    expect(lean).toBe(all.z);
  });

  it("refuses what zod refuses, in the same English words", () => {
    const of = (z: typeof real.z) => z.object({ cents: z.number().int().min(1), at: z.string().datetime() }).strict().safeParse({ cents: 0.5, at: "now", more: 1 }).error?.issues;
    expect(of(all.z as unknown as typeof real.z)).toEqual(of(real.z));
    expect(of(real.z)!.length).toBe(3);
  });

  it("stands in for zod in the Worker, and no code asks for what it leaves out", () => {
    const { alias } = cloudWranglerConfig() as unknown as { alias: Record<string, string> };
    expect([alias.zod, alias["zod/v4"]]).toEqual(["./src/zodLean.ts", "./src/zodLean.ts"]);
    const files = (["cloud/src", "src"]).flatMap((d) => readdirSync(d, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => `${d}/${f}`));
    // z.core.$ZodIssue is a type: nothing of it is left when the code runs.
    expect(files.filter((f) => /\bz\.(locales\b|core\.(?!\$))/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});
