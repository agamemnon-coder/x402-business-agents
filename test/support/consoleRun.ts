// The company portal's own page script (cloud/src/console.ts), signed in, over faked answers: what a test of a screen
// needs to draw it, press a button and read what it says. The document and the script run as in ./pageScript.ts.
import { consolePage } from "../../cloud/src/console.js";
import { FakeElement } from "./fakeDom.js";
import { runPage, type PageAnswer, type PageRun } from "./pageScript.js";

const ORIGIN = "https://app.example.invalid", RPID = "app.example.invalid";
const bytes = new Uint8Array(8).buffer;
/** A passkey's answer, as the browser gives it. */
export const CREDENTIAL = { rawId: bytes, id: "AA", type: "public-key", response: { clientDataJSON: bytes, authenticatorData: bytes, signature: bytes }, getClientExtensionResults: () => ({}) };
export const ok = (json: unknown, status = 200): PageAnswer => ({ status, json });
export const no = (status: number, error: string): PageAnswer => ({ status, json: { error } });
/** GET /v1/me of a person signed in with a passkey. */
export const me = (role = "owner", scopes = ["read", "admin", "approve"]): PageAnswer =>
  ok({ kind: "session", role, tenant: { slug: "acme", name: "Acme", language: "en" }, user: { id: "u1", display_name: "Olga", language: "en" }, scopes, approves: scopes.includes("approve") ? "owner_without_cfo" : null, pages: {} });
/** GET /v1/engine with this person's approval key in it. */
export const ENGINE = { my_passkey: { credential_id: "AA", label: "phone" }, my_passkeys: [{ credential_id: "AA", label: "phone" }], my_security_keys: [] as { credential_id: string }[], passkeys: [], cancel_window: { minutes: 0 } };

/** Lets what the page started run to its end. */
export const settle = async (): Promise<void> => { for (let n = 0; n < 120; n++) await new Promise((r) => setTimeout(r, 0)); };
export const tags = (n: FakeElement, tag: string): FakeElement[] => n.descendants().filter((e) => e.tagName === tag);
export const byId = (n: FakeElement, id: string): FakeElement | undefined => n.descendants().find((e) => e.id === id);
/** The buttons that can be pressed now, by their words. */
export const buttons = (n: FakeElement): string[] => tags(n, "button").filter((b) => !(b as unknown as { disabled?: boolean }).disabled).map((b) => b.textContent);
export const press = async (b: FakeElement | undefined): Promise<void> => {
  if (!b) throw new Error("no such button");
  await (b as unknown as { onclick: (e: { currentTarget: FakeElement }) => unknown }).onclick({ currentTarget: b });
  await settle();
};
export const links = (n: FakeElement): string[] => tags(n, "a").map((a) => (a as unknown as { href?: string }).href ?? "");

// What the small document does not have and these screens use.
const proto = FakeElement.prototype as unknown as Record<string, unknown>;
if (!("removeAttribute" in proto)) proto.removeAttribute = function (this: FakeElement, k: string) { this.attributes.delete(k); };
if (!("lastChild" in proto)) Object.defineProperty(proto, "lastChild", { get(this: FakeElement) { return this.childNodes.at(-1) ?? null; } });
const SETUP = "(globalThis.HTMLInputElement=class{get checked(){return this._c}set checked(v){this._c=v}},globalThis.confirm=()=>true,globalThis.CSS={escape:String},";

/** `expose`: an object literal in the script's own scope, such as `{f:securityCard}`. */
export function openConsole<F>(expose: string, answer: NonNullable<PageRun["answer"]>, o: { lang?: "en" | "nl"; credentials?: object; timers?: (() => unknown)[] } = {}): F {
  const html = consolePage("n", { origin: ORIGIN, rpId: RPID, mailDomain: "", engine: true, trial: false, idps: [], guest: false } as never);
  return runPage<F>(html, `${SETUP}${expose})`, {
    origin: ORIGIN, meta: "purser-cloud", answer, ...(o.credentials ? { credentials: o.credentials } : {}), ...(o.timers ? { timers: o.timers } : {}),
    stored: { "purser.cloud.language": o.lang ?? "en", "purser.cloud.session": JSON.stringify({ token: "test", exp: Date.now() + 3_600_000, slug: "acme" }) },
  });
}
