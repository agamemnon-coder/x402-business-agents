// Each person was told what the AI gets wrong (cloud/src/aiTold.ts): recorded for oneself only, never by a key, never for
// an older text; and not having read it blocks nothing.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AI_TOLD, recordTold, toldOf } from "../cloud/src/aiTold.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
beforeEach(async () => { c = testCloud(); A = await c.tenant("told-a"); B = await c.tenant("told-b"); });
afterEach(() => c.close());
const due = async (key: string) => (await c.req("GET", "/v1/me", { key })).json.ai_told_due;
const read = (key: string, body: object = { version: AI_TOLD.version }) => c.req("POST", "/v1/me/ai-told", { key, body });

describe("what the AI gets wrong", () => {
  it("is five short sentences without a figure, in both languages, and another text is another version", () => {
    for (const l of [AI_TOLD.en, AI_TOLD.nl]) { expect(l.length).toBeLessThanOrEqual(5); expect(l.join(" ")).not.toMatch(/\d/); }
    expect(`${AI_TOLD.nl.join(" ")} ${AI_TOLD.en.join(" ")}`).not.toMatch(/train|certif|compliant/i);
    // Changed a word? Change AI_TOLD.version, then this line: everyone is asked again.
    expect([AI_TOLD.version, createHash("sha256").update(JSON.stringify([AI_TOLD.en, AI_TOLD.nl])).digest("hex").slice(0, 12)]).toEqual(["2026-12-24", "d7bea641e8eb"]);
  });

  it("each person reads it once, for themselves; the date is in the CSV of the access review", async () => {
    const clerk = await addPerson(c, "told-a", A.session, "clerk", "Kim Clerk");
    expect(await due(A.session)).toBe(AI_TOLD.version);
    expect(((await read(clerk.session)).json.told as { version: string }).version).toBe(AI_TOLD.version);
    expect((await read(clerk.session)).status).toBe(200);
    expect(await due(clerk.session)).toBeNull();
    // Not the owner's, not the other company's.
    expect(await due(A.session)).toBe(AI_TOLD.version);
    expect(await due(B.session)).toBe(AI_TOLD.version);
    expect((await toldOf(c.env.sql, B.id)).size).toBe(0);
    expect([...(await toldOf(c.env.sql, A.id)).keys()]).toEqual([clerk.id]);
    expect(await c.env.sql.all("SELECT COUNT(*) AS n FROM security_events WHERE kind = 'ai.told'")).toEqual([{ n: 1 }]);
    const csv = await (await c.req("GET", "/v1/access-review.csv", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) })).res.text();
    expect(csv.split("\r\n")[0]).toMatch(/,told_what_ai_gets_wrong$/);
    expect(csv).toMatch(new RegExp(`"Kim Clerk","clerk",.*,"${c.clock.now.toISOString()}"\r\n`));
    expect(csv).toMatch(/"Owner","owner",.*,""\r\n/);
  });

  it("refuses a key, an older text, and a person named in the body", async () => {
    expect((await read(A.key)).status).toBe(403);
    const old = await read(A.session, { version: "2026-01-01" });
    expect([old.status, old.json.code]).toEqual([409, "old_version"]);
    expect((await read(A.session, { version: AI_TOLD.version, user: "u_someone" })).status).toBe(400);
    expect((await toldOf(c.env.sql, A.id)).size).toBe(0);
    expect(await due(A.key)).toBeNull();
  });

  it("another version asks again, and not having read it stops nothing", async () => {
    const ownerId = (await c.req("GET", "/v1/me", { key: A.session })).json.principal as string;
    await recordTold(c.env.sql, { tenantId: A.id, userId: ownerId, version: AI_TOLD.version, now: c.clock.now });
    expect(await due(A.session)).toBeNull();
    await c.env.sql.run("UPDATE security_events SET detail_json = '{\"version\":\"2026-01-01\"}' WHERE kind = 'ai.told'", []);
    expect(await due(A.session)).toBe(AI_TOLD.version);
    expect((await c.req("GET", "/v1/invoices", { key: A.session })).status).toBe(200);
    expect((await c.req("POST", "/v1/me/language", { key: A.session, body: { language: "nl" } })).status).toBe(200);
  });
});
