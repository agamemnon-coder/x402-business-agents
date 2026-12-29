// One company on a Node host (cloud/node-host/), up to a payment the CFO signed that waits in its cancel window, and the
// bank behind it: Airwallex's REST API faked (test/fakes/airwallexGateway.ts), its state in a file of its own, so it
// outlives the process that asked it, as a bank does. Used by test/node-host-money.test.ts and by the process it kills
// (./nodeHostChild.ts). Test money only; no network.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { EngineApi } from "../../cloud/src/engine/api.js";
import type { NodeHostOptions } from "../../cloud/node-host/host.js";
import { d1Sql, type D1Like } from "../../cloud/src/store.js";
import type { GatewayAnswer, GatewayPort, GatewayRequest } from "../../src/airwallex/gateway.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { FakeAirwallexGateway } from "../fakes/airwallexGateway.js";
import { cleanSanctionsList, seedFixtureSanctionsList } from "./sanctionsCloud.js";

export const CO = "t_nodehostco01";
const RP = "cloud.test", ORIGIN = `https://${RP}`;

/** The bank, kept in `file` after every call. `create`: called when a transfer is asked for, before or after the bank took it in. */
export class KeptBank implements GatewayPort {
  readonly fake = new FakeAirwallexGateway();
  create: ((when: "before" | "after") => Promise<void>) | null = null;
  constructor(private readonly file: string) { if (existsSync(file)) Object.assign(this.fake, JSON.parse(readFileSync(file, "utf8"))); }
  async call(r: GatewayRequest): Promise<GatewayAnswer> {
    const creates = r.method === "POST" && r.path === "/transfers/create";
    if (creates) await this.create?.("before");
    const answer = await this.fake.call(r);
    writeFileSync(this.file, JSON.stringify(this.fake));
    if (creates) await this.create?.("after");
    return answer;
  }
}

/** A test value, not a secret. */
export const envOf = (bank: GatewayPort | null): NodeHostOptions["env"] => ({ RP_ID: RP, ORIGIN, ...(bank ? { AWX_GATEWAY: bank } : {}), PURSER_CLOUD_CHECKPOINT_KEY: "test-only-cloud-checkpoint-secret-node-host-0123456789" });

/** The cloud's database as a deployment has it: the migrations, the company, Airwallex actions on, a list to screen against. */
export async function seedCloud(db: D1Like): Promise<void> {
  for (const f of readdirSync("cloud/migrations").sort()) await db.exec(readFileSync(`cloud/migrations/${f}`, "utf8"));
  const sql = d1Sql(db);
  await sql.run("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, 'node-host-co', 'Node Host Co', 'en', '2026-12-01')", [CO]);
  for (const [k, v] of [["awx_act", "on"], ["awx_act_company_cents_day", "10000000"], ["awx_act_global_cents_day", "10000000"]] as const) await sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, ?)", [k, v, new Date().toISOString()]);
  await seedFixtureSanctionsList(sql, cleanSanctionsList());
}

type Prop = { id: string; terms_sha256: string; challenge: string };
function must<T>(v: T): T {
  if ((v as { ok?: unknown } | null)?.ok === false) throw new Error(JSON.stringify(v));
  return v;
}

/** Two people's keys, a new supplier they added at the bank and called back, its invoice proposed and signed. `later` moves the date. */
export async function signedAndWaiting(api: EngineApi, later: (ms: number) => void): Promise<{ proposal: Prop; until: string }> {
  let counter = 0;
  const owner = new FakeAuthenticator(), second = new FakeAuthenticator();
  const enrol = async (key: FakeAuthenticator, more: Record<string, unknown>) => {
    const st = await api.passkeyStart({ rpId: RP, origin: ORIGIN });
    must(await api.passkeyFinish({ code: st.code, credential: key.register({ challenge: st.challenge, origin: ORIGIN, rpId: RP }), ...more } as Parameters<EngineApi["passkeyFinish"]>[0]));
  };
  const by = (key: FakeAuthenticator, challenge: string) => key.sign({ challenge, origin: ORIGIN, rpId: RP, counter: ++counter });
  const approve = (key: FakeAuthenticator, person: string, p: Prop) => api.approve({ person, proposal_id: p.id, terms_sha256: p.terms_sha256, credential: by(key, p.challenge) });
  await enrol(owner, { label: "Test Owner", person: "u_owner" });
  await enrol(second, { label: "Second Owner", person: "u_second", cosigned: { by: "u_owner" }, coolingOffMs: 0 });
  must(await api.callbackContactAdd({ by: "u_owner", vendor: "Zeeland Verpakkingen B.V.", kind: "phone", value: "+31 113 555 0142", source: "contract", source_ref: "Framework contract 2025" }));
  later(60_000);
  const invoice = (await api.uploadSample("unknown"))!.invoice!.id;
  const added = await api.addSupplier(invoice, { by: "Test Owner", how: "Called the supplier's finance desk on the number in our contract file", address: { street: "Havenweg 1", city: "Vlissingen", postcode: "4381 AA" } });
  if (!added.ok) throw new Error(added.reason);
  await approve(owner, "u_owner", added.proposal);
  const both = await approve(second, "u_second", added.proposal);
  if (both.status !== "approved") throw new Error(both.message);
  const waiting = (await api.callbacks()).waiting[0]!;
  const opened = await api.callbackOpen({ by: "u_owner", account: waiting.account_id });
  if (!opened.ok) throw new Error(opened.reason);
  const said = { person: "u_second", task_id: opened.task.task_id, outcome: "CONFIRMED_ON_KNOWN_CONTACT" as const };
  const st = await api.callbackStatement(said);
  if (!st.ok) throw new Error(st.reason);
  must(await api.callbackRecord({ ...said, recorded_at: st.recorded_at, credential: by(second, st.challenge) }));
  const planned = await api.propose(invoice);
  if (!planned.ok) throw new Error(planned.reason);
  const signed = await approve(owner, "u_owner", planned.proposal);
  if (!signed.cooldown_until) throw new Error(`not waiting: ${JSON.stringify(signed)}`);
  await api.confirmation({ proposal_id: planned.proposal.id, delivered: true });
  return { proposal: planned.proposal, until: signed.cooldown_until };
}
