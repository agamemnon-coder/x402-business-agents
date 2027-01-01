// What `owner.sh values` prints, and whether infra/azure/deploy.sh and the server take it; and `stage` and `count`. On the stand-in of ./support/azureOwner.ts. No network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tooDear } from "../src/azure/openai.js";
import { azureSettings } from "../src/azure/settings.js";
import { keys, rig, running, type World } from "./support/azureRig.js";
import { SCANNER, ME, type Azure, owner, meter, PRICES, VERSIONS, model, MODELS, MAY, taken, SET, KEY, room, FIRST } from "./support/azureOwner.js";

describe("the owner's steps for Azure's parts: what goes in AZURE_PARTS_VALUES", { timeout: 150_000 }, () => {
  it("the values it prints are taken by the deployment, before and after the scanner is there, and keep the budget's first day", () => {
    const parts = "vault monitor mail shield fraudlab auditCopy evidence", ask = (out: string) => rig(running({ environment: true, keys: { ...keys(), "fraud-lab-key": "v1" } } as unknown as World), { fresh: true }).run("parts_same", { PARTS: parts, PARTS_VALUES: out, SHOWN: "x" }).said;
    const early = owner({}, ["values"], "owner@example.test\n\n\n"), late = owner({ scanner: true, budget: "2026-12-01T00:00:00Z" }, ["values"], "owner@example.test\nproef fraud-lab bakery\n250\n");
    expect(JSON.parse(early.out)).toMatchObject({ companies: ["proef", "fraud-lab", "live-stage"], monitor: { tell: "owner@example.test", budgetAMonth: 300, budgetFrom: expect.stringMatching(/^20\d\d-\d\d-01$/) }, mail: { droppers: [ME] }, evidence: { administrator: ME } });
    expect(JSON.parse(late.out)).toMatchObject({ companies: ["proef", "fraud-lab", "bakery", "live-stage"], monitor: { budgetAMonth: 250, budgetFrom: "2026-12-01" }, mail: { droppers: [ME] } });
    expect(late.out).not.toContain(SCANNER);
    for (const v of [early, late]) { expect(v.status).toBe(0); expect(ask(v.out)).not.toMatch(/is not right/); }
    expect(ask(early.out.replace("300", "\"x\""))).toMatch(/is not right/);
  });

  it("values: no two models that suit, or a price that is not known, leaves the readers out and says so", () => {
    for (const [why, more] of [["nothing said", {}], ["one model", { ...MAY, models: MODELS.slice(0, 1) }], ["no room", { ...MAY, usage: room(29) }], ["only outside the EU", { ...MAY, models: Object.keys(VERSIONS).map((m) => model(m, {}, "GlobalStandard")) }],
      ["ending soon", { ...MAY, models: Object.keys(VERSIONS).map((m) => model(m, { deprecation: { inference: "2026-01-01T00:00:00Z" } })) }], ["a preview", { ...MAY, models: Object.keys(VERSIONS).map((m) => model(m, { lifecycleStatus: "Preview" })) }],
      ["no price", { ...MAY, prices: [[]] }], ["half a price list", { ...MAY, cut: true }], ["no price list", { ...MAY, prices: undefined }]] as const) {
      const r = owner(more as Partial<Azure>, ["values"], FIRST);
      expect([why, r.status, "readers" in (JSON.parse(r.out) as object)]).toEqual([why, 0, false]);
      expect(r.said, why).toContain("so the part is left out");
    }
  });

  it("values: two different models with the dearest price that applies, by themselves or by number, and the server and the deployment take them", () => {
    const r = owner(MAY, ["values"], FIRST), v = JSON.parse(r.out) as { readers: { read: Record<string, unknown>; review: Record<string, unknown>; usdPer1000Pages: number }; live: object; companies: string[]; fraudlab: object };
    expect([r.status, v.readers]).toEqual([0, { read: { model: "gpt-5.4-mini", version: "2026-03-17", reasoning: true, input_usd_per_million: 0.825, output_usd_per_million: 4.95 },
      review: { model: "gpt-5.1", version: "2025-11-13", reasoning: true, input_usd_per_million: 1.375, output_usd_per_million: 11 }, usdPer1000Pages: 10, scan: "review review" }]);
    expect(v).toMatchObject({ companies: ["proef", "fraud-lab", "live-stage"], live: { company: "live-stage", day: 40 }, fraudlab: { company: "fraud-lab", costCents: 100 } });
    expect(taken(r.out, "vault monitor mail shield fraudlab auditCopy evidence readers live")).not.toMatch(/is not right|was not given/);
    const s = azureSettings({ AZURE_READERS: JSON.stringify({ openai: { endpoint: "https://a.openai.azure.com", read: v.readers.read, review: v.readers.review }, document_intelligence: { endpoint: "https://b.cognitiveservices.azure.com", usd_per_1000_pages: v.readers.usdPer1000Pages } }) })!;
    expect(tooDear(s, 500_000)).toBeNull();
    // With prices at which one could cost more than an action may spend, the server would never ask it as the first, and it is not offered as that.
    const dear = [[...PRICES[0]!.filter((m) => !/^GPT 5\.1 opt Dz/.test(m.meterName)), meter("GPT 5.1 opt Dz 1M Tokens", 40)], PRICES[1]!], d = owner({ ...MAY, prices: dear }, ["values"], `${FIRST}3 1\n`);
    expect([d.status, d.said.includes("(only as the second)")]).toEqual([1, true]);
    expect(tooDear({ ...s, openai: { ...s.openai, read: { ...s.openai.review, output_usd_per_million: 40 }, scan: { first: "review", again: "review" } } }, 500_000)).toContain("gpt-5.1");
    const by = (typed: string) => owner(MAY, ["values"], `${FIRST}${typed}\n`), chosen = JSON.parse(by("2 1").out) as { readers: { read: { model: string }; review: { model: string } } };
    expect([chosen.readers.read.model, chosen.readers.review.model]).toEqual(["gpt-4.1", "gpt-5.4-mini"]);
    expect("readers" in (JSON.parse(by("no").out) as object)).toBe(false);
    for (const typed of ["1 1", "1 9", "1", "1 2 3", "x"]) expect([typed, by(typed).status, by(typed).out]).toEqual([typed, 1, ""]);
  });

  it("values: what the server was given stays, and what cannot be read back stops it", () => {
    const had: Partial<Azure> = { ...MAY, tell: "a@example.test, b@example.test", budget: "2026-11-01T00:00:00Z", amount: 450, bot: "global", wraps: ["settings-1", "settings-2"], dropFrom: ["20.0.0.0/24"],
      env: { PURSER_AZURE_MADE_UP_COMPANIES: "proef,fraud-lab,stage-two,bakery", AZURE_READERS: JSON.stringify(SET), AZURE_LIVE_COMPANY: "stage-two", AZURE_LIVE_DAY: "12", AZURE_MAIL_DOMAIN: "in.example.test", AZURE_AUDIT_COPY_HOST: "made-up.postgres.database.azure.com" }, labEnv: { AZURE_FRAUDLAB_COMPANY: "fraud-lab", AZURE_FRAUDLAB_INVOICES: "30", AZURE_FRAUDLAB_COST: "200" },
      apps: { t: { name: "Purser for Teams", proof: [] } } };
    const r = owner(had, ["values"], "\n\n\n");
    expect([r.status, JSON.parse(r.out)]).toEqual([0, { companies: ["proef", "fraud-lab", "stage-two", "bakery"], monitor: { tell: "a@example.test, b@example.test", budgetAMonth: 450, budgetFrom: "2026-11-01" }, mail: { droppers: [ME], dropFrom: ["20.0.0.0/24"], domain: "in.example.test" },
      fraudlab: { company: "fraud-lab", invoices: 30, costCents: 200 }, live: { company: "stage-two", day: 12 }, evidence: { administrator: ME }, readers: { read: SET.openai.read, review: SET.openai.review, usdPer1000Pages: 11, scan: "review review" }, ask: { model: { model: "made-up-1", version: "2026-01-01", reasoning: true, input_usd_per_million: 1, output_usd_per_million: 2 }, dayUsd: 1 }, speech: { region: "swedencentral", dayCents: 100 }, vault: { keys: ["settings-1", "settings-2"] }, auditCopy: { store: "database" },
      teams: { directory: "99999999-9999-4999-8999-999999999999", clientId: "t", proof: "identity", messages: true, where: "global" } }]);
    // A model of its own for Ask, and the most a day for each: they stay. One with which a question would cost too much is left out.
    const own = { model: "made-up-3", version: "2026-01-03", reasoning: false, input_usd_per_million: 0.5, output_usd_per_million: 2 }, ask = (model: object) => (JSON.parse(owner({ ...had, env: { ...had.env, AZURE_ASK: JSON.stringify({ endpoint: "https://purser-ask-tail.openai.azure.com", model, day_usd: 3 }), AZURE_SPEECH_ENDPOINT: "https://purser-speech-tail.cognitiveservices.azure.com", AZURE_SPEECH_DAY_CENTS: "50" } }, ["values"], "\n\n\n").out) as Record<string, unknown>);
    expect(ask(own)).toMatchObject({ ask: { model: own, dayUsd: 3 }, speech: { region: "swedencentral", dayCents: 50 } });
    expect(ask({ ...own, input_usd_per_million: 4 })).not.toHaveProperty("ask");
    // The open company, once the server has one: it stays in the values and among the companies, also when its name was not typed.
    expect(JSON.parse(owner({ ...had, env: { ...had.env, AZURE_OPEN_COMPANY: "open-company", AZURE_OPEN_DAY: "6" } }, ["values"], "\n\n\n").out)).toMatchObject({ companies: ["proef", "fraud-lab", "stage-two", "bakery", "open-company"], openCompany: { company: "open-company", day: 6 } });
    for (const restDown of ["containerApps/purser", "jobs/purser-fraud-lab", "/budgets/", "purser-kek-tail"]) expect([restDown, owner({ ...had, restDown }, ["values"], "\n\n\n")]).toMatchObject([restDown, { status: 1, out: "", said: expect.stringContaining("Try again") as string }]);
  });

  it("values: the two that the server has can be turned round or chosen again, and who reads a picture is asked", () => {
    const TERRA = { model: "gpt-6.1-terra", version: "2026-10-26", reasoning: true, input_usd_per_million: 6, output_usd_per_million: 9 }, MINI = { model: "gpt-5.4-mini", version: "2026-03-17", reasoning: true, input_usd_per_million: 0.825, output_usd_per_million: 4.95 };
    const has = (read: object, review: object, scan?: object): Partial<Azure> => ({ ...MAY, tell: "a@example.test", env: { AZURE_READERS: JSON.stringify({ ...SET, openai: { ...SET.openai, read, review, ...(scan ? { scan } : {}) } }) } });
    const give = (w: Partial<Azure>, typed: string) => { const r = owner(w, ["values"], `\n\n\n${typed}`); return [r.status, r.status ? r.said : (JSON.parse(r.out) as { readers: { read: { model: string }; review: { model: string }; scan: string } }).readers] as const; };
    // Nothing typed: as they were, and a picture by the dearer one twice.
    expect(give(has(MINI, TERRA), "")).toMatchObject([0, { read: MINI, review: TERRA, scan: "review review" }]);
    expect(give(has(MINI, TERRA), "swap\n")).toMatchObject([0, { read: TERRA, review: MINI, scan: "read read" }]);
    expect(give(has(MINI, TERRA, { first: "review", again: "read" }), "swap\n")).toMatchObject([0, { read: TERRA, review: MINI, scan: "read review" }]);
    expect(give(has(MINI, TERRA), "\n2 1\n")).toMatchObject([0, { scan: "review read" }]);
    expect(give(has(MINI, TERRA), "other\n1 3\n\n")).toMatchObject([0, { read: { model: "gpt-5.4-mini" }, review: { model: "gpt-5.1" } }]);
    expect(give(has(MINI, { ...TERRA, output_usd_per_million: 40 }), "swap\n")).toMatchObject([1, expect.stringContaining("cannot be the first") as string]);
    for (const typed of ["x\n", "\n3 1\n", "\n1\n"]) expect(give(has(MINI, TERRA), typed)[0]).toBe(1);
  });

  it("stage: a key that is none, of another company, of a pilot or too small is not kept, and the vault is not opened for it", () => {
    for (const [typed, more, why] of [["", {}, "Nothing was changed"], [`pak_${"a1".repeat(20)}`, {}, "that is your admin key"], ["hello", {}, "that is no key"], [KEY, { keyIs: "another" }, "did not take that key"], [KEY, { keyIs: KEY, lab: { tenant: { slug: "bakery" } } }, "of the company bakery"],
      [KEY, { keyIs: KEY, box: { pilot: true } }, "is a pilot company"], [KEY, { keyIs: KEY, box: { sandbox: false } }, "or no sandbox"], [KEY, { keyIs: KEY, lab: { scopes: ["read"] } }, "may not hand in"], [KEY, { keyIs: KEY, lab: { kind: "session" } }, "may not hand in"]] as const) {
      const r = owner(more, ["stage"], `${typed}\n`);
      expect([why, r.status, r.world.secrets, r.world.open, r.calls.includes("network-rule")]).toEqual([why, typed ? 1 : 0, {}, [], false]);
      expect(r.said).toContain(why); if (typed) expect(r.out + r.said + r.calls).not.toContain(typed);
    }
    expect(owner({ host: "" }, ["stage"])).toMatchObject({ status: 1, said: expect.stringContaining("no address yet") });
  });

  it("stage: says what a person presses, in the words of the page, and puts the lab's key in the vault without showing it", () => {
    const r = owner({ keyIs: KEY }, ["stage"], ` ${KEY} \n`);
    expect([r.status, r.world.secrets, r.world.open, r.world.rights, r.left]).toEqual([0, { "fraud-lab-key": KEY }, [], [], ""]);
    expect(r.out + r.said + r.calls).not.toContain(KEY);
    const words = ["src/ui/i18n.ts", "cloud/src/consolePilotOps.ts"].map((f) => readFileSync(f, "utf8")).join("");
    for (const [en, nl] of [["New company", "Nieuw bedrijf"], ["Limits", "Limieten"], ["Invoices a month", "Facturen per maand"], ["API keys", "API-sleutels"], ["Make key", "Sleutel maken"]]) for (const w of [en, nl]) { expect(r.said).toContain(`"${w}"`); expect([w, words.includes(`: "${w}"`)]).toEqual([w, true]); }
    for (const w of ["read and manage everything", "lezen en alles beheren"]) { expect(r.said).toContain(w); expect([w, words.includes(`"cs.scope.read_admin": "${w}`)]).toEqual([w, true]); }
    expect(owner({ keyIs: KEY, box: { invoices: { quota: 100 } } }, ["stage"], `${KEY}\n`).said).toContain("still 100");
  });

  it("count: what each service cost, and which reached one dollar; in the subscription's own money where Azure gives no dollars, and said where it says nothing", () => {
    const costs = [[12.345, "Azure Container Apps"], [0.995, "Storage"], [1, "Key Vault"], [0, "Bandwidth"], [0.7, "Event Grid"], [0.31, "Event Grid"]], r = owner({ costs }, ["count"]);
    expect([r.status, r.out, r.world.rights, r.world.open]).toEqual([0, "", [], []]);
    for (const line of [/12\.34 +reached +Azure Container Apps/, /0\.99 +not yet, 0\.01 to go +Storage/, /1\.00 +reached +Key Vault/, /0\.00 +not yet, 1\.00 to go +Bandwidth/, /1\.01 +reached +Event Grid/, /3 of 5 services reached 1\.00/]) expect(r.said).toMatch(line);
    expect(r.calls).not.toMatch(/create|add |set |delete/);
    expect(owner({ costs, noUsd: true }, ["count"]).said).toContain("these are EUR: one of those is not one dollar");
    expect(owner({ costs: [] }, ["count"])).toMatchObject({ status: 0, said: expect.stringContaining("knows of no cost here yet") as string });
    const none = owner({}, ["count"]); expect([none.status, none.said]).toEqual([1, expect.stringContaining("did not say what the services cost") as string]); expect(none.said).not.toContain("99999999");
  });

  it("values: a copy of the backups that was ended stays ended, also while its empty vault is still there; one that goes on is left alone", () => {
    const on = { AZURE_DEFENCE_RECORDS: "x", AZURE_BACKUP_SETS: "y" }, typed = "owner@made-up.example\n\n\n";
    const said = (more: Partial<Azure>): unknown => { const r = owner(more, ["values"], typed); expect(r.status, r.said).toBe(0); return (JSON.parse(r.out.slice(r.out.indexOf("{"))) as { defence?: unknown }).defence; };
    for (const copies of [[], null]) expect(said({ env: on, copies })).toEqual({ outside: false });
    expect(said({ env: on, copies: [{ name: "the-backups" }] })).toBeUndefined();
    expect(said({ env: { AZURE_BACKUP_SETS: "y" }, copies: null })).toBeUndefined();
  });
});
