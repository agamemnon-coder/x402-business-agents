// No old or small model in security review or red-team work, ever (4 December 2026, owner). Anthropic told the owner
// that this repository's key had sent requests to the retired claude-3-5-haiku-20241022: the third-party
// anthropics/claude-code-security-review action pinged that model, written into its code, whatever it was told to use,
// and when the ping failed it turned its false-positive filter off without a word. The review now runs through
// anthropics/claude-code-action with claude-opus-5-5 alone (docs/security/ai-security-review.md).
//
// This guard reads every file under .github/workflows/, src/ and cloud/src/ (generated files included: none needs
// leaving out) for anything that looks like a Claude model id, and fails on one that is not on the current list: a
// claude-3 or claude-2 id, a claude-<family>-4 id, a dated snapshot (an id that ends in an eight-digit date) or any
// other family or version. A family name alone (`startsWith("claude-haiku")`) is a prefix, not a model id.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { EVALUATED_MODELS } from "../src/claude/models.js";

/** The models that may be named: Claude Opus 5.5, Opus 5, Sonnet 5.5, Haiku 5.5 and Fable 5, plus the evaluated list. */
const CURRENT_MODELS: ReadonlySet<string> = new Set([
  "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5", "claude-fable-5-1", "claude-fable-5-2",
  ...EVALUATED_MODELS,
]);
/** Security review and red-team work: at least Claude Opus 5.5 or Sonnet 5.5, Opus 5 or Fable 5; never a small model. */
const REVIEW_MODELS: ReadonlySet<string> = new Set(["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5", "claude-fable-5-1", "claude-fable-5-2"]);

/** What looks like a Claude model id: claude-<digit>…, claude-v<digit>…, claude-instant…, or a family and a version. */
const MODEL_ID = /\bclaude-(?:\d[a-z0-9.-]*|v\d[a-z0-9.-]*|instant\b[a-z0-9.-]*|(?:opus|sonnet|haiku|fable|mythos)-\d[a-z0-9.-]*)/gi;
const modelIds = (text: string): string[] => [...text.matchAll(MODEL_ID)].map((m) => m[0].replace(/[.-]+$/, "").toLowerCase());

const ROOTS = [".github/workflows", "src", "cloud/src"];
const BINARY = /\.(png|webp|jpe?g|gif|ico|woff2?|ttf|otf|pdf|wasm|mp4|mp3|zip|gz)$/i;
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : BINARY.test(n) ? [] : [p];
  });
}
const read = (p: string) => readFileSync(p, "utf8");

describe("Claude model ids in the workflows and the code", () => {
  it("names only current models: no claude-3, no claude-<family>-4, no dated snapshot, nothing off the list", () => {
    const scanned = ROOTS.flatMap(files);
    expect(scanned.length).toBeGreaterThan(1000);
    const off: string[] = [];
    for (const f of scanned) for (const id of modelIds(read(f))) if (!CURRENT_MODELS.has(id)) off.push(`${f}: ${id}`);
    expect(off).toEqual([]);
  });

  it("the matcher catches the retired, the old and the dated, and leaves names that are not model ids", () => {
    const bad = 'model="claude-3-5-haiku-20241022"; claude-3-opus-20240229, claude-sonnet-4-5, claude-opus-4-1-20250805, claude-haiku-4-5, claude-2.1, claude-instant-1.2, claude-haiku-5-5-20261001, claude-sonnet-5-5-20261001';
    const ids = modelIds(bad);
    expect(ids).toEqual(["claude-3-5-haiku-20241022", "claude-3-opus-20240229", "claude-sonnet-4-5", "claude-opus-4-1-20250805", "claude-haiku-4-5", "claude-2.1", "claude-instant-1.2", "claude-haiku-5-5-20261001", "claude-sonnet-5-5-20261001"]);
    for (const id of ids) expect({ id, current: CURRENT_MODELS.has(id) }).toEqual({ id, current: false });
    expect(modelIds("claude-security-review claude-code-action claude-model claude-haiku\" claude-opus-5-5. claude-fable-5-2")).toEqual(["claude-opus-5-5", "claude-fable-5-2"]);
  });

  it("the evaluated list is on the current list, and holds no small or dated model beyond Haiku 5.5", () => {
    for (const m of EVALUATED_MODELS) expect({ m, current: CURRENT_MODELS.has(m) }).toEqual({ m, current: true });
    for (const m of REVIEW_MODELS) expect(CURRENT_MODELS.has(m)).toBe(true);
    expect(REVIEW_MODELS.has("claude-haiku-5-5")).toBe(false);
  });
});

describe("security review and red-team work run claude-opus-5-5", () => {
  it("the AI security review, the weekly audit, @claude and the red team's night each name claude-opus-5-5 and no other model", () => {
    for (const f of [".github/workflows/claude-security-review.yml", ".github/workflows/claude-security-audit.yml", ".github/workflows/claude.yml"]) {
      const t = read(f);
      expect({ f, model: /--model claude-opus-5-5\n/.test(t) }).toEqual({ f, model: true });
      expect({ f, ids: [...new Set(modelIds(t))] }).toEqual({ f, ids: ["claude-opus-5-5"] });
    }
    const night = read("src/cli/redteamNight.ts");
    expect(night).toMatch(/^const MODEL = "claude-opus-5-5";$/m);
    expect([...new Set(modelIds(night))]).toEqual(["claude-opus-5-5"]);
  });

  it("every workflow that runs Claude asks for a review-grade model, and none uses anthropics/claude-code-security-review", () => {
    const runs: string[] = [];
    for (const f of readdirSync(".github/workflows").filter((n) => n.endsWith(".yml"))) {
      const t = read(join(".github/workflows", f));
      expect({ f, old: t.includes("anthropics/claude-code-security-review") }).toEqual({ f, old: false });
      const wf = parse(t) as { jobs: Record<string, { steps?: { uses?: string; with?: Record<string, unknown> }[] }> };
      for (const [job, j] of Object.entries(wf.jobs)) {
        for (const s of (j.steps ?? []).filter((x) => x.uses?.startsWith("anthropics/"))) {
          expect({ f, job, uses: s.uses }).toEqual({ f, job, uses: expect.stringMatching(/^anthropics\/claude-code-action@[0-9a-f]{40}$/) });
          const model = /--model (\S+)/.exec(String(s.with?.claude_args ?? ""))?.[1];
          expect({ f, job, model, ok: !!model && REVIEW_MODELS.has(model) }).toEqual({ f, job, model, ok: true });
          runs.push(f);
        }
      }
    }
    expect(runs.sort()).toEqual(["claude-security-audit.yml", "claude-security-review.yml", "claude.yml"]);
  });
});
