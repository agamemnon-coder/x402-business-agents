// The GDPR record of processing (src/compliance/gdpr.ts, docs/compliance/gdpr.md): every Secret and Restricted row of
// the data classification's inventory belongs to exactly one processing activity, every recipient is a provider of the
// third-party register, the transfers come from its locations (the United States ones flagged, with no mechanism), the
// rights the page names are routes Purser Cloud has, and the page shows the record as the code holds it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { blockOf } from "../src/compliance/controls.js";
import { ACTIVITIES, activityTransfers, CONTROLLER_ACTIVITIES, controllerRecordMarkdown, inventory, PROCESSOR_ACTIVITIES, processorRecordMarkdown, ropaMarkdown, transfers } from "../src/compliance/gdpr.js";
import { loadRegister } from "../src/compliance/thirdParties.js";

describe("the record of processing activities", () => {
  it("covers every Secret and Restricted row of the classification once", () => {
    const rows = inventory();
    expect(rows.length).toBeGreaterThan(30);
    const personal = rows.filter((r) => r.level === "Secret" || r.level === "Restricted").map((r) => r.tables[0]!);
    const assigned = ACTIVITIES.flatMap((a) => a.rows);
    expect(new Set(assigned).size, "a row in two activities").toBe(assigned.length);
    expect(personal.filter((t) => !assigned.includes(t)), "rows in no activity").toEqual([]);
    expect(assigned.filter((t) => !personal.includes(t)), "activity rows that are not Secret or Restricted rows").toEqual([]);
  });

  it("names recipients from the register, and flags the transfers to the United States", () => {
    const ids = new Set(loadRegister().providers.map((p) => p.id));
    for (const a of ACTIVITIES) for (const id of a.recipients) expect(ids.has(id), `${a.id}: ${id}`).toBe(true);
    expect(transfers().filter((t) => t.third_country).map((t) => t.id).sort()).toEqual(["anthropic"]);
  });

  // 30 Nov (compliance review items 1 to 3): who decides, per activity. Purser itself is controller of the site, the
  // demo, Ask Purser, pilot requests, privacy requests and the security log; every activity on (f) names its interests
  // and has a three-step assessment; the processor's own record (Art. 30(2)) lists what it does for each customer.
  it("says who is controller of each activity, names the interests of every activity on (f), and assesses each", () => {
    expect(CONTROLLER_ACTIVITIES.map((a) => a.id)).toEqual(["R6", "R8", "R10", "R11", "R12", "R13", "R14", "R15", "R16", "R17", "R18", "R19"]);
    expect(PROCESSOR_ACTIVITIES.map((a) => a.id)).toEqual(["R1", "R2", "R3", "R4", "R5", "R7", "R9", "R20", "R21"]);
    const lia = readFileSync("docs/compliance/legitimate-interest.md", "utf8");
    for (const a of ACTIVITIES.filter((x) => /\(f\)/.test(x.basis))) {
      expect(a.interests, a.id).toMatch(/\w{5,}/);
      const at = lia.indexOf(`<a id="${a.id.toLowerCase()}"></a>`);
      expect(at, `${a.id} has no assessment`).toBeGreaterThan(-1);
      const section = lia.slice(at, lia.indexOf('<a id="', at + 5) === -1 ? undefined : lia.indexOf('<a id="', at + 5));
      for (const step of ["Purpose test", "Necessity test", "Balancing test", "Outcome"]) expect(section, `${a.id}: ${step}`).toContain(step);
    }
    expect(lia).toContain("not legal advice");
  });

  it("holds Purser's controller record and the processor's Art. 30(2) record on gdpr.md as the code has them", () => {
    const page = readFileSync("docs/compliance/gdpr.md", "utf8");
    expect(blockOf(page, "controller-record")).toBe(controllerRecordMarkdown());
    expect(blockOf(page, "processor-record")).toBe(processorRecordMarkdown());
    expect(controllerRecordMarkdown()).toContain("Autoriteit Persoonsgegevens");
    expect(controllerRecordMarkdown()).not.toMatch(/@/);
    expect(processorRecordMarkdown()).toContain("None yet: no customer");
    // R11 sends questions to Anthropic in the United States: the record names the clauses in Anthropic's own terms, and that
    // the assessment is a draft (22 Dec 2026).
    expect(activityTransfers(ACTIVITIES.find((a) => a.id === "R11")!)).toMatch(/Anthropic \(US\): outside the EEA without adequacy; safeguard: EU standard contractual clauses .* the transfer assessment is a draft/);
    // A recipient in the United States under the Data Privacy Framework is outside the EEA too: never "kept in the EEA".
    expect(activityTransfers(ACTIVITIES.find((a) => a.id === "R17")!)).toMatch(/Cloudflare \(US\): outside the EEA with an adequacy decision/);
  });

  it("is on docs/compliance/gdpr.md as the code holds it, with the rights' routes Purser Cloud has", () => {
    const page = readFileSync("docs/compliance/gdpr.md", "utf8");
    expect(blockOf(page, "ropa")).toBe(ropaMarkdown());
    const cloud = ["cloud/src/app.ts", "cloud/src/securityAudit.ts", "cloud/src/apiSpec.ts"].map((f) => readFileSync(f, "utf8")).join("\n");
    for (const route of ["GET /v1/me", "POST /v1/users/{id}/erase", "POST /v1/offboarding", "POST /v1/export/staged", "GET /v1/export/csv/{format}/{kind}"]) {
      expect(page, route).toContain(route.split(" ")[1]!);
      expect(cloud, route).toContain(route);
    }
  });
});
