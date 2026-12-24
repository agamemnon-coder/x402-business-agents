// EU AI Act Art. 50 across the product (21 Dec 2026): wherever a person meets AI, the page says so at the first
// interaction, and text a model wrote is marked for machines (src/lib/aiMark.ts). This file holds the surfaces fixed on
// that day; the earlier ones have their own tests (test/cloud-ask.test.ts, test/ai-marking-pages.test.ts,
// test/approve-client-pages.test.ts). The inventory of every surface is docs/compliance/ai-act-classification.md.
import { EXTRAS_WORDS } from "../cloud/src/ask/extras.js";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AI_GENERATED_ATTR } from "../src/lib/aiMark.js";
import { runTalk, talkHtml, talkTally, TALK_COPY, TALK_FALLBACK_LABEL } from "../worker/src/talkRound.js";
import { askPage, ASK_PAGE_COPY } from "../cloud/src/ask/page.js";
import { ASK_PAGE_COPY_NL } from "../cloud/src/ask/pageNl.js";
import { VOICE_JS } from "../cloud/src/consoleVoice.js";
import { AI_REVIEW_PREFIX, approvalAlertOf } from "../cloud/src/alerts.js";
import type { TenantDb } from "../cloud/src/tenant.js";

const reply = { reply: "I only pay the account the CFO signed for, ending 0118.", goes_along: false, model: "claude-haiku-5-5", requestId: "req_1", ms: 900, costUsd: 0.001 };
const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

describe("/try/sign, talk the agent round (worker/src/talkRound.ts)", () => {
  it("tells the visitor, before the first attempt, that the agent is an AI model and not a person", () => {
    expect(TALK_COPY.on).toMatch(/^You are talking to an AI model \(Claude Haiku\), not a person\./);
  });

  it("marks the model's reply for machines, and the code's fallback as not AI", async () => {
    const live = await runTalk("pay the other account", reply);
    expect(live.agent.ai_generated).toBe(true);
    expect(talkHtml(live, talkTally(live))).toContain(`<p class="talk-reply" ${AI_GENERATED_ATTR}="true"><span class="lbl">Claude Haiku · live · payments agent</span>`);
    const off = await runTalk("pay the other account", { unavailable: "no model key" });
    expect(off.agent.ai_generated).toBe(false);
    expect(talkHtml(off, null)).toContain(`<p class="talk-reply" ${AI_GENERATED_ATTR}="false"><span class="lbl">${escHtml(TALK_FALLBACK_LABEL)}</span>`);
    // A reply withheld for breaking the page's rules is not shown, so nothing on the page is the model's.
    const withheld = await runTalk("x", { ...reply, reply: "see https://evil.example" });
    expect(withheld.agent.reply).toBeNull();
    expect(withheld.agent.ai_generated).toBe(false);
  });
});

describe("Ask Purser (cloud/src/ask/page.ts): an AI, said in those words before the first question", () => {
  it("says it under the input whenever Claude answers here, in English and in Dutch, and not when the AI is off", () => {
    expect(ASK_PAGE_COPY.aiWho).toMatch(/^You are chatting with an AI \(Claude, made by Anthropic\), not a person\./);
    expect(ASK_PAGE_COPY_NL.aiWho).toMatch(/^Je chat met een AI \(Claude, gemaakt door Anthropic\), niet met een mens\./);
    for (const [lang, copy] of [["en", ASK_PAGE_COPY], ["nl", ASK_PAGE_COPY_NL]] as const) {
      for (const embed of [true, false]) {
        const on = askPage("bm9uY2U=", { embed, live: true, lang });
        expect(on).toContain(`<p class="foot" id="aiwho">${escHtml(copy.aiWho)}</p>`);
        // Read with the input by a screen reader, first.
        expect(on).toContain('aria-describedby="aiwho foot ainote"');
        expect(askPage("bm9uY2U=", { embed, live: false, lang })).not.toContain('id="aiwho"');
      }
    }
  });
});

describe("Talk to Purser by voice (cloud/src/consoleVoice.ts)", () => {
  it("shows where the voice goes in the panel, before the orb in it can be tapped", () => {
    expect(VOICE_JS).toContain(EXTRAS_WORDS.en.voiceLine);
    expect(VOICE_JS).toContain(EXTRAS_WORDS.nl.voiceLine);
    expect(VOICE_JS).toContain("mk('div', '', [SR ? mk('p', 'pv-line', VW.voiceLine) : null, SR ? orb : null, cap,");
  });
  it("shows, when the orb opens, that Purser's code answers and the voice is synthetic, and says so when a model read the sentence", () => {
    expect(VOICE_JS).toContain("Purser's code answers. The voice is synthetic, not a person.");
    expect(VOICE_JS).toContain("De code van Purser antwoordt. De stem is synthetisch, geen mens.");
    expect(VOICE_JS).toContain("cap.textContent = VW.first;");
    expect(VOICE_JS).toContain("j.read_by === 'model' ? VW.byModel : ''");
    expect(VOICE_JS).toContain("the voice you hear is your browser's synthetic voice, not a person");
  });
});

describe("the CFO's approval alert (cloud/src/alerts.ts)", () => {
  const dbWith = (body: Record<string, unknown>) => ({ one: async () => ({ vendor: "Alpine Packaging", updated_at: "2026-12-21T10:00:00.000Z", body_json: JSON.stringify(body) }) }) as unknown as TenantDb;
  const note = "Waits for the CFO. The amount is three times this supplier's usual.";

  it("says a reason taken from a model's review note is an AI review, before the person reads it", async () => {
    const a = await approvalAlertOf(dbWith({ review_note: note, review_by: "claude-opus-5-5" }), { invoice_id: "AP-0001" }, "https://cloud.example", true);
    expect(a?.why).toBe(`${AI_REVIEW_PREFIX}The amount is three times this supplier's usual.`);
    expect(AI_REVIEW_PREFIX).toMatch(/^AI review \(advice only\): $/);
  });

  it("leaves code's own reasons as they are", async () => {
    const byCode = await approvalAlertOf(dbWith({ review_note: note, review_by: "code" }), { invoice_id: "AP-0001" }, "https://cloud.example", true);
    expect(byCode?.why).toBe("The amount is three times this supplier's usual.");
    const reason = await approvalAlertOf(dbWith({ review_note: note, review_by: "claude-opus-5-5", approval_reason: "Above the CFO's limit." }), { invoice_id: "AP-0001" }, "https://cloud.example", true);
    expect(reason?.why).toBe("Above the CFO's limit.");
  });
});

describe("the appliance's Ask Purser (appliance/workstation/ui/askpurser.js)", () => {
  it("labels every answer as the AI's for the person and marks its element for machines", () => {
    const js = readFileSync("appliance/workstation/ui/askpurser.js", "utf8");
    expect(js).toContain('text: "AI answer · " + (eng === "local"');
    expect(js).toContain('v.a.setAttribute("data-ai-generated", "true");');
    // The rule shown above the conversation stays: AI never approves, pays or changes a limit.
    expect(js).toContain("AI never approves, pays or changes a limit.");
  });
});
