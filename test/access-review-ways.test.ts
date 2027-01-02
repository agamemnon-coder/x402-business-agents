// The access review lists every way in and every place data goes to (24 Dec 2026, governance; cloud/src/accessWays.ts).
// The refusals first: a hook, a link or an alert address added or removed after the owner looked, and the sign-off is
// refused; a link that ended is not listed; no secret and no full address is in the answer; another company's never
// appear. A key rotation changes stored text and not the fingerprint. Then the guard: every table of the cloud that
// carries a company's id is in the review, or left out here with a reason. No network.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { accessList, fingerprintOf, lastSignOff } from "../cloud/src/accessReviewSign.js";
import { sealField } from "../cloud/src/sealedFields.js";
import { TENANT_TABLES } from "../cloud/src/tenant.js";
import { accessReviewChallengeOf } from "../src/lib/challengeDomain.js";
import { addPerson, cloudAssertion, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { schemaTables } from "./support/schemaTables.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
beforeEach(async () => { c = testCloud(); A = await c.tenant("ways-co"); B = await c.tenant("else-co"); });
afterEach(() => c.close());

const NOW = () => c.clock.now.toISOString();
const IN = (days: number) => new Date(c.clock.now.getTime() + days * 86_400_000).toISOString();
const put = (table: string, row: Record<string, unknown>) =>
  c.env.sql.run(`INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`, Object.values(row) as never);
const SECRET = "xoxb-never-shown-7c1f", PHONE = "+31612345678", MAIL = "alerts@northwind.example";
const HOOK = `https://hooks.slack.com/services/T000/B000/${SECRET}`;

/** One of everything, for a company: every way in and every way out, each stored as the code stores it. */
async function fill(t: TestTenant, tag: string) {
  const T = { tenant_id: t.id };
  await put("headless_auditor_links", { ...T, id: `al_${tag}`, label: `Audit ${tag}`, created_by: t.owner, created_at: NOW(), expires_at: IN(7) });
  await put("headless_channel_links", { ...T, id: `cl_${tag}`, channel: "slack", external_id: `T-${tag}`, linked_by: t.owner, linked_at: NOW() });
  await put("headless_email_senders", { ...T, id: `es_${tag}`, sender_sha256: "ab".repeat(32), masked: `j***@${tag}.example`, added_by: t.owner, added_at: NOW() });
  await put("headless_delegations", { ...T, id: `dg_${tag}`, deputy_user: t.owner, max_cents: 80_000, currency: "EUR", starts_at: NOW(), ends_at: IN(7), terms_json: "{}", terms_sha256: `terms-${tag}`, cfo_user: t.owner, credential_id: "x", signed_at: NOW() });
  await put("webhooks", { ...T, id: "main", url: `https://hook.${tag}.example/in?token=${SECRET}`, secret: await sealField("webhooks", t.id, "main", SECRET), created_at: NOW(), created_by: t.owner });
  await put("chat_hooks", { ...T, id: "slack", url: await sealField("chat_hooks", t.id, "slack", HOOK), created_at: NOW(), created_by: t.owner });
  for (const [id, channel, target] of [["at_1", "whatsapp", PHONE], ["at_2", "email", MAIL]] as const) await put("alert_targets", { ...T, id: `${id}_${tag}`, channel, target: await sealField("alert_targets", t.id, `${id}_${tag}`, target), created_at: NOW(), created_by: t.owner });
  await put("headless_push_subs", { ...T, id: `ps_${tag}`, user_id: t.owner, endpoint: "push.example", p256dh: "", auth: await sealField("headless_push_subs", t.id, `ps_${tag}`, SECRET), created_at: NOW() });
  await put("evidence_sinks", { ...T, id: "main", endpoint: "https://s3.example.com", bucket: `b-${tag}`, region: "eu", prefix: "purser", access_key_id: "AKIDNEVERSHOWN", credential: await sealField("evidence_sinks", t.id, "main", SECRET), created_at: NOW(), created_by: t.owner });
  await put("books_connections", { ...T, provider: "xero", status: "connected", account_ref: `org-${tag}-4321`, access_sealed: SECRET, refresh_sealed: SECRET, connected_by: t.owner, connected_at: NOW(), updated_at: NOW() });
}
const print = async (t = A) => fingerprintOf(await accessList(c.env.sql, t.id, c.clock.now));
const read = async (t = A) => c.req("GET", "/v1/access-review", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) });

describe("a list that changed is not signed", () => {
  it("each way in or out, taken away after the owner looked: 409, for the challenge and for a signature already made", async () => {
    await fill(A, "ann");
    const gone: Record<string, string> = {
      headless_auditor_links: "UPDATE headless_auditor_links SET revoked_at = 'x' WHERE tenant_id = ?", headless_channel_links: "UPDATE headless_channel_links SET removed_at = 'x' WHERE tenant_id = ?",
      headless_email_senders: "UPDATE headless_email_senders SET removed_at = 'x' WHERE tenant_id = ?", headless_delegations: "UPDATE headless_delegations SET revoked_at = 'x' WHERE tenant_id = ?",
      webhooks: "DELETE FROM webhooks WHERE tenant_id = ?", chat_hooks: "DELETE FROM chat_hooks WHERE tenant_id = ?", alert_targets: "DELETE FROM alert_targets WHERE channel = 'email' AND tenant_id = ?",
      headless_push_subs: "UPDATE headless_push_subs SET removed_at = 'x' WHERE tenant_id = ?", evidence_sinks: "DELETE FROM evidence_sinks WHERE tenant_id = ?", books_connections: "UPDATE books_connections SET status = 'disconnected' WHERE tenant_id = ?",
    };
    for (const [table, q] of Object.entries(gone)) {
      const seen = (await read()).json.fingerprint as string;
      const ch = await c.req("POST", "/v1/access-review/challenge", { key: A.session, body: { fingerprint: seen } });
      expect(ch.status, table).toBe(200);
      await c.env.sql.run(q, [A.id]);
      const again = await c.req("POST", "/v1/access-review/challenge", { key: A.session, body: { fingerprint: seen } });
      expect([table, again.status, again.json.code]).toEqual([table, 409, "list_changed"]);
      const sent = await c.req("POST", "/v1/access-review/sign-off", { key: A.session, body: { challenge_id: ch.json.challenge_id, credential_id: A.ownerPasskey.credential_id, assertion: cloudAssertion(A.ownerPasskey, await accessReviewChallengeOf(ch.json.statement as string)) } });
      expect([table, sent.status]).toEqual([table, 409]);
    }
    expect(await lastSignOff(c.env.sql, A.id)).toBeNull();
  });

  it("an alert address or a chat hook replaced by another one is another list too", async () => {
    await fill(A, "ann");
    const f0 = await print();
    c.clock.now = new Date(c.clock.now.getTime() + 1000);
    const h = await stepUpHeaders(c, A.session, A.ownerPasskey);
    const r = await c.req("POST", "/v1/chat-hooks/slack", { key: A.session, headers: h, body: { url: "https://hooks.slack.com/services/T0000TEST/B0000TEST/abcdefghijklmnop" } });
    expect(r.status, JSON.stringify(r.json)).toBeLessThan(300);
    expect(await print()).not.toBe(f0);
  });

  it("a key rotation is not a change: the same addresses, sealed again, give the same fingerprint", async () => {
    await fill(A, "ann");
    const f0 = await print(), before = await c.env.sql.all("SELECT target FROM alert_targets WHERE tenant_id = ?", [A.id]);
    await c.env.sql.run("UPDATE alert_targets SET target = ? WHERE tenant_id = ? AND id = 'at_1_ann'", [await sealField("alert_targets", A.id, "at_1_ann", PHONE), A.id]);
    await c.env.sql.run("UPDATE chat_hooks SET url = ?, consecutive_failures = 3, last_attempt_at = 'x' WHERE tenant_id = ?", [await sealField("chat_hooks", A.id, "slack", HOOK), A.id]);
    await c.env.sql.run("UPDATE books_connections SET access_sealed = 'other', updated_at = 'x' WHERE tenant_id = ?", [A.id]);
    expect(await c.env.sql.all("SELECT target FROM alert_targets WHERE tenant_id = ?", [A.id])).not.toEqual(before);
    expect(await print()).toBe(f0);
  });
});

describe("what the review does not show", () => {
  it("an ended, revoked, used or cancelled link", async () => {
    await fill(A, "ann");
    const T = { tenant_id: A.id };
    await put("headless_auditor_links", { ...T, id: "al_ended", label: "Ended", created_by: A.owner, created_at: NOW(), expires_at: NOW() });
    await put("headless_auditor_links", { ...T, id: "al_revoked", label: "Revoked", created_by: A.owner, created_at: NOW(), expires_at: IN(3), revoked_at: NOW() });
    await put("headless_delegations", { ...T, id: "dg_ended", deputy_user: A.owner, max_cents: 1, currency: "EUR", starts_at: NOW(), ends_at: NOW(), terms_json: "{}", terms_sha256: "old", cfo_user: A.owner, credential_id: "x", signed_at: NOW() });
    // A person who enrolled: their invite was used, so it is no way in any more.
    await addPerson(c, "ways-co", A.session, "viewer", "Vic Viewer");
    const l = await accessList(c.env.sql, A.id, c.clock.now);
    expect(l.links.map((x) => x.id)).toEqual(["al_ann", "cl_ann", "es_ann", "dg_ann"]);
    // And an invite nobody used yet is one, until it is used or ends.
    const h = await stepUpHeaders(c, A.session, A.ownerPasskey);
    const u = await c.req("POST", "/v1/users", { key: A.session, headers: h, body: { role: "clerk", display_name: "Ivy Invited" } });
    expect((await c.req("POST", `/v1/users/${u.json.id}/enrolment`, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) })).status).toBe(201);
    expect((await accessList(c.env.sql, A.id, c.clock.now)).links.filter((x) => x.kind === "invite").map((x) => [x.name, x.can])).toEqual([["Ivy Invited", "add one passkey and sign in"]]);
    expect((await accessList(c.env.sql, A.id, new Date(IN(60)))).links.map((x) => x.kind)).toEqual(["chat_link", "ask_mail"]);
  });

  it("a secret, a token, a full phone number or a full address: masked in the answer and in the CSV", async () => {
    await fill(A, "ann");
    const r = await read();
    expect(r.status).toBe(200);
    const csv = await (await c.req("GET", "/v1/access-review.csv", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) })).res.text();
    for (const text of [JSON.stringify(r.json), csv]) for (const hidden of [SECRET, PHONE, MAIL, "AKIDNEVERSHOWN", "token=", "/services/", "org-ann-4321"]) expect(text, hidden).not.toContain(hidden);
    expect((r.json.outlets as { kind: string; to: string }[]).map((o) => [o.kind, o.to])).toEqual([["webhook", "hook.ann.example"], ["slack", "hooks.slack.com"], ["alert", "+31*******78"], ["alert", "a***@northwind.example"], ["push", "push.example"], ["evidence", "s3.example.com/b-ann/purser"], ["connected", "…4321"]]);
  });

  it("another company's links and addresses, in either direction", async () => {
    await fill(A, "ann"); await fill(B, "bob");
    const [a, b] = [JSON.stringify((await read(A)).json), JSON.stringify((await read(B)).json)];
    for (const x of ["al_bob", "cl_bob", "es_bob", "dg_bob", "hook.bob.example", "bob.example", "b-bob", "ps_bob", B.id]) expect(a, x).not.toContain(x);
    for (const x of ["al_ann", "cl_ann", "es_ann", "dg_ann", "hook.ann.example", "b-ann", "ps_ann", A.id]) expect(b, x).not.toContain(x);
    const mine = await print(A);
    await c.env.sql.run("DELETE FROM webhooks WHERE tenant_id = ?", [B.id]);
    expect(await print(A)).toBe(mine);
  });
});

describe("what it does show", () => {
  it("a delegation says that it never lets anyone approve; the sign-off keeps how many of each; the CSV has every list and the last sign-off", async () => {
    await fill(A, "ann");
    const r = await read();
    expect((r.json.links as { kind: string; can: string }[]).find((x) => x.kind === "delegation")!.can).toBe("prepare payments up to EUR 800.00, never approve");
    const csvOf = async () => (await (await c.req("GET", "/v1/access-review.csv", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) })).res.text()).trim().split("\r\n");
    expect((await csvOf()).at(-1)).toMatch(/^"last_sign_off".*"never","",""$/);
    const ch = await c.req("POST", "/v1/access-review/challenge", { key: A.session, body: { fingerprint: r.json.fingerprint } });
    const s = await c.req("POST", "/v1/access-review/sign-off", { key: A.session, body: { challenge_id: ch.json.challenge_id, credential_id: A.ownerPasskey.credential_id, assertion: cloudAssertion(A.ownerPasskey, await accessReviewChallengeOf(ch.json.statement as string)) } });
    expect(s.status, JSON.stringify(s.json)).toBe(200);
    expect(await lastSignOff(c.env.sql, A.id)).toMatchObject({ links: 4, outlets: 7 });
    const lines = await csvOf();
    expect([...new Set(lines.slice(1).map((l) => l.split(",")[0]))]).toEqual(['"people"', '"api_keys"', '"links"', '"data_goes_to"', '"last_sign_off"']);
    expect(lines.at(-1)).toMatch(/^"last_sign_off","Owner".*"this list","",""$/);
    expect(new Set(lines.slice(1).map((l) => l.split(/,(?=")/).length))).toEqual(new Set([13]));
    await c.env.sql.run("DELETE FROM webhooks WHERE tenant_id = ?", [A.id]);
    expect((await csvOf()).at(-1)).toMatch(/"another list","",""$/);
  });

  it("a sign-off from before this list was longer says that it did not hold links and places", async () => {
    await put("security_events", { tenant_id: A.id, id: "old1", at: NOW(), kind: "access_review.signed", actor: A.owner, detail_json: JSON.stringify({ fingerprint: "ab".repeat(32), people: 1, keys: 1, agents: 0 }) });
    expect(await lastSignOff(c.env.sql, A.id)).toMatchObject({ people: 1, links: null, outlets: null });
  });
});

// The guard: a new table that carries a company's id is read here, or named with a reason. Forgetting one fails the build.
const LISTED = ["api_keys", "users", "credentials", "identity_links", "people_access", "agent_passports", "enrolments", "headless_auditor_links", "headless_channel_links", "headless_email_senders", "headless_delegations",
  "webhooks", "chat_hooks", "alert_targets", "headless_push_subs", "evidence_sinks", "oauth_connections", "books_connections", "awx_accounts", "company_claude"];
const OWN = "the company's own records: nobody gets in and nothing leaves by them";
const SETTING = "a setting or a choice, not a way in or out";
const SHORT = "a one-time value that ends within minutes and works only with a sign-in or a passkey";
const GUARD = "the guard's, seal's or key log's own record";
const LEFT_OUT: Record<string, string> = {
  ...Object.fromEntries(["vendors", "invoices", "payments", "transactions", "object_history", "documents", "ledger_entries", "ledger_lines", "audit_rows", "inbound_mail", "erasures", "push_log", "runner_health", "authority_maps", "compliance_summaries", "money_loops", "invoice_work", "supplier_list", "shadow_marks", "claude_reads", "claude_reads_next", "sandbox_generated", "time_told", "intake_counts", "filed_payouts", "autopilot_runs", "monthly_digests", "idempotency_keys", "agent_models_seen", "a2a_tasks", "headless_asks", "headless_quarantine", "headless_kyb", "agent_spend_nonces", "agent_spend_days", "agent_spend_months", "agent_spend_asks", "agent_status_entries", "alert_deliveries", "books_pushes", "exports", "evidence_outbox", "evidence_cursors", "export_links_used", "legal_holds", "sealed_files", "storage_use", "security_events", "security_log", "security_checkpoints", "security_findings", "engine_companies", "engine_checkpoint_anchor_sigs", "engine_checkpoint_anchors", "engine_checkpoint_resets", "engine_placements", "pilot_feedback", "pilot_program", "pilot_releases", "pilot_window", "pilot_agreement", "pilot_end", "pilot_five", "pilot_five_events", "pilot_five_reports", "pilot_five_standins", "pilot_kyb"].map((t) => [t, OWN])),
  ...Object.fromEntries(["security_settings", "digest_settings", "ask_settings", "company_modes", "console_pages", "key_ip_allowlist", "passkey_aaguid_policy", "security_choices", "sync_channel_settings", "payment_stops", "tenant_pq_policy", "target_activations", "try_ask_rules"].map((t) => [t, SETTING])),
  ...Object.fromEntries(["challenges", "oauth_codes", "oauth_states", "oidc_states", "sync_channel_nonces", "pending_changes"].map((t) => [t, SHORT])),
  ...Object.fromEntries(["key_uses", "guard_actions", "guard_baselines", "guard_canaries", "guard_incidents", "guard_log", "guard_proposals", "guard_runs", "keylog_anchors", "keylog_heads", "approval_log_anchors", "approval_log_leaves", "file_seal_state", "paper_seal_state", "account_mark_state", "tenant_deks", "closing_keys", "engine_checkpoint_keys", "engine_file_keys", "approval_key_revocations", "device_revocations"].map((t) => [t, GUARD])),
  ...Object.fromEntries(["try_companies", "try_resv", "try_second_invites"].map((t) => [t, "the public demo's companies only, which end by themselves"])),
  ...Object.fromEntries(["alert_targets_with_ntfy", "identity_links_next", "inbound_mail_next", "books_pushes_next", "key_uses_next", "tenant_deks_0045", "users_with_clerk"].map((t) => [t, "a migration's own step: renamed to the table it replaces"])),
  agent_delegations: "a sub-agent spends only inside its passport's limits, and ends with it: the passport is listed",
  agent_cards: "a test card an agent may ask to use, inside its passport: no way to read, and nothing leaves by it",
  card_actions: OWN, card_designs: SETTING, card_reads: OWN,
  recovery_requests: "the platform's recovery: its key is in api_keys, which is listed",
  sessions: "a listed person's sign-in, made with their passkey; it ends within a day, and at once when they are deactivated",
  tenant_keys: "the company's own key service: it unwraps a key and is never sent the company's data",
  api_key_bindings: "which key pair a listed API key also asks for: it opens nothing by itself, it only makes that key harder to use (cloud/src/dpop.ts)",
  company_quotas: "how many people, invites and keys the company may make in a day: a number, no way in; each one made is listed itself (cloud/src/companyQuota.ts)",
  sign_in_places: "from which browser and country a listed person signed in: it opens nothing, a new one asks for the passkey again (cloud/src/newPlace.ts)",
  session_places: "where a listed person's session was signed in; the session itself ends within a day (cloud/src/newPlace.ts)",
  approval_browsers: "on which browser a payment was signed, as a mark: it opens and approves nothing (cloud/src/sameBrowser.ts)",
  oauth_revocations: "a connection the company ended: what is kept only asks the provider to end it too, and goes within days (cloud/src/connectEnd.ts)",
  key_renewals: "the hash of the next secret of an API key, which is listed: it opens nothing until the key itself takes it",
  sync_channel_keys: "the public keys of the company's own runner: it pushes with an API key, which is listed",
  // 25 Dec 2026, with the governance and the engine's feed.
  ...Object.fromEntries(["a2a_corrections", "announced_told", "approvals_ended", "runner_ended", "books_repairs", "books_set_aside", "breach_events", "breach_notices", "copies_elsewhere", "engine_events", "engine_feed_alarms", "engine_feed_heads", "engine_feeds", "engine_key_prints", "engine_refused_open",
    "finder_answers", "supplier_questions", "told_messages", "incident_entries", "mail_ends", "pilot_agreement_texts", "pilot_agreement_withdrawals", "pilot_answers", "note_answers", "own_read_consents", "pilot_next"].map((t) => [t, OWN])),
  cfo_old_passkeys: "a CFO's passkey an owner removed: it signs nobody in and approves nothing, it only stops what takes the CFO's place (cloud/src/cfoStop.ts)",
  book_codes: SETTING,
  book_export_codes: SETTING,
  self_pay_runs: "why an invoice was or was not paid by the CFO's own signed rule: a record, it opens nothing (cloud/src/selfPayRun.ts)",
  self_pay_kept: "one hash of that rule, so that a restored engine never brings an older one back: it opens nothing and only ever switches off (cloud/src/engine/selfPayKept.ts)",
  key_checks: "who was asked for their key in a call, and how it ended: the answer takes the person's own passkey, which is listed, and opens nothing (cloud/src/askKey.ts)",
  payday_settings: "on which day the company pays, and at what hour it is told: it files and pays nothing, and opens no way in or out (cloud/src/payday.ts)",
  book_exports: "which files were made for the bookkeeping package, by whom: a record, it opens nothing (cloud/src/bookFiles.ts)",
  headless_delegation_proofs: "the signature under a delegation, which is listed: public data that opens nothing",
  pilot_leak_contacts: "whom Purser calls when the company's data may have leaked: a person does, and nothing is sent there by itself",
};

describe("the guard: no table with a company's id is forgotten", () => {
  it("is listed in the review, or left out with a reason; and no name here is stale", () => {
    const cloud = [...schemaTables()].filter(([, x]) => x.columns.has("tenant_id") && [...x.files].some((f) => f.startsWith("cloud/"))).map(([n]) => n);
    const all = new Set([...cloud, ...TENANT_TABLES, "oauth_connections", "books_connections"]);
    expect([...all].filter((t) => !LISTED.includes(t) && !LEFT_OUT[t]).sort()).toEqual([]);
    expect([...LISTED, ...Object.keys(LEFT_OUT)].filter((t) => !all.has(t)).sort()).toEqual([]);
    expect(LISTED.filter((t) => LEFT_OUT[t])).toEqual([]);
  });
});
