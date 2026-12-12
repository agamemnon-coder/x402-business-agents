// npm run cloud:drift [-- --secrets <file.json>]: the live Workers (purser-try, kit11) against their wrangler configs
// (src/ops/cloudDrift.ts, P10-005). Needs CLOUDFLARE_API_TOKEN (Workers Scripts: Read) and CLOUDFLARE_ACCOUNT_ID; the
// token goes to api.cloudflare.com only and is never printed. --secrets names, per Worker, the secrets it should hold
// ({ "purser-try": ["SESSION_SECRET", ...] }); without it secrets are not compared. Exits 1 on any drift, 2 when it
// cannot read. Read only: it changes nothing. Run it on a schedule from the owner's machine or a workflow with the token.
import { readFileSync } from "node:fs";
import { z } from "zod";
import { checkCloudDrift, expectationOf, parseJsonc } from "../src/ops/cloudDrift.js";

const CONFIGS = ["cloud/wrangler.try.jsonc", "worker/wrangler.jsonc"];
const args = process.argv.slice(2).filter((a) => a !== "--");
const at = args.indexOf("--secrets");
const secrets = at >= 0 ? z.record(z.string().regex(/^[a-z0-9-]{1,63}$/), z.array(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/)).max(64)).parse(JSON.parse(readFileSync(args[at + 1] ?? "", "utf8"))) : null;
const token = process.env.CLOUDFLARE_API_TOKEN ?? "", account = process.env.CLOUDFLARE_ACCOUNT_ID ?? "";
if (!token || !account) {
  console.error("cloud:drift needs CLOUDFLARE_API_TOKEN (Workers Scripts: Read) and CLOUDFLARE_ACCOUNT_ID");
  process.exit(2);
}
const workers = CONFIGS.map((f) => {
  const config = parseJsonc(readFileSync(f, "utf8")) as Record<string, unknown>;
  return expectationOf(config, secrets ? (secrets[String(config.name)] ?? []) : null);
});
try {
  const drift = await checkCloudDrift({ token, account, workers });
  for (const d of drift) console.log(`drift: ${d}`);
  console.log(drift.length ? `${drift.length} difference(s) between the live Workers and the repository` : `no drift: ${workers.map((w) => w.name).join(" and ")} run what the repository says`);
  process.exit(drift.length ? 1 : 0);
} catch (e) {
  console.error(`cloud:drift could not read the live settings: ${(e as Error).message}`);
  process.exit(2);
}
