// X-591-047: Purser OS shows a payment that waits for the CFO's Face ID and waits for the phone
// (appliance/workstation/src/phoneWait.ts). The refusals first: terms that change while it waits are not waited on as
// the same payment; a Cloud that does not answer is never read as approved; an entry that was never waiting is said so.
import { describe, expect, it } from "vitest";
import type { Waiting } from "../appliance/workstation/src/approvalsView.js";
import { waitForPhone } from "../appliance/workstation/src/phoneWait.js";

const W = (over: Partial<Waiting> = {}): Waiting => ({ proposal_id: "P-7", kind: "invoice", payee: "Acme BV", amount: "1200.00", currency: "EUR", due: "2026-12-20", filed_at: null, terms_sha256: "ab".repeat(32), approve_in: "https://cloud.example/approve/P-7", memo: "", ...over } as Waiting);

/** A Cloud whose queue answers, in turn, each of `answers` (an Error is thrown), then the last one forever. */
function cloud(...answers: (Waiting[] | Error)[]) {
  let i = 0;
  return async () => { const a = answers[Math.min(i++, answers.length - 1)]!; if (a instanceof Error) throw a; return a; };
}
const fast = { intervalMs: 1, timeoutMs: 50, sleep: async () => {} };

describe("waiting for Face ID on the phone", () => {
  it("refuses to wait on terms that changed after they were shown (one cent)", async () => {
    const r = await waitForPhone({ proposalId: "P-7", read: cloud([W()], [W()], [W({ amount: "1200.01" })]), ...fast });
    expect(r).toMatchObject({ outcome: "terms_changed", shown: { amount: "1200.00" } });
    const h = await waitForPhone({ proposalId: "P-7", read: cloud([W()], [W({ terms_sha256: "cd".repeat(32) })]), ...fast });
    expect(h.outcome).toBe("terms_changed");
  });
  it("refuses to read a Cloud that does not answer as approved, before or while waiting", async () => {
    expect((await waitForPhone({ proposalId: "P-7", read: cloud(new Error("HTTP 502")), ...fast })).outcome).toBe("cloud_unreadable");
    const r = await waitForPhone({ proposalId: "P-7", read: cloud([W()], new Error("timeout")), ...fast });
    expect(r).toMatchObject({ outcome: "cloud_unreadable", says: expect.stringMatching(/nothing is assumed approved/) });
  });
  it("says so when the payment is not waiting at all", async () => {
    expect((await waitForPhone({ proposalId: "P-9", read: cloud([W()]), ...fast })).outcome).toBe("not_waiting");
  });
  it("the entry leaving the queue ends the wait, without claiming it was approved", async () => {
    const r = await waitForPhone({ proposalId: "P-7", read: cloud([W()], [W()], [W({ proposal_id: "P-8" })]), ...fast });
    expect(r).toMatchObject({ outcome: "left_queue", polls: 3 });
    expect(r.says).toMatch(/or cancelled/);
  });
  it("times out while the phone has not signed", async () => {
    let t = 0;
    const r = await waitForPhone({ proposalId: "P-7", read: cloud([W()]), intervalMs: 10, timeoutMs: 30, sleep: async (ms) => { t += ms; }, now: () => t });
    expect(r).toMatchObject({ outcome: "timeout", polls: 4 });
  });
  it("X-591-047: the exact terms the page showed are held to: another hash at Purser Cloud, at the start or later, ends the wait", async () => {
    const A = "ab".repeat(32), B = "cd".repeat(32);
    expect((await waitForPhone({ proposalId: "P-7", read: cloud([W()]), shownSha: A, sha: async () => B, ...fast })).outcome).toBe("terms_changed");
    let n = 0;
    expect((await waitForPhone({ proposalId: "P-7", read: cloud([W()], [W()], [W()]), shownSha: A, sha: async () => (++n > 2 ? B : A), ...fast })).outcome).toBe("terms_changed");
    // Terms that could not be read this time say nothing: the queue is still followed.
    expect((await waitForPhone({ proposalId: "P-7", read: cloud([W()], []), shownSha: A, sha: async () => { throw new Error("no answer"); }, ...fast })).outcome).toBe("left_queue");
  });
  it("one that left the queue: Purser Cloud says if it was signed or cancelled; the Approvals app lists only what waits and claims nothing", async () => {
    const { says } = await waitForPhone({ proposalId: "P-7", read: cloud([W()], []), ...fast });
    expect(says).toMatch(/Purser Cloud says which/); expect(says).not.toMatch(/Approvals app/);
  });
});
