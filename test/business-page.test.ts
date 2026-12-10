// /business, "For companies", and /one-pager (21 Nov; Max: "commercially strong", without inventing anything). Since
// 26 Nov, evening (Max: "it needs to be something that speaks for itself with a pilot registration, like: Ready for the
// next step?") /business is one screen that is the registration: the headline, one line, the pilot's sign-up form as
// the hero, three points and the three steps that follow, over a calm sky drawn in CSS; /one-pager keeps the whole
// story, its prices the price list's. Both claim no customer, saving, quote, competitor or endorsement, and both are
// served under a policy of their own hashes with one script that parses no markup.
// 30 Nov, the owner: the pilot request arrives. The form posts its four fields (name, company, work e-mail, an optional
// message) to the site's own Worker (POST /api/pilot-request; test/pilot-request.test.ts holds the Worker), and the page
// shows "Received" with the reference; the direct e-mail link stays as the fallback. The headline is the pilot's outcome.
// 10 Dec (the owner: "The companies page already gives the prices: remove that and make the page tighter. E-mail is a big
// step, so rather people just fill in their e-mail and name and then boom, sent to me"): no price on /business or
// /one-pager; /business is the headline, one line and a form of two fields, name and work e-mail.
import { existsSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { PRICING, PRICING_LINE, euro } from "../src/config/pricing.js";
import { PRICING_LEAD } from "../src/redesign/pricing.js";
import { BUSINESS_PAGE, BUSINESS_CSP, ONE_PAGER_CSP, ONE_PAGER_PAGE, PRICING_HOME, REDIRECTS } from "../src/servers/dashboard.js";
import { BUSINESS_HONEST, CONTACT_HREF, FIRST_TARGET, FIRST_TARGET_NOTE, PILOT_AGREEMENT, FOUNDING_NAME, FOUNDING_TEXT, GO_LIVE_DOC, PILOT_APPLY, PILOT_CARD_LINE, PILOT_FAILED, PILOT_FORM_NOTE, PILOT_CONTACT, PILOT_CONTACT_LABEL, PILOT_JS, PILOT_MISSING, POSITION, PRINT_JS, differenceHtml, faqs } from "../src/redesign/business.js";
import { PILOT_FORM_FIELDS, PILOT_REQUEST_PATH, receivedLine } from "../src/business/pilotRequest.js";
import { moneyFlowFacts } from "../src/redesign/moneyFlow.js";
import { BUSINESS_HEAD, BUSINESS_LINE, BUSINESS_QUESTION, BUSINESS_SKY_CSS, BUSINESS_TONES, ROUTES } from "../src/redesign/businessVisuals.js";
import { DPA_TEMPLATE_URL, MAINTAINER_URL, PAGE_CSS, REVIEW_LINKS, WHO_RUNS } from "../src/redesign/business.js";
import { repoHref } from "../src/redesign/productPage.js";
import { START_STEPS } from "../src/redesign/home.js";
import { PRIVACY_CONTACT, residency } from "../src/redesign/privacy.js";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse, type Pages } from "../worker/src/core.js";
import { moreLinks, footerLinks, tabLabel, tabLinks } from "../src/ui/more.js";
import { scriptBlocks } from "./support/scriptBlocks.js";

const text = (html: string) => html.replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, " ").replace(/<style\b[\s\S]*?<\/style\b[^>]*>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const main = (html: string) => /<main[\s\S]*<\/main>/.exec(html)![0];

/**
 * The page's script on a stand-in form (its fields, the status line, the button, the mail link) with a stand-in fetch:
 * what it sends, what it shows. `answer` is the Worker's answer (or a thrown error) for each call.
 */
function browserForm(fields: Record<string, string>, answer: (n: number) => Promise<{ ok: boolean; json: () => Promise<unknown> }>) {
  const els: Record<string, { value: string }> = Object.fromEntries(["name", "email", "idempotency_key", "website"].map((n) => [n, { value: fields[n] ?? "" }]));
  const listeners: Record<string, ((e: { preventDefault(): void }) => void)[]> = {};
  const st = { textContent: "", className: "", hidden: true };
  const btn = { disabled: false };
  const attrs: Record<string, string> = {};
  let valid = true;
  const form = {
    elements: { namedItem: (n: string) => els[n] ?? null },
    querySelector: () => btn, classList: { add: () => undefined }, reportValidity: () => valid,
    addEventListener: (t: string, f: (e: { preventDefault(): void }) => void) => { (listeners[t] ??= []).push(f); },
    setAttribute: (k: string, v: string) => { attrs[k] = v; },
  };
  const sent: { url: string; init: { method: string; headers: Record<string, string>; body: string } }[] = [];
  const sandbox: Record<string, unknown> = {
    document: { getElementById: (id: string) => ({ "pilot-form": form, "pilot-status": st } as Record<string, unknown>)[id] ?? null },
    encodeURIComponent, String, JSON, Array, Uint8Array, crypto: { getRandomValues: (a: Uint8Array) => { for (let i = 0; i < a.length; i++) a[i] = (i * 37 + sent.length) & 255; return a; } },
    fetch: (url: string, init: { method: string; headers: Record<string, string>; body: string }) => { sent.push({ url, init }); return answer(sent.length); },
  };
  sandbox.globalThis = sandbox;
  runInNewContext(PILOT_JS, sandbox);
  const fire = (t: string) => { for (const f of listeners[t] ?? []) f({ preventDefault: () => undefined }); };
  return { els, st, btn, attrs, sent, fire, setValid: (v: boolean) => { valid = v; }, settle: () => new Promise((r) => setTimeout(r, 0)) };
}

describe("/business (30 Nov): the pilot's registration, the request arrives", () => {
  const m = main(BUSINESS_PAGE), t = text(m);

  it("says the pilot's outcome in the one h1, what the pilot is in one line, and keeps the label", () => {
    expect(BUSINESS_PAGE.match(/<h1\b/g)).toHaveLength(1);
    // 30 Nov, the owner: "See which supplier invoices your team can safely automate." (was "Ready for the next step?", 26 Nov).
    expect(BUSINESS_HEAD).toBe("See which supplier invoices your team can safely automate.");
    expect(BUSINESS_PAGE).toContain(`<h1 id="bzh-h">See which supplier invoices your team can <span>safely automate.</span></h1>`);
    // Under it: 30 days in the sandbox, and the team measures its manual checks and the time they take.
    expect(BUSINESS_LINE).toBe("A 30-day pilot in the sandbox, on test money: your team measures how many checks it still does by hand, and the time they take.");
    expect(t).toContain(BUSINESS_LINE);
    expect(t).toContain("Founding Partner Pilot · test money only");
    // The question of 21 Nov stays in the page's description (search and link previews), not on the page.
    expect(BUSINESS_PAGE).toContain(`<meta name="description" content="${BUSINESS_QUESTION}`);
    // Under the card the three points (10 Dec: the three steps beside it are gone).
    for (const p of ["Test money only", "No card, no billing", "Written agreement"]) expect(t).toContain(p);
    expect(t).toContain(PILOT_CARD_LINE);
    // 2 Dec (site audit): the card says the key is a sandbox company's, test money.
    expect(PILOT_CARD_LINE).toBe("Free for 30 days, on a sandbox key: test money, no real payments. We reply within 3 working days.");
  });

  it("has the form: name and work email, both required, and nothing else to fill in; it posts to the site's own Worker", () => {
    const form = /<form class="bzf-g" id="pilot-form"[^>]*>[\s\S]*?<\/form>/.exec(m)![0];
    // Without script it posts as a plain form (form-action 'self'); with script, the script posts it (connect-src 'self').
    expect(form).toMatch(new RegExp(`^<form class="bzf-g" id="pilot-form" action="${PILOT_REQUEST_PATH}" method="post"`));
    for (const [name, type, max] of [["name", "text", 200], ["email", "email", 254]] as const) expect(form).toMatch(new RegExp(`<input name="${name}" type="${type}"[^>]*maxlength="${max}"[^>]*\\brequired>`));
    // 10 Dec (the owner: "just fill in their e-mail and name"): exactly two inputs a person sees, both required; the
    // company, the message and every other field are gone (26 Nov's questions, 30 Nov's company and message).
    const visible = [...form.matchAll(/<(input|textarea|select)\b[^>]*>/g)].map((x) => x[0]).filter((t) => !/type="hidden"/.test(t) && !/tabindex="-1"/.test(t));
    expect(visible.map((t) => /name="([a-z_]+)"/.exec(t)![1])).toEqual(["name", "email"]);
    for (const t of visible) expect(t).toMatch(/\brequired>$/);
    expect(form).not.toMatch(/<textarea|<select|name="company"|name="message"|name="role"|name="size"/);
    expect([...form.matchAll(/\bname="([a-z_]+)"/g)].map((x) => x[1])).toEqual(["name", "email", "idempotency_key", "website"]);
    // 30 Nov (the owner): the honeypot, out of sight, out of the accessibility tree and the tab order, no words of its own.
    expect(form).toContain('<div class="hp" aria-hidden="true"><input name="website" type="text" tabindex="-1" autocomplete="off" value=""></div>');
    expect(PAGE_CSS).toContain(".bzf-g .hp { position: absolute; left: -10000px;");
    expect(form).toContain('<input type="hidden" name="idempotency_key" value="">');
    expect(form).not.toMatch(/type="radio"|<select|<details/);
    expect(form).toContain(`<button class="btn primary" type="submit">`);
    expect(text(form)).toContain(PILOT_APPLY);
    expect(PILOT_APPLY).toBe("Request a pilot");
    expect(form.match(/<button\b/g)).toHaveLength(1);
    expect(text(form)).toContain(PILOT_FORM_NOTE);
    expect(PILOT_FORM_NOTE).toBe("Goes straight to the Purser team. Kept 12 months, only to answer you.");
    // 30 Nov, the owner: the personal address only on /privacy; the fallback is the contact there.
    expect(form).toContain(`<a id="pilot-contact" href="${PILOT_CONTACT}">${PILOT_CONTACT_LABEL}</a>`);
    expect(PILOT_CONTACT).toBe("privacy#contact");
    expect(form).not.toMatch(/mailto:/);
    expect(m).toContain('href="one-pager"');
  });

  it("asks only this site's own path, keeps nothing in the browser, parses no markup, and holds no e-mail address", () => {
    expect(PILOT_JS).toContain(`PATH = ${JSON.stringify(PILOT_REQUEST_PATH)}`);
    expect(PILOT_JS.match(/fetch\(/g)).toHaveLength(1);
    expect(PILOT_JS).not.toMatch(/XMLHttpRequest|sendBeacon|localStorage|sessionStorage|indexedDB|cookie|innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|location\.href/);
    // 30 Nov, the owner: the personal address only on /privacy; the form's fallback is the contact there, no mailto.
    expect(PILOT_JS).not.toMatch(/mailto:|@[a-z0-9-]+\./i);
    expect(PILOT_JS).not.toContain(PRIVACY_CONTACT);
  });

  it("sends the two fields and the form's key, then shows \"Received\" with the reference; a double click sends once", async () => {
    const ref = "PR-ABCDEFGHJK";
    const f = browserForm({ name: "Ada Jansen", email: "ada@northwind.example" }, async () => ({ ok: true, json: async () => ({ received: true, reference: ref, message: receivedLine(ref) }) }));
    const key = f.els.idempotency_key!.value;
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    f.fire("submit");
    f.fire("submit");
    expect(f.sent).toHaveLength(1);
    expect(f.btn.disabled).toBe(true);
    expect(f.sent[0]!.url).toBe(PILOT_REQUEST_PATH);
    expect(f.sent[0]!.init.method).toBe("POST");
    expect(f.sent[0]!.init.headers).toEqual({ "content-type": "application/json" });
    // Exactly what the Worker's strict check takes (src/business/pilotRequest.ts PILOT_FORM_FIELDS), nothing more.
    expect(JSON.parse(f.sent[0]!.init.body)).toEqual({ name: "Ada Jansen", email: "ada@northwind.example", website: "", idempotency_key: key });
    expect(Object.keys(JSON.parse(f.sent[0]!.init.body)).sort()).toEqual([...PILOT_FORM_FIELDS].sort());
    await f.settle();
    expect(f.st.textContent).toBe("Received — we'll reply within 3 working days. Your reference: PR-ABCDEFGHJK.");
    expect([f.st.className, f.st.hidden, f.attrs["data-ref"]]).toEqual(["bzf-st ok", false, ref]);
    // Once received, the form does not send again.
    f.fire("submit");
    expect(f.sent).toHaveLength(1);
  });

  it("holds an incomplete form back, and on a failure says so and points to the contact on /privacy", async () => {
    const f = browserForm({ name: "Ada", email: "ada@northwind.example" }, async (n) => (n === 1 ? { ok: false, json: async () => ({ error: "too many requests" }) } : Promise.reject(new Error("offline"))));
    f.setValid(false);
    f.fire("submit");
    expect([f.sent.length, f.st.textContent]).toEqual([0, PILOT_MISSING]);
    f.setValid(true);
    f.fire("submit");
    await f.settle();
    expect(f.st.textContent).toBe(PILOT_FAILED);
    expect(f.btn.disabled).toBe(false);
    expect(PILOT_FAILED).toContain("use the contact on the privacy page");
    // A changed field is a new request: a new key.
    const before = f.els.idempotency_key!.value;
    f.fire("input");
    expect(f.els.idempotency_key!.value).not.toBe(before);
    f.fire("submit");
    await f.settle();
    expect([f.sent.length, f.st.textContent]).toEqual([2, PILOT_FAILED]);
  });

  it("is one screen: the sky, the headline, one line, the form and three points; nothing that repeats Home", () => {
    // 26 Nov, evening (Max: "something with the AI and fintech" as atmosphere; the globe is Purser Cloud's sign-in's): a
    // deep ground, a far violet glow, stars, a horizon and a few routes with a light running along them, drawn in CSS and
    // one inline drawing hidden from screen readers; no picture, no canvas and no script but the form's; a footer of one line.
    expect(m).not.toMatch(/<canvas\b|<figure\b|<img\b|<video\b|<iframe\b/);
    expect(scriptBlocks(BUSINESS_PAGE)[0]!.replace(/^<script>|<\/script>$/gi, "").trim()).toBe(PILOT_JS);
    expect(m).toMatch(/^<main id="main" class="bzp">\n<div class="bz-sky" aria-hidden="true">/); // id: the header's skip link (30 Nov)
    expect(m.match(/<path class="p p\d" /g)).toHaveLength(ROUTES.length);
    // Everything that moves is switched on only for a reader who has not asked for less motion (the keyframes sit outside).
    expect(BUSINESS_PAGE).toContain(PAGE_CSS);
    expect(PAGE_CSS).toContain(BUSINESS_SKY_CSS);
    // The meaning-colours of Purser Cloud's console (cloud/src/consoleColor.ts): violet approval, emerald paid, amber test
    // money, sky money moving, the agents' own hues; each route's light takes one.
    expect(PAGE_CSS).toContain(BUSINESS_TONES);
    for (const v of ["--sky: #38bdf8", "--g0: #818cf8", "--g1: #2dd4bf", "--g2: #60a5fa", "--sky: #0369a1", "--g0: #4382e8"]) expect(BUSINESS_TONES).toContain(v);
    expect(ROUTES.map((r) => r.tone)).toEqual(["accent", "ok", "sky", "g0", "g1", "g2"]);
    const still = PAGE_CSS.replace(/@media \(prefers-reduced-motion: no-preference\)[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, " ").replace(/@keyframes [\w-]+ \{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, " ");
    expect(still).not.toMatch(/(?<![\w-])animation(-name)?\s*:/);
    expect(PAGE_CSS).not.toMatch(/(?<![\w-])filter:\s*blur/);
    expect(BUSINESS_PAGE).toContain(`<footer class="bzfoot"><div class="wrap"><p><span>${BUSINESS_HONEST}</span>`);
    // 30 Nov (the owner): the footer's Contact is the pilot's form, no personal address; then Privacy and the commit's slot.
    expect(BUSINESS_PAGE).toContain(`<span>${BUSINESS_HONEST}</span><a href="${CONTACT_HREF}">Contact</a><a href="privacy">Privacy</a><!--purser:commit--></p></div></footer>`);
    expect(CONTACT_HREF).toBe("business#pilot");
    expect(BUSINESS_PAGE).not.toContain(PRIVACY_CONTACT); // 30 Nov, the owner: the personal address only on /privacy
    expect(BUSINESS_PAGE).not.toMatch(/What's real\?|class="flink"/);
    expect(BUSINESS_PAGE).not.toMatch(/\sstyle="|\son[a-z]+="/);
    // Gone (Max, 22 Nov: "the demo duplicates Home"; 26 Nov: "really ugly", then "the homepage is still the same as the
    // /business"): the figures, the approval card and its mock, the diagram, the architecture, the controls, the plans, the
    // calculator, the questions, and the buttons to /try and /proof; no logo. (What you need and what we need from you came
    // back on 30 Nov, after a buyer review, as two lists of three short lines: test below.)
    // 2 Dec (site audit): the plans came back, the one-pager's prices (src/config/pricing.ts), with who runs Purser.
    // 10 Dec (the owner: "remove the prices and make the page tighter"): the plans, the three steps and the two
    // checklists are gone again; who runs it and the review links are one line under the form.
    expect(m).not.toMatch(/class="bz(stats|card|d|a|-calc|-faq|-fold|v|p3|2|-nx|-need|-plans|-price|-rev)\b|<details\b(?! class="more")|data-stat=|href="\/try"|href="proof"/);
    // Every word in main, the hidden status line included (in sight: test/site-v4.test.ts).
    // 30 Nov (buyer review): 190, for what you need, what we need from you and the review links (166 as built).
    // 2 Dec (site audit): 320, for the plans after the pilot and who runs this.
    // 10 Dec (the owner: tighter): 140, the headline, one line, the form of two fields, three points and one line under it.
    expect(t.split(" ").filter((w) => /[\p{L}\p{N}]/u.test(w)).length).toBeLessThanOrEqual(140);
    expect(BUSINESS_PAGE).not.toMatch(/class="awx-strip|10 Airwallex features/);
  });
});

describe("who runs it and the review links, in one line under the form (10 Dec; 30 Nov's buyer review)", () => {
  it("keeps no steps, no checklists and no plans; says no setup time", () => {
    const m = main(BUSINESS_PAGE);
    expect(m).not.toMatch(/What happens next|What you need|What we need from you|Plans after the pilot/);
    expect(BUSINESS_PAGE + ONE_PAGER_PAGE).not.toMatch(/\b\d+\s*(hours?|minutes?)\b[^.]{0,40}\bset ?up\b/i);
  });

  it("puts who runs it, GitHub, Security, Privacy and the DPA template in one line under the form", () => {
    expect(REVIEW_LINKS.map(([, l]) => l)).toEqual(["Security", "Privacy", "DPA template"]);
    expect(DPA_TEMPLATE_URL).toBe(repoHref("docs/compliance/templates/dpa.md"));
    expect(existsSync("docs/compliance/templates/dpa.md")).toBe(true);
    const who = /<p class="bz-who">[\s\S]*?<\/p>/.exec(BUSINESS_PAGE)![0];
    expect(BUSINESS_PAGE.indexOf('class="bz-who"')).toBeGreaterThan(BUSINESS_PAGE.indexOf('id="pilot-form"'));
    expect(text(who)).toContain(WHO_RUNS);
    expect(who).toContain(`<a href="${MAINTAINER_URL}" target="_blank" rel="noopener">GitHub<span class="vh"> (GitHub, new tab)</span>&nbsp;↗</a>`);
    expect(who).toContain('<a href="security">Security</a>');
    expect(who).toContain('<a href="privacy">Privacy</a>');
    expect(who).toContain(`<a href="${DPA_TEMPLATE_URL}" target="_blank" rel="noopener">DPA template<span class="vh"> (GitHub, new tab)</span>&nbsp;↗</a>`);
  });
});

describe("what the pages claim", () => {
  const pages = [["business", BUSINESS_PAGE], ["onePager", ONE_PAGER_PAGE]] as const;

  // 10 Dec (the owner: "The companies page already gives the prices: remove that"): no price on either page, in what a
  // reader sees, in the page's description and data attributes, or in the "What does it cost?" answer.
  it("names no price on /business or /one-pager: no €, no plan's name or fee, no price list; the pilot is free", () => {
    const { starter, business, platformFee } = PRICING;
    for (const [name, html] of [["business", BUSINESS_PAGE], ["onePager", ONE_PAGER_PAGE]] as const) {
      const t = text(html);
      const found = [/€|\bEUR\s?\d+(?:[.,]\d+)?\s*(?:a|per)\s*month/i, /\ba month\b|\/mo\b|per month|monthly/i, /\bprices?\b|\bpricing\b(?! after the pilot is agreed)/i, /\bplans?\b(?! to)/i, /\bcapped at \d+%|fee per payout|FEE_BPS_CAP/i]
        .map((re) => re.exec(t)?.[0] ?? null).filter((x) => x !== null);
      expect({ name, found }).toEqual({ name, found: [] });
      for (const s of [euro(starter.monthlyCents), euro(starter.extraInvoiceCents), euro(business.fromMonthlyCents), `${starter.name} `, `${business.name} from`, platformFee.name, PRICING_LINE, PRICING_LEAD]) expect({ name, s, in: html.includes(s) }).toEqual({ name, s, in: false });
      expect(html).not.toMatch(/class="bz-(plans|price)\b|data-rec="src\/config\/pricing\.ts"/);
    }
    const cost = faqs().find((f) => f.id === "cost")!;
    expect(cost.a).toBe("The 30-Day Founding Partner Pilot is free: no credit card, no billing. Pricing after the pilot is agreed with each company.");
    expect(cost.a.replace(FOUNDING_NAME, "")).not.toMatch(/€|\d/);
    expect(cost.links).toEqual([["business#pilot", "The pilot"]]);
    expect(text(main(ONE_PAGER_PAGE))).toContain("Pricing after the pilot is agreed with each company; nothing is billed.");
    expect(text(main(ONE_PAGER_PAGE))).not.toMatch(/discount|% off|free plan|free forever/i);
  });

  // 30 Nov (the owner): /one-pager says Purser's own difference with the two amounts of /try's proof files (approved;
  // one cent more, refused because the signed terms changed), never "manual work or blind trust" or another product.
  it("shows Purser's own difference on /one-pager with the two amounts from the records, and no framing against others", () => {
    const f = moneyFlowFacts()!;
    expect([f.amount, `${f.cent!.currency} ${f.cent!.asked}`]).toEqual(["EUR 1,850.00", "EUR 1,850.01"]);
    const t = text(main(ONE_PAGER_PAGE));
    expect(t).toContain("What makes Purser different");
    expect(t).toContain("EUR 1,850.00 approved.");
    expect(t).toContain("EUR 1,850.01 refused. The same payment one cent higher: the signed terms changed, so the signature no longer matched and nothing was paid.");
    expect(ONE_PAGER_PAGE).toContain('data-rec="docs/proof/try-paid.json docs/proof/try-refused.json"');
    expect(t).not.toMatch(/blind trust|by hand|two options|The problem|spend or AP tool|existing tool/i);
    // Without both records' facts, nothing is said.
    expect(differenceHtml(null)).toBe("");
    expect(differenceHtml({ ...f, cent: null })).toBe("");
  });

  it("claims no customer, saving, quote, partnership or competitor", () => {
    const bad = [/\btrusted by\b/i, /\bour customers\b/i, /\bcustomers? (say|saved|use)\b/i, /\bsaved? (them|our)\b/i, /\bcase stud/i, /\btestimonial/i, /\bin partnership with\b/i, /\bofficial partner\b/i, /\bendorsed by\b/i, /\bcertified\b/i, /“|”/, /limited availability|shape the future/i,
      /\b(Pleo|Ramp|Brex|Spendesk|Payhawk|Soldo|Moss|Yokoy|Tipalti|Coupa|Expensify|Navan|Mesh Payments|Bill\.com)\b/];
    for (const [name, html] of pages) {
      const t = text(html);
      for (const re of bad) expect({ name, found: re.exec(t)?.[0] ?? null }).toEqual({ name, found: null });
      expect(t).toMatch(/No customers, pilots or revenue yet\./);
      expect(t).toMatch(/No partnership or endorsement (is )?claimed/i);
      // The first target group is a starting point, not a proven segment (Max, 21 Nov); /business no longer names it.
      if (name === "onePager") expect(t).toMatch(/not a proven market segment/);
    }
  });

  it("keeps the buyer's and the judges' answers (the README and /one-pager use them), each from what is built", () => {
    expect(faqs().map((f) => f.q)).toEqual(["What if the AI is wrong?", "Who is liable for a payment?", "Where is my data?", "Do I change banks?", "What does it cost?",
      "Can an agent bypass Purser?", "What is the moat if the code is open source?", "Why not an existing spend or AP tool?", "Why isn't this just Airwallex?", "How long does it take to start?"]);
    expect(faqs().find((f) => f.id === "bypass")!.a).toMatch(/^Only routes connected to Purser are protected\./);
    expect(faqs().find((f) => f.id === "moat")!.a).toMatch(/A hypothesis, not tested with customers\.$/);
    for (const f of faqs()) expect(f.links.length).toBeGreaterThan(0);
    const z = Object.fromEntries(residency().map((r) => [r.id, r]));
    expect([z.db!.zone, z.docs!.zone, z.engine!.zone, z.ai!.zone]).toEqual(["eu", "eu", "open", "out"]);
    expect(faqs().find((f) => f.id === "data")!.a).toMatch(/not pinned to a region yet/);
    expect(text(main(ONE_PAGER_PAGE))).toContain(faqs().find((f) => f.id === "data")!.a);
    expect(faqs().find((f) => f.id === "liable")!.a).toContain(PILOT_AGREEMENT);
    expect(faqs().find((f) => f.id === "liable")!.links.map(([h]) => h)).toContain(repoHref(GO_LIVE_DOC));
    expect(faqs().find((f) => f.id === "start")!.a).toContain(START_STEPS[0]!.tag);
  });

  it("keeps the contact on /privacy as the form's fallback, /one-pager points to the pilot's form, and says Alta (formerly Metal) at its first mention", () => {
    // 30 Nov, the owner: the personal address only on /privacy (was a mailto with the address here).
    expect(BUSINESS_PAGE).toContain(`href="${PILOT_CONTACT}"`);
    // 30 Nov (the owner): no personal address on the printed sheet's footer either; the pilot's form, by its full address.
    expect(ONE_PAGER_PAGE).toContain('<a href="https://kit11.max-31b.workers.dev/business#pilot">kit11.max-31b.workers.dev/business#pilot</a>');
    expect(ONE_PAGER_PAGE).not.toContain(PRIVACY_CONTACT);
    const t = text(main(ONE_PAGER_PAGE));
    expect(t.indexOf("Alta (formerly Metal)")).toBe(t.search(/\bAlta\b/));
    expect(t).toContain(FOUNDING_TEXT);
    expect(t).toContain(FOUNDING_NAME);
    expect(t).toContain(POSITION);
    expect(FIRST_TARGET).toMatch(/^Our first target group: EU companies of 20 to 200 employees using Airwallex/);
    expect(t).toContain(FIRST_TARGET_NOTE);
    expect(ONE_PAGER_PAGE).toContain(">Have a starter key?</a>");
  });
});

describe("served as the site serves its pages", () => {
  const bundle = buildPages() as Pages;

  it("is a tab of its own (Business) and first in the footer; /pricing lands on /business, no anchor", () => {
    // 2 Dec (site audit): one name per page, "For companies" in the tab as in the menu and the footer.
    expect(tabLinks().map((l) => [l.href, tabLabel(l)])[0]).toEqual(["business", "For companies"]);
    expect(moreLinks().map((l) => l.href)).not.toContain("business");
    expect(footerLinks().map((l) => l.href)[0]).toBe("business");
    expect([...moreLinks(), ...footerLinks()].some((l) => l.href === "one-pager")).toBe(false);
    expect(PRICING_HOME).toBe("/business");
    expect(REDIRECTS["/pricing"]).toBe("/business");
    const res = pageResponse(new Request("https://x.test/pricing"), bundle)!;
    expect({ status: res.status, to: res.headers.get("location") }).toEqual({ status: 302, to: "/business" });
  });

  it("carries one script each, which parses no markup, under a policy of the page's own hashes", () => {
    for (const [path, html, csp, js] of [["/business", BUSINESS_PAGE, BUSINESS_CSP, PILOT_JS], ["/one-pager", ONE_PAGER_PAGE, ONE_PAGER_CSP, PRINT_JS]] as const) {
      const scripts = scriptBlocks(html);
      expect({ path, n: scripts.length }).toEqual({ path, n: 1 });
      expect(scripts[0]).toContain(js);
      expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
      // 30 Nov (the owner): /business's form posts to this site's own Worker, so its policy alone allows that: connect-src
      // 'self' for its script, form-action 'self' for a plain post without script. /one-pager keeps 'none'.
      const connect = path === "/business" ? "connect-src 'self'; " : "", action = path === "/business" ? "'self'" : "'none'";
      expect(csp).toMatch(new RegExp(`^default-src 'none'; script-src 'sha256-[A-Za-z0-9+/=]+'; style-src 'sha256-[A-Za-z0-9+/=]+'; ${connect}font-src 'self'; img-src 'self'; base-uri 'none'; form-action ${action}; frame-ancestors 'none'$`));
      const res = pageResponse(new Request(`https://x.test${path}`), bundle)!;
      expect({ path, status: res.status, csp: res.headers.get("content-security-policy") }).toEqual({ path, status: 200, csp });
    }
  });

  it("prints /one-pager on paper, light, without the site's header and footer", () => {
    expect(ONE_PAGER_PAGE).toMatch(/@media print \{[\s\S]*@page \{ size: A4;/);
    expect(ONE_PAGER_PAGE).toMatch(/@media print \{[\s\S]*header\.top, \.awx-row, footer\.foot, \.op-bar, \.noprint \{ display: none !important; \}/);
    expect(ONE_PAGER_PAGE).toContain('<button class="btn primary" id="print" type="button" hidden>');
  });
});
