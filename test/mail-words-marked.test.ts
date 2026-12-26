// The accounts an e-mail writes, on a ledger whose accounts are marked (src/db/accountMark.ts): kept as marks, never as a
// hash that can be tried back to the number, and compared as marks. Another account still holds the bill; its own does not.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { comparedSha } from "../src/ap/checks.js";
import { quarantineFile } from "../src/ap/fileQuarantine.js";
import { ingestDocument, recheck, type InboxDeps } from "../src/ap/inbox.js";
import { apInvoice } from "../src/ap/store.js";
import { accountMark } from "../src/db/accountMark.js";
import { openDb, type DB } from "../src/db/open.js";
import { ibanSha } from "../src/lib/ibanSha.js";
import { EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { marked } from "./support/markedLedger.js";
import { parserOnly } from "./support/supplierWorld.js";

const OWN = "DE89 3704 0044 0532 0130 00", OTHER = "DE44 5001 0517 5407 3249 31", NOW = new Date("2026-11-04T10:00:00Z");
const sha = (iban: string) => ibanSha(iban.replaceAll(" ", ""));
let dir: string, db: DB, deps: InboxDeps, pdf: Buffer;
beforeEach(async () => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "mail-marked-"));
  db = openDb(":memory:");
  const awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  deps = { dir, reader: parserOnly, now: () => NOW };
  pdf = await pdfOf(EN);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const byMail = async (words: string) => { await ingestDocument(db, deps, { bytes: emlWith(pdf, "invoice.pdf", words), filename: "mail.eml", mime: "message/rfc822", source: "email" }); return apInvoice(db, "AP-0001")!; };
const review = () => apInvoice(db, "AP-0001")!.findings.filter((f) => f.level === "review").map((f) => f.code);
const kept = () => (db.prepare("SELECT meta_json AS m FROM ap_documents").get() as { m: string }).m;

describe("a mail's accounts on a marked ledger", () => {
  it("another account holds the bill, on every check; neither the number nor its plain hash is kept", async () => {
    marked(db);
    expect((await byMail(`Our account for this bill is ${OTHER}.`)).status).toBe("needs_review");
    expect(review()).toEqual(["bank_change_language"]);
    await recheck(db, deps, ["AP-0001"]);
    expect(review()).toEqual(["bank_change_language"]);
    expect(kept()).toContain("4931");
    expect(kept()).not.toContain(OTHER.replaceAll(" ", ""));
    expect(kept()).not.toContain(sha(OTHER));
  });

  it("the bill's own account in the mail holds nothing, also in one that came before the ledger was marked", async () => {
    expect((await byMail(`Kind regards, IBAN ${OWN}`)).status).toBe("ready");
    marked(db);
    await recheck(db, deps, ["AP-0001"]);
    expect(apInvoice(db, "AP-0001")!.status).toBe("ready");
    // The same bill again, in a mail that names another account: back to a person.
    await byMail(`Our account for this bill is ${OTHER}.`);
    expect(apInvoice(db, "AP-0001")!.status).toBe("needs_review");
    expect(review()).toEqual(["bank_change_language"]);
  });

  it("one kept before the ledger was marked is converted with it: no plain hash is left, and it still holds the bill", async () => {
    await byMail(`Our account for this bill is ${OTHER}.`);
    expect(kept()).toContain(sha(OTHER));
    // A refused file waits apart with what its mail said, and one record that is no JSON stays as it is.
    quarantineFile(db, dir, { bytes: Buffer.from("x"), filename: "x.pdf", source: "email", finding: "test", carry: { mail: { warning: { accounts: [{ last4: "4931", sha256: sha(OTHER) }] }, words: "" } as never } }, NOW);
    db.prepare("INSERT INTO ap_documents (sha256, filename, mime, bytes, path, source, meta_json, text_chars, received_at) VALUES ('odd', 'odd.pdf', 'application/pdf', 1, 'odd', 'email', '{mail_warning', 0, '2026-11-04')").run();
    const carried = () => (db.prepare("SELECT carry_json AS c FROM ap_file_quarantine").get() as { c: string }).c;
    expect(carried()).toContain(sha(OTHER));
    marked(db);
    const rows = (db.prepare("SELECT meta_json AS m FROM ap_documents").all() as { m: string }[]).map((r) => r.m);
    expect(rows).toContain("{mail_warning");
    for (const text of [...rows, carried()]) expect(text).not.toContain(sha(OTHER));
    expect(JSON.parse(carried()).mail.warning.accounts).toEqual([{ last4: "4931", sha256: accountMark(db, sha(OTHER)) }]);
    await recheck(db, deps, ["AP-0001"]);
    expect(apInvoice(db, "AP-0001")!.status).toBe("needs_review");
    expect(review()).toEqual(["bank_change_language"]);
  });

  it("what a company's own bill was compared with changes when a mail warns of it, so its last check no longer stands", async () => {
    const inv = await byMail("Please find our invoice attached."), before = comparedSha(db, inv, NOW);
    await byMail(`Our account for this bill is ${OTHER}.`);
    expect(comparedSha(db, apInvoice(db, "AP-0001")!, NOW)).not.toBe(before);
  });
});

describe("an Office file in a mail", () => {
  it("is named for a person among what was not filed, and kept apart, never read", async () => {
    const { parseEml } = await import("../src/lib/eml.js"), zip = Buffer.concat([Buffer.from([0x50, 0x4b, 5, 6]), Buffer.alloc(18)]);
    const mail = parseEml(emlWith(zip, "invoice.pdf", "See attached."));
    expect(mail.attachments).toEqual([]);
    expect(mail.closed.map((x) => [x.filename, x.format])).toEqual([["invoice.pdf", "archive"]]);
    expect(mail.other).toEqual(["invoice.pdf"]);
  });
});
