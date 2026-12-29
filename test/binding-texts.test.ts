// The texts a pilot company accepts with its agreement (docs/compliance/binding-texts.json; cloud/src/pilotAgreement.ts):
// one SHA-256 per text and version, worked out from the committed text. The refusals first: a text that changed under the
// same version number, a version nobody committed, a hash the caller brings.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AgreementBody, acceptedTexts, isDraftVersion } from "../cloud/src/pilotAgreement.js";
import { BINDING_KEYS, bindingTexts, LEGAL_DOCS, legalTermsStamp } from "../src/redesign/legal.js";

interface Text { doc: string; version: string; sha256: string }
const FILE = JSON.parse(readFileSync("docs/compliance/binding-texts.json", "utf8")) as { agreements: Record<string, Record<"en" | "nl", Text[]>> };
const read = (doc: string) => readFileSync(doc, "utf8");
/** What is wrong between the committed file and the texts as they are now, in words; empty when they agree. */
const drift = (from: (doc: string) => string = read): string[] => (["en", "nl"] as const).flatMap((language) => {
  const now = bindingTexts(language, from), was = FILE.agreements[now.version]?.[language];
  if (!was) return [`${language}: agreement ${now.version} is not in docs/compliance/binding-texts.json: add it, with ${JSON.stringify(now.texts)}`];
  return now.texts.filter((t) => !was.some((w) => w.doc === t.doc && w.version === t.version && w.sha256 === t.sha256))
    .map((t) => `${t.doc} changed under agreement ${now.version}: raise its version and the agreement's (in both languages) and add a new entry with ${t.sha256}; never edit an entry, a company may have signed it`);
});

describe("the committed hash of each binding text", () => {
  it("a text that changed under the same version number is caught, in either language and in each text", () => {
    for (const language of ["en", "nl"] as const) for (const key of BINDING_KEYS[language]) {
      const { doc, from } = LEGAL_DOCS.find((d) => d.key === key)!;
      const edited = (d: string) => (d === doc ? read(d).replace(`\n## ${from}\n`, `\n## ${from}\n\nOne more sentence.\n`) : read(d));
      expect(edited(doc), doc).not.toBe(read(doc));
      expect(drift(edited), doc).toEqual([expect.stringContaining(`${doc} changed under agreement`)]);
    }
  });

  it("a new version of the agreement that is not in the file is caught, and so is another text's new version under the old agreement", () => {
    const bump = (doc: string) => (d: string) => (d === doc ? read(d).replace(/\| The maintainer \| [^|]+ \|/, "| The maintainer | 9.9 |") : read(d));
    expect(drift(bump("docs/compliance/templates/pilot-agreement.md"))).toEqual([expect.stringMatching(/^en: agreement 9\.9 is not in/)]);
    expect(drift(bump("docs/compliance/templates/dpa.md"))).toEqual([expect.stringContaining("dpa.md changed under agreement")]);
  });

  it("the file is what the committed texts say today", () => {
    expect(drift()).toEqual([]);
  });

  it("version 0.2 stays the draft it was signed as: a final text has a new number, so that a company signs it", () => {
    for (const l of ["en", "nl"] as const) expect(isDraftVersion("0.2", l), l).toBe(true);
  });

  it("holds one hash per text and version, five texts in each language, and the same hash the site's terms stamp shows", () => {
    const seen = new Map<string, string>();
    for (const [version, both] of Object.entries(FILE.agreements)) {
      expect(version).toMatch(/^\d{1,3}\.\d{1,3}$/);
      expect(Object.keys(both).sort()).toEqual(["en", "nl"]);
      for (const texts of Object.values(both)) {
        expect(texts).toHaveLength(5);
        for (const t of texts) {
          expect(t.sha256).toMatch(/^[0-9a-f]{64}$/);
          const id = `${t.doc} ${t.version}`;
          expect(seen.get(id) ?? t.sha256, id).toBe(t.sha256);
          seen.set(id, t.sha256);
        }
      }
    }
    const site = legalTermsStamp().docs.map((d) => d.sha256);
    for (const h of site) expect([...seen.values()]).toContain(h);
  });
});

describe("what the gate stores", () => {
  const body = { version: "0.2", language: "nl", signed_on: "2026-11-02", signatory_name: "Test Signatory", signatory_role: "Director", leak_contact: { name: "Test Contact", email: "privacy@firm.example", phone: "+31 20 000 0000" }, confirmed: true };

  it("a hash or a list of texts given by the caller is refused, and so is a missing or unknown language", () => {
    expect(AgreementBody.safeParse(body).success).toBe(true);
    for (const extra of [{ sha256: "a".repeat(64) }, { texts: [] }, { texts_json: "[]" }]) {
      const r = AgreementBody.safeParse({ ...body, ...extra });
      expect(r.success).toBe(false);
      expect(r.error!.issues[0]!.code).toBe("unrecognized_keys");
    }
    for (const language of [undefined, "de", "", "NL"]) expect(AgreementBody.safeParse({ ...body, language }).success, String(language)).toBe(false);
  });

  it("a version whose text is not committed is refused, never recorded without a hash", () => {
    for (const v of ["1.0", "0.99", "00.2"]) expect(() => acceptedTexts(v, "en"), v).toThrow(expect.objectContaining({ status: 400, code: "agreement_version", message: expect.stringMatching(/0\.2.*nothing was recorded/) }));
  });

  it("each language gives its own texts", () => {
    const en = acceptedTexts("0.2", "en"), nl = acceptedTexts("0.2", "nl");
    expect(en).toEqual(FILE.agreements["0.2"]!.en);
    expect(nl).toEqual(FILE.agreements["0.2"]!.nl);
    expect(en.map((t) => t.doc)).toContain("docs/compliance/templates/dpa.md");
    expect(nl.map((t) => t.doc)).toContain("docs/compliance/templates/verwerkersovereenkomst.md");
  });
});
