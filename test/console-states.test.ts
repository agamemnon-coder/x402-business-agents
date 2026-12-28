// X-591-101 (11 Dec 2026): Purser Cloud's empty and error states share one shape: an icon, a title, one line and the way
// on. A page that does not load offers "Try again" and the way back to the overview, never a bare line of red text.
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { t } from "../src/ui/i18n.js";

const html = consolePage("n0nce", { origin: "https://x.test", rpId: "x.test", mailDomain: "" });

describe("Purser Cloud's empty and error states", () => {
  it("draws every empty list and the failed page with the one stateBox", () => {
    expect(html).toContain("const stateBox=(kind,icon,title,sub,actions)=>el('div','empty state '+kind,");
    expect(html).toContain("stateBox('none','inbox',t('no_invoices_yet')");
    expect(html).toContain("stateBox('none','inbox',t('nothing_here'),t('no_invoice_in_state'))");
    expect(html).toContain("stateBox('none','arrow-left-right',t('cs.no_movements'),t('cs.nothing_matches'))");
    expect(html).not.toContain("list.append(el('div','empty',[el('b',''");
  });

  it("offers Try again and the overview when a page fails, and says why", () => {
    expect(html).toContain("again.onclick=()=>route()");
    expect(html).toContain("home.href='#/overview'");
    expect(html).toContain("still('broken',t('cs.state.err_h'),t('cs.load_failed',{error:e.message}),[again,home])");
    expect(html).toContain("box.setAttribute('role','alert');view().replaceChildren(box)");
    expect(html).not.toContain("view().replaceChildren(note(t('cs.load_failed'");
  });

  it("says it in English and Dutch", () => {
    for (const k of ["cs.state.err_h", "cs.state.retry", "cs.state.home"] as const) {
      expect(t("en", k)).not.toBe(k);
      expect(t("nl", k)).not.toBe(k);
      expect(t("nl", k)).not.toBe(t("en", k));
    }
  });
});
