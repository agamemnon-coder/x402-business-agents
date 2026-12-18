// Invoices by e-mail for one company (18 Dec 2026): Cloudflare Email Routing on in.purseragent.com takes only literal
// addresses (a catch-all is the apex's alone), so each company gets one rule, <slug>@in.purseragent.com -> the
// purser-cloud Worker, which files the mail into that company's inbox (cloud/src/mail.ts slugOf, cloud/src/edge/inbox.ts).
//
//   npm run cloud:mail-route -- <slug>            add the rule (nothing if it is there already)
//   npm run cloud:mail-route -- <slug> --remove   remove it
//
// Needs CLOUDFLARE_API_TOKEN with Zone > Email Routing Rules > Edit on purseragent.com (never printed). It touches only
// rules whose one matcher is <slug>@in.purseragent.com: the apex's own rules and its catch-all are never read for change.
const DOMAIN = "in.purseragent.com", ZONE = "purseragent.com", WORKER = "purser-cloud";
const API = "https://api.cloudflare.com/client/v4";

const [slug, flag] = process.argv.slice(2);
if (!slug || !/^[a-z0-9][a-z0-9-]{1,40}$/.test(slug)) {
  console.error("usage: npm run cloud:mail-route -- <company slug> [--remove]  (lowercase letters, digits, hyphens)");
  process.exit(2);
}
const token = process.env.CLOUDFLARE_API_TOKEN;
if (!token) { console.error("set CLOUDFLARE_API_TOKEN (Zone > Email Routing Rules > Edit on purseragent.com)"); process.exit(2); }
const address = `${slug}@${DOMAIN}`;

async function cf<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(API + path, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.body ? { "content-type": "application/json" } : {}) } });
  const j = (await r.json()) as { success: boolean; errors?: { message: string }[]; result: T };
  if (!j.success) throw new Error(`${init.method ?? "GET"} ${path}: ${(j.errors ?? []).map((e) => e.message).join("; ") || r.status}`);
  return j.result;
}

interface Rule { id: string; matchers: { type: string; field?: string; value?: string }[]; actions: { type: string; value?: string[] }[] }
const zones = await cf<{ id: string }[]>(`/zones?name=${ZONE}`);
if (!zones[0]) throw new Error(`no zone ${ZONE}`);
const z = zones[0].id;
const rules: Rule[] = [];
for (let page = 1; page < 20; page++) {
  const got = await cf<Rule[]>(`/zones/${z}/email/routing/rules?per_page=50&page=${page}`);
  rules.push(...got);
  if (got.length < 50) break;
}
const mine = rules.filter((r) => r.matchers.length === 1 && r.matchers[0]!.type === "literal" && r.matchers[0]!.value?.toLowerCase() === address);

if (flag === "--remove") {
  for (const r of mine) await cf(`/zones/${z}/email/routing/rules/${r.id}`, { method: "DELETE" });
  console.log(mine.length ? `removed: ${address}` : `no rule for ${address}`);
} else if (mine.some((r) => r.actions.some((a) => a.type === "worker" && a.value?.includes(WORKER)))) {
  console.log(`already routed: ${address} -> ${WORKER}`);
} else {
  await cf(`/zones/${z}/email/routing/rules`, { method: "POST", body: JSON.stringify({
    name: `Purser inbox: ${slug}`, enabled: true,
    matchers: [{ type: "literal", field: "to", value: address }],
    actions: [{ type: "worker", value: [WORKER] }],
  }) });
  console.log(`routed: ${address} -> ${WORKER}`);
}
