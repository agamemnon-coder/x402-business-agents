// The key drill (src/ops/keyDrill.ts) and its committed record (docs/evidence/key-drill.json and .md): it passes as it
// runs now; a rotation that seals nothing again makes it fail; the record holds no key material. No network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { KEY_NOT_SHOWN, keyMarkdown, runKeyDrill, type KeyDrillRecord } from "../src/ops/keyDrill.js";

const text = readFileSync("docs/evidence/key-drill.json", "utf8");
const committed = JSON.parse(text) as KeyDrillRecord;
const failed = (r: { steps: { id: string; pass: boolean }[] }) => r.steps.filter((s) => !s.pass).map((s) => s.id);

describe("the key drill", () => {
  it("passes now, on every step the record names", async () => {
    const r = await runKeyDrill();
    expect(failed(r)).toEqual([]);
    expect(r.steps).toEqual(committed.steps);
  });

  it("fails when the old key is taken away and nothing was sealed again", async () => {
    const nothing = (async () => ({})) as unknown as Parameters<typeof runKeyDrill>[0];
    expect(failed(await runKeyDrill(nothing))).toEqual(["replaced", "retired", "recovered"]);
  });

  it("the committed record passed, holds no key, share or value, and its page is made from it", () => {
    expect(committed.pass).toBe(true);
    expect(committed.not_shown).toEqual(KEY_NOT_SHOWN);
    expect(text).not.toMatch(/[A-Za-z0-9+/]{43}=|[0-9a-f]{32,}|@/);
    expect(readFileSync("docs/evidence/key-drill.md", "utf8")).toBe(keyMarkdown(committed));
  });
});
