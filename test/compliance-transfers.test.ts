// GDPR Chapter V per provider (30 Nov, compliance review item 5): a transfer is a recipient OUTSIDE the EEA in a
// country WITHOUT an adequacy decision, not "anything in the United States". Each provider of the register carries its
// contracting entity, that entity's country, where the data is processed, the day its Data Privacy Framework listing was
// checked (or "not checked") and the mechanism in place; nothing is claimed that the register does not record, and a
// United States recipient counts as adequate only once its DPF listing is checked and found.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { transfers } from "../src/compliance/gdpr.js";
import { transferClass } from "../src/compliance/templates.js";
import { transferGaps } from "../src/compliance/transferRecord.js";
import { ADEQUATE, chapterV, EEA, loadRegister, registerMarkdown, type Provider } from "../src/compliance/thirdParties.js";

/** The providers whose own terms a person read (22 Dec 2026), and the two whose terms software read on the owner's instruction, each on its own day. */
const DAY: Record<string, string> = { "microsoft-azure": "2027-01-01", "azure-content-safety": "2026-12-30" };
const BY_A_PERSON = ["anthropic", "cloudflare", "resend", "twilio"], BY_SOFTWARE = ["azure-content-safety", "microsoft-azure"], RECORDED = [...BY_A_PERSON, ...BY_SOFTWARE];
const base = loadRegister().providers.find((p) => p.id === "anthropic")!;
const with_ = (t: Partial<NonNullable<Provider["transfer"]>>): Provider => ({ ...base, transfer: { ...base.transfer!, ...t } });

describe("who read a recorded row", () => {
  const rows = loadRegister().providers, of = (id: string) => rows.find((p) => p.id === id)!.transfer!;
  it("each says it, a person or software; a row that says neither, or only half of it, is not recorded", () => {
    expect(rows.filter((p) => p.transfer?.read_by === "a person").map((p) => p.id).sort()).toEqual(BY_A_PERSON);
    expect(rows.filter((p) => p.transfer?.read_by && p.transfer.read_by !== "a person").map((p) => [p.id, p.transfer!.read_by])).toEqual(BY_SOFTWARE.map((id) => [id, `software, on the owner's instruction, who accepted the open points on ${DAY[id]}`]));
    for (const id of RECORDED) {
      const { read_by: _, ...none } = of(id);
      expect(transferGaps(none), id).toEqual(["who read it"]);
      for (const x of ["", "software", "somebody", "a person, or software", "software, on the owner's instruction"]) expect(transferGaps({ ...none, read_by: x }), `${id}: ${x}`).toEqual(["who read it"]);
    }
  });
  it("the page says it at the row, and says of no row that a person read it when software did", () => {
    const md = registerMarkdown(), at = (name: string) => md.split("### Where each recorded row was read")[1]!.split("\n").find((l) => l.startsWith(`| **${name}`))!;
    expect(md).not.toContain("Recorded means that a person read it");
    expect(md).toContain("Where that is software, no person read those pages");
    expect(at("Microsoft (Azure AI Content Safety)")).toContain("| **software, on the owner's instruction, who accepted the open points on 2026-12-30** |");
    for (const id of BY_A_PERSON) expect(at(rows.find((p) => p.id === id)!.name), id).toContain("| a person |");
    // What stays open is on the row, the company on the invoice first.
    expect(at("Microsoft (Azure AI Content Safety)")).toContain("nobody looked at one");
  });
});

describe("Chapter V: outside the EEA and not adequate", () => {
  it("every provider records its contracting entity, its country, where data is processed, the DPF check and the mechanism", () => {
    for (const p of loadRegister().providers) {
      const t = p.transfer!;
      expect(t, p.id).toBeDefined();
      for (const k of ["contracting_entity", "entity_country", "data_country", "dpf_checked", "mechanism"] as const) expect(typeof t[k], `${p.id}.${k}`).toBe("string");
      expect(t.dpf_checked, p.id).toMatch(/^(not checked|\d{4}-\d{2}-\d{2}: (listed|not listed))$/);
      // Nothing is claimed the repository does not record: a DPF check and a mechanism come with the pages they were read
      // from, the day, and what those pages could not show; every other provider has neither.
      if (RECORDED.includes(p.id)) {
        expect(transferGaps(t), p.id).toEqual([]);
        expect(t.dpf_checked.slice(0, 10), p.id).toBe(t.checked);
        expect(t.not_verified!.length, p.id).toBeGreaterThan(0);
        expect(t.mechanism, p.id).not.toMatch(/compliant|approved|lawful/i);
      } else {
        expect(t.dpf_checked, p.id).toBe("not checked");
        expect(t.mechanism, p.id).toBe("none recorded");
      }
    }
  });

  it("is not a transfer inside the EEA, is adequate in an adequate country, and needs a mechanism elsewhere", () => {
    expect(EEA).toContain("NL"); expect(EEA).toContain("NO"); expect(EEA).not.toContain("CH");
    expect(ADEQUATE).toEqual(expect.arrayContaining(["CH", "GB", "JP", "CA", "KR"]));
    expect(ADEQUATE).not.toContain("US");
    expect(chapterV(with_({ data_country: "DE", entity_country: "IE" }))).toBe("eea");
    expect(chapterV(with_({ data_country: "CH", entity_country: "CH" }))).toBe("adequate");
    expect(chapterV(with_({ data_country: "IN", entity_country: "IN" }))).toBe("third-country");
    expect(chapterV(with_({ data_country: "public chain" }))).toBe("public-chain");
    expect(chapterV(with_({ data_country: "not recorded" }))).toBe("not-recorded");
    // Data in the EEA but an entity elsewhere: access from there is still a transfer, so the entity's country counts.
    expect(chapterV(with_({ data_country: "DE", entity_country: "US" }))).toBe("third-country");
    expect(chapterV(with_({ data_country: "DE", entity_country: "not recorded" }))).toBe("not-recorded");
  });

  it("counts the United States as adequate only for a recipient whose DPF listing was checked and found", () => {
    expect(chapterV(with_({ data_country: "US", dpf_checked: "not checked" }))).toBe("third-country");
    expect(chapterV(with_({ data_country: "US", dpf_checked: "2026-11-30: not listed" }))).toBe("third-country");
    expect(chapterV(with_({ data_country: "US", entity_country: "US", dpf_checked: "2026-11-30: listed" }))).toBe("adequate");
  });

  it("flags exactly the recipients the register places outside the EEA without adequacy, and the templates agree", () => {
    const flagged = transfers().filter((t) => t.third_country).map((t) => t.id).sort();
    expect(flagged).toEqual(["anthropic"]);
    for (const p of loadRegister().providers) expect(transferClass(p) === "third-country", p.id).toBe(flagged.includes(p.id));
    expect(readFileSync("src/compliance/gdpr.ts", "utf8")).not.toMatch(/third_country: \/United States\//);
  });

  it("has a transfer impact assessment template, not legal advice, with the steps the EDPB recommends", () => {
    const f = "docs/compliance/templates/tia.md";
    expect(existsSync(f)).toBe(true);
    const md = readFileSync(f, "utf8");
    expect(md).toContain("Template, not legal advice; not reviewed by counsel.");
    for (const step of ["Step 1", "Step 2", "Step 3", "Step 4", "Step 5", "Step 6"]) expect(md, step).toContain(step);
    expect(md).toContain("third-parties.json");
    // The first one filled in: a draft, for a lawyer to read, with every step; it concludes nothing.
    const draft = readFileSync("docs/compliance/templates/tia-anthropic.md", "utf8");
    expect(draft).toContain("Draft, not legal advice; no lawyer has read it.");
    for (const step of ["Step 1", "Step 2", "Step 3", "Step 4", "Step 5", "Step 6"]) expect(draft, step).toContain(step);
    expect(draft).toContain("Not signed off");
    expect(draft).not.toMatch(/\bcompliant\b|\bapproved\b/i);
    expect(md).toContain("tia-anthropic.md");
  });
});
