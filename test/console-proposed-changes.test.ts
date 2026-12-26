// What an API key proposed, as the owner reads it before the passkey (cloud/src/console.ts securityCard, cloud/src/
// proposedChange.ts): whom it is about by name, every field of it whole, and afterwards what is shown once (a new key, an
// invite link). And a person's role on Settings: refused, the list says the role the person still has. The page's own
// script over faked answers; nothing reaches the network.
import { describe, expect, it } from "vitest";
import type { FakeElement } from "./support/fakeDom.js";
import type { PageAnswer } from "./support/pageScript.js";
import { byId, CREDENTIAL, ENGINE, me, no, ok, openConsole, press, settle, tags } from "./support/consoleRun.js";

type J = Record<string, unknown>;
const LONG = "Anna de Vries, accountant for the Rotterdam office, starts in January, works with the books and signs nothing at all here";
const change = (route: string, params: string[], body: unknown, over: J = {}) => ({ id: "pc_1", status: "pending", route, params, body, proposed_by: "kAcctTool", proposed_at: "2026-12-01T10:00:00Z", expires_at: "2026-12-02T10:00:00Z", ...over });

async function card(changes: J[], o: { lang?: "en" | "nl"; users?: J[]; answered?: J; pages?: J[][]; unread?: boolean } = {}) {
  const { f } = openConsole<{ f: () => Promise<FakeElement> }>("{f:(m)=>securityCard(m,{forms:secRuleForms,answered:chgDone})}", (_m, p): PageAnswer => {
    if (p === "/v1/me") return me();
    if (p === "/v1/security/settings") return ok({ step_up: true });
    if (p === "/v1/changes") return ok({ items: changes });
    if (p === "/v1/users" && o.unread) return no(503, "busy");
    if (p === "/v1/users") return o.pages ? ok({ items: o.pages.shift() ?? [], next_cursor: o.pages.length ? "more" : null }) : ok({ items: o.users ?? [], next_cursor: null });
    if (p.endsWith("/challenge")) return ok({ challenge_id: "c1", challenge: "AAAA" });
    if (p.endsWith("/confirm")) return ok(o.answered ?? {}, 201);
    if (p === "/v1/engine") return ok(ENGINE);
    return no(404, "none");
  }, { lang: o.lang ?? "en", credentials: { get: () => Promise.resolve(CREDENTIAL) } });
  const n = await f(); await settle();
  return { n, box: byId(n, "pending-changes")! };
}

describe("a change an API key proposed", () => {
  it("names the person it is about, in words, in both languages", async () => {
    const users = [{ id: "u_ANNA", display_name: "Anna de Vries", role: "cfo", email: "anna@example.com" }];
    for (const [lang, erase, invite, cfo] of [["en", "Erase a person", "Make an invite", "CFO"], ["nl", "Een persoon wissen", "Een uitnodiging maken", "CFO"]] as const) {
      const { box } = await card([change("POST /v1/users/{id}/erase", ["u_ANNA"], null), change("POST /v1/users/{id}/enrolment", ["u_ANNA"], null, { id: "pc_2" })], { lang, users });
      const [a, b] = box.descendants().filter((e) => String(e.className).includes("chg-one"));
      for (const [row, what] of [[a!, erase], [b!, invite]] as const) for (const x of [what, "Anna de Vries", cfo, "anna@example.com", "u_ANNA", "kAcctTool"]) expect(row.textContent).toContain(x);
    }
  });

  it("finds the person on a later page of the list, and shows the whole id when nobody has it", async () => {
    const two = await card([change("POST /v1/users/{id}/erase", ["u_ANNA"], null)], { pages: [[{ id: "u_B", display_name: "Bo" }], [{ id: "u_ANNA", display_name: "Anna de Vries", role: "viewer" }]] });
    expect(two.box.textContent).toContain("Anna de Vries");
    const none = await card([change("POST /v1/users/{id}/erase", ["u_0123456789abcdef0123456789abcdef"], null)]);
    expect(none.box.textContent).toContain("u_0123456789abcdef0123456789abcdef");
    expect(none.box.textContent).toContain("No person with this id was found");
  });

  it("the list of people cannot be read: says that, never that nobody was found, and a change about a person cannot be confirmed; another change can", async () => {
    for (const [lang, said, nobody, refuse] of [["en", "The list of people could not be read", "No person with this id", "Refuse"], ["nl", "De lijst met personen kon niet worden gelezen", "Er is niemand met dit id", "Weigeren"]] as const) {
      const { box } = await card([change("POST /v1/users/{id}/erase", ["u_ANNA"], null), change("POST /v1/keys", [], { name: "till", scopes: ["read"] }, { id: "pc_2" })], { lang, unread: true });
      const [person, key] = box.descendants().filter((e) => String(e.className).includes("chg-one"));
      expect(person!.textContent).toContain(said);
      expect(person!.textContent).toContain("u_ANNA");
      expect(person!.textContent).not.toContain(nobody);
      expect(tags(person!, "button").map((b) => b.textContent)).toEqual([refuse]);
      expect(tags(key!, "button")).toHaveLength(2);
    }
  });

  it("shows a new person whole: the role first, the full name and the address", async () => {
    const { box } = await card([change("POST /v1/users", [], { display_name: LONG, email: "anna@example.com", role: "owner" })]);
    for (const x of ["Add a person", LONG, "anna@example.com", "owner"]) expect(box.textContent).toContain(x);
    expect(box.textContent.indexOf("owner")).toBeLessThan(box.textContent.indexOf(LONG));
  });

  it("shows a new key's name, what it may do and how long it lasts", async () => {
    const { box } = await card([change("POST /v1/keys", [], { name: "till", scopes: ["read", "admin"], expires_in_days: 365 })]);
    for (const x of ["Make an API key", "till", "read, admin", "365 days"]) expect(box.textContent).toContain(x);
    const unsaid = await card([change("POST /v1/keys", [], { name: "till", scopes: ["read"] })]);
    expect(unsaid.box.textContent, "no term asked for: the term such a key gets").toContain("90 days");
  });

  it("shows a route or a field this page has no words for as it was sent, whole", async () => {
    const { box } = await card([change("POST /v1/new-thing", ["x9"], { a: "b".repeat(400) }), change("POST /v1/keys", [], { name: "till", scopes: ["read"], surprise: "c".repeat(300) }, { id: "pc_2" })]);
    for (const x of ["POST /v1/new-thing", "x9", "b".repeat(400), "surprise", "c".repeat(300)]) expect(box.textContent).toContain(x);
  });
});

describe("what is shown once, after the owner confirmed", () => {
  it("a new key: its value stands on the page, with that it is shown once", async () => {
    const { n, box } = await card([change("POST /v1/keys", [], { name: "till", scopes: ["read"] })], { answered: { id: "k1", api_key: "SHOWN-ONCE-VALUE", note: "x" } });
    await press(tags(box, "button")[0]);
    expect(box.descendants().filter((e) => String(e.className).includes("chg-one"))).toHaveLength(0);
    expect(n.textContent).toContain("SHOWN-ONCE-VALUE");
    expect(n.textContent).toContain("Shown once.");
  });

  it("an invite: its link stands on the page, for the person it is for", async () => {
    const { n, box } = await card([change("POST /v1/users/{id}/enrolment", ["u_ANNA"], null)], { users: [{ id: "u_ANNA", display_name: "Anna de Vries", role: "cfo" }], answered: { id: "e1", link: "https://app.example.invalid/#join=e1.secret", qr_svg: "<svg></svg>", expires_at: "2026-12-01T10:30:00Z" } });
    await press(tags(box, "button")[0]);
    expect(n.textContent).toContain("https://app.example.invalid/#join=e1.secret");
    expect(n.textContent).toContain("Invite for Anna de Vries");
  });
});

describe("a person's role on Settings", () => {
  it("refused: the list says the role the person still has, and the reason stands at that change", async () => {
    const people = ["Anna", "Bo"].map((name, i) => ({ id: `u${i + 2}`, display_name: name, role: "cfo", passkeys: 1, linked_accounts: [], email: "" }));
    const o = openConsole<{ f: (q: URLSearchParams) => Promise<void>; view: FakeElement }>("{f:settingsView,view:view()}", (m, p) => {
      if (p === "/v1/me") return me();
      if (p === "/v1/users") return ok({ items: people });
      if (p.endsWith("/role-rights")) return ok({ roles: { viewer: [] }, approves_from: null });
      if (p.endsWith("/role")) return no(409, "the last CFO cannot go");
      if (p === "/v1/security/settings") return ok({ step_up: true });
      if (p === "/v1/engine") return ok(ENGINE);
      return m === "GET" && /keys|changes|sessions|identities/.test(p) ? ok({ items: [] }) : no(404, "none");
    });
    void o.f(new URLSearchParams()).catch(() => undefined); await settle(); await settle();
    const row = tags(o.view, "tr").find((r) => r.textContent.includes("Anna"))!;
    const select = tags(row, "select")[0] as FakeElement & { value: string; onchange: () => Promise<void>; disabled?: boolean };
    select.value = "viewer"; await select.onchange(); await settle();
    // What the role may do is read first; only then is the change sent.
    await press(tags(tags(o.view, "div").find((d) => d.className === "may-to")!, "button")[0]); await settle();
    expect(select.value).toBe("cfo");
    expect(select.disabled).toBeFalsy();
    expect(o.view.textContent).toContain("Anna: the last CFO cannot go");
    expect(tags(o.view, "div").some((d) => d.className === "may-to")).toBe(false);
  });
});
