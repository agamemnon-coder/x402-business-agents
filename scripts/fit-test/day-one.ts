// The joined product as one firm meets it on its first day (24 December 2026): the key, Welcome, ten practice invoices,
// the small ones paid, a held one, one signed, one said no to, the report; then every other page an owner can open.
// It judges nothing by itself: it takes pictures and prints what each page says, so that a person can see where two
// pages say different things about one payment. No network, no model, test money on the stand-in bank.
//   npx tsx scripts/fit-test/day-one.ts <out folder>   (exit code 3: an unlucky draw, run it again)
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
  // Until 24 December the two questions came first; since then just before the report.
  const questions = async () => { if (!(await page.locator("#wl-n:visible").count())) return; await page.fill("#wl-n", "120"); await page.fill("#wl-h", "26"); await w.tap(p, ".wl-q button[type=submit]"); };
  await questions();
  await w.tap(p, "#wl-get"); await page.waitForSelector("#wl-small", { timeout: 60_000 });
  await w.shot(p, "01-ten", true);
  await page.click("#wl-small"); await page.waitForSelector("dialog.pkdlg[open]");
  await page.check("#privacy-ok"); await page.click("#pk-first"); await page.waitForSelector("#wl-small-step.done", { timeout: 60_000 });
  await w.settle(p);
  const list = async (when: string) => { say(`the ten, ${when}`, (await w.rows()).map((r) => `${r.id} ${r.vendor} ${r.invoice_no} ${r.total} ${r.status}`).join("\n")); };
  await list("after the small ones");
  // One signed.
  const ready = (await w.rows()).filter((r) => r.status === "ready");
  // The ten are drawn at random: with fewer than two clean ones above the limit there is nothing to take back. Draw again.
  if (ready.length < 2) { console.log("DRAW AGAIN: fewer than two clean invoices above the limit"); process.exitCode = 3; throw new Error("draw again"); }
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
  // A clean one that nobody ordered: ask for its payment, take that back, ask again, and then do not pay it. What the page says
  // of it is printed beside what its six steps say.
  const told = async (id: string, name: string, what: string) => {
    await w.go(p, `invoices/${id}`);
    const all = page.locator("#thread .tc-all[aria-expanded=false]:visible"); if (await all.count()) await all.click();
    const shut = page.locator("#thread-rows button[aria-expanded=false]:visible"); // each click takes one off this list
    for (let n = await shut.count(); n > 0; n--) await shut.first().click();
    await w.shot(p, name, true);
    say(`${id}, ${what}: buttons`, await buttons());
    say(`${id}, ${what}: the six steps`, (await page.locator("#thread").count()) ? flat(await page.locator("#thread").innerText()) : "none");
    say(`${id}, ${what}: the page without them`, flat(await page.evaluate(() => { const m = document.querySelector("main")!, t = m.querySelector("#thread"); return m.innerText.replace(t instanceof HTMLElement ? t.innerText : "\0", " "); })).slice(0, 1100));
  };
  for (const [bill, act, name] of [[ready[1], "take_back", "07-taken-back"], [ready[1], "say_no", "08-clean-no"]] as const) {
    if (!bill) { say(name, "no invoice left for it"); continue; }
    await told(bill.id, `${name}-0-ready`, "ready");
    await w.tap(p, page.locator("#pay .btn").first()); await page.waitForTimeout(1500);
    await told(bill.id, `${name}-1-asked`, "its payment asked for");
    const b = page.locator(`[data-act=${act}]:visible`).first();
    if (!(await b.count())) { say(name, `no button [data-act=${act}]`); continue; }
    await w.tap(p, b); await w.shot(p, `${name}-2-sure`, true);
    await w.tap(p, page.locator("[data-act=confirm]:visible").first()); await page.waitForTimeout(1500);
    await told(bill.id, `${name}-3-done`, "after it");
  }
  await list("before the report");
  await w.go(p, "welcome"); await questions(); await w.shot(p, "09-welcome-end", true);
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
} catch (e) { if (process.exitCode !== 3) throw e; } finally { await w.close(); await browser.close(); }
