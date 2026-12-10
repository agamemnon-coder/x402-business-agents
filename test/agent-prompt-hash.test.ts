// Review (X-591-019): what is recorded (prompt_sha256, the replay prompt) is the first user turn as sent, minimised.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sentPromptOf } from "../src/agents/loop.js";
import { minimiseModelBody } from "../src/lib/modelMinimise.js";

describe("the recorded prompt is the prompt sent", () => {
  it("minimisation is applied once and is stable, so the hash matches the body that goes out", () => {
    const raw = "Invoice from jan@supplier.example, call +31 6 1234 5678, pay NL91ABNA0417164300 EUR 1,200.00";
    const sent = sentPromptOf(raw);
    expect(sent).not.toContain("jan@supplier.example");
    const body = minimiseModelBody({ model: "m", messages: [{ role: "user", content: sent }] });
    expect((body.messages as { content: string }[])[0]!.content).toBe(sent);
    const sha = (s: string) => createHash("sha256").update(s).digest("hex");
    expect(sha(sentPromptOf(raw))).toBe(sha((body.messages as { content: string }[])[0]!.content));
  });
});
