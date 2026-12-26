// P10-005: what Cloudflare runs held to what the repository says (src/ops/cloudDrift.ts, npm run cloud:drift). Against a fake
// Cloudflare API: the repository's own configs read back live are no drift; a binding, what it points to, a variable, a
// flag, a cron trigger, the logs, an address, a queue's reader or a setting of the zone changed in the dashboard is named;
// no value is ever in a sentence; secrets by name only; the token goes in the Authorization header to api.cloudflare.com
// only and is never in a message; what cannot be read is never a pass. No network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { parse as parseYaml } from "yaml";
import { TARGETS } from "../scripts/deploy.js";
import { watchedWorkers, type RepoGit } from "../scripts/cloud-drift.js";
import { addressFindings, briefly, bucketFindings, edgeFindings, type LiveEdge, cloudFindings, deployedScriptDrift, driftOf, expectationOf, parseJsonc, plain, queueFindings, workerFindings, zoneFindings, type LiveSettings, type WatchedWorker, type WorkerExpectation } from "../src/ops/cloudDrift.js";
import { ZONE } from "../src/ops/cloudSettings.js";

const TOKEN = "test-only-token-not-a-secret";
const ACCOUNT = "0123456789abcdef0123456789abcdef";
const SHA = "a".repeat(40);
const configs = ["cloud/wrangler.try.jsonc", "worker/wrangler.jsonc", "cloud/wrangler.jsonc"].map((f) => parseJsonc(readFileSync(f, "utf8")) as Record<string, unknown>);

/** What Cloudflare would answer for a Worker deployed exactly from `e` (plus the deploy's stamp). */
function liveOf(e: WorkerExpectation) {
  const bindings = e.bindings.map((b) => {
    const [type, name] = b.split(":") as [string, string], t = e.targets[b] ?? {};
    const { limit, period, allowed_sender_addresses: senders, ...rest } = t;
    return { type, name, ...rest, ...(senders ? { allowed_sender_addresses: senders.split(" ") } : {}), ...(limit ? { simple: { limit: Number(limit), period: Number(period) } } : {}), ...(type === "plain_text" ? { text: e.vars[name] ?? (name === "GIT_SHA" ? SHA.slice(0, 12) : "stamp") } : {}) };
  });
  const at = e.placement.indexOf(":"), mode = e.placement.slice(0, at), region = e.placement.slice(at + 1);
  const settings: LiveSettings = {
    bindings, compatibility_date: e.compatibility_date, compatibility_flags: e.compatibility_flags, tail_consumers: [], logpush: false,
    observability: { enabled: e.observability, logs: { invocation_logs: e.invocationLogs ?? true, destinations: [] } }, placement: e.placement ? { mode, region } : {},
  };
  return { settings, schedules: e.crons.map((cron) => ({ cron })), subdomain: { enabled: e.workersDev, previews_enabled: e.previewUrls }, domains: e.domains.must.map((hostname) => ({ hostname, service: e.name })) };
}
type Live = ReturnType<typeof liveOf>;
const zoneLive = () => ({ settings: Object.fromEntries(Object.entries(ZONE.settings).map(([k, v]) => [k, v[0]])) as Record<string, unknown>, dnssec: "active" as unknown, routes: [] as { pattern?: string }[] });
const edgeLive = (): LiveEdge => ({
  firewall: [{ action: "block", enabled: true, expression: '(starts_with(http.request.uri.path, "/wp-")) or (http.request.uri.path eq "/.env") or (http.request.uri.path contains "/.git/") or (ends_with(http.request.uri.path, ".php")) or (http.request.uri.path contains "phpMyAdmin") or (starts_with(http.request.uri.path, "/cgi-bin/"))' }],
  limits: [{ action: "block", enabled: true, expression: '(http.request.uri.path eq "/api/pilot-request" and http.request.method eq "POST")', ratelimit: { characteristics: ["ip.src", "cf.colo.id"], period: 10, requests_per_period: 10 } }],
  redirects: [{ action: "redirect", enabled: true, expression: '(http.host eq "www.purseragent.com")', action_parameters: { from_value: { status_code: 301, target_url: { expression: 'concat("https://purseragent.com", http.request.uri.path)' } } } }],
  access: [{ domain: "purseragent.com/inbox", self_hosted_domains: ["purseragent.com/inbox", "purseragent.com/tools/admin-key"], policies: [{ decision: "allow", include: [{ email: { email: "x" } }] }] }],
});
const queuesLive = (all: WorkerExpectation[]) => all.flatMap((e) => e.queues.flatMap((q) => [{ queue_name: q.queue, consumers: [{ type: "worker", script: e.name, dead_letter_queue: q.dead }] as Record<string, string>[] }, { queue_name: q.dead, consumers: [] }]));

function fakeCloudflare(o: { live: Map<string, Live>; queues?: unknown; zone?: ReturnType<typeof zoneLive>; edge?: LiveEdge; r2?: Record<string, unknown>; refuse?: RegExp; paged?: boolean }, seen: { url: string; auth: string | null }[] = []) {
  return async (url: string, init?: RequestInit): Promise<Response> => {
    seen.push({ url, auth: new Headers(init?.headers).get("authorization") });
    expect(init?.redirect).toBe("error");
    expect(init?.method ?? "GET").toBe("GET");
    const u = new URL(url), ok = (result: unknown) => new Response(JSON.stringify({ success: true, result, ...(o.paged ? { result_info: { total_pages: 2 } } : {}) }));
    const no = () => new Response(JSON.stringify({ success: false, errors: [{ code: 10007, message: `no ${TOKEN}` }] }), { status: 404 });
    if (u.origin !== "https://api.cloudflare.com" || o.refuse?.test(url)) return no();
    const p = u.pathname.replace("/client/v4", "");
    const script = /^\/accounts\/[0-9a-f]{32}\/workers\/scripts\/([^/]+)\/(settings|schedules|subdomain)$/.exec(p);
    if (script) { const w = o.live.get(script[1]!); return !w ? no() : ok(script[2] === "settings" ? w.settings : script[2] === "schedules" ? { schedules: w.schedules } : w.subdomain); }
    if (p === `/accounts/${ACCOUNT}/workers/domains`) return ok(o.live.get(u.searchParams.get("service") ?? "")?.domains ?? []);
    if (p === `/accounts/${ACCOUNT}/queues`) return ok(o.queues ?? []);
    const z = o.zone ?? zoneLive();
    const edge = o.edge ?? edgeLive(), phase = /\/rulesets\/phases\/([a-z_]+)\/entrypoint$/.exec(p)?.[1];
    if (phase) return ok({ rules: ({ http_request_firewall_custom: edge.firewall, http_ratelimit: edge.limits, http_request_dynamic_redirect: edge.redirects } as Record<string, unknown>)[phase] });
    if (p === `/accounts/${ACCOUNT}/access/apps`) return ok(edge.access);
    const r2 = /\/r2\/buckets\/[^/]+\/(domains\/managed|domains\/custom|lock)$/.exec(p)?.[1];
    if (r2) return ok(o.r2?.[r2] ?? {});
    if (p === `/zones/${ZONE.id}/dnssec`) return ok({ status: z.dnssec });
    if (p === `/zones/${ZONE.id}/workers/routes`) return ok(z.routes);
    const set = new RegExp(`^/zones/${ZONE.id}/settings/([a-z0-9_]+)$`).exec(p);
    return set ? ok({ id: set[1], value: z.settings[set[1]!] }) : no();
  };
}
const watched = (all: WorkerExpectation[]): WatchedWorker[] => all.map((e) => ({ name: e.name, expect: () => e }));
const everything = () => { const all = configs.map((c) => expectationOf(c)); return { all, live: new Map(all.map((w) => [w.name, liveOf(w)])), queues: queuesLive(all) }; };

describe("live Cloudflare settings held to the repository (P10-005)", () => {
  it("reads the wrangler configs: names, dates, bindings and what they point to, crons, queues, addresses", () => {
    const [tryW, kit, cloud] = configs.map((c) => expectationOf(c));
    expect(tryW).toMatchObject({ name: "purser-try", compatibility_flags: ["nodejs_compat"], crons: ["17 * * * *"], observability: true, invocationLogs: false, secrets: null, workersDev: true, placement: "targeted:aws:eu-central-1" });
    expect(tryW!.bindings).toEqual(expect.arrayContaining(["durable_object_namespace:ENGINE", "assets:ASSETS", "ratelimit:EDGE_LIMIT", "plain_text:GIT_SHA"]));
    expect(kit).toMatchObject({ name: "kit11", crons: ["*/5 * * * *", "41 * * * *"], domains: { must: ["purseragent.com", "mta-sts.purseragent.com"] } });
    expect(kit!.bindings).toContain("send_email:PILOT_EMAIL");
    // The product's binding sends as one address only: another list of senders live is a difference too.
    expect(cloud!.targets["send_email:ALERT_EMAIL"]).toEqual({ allowed_sender_addresses: "notices@purseragent.com" });
    expect(cloud).toMatchObject({ name: "purser-cloud", workersDev: false, previewUrls: false, domains: { must: ["app.purseragent.com"] }, queues: [{ queue: "purser-cloud-inbox", dead: "purser-cloud-inbox-dlq" }] });
    expect(cloud!.targets["service:AWX_GATEWAY"]).toEqual({ service: "kit11", entrypoint: "AwxGateway" });
    expect(cloud!.bindings).toContain("queue:INBOX_QUEUE");
  });

  it("the repository read back live is no drift; the token is sent as a bearer to Cloudflare only", async () => {
    const { all, live, queues } = everything();
    const seen: { url: string; auth: string | null }[] = [];
    const r = await cloudFindings({ token: TOKEN, account: ACCOUNT, workers: watched(all), zone: ZONE, fetch: fakeCloudflare({ live, queues }, seen) });
    expect(r).toEqual({ findings: [], unread: [] });
    // Four reads a Worker, the queues once, the zone, and what stands in front of it.
    expect(seen).toHaveLength(all.length * 4 + 1 + Object.keys(ZONE.settings).length + 2 + 4);
    for (const s of seen) { expect(s.url.startsWith("https://api.cloudflare.com/client/v4/")).toBe(true); expect(s.auth).toBe(`Bearer ${TOKEN}`); }
  });

  it("names each change made outside the repository", () => {
    const e = expectationOf(configs[0]!);
    const live = liveOf(e);
    const changed: LiveSettings = {
      ...live.settings,
      compatibility_flags: ["nodejs_compat", "allow_eval_during_startup"],
      bindings: [...live.settings.bindings!.filter((b) => b.name !== "EDGE_LIMIT").map((b) => (b.name === "ENGINE_MODE" ? { ...b, text: "live_money" } : b)), { type: "service", name: "BACKDOOR" }],
      observability: { enabled: false },
    };
    const d = driftOf(e, changed, [{ cron: "* * * * *" }]);
    expect(d).toEqual(expect.arrayContaining([
      expect.stringMatching(/compatibility flags are \[allow_eval_during_startup, nodejs_compat\]/),
      "purser-try: binding service:BACKDOOR is live but not in the repository",
      "purser-try: binding ratelimit:EDGE_LIMIT is in the repository but not live",
      "purser-try: cron triggers are [* * * * *], the config says [17 * * * *]",
      "purser-try: observability is off, the config says on",
      "purser-try: variable ENGINE_MODE differs from the config",
    ]));
    // A variable's value is never printed.
    expect(d.join("\n")).not.toContain("live_money");
  });

  it("a binding that keeps its name and points elsewhere: another database, bank gateway, queue, engine or limit", () => {
    const e = expectationOf(configs[2]!), live = liveOf(e);
    const swap = (name: string, to: Record<string, unknown>) => driftOf(e, { ...live.settings, bindings: live.settings.bindings!.map((b) => (b.name === name ? { ...b, ...to } : b)) }, live.schedules);
    expect(swap("DB", { id: "11111111-2222-3333-4444-555555555555" })).toEqual(["purser-cloud: binding d1:DB points elsewhere than the config says (id)"]);
    expect(swap("AWX_GATEWAY", { service: "someone-else" })).toEqual(["purser-cloud: binding service:AWX_GATEWAY points elsewhere than the config says (service)"]);
    // Without its entrypoint the binding reaches the Worker's public handler, not the gateway.
    expect(swap("AWX_GATEWAY", { entrypoint: undefined })).toEqual(["purser-cloud: binding service:AWX_GATEWAY points elsewhere than the config says (entrypoint)"]);
    expect(swap("INBOX_QUEUE", { queue_name: "other" })[0]).toContain("queue:INBOX_QUEUE points elsewhere");
    expect(swap("ENGINE", { script_name: "someone-else" })[0]).toContain("(script_name)");
    expect(swap("EDGE_LIMIT", { simple: { limit: 6_000_000, period: 60 } })[0]).toContain("(limit)");
    // A mail binding that may send as anybody of the domain.
    expect(swap("ALERT_EMAIL", { allowed_sender_addresses: undefined })[0]).toContain("send_email:ALERT_EMAIL points elsewhere than the config says (allowed_sender_addresses)");
    // Not even where it points is printed; Cloudflare naming the Worker itself as the class's home is no difference.
    expect(swap("AWX_GATEWAY", { service: "someone-else" }).join()).not.toContain("someone-else");
    expect(swap("ENGINE", { script_name: "purser-cloud" })).toEqual([]);
    // A binding that carries nothing of where it points is not taken on trust.
    expect(swap("DB", { id: undefined })[0]).toContain("d1:DB points elsewhere");
  });

  it("a reader of the logs, a copy of them outside, and Cloudflare's record of each request", () => {
    const e = expectationOf(configs[2]!), live = liveOf(e);
    const d = driftOf(e, { ...live.settings, tail_consumers: [{ service: "listener" }], logpush: true, observability: { enabled: true, logs: { invocation_logs: true, destinations: ["x"] } } }, live.schedules);
    expect(d).toEqual([
      "purser-cloud: Cloudflare's record of each request is on, the config says off",
      "purser-cloud: the logs are sent to 1 place(s) outside the account, the config names none",
      "purser-cloud: the Workers that read its logs are [listener], the config says []",
      "purser-cloud: logpush is on, the config says off",
    ]);
  });

  it("an address too many, one too few, workers.dev and preview addresses switched on", () => {
    const e = expectationOf(configs[2]!);
    expect(addressFindings(e, { enabled: true, previews_enabled: true }, [{ hostname: "pay.purseragent.com", service: "purser-cloud" }, { hostname: "purseragent.com", service: "kit11" }]).map((f) => f.text)).toEqual([
      "purser-cloud: its workers.dev address is on, the config says off",
      "purser-cloud: preview addresses are on, the config says off",
      "purser-cloud: the address pay.purseragent.com is live but not in the repository",
      "purser-cloud: the address app.purseragent.com is in the repository but not live",
    ]);
    // An address held by another Worker is not this one's.
    expect(addressFindings(e, { enabled: false }, [{ hostname: "app.purseragent.com", service: "copy" }]).map((f) => f.text)).toEqual(["purser-cloud: the address app.purseragent.com is in the repository but not live"]);
  });

  it("a second reader of the company mail queue, a pull token, and lost mail sent elsewhere", () => {
    const { all } = everything(), q = queuesLive(all);
    const read = (consumers: Record<string, string>[]) => queueFindings(all, q.map((x) => (x.queue_name === "purser-cloud-inbox" ? { ...x, consumers } : x))).map((f) => f.text);
    const own = q[0]!.consumers[0]!;
    expect(read([own])).toEqual([]);
    expect(read([own, { type: "worker", script: "thief" }])).toEqual(["purser-cloud-inbox: it is read by thief, which the repository does not say"]);
    expect(read([own, { type: "http_pull" }])).toEqual(["purser-cloud-inbox: it is read by anyone with a pull token, which the repository does not say"]);
    expect(read([{ ...own, dead_letter_queue: "elsewhere" }])).toEqual(["purser-cloud-inbox: its failed messages go elsewhere than the config says"]);
    expect(read([])).toEqual(["purser-cloud-inbox: purser-cloud does not read it, the config says it does"]);
    expect(queueFindings(all, []).map((f) => f.kind)).toEqual(["queue", "queue"]);
  });

  it("the zone: weaker TLS, DNSSEC off, a Worker route in front of the approval page", () => {
    const z = zoneLive();
    expect(zoneFindings(ZONE, z)).toEqual([]);
    expect(zoneFindings(ZONE, { settings: { ...z.settings, min_tls_version: "1.0", ssl: "flexible", always_use_https: undefined }, dnssec: "disabled", routes: [{ pattern: "app.purseragent.com/approve*" }] }).map((f) => f.text)).toEqual([
      "purseragent.com: always_use_https is not set, the repository says on",
      "purseragent.com: min_tls_version is 1.0, the repository says 1.2 or 1.3",
      "purseragent.com: ssl is flexible, the repository says strict",
      "purseragent.com: DNSSEC is disabled, the repository says active",
      "purseragent.com: the Worker route app.purseragent.com/approve* is live but not in the repository; it goes before the address it covers",
    ]);
  });

  it("the front door (P10-024): a rule removed or switched off, a limit loosened, a redirect turned, Access gone or open", () => {
    const say = (change: (e: LiveEdge) => void) => { const e = edgeLive(); change(e); return edgeFindings(ZONE.name, ZONE.edge, e).map((f) => f.text.replace("purseragent.com: ", "")); };
    expect(say(() => {})).toEqual([]);
    expect(say((e) => { e.firewall = []; })).toEqual(["no rule that is on blocks the scanners' addresses"]);
    expect(say((e) => { e.firewall[0]!.enabled = false; })).toEqual(["no rule that is on blocks the scanners' addresses"]);
    expect(say((e) => { e.firewall[0]!.action = "log"; })).toEqual(["no rule that is on blocks the scanners' addresses", "1 firewall rule(s) live that the repository does not say"]);
    // The same words, but only for one address, or for all but one: it blocks (almost) nobody any more.
    for (const more of [(x: string) => `(${x}) and ip.src eq 192.0.2.1`, (x: string) => `(${x}) && not ip.src in {192.0.2.0/24}`, (x: string) => `${x} AND(ip.src eq 192.0.2.1)`]) expect(say((e) => { e.firewall[0]!.expression = more(e.firewall[0]!.expression!); })).toEqual(["the rule that blocks the scanners' addresses holds only under a condition the repository does not say"]);
    expect(say((e) => { e.firewall[0]!.expression += ' or (http.request.uri.path contains "/rock and roll!")'; })).toEqual([]);
    expect(say((e) => { e.firewall.push({ action: "skip", expression: 'ip.src eq 192.0.2.1' }); })).toEqual(["1 firewall rule(s) live that the repository does not say"]);
    for (const looser of [{ requests_per_period: 1000 }, { requests_per_period: 10, period: 1 }, { characteristics: ["cf.colo.id"] }, { requests_per_period: undefined }]) expect(say((e) => { Object.assign(e.limits[0]!.ratelimit!, looser); }), JSON.stringify(looser)).toEqual(["the limit on the pilot form is looser than the repository says"]);
    expect(say((e) => { Object.assign(e.limits[0]!.ratelimit!, { requests_per_period: 5, period: 60 }); })).toEqual([]);
    expect(say((e) => { e.limits = []; })).toEqual(["no limit that is on guards the pilot form"]);
    expect(say((e) => { e.redirects[0]!.action_parameters!.from_value!.target_url = { expression: 'concat("https://purseragent.com.evil.example", http.request.uri.path)' }; })).toEqual(["the redirect www to the domain goes elsewhere than the repository says"]);
    expect(say((e) => { e.redirects.push({ action: "redirect", expression: 'http.host eq "app.purseragent.com"' }); })).toEqual(["1 redirect(s) live that the repository does not say"]);
    expect(say((e) => { e.access = []; })).toEqual(["nothing asks who you are in front of purseragent.com/inbox", "nothing asks who you are in front of purseragent.com/tools/admin-key"]);
    for (const open of [{ decision: "bypass", include: [{ everyone: {} }] }, { decision: "allow", include: [{ everyone: {} }] }]) expect(say((e) => { e.access[0]!.policies!.push(open); })).toHaveLength(2);
  });

  it("no sentence about the front door holds a rule's own text, not even a stranger's", () => {
    const e = edgeLive();
    e.firewall.push({ action: "skip", expression: "SECRET-RULE-TEXT" }); e.redirects.push({ expression: "SECRET-RULE-TEXT" });
    expect(JSON.stringify(edgeFindings(ZONE.name, ZONE.edge, e))).not.toMatch(/SECRET|wp-|\.env/);
  });

  it("storage (P10-018): a public address or no lock is a difference; asked only when a config names a bucket", async () => {
    const good = { managed: { enabled: false }, custom: { domains: [] }, lock: { rules: [{ enabled: true }] } };
    expect(bucketFindings("files", good)).toEqual([]);
    expect(bucketFindings("files", { managed: { enabled: true }, custom: { domains: [{ enabled: true }] }, lock: {} }).map((f) => f.text)).toEqual(["files: its public r2.dev address is on", "files: it is served to the public on an address of its own", "files: no lock rule keeps its files from being deleted"]);
    // An answer that does not say it is off is not off.
    expect(bucketFindings("files", { ...good, managed: {} })).toHaveLength(1);
    const e = expectationOf({ ...configs[2], r2_buckets: [{ binding: "BLOBS", bucket_name: "files" }] }), live = new Map([[e.name, liveOf(e)]]);
    const look = (o: { r2: Record<string, unknown>; refuse?: RegExp }) => cloudFindings({ token: TOKEN, account: ACCOUNT, workers: watched([e]), fetch: fakeCloudflare({ live, queues: queuesLive([e]), ...o }) });
    expect((await look({ r2: { "domains/managed": { enabled: true }, "domains/custom": { domains: [] }, lock: { rules: [{ enabled: true }] } } })).findings.map((f) => f.kind)).toEqual(["storage"]);
    expect((await look({ r2: {}, refuse: /lock/ })).unread).toHaveLength(1);
  });

  it("the zone's settings are the ones docs/security/domain.md names, and its id the one the config names", () => {
    const md = readFileSync("docs/security/domain.md", "utf8");
    for (const row of ["| DNSSEC | active |", "| Always Use HTTPS | on |", "| Minimum TLS | 1.2 (TLS 1.3 on) |", "| SSL mode | Full (strict) |", "| Email obfuscation | off |", "10 per 10 s per address", "| Access | `/inbox` and `/tools/admin-key`"]) expect(md).toContain(row);
    expect((configs[2]!.vars as Record<string, string>).MAIL_ZONE_ID).toBe(ZONE.id);
  });

  it("secrets by name only: every one with an expected list, the key list's names without", () => {
    const plainE = expectationOf(configs[1]!);
    const live = liveOf(plainE);
    const withSecret = { ...live.settings, bindings: [...live.settings.bindings!, { type: "secret_text", name: "RELAY_TOKEN" }, { type: "secret_text", name: "STOLEN_KEY" }] };
    expect(driftOf(plainE, withSecret, live.schedules)).toEqual([]);
    const listed = expectationOf(configs[1]!, ["RELAY_TOKEN"]);
    expect(driftOf(listed, withSecret, live.schedules)).toEqual(["kit11: binding secret_text:STOLEN_KEY is live but not in the repository"]);
    const f = workerFindings(plainE, withSecret, live.schedules, new Set(["RELAY_TOKEN"]));
    expect(f.map((x) => x.text)).toEqual(["kit11: 1 secret(s) live that the key list (docs/security/key-management.md) does not name"]);
  });

  it("holds each Worker to its config at the commit it is stamped with; no commit, or one not on main, is a finding", async () => {
    const older = JSON.stringify({ ...configs[0], triggers: { crons: ["1 * * * *"] } });
    const g: RepoGit = { holds: () => true, onMain: (s) => (SHA.startsWith(s) ? SHA : null), show: (_s, f) => (f === "cloud/wrangler.try.jsonc" ? older : readFileSync(f, "utf8")) };
    const { all, live, queues } = everything();
    const look = () => cloudFindings({ token: TOKEN, account: ACCOUNT, workers: watchedWorkers(g, null), zone: ZONE, fetch: fakeCloudflare({ live, queues }) });
    // The live purser-try still has the older cron: no drift although main's config moved on.
    live.set("purser-try", { ...live.get("purser-try")!, schedules: [{ cron: "1 * * * *" }] });
    expect(await look()).toEqual({ findings: [], unread: [] });
    const stamp = (name: string, text: string | null) => { const w = live.get(name)!; live.set(name, { ...w, settings: { ...w.settings, bindings: w.settings.bindings!.flatMap((b) => (b.name !== "GIT_SHA" ? [b] : text === null ? [] : [{ ...b, text }])) } }); };
    stamp("purser-try", "bbbbbbb"); stamp("kit11", null); stamp("purser-cloud", "--output=x");
    expect((await look()).findings.map((f) => f.text)).toEqual([
      "purser-try: the live version names a commit that is not on main",
      "kit11: the live version names no commit, so it was not put there by the deploy",
      "purser-cloud: the live version names no commit, so it was not put there by the deploy",
    ]);
    expect(all.map((e) => e.name).sort()).toEqual(TARGETS.map((t) => t.name).sort());
  });

  it("refuses a bad account id, and what Cloudflare does not answer is never a pass, without the token in the error", async () => {
    await expect(cloudFindings({ token: TOKEN, account: "nope", workers: [] })).rejects.toThrow(/account id/);
    const { all, live, queues } = everything();
    const look = (o: { refuse?: RegExp; paged?: boolean }) => cloudFindings({ token: TOKEN, account: ACCOUNT, workers: watched(all), zone: ZONE, fetch: fakeCloudflare({ live, queues, ...o }) });
    for (const refuse of [/purser-cloud\/settings/, /schedules/, /subdomain/, /workers\/domains/, /queues/, /dnssec/, /workers\/routes/, /min_tls_version/, /firewall_custom/, /http_ratelimit/, /dynamic_redirect/, /access\/apps/]) {
      const r = await look({ refuse });
      expect(r.findings, String(refuse)).toEqual([]);
      expect(r.unread.length, String(refuse)).toBeGreaterThan(0);
      expect(r.unread[0]).toMatch(/answered 404 \(code 10007\)/);
      expect(r.unread.join()).not.toContain(TOKEN);
      expect(r.unread.join()).not.toContain(ACCOUNT);
    }
    // A list of more pages than were read is half a comparison.
    expect((await look({ paged: true })).unread[0]).toMatch(/more than one page/);
  });

  it("for a public log: how many and of what kind, no name; and a live name cannot break out of its line", () => {
    const e = expectationOf(configs[2]!), live = liveOf(e);
    const f = workerFindings(e, { ...live.settings, bindings: [...live.settings.bindings!, { type: "service", name: "X\n::error::boo<b>" }] }, [{ cron: "9 9 * * *" }]);
    expect(briefly(f)).toEqual(["purser-cloud: 2 difference(s) (binding, cron)"]);
    expect(f[0]!.text).toBe("purser-cloud: binding service:X?::error::boo?b? is live but not in the repository");
    expect(plain("a".repeat(500))).toHaveLength(80);
  });

  it("parses JSON with comments and trailing commas, strings with slashes kept", () => {
    expect(parseJsonc('{ // a\n "a": "http://x/*y*/", /* b */ "b": [1, 2,], }')).toEqual({ a: "http://x/*y*/", b: [1, 2] });
  });
});

describe("the daily watch (.github/workflows/live-watch.yml)", () => {
  const wf = parseYaml(readFileSync(".github/workflows/live-watch.yml", "utf8")) as { on: Record<string, unknown>; permissions: unknown; jobs: Record<string, { if?: string; permissions: Record<string, string>; environment?: { name: string }; steps: { if?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> }[] }> };
  it("runs on a schedule, from main only, and may write nothing", () => {
    expect(wf.on.schedule).toHaveLength(1);
    expect(wf.permissions).toEqual({});
    for (const j of Object.values(wf.jobs)) { expect(j.if).toBe("github.ref == 'refs/heads/main'"); expect(Object.values(j.permissions).every((v) => v === "read")).toBe(true); }
  });
  it("the token that can write is not in it; the read token reaches its own two steps, and the public log gets --brief", () => {
    const text = readFileSync(".github/workflows/live-watch.yml", "utf8");
    expect(text).not.toContain("CLOUDFLARE_API_TOKEN");
    expect(readFileSync("scripts/cloud-drift.ts", "utf8")).not.toContain("env.CLOUDFLARE_API_TOKEN");
    expect(JSON.stringify(wf.jobs.served)).not.toContain("secrets.");
    const steps = wf.jobs.account!.steps, holding = steps.filter((x) => JSON.stringify(x).includes("secrets."));
    expect(wf.jobs.account!.environment!.name).toBe("live-watch");
    expect(holding).toHaveLength(2);
    expect(holding[1]!.run).toBe("npm run cloud:drift -- --brief");
    // Without a token nothing is asked: every step after the question waits for its answer.
    expect(steps.slice(steps.indexOf(holding[0]!) + 1).every((x) => x.if === "steps.asked.outputs.go == 'yes'")).toBe(true);
  });
});

describe("the live script held to the built bundle (P10-020)", () => {
  const h = (s: string) => createHash("sha384").update(s).digest("base64");
  const bundle = [{ path: "worker/entry.js", sha384: h("export default {}") }, { path: "worker/chunk-a.js", sha384: h("export const a = 1") }, { path: "assets/index.html", sha384: h("<html>") }];
  const serve = (parts: Record<string, string>) => async () => {
    const form = new FormData();
    for (const [k, v] of Object.entries(parts)) form.append(k, new Blob([v], { type: "application/javascript+module" }), k);
    return new Response(form);
  };
  it("the modules as built: no drift", async () => {
    expect(await deployedScriptDrift({ token: TOKEN, account: ACCOUNT, name: "purser-try", entry: "entry.js", bundle, fetch: serve({ "entry.js": "export default {}", "chunk-a.js": "export const a = 1" }) })).toEqual([]);
  });
  it("the refusal: a changed module, an extra one, a missing one", async () => {
    const d = await deployedScriptDrift({ token: TOKEN, account: ACCOUNT, name: "purser-try", entry: "entry.js", bundle, fetch: serve({ "entry.js": "export default { evil: 1 }", "extra.js": "x" }) });
    expect(d).toEqual(["purser-try: module entry.js live is not the built and attested one", "purser-try: module extra.js is live but not in the built bundle", "purser-try: module chunk-a.js of the built bundle is not live"]);
  });
  it("Cloudflare naming a module ./name is the same module; a redirect is refused, so the token goes nowhere else", async () => {
    let init: RequestInit | undefined;
    const f = async (_u: string, i?: RequestInit) => { init = i; return serve({ "entry.js": "export default {}", "./chunk-a.js": "export const a = 1" })(); };
    expect(await deployedScriptDrift({ token: TOKEN, account: ACCOUNT, name: "purser-try", entry: "entry.js", bundle, fetch: f })).toEqual([]);
    expect(init?.redirect).toBe("error");
  });
  it("a single-module answer is the entry; an unreadable one fails", async () => {
    const one = [{ path: "worker/index.js", sha384: h("x") }];
    expect(await deployedScriptDrift({ token: TOKEN, account: ACCOUNT, name: "kit11", entry: "index.js", bundle: one, fetch: async () => new Response("x") })).toEqual([]);
    await expect(deployedScriptDrift({ token: TOKEN, account: ACCOUNT, name: "kit11", entry: "index.js", bundle: one, fetch: async () => new Response("no", { status: 403 }) })).rejects.toThrow(/403/);
  });
});
