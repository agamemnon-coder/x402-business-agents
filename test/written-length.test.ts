// A text is as long as it is once written out (1 Jan 2027; src/lib/marks.ts): one sign can stand for eighteen letters, and the
// checks read those. Every bound counts them, for a document and for a mail. Measured in processor time, against ordinary text
// of the length the bound allows, so that a slow machine changes nothing.
import { describe, expect, it } from "vitest";
import { mailSays, type MailSays } from "../src/ap/inbox.js";
import { mailWarning } from "../src/ap/mailWords.js";
import { pastBounds, TEXT_MAX } from "../src/ap/textBounds.js";
import { writtenLength, writtenOut } from "../src/lib/marks.js";

const ms = (f: () => unknown): number => { const a = process.cpuUsage(); f(); const b = process.cpuUsage(a); return (b.user + b.system) / 1000; };
const best = (f: () => unknown): number => Math.min(ms(f), ms(f));
const ONE = "\uFDFA";

describe("how long a text is", () => {
  it("as written out; ordinary words in any script are as long as they look", () => {
    expect([ONE.normalize("NFKC").length, writtenLength(ONE), writtenLength("\uFB03"), writtenLength("\u{1D400}")]).toEqual([18, 18, 3, 2]);
    for (const s of ["Café Zoë, Łódź", "λογαριασμός", "счёт", "صلى الله", "請求書 ¥1,200", "😀 ok"]) { expect(writtenLength(s), s).toBe(s.length); expect(writtenOut(s, 1_000), s).toEqual({ text: s, cut: false }); }
  });
  it("cut at the bound and said so; a sign is never cut in two", () => {
    expect(writtenOut(`ab${ONE}c`, 100)).toEqual({ text: `ab${ONE.normalize("NFKC")}c`, cut: false });
    expect(writtenOut(`ab${ONE}c`, 19)).toEqual({ text: "ab", cut: true });
    expect(writtenOut("\u{1D400}\u{1D400}", 3)).toEqual({ text: "\u{1D400}", cut: true });
  });
});

describe("the bounds", () => {
  it("a document that is too long once written out is not read, and a person types it; the words for one that is too long as it stands are as they were", () => {
    const lines = (n: number) => `${ONE.repeat(1_000)}\n`.repeat(n);
    expect(pastBounds(lines(5))).toBeNull();
    expect(pastBounds(lines(6))).toMatch(/written out/);
    expect(pastBounds("word ".repeat(TEXT_MAX / 5) + "a")).toBe(`${TEXT_MAX + 1} characters, more than ${TEXT_MAX}`);
  });
  it("a mail holds its bill when it is, and an account and a line in what was read are found all the same", () => {
    expect(mailWarning(ONE.repeat(100_000))).toMatchObject({ long: true });
    expect(mailWarning(`Our bank account has changed. New IBAN: DE89 3704 0044 0532 0130 00\n${ONE.repeat(100_000)}`)).toMatchObject({ long: true, bank: expect.any(String), accounts: [{ last4: "3000" }] });
    expect(mailWarning(`Hello ${ONE}, please find our invoice attached.`)).toBeNull();
  });
  it("costs no more than ordinary text of the allowed length", () => {
    const usual = "λογαριασμός ".repeat(16_000), limit = 3 * best(() => mailWarning(usual)) + 200;
    for (const t of [ONE.repeat(100_000), `${ONE} `.repeat(50_000), "\u3316".repeat(100_000), "\uFB03".repeat(100_000)]) expect(best(() => mailWarning(t)), t.slice(0, 2)).toBeLessThan(limit);
    const all = 3 * best(() => mailSays("a@b.example", "Invoice", usual)) + 400; let said: MailSays | null = null;
    expect(best(() => { said = mailSays("a@b.example", "Invoice", ONE.repeat(200_000)); })).toBeLessThan(all);
    expect(said!.warning).toMatchObject({ long: true });
  }, 60_000);
});
