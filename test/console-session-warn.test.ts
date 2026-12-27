// The console's session warning and the page it returns to (cloud/src/sessionWarn.ts; production walkthrough, 3 Dec: a
// 15-minute session ended with no warning, and the sign-in forgot the page). Since 12 Dec 2026 a session's end moves on
// with the person's own requests (cloud/src/auth.ts SESSION_IDLE_MS); two minutes before its end the console warns, and
// "Stay signed in" runs a fresh passkey sign-in.
import { describe, expect, it } from "vitest";
import { runInNewContext } from "node:vm";
import { RETURN_KEEP_MS, SESSION_JS, SESSION_WARN_MS } from "../cloud/src/sessionWarn.js";
import { SESSION_TTL_MS } from "../cloud/src/auth.js";
import { consolePage } from "../cloud/src/console.js";

const T0 = Date.parse("2026-12-03T10:00:00.000Z");

// The very source the console's script carries, run here: what these tests hold is what the browser runs.
type Phase = { phase: "none" | "live" | "warn" | "ended"; left: number };
const fns = runInNewContext(`${SESSION_JS};({ sessionPhase, returnAfterSignIn, SESSION_WARN_MS, RETURN_KEEP_MS })`) as {
  sessionPhase(exp: unknown, now: number, warnMs: number): Phase;
  returnAfterSignIn(saved: unknown, slug: string, now: number, keepMs: number): string | null;
  SESSION_WARN_MS: number; RETURN_KEEP_MS: number;
};
// Plain objects of this realm, so toEqual compares values only.
const sessionPhase = (exp: unknown, now: number, warnMs: number): Phase => ({ ...fns.sessionPhase(exp, now, warnMs) });
const returnAfterSignIn = fns.returnAfterSignIn;

describe("when the console warns that a session ends", () => {
  it("says nothing without a session, stays quiet until two minutes before the end, warns in them, and ends at the end", () => {
    expect(SESSION_WARN_MS).toBe(120_000);
    expect(fns.SESSION_WARN_MS).toBe(SESSION_WARN_MS);
    expect(fns.RETURN_KEEP_MS).toBe(RETURN_KEEP_MS);
    expect(sessionPhase(null, T0, SESSION_WARN_MS)).toEqual({ phase: "none", left: 0 });
    expect(sessionPhase("soon", T0, SESSION_WARN_MS)).toEqual({ phase: "none", left: 0 });
    expect(sessionPhase(Number.NaN, T0, SESSION_WARN_MS)).toEqual({ phase: "none", left: 0 });
    const exp = T0 + SESSION_TTL_MS;
    expect(sessionPhase(exp, T0, SESSION_WARN_MS)).toEqual({ phase: "live", left: SESSION_TTL_MS });
    expect(sessionPhase(exp, exp - SESSION_WARN_MS - 1, SESSION_WARN_MS).phase).toBe("live");
    expect(sessionPhase(exp, exp - SESSION_WARN_MS, SESSION_WARN_MS)).toEqual({ phase: "warn", left: SESSION_WARN_MS });
    expect(sessionPhase(exp, exp - 1, SESSION_WARN_MS)).toEqual({ phase: "warn", left: 1 });
    expect(sessionPhase(exp, exp, SESSION_WARN_MS)).toEqual({ phase: "ended", left: 0 });
    expect(sessionPhase(exp, exp + 60_000, SESSION_WARN_MS)).toEqual({ phase: "ended", left: 0 });
  });

  it("gives the person at least the 20 seconds WCAG 2.2.1 asks for, and never touches the session's length", () => {
    expect(SESSION_WARN_MS).toBeGreaterThanOrEqual(20_000);
    expect(SESSION_TTL_MS).toBe(15 * 60 * 1000);
  });
});

describe("the page a sign-in returns to", () => {
  const saved = (hash: string, o: { slug?: string; at?: number } = {}) => ({ hash, slug: o.slug ?? "acme", at: o.at ?? T0 });

  it("is the page the session ended on: a list, a filtered list, a record", () => {
    expect(returnAfterSignIn(saved("#/invoices"), "acme", T0 + 60_000, RETURN_KEEP_MS)).toBe("#/invoices");
    expect(returnAfterSignIn(saved("#/invoices?f=waiting_cfo"), "acme", T0, RETURN_KEEP_MS)).toBe("#/invoices?f=waiting_cfo");
    expect(returnAfterSignIn(saved("#/invoices/AP-2026-0042"), "acme", T0, RETURN_KEEP_MS)).toBe("#/invoices/AP-2026-0042");
    expect(returnAfterSignIn(saved("#/transactions?from=2026-11-01&to=2026-11-30"), "acme", T0, RETURN_KEEP_MS)).toBe("#/transactions?from=2026-11-01&to=2026-11-30");
  });

  it("is never another company's page, a stale one, or one from the future", () => {
    expect(returnAfterSignIn(saved("#/invoices"), "other-co", T0, RETURN_KEEP_MS)).toBeNull();
    expect(returnAfterSignIn(saved("#/invoices"), "acme", T0 + RETURN_KEEP_MS + 1, RETURN_KEEP_MS)).toBeNull();
    expect(returnAfterSignIn(saved("#/invoices"), "acme", T0 - 1, RETURN_KEEP_MS)).toBeNull();
  });

  it("is never the sign-in, the first run, an invite, a provider's way back, the platform page or an odd address", () => {
    for (const h of ["#/sign-in", "#/start", "#/enrol?e=x&k=y", "#/oidc?code=c", "#/guest", "#/connect?code=c", "#/platform",
      "", "#", "#/", "/invoices", "https://evil.example/#/invoices", "#/invoices/<script>", "#/Invoices", "#//evil.example", "#/invoices/a/b"]) {
      expect(returnAfterSignIn(saved(h), "acme", T0, RETURN_KEEP_MS), h).toBeNull();
    }
  });

  it("an agent ask from the phone ping (kept before any sign-in) opens after any company's sign-in; nothing else does so", () => {
    const ask = `#/passports?ask=ask_${"a1".repeat(16)}`;
    expect(returnAfterSignIn({ hash: ask, slug: "*", at: T0 }, "acme", T0 + 60_000, RETURN_KEEP_MS)).toBe(ask);
    expect(returnAfterSignIn({ hash: "#/invoices", slug: "*", at: T0 }, "acme", T0, RETURN_KEEP_MS)).toBeNull();
    expect(returnAfterSignIn({ hash: `${ask}&x=1`, slug: "*", at: T0 }, "acme", T0, RETURN_KEEP_MS)).toBeNull();
    expect(returnAfterSignIn({ hash: "#/passports?ask=ask_short", slug: "*", at: T0 }, "acme", T0, RETURN_KEEP_MS)).toBeNull();
    expect(returnAfterSignIn({ hash: ask, slug: "*", at: T0 }, "acme", T0 + RETURN_KEEP_MS + 1, RETURN_KEEP_MS)).toBeNull();
  });

  it("is nothing when nothing usable was kept", () => {
    for (const v of [null, undefined, "#/invoices", 42, {}, { hash: "#/invoices" }, { hash: "#/invoices", slug: "acme" }, { hash: "#/invoices", slug: "acme", at: "now" }]) {
      expect(returnAfterSignIn(v, "acme", T0, RETURN_KEEP_MS)).toBeNull();
    }
  });
});

describe("the console page carries them", () => {
  const html = consolePage("n0nce", { origin: "https://cloud.example", rpId: "cloud.example", mailDomain: "" });
  it("as their own source, with the warning, the fresh passkey sign-in behind Stay signed in, and the page kept at the end", () => {
    expect(html).toContain(SESSION_JS);
    // "Stay signed in" signs in with the passkey again (signIn: the challenge and navigator.credentials.get), never a renewal call.
    expect(html).toMatch(/stay\.onclick=async\(\)=>\{(?:[^\n]*\n){1,5}[^\n]*await signIn\(was\.slug,st\)/);
    expect(html).not.toMatch(/\/v1\/auth\/(renew|refresh|extend)/);
    // 23 Dec 2026: a look around with a pilot key has no passkey yet. Being here moves its end, as any request does; it opens nothing more.
    expect(html).toContain("else if(was.via==='starter')await api('/v1/me');");
    // The end keeps the page; the sign-in opens it.
    expect(html).toContain("function endSession(){notice=endedWords();keepPage();");
    expect(html).toContain("go(takePage(slug)||'#/overview')");
  });

  it("keeps no page past a sign-out on purpose, as a guest or by a new person; one by Google opens the page only for the same company", () => {
    expect(html).toContain("const dropPage=()=>{try{sessionStorage.removeItem(RETURN_KEY)}catch(e){}};");
    expect(html).toMatch(/\$\('#out'\)\.onclick=async\(\)=>\{[^\n]*forget\(\);dropPage\(\);/);
    // 21 Dec 2026: a session that ended comes back to its page however the person signs in again, if it is the same company
    // (returnAfterSignIn); an invite just accepted starts at its passkey.
    expect(html).toContain("if(S.pk){dropPage();return go('#/passkey')}go(takePage(S.slug)||'#/overview')");
    expect(html).toMatch(/slug:r\.tenant,guest:true\};save\(S\);dropPage\(\);ME=null;go\(GUEST_LANDING\)/);
  });

  it("draws the page again when Stay signed in was answered by another person's passkey", () => {
    expect(html).toContain("const who=ME&&ME.user?ME.user.id:null;");
    expect(html).toContain("await signIn(was.slug,st);\n          const m=await me();if(!who||!m||!m.user||m.user.id!==who){sessBarOff();dropPage();route();return}}");
  });
});
