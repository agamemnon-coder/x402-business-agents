import { describe, expect, it } from "vitest";
import { GUARD_VIEW_JS } from "../cloud/src/guardView.js";

// The guard's findings on the console: what a model wrote says so, in words and in the page's markup; what a detector wrote does not.
interface Node { tag: string; cls: string; kids: unknown[]; attrs: Record<string, string>; dataset: Record<string, string>; id?: string; setAttribute(k: string, v: string): void }
const el = (tag: string, cls: string, kids: unknown): Node => ({ tag, cls, kids: Array.isArray(kids) ? kids : [kids], attrs: {}, dataset: {}, setAttribute(k, v) { this.attrs[k] = v; } });
const words = (n: unknown): string => typeof n === "object" && n !== null ? (n as Node).kids.map(words).join(" ") : String(n ?? "");
const nodes = (n: unknown): Node[] => typeof n === "object" && n !== null ? [n as Node, ...(n as Node).kids.flatMap(nodes)] : [];
const view = (nl: boolean) => new Function("NL", `${GUARD_VIEW_JS}; return guardViewOf;`)(nl) as (g: unknown, e: typeof el, h: unknown) => Node;
const LINES = ["what happened", "how sure", "what is stopped", "what to do"];
const found = (triage: string | null) => ({ severity: "high", title: { en: "t", nl: "t" }, lines: { en: LINES, nl: LINES }, at: "2026-12-24T10:00:00Z", triage, told: 1, stops: [] });
const guard = { canary: { drift: [], last_at: null }, triage: "on", model: "m", log_intact: true, proposals: [], actions: [], past: [], cases: [found("a model wrote this"), found(null)] };

describe("the guard's text by AI is marked (AI Act Art. 50)", () => {
  for (const [nl, said] of [[false, "What the AI model wrote about it"], [true, "Wat het AI-model erover schreef"]] as const) it(nl ? "in Dutch" : "in English", () => {
    const card = view(nl)(guard, el, { stamp: (s: string) => s, btn: (t: string) => el("button", "", t) });
    const marked = nodes(card).filter((n) => n.attrs["data-ai-generated"] === "true");
    expect(marked).toHaveLength(1);
    expect(words(marked[0])).toContain(said);
    expect(words(marked[0])).toContain("a model wrote this");
    // What a detector found is written by code: no mark there, nor on the card around it.
    for (const line of LINES) expect(words(marked[0])).not.toContain(line);
  });
});
