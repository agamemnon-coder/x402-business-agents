// One real e-mail, as a mailbox handed it on and Cloudflare gave it to Purser, as a record without anything of a person in it: which
// lines the servers on the way really wrote, and whether they name the domain they speak for (src/lib/mailShape.ts says what is kept).
// The record is what the sender check was built on documentation for until now (src/lib/mailAuth.ts).
//
//   1. Purser Cloud, Settings, Company, "Connect your mailbox", "Save this mail": a file, which stays on your own computer
//   2. npx tsx scripts/mail-record.ts <the file> outlook            shows the record; read it
//   3. npx tsx scripts/mail-record.ts <the file> outlook --write    adds it to docs/evidence/redirected-mail.json
//
// It reads one file and writes one file; no network. The e-mail itself never goes into the repository.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { mailShape, type MailShape } from "../src/lib/mailShape.js";

export const MAIL_RECORD = "docs/evidence/redirected-mail.json", THROUGH = ["outlook", "microsoft365", "gmail", "icloud", "direct"] as const;
export type Through = (typeof THROUGH)[number];
export interface MailRecord { what: string; mails: ({ through: Through; recorded: string } & MailShape)[] }
const WHAT = "Header shapes of real e-mails that reached a Purser address at Cloudflare, redacted by scripts/mail-record.ts. d1, d2: domains; a1, a2: mailboxes; *: anything that is not a word of a standard.";

/** The record with this mail's shape in it. The same shape from the same mailbox is there once. */
export function withMail(record: MailRecord | null, through: Through, raw: Uint8Array, day: string): MailRecord {
  const shape = mailShape(raw), all = record?.mails ?? [];
  if (!shape.asked.cloudflare.length) throw new Error("no line of Cloudflare's own is in this mail: save it from Purser, not from the mailbox");
  const same = all.some((m) => m.through === through && JSON.stringify(m.fields) === JSON.stringify(shape.fields));
  return { what: WHAT, mails: same ? all : [...all, { through, recorded: day, ...shape }] };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [file, through, write] = process.argv.slice(2);
  if (!file || !THROUGH.includes(through as Through)) { console.error(`npx tsx scripts/mail-record.ts <mail.eml> ${THROUGH.join("|")} [--write]`); process.exit(1); }
  const had = existsSync(MAIL_RECORD) ? JSON.parse(readFileSync(MAIL_RECORD, "utf8")) as MailRecord : null, next = withMail(had, through as Through, new Uint8Array(readFileSync(file)), new Date().toISOString().slice(0, 10));
  const mine = next.mails.at(-1)!;
  for (const f of mine.fields) console.log(`${f.name}: ${f.shape}`);
  console.log(`and ${mine.other} other fields, not kept.\n`, JSON.stringify({ purser: mine.purser, asked: mine.asked }, null, 2));
  if (write === "--write") { writeFileSync(MAIL_RECORD, `${JSON.stringify(next, null, 2)}\n`); console.log(`written to ${MAIL_RECORD}`); } else console.log("Nothing was written. Read it, then give the same command with --write.");
}
