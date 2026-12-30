// The admin's first passkey on the Platform page (16 Dec 2026, the owner's own pilot test): the question was the
// browser's own pop-up, and in a private window Windows could not save the passkey and said only "Something went
// wrong". Now the page asks in its own card, and a save that fails says why and what to do. The rule itself is
// unchanged: no passkey, no platform action (cloud/src/adminPasskeys.ts).
import { describe, expect, it } from "vitest";
import { MESSAGES } from "../src/ui/i18n.js";
import { consolePage } from "../cloud/src/console.js";

const html = consolePage("n", { origin: "https://app.example", rpId: "app.example", mailDomain: "", engine: true });
const platform = html.slice(html.indexOf("function platformView(q){"));

describe("the admin's first passkey on the Platform page", () => {
  it("is asked for in the page's own card, never in the browser's pop-up", () => {
    expect(platform).not.toContain("confirm(t('cs.pf.passkey_q'))");
    expect(platform).toContain("mk.id='pf-pk-make'");
    expect(platform).toContain("card.id='pf-pk'");
    expect(platform).toContain("const where=await askPasskey();if(!where)throw new Error(t('cs.pf.passkey_needed'));");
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

  it("offers the phone when this device cannot make the passkey: a P-256 key is asked for, and some Windows PCs make none", () => {
    // The key stays P-256 (the server checks no other): the phone path changes where it is made, never what is asked.
    expect(html).toContain("const pkPhone=(on)=>on?{hints:['hybrid']}:{};");
    expect(platform).toContain("ph.id='pf-pk-phone'");
    expect(platform).toContain("ph.onclick=()=>{mk.disabled=ph.disabled=no.disabled=true;res('phone')}");
    const reg = platform.slice(platform.indexOf("async function adminPasskey(register){"), platform.indexOf("b.onclick=async()=>{b.disabled=true;status.replaceChildren();token=tok.value.trim()"));
    expect(reg).toContain("pubKeyCredParams:[{type:'public-key',alg:-7}]");
    expect(reg).not.toContain("alg:-257");
    expect(reg).toContain("...pkPhone(phone)");
    const enrol = html.slice(html.indexOf("async function enrolPasskey(o){"), html.indexOf("function startView(q){"));
    expect(enrol).toContain("pubKeyCredParams:[{type:'public-key',alg:-7}]");
    expect(enrol).toContain("...pkPhone(o.phone)");
    expect(html).toContain("function phoneRetry(b,o){");
    for (const lang of ["en", "nl"] as const) expect((MESSAGES[lang] as Record<string, string>)["cs.passkey_use_phone"], lang).toBeTruthy();
  });

  it("a new owner or person whose passkey was not saved is told about private windows too", () => {
    // The owner's first passkey, an invited person's, and the passkey made after an invite accepted with an account: all
    // three show the same reason and the way to the phone.
    for (const [from, to] of [["function startView(q){", "function platformView(q){"], ["function enrolView(q){", "function startView(q){"], ["async function passkeyNextView(){", "function readOnlyLine(){"]] as const) {
      const at = html.indexOf(from), end = html.indexOf(to, at);
      expect(html.slice(at, end < 0 ? at + 6000 : end), from).toContain("status.replaceChildren(...passkeyFail(");
    }
    const fail = html.slice(html.indexOf("function passkeyFail(e,b,how){")).split("\n")[0]!;
    expect(fail).toContain("const out=[note(e.name==='NotAllowedError'?t('cs.passkey_not_saved'):e.message,'bad')];if(e.name==='NotAllowedError')out.push(phoneRetry(b,how));return out}");
    // 29 Dec 2026: on a phone "use your phone" helped nobody; there it is one line, and only there.
    expect(fail).toContain("if(e.name==='NotAllowedError'&&/Android|iP(?:hone|ad|od)/.test(UA))return [note(t('cs.face_not_on'),'bad')");
    expect((MESSAGES.en as Record<string, string>)["cs.passkey_not_saved"]).toMatch(/private window/);
  });

  // 27 Dec 2026: /v1/health said that security was not ok, and nobody could see why without writing a request by hand.
  it("shows why security is not ok: each alarm of the last day by its company, as text, and says so when there is none", () => {
    const at = platform.indexOf("alarms.id='pf-alarms'"), card = platform.slice(at, platform.indexOf("const make=", at));
    for (const kind of ["alarm.raised", "integrity.alarm", "tamper.alarm"]) expect(card).toContain(`log('${kind}')`);
    // One after the other: a missing step-up starts one ceremony, not three at once.
    expect(card).not.toContain("Promise.all");
    expect(card).toContain("t('cs.pf.al.none')");
    expect(card).not.toMatch(/innerHTML|x\.ip\b|x\.actor\b/);
    expect(platform).toContain("(wts?[wts]:[]),alarms,");
  });
});
