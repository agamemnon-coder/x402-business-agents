// Home's live demo (src/redesign/homeDemo.ts, 21 Dec 2026): a page where someone signs with a passkey loads only this
// site's own scripts, opens nothing before the visitor presses the button, keeps the CFO's viewer key to itself, and
// says only what the engine and the records show. The full flow in a real browser: test/browser/support/homeDemo.ts.
import { describe, expect, it } from "vitest";
import { SAMPLES } from "../cloud/src/engine/samples.gen.js";
import { TRY_ALONE_LIMIT } from "../src/config/policy.js";
import { tryRedirect } from "../src/lib/tryRedirect.js";
import { buildPages } from "../src/relay/assets.js";
import { builtOnRows } from "../src/redesign/builtOnRows.js";
import { CFO_FORWARD_JS, homePage } from "../src/redesign/home.js";
import { DEMO_COPY, DEMO_INVOICES, DEMO_JS, DEMO_LIMIT, SIGNED } from "../src/redesign/homeDemo.js";
import { redTeamRun } from "../src/redesign/redTeamRecord.js";
import { vic3Run } from "../src/redesign/vic3Run.js";
import { MOTION_JS } from "../src/ui/sealMotion.js";
import { pageResponse, type Pages } from "../worker/src/core.js";
import { NOT_COUNTED, signsWithPasskey } from "../worker/src/webAnalytics.js";
import { PAID, SHA, TERMS, homeDemoPage, type Answer, type Ask } from "./fakes/homeDemoPage.js";

const BASE = "https://purseragent.com", TOKEN = "ab".repeat(16), pages = buildPages() as unknown as Pages;
const get = async (path: string) => { const r = pageResponse(new Request(`${BASE}${path}`), pages, { webAnalyticsToken: TOKEN })!; return { status: r.status, csp: r.headers.get("content-security-policy") ?? "", html: await r.text() }; };
const home = await get("/home"), text = home.html.replace(/<(script|style)[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const scripts = (html: string) => [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]!);

describe("a page where someone signs loads no third party's script", () => {
  it.each(["/", "/home"])("%s: its own scripts only, even with web analytics on", async (path) => {
    const p = await get(path); expect(p.status).toBe(200); expect(NOT_COUNTED.has(path)).toBe(true); expect(signsWithPasskey(p.html)).toBe(true);
    for (const s of scripts(p.html)) expect(s).toMatch(/^\/assets\/[a-z-]+\.js\?v=[0-9a-f]{12}$/);
    expect(p.html).not.toContain("cloudflareinsights"); expect(p.csp).not.toMatch(/cloudflareinsights|https?:|\*|unsafe|strict-dynamic/);
    expect(/connect-src ([^;]+)/.exec(p.csp)![1]).toBe("'self'"); expect(p.csp).toContain("require-trusted-types-for 'script'");
  });
  it("so does every other page of the site that asks for a passkey", async () => {
    let n = 0;
    for (const [name, html] of Object.entries(pages as unknown as Record<string, unknown>)) {
      if (typeof html !== "string" || !/^<!doctype html/i.test(html) || !signsWithPasskey(html)) continue;
      n++; for (const s of scripts(html)) expect(s, name).not.toMatch(/^(https?:)?\/\//); expect(html, name).not.toContain("cloudflareinsights");
    }
    expect(n).toBeGreaterThan(0);
  });
});

describe("the demo asks before it does anything", () => {
  it("hands the CFO's own link on before any other line of the page runs", () => {
    const js = /<script>([\s\S]*?)<\/script\b[^>]*>/i.exec(home.html)![1]!, at = js.indexOf(CFO_FORWARD_JS.trim()); expect(at).toBeGreaterThanOrEqual(0);
    expect(at).toBeLessThan(js.search(/\bfetch\(|sendBeacon\(/)); expect(/\blocation\.|\bhistory\b|document\.URL/.test(MOTION_JS)).toBe(false);
  });
  it("reaches the engine through one function, started by the button alone, and never reads a viewer or runner key", () => {
    expect(DEMO_JS.match(/\bfetch\(/g)).toHaveLength(1); expect(DEMO_JS).not.toMatch(/view=|runner=|innerHTML|insertAdjacentHTML/);
    expect(DEMO_JS.match(/\bbegin\b/g)!.length).toBe(2); expect(DEMO_JS).not.toMatch(/\bbegin\(\);/);
  });
  it("shows the engine's own samples, under the engine's own limit", () => {
    expect(DEMO_LIMIT.start).toBe(Number(TRY_ALONE_LIMIT.amount));
    for (const i of DEMO_INVOICES) { const row = SAMPLES.find((s) => s.key === i.key)!.row!; expect([i.vendor, i.no, i.cents]).toEqual([row.vendor, row.invoice_no, Math.round(Number(row.amount) * 100)]); }
    expect(SIGNED.cents).toBeGreaterThan(DEMO_LIMIT.start * 100);
  });
  it("does not say it pays while it is still checking: the button says One moment until the engine answers", () => {
    expect(DEMO_JS).toContain('show("paying", { say: C.payingSay, go: [C.busy] })'); expect(JSON.stringify(DEMO_COPY)).not.toContain('"Paying"');
  });
  it("says a payment is not signed until it is", () => { expect(DEMO_COPY.seal.waiting).toContain("not signed yet"); expect(home.html).toContain(`aria-label="${DEMO_COPY.seal.waiting}"`); });
});

// The money-path review of 22 Dec 2026: Home said "nothing was signed and nothing was paid" after a lost answer, "already
// paid" to any 409, and "paid in the Airwallex sandbox" of a transfer only sent. The script itself, against an engine whose
// answers get lost (test/fakes/homeDemoPage.ts).
describe("the demo says only what the engine answered", () => {
  const NOTHING = /Nothing was signed|nothing was paid/i, UNSEEN = "It was signed. Purser can't see yet whether it was paid.";
  const changed = (a: Ask) => (a.body?.terms as { amount?: string } | undefined)?.amount === "1850.01";
  const on = (end: string, method: string, f: (nth: number, a: Ask) => Answer | undefined) => { let n = 0; return (a: Ask) => (a.method === method && a.path.endsWith(end) && a.path.includes("/proposals/") ? f(++n, a) : undefined); };
  const all = (...fs: ((a: Ask) => Answer | undefined)[]) => (a: Ask) => { for (const f of fs) { const r = f(a); if (r) return r; } return undefined; };
  // No answer at all, a server's error, and an answer cut short are the same to a visitor: nobody said what happened.
  const LOST: [string, Answer][] = [["no answer", "lost"], ["a 500", { status: 500, json: { error: "internal error" } }], ["an answer cut short", { status: 200, json: undefined }], ["an answer that says nothing", { status: 200, json: {} }]];

  it("with every answer there: signed, paid, one cent refused", async () => {
    const p = homeDemoPage(() => undefined); await p.sign();
    expect(p.state()).toBe("paid"); expect(p.told.at(-1)).toMatchObject({ sha: SHA }); expect(p.asked("/P-1/pay")).toHaveLength(1);
    await p.press(); expect(p.state()).toBe("refused");
  });
  it("before /approve is sent, a lost answer is still: nothing was signed and nothing was paid", async () => {
    const p = homeDemoPage((a) => (a.path === "/v1/engine/samples/clean" ? "lost" : undefined)); await p.press();
    expect(p.note()).toContain("Nothing was signed and nothing was paid."); expect(p.asked("/approve")).toHaveLength(0);
  });

  it.each(LOST)("/approve, %s, and the proposal says it is approved: it goes on and pays", async (_, lost) => {
    const p = homeDemoPage(all(on("/approve", "POST", () => lost), on("/terms", "GET", (n) => TERMS(n > 1)))); await p.sign();
    expect(p.state()).toBe("paid"); expect(p.asked("/approve")).toHaveLength(1); expect(p.shown()).not.toMatch(NOTHING);
  });
  it.each(LOST)("/approve, %s, and the proposal says it is not approved: no signature, not paid, sign again", async (_, lost) => {
    const p = homeDemoPage(on("/approve", "POST", (n) => (n === 1 ? lost : undefined))); await p.sign();
    expect(p.state()).toBe("sign"); expect(p.shown()).toContain("Purser has no signature from you for this payment."); expect(p.asked("/P-1/pay")).toHaveLength(0);
    await p.press(); expect(p.state()).toBe("paid");
  });
  it.each(LOST)("/approve, %s, and the proposal can't be read either: the result is not known, until it can", async (_, lost) => {
    let back = false;
    const p = homeDemoPage(all(on("/approve", "POST", () => lost), on("/terms", "GET", (n) => (n === 1 ? undefined : back ? TERMS(true) : lost)))); await p.sign();
    expect(p.state()).toBe("error"); expect(p.shown()).toMatch(/not known/); expect(p.shown()).not.toMatch(NOTHING); expect(p.seal()).not.toMatch(/not signed/); expect(p.told.filter(Boolean)).toHaveLength(0);
    await p.press(); expect(p.shown()).toMatch(/not known/);
    back = true; await p.press(); expect(p.state()).toBe("paid"); expect(p.asked("/approve")).toHaveLength(1);
  });
  // An unanswered signature may have been taken: the next one is then refused as already approved, which is no "didn't go through".
  it("a second signature refused as already approved while the proposal can't be read: not known yet, and Check again pays", async () => {
    let back = false;
    const already = { status: 200, json: { status: "refused", message: "P-1 is APPROVED, not waiting for approval. Nothing was paid." } };
    const p = homeDemoPage(all(on("/approve", "POST", (n) => (n === 1 ? "lost" : already)), on("/terms", "GET", (n) => (n <= 2 ? undefined : back ? TERMS(true) : "lost")))); await p.sign();
    expect(p.shown()).toContain("Purser has no signature from you for this payment."); await p.press();
    expect(p.state()).toBe("error"); expect(p.shown()).toMatch(/not known yet/); expect(p.shown()).not.toMatch(/didn't go through|nothing was/i); expect(p.button()).toBe("Check again"); expect(p.seal()).not.toMatch(/not signed/); expect(p.asked("/P-1/pay")).toHaveLength(0);
    back = true; await p.press(); expect(p.state()).toBe("paid"); expect(p.asked("/approve")).toHaveLength(2);
  });
  it("a closed window: nothing was signed; after an earlier signature only that nothing was signed this time", async () => {
    const p = homeDemoPage(on("/approve", "POST", (n) => (n === 1 ? "lost" : undefined))); await p.press(); await p.press(); expect(p.state()).toBe("sign");
    p.device.cancel = true; await p.press(); expect(p.say()).toBe("Nothing was signed. The window was closed or timed out.");
    await p.press(); expect(p.shown()).toContain("Purser has no signature from you for this payment.");
    p.device.cancel = true; await p.press(); expect(p.say()).toBe("Nothing was signed this time. The window was closed or timed out."); expect(p.asked("/approve")).toHaveLength(1);
    await p.press(); expect(p.state()).toBe("paid");
  });
  it("a second signature that can't be made: nothing this time, and it can be signed again", async () => {
    const p = homeDemoPage(on("/approve", "POST", (n) => (n === 1 ? "lost" : undefined))); await p.sign();
    p.device.broken = true; await p.press(); expect(p.say()).toBe("Nothing was signed this time. You can sign again."); expect(p.shown()).not.toMatch(/nothing was paid/i);
    await p.press(); expect(p.state()).toBe("paid");
  });
  it("/approve refused: the engine's own words", async () => {
    const said = "This passkey is not the company's. Nothing was paid.", p = homeDemoPage(on("/approve", "POST", () => ({ status: 200, json: { status: "refused", message: said } }))); await p.sign();
    expect(p.state()).toBe("error"); expect(p.note()).toContain(said); expect(p.asked("/P-1/pay")).toHaveLength(0);
  });

  it.each(LOST)("/pay, %s, once: asked again with the same terms and signature, and paid_once is paid", async (_, lost) => {
    const p = homeDemoPage(on("/pay", "POST", (n) => (n === 1 ? lost : PAID({ outcome: "paid_once" })))); await p.sign();
    const [one, two, ...more] = p.asked("/P-1/pay"); expect(more).toHaveLength(0); expect(two!.body).toEqual(one!.body);
    expect(p.state()).toBe("paid"); expect(p.shown()).not.toMatch(NOTHING);
  });
  it.each(LOST)("/pay, %s, twice: signed, and it can't see whether it was paid, until it can", async (_, lost) => {
    let back = false;
    const p = homeDemoPage(on("/pay", "POST", () => (back ? PAID({ outcome: "paid_once" }) : lost))); await p.sign();
    expect(p.say()).toBe(UNSEEN); expect(p.shown()).not.toMatch(NOTHING); expect(p.told.filter(Boolean)).toHaveLength(0); expect(p.asked("/P-1/pay")).toHaveLength(2);
    back = true; await p.press(); expect(p.state()).toBe("paid"); expect(p.asked("/approve")).toHaveLength(1);
    expect(new Set(p.asked("/P-1/pay").map((a) => JSON.stringify(a.body))).size).toBe(1);
  });
  it("/pay lost, then an answer that doesn't settle it (a 429): still can't see, with the engine's words", async () => {
    const said = "This test company has tried to pay 30 times, its limit.", p = homeDemoPage(on("/pay", "POST", (n) => (n === 1 ? "lost" : { status: 429, json: { error: said } }))); await p.sign();
    expect(p.say()).toBe(UNSEEN); expect(p.note()).toContain(said);
  });
  it("/pay answered with a refusal: signed, not paid, and why", async () => {
    const said = "This payment's approval has expired.", p = homeDemoPage(on("/pay", "POST", () => ({ status: 409, json: { error: said } }))); await p.sign();
    expect(p.say()).toBe("It was signed, but Purser did not pay it."); expect(p.note()).toContain(said); expect(p.shown()).not.toMatch(/already paid/i);
  });

  it.each(LOST)("the changed cent, %s: back to the paid state, and it says that check got no answer", async (_, lost) => {
    let back = false;
    const p = homeDemoPage(on("/pay", "POST", (_n, a) => (changed(a) && !back ? lost : undefined))); await p.sign(); await p.press();
    expect(p.state()).toBe("paid"); expect(p.note()).toContain("The one-cent check got no answer"); expect(p.shown()).not.toMatch(NOTHING); expect(p.told.at(-1)).toMatchObject({ sha: SHA });
    back = true; await p.press(); expect(p.state()).toBe("refused");
  });
  it("the changed cent, answered with anything but a refusal: no refusal is shown", async () => {
    const p = homeDemoPage(on("/pay", "POST", (_n, a) => (changed(a) ? PAID({ transfers_before: 1, transfers_after: 2 }) : undefined))); await p.sign(); await p.press();
    expect(p.state()).toBe("paid"); expect(p.note()).toContain("did not end in a refusal");
  });

  it("a 409 shows the engine's own reason as text, and is not called a paid invoice", async () => {
    const said = "This invoice waits for a person: <b>its account changed</b> {amount}", p = homeDemoPage((a) => (a.path === "/v1/engine/invoices/AP-1/pay" ? { status: 409, json: { error: said, code: "conflict" } } : undefined)); await p.press();
    expect(p.state()).toBe("error"); expect(p.note()).toContain(said); expect(p.shown()).not.toMatch(/already paid/i);
  });
  it("says paid in the Airwallex sandbox only of a transfer that is PAID there", async () => {
    const paid = async (awx: unknown) => { const p = homeDemoPage(on("/pay", "POST", (_n, a) => (changed(a) ? undefined : PAID(awx ? { airwallex_payout: awx } : {})))); await p.sign(); expect(p.state()).toBe("paid"); return p.note(); };
    expect(await paid({ source: "airwallex-sandbox", status: "PAID" })).toContain("Paid in the Airwallex sandbox, with test money.");
    for (const status of ["SCHEDULED", "SENT", "PROCESSING"]) expect(await paid({ source: "airwallex-sandbox", status }), String(status)).toMatch(/^Paid on a simulated bank and sent to the Airwallex sandbox, with test money\./);
    // What the bank answered, when it did not pay or said no status (the review of 22 Dec 2026).
    for (const [status, says] of [["FAILED", "the transfer failed"], ["CANCELLED", "the transfer was cancelled"], [undefined, "no status yet"]] as const) {
      const note = await paid({ source: "airwallex-sandbox", status }); expect(note, String(status)).toMatch(/^Paid on a simulated bank, with test money\./); expect(note).toContain(says); expect(note).not.toMatch(/sent to the Airwallex|Paid in the Airwallex/);
    }
    for (const awx of [null, { source: "simulated", reason: "timeout" }]) expect(await paid(awx)).toMatch(/^Paid on a simulated bank, with test money\./);
  });
  it("names Face ID on the button only: what happened is told of your passkey", async () => {
    const p = homeDemoPage(() => undefined); expect(p.button()).toBe("Sign with Face ID"); await p.sign();
    expect(p.say()).toBe("Signed with your passkey alone."); expect(DEMO_COPY.signedBoth.join(" ")).toBe("Signed with your passkey and a post-quantum key.");
  });
});

describe("old /try links", () => {
  it.each([["", "/home?from=try"], ["?from=x", "/home?from=try"], ["?e=1", "/home?from=try&e=1"], ["?v=1", "/try/full?v=1"], ["?present=1", "/try/full?present=1"], ["?tour=1&e=2", "/try/full?tour=1&e=2"]])("%s goes to %s", (q, to) => expect(tryRedirect(q)).toBe(to));
  it("never leave the site", () => { for (const q of ["?from=//evil.example", "?v=//evil.example", "?x=https://evil.example/", "?present=%0d%0aSet-Cookie:a"]) expect(tryRedirect(q)).toMatch(/^\/(home|try\/full)\?[^\r\n]*$/); });
});

describe("Home says only what a record shows", () => {
  const r = redTeamRun();
  it("the attacks are the newest run's, each by name, with who has not tested it", () => {
    expect(text).toContain(`${r.run} attacks.`); expect(text).toContain("No outside firm has tested Purser yet."); expect(r.run).toBeGreaterThan(0);
  });
  it("built on, each name with its record, and no name without one", () => {
    const rows = builtOnRows(); expect(rows.map((x) => x.name)).toEqual(["Airwallex", "Alta", "Visa", "T:0", "Claude"]);
    for (const x of rows) { expect(text.replace(/T:\s*0\s*(?=[' ])/g, "T:0")).toContain(x.proof); expect(`${x.proof} ${x.award}`).not.toMatch(/partner|endors|certif/i); }
    expect(builtOnRows(undefined, null).map((x) => x.name)).not.toContain("Visa"); expect(vic3Run()).not.toBeNull();
  });
  it("makes no claim it would have to take back", () => { expect(text).not.toMatch(/quantum[- ]proof|EU[- ]only|\bcertified\b|unhackable|bank[- ]grade/i); expect(text).toMatch(/test money only/i); });
  it("carries no company form or registration number", () => { expect(home.html).not.toMatch(/\bKvK\b|eenmanszaak|sole proprietor/i); });
  it("leads agents to their page from the footer", () => { expect(/<footer[\s\S]*<\/footer>/.exec(homePage())![0]).toMatch(/<a [^>]*href="[^"]*for-agents"[^>]*>For AI agents<\/a>/); });
});

describe("Home as Markdown, for agents", () => {
  const md = (pages as unknown as { markdown: Record<string, string> }).markdown["/home"]!;
  it("is short, whole and says who can run the demo", () => {
    expect(md.length).toBeLessThan(13_500) /* 22 Dec 2026: 10,000 until the agents' work on one invoice and the connections joined Home */; expect((md.match(/\*\*/g) ?? []).length % 2).toBe(0); expect(md).toContain("a person with a passkey"); expect(md).toMatch(/^# /m);
  });
  it("names what it is built on and how each country is paid, in readable lines", () => {
    for (const x of builtOnRows()) expect(md).toContain(x.name); expect(md).toMatch(/\*\*Euros by SEPA\*\*: .*Austria/);
    for (const m of md.matchAll(/\[([^\]]*)\]\(/g)) expect(m[1]!.length).toBeLessThan(80);
  });
});
