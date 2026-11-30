// The phone's approval-terms decoder (src/approve/client.ts, served as /assets/approve.js): it parses a proposal's
// canonical terms (JSON), checks they are canonical and hash to the hash the passkey would sign (checkOption), and only
// then builds every line of the approval screen from them (describeTerms, firstScreenFacts, payablesFacts, whyYou,
// needsWords, outflowOf, badBatchLines). The terms come signed by the runner, but the decoder trusts nothing it is sent.
// Here the hash always matches, so every input that parses as a canonical JSON object reaches the screen builders.
// Findings: checkOption throwing (it promises a verdict), or any screen builder throwing on terms checkOption accepted
// (the approval screen would not render: the CFO could not see what they sign).
import { createHash } from "node:crypto";
import { badBatchLines, checkOption, describeTerms, firstScreenFacts, needsWords, outflowOf, payablesFacts, whyYou, type PhoneProposal } from "../../src/approve/client.js";
import { Finding } from "./util.js";

export async function fuzz(data: Buffer): Promise<void> {
  const canonical = data.toString("utf8");
  let parsed: Record<string, unknown> = {};
  try { const p = JSON.parse(canonical) as unknown; if (p && typeof p === "object" && !Array.isArray(p)) parsed = p as Record<string, unknown>; } catch { /* checkOption refuses it */ }
  const p: PhoneProposal = {
    proposal_id: String(parsed.proposal_id ?? "P-0001"), kind: String(parsed.kind ?? "payment"), group: "g", canonical,
    terms_sha256: createHash("sha256").update(canonical).digest("hex"), expires_at: String(parsed.expires_at ?? ""),
    created_by: "claude", created_at: "2026-11-30T00:00:00Z", review: null,
  };
  let check: Awaited<ReturnType<typeof checkOption>>;
  try {
    check = await checkOption(p);
  } catch (e) {
    throw new Finding("checkOption threw", e);
  }
  if (!check.ok || !check.terms) return;
  const t = check.terms;
  const step = async (name: string, f: () => unknown) => { try { await f(); } catch (e) { throw new Finding(`${name} threw on terms checkOption accepted`, e); } };
  await step("describeTerms", () => describeTerms(t, { "0x0000000000000000000000000000000000000001": "Bergtex" }));
  await step("firstScreenFacts", () => firstScreenFacts(t));
  await step("payablesFacts", () => payablesFacts(t, "en"));
  await step("whyYou", () => whyYou(t, [{ key: "limit", value: "500.00" }], { approved_by: ["cfo"] }));
  await step("needsWords", () => needsWords(t));
  await step("outflowOf", () => outflowOf(t));
  await step("badBatchLines", () => badBatchLines(t));
}
