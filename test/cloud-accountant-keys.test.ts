// The accountant's key in Purser Cloud (cloud/src/accountantKeys.ts, docs/security/sealed-export.md): nothing is signed
// for a key no person checked by phone, a changed key is a new check, one company never reaches another's, and no API key
// or stale session does any of it. And the whole way: the company seals, only that accountant opens.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newAccountantKey, openKeyFile, readPublicFile } from "../src/sealedout/accountantKey.js";
import { heard, sha256Hex, spoken, utf8 } from "../src/sealedout/bytes.js";
import { buildPack } from "../src/sealedout/pack.js";
import { newFileId, openAsAccountant, sealForAccountant } from "../src/sealedout/seal.js";
import type { SealedStatement } from "../src/sealedout/statement.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { addPerson, stepUpHeaders, testCloud, type TestTenant } from "./support/cloud.js";

const c = testCloud();
const PASS = "an accountant's own long phrase 7";
let A: TestTenant, B: TestTenant, mine: Awaited<ReturnType<typeof newAccountantKey>>, other: Awaited<ReturnType<typeof newAccountantKey>>;
beforeAll(async () => {
  useCloudPqSecret("test-only-checkpoint-secret-not-a-real-key-0001");
  A = await c.tenant("ak-alpha"); B = await c.tenant("ak-beta");
  mine = await newAccountantKey(PASS); other = await newAccountantKey(PASS);
});
afterAll(() => { useCloudPqSecret(undefined); c.close(); });

const up = (t: TestTenant) => stepUpHeaders(c, t.session, t.ownerPasskey);
const call = async (t: TestTenant, method: string, path: string, body?: unknown) => c.req(method, path, { key: t.session, headers: await up(t), ...(body === undefined ? {} : { body }) });
const add = (t: TestTenant, label: string, k: { publicFile: string }) => call(t, "POST", "/v1/accountant-keys", { label, public_file: k.publicFile });
const list = async (t: TestTenant) => (await c.req("GET", "/v1/accountant-keys", { key: t.session })).json as { keys: { id: string; status: string; fingerprint: string }[]; sender_code: string };
const kinds = async (t: TestTenant) => (await c.env.sql.all<{ kind: string }>("SELECT kind FROM security_events WHERE tenant_id = ? ORDER BY rowid", [t.id])).map((x) => x.kind);

describe("an accountant's key", () => {
  let id = "";
  it("is pending when added, and nothing is signed for it", async () => {
    const r = await add(A, "Books & Co", mine);
    expect([r.status, r.json.status, r.json.fingerprint]).toEqual([201, "pending", mine.fingerprint]);
    id = r.json.id as string;
    expect((await call(A, "POST", `/v1/accountant-keys/${id}/statement`, { file_id: newFileId(), pack_sha256: "a".repeat(64) })).status).toBe(409);
    expect((await add(A, "Again", mine)).status).toBe(409);
  });

  it("is refused when its file is changed, not a key, or carries more than a key", async () => {
    const f = JSON.parse(mine.publicFile) as Record<string, string>;
    for (const bad of [{ ...f, fingerprint: other.fingerprint }, { ...f, public_key: (JSON.parse(other.publicFile) as { public_key: string }).public_key }, { ...f, kem: "x25519" }, { ...f, note: "x" }, JSON.parse(mine.keyFile) as object]) {
      expect((await call(A, "POST", "/v1/accountant-keys", { label: "x", public_file: JSON.stringify(bad) })).status).toBe(400);
    }
    expect((await add(A, "<b>x</b>", other)).status).toBe(400);
  });

  it("the wrong code, or a shortened one, does not make it usable, and the owners are told", async () => {
    expect((await call(A, "POST", `/v1/accountant-keys/${id}/check`, { heard: spoken(other.fingerprint) })).status).toBe(409);
    expect((await call(A, "POST", `/v1/accountant-keys/${id}/check`, { heard: mine.fingerprint.slice(0, 8) })).status).toBe(400);
    expect((await call(A, "POST", `/v1/accountant-keys/${id}/check`, { heard: mine.fingerprint })).status).toBe(400);
    expect((await list(A)).keys.map((k) => k.status)).toEqual(["pending"]);
    expect(await kinds(A)).toContain("accountant_key.mismatch");
  });

  it("no API key, no other role, and no session without a fresh passkey check adds, checks, removes or signs", async () => {
    const cfo = await addPerson(c, "ak-alpha", A.session, "cfo");
    const routes: [string, string, unknown][] = [["POST", "/v1/accountant-keys", { label: "x", public_file: other.publicFile }], ["POST", `/v1/accountant-keys/${id}/check`, { heard: spoken(mine.fingerprint) }],
      ["DELETE", `/v1/accountant-keys/${id}`, undefined], ["POST", `/v1/accountant-keys/${id}/statement`, { file_id: newFileId(), pack_sha256: "a".repeat(64) }]];
    for (const [m, p, b] of routes) {
      const o = b === undefined ? {} : { body: b };
      expect((await c.req(m, p, { key: A.key, ...o })).status, `${m} ${p} by key`).toBe(403);
      expect((await c.req(m, p, { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey), ...o })).status, `${m} ${p} by cfo`).toBe(403);
      const bare = await c.req(m, p, { key: A.session, ...o });
      expect([bare.status, bare.json.code], `${m} ${p} without a fresh check`).toEqual([403, "step_up_required"]);
    }
    expect((await c.req("GET", "/v1/accountant-keys", { key: A.key })).status).toBe(403);
    expect((await list(A)).keys.map((k) => k.status)).toEqual(["pending"]);
  });

  it("another company neither sees, checks, removes nor signs for it", async () => {
    expect((await list(B)).keys).toEqual([]);
    expect((await call(B, "POST", `/v1/accountant-keys/${id}/check`, { heard: spoken(mine.fingerprint) })).status).toBe(404);
    expect((await call(B, "DELETE", `/v1/accountant-keys/${id}`)).status).toBe(404);
    expect((await call(B, "POST", `/v1/accountant-keys/${id}/statement`, { file_id: newFileId(), pack_sha256: "a".repeat(64) })).status).toBe(404);
  });

  it("checked: a file sealed for it opens for that accountant with the company's code, and for nobody else", async () => {
    expect((await call(A, "POST", `/v1/accountant-keys/${id}/check`, { heard: spoken(mine.fingerprint).toLowerCase() })).json).toMatchObject({ status: "active", replaced: [] });
    const l = await list(A), file = newFileId();
    const pack = await buildPack({ company: { id: A.id, name: "ak-alpha test company" }, export_id: "x_abcdefghijkl", made_at: "2026-12-24T10:00:00.000Z" }, [{ path: "books/a.json", content: utf8("[]") }]);
    const s = await call(A, "POST", `/v1/accountant-keys/${id}/statement`, { file_id: file, pack_sha256: await sha256Hex(pack) });
    expect(s.status).toBe(200);
    const sealed = await sealForAccountant({ id: file, pack, publicKey: (await readPublicFile(mine.publicFile)).publicKey, statement: s.json.statement as SealedStatement, now: new Date() });
    const { seed } = await openKeyFile(mine.keyFile, PASS), them = await openKeyFile(other.keyFile, PASS);
    expect((await openAsAccountant(sealed, seed, heard(l.sender_code)!)).files.map((f) => f.path)).toEqual(["books/a.json"]);
    await expect(openAsAccountant(sealed, them.seed, heard(l.sender_code)!)).rejects.toMatchObject({ code: "wrong_recipient" });
    // The other company's code is another one: its signature never passes for this company's.
    await expect(openAsAccountant(sealed, seed, heard((await list(B)).sender_code)!)).rejects.toMatchObject({ code: "wrong_sender" });
    expect(await kinds(A)).toContain("sealed_export.signed");
  });

  it("a new key under the same name changes nothing until it is checked too; then the earlier one is gone", async () => {
    const r = await add(A, "books & co", other), next = r.json.id as string;
    const sign = async (k: string) => (await call(A, "POST", `/v1/accountant-keys/${k}/statement`, { file_id: newFileId(), pack_sha256: "a".repeat(64) })).status;
    expect([await sign(id), await sign(next)]).toEqual([200, 409]);
    expect((await call(A, "POST", `/v1/accountant-keys/${next}/check`, { heard: spoken(other.fingerprint) })).json).toMatchObject({ status: "active", replaced: [id] });
    expect([await sign(id), await sign(next)]).toEqual([404, 200]);
    expect((await call(A, "DELETE", `/v1/accountant-keys/${next}`)).status).toBe(200);
    expect(await sign(next)).toBe(404);
  });

  it("a key changed in the database is used for nothing", async () => {
    const r = await add(A, "Changed", mine), k = r.json.id as string;
    expect((await call(A, "POST", `/v1/accountant-keys/${k}/check`, { heard: spoken(mine.fingerprint) })).status).toBe(200);
    await c.env.sql.run("UPDATE accountant_keys SET public_key = ? WHERE tenant_id = ? AND id = ?", [(JSON.parse(other.publicFile) as { public_key: string }).public_key, A.id, k]);
    expect((await call(A, "POST", `/v1/accountant-keys/${k}/statement`, { file_id: newFileId(), pack_sha256: "a".repeat(64) })).status).toBe(409);
  });

  it("without a signing secret nothing is sealed for an accountant", async () => {
    const r = await add(B, "Books", mine), k = r.json.id as string;
    expect((await call(B, "POST", `/v1/accountant-keys/${k}/check`, { heard: spoken(mine.fingerprint) })).status).toBe(200);
    useCloudPqSecret(undefined);
    try { expect((await call(B, "POST", `/v1/accountant-keys/${k}/statement`, { file_id: newFileId(), pack_sha256: "a".repeat(64) })).status).toBe(503); } finally { useCloudPqSecret("test-only-checkpoint-secret-not-a-real-key-0001"); }
  });
});

describe("the whole export", () => {
  it("asks a session for its passkey again (GET /v1/export, as the staged export does)", async () => {
    const s = (await c.req("GET", "/v1/export", { key: A.session })).status;
    expect((await c.req("GET", "/v1/export", { key: A.session, headers: await up(A) })).status).toBe(200);
    c.clock.now = new Date(c.clock.now.getTime() + 6 * 60_000);
    const late = await c.req("GET", "/v1/export", { key: A.session });
    expect([200, 403]).toContain(s);
    expect([late.status, late.json.code]).toEqual([403, "step_up_required"]);
  });
});
