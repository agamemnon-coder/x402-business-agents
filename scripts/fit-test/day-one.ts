// The joined product as one firm meets it on its first day (24 December 2026): the key, Welcome, ten practice invoices,
// the small ones paid, a held one, one signed, one said no to, the report; then every other page an owner can open.
// It judges nothing by itself: it takes pictures and prints what each page says, so that a person can see where two
// pages say different things about one payment. No network, no model, test money on the stand-in bank.
//   npx tsx scripts/fit-test/day-one.ts <out folder>
import { flat, launch, openCompany } from "../../test/browser/support/pilotFirm.js";

const out = process.argv[2];
if (!out) throw new Error("usage: npx tsx scripts/fit-test/day-one.ts <out folder>");
const browser = await launch();
const w = await openCompany(browser, { slug: "day-one", name: "Voorbeeld Techniek", lang: "en", shots: out });
const p = await w.person("Owner", "phone"), { page } = p;
page.on("dialog", (d) => void d.accept());
const say = (what: string, text: string) => console.log(`\n## ${what}\n${text}`);
const buttons = async () => (await page.locator("main button:visible, main a.btn:visible").allInnerTexts()).map(flat).filter(Boolean).join(" | ");
try {
  await page.goto(w.invite); await page.waitForSelector(".wl-s .now", { timeout: 30_000 });
  await page.fill("#wl-n", "120"); await page.fill("#wl-h", "26"); await w.tap(p, ".wl-q button[type=submit]");
  await w.tap(p, "#wl-get"); await page.waitForSelector("#wl-small", { timeout: 60_000 });
  await w.shot(p, "01-ten", true);
  await page.click("#wl-small"); await page.waitForSelector("dialog.pkdlg[open]");
  await page.check("#privacy-ok"); await page.click("#pk-first"); await page.waitForSelector("#wl-small-step.done", { timeout: 60_000 });
  await w.settle(p);
  const list = async (when: string) => { say(`the ten, ${when}`, (await w.rows()).map((r) => `${r.id} ${r.vendor} ${r.invoice_no} ${r.total} ${r.status}`).join("\n")); };
  await list("after the small ones");
  // One signed.
  const ready = (await w.rows()).filter((r) => r.status === "ready");
  const sign = ready[0], refuse = (await w.rows()).find((r) => r.status === "blocked");
  if (!sign || !refuse) throw new Error("no invoice to sign, or none to say no to");
  await w.go(p, `invoices/${sign.id}`); await w.shot(p, "02-to-sign", true);
  for (let i = 0; i < 5 && (await w.row(sign.invoice_no))?.status !== "paid"; i++) { if (!(await w.next(p))) break; await page.waitForTimeout(1200); }
  await w.shot(p, "03-signed", true); say(`${sign.id} after signing`, flat(await w.text(p)).slice(0, 900));
  // One said no to: whatever the page offers for it.
  await w.go(p, `invoices/${refuse.id}`); await w.shot(p, "04-before-no", true);
  say(`${refuse.id} (${refuse.status}) before no: buttons`, await buttons());
  const no = page.locator("main button:visible, main a.btn:visible", { hasText: /^\s*(do not pay|don't pay|say no|reject|refuse|decline|turn (it )?down)/i }).first();
  if (await no.count()) {
    await w.tap(p, no); await w.shot(p, "05-no", true); say("after the first press: buttons", await buttons());
    const box = page.locator("dialog[open] textarea:visible, main textarea:visible").first();
    if (await box.count()) await box.fill("We did not order this.");
    // The second press is the one that begins with Yes: the first button stays on the page beside it.
    const sure = page.locator("dialog[open] button:visible, main button:visible", { hasText: /^\s*yes\b/i }).first();
    if (await sure.count()) { await w.tap(p, sure); await w.askedForPasskey(p, page.waitForTimeout(4000)); }
  } else say("SAYING NO", "no button on this page says no");
  await w.shot(p, "06-after-no", true); say(`${refuse.id} after no`, flat(await w.text(p)).slice(0, 700));
  // A clean one that nobody ordered: can a person say no to it, before and after opening the exact terms?
  if (ready[1]) {
    await w.go(p, `invoices/${ready[1].id}`); say(`${ready[1].id} (ready): buttons`, await buttons());
    await w.tap(p, page.locator("#pay .btn").first()); await page.waitForTimeout(1500);
    await w.shot(p, "07-ready-terms", true); say(`${ready[1].id}, its terms open: buttons`, await buttons());
  }
  await list("at the end");
  // Every page the menus lead to, and the report.
  const linked = await page.evaluate(() => [...document.querySelectorAll("a[href*='#/']")].map((a) => (a as HTMLAnchorElement).hash.slice(2)).filter((h) => h && !h.includes("/")));
  const pages = [...new Set(["overview", "welcome", "invoices", "transactions", "exit", "connections", "books", "security", "register", ...linked])];
  say("pages", pages.join(" "));
  for (const h of pages) {
    await w.go(p, h); const t = flat(await w.text(p));
    await w.shot(p, `page-${h}`, true);
    const wide = await w.over(p);
    say(`${h}${wide > 0 ? ` (WIDER THAN THE PHONE by ${wide})` : ""}${/undefined|NaN|\[object|\{[a-z_]+\}/.test(t) ? " (UNFINISHED TEXT)" : ""}`, t.slice(0, 2600));
  }
  say("errors", w.errors.join("\n") || "none"); say("refused by the server", w.refused.join("\n") || "none");
} finally { await w.close(); await browser.close(); }
