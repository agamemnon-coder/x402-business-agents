// Ask Purser's extras (13 Dec 2026, the owner: "remove all the text in the bottom and the what can I do widgets, make it
// liquid small without the box; add voice mode; graphs and PDFs; that you can connect with it"; and /ask's conversation
// as clean as its empty state with the globe). cloud/src/ask/extras.ts, wired in cloud/src/ask/page.ts.
import { describe, expect, it } from "vitest";
import { askPageResponse } from "../cloud/src/ask/page.js";
import { PALETTE } from "../cloud/src/consoleLook.js";
import { EXTRAS_CSS, EXTRAS_JS, EXTRAS_WORDS, PAGE_CLEAN_CSS, PANEL_FRAME_CSS, PANEL_LOOK_CSS } from "../cloud/src/ask/extras.js";
import { VOICE_JS } from "../cloud/src/consoleVoice.js";
import { ASK_BUTTON_JS } from "../cloud/src/ask/page.js";
import { ASK_FAQ, ldScript } from "../cloud/src/geo.js";

const page = async (q = "") => { const r = askPageResponse(new URL(`https://cloud.test/ask${q}`), false, null, "https://cloud.test"); return { r, html: await r.text() }; };

// The chart's figures, as the page's script finds them (the function's own source, run here).
const figsSrc = /const figs = \(cards, text\) => \{[\s\S]*?\n\};/.exec(EXTRAS_JS)![0];
const figs = new Function(`${figsSrc}; return figs;`)() as (cards: unknown[], text: string) => { label: string; cur: string; v: number }[];

describe("Ask Purser's extras", () => {
  it("the panel: no welcome, no tiles, no lines at its foot; the fine print one tap away, still read by screen readers", async () => {
    const { html } = await page("?embed=1");
    expect(html).toContain(PANEL_LOOK_CSS);
    // Only in a signed-in company's own panel the questions show (22 Dec 2026): an owner has to see what can be asked.
    expect(PANEL_LOOK_CSS).toContain("body.embed:not(.own-co) #hello{display:none !important}");
    // The lines stay in the page (the question box's aria-describedby) and in the info tip; only their place changes.
    expect(html).toMatch(/<p class="foot" id="foot">Read-only · test money · nothing stored by Purser · can be wrong<\/p>/);
    expect(html).toContain('aria-describedby="foot"');
    expect(EXTRAS_CSS).toMatch(/\.foot\{position:absolute !important;width:1px;height:1px;overflow:hidden;clip:rect\(0 0 0 0\)/);
    expect(EXTRAS_JS).toContain("for (const p of [foot, ainote]) if (p) tip.append(el('p', null, p.textContent));");
    // While live, the notice of where a question goes stays in sight until the first question is asked.
    expect(EXTRAS_CSS).toContain("body:not(.chatting) #ainote{position:static !important");
  });

  it("the panel is solid, in the portal's own look, and small until there is a conversation; only its own frame can resize it", () => {
    expect(ASK_BUTTON_JS).toContain(PANEL_FRAME_CSS);
    for (const css of [PANEL_FRAME_CSS, PANEL_LOOK_CSS]) { expect(css).not.toMatch(/backdrop-filter:blur|999px|Inter|rgba\(255/); expect(css).toContain(PALETTE.light.surface); expect(css).toContain(PALETTE.dark.surface); }
    expect(PANEL_LOOK_CSS).toContain('--face:"Mona Sans"');
    expect(ASK_BUTTON_JS).toContain("if (!f || !e.data || e.source !== f.contentWindow || e.origin !== (walled ? 'null' : ORIGIN)) return;");
    expect(ASK_BUTTON_JS).toContain("if (e.data.type === 'purser-ask:size') panel.classList.toggle('small', e.data.small === true);");
    // The message listener refuses any other origin before it reads a message.
    expect(EXTRAS_JS).toContain("parent.postMessage({ type: 'purser-ask:size', small: !open }, location.origin)");
  });

  it("voice: the browser's speech to text on this device where it can, the answer read aloud; the microphone only for /ask", async () => {
    expect(EXTRAS_JS).toContain("try { rec.processLocally = true; } catch (e) {}");
    expect(EXTRAS_JS).toContain("speechSynthesis.speak(u)");
    // 24 Dec 2026: an answer can hold a company's figures, and some browsers' voices work on a server: only a voice of the
    // device itself says it (pickVoice, test/everyone-say.test.ts), here and in the console's Talk to Purser.
    expect(EXTRAS_JS).toContain("const v = text && pickVoice(speechSynthesis.getVoices(),");
    expect(VOICE_JS).toContain("const v = text && pickVoice(speechSynthesis.getVoices(),");
    // No browser support: the button says so and does nothing.
    expect(EXTRAS_JS).toContain("if (!SR) { mic.disabled = true; mic.title = XW.noMic;");
    const { r } = await page();
    expect(r.headers.get("permissions-policy")).toBe("camera=(), microphone=(self), geolocation=(), payment=(), usb=()");
    expect(ASK_BUTTON_JS).toContain("f.setAttribute('allow', 'clipboard-write; microphone');");
  });

  // The page's own function, run here with a made-up observer: the browser says when the line is in sight.
  const listenAfter = () => {
    const src = /const listenAfter = \(line, start\) => \{[\s\S]*?\n\};/.exec(EXTRAS_JS)?.[0];
    if (!src) throw new Error("no listenAfter in the page's script: nothing shows the line before listening");
    let seen: ((e: { isIntersecting: boolean; intersectionRatio: number }[]) => void) | null = null;
    class Observer { constructor(cb: typeof seen) { seen = cb; } observe() { /* the test says when */ } disconnect() { seen = null; } }
    const line = { hidden: true, scrollIntoView() { /* no layout here */ } };
    const run = new Function("IntersectionObserver", "chatting", `${src}; return listenAfter;`)(Observer, () => undefined) as (l: typeof line, start: () => void) => () => void;
    let started = 0;
    const cancel = run(line, () => { started++; });
    return { line, cancel, started: () => started, see: (ratio: number) => seen?.([{ isIntersecting: ratio > 0, intersectionRatio: ratio }]) };
  };

  it("voice: does not listen before the line about where the voice goes is in sight", () => {
    const v = listenAfter();
    expect(v.line.hidden).toBe(false);
    expect(v.started()).toBe(0); // shown, not yet seen
    v.see(0); v.see(0.4);
    expect(v.started()).toBe(0);
    v.see(1); v.see(1);
    expect(v.started()).toBe(1);
    // A second tap while it waits: nothing starts.
    const c = listenAfter(); const see = c.see; c.cancel(); see(1);
    expect(c.started()).toBe(0);
  });

  it("voice: the line's own words, in both languages, and one place where the recogniser starts: behind the line", async () => {
    expect(EXTRAS_WORDS.en.voiceLine).toBe("Your browser turns your voice into text, on your device or at its maker's service. We get only the text.");
    expect(EXTRAS_WORDS.nl.voiceLine).toBe("Je browser maakt tekst van je stem, op je apparaat of bij de maker van de browser. Wij krijgen alleen de tekst.");
    expect(EXTRAS_JS.match(/rec\.start\(\)/g)).toHaveLength(1);
    expect(EXTRAS_JS).toContain("waiting = listenAfter(vline, () => {");
    // Read out by a screen reader when it appears.
    expect(EXTRAS_JS).toContain("vline.setAttribute('role', 'status')");
  });

  it("a chart only from the answer's own figures: none from fewer than two, none across currencies", () => {
    const card = { kind: "invoices", items: [{ vendor: "Bergtex", currency: "EUR", total: "1850.00" }, { vendor: "Zeeland", currency: "EUR", total: "484.00" }] };
    expect(figs([card], "")).toEqual([{ label: "Bergtex", cur: "EUR", v: 1850 }, { label: "Zeeland", cur: "EUR", v: 484 }]);
    expect(figs([{ kind: "invoices", items: [card.items[0]] }], "")).toEqual([]);
    expect(figs([], "Bergtex: EUR 1,850.00\nZeeland: EUR 484.00")).toEqual([{ label: "Bergtex", cur: "EUR", v: 1850 }, { label: "Zeeland", cur: "EUR", v: 484 }]);
    // Two currencies: only the first currency's figures, and two of those are needed.
    expect(figs([], "Bergtex: EUR 1,850.00\nAcme: USD 20.00")).toEqual([]);
    // Text with no amounts: no chart. A negative or malformed figure is never drawn.
    expect(figs([], "Nothing waits for the CFO.")).toEqual([]);
    expect(figs([{ kind: "invoices", items: [{ vendor: "A", currency: "EUR", total: "-5" }, { vendor: "B", currency: "eur", total: "5" }] }], "")).toEqual([]);
  });

  it("builds everything with the DOM (Trusted Types), and the PDF is the browser's own print of the conversation", () => {
    expect(EXTRAS_JS).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    expect(EXTRAS_JS).toContain("act(I.pdf, XW.pdf, () => window.print());");
    expect(EXTRAS_CSS).toContain("@media print{body{background:#fff !important;color:#000 !important}.bar,.side,.detail,.composer,");
  });

  it("connect: the MCP addresses on this origin and the page that says how; nothing that approves or pays", async () => {
    expect(EXTRAS_JS).toContain("line(XW.books, location.origin + '/mcp'), line(XW.headless, location.origin + '/mcp/headless')");
    expect(EXTRAS_JS).toContain("how.href = '/connect-ai';");
    for (const w of Object.values(EXTRAS_WORDS)) expect(w.connectLine).toMatch(/never approves or pays|keurt nooit goed en betaalt nooit/);
  });

  it("/ask's conversation: the globe behind, no box, one centred column; the extras wired into its one script", async () => {
    const { html } = await page();
    expect(html).toContain(PAGE_CLEAN_CSS);
    expect(PAGE_CLEAN_CSS).toContain("body.page .shell{background:transparent");
    expect(PAGE_CLEAN_CSS).toContain("body.page:not(.empty) .chat{width:100%;max-width:760px;margin:0 auto}");
    expect(html).toContain("document.dispatchEvent(new CustomEvent('purser-ask:answered', { detail: { m, text, cards } }));");
    expect(html).toContain("// ---- Extras: voice, chart, PDF, connect, the fine print (./extras.ts) ----");
    expect(html.match(/<script type="module"/g)).toHaveLength(1);
  });
});

describe("GEO: what answer engines read on /ask", () => {
  it("/ask: canonical, preview, llms.txt, a WebApplication and its FAQ; the panel is noindex", async () => {
    const { html } = await page();
    // One address for /ask, whichever host answers it (three do): the site's (24 Dec 2026).
    expect(html).toContain('<link rel="canonical" href="https://purseragent.com/ask">');
    expect(html).toContain('<meta property="og:url" content="https://purseragent.com/ask">'); expect(html.slice(0, html.indexOf("</head>"))).not.toContain("https://cloud.test/ask");
    expect(html).toContain('<meta property="og:title" content="Ask Purser">');
    const ld = JSON.parse(/<script type="application\/ld\+json" nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)![1]!) as { "@type": string; mainEntity?: { name: string; acceptedAnswer: { text: string } }[] }[];
    expect(ld.map((x) => x["@type"])).toEqual(["WebApplication", "FAQPage"]);
    const faq = ld[1]!.mainEntity!;
    expect(faq.map((q) => q.name)).toEqual(ASK_FAQ.map(([q]) => q));
    // The answers say what the code does: it never approves or pays; where a question goes when live AI is on.
    expect(faq[1]!.acceptedAnswer.text).toMatch(/^No\. It cannot approve, pay/);
    expect(faq[3]!.acceptedAnswer.text).toContain("Anthropic (Claude) in the United States");
    const { html: panel } = await page("?embed=1");
    expect(panel).toContain('<meta name="robots" content="noindex">');
    expect(panel).not.toContain("application/ld+json");
  });

  it("a JSON-LD block carries the page's nonce, and no text can close it early", () => {
    expect(ldScript({ a: "</script><script>x" }, "abc")).toBe('<script type="application/ld+json" nonce="abc">{"a":"\\u003c/script>\\u003cscript>x"}</script>');
  });
});
