// The admin's first passkey on the Platform page (16 Dec 2026, the owner's own pilot test): the question was the
// browser's own pop-up, and in a private window Windows could not save the passkey and said only "Something went
// wrong". Now the page asks in its own card, and a save that fails says why and what to do. The rule itself is
// unchanged: no passkey, no platform action (cloud/src/adminPasskeys.ts).
import { describe, expect, it } from "vitest";
import { MESSAGES } from "../src/ui/i18n.js";
import { consolePage } from "../cloud/src/console.js";

const html = consolePage("n", { origin: "https://app.example", rpId: "app.example", mailDomain: "", engine: true });
const platform = html.slice(html.indexOf("function platformView(){"));

describe("the admin's first passkey on the Platform page", () => {
  it("is asked for in the page's own card, never in the browser's pop-up", () => {
    expect(platform).not.toContain("confirm(t('cs.pf.passkey_q'))");
    expect(platform).toContain("mk.id='pf-pk-make'");
    expect(platform).toContain("card.id='pf-pk'");
    expect(platform).toContain("if(!(await askPasskey()))throw new Error(t('cs.pf.passkey_needed'));");
  });

  it("saying no still shows nothing: the refusal is the same as before", () => {
    expect(platform).toContain("no.onclick=()=>{out.replaceChildren();res(false)}");
    // The passkey ceremony still comes before the list is asked for again.
    expect(platform).toContain("await adminPasskey(j.code==='admin_passkey_required');({r,j}=await adminCall('/v1/admin/companies'))");
  });

  it("a passkey the device could not save says why and what to do, and registers nothing", () => {
    const reg = platform.slice(platform.indexOf("async function adminPasskey(register){"), platform.indexOf("b.onclick=async()=>{b.disabled=true;status.replaceChildren();token=tok.value.trim()"));
    expect(reg).toContain("catch(e){out.replaceChildren();throw new Error(t('cs.pf.passkey_save_failed'))}");
    // The failed save is thrown before the page posts anything to /v1/admin/passkey.
    expect(reg.indexOf("cs.pf.passkey_save_failed")).toBeLessThan(reg.indexOf("adminCall('/v1/admin/passkey',{"));
    for (const lang of ["en", "nl"] as const) {
      const m = MESSAGES[lang] as Record<string, string>;
      for (const k of ["cs.pf.pk_h", "cs.pf.pk_s", "cs.pf.pk_make", "cs.pf.pk_later", "cs.pf.passkey_save_failed", "cs.passkey_not_saved"]) expect(m[k], `${lang} ${k}`).toBeTruthy();
    }
    expect((MESSAGES.en as Record<string, string>)["cs.pf.passkey_save_failed"]).toMatch(/private window/);
  });

  it("a new owner or person whose passkey was not saved is told about private windows too", () => {
    const start = html.slice(html.indexOf("function startView(q){"), html.indexOf("function platformView(){"));
    expect(start.split("e.name==='NotAllowedError'?t('cs.passkey_not_saved')").length - 1 + start.split("x.name==='NotAllowedError'?t('cs.passkey_not_saved')").length - 1).toBe(2);
    expect((MESSAGES.en as Record<string, string>)["cs.passkey_not_saved"]).toMatch(/private window/);
  });
});
