// The use of approval keys and of the sealing key, counted, and told when it is unusual (P04-024; cloud/src/keyUse.ts).
// Made-up companies and ids, no network.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASLEEP_DAYS, BURST, countKeyUse, KEY_USE_KEEP_DAYS, keyUseOf, noteApprovalKeyUse, notePasskeyUse, noteSealingKeyUse, pruneKeyUses, unusualUse, useKeyUseLog } from "../cloud/src/keyUse.js";
import { sqliteSql } from "../cloud/src/node.js";
import { SCHEMA } from "../cloud/src/schema.js";
import { openField, sealField, useFieldKey } from "../cloud/src/sealedFields.js";
import { integrityWhats } from "../cloud/src/securitySignals.js";
import type { Sql } from "../cloud/src/store.js";
import { useTenantKeys } from "../cloud/src/tenantKeys.js";
import { boundProof, setOwnAccount, testCloud } from "./support/cloud.js";

const A = "t_northwind01", B = "t_southwind01", KEY = "cred-made-up-0001";
let sql: Sql & { close(): void }, now: Date, told: [string, Record<string, string | null>][];
beforeEach(async () => {
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => undefined);
  sql = sqliteSql(":memory:");
  await sql.exec(SCHEMA);
  now = new Date("2026-12-25T09:00:00Z");
  told = [];
});
afterEach(() => { vi.restoreAllMocks(); useKeyUseLog(false); useFieldKey(undefined); useTenantKeys(null); sql.close(); });
const later = (h: number) => { now = new Date(now.getTime() + h * 3_600_000); };
const sign = (t = A, keyId = KEY) => noteApprovalKeyUse(sql, t, { keyId, person: "u_cfo", proposal: "P-1" }, now, async (k, d) => { told.push([k, d]); });

describe("an approval key's use", () => {
  it("is counted per company, key and day; ordinary use tells nobody", async () => {
    for (let d = 0; d < 5; d++) { for (let i = 0; i < 4; i++) await sign(); later(24); }
    await sign(B);
    expect(told).toEqual([]);
    const mine = await keyUseOf(sql, A, now);
    expect(mine).toHaveLength(5);
    expect(mine[0]).toMatchObject({ kind: "approval", key_id: KEY, day: "2026-12-29", uses: 4, unusual: null });
    expect(await keyUseOf(sql, B, now)).toHaveLength(1);
  });

  it("many more in an hour than ever before tells the owners, once a day", async () => {
    for (let i = 0; i < 3; i++) await sign();
    later(24);
    for (let i = 0; i < BURST.approval.floor; i++) await sign();
    expect(told).toEqual([]);
    await sign();
    expect(told).toEqual([["approval_key.unusual_use", expect.objectContaining({ person: "u_cfo", credential: KEY.slice(0, 12), what: expect.stringContaining("11 times within the hour") })]]);
    for (let i = 0; i < 20; i++) await sign();
    later(1);
    for (let i = 0; i < 200; i++) await sign();
    expect(told).toHaveLength(1);
    // Another company's quiet key is not measured by this one's.
    await sign(B);
    expect(told).toHaveLength(1);
  });

  it("a busy key's own past is its measure", () => {
    expect(unusualUse("approval", { thisHour: 30, busiestBefore: 12, lastBefore: now.toISOString() }, now)).toBeNull();
    expect(unusualUse("approval", { thisHour: 37, busiestBefore: 12, lastBefore: now.toISOString() }, now)).toBe("burst");
    expect(unusualUse("sealing", { thisHour: 37, busiestBefore: 0, lastBefore: now.toISOString() }, now)).toBeNull();
  });

  it("a key that slept for months and signs again is told; the first use ever counted is not", async () => {
    await sign();
    later(24 * (ASLEEP_DAYS - 1));
    await sign();
    expect(told).toEqual([]);
    later(24 * ASLEEP_DAYS);
    await sign();
    expect(told).toEqual([["approval_key.unusual_use", expect.objectContaining({ what: expect.stringContaining("signed nothing for 90 days") })]]);
    await sign();
    expect(told).toHaveLength(1);
  });

  it("a count that fails never reaches the approval it belongs to", async () => {
    const broken = { ...sql, first: async () => { throw new Error("D1 timed out"); } } as unknown as Sql;
    await expect(noteApprovalKeyUse(broken, A, { keyId: KEY, person: "u", proposal: "P-1" }, now, async () => undefined)).resolves.toBeUndefined();
    await expect(noteApprovalKeyUse(sql, A, { keyId: KEY, person: "u", proposal: "P-1" }, now, async () => { throw new Error("no mail"); })).resolves.toBeUndefined();
  });

  it("the counts go after their time", async () => {
    await sign();
    later(1);
    await sign();
    await countKeyUse(sql, A, "sealing", "kekid001", now);
    later(24 * KEY_USE_KEEP_DAYS - 1);
    expect(await pruneKeyUses(sql, now)).toBe(0);
    later(3);
    // All but an approval key's last use.
    expect(await pruneKeyUses(sql, now)).toBe(2);
    expect(await sql.all("SELECT kind, hour FROM key_uses")).toEqual([{ kind: "approval", hour: "2026-12-25T10" }]);
  });

  it("a key that slept longer than the counts are kept is told all the same", async () => {
    await sign();
    await sign(B);
    later(24 * (KEY_USE_KEEP_DAYS + 30));
    await pruneKeyUses(sql, now);
    await sign();
    expect(told).toEqual([["approval_key.unusual_use", expect.objectContaining({ what: expect.stringContaining("signed nothing for 90 days"), last_before: "2026-12-25T09:00:00.000Z" })]]);
  });
});

describe("every other act a passkey signs", () => {
  const act = (kind: "policy" | "agreement" | "callback" | "card" | "action", t = A) => notePasskeyUse(sql, t, kind, { keyId: KEY, person: "u_cfo", ref: "R-1" }, now, async (k, d) => { told.push([k, d]); });
  const KINDS = ["policy", "agreement", "callback", "card", "action"] as const;

  it("each kind is counted once per act, beside the payments, for its own company only", async () => {
    for (const k of KINDS) await act(k);
    await act("card");
    await sign();
    expect(Object.fromEntries((await keyUseOf(sql, A, now)).map((r) => [r.kind, r.uses]))).toEqual({ approval: 1, policy: 1, agreement: 1, callback: 1, card: 2, action: 1 });
    expect(await keyUseOf(sql, B, now)).toEqual([]);
    expect(told).toEqual([]);
  });

  it("many of one kind in an hour tells once a day, and names the kind, never what was signed", async () => {
    for (const k of KINDS) { told = []; for (let i = 0; i < BURST[k].floor; i++) await act(k); expect(told, k).toEqual([]); for (let i = 0; i < 5; i++) await act(k); expect(told, k).toHaveLength(1); }
    expect(told[0]).toEqual(["passkey.unusual_use", expect.objectContaining({ person: "u_cfo", credential: KEY.slice(0, 12), what: expect.stringContaining("decisions on held bills within the hour") })]);
  });

  it("asleep is asleep of everything: a rare policy change by a key that pays is no surprise, a card action after months of nothing is", async () => {
    await act("policy");
    for (let d = 0; d < 4; d++) { later(24 * 40); await sign(); }
    await act("policy");
    expect(told).toEqual([]);
    later(24 * ASLEEP_DAYS);
    await act("card");
    expect(told).toEqual([["passkey.unusual_use", expect.objectContaining({ what: expect.stringContaining("signed nothing for 90 days") })]]);
  });

  it("a database whose table still knows two kinds only loses a count, never the act; the migration's copy keeps the old counts", async () => {
    const old = sqliteSql(":memory:");
    try {
      await old.exec(readFileSync("cloud/migrations/0111_key_uses.sql", "utf8"));
      await expect(notePasskeyUse(old, A, "card", { keyId: KEY, person: "u", ref: "x" }, now, async () => undefined)).resolves.toBeUndefined();
      await countKeyUse(old, A, "approval", KEY, now);
      const next = readFileSync("cloud/migrations/0156_key_kinds_and_places.sql", "utf8");
      await old.exec(next);
      await notePasskeyUse(old, A, "card", { keyId: KEY, person: "u", ref: "x" }, now, async () => undefined);
      expect((await keyUseOf(old, A, now)).map((r) => [r.kind, r.uses])).toEqual([["approval", 1], ["card", 1]]);
    } finally { old.close(); }
  });

  it("through the routes: a card action or a held bill refused by its passkey is not counted, one taken is", async () => {
    const c = testCloud({ engine: true });
    try {
      const t = await c.tenant("acts");
      const uses = async () => Object.fromEntries((await keyUseOf(c.env.sql, t.id, c.clock.now)).map((r) => [r.kind, r.uses]));
      const own = { name: "Acts B.V.", iban: "BE68 5390 0754 7034", bic: "GKCCBEBB" };
      const text = `${own.name}\n${own.iban}\n${own.bic}`;
      const proof = await boundProof(c, t.session, t.ownerPasskey, { action: "own_account", target: "own-account", text });
      const no = await c.req("POST", "/v1/engine/own-account", { key: t.session, body: { ...own, name: "Somebody else", ...proof } });
      expect(no.status).toBeGreaterThanOrEqual(400);
      expect(await uses()).toEqual({});
      await setOwnAccount(c, t, own);
      expect(await uses()).toEqual({ action: 1 });
    } finally { c.close(); }
  }, 60_000);
});

describe("the sealing key's use", () => {
  it("each opening of a company's data key is counted where the log is on; a flood raises the platform's alarm once", async () => {
    useFieldKey(Buffer.alloc(32, 81).toString("base64"));
    useTenantKeys(sql);
    await sealField("webhooks", B, "w0", "whsec-made-up");
    expect(await keyUseOf(sql, B, new Date())).toEqual([]);
    useKeyUseLog(true);
    const v = await sealField("webhooks", A, "w1", "whsec-made-up");
    expect(await openField("webhooks", A, "w1", v)).toBe("whsec-made-up");
    // Open already in this isolate: one opening, however often it is read.
    expect(await keyUseOf(sql, A, new Date())).toMatchObject([{ kind: "sealing", uses: 1 }]);
    let alarms = 0;
    for (let i = 0; i < BURST.sealing.floor + 10; i++) if (await countKeyUse(sql, A, "sealing", "kekid001", now)) alarms++;
    expect(alarms).toBe(1);
  });

  it("a flood is the platform's alarm, naming the company; the company's own Security page is not told that a safeguard failed", async () => {
    useKeyUseLog(true);
    for (let i = 0; i < BURST.sealing.floor + 2; i++) await noteSealingKeyUse(sql, A, "kekid001", now);
    const rows = await sql.all<{ tenant_id: string | null; detail_json: string }>("SELECT tenant_id, detail_json FROM security_log WHERE kind = 'integrity.alarm'");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tenant_id).toBeNull();
    expect(JSON.parse(rows[0]!.detail_json)).toMatchObject({ what: "sealing_key_use_unusual", company: A, this_hour: BURST.sealing.floor + 1 });
    expect(await integrityWhats(sql, A, now)).toEqual([]);
    // Another company's flood the same day is an alarm of its own.
    for (let i = 0; i < BURST.sealing.floor + 1; i++) await noteSealingKeyUse(sql, B, "kekid001", now);
    expect(await sql.all("SELECT 1 FROM security_log WHERE kind = 'integrity.alarm'")).toHaveLength(2);
  });
});

describe("GET /v1/security/key-use", () => {
  it("one company's counts, to its signed-in owner only", async () => {
    const c = testCloud();
    try {
      const a = await c.tenant("use-a"), b = await c.tenant("use-b");
      await countKeyUse(c.env.sql, a.id, "approval", KEY, c.clock.now);
      const r = await c.req("GET", "/v1/security/key-use", { key: a.session });
      expect(r).toMatchObject({ status: 200, json: { items: [{ kind: "approval", key_id: KEY, uses: 1 }] } });
      expect((await c.req("GET", "/v1/security/key-use", { key: b.session })).json).toEqual({ items: [] });
      expect((await c.req("GET", "/v1/security/key-use", { key: a.key })).status).toBe(403);
      expect((await c.req("GET", "/v1/security/key-use")).status).toBe(401);
    } finally { c.close(); }
  });
});
