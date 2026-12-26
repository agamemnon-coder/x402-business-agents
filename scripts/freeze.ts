// The platform freeze from a terminal (cloud/src/platformFreeze.ts, src/lib/platformFreeze.ts): one command that stops
// every write of Purser Cloud and every bank call of kit11's gateways, or lifts both.
//
//   PURSER_CLOUD=https://cloud.example PURSER_ADMIN_SESSION=pas.… PURSER_ADMIN_STEP_UP=pau.… \
//     npx tsx scripts/freeze.ts on "reason in a few words"
//   … npx tsx scripts/freeze.ts off "incident closed"
//
// The admin session and step-up come from the admin's own passkey sign-in (POST /v1/admin/signin): the freeze needs a
// fresh step-up in every deployment. kit11's switch is its Worker secret PLATFORM_FREEZE, set here with wrangler
// (worker/wrangler.jsonc), and with it the bank gateway's own Worker once one binds to it. It may only stop: it approves, releases and pays nothing. Nothing secret is printed.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { bindsGateway, GATEWAY } from "./deploy.js";

export interface FreezePlan { on: boolean; reason: string; cloud: { url: string; body: string }; kit11: { args: string[]; input: string }; steps: readonly ("cloud" | "kit11")[] }

/** The bank gateway's own Worker too, once a Purser Cloud binds to it: kit11's switch does not reach it. */
export const gatewayFreezeArgs = (configs: readonly string[]): string[] | null =>
  configs.some(bindsGateway) ? ["wrangler", "secret", "put", "PLATFORM_FREEZE", "--config", GATEWAY.config] : null;

/** What the command does, from its arguments: refused unless it is exactly on|off and a reason of 3 to 300 characters. */
export function freezePlan(argv: readonly string[], cloud: string | undefined): FreezePlan {
  const [what, ...words] = argv;
  if (what !== "on" && what !== "off") throw new Error("usage: npx tsx scripts/freeze.ts on|off \"reason\"");
  const reason = words.join(" ").trim();
  if (reason.length < 3 || reason.length > 300) throw new Error("give a reason of 3 to 300 characters");
  if (!cloud || !/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(cloud)) throw new Error("PURSER_CLOUD must be the cloud's https origin");
  const on = what === "on";
  return { on, reason, cloud: { url: `${cloud}/v1/admin/freeze`, body: JSON.stringify({ on, reason }) },
    kit11: { args: ["wrangler", "secret", "put", "PLATFORM_FREEZE", "--config", "worker/wrangler.jsonc"], input: on ? "on" : "off" },
    // Freezing tries both sides; lifting lifts kit11 first (runFreeze below).
    steps: on ? ["cloud", "kit11"] : ["kit11", "cloud"] };
}

/** What each side did: "done", or why not. */
export interface FreezeReport { cloud: string; kit11: string; ok: boolean }

/**
 * Runs the plan with the two sides handed in (review C3). Freezing tries BOTH sides whatever the first answered (the Cloud
 * first, then kit11) and reports each: a side that failed is named and the run is not ok. Lifting lifts kit11 first and
 * the Cloud only when kit11 was lifted, so a half-done lift leaves the Cloud frozen.
 */
export async function runFreeze(plan: FreezePlan, side: { cloud: () => Promise<{ ok: boolean; status: number }>; kit11: () => void }): Promise<FreezeReport> {
  const cloud = async () => { try { const r = await side.cloud(); return r.ok ? "done" : `the Cloud answered ${r.status}`; } catch (e) { return `the Cloud could not be reached (${(e as Error).message.slice(0, 120)})`; } };
  const kit11 = () => { try { side.kit11(); return "done"; } catch (e) { return `kit11's PLATFORM_FREEZE was not set (${(e as Error).message.slice(0, 120)})`; } };
  if (plan.on) {
    const c = await cloud();
    const k = kit11();
    return { cloud: c, kit11: k, ok: c === "done" && k === "done" };
  }
  const k = kit11();
  if (k !== "done") return { cloud: "not asked: kit11 was not lifted, so the Cloud stays frozen", kit11: k, ok: false };
  const c = await cloud();
  return { cloud: c, kit11: k, ok: c === "done" };
}

async function main(): Promise<void> {
  const plan = freezePlan(process.argv.slice(2), process.env.PURSER_CLOUD);
  const session = process.env.PURSER_ADMIN_SESSION, up = process.env.PURSER_ADMIN_STEP_UP;
  if (!session || !up) throw new Error("set PURSER_ADMIN_SESSION and PURSER_ADMIN_STEP_UP from the admin's passkey sign-in");
  const r = await runFreeze(plan, {
    cloud: async () => {
      const res = await fetch(plan.cloud.url, { method: "POST", headers: { authorization: `Bearer ${session}`, "x-purser-admin-step-up": up, "content-type": "application/json" }, body: plan.cloud.body });
      console.log(`Purser Cloud: ${res.status} ${JSON.stringify(await res.json().catch(() => ({})))}`);
      return { ok: res.ok, status: res.status };
    },
    kit11: () => {
      const gateway = gatewayFreezeArgs(["cloud/wrangler.jsonc", "cloud/wrangler.try.jsonc"].map((f) => readFileSync(f, "utf8")));
      // Both are tried, whatever the first does; one that failed fails the side.
      const failed = [plan.kit11.args, ...(gateway ? [gateway] : [])].flatMap((args) => { try { execFileSync("npx", args, { input: plan.kit11.input, stdio: ["pipe", "inherit", "inherit"] }); return []; } catch (e) { return [e as Error]; } });
      if (failed[0]) throw failed[0];
    },
  });
  console.log(`Purser Cloud: ${r.cloud}\nkit11 PLATFORM_FREEZE (${plan.kit11.input}): ${r.kit11}`);
  if (!r.ok) throw new Error(`the ${plan.on ? "freeze" : "lift"} is not complete: run it again`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e: unknown) => { console.error((e as Error).message); process.exit(1); });
