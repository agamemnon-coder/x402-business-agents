// The company's security events in the portal (24 Dec 2026; cloud/src/consoleEvents.ts): notices say "every owner was
// told", so an owner can read them, in words, of their own company only, and the block changes nothing.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EVENT_WORDS, EVENTS_JS } from "../cloud/src/consoleEvents.js";
import { NOTICE_WORDS } from "../cloud/src/ownerNotice.js";
import { SETTINGS } from "../cloud/src/settingsList.js";
import { addPerson, testCloud, type TestTenant } from "./support/cloud.js";

interface Node { tag: string; cls: string; text: string; kids: Node[]; onclick?: () => Promise<void>; disabled?: boolean; replaceChildren(...k: Node[]): void; append(...k: Node[]): void; setAttribute(): void; remove(): void; removed?: boolean }
const node = (tag: string, cls = "", kids?: unknown): Node => {
  const list = (Array.isArray(kids) ? kids : kids == null ? [] : [kids]).filter((x) => x != null).map((x) => (typeof x === "object" ? x as Node : { ...node("#text"), text: String(x) }));
  return { tag, cls, text: "", kids: list, replaceChildren(...k) { this.kids = k; }, append(...k) { this.kids.push(...k); }, setAttribute() {}, remove() { this.removed = true; } };
};
const textOf = (n: Node): string => n.removed ? "" : n.text + n.kids.map(textOf).join(" ");
const rowsOf = (n: Node): Node[] => [...(n.tag === "li" ? [n] : []), ...n.kids.flatMap(rowsOf)];
const buttons = (n: Node): Node[] => [...(n.tag === "button" && !n.removed ? [n] : []), ...n.kids.flatMap(buttons)];

/** The page's own block, drawn with the answers of `api`. */
async function draw(api: (path: string, init?: unknown) => Promise<unknown>, nl = false) {
  const env = { NL: nl, api, el: node, btn: (label: string) => node("button", "", label), note: (x: string) => node("div", "note", x), stamp: (x: string) => x, t: (k: string) => k, settingsCard: (kids: unknown, o: { id: string }) => node("div", o.id, kids), Expired: class extends Error {} };
  const card = (new Function(...Object.keys(env), `${EVENTS_JS}\nreturn securityEventsCard;`)(...Object.values(env)) as (m: unknown) => Node)({ user: { id: "u_me" } });
  // Until it has said something: rows, that there are none, or that it failed.
  await vi.waitFor(() => { if (!rowsOf(card).length && !card.kids.at(-1)!.kids.length) throw new Error("not drawn yet"); });
  return card;
}

describe("the company's security events in the portal", () => {
  let c: ReturnType<typeof testCloud>, A: TestTenant, B: TestTenant;
  const event = (T: TestTenant, id: string, kind: string, actor: string, at: string, detail: unknown = {}) =>
    c.env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, ?, ?, ?)", [T.id, id, at, kind, actor, JSON.stringify(detail)]);
  const as = (T: TestTenant, calls: string[] = []) => async (path: string, init?: unknown) => {
    calls.push(init ? `WRITE ${path}` : path);
    const r = await c.req("GET", path, { key: T.session });
    if (r.status !== 200) throw new Error(String(r.json.error));
    return r.json;
  };
  beforeAll(async () => { c = testCloud(); A = await c.tenant("events-a"); B = await c.tenant("events-b"); });
  afterAll(() => c.close());

  it("an owner reads their own company's, and never another's", async () => {
    await event(A, "se_a1", "pilot.agreement_withdrawn", "platform:someone", "2026-10-01T10:00:00.000Z", { version: "0.2" });
    await event(B, "se_b1", "key.created", "u_other", "2026-10-01T11:00:00.000Z", { label: "only-of-b" });
    const calls: string[] = [], a = textOf(await draw(as(A, calls))), b = textOf(await draw(as(B)));
    expect(a).toContain(NOTICE_WORDS["pilot.agreement_withdrawn"]);
    expect(a).toMatch(/Purser/);
    // The platform's person is Purser here, not a name.
    expect(a).not.toMatch(/someone|only-of-b/);
    expect(b).toContain("only-of-b");
    expect(b).not.toContain(NOTICE_WORDS["pilot.agreement_withdrawn"]);
    // Read-only: it reads, and offers nothing that changes anything.
    expect(calls.filter((x) => x.startsWith("WRITE"))).toEqual([]);
    expect(EVENTS_JS).not.toMatch(/method:|innerHTML/);
  });

  it("the newest first, ten at a time, all of them reachable", async () => {
    for (let i = 0; i < 25; i++) await event(A, `se_m${i}`, "key.created", "u_x", `2027-10-02T10:00:${String(i).padStart(2, "0")}.000Z`, { label: `n${i}.` });
    const card = await draw(as(A));
    expect(rowsOf(card)).toHaveLength(10);
    expect(textOf(rowsOf(card)[0]!)).toContain("n24.");
    for (let i = 0; i < 5 && buttons(card).length; i++) await buttons(card)[0]!.onclick!();
    const all = await as(A)("/v1/security/events") as { items: unknown[] };
    expect(rowsOf(card)).toHaveLength(all.items.length);
    expect(buttons(card)).toEqual([]);
  });

  it("says that it cannot read them, instead of showing an empty list", async () => {
    const card = await draw(async () => { throw new Error("down"); });
    expect(textOf(card)).toContain("down");
    expect(textOf(await draw(async () => ({ items: [], more: false })))).toMatch(/Nothing yet/);
  });

  it("has words in English and Dutch for every notice an owner gets, and shows one it does not know as it is named", async () => {
    for (const [kind, words] of Object.entries(NOTICE_WORDS)) {
      expect(EVENT_WORDS[kind]?.[0], kind).toBe(words);
      expect(EVENT_WORDS[kind]![1], kind).toMatch(/\S/);
      expect(EVENT_WORDS[kind]![1], kind).not.toBe(words);
    }
    const one = async () => ({ items: [{ id: "1", at: "2026-10-01T10:00:00.000Z", kind: "new.kind", actor: "u_me", detail: { a: "<b>x</b>" } }], more: false });
    expect(textOf(await draw(one))).toMatch(/new\.kind[\s\S]*you[\s\S]*<b>x<\/b>/);
    expect(textOf(await draw(one, true))).toMatch(/new\.kind[\s\S]*jij/);
  });

  it("is on Settings, for a signed-in owner, and no other role can read it", async () => {
    expect(SETTINGS.flatMap((s) => s.cards).find((x) => x.id === "security-events")).toMatchObject({ see: "ownerHere" });
    const cfo = await addPerson(c, "events-a", A.session, "cfo");
    expect((await c.req("GET", "/v1/security/events", { key: cfo.session })).status).toBe(403);
  });
});
