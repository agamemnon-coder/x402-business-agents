// `owner.sh load`: what it needs, what it may use, and what it says of what it counted. On the stand-in of ./support/azureOwner.ts. No network.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KEY_CLAUDE_READS, KEY_COMPANY_MICROS } from "../cloud/src/pilotReads.js";
import { READY, type Azure, owner, LT } from "./support/azureOwner.js";

describe("the owner's steps for Azure's parts: a load", { timeout: 150_000 }, () => {
  it("load: without its key it says how to make one and takes it; a key of another company is not kept", () => {
    const none = owner({}, ["load"], "\n");
    expect([none.status, none.world.secrets, none.said.includes("address load-test")]).toEqual([0, {}, true]);
    expect(owner({ keyIs: LT }, ["load"], `${LT}\n`)).toMatchObject({ status: 1, world: { secrets: {} }, said: expect.stringContaining("of the company fraud-lab, and not of load-test") as string });
    const r = owner({ ...READY, secrets: {} }, ["load"], `${LT}\n`);
    expect([r.status, r.world.secrets, r.world.open, r.world.rights, r.left]).toEqual([0, { "load-test-key": LT }, [], [], ""]);
    expect(r.out + r.said + r.calls).not.toContain(LT); expect(r.said).toContain("put load in AZURE_PARTS");
    // From then on the company is among those that the values name.
    expect((JSON.parse(r.again(["values"], "owner@example.test\n\n\n").out) as { companies: string[] }).companies).toEqual(["proef", "fraud-lab", "live-stage", "load-test"]);
  });

  it("load: nothing is sent and the server stays as it is without the part, a yes, room in the month, or for a number that is none", () => {
    for (const [why, more, typed] of [["is not on", {}, "\nyes\n"], ["that was no yes", { load: {} }, "\n\n"], ["that was no yes", { load: {} }, "\ny\n"], ["no number from 50 to 500", { load: {} }, "501\nyes\n"], ["no number from 50 to 500", { load: {} }, "0\nyes\n"], ["no number from 50 to 500", { load: {} }, "1;x\nyes\n"],
      ["not enough", { load: {}, box: { invoices: { quota: 100, remaining: 60 } } }, "\nyes\n"], ["is a pilot company", { load: {}, box: { pilot: true } }, "\nyes\n"], ["takes no invoice of load-test", { load: {}, lab: { tenant: { slug: "load-test" }, own_invoices: "closed" } }, "\nyes\n"],
      ["more than 45 in this month", { load: { test: ["x"], runs: [{ startDateTime: new Date().toISOString(), virtualUserHours: 41 }, { startDateTime: new Date().toISOString() }] } }, "\nyes\n"]] as const) {
      const r = owner({ ...READY, ...more } as Partial<Azure>, ["load"], typed);
      expect([why, r.status, r.world.restarted, r.calls.includes("test-run create"), r.calls.includes("load test create"), existsSync(join(r.at, "azure-load.json"))]).toEqual([why, 1, undefined, false, false, false]);
      expect(r.said, why).toContain(why); expect([r.world.open, r.world.rights]).toEqual([[], []]);
    }
  });

  it("load: after the yes the server is started again once a third is in, and what is counted is said and kept; the most it may use is in what Azure is given", () => {
    const r = owner({ ...READY, load: {} }, ["load"], "\nyes\n");
    expect(r.status, r.said).toBe(0);
    expect([r.world.restarted, r.world.load!.state, r.world.open, r.world.rights, r.left]).toEqual([1, "DONE", [], [], ""]);
    expect(r.said).toMatch(/RIGHT: 300 handed in, 300 there, each once\. The server was away for \d+ seconds meanwhile\. Nothing was paid/);
    expect(JSON.parse(readFileSync(join(r.at, "azure-load.json"), "utf8"))).toMatchObject({ schema: "purser.azure-load/v1", handed_in: 300, there: 300, twice: 0, missing: [], paid: 0, server_replaced: true, users: 10, load: "DONE" });
    expect(r.world.load!.test).toEqual(expect.arrayContaining(["LOCUST_HOST=https://purser.made-up.swedencentral.azurecontainerapps.io", "LOCUST_USERS=10", "LOCUST_RUN_TIME=900", "LOAD_INVOICES=300"]));
    expect(r.calls).toMatch(/--engine-instances 1 --autostop-error-rate 95 --autostop-time-window 300 --autostop-engine-users 10 .*--secret PURSER_LOAD_KEY=https:\/\/purser-tail\.vault\.azure\.net\/secrets\/load-test-key /);
    expect(r.calls.indexOf("test-run create")).toBeLessThan(r.calls.indexOf("revision restart")); expect(r.out + r.said + r.calls).not.toContain(LT);
    // Ten people for a quarter of an hour are what it says they are.
    expect(10 * 900 / 3600).toBe(2.5); expect(r.said).toContain("at most 2.5 virtual user hours");
    // A second time the same test is brought up to date.
    expect(r.again(["load"], "50\nyes\n").calls).toContain("load test update");
  });

  it("load: before the yes it says what the invoices cost at the parts that see them too, from what is on, and more when that is not known", () => {
    const before = (env?: Record<string, string>, many = "") => owner({ ...READY, load: {}, ...(env ? { env } : {}) } as Partial<Azure>, ["load"], `${many}\n\n`).said;
    const READ = /at most 40 of them, for 5 US dollars at the most, over all runs together/, SEEN = (euro: string) => new RegExp(`about ${euro.replace(".", "\\.")} euro for this run`);
    const none = before({ PORT: "8080" });
    expect(none).toMatch(/Nothing else asks money for an invoice/); expect(none).not.toMatch(READ); expect(none).not.toMatch(/dollars/);
    const readers = before({ AZURE_READERS: "{}" });
    expect(readers).toMatch(READ); expect(readers).not.toMatch(/costs nothing more|Nothing else asks|euro for this run/);
    const shield = before({ AZURE_SHIELD_ENDPOINT: "https://x" }, "500");
    expect(shield).toMatch(SEEN("0.18")); expect(shield).not.toMatch(READ);
    for (const both of [before({ AZURE_READERS: "{}", AZURE_SHIELD_ENDPOINT: "https://x" }), before()]) { expect(both).toMatch(READ); expect(both).toMatch(SEEN("0.11")); }
    expect(before()).toMatch(/could not be read, so count on both/);
    // The figures are the server's own, and the paper is one record of a thousand characters.
    expect([KEY_CLAUDE_READS, KEY_COMPANY_MICROS]).toEqual([40, 5_000_000]);
  });

  it("load: one that is lost, there twice or paid is said as loudly as it went well, and so is a server that was not seen to go away", () => {
    for (const [more, says] of [[{ lost: true }, /NOT RIGHT.*299 there, 0 more than once.*Missing: 7\./], [{ twice: true }, /NOT RIGHT.*300 there, 1 more than once/], [{ pays: true }, /NOT RIGHT.*1 paid/]] as const) {
      const r = owner({ ...READY, load: more }, ["load"], "\nyes\n");
      expect([r.status, r.said]).toEqual([1, expect.stringMatching(says)]); expect(existsSync(join(r.at, "azure-load.json"))).toBe(true);
    }
    expect(owner({ ...READY, load: {}, stays: true }, ["load"], "\nyes\n")).toMatchObject({ status: 1, said: expect.stringContaining("was not seen to go away and come back") as string });
  });

  it("load: stopped half-way, the load at Azure is stopped as well", () => {
    const r = owner({ ...READY, load: { stopAt: 4 } }, ["load"], "\nyes\n");
    expect([r.status === 0, r.world.load!.state, r.world.open, r.world.rights, r.left]).toEqual([false, "CANCELLED", [], [], ""]); expect(r.said).toContain("The load was stopped");
  });
});
