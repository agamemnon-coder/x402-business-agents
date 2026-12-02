// npm run audit:erase -- (--blob <sha256> | --key <kind>:<id>) --by <who asked> --reason <why>
// Erases free text kept beside the audit chain (GDPR Art. 17; docs/privacy/crypto-shredding.md): one sealed blob by the
// SHA-256 its row carries, or every blob sealed under a subject's key. The key and the blobs are deleted and the erasure
// is appended to the chain, naming the hashes only. No chain row changes: `npm run verify-log` still verifies the chain
// and reports each erased blob as erased. Rows written before 2 December carry their text on the chain and cannot be
// erased this way (they are kept or deleted whole, docs/compliance/retention.md).

import { eraseAuditText } from "../audit/erasable.js";
import { openDb } from "../db/open.js";

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const blob = opt("--blob"), key = opt("--key"), by = opt("--by"), reason = opt("--reason");
if ((blob ? 1 : 0) + (key ? 1 : 0) !== 1 || !by || !reason) {
  console.error("usage: npm run audit:erase -- (--blob <sha256> | --key <kind>:<id>) --by <who asked> --reason <why>");
  process.exit(2);
}
try {
  const r = eraseAuditText(openDb(), blob ? { blob } : { key: key! }, { by, reason });
  console.log(`erased ${r.refs.length} text${r.refs.length === 1 ? "" : "s"} kept beside the audit chain; the erasure is row ${r.seq}`);
  for (const ref of r.refs) console.log(`  ${ref}`);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
