// The people of a company in the tests that run the Worker in local workerd (test/cloud-*-workerd.test.ts), where no
// test writes a row: an owner signed in with a passkey, and a platform admin who records the signed agreement in
// person, each over the cloud's own routes; only a final text has no route yet (./workerdSeed.ts). Made-up names and keys.
import { newAdminKey } from "../../cloud/src/adminKeys.js";
import { ADMIN_STEP_UP_HEADER } from "../../cloud/src/adminPasskeys.js";
import { PRIVACY_NOTICE } from "../../cloud/src/privacy.js";
import { softPasskey } from "../../src/metal/softPasskey.js";
import { signInAssertion } from "./cloud.js";

interface AdminIn { key: string; headers: Record<string, string> }
interface Answer { status: number; json: Record<string, unknown> }
type Req = (method: string, path: string, o?: { key?: string; body?: unknown; headers?: Record<string, string> }) => Promise<Answer>;

const must = (r: Answer, status: number, what: string): Record<string, unknown> => { if (r.status !== status) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const person = () => {
  const pk = softPasskey(), xy = (h: string) => Buffer.from(h.slice(2), "hex").toString("base64url");
  return { p: { pk }, credential_id: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url"), x: xy(pk.key.qx), y: xy(pk.key.qy) };
};

/** The admin's entry for the Worker's ADMIN_KEYS, and what the people do. */
export function workerdPeople(req: Req) {
  const made = newAdminKey({ id: "workerd-test", scopes: ["tenants", "recovery", "read", "try"], days: 30, now: new Date() }), admin = person();
  let session: { until: number; at: Promise<AdminIn> } | null = null, registered: Promise<unknown> | null = null;
  const register = async () => {
    const { p, ...pub } = admin, key = await made;
    const reg = must(await req("POST", "/v1/admin/passkey/challenge", { key: key.key, body: { purpose: "register" } }), 200, "admin passkey challenge");
    must(await req("POST", "/v1/admin/passkey", { key: key.key, body: { challenge_id: reg.challenge_id, ...pub, assertion: signInAssertion(p, reg.challenge as string) } }), 201, "admin passkey");
  };
  const signIn = async (): Promise<AdminIn> => {
    await (registered ??= register());
    const { p, ...pub } = admin;
    const ch = must(await req("POST", "/v1/admin/signin/challenge"), 200, "admin sign-in challenge");
    const s = must(await req("POST", "/v1/admin/signin", { body: { challenge_id: ch.challenge_id, credential_id: pub.credential_id, assertion: signInAssertion(p, ch.challenge as string) } }), 200, "admin sign-in");
    return { key: s.session as string, headers: { [ADMIN_STEP_UP_HEADER]: s.step_up as string } };
  };
  /** The admin's session and a fresh passkey step-up, as a deployed Worker asks of every platform action. A step-up lasts five minutes: a new sign-in after four. */
  const adminIn = (): Promise<AdminIn> => (session && session.until > Date.now() ? session : (session = { until: Date.now() + 4 * 60_000, at: signIn() })).at;
  return {
    adminKeys: made.then((k) => k.entry),
    admin: adminIn,
    /** The owner of a company just made (`starter`: its first key), signed in. */
    async owner(slug: string, owner: string, starter: string): Promise<string> {
      const { p, ...pub } = person();
      const e = must(await req("POST", `/v1/users/${owner}/enrolment`, { key: starter }), 201, "owner enrolment");
      must(await req("POST", "/v1/auth/enrol", { body: { privacy_notice: PRIVACY_NOTICE.version, tenant: slug, enrolment_id: e.enrolment_id, token: e.token, ...pub, assertion: signInAssertion(p, e.token as string) } }), 201, "owner passkey");
      const ch = must(await req("POST", "/v1/auth/challenge", { body: { tenant: slug } }), 200, "sign-in challenge");
      return must(await req("POST", "/v1/auth/login", { body: { tenant: slug, challenge_id: ch.challenge_id, credential_id: pub.credential_id, assertion: signInAssertion(p, ch.challenge as string) } }), 200, "owner sign-in").session as string;
    },
    /** The company's signed agreement recorded: before it, no own invoice goes in (docs/pilot/agreement-gate.md). */
    async agreement(tenantId: string): Promise<void> {
      const a = await adminIn();
      must(await req("POST", `/v1/admin/tenants/${tenantId}/agreement`, { ...a, body: { version: "0.2", language: "en", signed_on: new Date().toISOString().slice(0, 10), signatory_name: "Test Signatory", signatory_role: "Director", confirmed: true, leak_contact: { name: "Test Contact", email: "privacy@firm.example", phone: "+31 20 000 0000" } } }), 201, "agreement");
      // The text recorded above is a draft, which opens nothing: a final one, and Purser's own agreements (./workerdSeed.ts).
      must(await req("POST", `/__test/agreement/${tenantId}`), 201, "final agreement");
    },
  };
}
