// The card for a call about a held bill (cloud/src/consoleBillCall.ts), by the console's own script: it says it is a
// note, it never offers to pay, only an owner adds a number, and an earlier "that is not ours" stands above it.
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { BILL_CALL_WORDS } from "../cloud/src/consoleBillCall.js";
import { textOf, type FakeElement } from "./support/fakeDom.js";
import { runPage } from "./support/pageScript.js";

const ORIGIN = "https://app.example";
const page = <F>(expose: string, lang: "en" | "nl") => runPage<F>(consolePage("n", { origin: ORIGIN, rpId: "app.example", engine: true } as never), expose, { origin: ORIGIN, meta: "purser-cloud", stored: { "purser.cloud.language": lang, "purser.cloud.session": JSON.stringify({ token: "test", exp: Date.now() + 3_600_000 }) } });
const bill = (o: object = {}) => ({ invoice_id: "AP-0001", invoice_no: "ZV-1", vendor: "Bakker B.V.", account_last4: "4300", contacts: [], notes: [], denied: null, ...o });
const phone = { contact_id: "K-0001", kind: "phone", value: "+31 113 555 0142", source: "contract", source_ref: null, added_at: "2026-11-01T10:00:00Z" };

describe("the card of a call about a held bill", () => {
  it("both languages say the same things", () => {
    expect(Object.keys(BILL_CALL_WORDS.nl)).toEqual(Object.keys(BILL_CALL_WORDS.en));
  });

  it("with a number on file: three answers, one signature, and in words that it pays nothing and is called again later", () => {
    const card = page<(b: object, o: object) => FakeElement>("billCallCard", "nl")(bill({ contacts: [phone], notes: [{ outcome: "NO_ANSWER", recorded_at: "2026-12-01T10:00:00Z", person: "Anna", stands: false }] }), { owner: false, key: true });
    const text = textOf(card), all = card.descendants();
    expect(all.filter((e) => e.tagName === "button")).toHaveLength(1);
    expect(all.filter((e) => e.tagName === "input")).toHaveLength(4);
    for (const x of ["eindigt op 4300", "+31 113 555 0142", "Dit is een notitie. Purser betaalt hier niets mee", "Bel dan nog een keer: dat telt als nieuwe controle", "klopt niet meer"]) expect(text).toContain(x);
  });

  it("without a number: an owner adds one with its place, anyone else reads that an owner does; nobody can note a call", () => {
    const draw = page<(b: object, o: object) => FakeElement>("billCallCard", "nl");
    const owner = draw(bill(), { owner: true }), clerk = draw(bill(), { owner: false });
    expect(owner.descendants().filter((e) => e.tagName === "button").map((b) => textOf(b))).toEqual(["Voeg dit nummer toe"]);
    expect(clerk.descendants().filter((e) => e.tagName === "button")).toHaveLength(0);
    expect(textOf(clerk)).toContain("Een eigenaar kan er hier een toevoegen");
  });

  it("someone who never signed here sets up Face ID first, or reads who can call; the note itself is not offered yet", () => {
    const draw = page<(b: object, o: object) => FakeElement>("billCallCard", "nl"), b = bill({ contacts: [phone] });
    const may = draw(b, { owner: true, key: false, may: true }), clerk = draw(b, { owner: false, key: false, may: false });
    expect(may.descendants().filter((e) => e.tagName === "button").map((x) => textOf(x))).toEqual(["Stel Face ID in voor tekenen"]);
    expect(clerk.descendants().filter((e) => e.tagName === "button")).toHaveLength(0);
    expect(textOf(clerk)).toContain("Vraag een eigenaar of de CFO");
  });

  it("an earlier no is told with who, when and on which bill", () => {
    const draw = page<(d: object | null, here: string) => FakeElement | null>("billDenied", "nl");
    expect(draw(null, "AP-0002")).toBeNull();
    const n = draw({ vendor: "Bakker B.V.", at: "2027-01-12T10:00:00Z", invoice_id: "AP-0001" }, "AP-0002")!;
    expect(textOf(n)).toMatch(/Bakker B\.V\. zei op 12 jan(uari)? 2027: dit is niet ons rekeningnummer\. Open AP-0001/);
    expect(textOf(draw({ vendor: "Bakker B.V.", at: "2027-01-12T10:00:00Z", invoice_id: "AP-0001" }, "AP-0001")!)).not.toContain("Open");
  });

  it("who noted it stands in the warning; another supplier's no reads differently; only an owner who can sign sees the way to withdraw", () => {
    const draw = page<(d: object | null, here: string, o?: object) => FakeElement>("billDenied", "nl"), d = { note_id: "BC-0001", vendor: "Bakker B.V.", at: "2027-01-12T10:00:00Z", invoice_id: "AP-0001", person: "Anna" };
    const own = draw(d, "AP-0001", { vendor: "Bakker B.V." }), other = draw(d, "AP-0002", { vendor: "Molen B.V.", owner: true });
    expect(textOf(own)).toContain("Bakker B.V. zei op");
    expect(textOf(own)).toContain("Genoteerd door Anna");
    expect(own.descendants().filter((e) => e.tagName === "button")).toHaveLength(0);
    expect(textOf(other)).toContain("Een andere leverancier, Bakker B.V., is op");
    expect(other.descendants().filter((e) => e.tagName === "button").map((b) => textOf(b))).toEqual(["Trek het in met Face ID"]);
    const gone = draw({ ...d, withdrawn: { at: "2027-01-13T10:00:00Z", person: "Olga" } }, "AP-0001", { vendor: "Bakker B.V.", owner: true });
    expect(textOf(gone)).toMatch(/Genoteerd door Anna\. Ingetrokken op 13 jan(uari)? 2027 door Olga/);
    expect(gone.descendants().filter((e) => e.tagName === "button")).toHaveLength(0);
  });

  it("a note about an erased contact says that, not that its signature fails; a withdrawn one shows both", () => {
    const n = { outcome: "NOT_THEIRS", recorded_at: "2026-12-01T10:00:00Z", person: "Anna", stands: false, contact_erased: true, withdrawn: { at: "2026-12-02T10:00:00Z", person: "Olga", stands: true } };
    const text = textOf(page<(b: object, o: object) => FakeElement>("billCallCard", "nl")(bill({ contacts: [phone], notes: [n] }), { key: true }));
    expect(text).toContain("Het contact is gewist");
    expect(text).not.toContain("klopt niet meer");
    expect(text).toMatch(/Ingetrokken op 2 dec(ember)? 2026 door Olga/);
  });
});
