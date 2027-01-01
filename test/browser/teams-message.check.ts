// The messages in Teams (cloud/node-host/azure/teamsNotices.ts) drawn in Chromium at a phone's width and a desktop's, by day, by night and in high
// contrast. Teams itself is not here: this draws the few parts of an Adaptive Card the messages use, in colours like those of Teams' three themes, to see
// the order, the sizes, the breaks and what a narrow phone does. It proves the card's own shape, and nothing of how Teams draws it. Made-up data.
//   npx tsx test/browser/teams-message.check.ts [folder for pictures]
import { createRequire } from "node:module";
import { join } from "node:path";
import { answerOf, askOf, strangerAnswer } from "../../cloud/node-host/azure/teamsAsk.js";
import { offerMessage, roomMessage } from "../../cloud/node-host/azure/teamsRoom.js";
import { paymentMessage, summaryMessage } from "../../cloud/node-host/azure/teamsNotices.js";
import { paymentsOf } from "../../cloud/node-host/azure/teamsView.js";
import { scriptJson } from "../../src/lib/scriptJson.js";
import { ORIGIN, testCloud } from "../support/cloud.js";
import { audit, invoice } from "../support/fakeTeams.js";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
const [pictures] = process.argv.slice(2);
let failed = 0;
const ok = (cond: unknown, what: string, more = "") => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}${more ? `: ${more}` : ""}`); } };
const c = testCloud();
c.clock.now = new Date("2026-11-10T10:02:00Z");
const A = await c.tenant("company-a"), read = { issue_date: "2026-10-26", subtotal: "1100.00", tax: "231.00" };
await invoice(c, A.id, "AP-1", { status: "blocked", vendor: "Noordzee Kabels", total: "8425.50", due: "2026-11-12", findings: [{ code: "possible_fraud", level: "block", detail: "x", signals: [{ code: "bank_details_changed", detail: "x", asked: "IBAN ...9930 (LT) and BIC A", on_file: "IBAN ...4417 (NL) and BIC B" }] }] });
await invoice(c, A.id, "AP-2", { due: "2026-11-09" }); await audit(c, A.id, "proposal.created", "P-AP-2");
await invoice(c, A.id, "AP-3", { status: "blocked", vendor: "Jansen Schoonmaak", total: "1431.00", due: "2026-11-19", reading: read, findings: [{ code: "sum_mismatch", level: "block", detail: "x" }] });
await invoice(c, A.id, "AP-4", { status: "blocked", vendor: "Atelier Morel", total: "60.00", findings: [{ code: "hidden_text", level: "review", detail: "x" }] });
const { items } = await paymentsOf(c.env.sql, { tenantId: A.id, role: "owner" }, c.clock.now);
const THEMES = { default: { bg: "#f5f5f5", card: "#fff", ink: "#242424", soft: "#616161", Attention: "#c4314b", Good: "#237b4b", Warning: "#835c00", emphasis: "#f0f0f0", attention: "#fcf4f6", line: "#e0e0e0", button: "#fff" }, dark: { bg: "#1f1f1f", card: "#292929", ink: "#fff", soft: "#adadad", Attention: "#f9929f", Good: "#92c353", Warning: "#f8d22a", emphasis: "#333", attention: "#3e1f25", line: "#525252", button: "#292929" }, contrast: { bg: "#000", card: "#000", ink: "#fff", soft: "#fff", Attention: "#ffff01", Good: "#3ff23f", Warning: "#ffff01", emphasis: "#000", attention: "#000", line: "#fff", button: "#000" } } as const;
const html = (theme: keyof typeof THEMES, cards: object[]) => { const t = THEMES[theme]; return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>*{box-sizing:border-box}body{margin:0;padding:16px;background:${t.bg};color:${t.ink};font:14px/20px "Segoe UI",system-ui,sans-serif;display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));align-items:start}article{background:${t.card};border:1px solid ${t.line};border-radius:6px;padding:16px;max-width:430px}article>*,.col>*{overflow-wrap:anywhere}.cols{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:8px}.col{padding:10px 12px;border-radius:4px;${theme === "contrast" ? "border:1px solid #fff" : ""}}a{display:block;margin-top:16px;border:1px solid ${t.line};border-radius:4px;padding:6px 12px;font-weight:600;text-align:center;color:inherit;background:${t.button};text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}</style><script>
const T=${scriptJson(t)},SIZE={ExtraLarge:[24,32],Large:[18,24],Medium:[16,22],Default:[14,20]},GAP={None:0,Small:4,Medium:12,Large:20};
const part=(b,first)=>{const e=document.createElement('div');if(b.columns){e.className='cols';if(b.separator){e.style.borderTop='1px solid '+T.line;e.style.paddingTop='12px'}for(const x of b.columns){const d=document.createElement('div');d.className='col';d.style.background=T[x.style]||'';if(!x.style){d.style.padding=0;d.style.border=0}x.items.forEach((y,i)=>d.append(part(y,!i)));e.append(d)}}else{const i=b.inlines?b.inlines[0]:b,[s,l]=SIZE[i.size||'Default'];if(b.inlines)for(const r of b.inlines){const q=document.createElement('span');q.textContent=r.text;q.style.fontWeight=r.weight==='Bolder'?600:400;e.append(q)}else e.textContent=i.text;e.style.cssText='font-size:'+s+'px;line-height:'+l+'px;font-weight:'+(i.weight==='Bolder'?600:400)+';color:'+(b.isSubtle?T.soft:T[i.color]||T.ink)}
if(!first)e.style.marginTop=(GAP[b.spacing]??8)+'px';return e};
for(const c of ${scriptJson(cards)}){const a=document.createElement('article');c.body.forEach((b,i)=>a.append(part(b,!i)));for(const x of c.actions||[]){const l=document.createElement('a');l.textContent=x.title;l.href=x.url;a.append(l)}document.body?.append(a)??addEventListener('DOMContentLoaded',()=>document.body.append(a))}</script><body>`; };
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
for (const [name, theme, width, lang] of [["desktop-light", "default", 1180, "nl"], ["desktop-dark-en", "dark", 1180, "en"], ["phone-dark", "dark", 360, "nl"], ["phone-light-en", "default", 320, "en"], ["phone-contrast", "contrast", 360, "nl"]] as const) {
  const o = { now: c.clock.now, lang, origin: ORIGIN }, all = [...items.map((p) => paymentMessage(p, o).activity), paymentMessage({ id: "AP-9", supplier: "Bergtex Textil GmbH", amount: "1309.00", currency: "EUR", due: null, state: "paid", label: "paid", why: { own: "was_paid" }, mine: false }, o).activity, summaryMessage(items, o)!] as { attachments: { content: object }[] }[];
  const ctx = await browser.newContext({ viewport: { width, height: 800 }, deviceScaleFactor: 2 }), p = await ctx.newPage(), errors: string[] = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.setContent(html(theme, all.map((m) => m.attachments[0]!.content)));
  const s = await p.evaluate(String.raw`(() => ({ n: document.querySelectorAll("article").length, wide: document.documentElement.scrollWidth - innerWidth, cut: [...document.querySelectorAll("a")].filter((a) => a.scrollWidth > a.clientWidth + 1).map((a) => a.textContent), first: [...document.querySelectorAll("article")].every((a) => { const px = [...a.querySelectorAll("div")].filter((d) => !d.children.length).map((d) => parseFloat(getComputedStyle(d).fontSize)); const top = Math.max(...px); return a.children.length === 2 || px.filter((x) => x === top).length === 1 && px.indexOf(top) < 2; }) }))()`) as { n: number; wide: number; cut: string[]; first: boolean };
  ok(s.n === 6 && !errors.length, `${name}: every message draws`, errors.join(" ")); ok(s.wide <= 0, `${name}: nothing is wider than the chat`); ok(!s.cut.length, `${name}: no button is cut off`, s.cut.join(" | ")); ok(s.first, `${name}: the amount is the largest thing, first or right under whose it is`);
  if (pictures) await p.screenshot({ path: join(pictures, `message-${name}.png`), fullPage: true });
  await ctx.close();
}
// What is asked and answered (../../cloud/node-host/azure/teamsAsk.ts), and payment day in a chat of several (teamsRoom.ts): four moments of one card.
type Drawn = { attachments: { content: object }[] };
for (const [name, theme, width, lang] of [["light-nl", "default", 1180, "nl"], ["dark-en", "dark", 1180, "en"], ["phone-dark-nl", "dark", 320, "nl"], ["phone-contrast-en", "contrast", 360, "en"]] as const) {
  const o = { now: c.clock.now, lang, origin: ORIGIN }, tie = { tenant_id: A.id, user_id: "u", role: "owner", lang, until: 0, directory: "", person: "" } as const, answers: object[] = [];
  for (const q of ["/due", "/stopped", "/why AP-1", "/why NK-1", "pay AP-2", "/help"]) answers.push(await answerOf(c.env.sql, tie, askOf(q), o));
  const bills = (...states: ("ready" | "waits" | "signed" | "paid")[]) => Array.from({ length: 12 }, (_x, i) => ({ id: `AP-${i}`, supplier: "x", amount: i ? "2600.00" : "2604.10", currency: "EUR", due: null, state: states[i % states.length]!, label: "ready" as const, why: {}, mine: false })), day = (b: ReturnType<typeof bills>) => roomMessage({ bills: b, stopped: 2, unsure: 0 }, { ...o, day: "2026-11-13" }).activity;
  for (const [what, all] of [["asked", [...answers, strangerAnswer(lang, ORIGIN)]], ["payday", [offerMessage(lang, ORIGIN), day(bills("ready")), day(bills("waits")), day(bills("signed", "paid", "paid")), day(bills("paid"))]]] as const) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 }, deviceScaleFactor: 2 }), p = await ctx.newPage(), errors: string[] = []; p.on("pageerror", (e) => errors.push(e.message));
    await p.setContent(html(theme, (all as unknown as Drawn[]).map((m) => m.attachments[0]!.content)));
    const s = await p.evaluate(() => ({ n: document.querySelectorAll("article").length, wide: document.documentElement.scrollWidth - innerWidth, cut: [...document.querySelectorAll("a")].filter((a) => a.scrollWidth > a.clientWidth + 1).map((a) => a.textContent) }));
    ok(s.n === all.length && !errors.length, `${what} ${name}: every card draws`, errors.join(" ")); ok(s.wide <= 0, `${what} ${name}: nothing is wider than the chat`); ok(!s.cut.length, `${what} ${name}: no button is cut off`, s.cut.join(" | "));
    if (pictures) await p.screenshot({ path: join(pictures, `${what}-${name}.png`), fullPage: true });
    await ctx.close();
  }
}
await browser.close(); c.close();
console.log(failed ? `${failed} failed` : "all well");
process.exit(failed ? 1 : 0);
