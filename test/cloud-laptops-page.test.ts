// The laptops' page (#/laptops; cloud/src/consoleLaptops.ts), by the console's own script: an owner locks a lost laptop
// out with one passkey over the report the page itself hashed; a synced passkey, a report the server changed and a
// cancelled prompt lock nothing out; who may let a lost one back in, and in which words (P07-020).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { LAPTOP_WORDS } from "../cloud/src/consoleLaptops.js";
import { parsePublic, policyPcrDigest } from "../src/attest/tpm2.js";
import { lostReportHash, type LostReport } from "../src/notary/lostReport.js";
import { addPerson, cloudAssertion, ORIGIN, RP, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { textOf, type FakeElement } from "./support/fakeDom.js";
import { runPage, type PageAnswer } from "./support/pageScript.js";
import { softEk, softTpm } from "./support/softTpm.js";

const html = consolePage("n", { origin: ORIGIN, rpId: RP, engine: true } as never);
const stored = (lang: "en" | "nl", token = "test") => ({ "purser.cloud.language": lang, "purser.cloud.session": JSON.stringify({ token, exp: Date.now() + 3_600_000 }) });
const page = <F>(expose: string, lang: "en" | "nl" = "en", answer?: (m: string, p: string, b?: string) => PageAnswer | Promise<PageAnswer> | undefined, credentials?: object) =>
  runPage<F>(html, expose, { origin: ORIGIN, meta: "purser-cloud", stored: stored(lang), ...(answer ? { answer } : {}), ...(credentials ? { credentials } : {}) });
const buttons = (e: FakeElement) => e.descendants().filter((x) => x.tagName === "button");
const press = async (e: FakeElement, label: string) => { const b = buttons(e).find((x) => textOf(x) === label); if (!b) throw new Error(`no button "${label}": ${buttons(e).map((x) => textOf(x)).join(", ")}`); await (b as unknown as { onclick: () => unknown }).onclick(); };
const laptop = (o: object = {}) => ({ device: "purser-n2-thinkpad", key_ids: ["ab".repeat(8)], latest: { ok: true, at: "2026-12-04T11:55:00Z", max_age_seconds: 900, reason: null }, counts_now: true, why_not: null, reported_lost: false, ...o });
type Row = (d: object, m: object, redraw: (...a: unknown[]) => unknown) => FakeElement;
/** A row as the page makes it, with the signing function of its first script. */
const LOCKS = "(d,m,redraw)=>lpRow(d,m,redraw,lpLock)";
const W = LAPTOP_WORDS.en;

describe("what the page says", () => {
  it("both languages say the same things", () => { expect(Object.keys(LAPTOP_WORDS.nl)).toEqual(Object.keys(LAPTOP_WORDS.en)); });

  it("a laptop that works, was never checked, failed, was checked too long ago, or is lost: each in its own words, never as working", () => {
    const row = page<Row>("lpRow"), m = { tenant: { id: "t" }, role: "owner" };
    const say = (o: object) => textOf(row(laptop(o), m, () => {}));
    expect(say({})).toContain("This laptop works");
    expect(say({ latest: null, counts_now: false })).toContain("has not been checked yet");
    expect(say({ latest: { ok: false, at: "2026-12-04T11:55:00Z", max_age_seconds: 900, reason: "x" }, counts_now: false })).toContain("last check of this laptop failed");
    expect(say({ counts_now: false })).toContain("too long ago");
    const lost = row(laptop({ reported_lost: true, counts_now: false }), m, () => {});
    expect(textOf(lost)).toContain("locked out for good");
    expect(buttons(lost)).toHaveLength(0);
  });

  it("each reset or repair outside its checks stands with the laptop, the one without a line too, and what to do if nobody did it (P07-009)", () => {
    const row = page<Row>("lpRow"), m = { tenant: { id: "t" }, role: "owner" };
    const events = [{ count: 3, reason: "no_line", at: null, version: null }, { count: 2, reason: "rescue-rollback", at: "2026-12-12T09:00:00Z", version: "x" }, { count: 1, reason: "factory-reset", at: "2026-12-11T09:00:00Z", version: "x" }];
    const text = textOf(row(laptop({ recovery: { told: true, count: 3, events } }), m, () => {}));
    for (const x of [W.no_line, "older version with the rescue stick on 12 December", "Reset to new on 11 December", W.not_you]) expect(text).toContain(x);
    // Many without a line are one sentence, and do not push the ones with a line away.
    const many = textOf(row(laptop({ recovery: { told: true, count: 40, events: [...Array.from({ length: 31 }, (_, i) => ({ count: 40 - i, reason: "no_line", at: null, version: null })), events[2]!] } }), m, () => {}));
    expect(many.split(W.no_line)).toHaveLength(2);
    expect(many).toContain("Reset to new on 11 December");
    expect(textOf(row(laptop({ recovery: { told: true, count: 0, events: [] } }), m, () => {}))).not.toContain(W.not_you);
  });

  it("letting one back in: the one who asked waits and reads from when; a new second person cannot; only who may gets the button", () => {
    const back = page<Row>("lpBack");
    const r = (o: object) => ({ id: "r1", device: "purser-n6-thinkpad", lost_device: "purser-n2-thinkpad", requested_name: "Ann", alone_from: "2026-12-07T12:00:00Z", can_confirm: false, why_not: null, ...o });
    const cfo = back(r({ can_confirm: true }), { role: "cfo" }, () => {});
    expect(buttons(cfo).map((b) => textOf(b))).toEqual([W.b_in]);
    expect(textOf(cfo)).toContain("Ann asks to let purser-n2-thinkpad back in, under the name purser-n6-thinkpad.");
    const asker = back(r({ why_not: "wait" }), { role: "owner" }, () => {});
    expect(buttons(asker).map((b) => textOf(b))).toEqual([W.b_stop]);
    expect(textOf(asker)).toMatch(/You alone can from 7 December/);
    expect(textOf(back(r({ why_not: "wait", alone_from: null }), { role: "owner" }, () => {}))).toContain("Only another owner or the CFO can let it in");
    for (const k of ["not_proved", "own_change", "too_new", "asker_renamed", "asker_new"] as const) {
      const e = back(r({ why_not: k }), { role: "cfo" }, () => {});
      expect(textOf(e), k).toContain(W[k]);
      expect(buttons(e), k).toHaveLength(0);
    }
  });
});

describe("locking a laptop out, page and server together", () => {
  let c: TestCloud, north: TestTenant, up: Record<string, Record<string, string>> = {};
  beforeEach(async () => { up = {}; c = testCloud({ engine: true }); c.clock.now = new Date(); north = await c.tenant("north"); });
  afterEach(() => { c.close(); vi.useRealTimers(); });
  const chip = softEk(), ak = softTpm(), ZERO = Buffer.alloc(32);
  const pin = async (device = "purser-n2-thinkpad") => {
    const body = { key_id: "ab".repeat(8), policy: { schema: "purser.device-attestation-policy/v1", device, ak_name: parsePublic(ak.akPublic).name.toString("hex"), ek_name: chip.ekName, pcrs: { 7: [ZERO.toString("hex")] }, pcr11_policies: [policyPcrDigest([11], new Map([[11, ZERO]])).toString("hex")], max_age_seconds: 900 } };
    const r = await c.req("POST", "/v1/engine/notary/devices", { key: north.session, headers: await stepUpHeaders(c, north.session, north.ownerPasskey), body });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
  };
  /** The page's requests go to the real cloud as this person; what it posts is kept. */
  const wired = (posted: { path: string; body: unknown }[], edit?: (path: string, json: Record<string, unknown>) => Record<string, unknown>, who = () => ({ session: north.session, passkey: north.ownerPasskey })) => async (method: string, path: string, body?: string): Promise<PageAnswer> => {
    const p = who();
    // As the page does it: one fresh passkey check first, its token for five minutes, then the report's own signature.
    if (method === "POST") up[p.session] ??= await stepUpHeaders(c, p.session, p.passkey);
    if (body) posted.push({ path, body: JSON.parse(body) });
    const r = await c.req(method, path, { key: p.session, ...(method === "POST" ? { headers: up[p.session] } : {}), ...(body ? { body: JSON.parse(body) as unknown } : {}) });
    return { status: r.status, json: edit ? edit(path, r.json) : r.json };
  };
  const signer = (asked: number[] = [], over: (a: ReturnType<typeof cloudAssertion>) => ReturnType<typeof cloudAssertion> = (a) => a) => ({ get: async (o: { publicKey: { challenge: Uint8Array; userVerification: string } }) => {
    asked.push(1);
    const a = over(cloudAssertion(north.ownerPasskey, Buffer.from(o.publicKey.challenge).toString("base64url"))), raw = (s: string) => Uint8Array.from(Buffer.from(s, "base64url"));
    return { rawId: raw(north.ownerPasskey.credential_id), response: { authenticatorData: raw(a.authenticatorData), clientDataJSON: raw(a.clientDataJSON), signature: raw(a.signature) } };
  } });
  const list = async () => ((await c.req("GET", "/v1/engine/notary/devices", { key: north.session })).json.devices as { device: string; reported_lost: boolean; counts_now: boolean; key_ids: string[] }[]);
  const tenant = async () => (await c.req("GET", "/v1/me", { key: north.session })).json as { tenant: { id: string }; role: string };

  it("asks first, then one passkey over the report this page hashed: the laptop and its key are out, and the owner's other choice is to go back", async () => {
    await pin();
    const posted: { path: string; body: unknown }[] = [], asked: number[] = [], redrawn: unknown[] = [];
    const row = page<Row>(LOCKS, "en", wired(posted), signer(asked))((await list())[0]!, await tenant(), (x) => { redrawn.push(x); });
    await press(row, W.b_lost);
    expect(textOf(row)).toContain("You cannot undo this");
    await press(row, W.b_back);
    expect(posted).toEqual([]);
    await press(row, W.b_lost);
    await press(row, W.b_go);
    expect(textOf(row)).not.toMatch(/passkey does not verify|Nothing was locked out/);
    expect([asked.length, redrawn]).toEqual([1, ["purser-n2-thinkpad"]]);
    const report = (posted[0]!.body as { report: LostReport }).report;
    expect(report).toMatchObject({ company: north.id, device: "purser-n2-thinkpad", revoke: { notary_key_ids: ["ab".repeat(8)], vault_key_ids: [] }, wipe: true });
    expect((await list())[0]).toMatchObject({ reported_lost: true, counts_now: false });
    // The page's own hash is the server's (src/notary/lostReport.ts).
    const own = await page<(company: string, d: object, at: string) => Promise<{ sha: string }>>("lpReport")(north.id, { device: report.device, key_ids: report.revoke.notary_key_ids }, report.reported_at);
    expect(own.sha).toBe(lostReportHash(report));
    const told = ((await c.req("GET", "/v1/security/events?limit=20", { key: north.session })).json.items as { kind: string }[]).map((e) => e.kind);
    expect(told).toContain("security.device_lost");
  });

  it("refuses: a report the server says is another one (no passkey is asked), a cancelled prompt, a synced passkey, a colleague's session; the laptop stays as it was", async () => {
    await pin();
    const d = (await list())[0]!, m = await tenant(), asked: number[] = [];
    const lock = async (answer: ReturnType<typeof wired>, credentials: object) => { const row = page<Row>(LOCKS, "en", answer, credentials)(d, m, () => { throw new Error("drawn as locked out"); }); await press(row, W.b_lost); await press(row, W.b_go); return textOf(row); };
    expect(await lock(wired([], (p, j) => (p.endsWith("/challenge") ? { ...j, report_sha256: "0".repeat(64) } : j)), signer(asked))).toContain(W.again);
    expect(asked).toEqual([]);
    expect(await lock(wired([]), { get: async () => { throw Object.assign(new Error("no"), { name: "NotAllowedError" }); } })).toContain(W.cancelled);
    // Backup eligible in the authenticator data: the server's code, in the page's own words.
    const synced = async (method: string, path: string, body?: string): Promise<PageAnswer> => (path === "/v1/security/devices/lost" ? { status: 403, json: { error: "x", code: "device_bound_passkey_required" } } : wired([])(method, path, body));
    expect(await lock(synced, signer())).toContain(W.synced);
    const clerk = await addPerson(c, "north", north.session, "clerk", "Cleo Clerk");
    expect(await lock(wired([], undefined, () => ({ session: clerk.session, passkey: clerk.passkey })), signer(asked))).not.toContain("is locked out");
    expect((await list())[0]).toMatchObject({ reported_lost: false });
  });
});
