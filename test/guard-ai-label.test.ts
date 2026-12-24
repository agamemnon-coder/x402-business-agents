import { describe, expect, it } from "vitest";
import { GUARD_VIEW_JS } from "../cloud/src/guardView.js";

// The guard's incidents on the console: what Claude wrote says so, in words and in the page's markup; what a detector wrote does not.
interface Node { tag: string; cls: string; kids: unknown[]; attrs: Record<string, string>; dataset: Record<string, string>; id?: string; setAttribute(k: string, v: string): void }
const el = (tag: string, cls: string, kids: unknown): Node => ({ tag, cls, kids: Array.isArray(kids) ? kids : [kids], attrs: {}, dataset: {}, setAttribute(k, v) { this.attrs[k] = v; } });
const words = (n: unknown): string => typeof n === "object" && n !== null ? (n as Node).kids.map(words).join(" ") : String(n ?? "");
const nodes = (n: unknown): Node[] => typeof n === "object" && n !== null ? [n as Node, ...(n as Node).kids.flatMap(nodes)] : [];
const view = (nl: boolean) => new Function("NL", `${GUARD_VIEW_JS}; return guardViewOf;`)(nl) as (g: unknown, e: typeof el, h: unknown) => Node;
const incident = (source: string) => ({ source, severity: "high", title: `from ${source}`, explanation: "why", at: "2026-12-24T10:00:00Z", kind: "k" });
const guard = { canary: { drift: [], last_at: null }, triage: "on", model: "m", log_intact: true, proposals: [], actions: [], incidents: [incident("triage"), incident("detector")] };

describe("the guard's text by AI is marked (AI Act Art. 50)", () => {
  for (const [nl, said] of [[false, "Written by Claude (AI)"], [true, "Geschreven door Claude (AI)"]] as const) it(nl ? "in Dutch" : "in English", () => {
    const card = view(nl)(guard, el, { stamp: (s: string) => s, btn: (t: string) => el("button", "", t) });
    const [ai, code] = nodes(card).filter((n) => n.attrs["data-ai-generated"] !== undefined);
    expect([ai!.attrs["data-ai-generated"], code!.attrs["data-ai-generated"]]).toEqual(["true", "false"]);
    expect(words(ai)).toContain(said);
    expect(words(code)).not.toContain(said);
  });
});
