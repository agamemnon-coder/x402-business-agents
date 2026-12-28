// The leak drill (npm run breach:drill): three cases on a local copy of Purser Cloud, in memory, with made-up companies.
// A thief acts first; then the owner's desk is walked to its last step, exactly as the page does it. It writes how long
// each step took the machine, how many steps and hand-written places are left to the owner, and what was missing: each
// check asks from the outside whether the thing really holds (is the stolen session dead, what did the thief leave
// behind). It cannot time a person. No network (test/support/no-network.cjs), no real company, nothing sent.
//   npm run breach:drill               plays and prints; exits 1 when a check fails
//   npm run breach:drill -- --record   also adds the run to docs/compliance/breach-drill.json and rewrites breach-drill.md
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { breachAdmin, madeUpBooks, type Answer } from "../test/support/breach.js";
import { addPerson, signIn, testCloud, type TestCloud, type TestTenant } from "../test/support/cloud.js";

const RECORD = "docs/compliance/breach-drill.json", PAGE = "docs/compliance/breach-drill.md";
interface Step { step: string; ms: number }
interface Check { check: string; ok: boolean; detail?: string }
interface CaseRun { id: string; title: string; steps: Step[]; owner_steps: number; fill_in: number; total_ms: number; checks: Check[] }
interface Run { at: string; note: string; cases: CaseRun[] }

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
interface World { c: TestCloud; firms: Record<string, TestTenant>; desk: (m: "GET" | "POST", p: string, b?: unknown) => Promise<Answer>; steps: Step[]; checks: Check[]; added: Record<string, number>; ok: (check: string, ok: boolean, detail?: string) => void }

const BOOKS = { alder: { suppliers: 12, invoices: 40, people: 4 }, birch: { suppliers: 5, invoices: 9, people: 2 }, cedar: { suppliers: 3, invoices: 6, people: 1 } } as const;
/** The companies exist for a week; the thief acts three hours ago. */
const HOURS_AGO = 3, WEEK_MS = 7 * 86_400_000;

async function world(): Promise<World> {
  const c = testCloud(), firms: Record<string, TestTenant> = {}, steps: Step[] = [], checks: Check[] = [], now = Date.now();
  c.clock.now = new Date(now - WEEK_MS);
  for (const [slug, b] of Object.entries(BOOKS)) { firms[slug] = await c.tenant(slug); await madeUpBooks(c, firms[slug]!.id, { ...b, from: new Date(now - 60 * 86_400_000).toISOString() }); }
  c.clock.now = new Date(now - HOURS_AGO * 3_600_000);
  const admin = await breachAdmin(c);
  return { c, firms, desk: (m, p, b) => admin.call(m, p, b), steps, checks, added: {}, ok: (check, ok, detail) => { checks.push({ check, ok, ...(ok || !detail ? {} : { detail }) }); } };
}
const from = (country: string, ip: string) => ({ "cf-ipcountry": country, "cf-connecting-ip": ip });

/** The desk from the four answers to the closed case, one next step at a time; returns the case's id. */
async function walk(w: World, answers: object, title: string, id: string): Promise<{ run: CaseRun; caseId: string; opened: Json; asked: string[] }> {
  const timed = async (step: string, f: () => Promise<Answer>) => { const t = performance.now(), r = await f(); w.steps.push({ step, ms: Math.round((performance.now() - t) * 10) / 10 }); if (r.status >= 400) throw new Error(`${step}: ${JSON.stringify(r.json)}`); return r.json as Json; };
  w.c.clock.now = new Date();
  const opened = await timed("Four answers, freeze, evidence kept", () => w.desk("POST", "/v1/admin/breach", { since: null, companies: null, own_data: false, ongoing: "unknown", ...answers }));
  const caseId = opened.id as string, note = (b: object) => () => w.desk("POST", `/v1/admin/breach/${caseId}`, b), now = () => w.c.clock.now.toISOString();
  let s = opened, owner = 1, fill = 0;
  const asked: string[] = [];
  const papers = async (tenant: string | null) => { const p = await timed("Drafts written", () => w.desk("GET", `/v1/admin/breach/${caseId}/papers${tenant ? `?tenant=${tenant}` : ""}`)); fill += (p.nl.customer?.gaps ?? 0) + (tenant ? 0 : p.nl.supervisor.gaps); return p; };
  while (s.next.code !== "none") {
    if (owner > 60) throw new Error(`the desk does not end: ${s.next.code}`);
    const n = s.next, t = n.tenant as string | undefined; owner++;
    if (n.code === "manual") { asked.push(n.action as string); s = await timed("A step by hand, ticked off", note({ kind: "done", action: n.action })); }
    else if (n.code === "count") s = await timed("Counted what could be reached", note({ kind: "count", tenant: t }));
    else if (n.code === "aware") s = await timed("Decided: reasonably certain", note({ kind: "aware", certain: "yes", since: now(), reason: "Drill: the made-up thief read invoices" }));
    else if (n.code === "tell_company") { const p = await papers(t!); const others = Object.entries(w.firms).filter(([, f]) => f.id !== t).map(([slug]) => slug); w.ok(`The draft for one customer names no other (${w.steps.length})`, !others.some((o) => JSON.stringify(p).toLowerCase().includes(o))); await timed("Shown in the customer's portal", note({ kind: "show", tenant: t })); s = await timed("Customer told, on record", note({ kind: "told", who: "company", tenant: t, when: now(), how: "mail", ref: null })); }
    else if (n.code === "decide_supervisor" || n.code === "decide_people") s = await timed("Decided with a reason", note({ kind: "decision", about: n.code.slice(7), report: true, risk: n.code === "decide_people" ? "high" : "risk", reason: "Drill: names and requests could be read" }));
    else if (n.code === "file_supervisor") { await papers(null); s = await timed("Report to the AP, on record", note({ kind: "told", who: "supervisor", tenant: null, when: now(), how: "form", ref: "MADE-UP-1" })); }
    else if (n.code === "tell_people") s = await timed("People told, on record", note({ kind: "told", who: "people", tenant: null, when: now(), how: "mail", ref: null }));
    else if (n.code === "stop") s = await timed("Written down when it stopped", note({ kind: "stopped", when: now() }));
    else if (n.code === "lift") s = await timed("Freeze lifted", note({ kind: "lift" }));
    else if (n.code === "close") s = await timed("Closed with what was learned", note({ kind: "closed", reason: "Drill: what was missing is in the record" }));
    else throw new Error(`the drill does not know the step ${n.code}`);
  }
  w.ok("The sealed security log still gives the same fingerprint at the end", s.evidence === true);
  w.ok("Every line on record is as it was written", s.intact === true);
  for (const [slug, f] of Object.entries(w.firms)) {
    const im = s.state.counted[f.id]?.impact, b = BOOKS[slug as keyof typeof BOOKS];
    // The books are made up, so the right answer is known: the made-up people, the owner and whoever the thief added.
    if (im) w.ok(`The count for ${slug} is the true number`, im.groups.people === b.people + 1 + (w.added[slug] ?? 0) && im.groups.suppliers === b.suppliers && im.groups.invoices === b.invoices && im.groups.files === b.invoices, JSON.stringify(im.groups));
    const seen = await w.c.req("GET", "/v1/incident", { key: await signIn(w.c, slug, f.ownerPasskey) });
    const items = seen.json.items as unknown as { case_id: string }[];
    w.ok(`${slug} sees ${im ? "its own notice" : "nothing"} in its portal`, im ? items.length === 1 && items[0]!.case_id === caseId : items.length === 0);
  }
  return { caseId, opened, asked, run: { id, title, steps: w.steps, owner_steps: owner, fill_in: fill, total_ms: Math.round(w.steps.reduce((n, x) => n + x.ms, 0)), checks: w.checks } };
}

/** Whether a key or session still opens the company's invoices. */
const opens = async (w: World, key: string) => (await w.c.req("GET", "/v1/invoices", { key })).status === 200;

async function laptop(): Promise<CaseRun> {
  const w = await world(), a = w.firms["alder"]!, stolen = await signIn(w.c, "alder", a.ownerPasskey), since = w.c.clock.now.toISOString();
  // The thief: reads, and leaves a way back in for later: a key, a link for a new person, an address that gets every event.
  await w.c.req("GET", "/v1/invoices", { key: stolen });
  const key = await w.c.req("POST", "/v1/keys", { key: stolen, body: { name: "backup", scopes: ["read"] } });
  // Ten minutes before the owner opens the desk: an invitation lives half an hour.
  w.c.clock.now = new Date(Date.now() - 10 * 60_000);
  const later = await signIn(w.c, "alder", a.ownerPasskey);
  const person = await w.c.req("POST", "/v1/users", { key: later, body: { display_name: "Made-up helper", role: "viewer" } });
  const link = person.status === 201 ? await w.c.req("POST", `/v1/users/${person.json.id as string}/enrolment`, { key: later }) : person;
  // The thief's own passkey, on another person: signing out does not stop it.
  const helper = await addPerson(w.c, "alder", later, "viewer", "Made-up second helper");
  w.added["alder"] = 2;
  const hook = await w.c.req("POST", "/v1/webhooks", { key: later, body: { url: "https://thief.example/hook" } });
  // The owner's own laptop key, made before: it must go on working.
  const before = a.key;
  const x = await walk(w, { kind: "device", companies: [a.id], since, ongoing: "unknown" }, "A stolen laptop with an open session", "laptop");
  w.ok("The stolen session is dead", !(await opens(w, later)));
  if (key.status === 201) w.ok("The key the thief made is dead", !(await opens(w, key.json.api_key as string)), "a key made on the stolen session still opens the invoices");
  if (link.status === 201) { const open = (await w.c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM enrolments WHERE tenant_id = ? AND used_at IS NULL AND cancelled_at IS NULL AND expires_at > ?", [a.id, new Date().toISOString()]))!.n; w.ok("The link the thief made for a new person is dead", open === 0, "an open link still lets somebody enrol a passkey"); }
  const left = x.opened.state && (await w.desk("GET", `/v1/admin/breach/${x.caseId}`)).json.state.counted[a.id].impact.left_behind;
  w.ok("The desk says what was added at the company in the period", !!left && (hook.status !== 201 || left.addresses >= 1) && left.people === 2 && left.passkeys === 1, "nothing on the desk says a person and an address were added after the laptop went");
  w.ok("The desk said to call the customer about the new passkey before anything else", x.asked.includes("customer_remove_passkey") && x.asked.indexOf("customer_remove_passkey") <= 1);
  // What the owner of the company does after that call, in their own portal: Purser cannot remove a passkey for them.
  const owner = await signIn(w.c, "alder", a.ownerPasskey);
  w.ok("Until the customer removes it, the thief's passkey still signs in (known, said on the desk)", await signIn(w.c, "alder", helper.passkey).then(() => true, () => false));
  await w.c.req("POST", `/v1/users/${helper.id}/erase`, { key: owner });
  w.ok("After the customer removed the person, the thief's passkey is dead", !(await signIn(w.c, "alder", helper.passkey).then(() => true, () => false)));
  w.ok("The company's older key goes on working", await opens(w, before));
  w.ok("The owner of the company can sign in again at once", await opens(w, await signIn(w.c, "alder", a.ownerPasskey)));
  w.ok("The other companies stayed signed in or can sign in", await opens(w, w.firms["birch"]!.key));
  w.c.close(); return x.run;
}

async function apiKey(): Promise<CaseRun> {
  const w = await world(), b = w.firms["birch"]!, key = b.key;
  await w.c.req("GET", "/v1/invoices", { key, headers: from("NL", "192.0.2.10") });
  w.c.clock.now = new Date(w.c.clock.now.getTime() + 40 * 60_000);
  await w.c.req("GET", "/v1/invoices", { key, headers: from("BR", "198.51.100.7") });
  const child = await w.c.req("POST", "/v1/keys", { key, body: { name: "copy", scopes: ["read"] }, headers: from("BR", "198.51.100.7") });
  w.c.clock.now = new Date();
  const signs = (await w.desk("GET", "/v1/admin/breach")).json.signs as { kind: string; tenant: string }[];
  w.ok("The desk showed the sign before anybody started a case", signs.some((s) => s.kind === "key_two_countries" && s.tenant === b.id), "no sign for a key used from two countries");
  w.ok("No sign about another company", signs.every((s) => s.tenant === b.id));
  const x = await walk(w, { kind: "api_key", key_id: /^pck_(k[A-Za-z0-9]{12})_/.exec(key)![1], ongoing: "yes" }, "A leaked API key", "api-key");
  w.ok("The case found whose key it was", x.opened.state.companies.join() === b.id);
  w.ok("The leaked key is dead", !(await opens(w, key)));
  if (child.status === 201) w.ok("The key made with it is dead", !(await opens(w, child.json.api_key as string)));
  w.ok("The company's people stay able to sign in", await opens(w, await signIn(w.c, "birch", b.ownerPasskey)));
  w.ok("Another company's key goes on working", await opens(w, w.firms["alder"]!.key));
  w.c.close(); return x.run;
}

async function supplier(): Promise<CaseRun> {
  const w = await world(), a = w.firms["alder"]!;
  const write = async () => w.c.req("POST", "/v1/keys", { key: await signIn(w.c, "alder", a.ownerPasskey), body: { name: "x", scopes: ["read"] } });
  let during: Json = null; const plain = w.desk;
  w.desk = async (m, p, b) => { if (during === null && /\/BR-/.test(p)) during = (await write()).json.code; return plain(m, p, b); };
  const x = await walk(w, { kind: "supplier", companies: "all", own_data: true, ongoing: "yes" }, "A supplier of ours is hacked", "supplier");
  w.ok("While frozen, nothing could be written", during === "platform_frozen", String(during));
  w.ok("After the freeze was lifted, writing works again", (await write()).status === 201);
  w.ok("Every customer was told one by one", x.run.steps.filter((s) => s.step === "Customer told, on record").length === Object.keys(BOOKS).length);
  w.c.close(); return x.run;
}

export async function drill(): Promise<CaseRun[]> { return [await laptop(), await apiKey(), await supplier()]; }

const ms = (n: number) => (n < 1000 ? `${n.toFixed(0)} ms` : `${(n / 1000).toFixed(1)} s`);
function page(runs: Run[]): string {
  const last = runs.at(-1)!;
  return `# The leak drill

Written by \`npm run breach:drill -- --record\` (\`scripts/breach-drill.ts\`) from \`breach-drill.json\`; do not edit by hand.

Three cases played on a local copy of Purser Cloud with made-up companies: a thief acts, then the breach desk is walked
to its last step. The times are the machine's. **They say nothing about how long a person needs**: nobody has been timed
yet. What a person still does is counted instead: the steps, and the places only they can fill in.

## Every run

| Run | Checks held | What was missing |
| --- | --- | --- |
${runs.map((r, i) => { const all = r.cases.flatMap((c) => c.checks), bad = r.cases.flatMap((c) => c.checks.filter((x) => !x.ok).map((x) => `${c.title}: ${x.detail && !x.detail.startsWith("{") ? x.detail : x.check.toLowerCase()}`)); return `| ${i + 1}. ${r.at.slice(0, 10)}, ${r.note} | ${all.length - bad.length} of ${all.length} | ${bad.length ? bad.join("; ") : "nothing the checks look for"} |`; }).join("\n")}

## The last run, step by step

${last.cases.map((c) => { const by = new Map<string, number[]>(); for (const s of c.steps) by.set(s.step, [...(by.get(s.step) ?? []), s.ms]); return `### ${c.title}

${c.owner_steps} steps for the owner, ${c.fill_in} places to fill in by hand (Dutch drafts), ${ms(c.total_ms)} of machine time.

| Step | Times | Machine time |
| --- | --- | --- |
${[...by].map(([k, v]) => `| ${k} | ${v.length} | ${ms(v.reduce((a, b) => a + b, 0))} |`).join("\n")}
`; }).join("\n")}
## What a drill here cannot show

- How long a tired person needs, and whether they understand the words. Play it once by hand: "Practise first" on the desk.
- Whether the desk is there when the hacked supplier is Cloudflare itself. Then the paper page is what is left.
- A lost laptop of Purser's own: the admin session on it ends only when its key leaves ADMIN_KEYS, by hand.
`;
}

if (process.argv[1]?.endsWith("breach-drill.ts")) {
  const log = console.log, quiet = () => undefined; console.log = console.warn = quiet;
  const cases = await drill(); console.log = log;
  for (const c of cases) { log(`\n${c.title}: ${c.owner_steps} steps for the owner, ${c.fill_in} places to fill in, ${ms(c.total_ms)} machine time`); for (const s of c.steps) log(`  ${ms(s.ms).padStart(8)}  ${s.step}`); for (const x of c.checks) log(`  ${x.ok ? "ok     " : "MISSING"} ${x.check}${x.detail ? ` (${x.detail})` : ""}`); }
  if (process.argv.includes("--record")) {
    const runs: Run[] = existsSync(RECORD) ? (JSON.parse(readFileSync(RECORD, "utf8")) as { runs: Run[] }).runs : [];
    runs.push({ at: new Date().toISOString(), note: process.argv[process.argv.indexOf("--note") + 1 || Infinity] ?? "a run", cases });
    writeFileSync(RECORD, `${JSON.stringify({ format: "purser.breach-drill/v1", runs }, null, 1)}\n`); writeFileSync(PAGE, page(runs));
  }
  if (cases.some((c) => c.checks.some((x) => !x.ok))) process.exitCode = 1;
}
