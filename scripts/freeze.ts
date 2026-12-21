// The platform freeze from a terminal (cloud/src/platformFreeze.ts, src/lib/platformFreeze.ts): one command that stops
// every write of Purser Cloud and every bank call of kit11's gateways, or lifts both.
//
//   PURSER_CLOUD=https://cloud.example PURSER_ADMIN_SESSION=pas.… PURSER_ADMIN_STEP_UP=pau.… \
//     npx tsx scripts/freeze.ts on "reason in a few words"
//   … npx tsx scripts/freeze.ts off "incident closed"
//
// The admin session and step-up come from the admin's own passkey sign-in (POST /v1/admin/signin): the freeze needs a
// fresh step-up in every deployment. kit11's switch is its Worker secret PLATFORM_FREEZE, set here with wrangler
// (worker/wrangler.jsonc). It may only stop: it approves, releases and pays nothing. Nothing secret is printed.
import { execFileSync } from "node:child_process";

export interface FreezePlan { on: boolean; reason: string; cloud: { url: string; body: string } ; kit11: { args: string[]; input: string } }

/** What the command does, from its arguments: refused unless it is exactly on|off and a reason of 3 to 300 characters. */
export function freezePlan(argv: readonly string[], cloud: string | undefined): FreezePlan {
  const [what, ...words] = argv;
  if (what !== "on" && what !== "off") throw new Error("usage: npx tsx scripts/freeze.ts on|off \"reason\"");
  const reason = words.join(" ").trim();
  if (reason.length < 3 || reason.length > 300) throw new Error("give a reason of 3 to 300 characters");
  if (!cloud || !/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(cloud)) throw new Error("PURSER_CLOUD must be the cloud's https origin");
  const on = what === "on";
  return { on, reason, cloud: { url: `${cloud}/v1/admin/freeze`, body: JSON.stringify({ on, reason }) },
    kit11: { args: ["wrangler", "secret", "put", "PLATFORM_FREEZE", "--config", "worker/wrangler.jsonc"], input: on ? "on" : "off" } };
}

async function main(): Promise<void> {
  const plan = freezePlan(process.argv.slice(2), process.env.PURSER_CLOUD);
  const session = process.env.PURSER_ADMIN_SESSION, up = process.env.PURSER_ADMIN_STEP_UP;
  if (!session || !up) throw new Error("set PURSER_ADMIN_SESSION and PURSER_ADMIN_STEP_UP from the admin's passkey sign-in");
  // kit11 first when freezing (the bank calls stop at once), the cloud first when lifting (its own checks come back first).
  const kit = () => execFileSync("npx", plan.kit11.args, { input: plan.kit11.input, stdio: ["pipe", "inherit", "inherit"] });
  if (plan.on) kit();
  const r = await fetch(plan.cloud.url, { method: "POST", headers: { authorization: `Bearer ${session}`, "x-purser-admin-step-up": up, "content-type": "application/json" }, body: plan.cloud.body });
  console.log(`Purser Cloud: ${r.status} ${JSON.stringify(await r.json().catch(() => ({})))}`);
  if (!r.ok) throw new Error("the cloud did not take it; kit11's switch is as set above");
  if (!plan.on) kit();
  console.log(`kit11 PLATFORM_FREEZE: ${plan.kit11.input}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e: unknown) => { console.error((e as Error).message); process.exit(1); });
