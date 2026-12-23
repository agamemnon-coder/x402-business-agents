// ASVS V8.3.3: a person accepts the privacy notice, by its version, before their passkey is enrolled; the acceptance is
// kept as their security event (privacy.accepted). Without it, or with another version, nothing is enrolled.
import { describe, expect, it } from "vitest";
import { PRIVACY_NOTICE } from "../cloud/src/privacy.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { signIn, signInAssertion, testCloud } from "./support/cloud.js";

const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");

describe("the privacy notice, accepted before a passkey is enrolled", () => {
  it("refuses an enrolment without the notice's version, or with another; enrols with it and records the acceptance", async () => {
    const c = testCloud();
    try {
      const t = await c.tenant("acme");
      const u = await c.req("POST", "/v1/users", { key: t.session, body: { display_name: "Carla", role: "cfo" } });
      const id = u.json.id as string;
      const e = await c.req("POST", `/v1/users/${id}/enrolment`, { key: t.session });
      const pk = softPasskey();
      const credential_id = b64u(crypto.getRandomValues(new Uint8Array(16)));
      const base = { tenant: "acme", enrolment_id: e.json.enrolment_id, token: e.json.token, credential_id, x: Buffer.from(pk.key.qx.slice(2), "hex").toString("base64url"), y: Buffer.from(pk.key.qy.slice(2), "hex").toString("base64url"), assertion: signInAssertion({ pk }, e.json.token as string) };
      for (const extra of [{}, { privacy_notice: "2020-01-01" }]) {
        const r = await c.req("POST", "/v1/auth/enrol", { body: { ...base, ...extra } });
        expect(r.status).toBe(400);
        expect(r.json.error).toContain(`accept the privacy notice first (${PRIVACY_NOTICE.path}, version ${PRIVACY_NOTICE.version})`);
      }
      // Nothing was enrolled: the invite is still unused and no passkey signs in.
      expect((await c.req("GET", `/v1/users/${id}/passkeys`, { key: t.session })).json.items).toEqual([]);
      const ok = await c.req("POST", "/v1/auth/enrol", { body: { ...base, privacy_notice: PRIVACY_NOTICE.version } });
      expect(ok.status).toBe(201);
      await signIn(c, "acme", { pk, credential_id });
      const events = (await c.req("GET", "/v1/security/events", { key: t.session })).json.items as { kind: string; actor: string; detail: Record<string, string> }[];
      expect(events.find((x) => x.kind === "privacy.accepted" && x.actor === id)?.detail).toEqual({ notice: PRIVACY_NOTICE.path, version: PRIVACY_NOTICE.version });
    } finally { c.close(); }
  });

  it("the console asks for it: an unticked box keeps the passkey button off, and the version ticked is sent", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../cloud/src/console.ts", import.meta.url), "utf8");
    expect(src).toMatch(/box\.type='checkbox'/);
    expect(src).toMatch(/b\.disabled=true;box\.onchange=\(\)=>\{b\.disabled=!box\.checked\|\|was\}/);
    const signIn = readFileSync(new URL("../cloud/src/consoleSignIn.ts", import.meta.url), "utf8");
    expect(src).toContain("privacy_notice:CFG.privacyNotice");
    // The helper, and its two callers: the first run and the invite, where the box also holds back the providers' buttons.
    expect((src + signIn).match(/consentBox\(/g)).toHaveLength(3);
    expect(signIn).toContain("for(const x of all)x.disabled=v");
  });
});
