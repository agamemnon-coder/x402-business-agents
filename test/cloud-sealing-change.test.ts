// A planned change of Purser Cloud's sealing keys without the old value at hand (P04-022; cloud/src/sealingChange.ts): the
// next key beside the current one, a few data keys a day, and a day from which the old one may go. The refusals are the
// point: a wrong next key, a wrong id, a missing or wrong old key change nothing, and nothing becomes unreadable.
// Made-up keys and data, no network.
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sqliteSql } from "../cloud/src/node.js";
import { SCHEMA } from "../cloud/src/schema.js";
import { aadOf, NEXT_REFUSED, plannedKeyring, sealKeyring, sealWith, sealingKeyId, unsealWith } from "../cloud/src/sealed.js";
import { fieldKeyring, openField, resealAll, sealField } from "../cloud/src/sealedFields.js";
import { sealedFiles, type SealedFiles } from "../cloud/src/sealedFiles.js";
import { KEEP_DAYS, noteSealingChanges, sealingKeyReport } from "../cloud/src/sealingChange.js";
import { useSealingKeys, type SealingEnv } from "../cloud/src/sealingEnv.js";
import type { Sql } from "../cloud/src/store.js";
import { dekPqKeyId, hybridWrapDeks, REWRAP_PER_RUN, SealingKeyMismatch, useDekPqKey } from "../cloud/src/tenantDek.js";
import { useTenantKeys } from "../cloud/src/tenantKeys.js";
import { sealingKeyCli } from "../src/cli/sealingKey.js";
import { loadXwing } from "../src/crypto/xwingLean.js";
import { memBlobs } from "./support/memBlobs.js";

/** Test values, not secrets. */
const key = (n: number) => Buffer.alloc(32, n).toString("base64");
const OLD = key(61), NEXT = key(62), STRANGER = key(63), PQ = key(71), PQ_NEXT = key(72);
const A = "t_northwind01", B = "t_southwind01";
const INVOICE = new TextEncoder().encode("%PDF-1.7 a made-up invoice");
const doc = (t: string) => `t/${t}/docs/${createHash("sha256").update(INVOICE).digest("hex")}`;

let sql: Sql & { close(): void }, files: SealedFiles, now: Date, errors: string[], hook: string;
beforeAll(loadXwing);
beforeEach(async () => {
  errors = [];
  vi.spyOn(console, "error").mockImplementation((l: string) => { errors.push(String(l)); });
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  sql = sqliteSql(":memory:");
  await sql.exec(SCHEMA);
  now = new Date("2026-12-25T09:00:00Z");
  files = sealedFiles(memBlobs().store, sql, { now: () => now });
  use({ OAUTH_TOKEN_KEY: OLD });
  for (const [i, t] of [A, B].entries()) await sql.run("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, ?, 'en', '2026-12-01')", [t, `company-${i}`, `Company ${i}`]);
  hook = await sealField("webhooks", A, "w1", "whsec-made-up");
  await sql.run("INSERT INTO webhooks (tenant_id, id, url, secret, created_at, created_by) VALUES (?, 'w1', 'https://hooks.example/a', ?, '2026-12-01', 'u')", [A, hook]);
  await files.put(doc(A), INVOICE);
  await files.put(doc(B), INVOICE);
});
afterEach(() => { vi.restoreAllMocks(); useSealingKeys({}, sql); useDekPqKey(null, null); useTenantKeys(null); sql.close(); });
const use = (e: SealingEnv) => { useSealingKeys(e, sql); };
const planned = async (next = NEXT): Promise<SealingEnv> => ({ OAUTH_TOKEN_KEY: OLD, OAUTH_TOKEN_KEY_NEXT: next, OAUTH_TOKEN_KEY_NEXT_ID: await sealingKeyId(next) });
/** What the Worker's daily job does with the sealing keys. */
async function daily(): Promise<void> {
  const r = await resealAll(sql, now), ring = await fieldKeyring();
  const h = ring ? await hybridWrapDeks(sql, ring, now) : { wrapped: 0 };
  await noteSealingChanges(sql, now, { OAUTH_TOKEN_KEY: r.rewrapped, PURSER_DEK_PQ_KEY: h.wrapped });
}
const opensAll = async () => {
  expect(await openField("webhooks", A, "w1", (await sql.first<{ secret: string }>("SELECT secret FROM webhooks WHERE id = 'w1'"))!.secret)).toBe("whsec-made-up");
  for (const t of [A, B]) expect(await files.get(doc(t))).toEqual(INVOICE);
};
const wrappings = () => sql.all<{ id: string; wrapped: string; kek_id: string }>("SELECT id, wrapped, kek_id FROM tenant_deks ORDER BY id");
const report = async (setting = "OAUTH_TOKEN_KEY") => (await sealingKeyReport(sql, now)).find((r) => r.setting === setting)!;
const later = (days: number) => { now = new Date(now.getTime() + days * 864e5); };

describe("a planned change of OAUTH_TOKEN_KEY", () => {
  it("from the next key set to the old one gone: everything opens at each step, and the report says when", async () => {
    // A value the old key sealed itself, from before companies had data keys.
    const ring0 = await sealKeyring(OLD);
    await sql.run("INSERT INTO alert_targets (tenant_id, id, channel, target, created_at, created_by) VALUES (?, 'at1', 'email', ?, '2026-11-01', 'u')", [B, await sealWith(ring0, "fields", "cfo@company.example", `purser-field|alert_targets|target|${B}|at1`)]);
    expect(await report()).toMatchObject({ state: "none", old: null });
    use(await planned());
    await opensAll();
    expect(await report()).toMatchObject({ state: "moving", data_keys: 3, values: 1, old_key_may_go: null, may_go_now: false });
    await daily();
    await opensAll();
    expect((await wrappings()).every((w) => w.kek_id !== ring0.current.id)).toBe(true);
    expect(await report()).toMatchObject({ state: "free", data_keys: 0, values: 0, moved: 3, began_at: "2026-12-25T09:00:00.000Z", old_key_may_go: "2027-01-24T09:00:00.000Z", may_go_now: false });
    later(KEEP_DAYS - 1);
    await daily();
    expect((await report()).may_go_now).toBe(false);
    later(1);
    expect((await report()).may_go_now).toBe(true);
    const events = (await sql.all<{ detail_json: string }>("SELECT detail_json FROM security_log WHERE kind = 'admin.action' ORDER BY seq")).map((r) => (JSON.parse(r.detail_json) as { what: string }).what);
    expect(events).toEqual(["sealing_key_change_began", "sealing_key_change_done"]);
    // The end: the next key takes the setting's place, first beside itself, then alone.
    use({ ...(await planned()), OAUTH_TOKEN_KEY: NEXT });
    await opensAll();
    use({ OAUTH_TOKEN_KEY: NEXT });
    await opensAll();
    expect(await report()).toMatchObject({ state: "none", why: null });
    for (const l of errors) for (const k of [OLD, NEXT]) expect(l).not.toContain(k);
  });

  it("refuse: a next key without its id, with another key's id, or that does not read; the current key goes on sealing", async () => {
    const before = await wrappings();
    for (const [env, why] of [
      [{ OAUTH_TOKEN_KEY_NEXT: NEXT }, NEXT_REFUSED.id],
      [{ OAUTH_TOKEN_KEY_NEXT: NEXT, OAUTH_TOKEN_KEY_NEXT_ID: await sealingKeyId(STRANGER) }, NEXT_REFUSED.id],
      [{ OAUTH_TOKEN_KEY_NEXT: "not a key", OAUTH_TOKEN_KEY_NEXT_ID: "AAAAAAAA" }, NEXT_REFUSED.unread],
      [{ ...(await planned()), OAUTH_TOKEN_KEY_PREVIOUS: STRANGER }, NEXT_REFUSED.previous],
    ] as [SealingEnv, string][]) {
      use({ OAUTH_TOKEN_KEY: OLD, ...env });
      expect(await report()).toMatchObject({ state: "waiting", why });
      await daily();
      await opensAll();
      expect(await wrappings()).toEqual(before);
      expect((await fieldKeyring())!.current.id).toBe(await sealingKeyId(OLD));
    }
  });

  it("refuse: a wrong current key beside a right next one moves nothing and makes no new data key; the right one back, it goes on", async () => {
    const before = await wrappings();
    use({ ...(await planned()), OAUTH_TOKEN_KEY: STRANGER });
    await daily();
    expect(await wrappings()).toEqual(before);
    expect(await report()).toMatchObject({ state: "stopped", why: expect.stringContaining(await sealingKeyId(OLD)), old_key_may_go: null, may_go_now: false });
    await expect(sealField("webhooks", B, "w2", "whsec-new")).rejects.toBeInstanceOf(SealingKeyMismatch);
    expect(errors.some((l) => l.includes("sealing_key_mismatch"))).toBe(true);
    use(await planned());
    await opensAll();
    await daily();
    await opensAll();
    expect((await report()).state).toBe("free");
  });

  it("refuse: without the current key the next one alone is not used at all", async () => {
    use({ ...(await planned()), OAUTH_TOKEN_KEY: undefined });
    expect(await fieldKeyring()).toBeNull();
    const before = await wrappings();
    await daily();
    expect(await wrappings()).toEqual(before);
    use({ OAUTH_TOKEN_KEY: OLD });
    await opensAll();
  });

  it("refuse: a data key that does not open under the old key stays as it is, and the old key may not go", async () => {
    const w = (await wrappings())[0]!;
    await sql.run("UPDATE tenant_deks SET wrapped = ? WHERE id = ?", [w.wrapped.slice(0, -4) + "AAAA", w.id]);
    const broken = (await wrappings()).find((x) => x.id === w.id)!;
    use(await planned());
    await daily();
    expect((await wrappings()).find((x) => x.id === w.id)).toEqual(broken);
    expect(await report()).toMatchObject({ state: "moving", data_keys: 1, old_key_may_go: null });
  });

  it("what a key declared lost sealed does not wait for the old key: it opens with neither, and the change still ends", async () => {
    const lost = await sealingKeyId(STRANGER), ring = await sealKeyring(STRANGER), { sealUnderDek } = await import("../cloud/src/tenantDek.js");
    const other = sqliteSql(":memory:");
    await other.exec(SCHEMA);
    await sealUnderDek(other, ring, "t_lostco0001", "oauth", "v", "aad");
    const w = (await other.first<Record<string, string | number | null>>("SELECT * FROM tenant_deks"))!;
    other.close();
    await sql.run(`INSERT INTO tenant_deks (${Object.keys(w).join(", ")}) VALUES (${Object.keys(w).map(() => "?").join(", ")})`, Object.values(w));
    await sql.run("INSERT INTO alert_targets (tenant_id, id, channel, target, created_at, created_by) VALUES (?, 'at9', 'email', ?, '2026-11-01', 'u')", [B, await sealWith(ring, "fields", "cfo@company.example", `purser-field|alert_targets|target|${B}|at9`)]);
    use(await planned());
    await daily();
    expect((await report()).state).toBe("stopped");
    use({ ...(await planned()), PURSER_SEALING_KEYS_LOST: lost });
    expect(await report()).toMatchObject({ state: "moving", data_keys: 3, values: 0 });
    await daily();
    await opensAll();
    expect(await report()).toMatchObject({ state: "free", data_keys: 0, values: 0, old_key_may_go: "2027-01-24T09:00:00.000Z" });
  });

  it("in small steps: no more than a few hundred data keys a run, and what is left still opens", async () => {
    const ring = await sealKeyring(OLD), { sealUnderDek, openUnderDek } = await import("../cloud/src/tenantDek.js");
    const last: string[] = [];
    for (let i = 0; i < REWRAP_PER_RUN + 5; i++) last[i] = await sealUnderDek(sql, ring, `t_many${String(i).padStart(6, "0")}`, "oauth", `v${i}`, "aad");
    use(await planned());
    await daily();
    expect(await report()).toMatchObject({ state: "moving", data_keys: 8, moved: REWRAP_PER_RUN });
    const both = (await fieldKeyring())!;
    for (const i of [0, REWRAP_PER_RUN, REWRAP_PER_RUN + 4]) expect(await openUnderDek(sql, both, `t_many${String(i).padStart(6, "0")}`, "oauth", last[i]!, "aad")).toBe(`v${i}`);
    await daily();
    expect(await report()).toMatchObject({ state: "free", moved: REWRAP_PER_RUN + 8 });
  }, 60_000);

  it("the database put back to before the change: the old key is needed again, and the days start over", async () => {
    const before = await wrappings();
    use(await planned());
    await daily();
    later(10);
    for (const w of before) await sql.run("UPDATE tenant_deks SET wrapped = ?, kek_id = ? WHERE id = ?", [w.wrapped, w.kek_id, w.id]);
    expect(await report()).toMatchObject({ state: "moving", old_key_may_go: null });
    await daily();
    expect(await report()).toMatchObject({ state: "free", old_key_may_go: "2027-02-03T09:00:00.000Z" });
  });

  it("the tokens of connected accounts are sealed by the same key (cloud/src/connect.ts reads the same settings)", async () => {
    const aad = aadOf(A, "xero", "access");
    const v = await sealWith(await sealKeyring(OLD), "oauth", "token-made-up", aad);
    const { ring, refused } = await plannedKeyring({ current: OLD, next: NEXT, nextId: await sealingKeyId(NEXT) });
    expect(refused).toBeNull();
    expect(await unsealWith(ring, "oauth", v, aad)).toBe("token-made-up");
    expect(ring.current.id).toBe((await fieldKeyringOf()).current.id);
  });
  const fieldKeyringOf = async () => { use(await planned()); return (await fieldKeyring())!; };
});

describe("a planned change of PURSER_DEK_PQ_KEY", () => {
  const both = async (o: SealingEnv = {}): Promise<SealingEnv> => ({ OAUTH_TOKEN_KEY: OLD, PURSER_DEK_PQ_KEY: PQ, PURSER_DEK_PQ_KEY_NEXT: PQ_NEXT, PURSER_DEK_PQ_KEY_NEXT_ID: await dekPqKeyId(PQ_NEXT), ...o });
  it("moves the hybrid layer the same way, and the next key then stands alone", async () => {
    use({ OAUTH_TOKEN_KEY: OLD, PURSER_DEK_PQ_KEY: PQ });
    await daily();
    use(await both());
    await opensAll();
    // The company's data keys, those retired when it became hybrid included.
    expect((await report("PURSER_DEK_PQ_KEY")).data_keys).toBeGreaterThan(2);
    await daily();
    await opensAll();
    expect(await report("PURSER_DEK_PQ_KEY")).toMatchObject({ state: "free", data_keys: 0, now: await dekPqKeyId(PQ_NEXT) });
    use({ OAUTH_TOKEN_KEY: OLD, PURSER_DEK_PQ_KEY: PQ_NEXT });
    await opensAll();
  });
  it("refuse: another key's id, or a wrong current key: no wrapping changes", async () => {
    use({ OAUTH_TOKEN_KEY: OLD, PURSER_DEK_PQ_KEY: PQ });
    await daily();
    const before = await wrappings();
    use(await both({ PURSER_DEK_PQ_KEY_NEXT_ID: await dekPqKeyId(STRANGER) }));
    expect(await report("PURSER_DEK_PQ_KEY")).toMatchObject({ state: "waiting", why: NEXT_REFUSED.id });
    await daily();
    expect(await wrappings()).toEqual(before);
    use(await both({ PURSER_DEK_PQ_KEY: STRANGER }));
    await daily();
    expect(await wrappings()).toEqual(before);
    expect((await report("PURSER_DEK_PQ_KEY")).state).toBe("stopped");
    use({ OAUTH_TOKEN_KEY: OLD, PURSER_DEK_PQ_KEY: PQ });
    await opensAll();
  });
});

describe("npm run sealing-key", () => {
  it("makes a key once, outside the repository, and says its ids, never the key", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sealing-key-")), file = join(dir, "next.key"), out: string[] = [];
    try {
      expect(await sealingKeyCli(["make", file], (l) => out.push(l))).toBe(0);
      const k = readFileSync(file, "utf8").trim();
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(out.join("\n")).toContain(await sealingKeyId(k));
      expect(out.join("\n")).toContain(await dekPqKeyId(k));
      expect(out.join("\n")).not.toContain(k);
      expect(await sealingKeyCli(["make", file], (l) => out.push(l))).toBe(1);
      expect(readFileSync(file, "utf8").trim()).toBe(k);
      expect(await sealingKeyCli(["make", join(import.meta.dirname, "next.key")], (l) => out.push(l))).toBe(1);
      writeFileSync(join(dir, "bad"), "short", { mode: 0o600 });
      expect(await sealingKeyCli(["id", join(dir, "bad")], (l) => out.push(l))).toBe(1);
      expect(await sealingKeyCli(["id"], () => undefined)).toBe(2);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
