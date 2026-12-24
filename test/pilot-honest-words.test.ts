// Words of the pilot walk (24 Dec 2026, points 10 to 12, 14 and 22 to 25), by the console's own script: a time on the
// reader's own clock, who acts next on a payment, and a pilot's test money never called an Airwallex transfer.
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { CHARTS_JS } from "../cloud/src/consoleCharts.js";
import { SIGNIN_WORDS } from "../cloud/src/consoleSignIn.js";
import { I18N_JS, MESSAGES } from "../src/ui/i18n.js";
import type { FakeElement } from "./support/fakeDom.js";
import { runPage } from "./support/pageScript.js";
import { textOf } from "./support/fakeDom.js";

const zone = process.env.TZ;
afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
const ORIGIN = "https://app.example";

describe("a moment on the page", () => {
  it("is on the reader's own clock, its day too, and never says UTC", () => {
    process.env.TZ = "Europe/Amsterdam";
    const { stamp } = runInNewContext(`const L=${JSON.stringify({ lang: "nl", m: MESSAGES.nl })};${I18N_JS};({stamp})`, { Date }) as { stamp(iso: string): string };
    expect(stamp("2027-01-08T08:10:00Z")).toBe("8 jan 2027, 09:10");
    expect(stamp("2027-01-08T23:30:00Z")).toBe("9 jan 2027, 00:30");
    expect(stamp("2027-07-01T08:10:00Z")).toBe("1 jul 2027, 10:10");
    expect(stamp("nothing")).toBe("");
  });
});

describe("a payment that is somebody else's to move on", () => {
  const card = (lang: "en" | "nl", o: object, inv: object = {}) => {
    const stored = { "purser.cloud.language": lang, "purser.cloud.session": JSON.stringify({ token: "test", exp: Date.now() + 3_600_000 }) };
    const payCard = runPage<(x: object) => FakeElement>(consolePage("n", { origin: ORIGIN, rpId: "app.example", engine: true } as never), "payCard", { origin: ORIGIN, meta: "purser-cloud", stored });
    const box = payCard({ inv: { id: "AP-1", status: "ready", payable: true, currency: "EUR", total: "2400.00", findings: [], ...inv }, eng: { my_passkeys: [] }, write: false, approve: false, moved: () => undefined, ...o });
    return { text: textOf(box), buttons: box.descendants().filter((e) => e.tagName === "button").length };
  };
  it("the CFO reads that an owner sends it first; anyone else that an owner sends it to the CFO", () => {
    const cfo = card("nl", { approve: true });
    expect(cfo).toMatchObject({ buttons: 0, text: expect.stringContaining("een eigenaar stuurt deze eerst naar jou") });
    expect(card("nl", {}).text).toContain("Een eigenaar stuurt deze naar de CFO");
    expect(card("en", { approve: true }).text).toContain("an owner sends this one to you first");
    expect(card("nl", { write: true }).text).not.toContain("Een eigenaar stuurt");
  });
  it("an owner whose CFO is away reads that a second CFO can sign; nobody else is sent to People", () => {
    const p = { id: "P-1", kind: "invoice_payment", status: "PENDING_APPROVAL", terms_sha256: "a".repeat(64), facts: [["Bedrag", "EUR 2,400.00"], ["Aan", "X B.V."]] };
    const inv = { status: "waiting_cfo", proposal: p };
    expect(card("nl", { write: true, owner: true }, inv).text).toContain("Een tweede CFO kan ook tekenen");
    expect(card("nl", {}, inv).text).not.toContain("tweede CFO");
  });
});

it("a passkey that failed on the way in: the line under it names the invitation link", () => {
  expect(SIGNIN_WORDS.nl.pk_first).toMatch(/uitnodiging/);
  expect(SIGNIN_WORDS.en.pk_first).toMatch(/invitation/);
});

it("a pilot company's transfers are called test money, any other company's by their rail", () => {
  const rail = (ME: unknown) => (runInNewContext(`const L=${JSON.stringify({ lang: "nl", m: MESSAGES.nl })};${I18N_JS};${/^const railWords=.*$/m.exec(CHARTS_JS)![0]};({railWords})`, { ME }) as { railWords(r: string): string }).railWords("airwallex_transfer");
  expect(rail({ sandbox: { on: true } })).toBe("Overboekingen met testgeld");
  expect(rail({ sandbox: null })).toBe("Airwallex-overboeking");
});
