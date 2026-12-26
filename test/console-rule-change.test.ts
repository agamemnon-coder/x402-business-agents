// The CFO's rules on Settings, Security (cloud/src/console.ts securityCard): the form shows the rule in force, only what
// the person changed is sent, and the passkey is asked for only after the change, from and to, with what Purser warns
// about, stands on the screen. The page's own script over faked answers; nothing reaches the network.
import { describe, expect, it } from "vitest";
import type { FakeElement } from "./support/fakeDom.js";
import { buttons, byId, CREDENTIAL, ENGINE, me, no, ok, openConsole, press, settle } from "./support/consoleRun.js";

type Field = FakeElement & { value: string; checked?: boolean; disabled?: boolean };
const RULE = { "approval.second_key_eur": "1000.00", "approval.second_key_new_payee": "on", "approval.second_key_bank_changed": "off", "approval.second_key_new_country": "off" };
const PROPOSAL = { id: "P-9", kind: "policy_change", status: "PENDING_APPROVAL", challenge: "AAAA", terms_sha256: "0".repeat(64), facts: [["Bank details changed", "off -> on"]], warnings: ["This makes a rule less strict"], payees: [] };

function world(o: { rule?: object | null; window?: number; lang?: "en" | "nl"; role?: string; scopes?: string[]; answer?: object; engine?: "down" } = {}) {
  const did: string[] = [], sent: unknown[] = [];
  let card: FakeElement | null = null;
  const { f } = openConsole<{ f: () => Promise<FakeElement> }>("{f:(m)=>securityCard(m,{forms:secRuleForms,answered:chgDone})}", (m, p, b) => {
    if (p === "/v1/me") return me(o.role ?? "owner", o.scopes);
    if (p === "/v1/security/settings") return ok({ step_up: true });
    if (p === "/v1/changes") return ok({ items: [] });
    if (p === "/v1/engine") return o.engine === "down" ? no(503, "no answer") : ok({ ...ENGINE, cancel_window: { minutes: o.window ?? 0 }, ...(o.rule === null ? {} : { second_key_rule: o.rule ?? RULE }) });
    if (m === "POST" && /\/policy\/(second-key|cooldown)$/.test(p)) { did.push("file"); sent.push(JSON.parse(b!)); return ok({ proposal: PROPOSAL }); }
    if (p === "/v1/engine/proposals/P-9/approve") { did.push("approve"); return ok(o.answer ?? { status: "approved", message: "ok" }); }
    if (p === "/v1/engine/proposals/P-9") return ok({ proposal: PROPOSAL });
    return no(404, "none");
  }, { lang: o.lang ?? "en", credentials: { get: () => { did.push(card!.textContent.includes("off -> on") && card!.textContent.includes("less strict") ? "asked, change on screen" : "asked, change NOT on screen"); return Promise.resolve(CREDENTIAL); } } });
  return { did, sent, open: async () => { card = await f(); await settle(); return card; }, at: (id: string) => byId(card!, id) as Field };
}

describe("the rule for high-risk payments", () => {
  it("is drawn as it stands", async () => {
    const w = world(); await w.open();
    expect(w.at("second-key-eur").value).toBe("1000.00");
    expect(["second-key-new-payee", "second-key-bank", "second-key-country"].map((id) => !!w.at(id).checked)).toEqual([true, false, false]);
  });

  it("one box ticked: one change is filed, and Face ID is asked only on the next press, with the change and its warning in view", async () => {
    const w = world(), card = await w.open();
    w.at("second-key-bank").checked = true;
    await press(w.at("second-key-save"));
    expect(w.sent).toEqual([{ changes: [{ key: "approval.second_key_bank_changed", to: "on" }] }]);
    expect(w.did).toEqual(["file"]);
    expect(card.textContent).toContain("Bank details changed");
    expect(card.textContent).toContain("0".repeat(64));
    await press(w.at("change-sign"));
    expect(w.did).toEqual(["file", "asked, change on screen", "approve"]);
    expect(card.textContent).toContain("Saved: approved with your Face ID.");
    expect(w.at("change-sign")).toBeUndefined();
  });

  it("a second change in the same visit starts from the rule as it now stands", async () => {
    const w = world(); await w.open();
    w.at("second-key-bank").checked = true;
    await press(w.at("second-key-save")); await press(w.at("change-sign"));
    w.at("second-key-country").checked = true;
    await press(w.at("second-key-save"));
    expect(w.sent.at(-1)).toEqual({ changes: [{ key: "approval.second_key_new_country", to: "on" }] });
  });

  // Where someone else decides here too, what one person makes less strict waits a day (src/policy/loosenWait.ts).
  it("a rule made less strict that waits its day is not said to be saved, and the old rule is still the one in force", async () => {
    const w = world({ answer: { status: "approved", message: "It starts on 2026-12-27 10:00 UTC; the old rule holds until then.", cooldown_until: "2026-12-27T10:00:00.000Z" } }), card = await w.open();
    w.at("second-key-new-payee").checked = false;
    await press(w.at("second-key-save")); await press(w.at("change-sign"));
    expect(card.textContent).toContain("the old rule holds until then");
    expect(card.textContent).not.toContain("Saved: approved with your Face ID.");
    w.at("second-key-new-payee").checked = true;
    await press(w.at("second-key-save"));
    expect(w.sent).toHaveLength(1);
  });

  it("nothing changed: nothing is filed, nobody is asked, and it says so", async () => {
    for (const lang of ["en", "nl"] as const) {
      const w = world({ lang }), card = await w.open();
      await press(w.at("second-key-save"));
      expect(w.did).toEqual([]);
      expect(card.textContent).toContain(lang === "en" ? "Nothing changed" : "Er is niets gewijzigd");
    }
  });

  it("the rule in force cannot be read: no form to change it from, and it says so", async () => {
    for (const o of [{ rule: null }, { engine: "down" as const }]) {
      const w = world(o), card = await w.open();
      expect(w.at("second-key-save")).toBeUndefined();
      expect(card.textContent).toContain("The rules in force could not be read");
    }
  });

  it("an owner of a company with a CFO files it, sees it, and is never asked for a signature", async () => {
    const w = world({ scopes: ["read", "admin"] }), card = await w.open();
    w.at("second-key-bank").checked = true;
    await press(w.at("second-key-save"));
    expect(w.did).toEqual(["file"]);
    expect(card.textContent).toContain("off -> on");
    expect(card.textContent).toContain("the CFO approves it with their own passkey");
    expect(w.at("change-sign")).toBeUndefined();
  });

  it("refused: the change and its button stay, with the reason", async () => {
    const w = world({ answer: { status: "refused", message: "the key still cools off" } }), card = await w.open();
    w.at("second-key-bank").checked = true;
    await press(w.at("second-key-save")); await press(w.at("change-sign"));
    expect(card.textContent).toContain("the key still cools off");
    expect(buttons(card)).toContain("Approve with Face ID");
    expect(card.textContent).not.toContain("Saved: approved");
  });
});

describe("the cancel window", () => {
  it("shows the change first, then asks", async () => {
    const w = world({ window: 10 }), card = await w.open();
    expect(card.descendants().find((e) => e.tagName === "option" && (e as Field & { selected?: boolean }).selected)?.textContent).toBe("10 minutes");
    w.at("cancel-window").value = "0";
    await press(w.at("cancel-window-save"));
    expect(w.sent).toEqual([{ minutes: 0 }]);
    expect(w.did).toEqual(["file"]);
    await press(w.at("change-sign"));
    expect(w.did).toEqual(["file", "asked, change on screen", "approve"]);
  });

  it("the same number again files nothing", async () => {
    const w = world({ window: 10 }), card = await w.open();
    w.at("cancel-window").value = "10";
    await press(w.at("cancel-window-save"));
    expect(w.did).toEqual([]);
    expect(card.textContent).toContain("Nothing changed");
  });
});
