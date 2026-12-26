// Settings, People (cloud/src/consolePeople.ts, 24 Dec 2026; portal-bugs-6 and 7), the page's own code. Refusals first:
// a refused or cancelled change leaves the old role; a change that was made stays shown though the list could not be drawn
// again; a dead invite goes from the page, and another person's living one stays. No network.
import { describe, expect, it } from "vitest";
import { consolePage, type ConsoleConfig } from "../cloud/src/console.js";
import { PEOPLE_JS } from "../cloud/src/consolePeople.js";

type P = { id: string; display_name: string; role: string; passkeys?: number; linked_accounts?: string[] };
class Expired extends Error {}
function world(o: { refuse?: Error; drawFails?: Error; shown?: string | null; yes?: boolean; rows?: P[] } = {}) {
  const w = { shown: o.shown ?? null, said: [] as string[], asked: [] as string[], sent: [] as string[], invited: [] as string[], after: [] as string[], log: [] as string[] };
  const acts = (new Function("t", "tk", "Expired", "confirm", `${PEOPLE_JS}; return peopleActs;`)((k: string) => k, (_k: string, v: string) => v, Expired, (q: string) => { w.asked.push(q); return o.yes ?? true; }) as (d: unknown) => { act: (b: object, p: P, path: string, body: unknown) => Promise<boolean>; role: (rs: { value: string; disabled?: boolean }, p: P) => Promise<void> })({
    api: async (path: string) => { w.sent.push(path); if (o.refuse) throw o.refuse; },
    draw: async () => { w.log.push(`draw with ${w.shown ?? "none"}`); if (o.drawFails) throw o.drawFails; return o.rows ?? [{ ...jan }]; },
    say: (m: string) => w.said.push(m), shown: () => w.shown, clear: () => { w.shown = null; }, invite: async (p: P) => { w.invited.push(p.id); w.shown = p.id; }, after: (_r: unknown, p: P) => { w.after.push(p.display_name); },
  });
  return { w, acts };
}
const jan: P = { id: "u_jan", display_name: "Jan", role: "viewer", passkeys: 0, linked_accounts: [] };
const pick = (to: string) => ({ value: to, disabled: false });

describe("a role in the People list", () => {
  it("goes back to the old one when the server refused it, or Face ID was cancelled, or the question was", async () => {
    for (const why of ["this is the company's last CFO", "The passkey check was cancelled"]) {
      const { w, acts } = world({ refuse: new Error(why), shown: "u_jan" }), rs = pick("cfo");
      await acts.role(rs, { ...jan });
      expect([rs.value, rs.disabled, w.said, w.shown, w.invited]).toEqual(["viewer", false, [why], "u_jan", []]);
    }
    const { w, acts } = world({ yes: false }), rs = pick("cfo");
    await acts.role(rs, { ...jan });
    expect([rs.value, w.sent]).toEqual(["viewer", []]);
  });

  it("stays the new one when the server made it and only the list could not be drawn again", async () => {
    const { w, acts } = world({ drawFails: new Error("no answer") }), rs = pick("cfo"), p = { ...jan };
    await acts.role(rs, p);
    expect([rs.value, p.role, rs.disabled, w.said]).toEqual(["cfo", "cfo", false, ["no answer"]]);
  });
});

describe("an invite on the page", () => {
  it("of another person stays, and nobody gets a link that was not asked for", async () => {
    const { w, acts } = world({ shown: "u_eva" });
    await acts.role(pick("cfo"), { ...jan });
    expect([w.shown, w.invited, w.asked]).toEqual(["u_eva", [], ["cs.role_q"]]);
    // What the answer asks the owner to look at is about this person, by the name they had.
    expect(w.after).toEqual(["Jan"]);
    expect(await acts.act({}, { ...jan }, "/v1/users/u_jan/deactivate", {})).toBe(true);
    expect(w.shown).toBe("u_eva");
  });

  it("of this person: said first, gone before the list is drawn, a fresh one after a role change, none after a deactivation", async () => {
    const a = world({ shown: "u_jan" });
    await a.acts.role(pick("accountant"), { ...jan });
    expect([a.w.asked, a.w.log, a.w.invited]).toEqual([["cs.role_q cs.role_q_invite"], ["draw with none"], ["u_jan"]]);
    const b = world({ shown: "u_jan" });
    await b.acts.act({}, { ...jan }, "/v1/users/u_jan/deactivate", {});
    expect([b.w.shown, b.w.invited]).toEqual([null, []]);
    // They came in with the link meanwhile: no second one (it would also unlink their accounts).
    const c = world({ shown: "u_jan", rows: [{ ...jan, passkeys: 1 }] });
    await c.acts.role(pick("accountant"), { ...jan });
    expect([c.w.shown, c.w.invited]).toEqual([null, []]);
  });

  it("the page carries this code and uses it for the role, the deactivation and the erasure", () => {
    const html = consolePage("n", {} as ConsoleConfig);
    expect(html).toContain("function peopleActs(d){");
    expect(html).toContain("()=>change.role(rs,p,true)");
  });
});
