// purser-llm (src/llm.ts): the local model's two helpers, run by systemd as the purser-llm user.
//   fetch <id>    download the pinned weights into /var/lib/purser-llm/models (purser-llm-fetch@<id>.service, which
//                 only purser-gated starts, after the owner's PIN and key); kept only if size and SHA-256 match
//   verify <id>   check them again (purser-llm@<id>.service's ExecStartPre): a changed byte and the model does not start
import { mkdirSync } from "node:fs";
import { byId, fetchModel, verifyModel } from "../src/llm.js";

const DIR = "/var/lib/purser-llm/models";
const [cmd, id] = process.argv.slice(2);
const m = byId(id ?? "");
if (cmd === "fetch") {
  mkdirSync(DIR, { recursive: true, mode: 0o755 });
  if (await verifyModel(m, DIR)) { console.log(`${m.name}: already here, and it matches the pinned SHA-256`); process.exit(0); }
  console.log(`${m.name}: fetching ${(m.size / 1e9).toFixed(1)} GB from Hugging Face (${m.repo} at ${m.commit.slice(0, 12)})`);
  await fetchModel(m, DIR);
  console.log(`${m.name}: kept; SHA-256 ${m.sha256} matches`);
} else if (cmd === "verify") {
  if (!(await verifyModel(m, DIR))) { console.error(`${m.name}: the weights on disk are not the pinned ones (or not there): refusing to start`); process.exit(1); }
  console.log(`${m.name}: SHA-256 matches; starting`);
} else { console.error("usage: purser-llm fetch|verify <qwen3-4b|qwen3-8b|qwen3-14b|qwen3-30b-a3b>"); process.exit(2); }
