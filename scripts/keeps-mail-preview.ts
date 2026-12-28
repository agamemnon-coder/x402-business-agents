// The six mails as pages and as plain text, with made-up words, to look at (npx tsx scripts/keeps-mail-preview.ts <folder>). Sends nothing.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { keepMail } from "../cloud/src/keepsMail.js";
import { MAIL_SAMPLES } from "../test/support/keepsFirms.js";

const out = process.argv[2];
if (!out) throw new Error("say where the files go: npx tsx scripts/keeps-mail-preview.ts <folder>");
mkdirSync(out, { recursive: true });
for (const m of MAIL_SAMPLES) for (const lang of ["en", "nl"] as const) { const x = keepMail(m, lang); writeFileSync(join(out, `${m.kind}-${lang}.html`), x.html); writeFileSync(join(out, `${m.kind}-${lang}.txt`), `${x.subject}\n\n${x.text}\n`); }
