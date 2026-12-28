// One tired person on a phone at night, walked through whole cases on the breach desk (npx tsx test/browser/breach.night.ts
// [--record]): how often they press, how much they type, and that each screen asks one thing. Every press here is a
// press on a real page in a real browser; how long a person needs is not measured. --record writes
// docs/compliance/breach-presses.json, beside what the same two cases took before 24 December's one-question screens.
import { writeFileSync } from "node:fs";
import { chromium, type Locator } from "playwright";
import { breachSite, usePasskey } from "../support/breachSite.js";

/** Counted on the page of commit e2f4c1cc with the same two cases, before each screen asked one thing. */
const BEFORE = { stolen_laptop: { presses: 18, typed: 3, presses_to_first_customer_told: 16 }, hacked_supplier: { presses: 39, typed: 6, presses_to_first_customer_told: 16 } };
const { c, alder, admin, at, close } = await breachSite();
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const after: Record<string, { presses: number; typed: number; presses_to_first_customer_told: number; path: string[] }> = {};
let bad = 0;
const CASES = {
  stolen_laptop: ["A customer's laptop or phone is gone", "Since today", "alder test company", "I do not know", "Start and freeze now"],
  hacked_supplier: ["A supplier of ours was hacked", "I do not know", "All customers", "Yes", "I do not know", "Start and freeze now"],
};
for (const [name, start] of Object.entries(CASES)) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, locale: "en-GB", reducedMotion: "reduce", permissions: ["clipboard-read", "clipboard-write"] });
  const p = await ctx.newPage(), path: string[] = [], q = p.locator("section.next");
  await usePasskey(ctx, p, admin);
  let typed = 0, told = 0;
  const settle = async () => { await p.waitForLoadState("networkidle"); await p.waitForTimeout(150); };
  const press = async (b: Locator, what: string) => { await b.click(); path.push(what); await settle(); };
  const has = async (x: string) => (await q.getByRole("button", { name: x, exact: true }).count()) > 0;
  const tap = async (x: string) => {
    const seen = await q.locator("h1").count(), asks = await q.locator("textarea, input.f:visible").count();
    if (seen !== 1 || asks > 1) { bad++; console.error(`FAIL ${name}: ${seen} questions and ${asks} fields on one screen at "${x}"`); }
    await press(q.getByRole("button", { name: x, exact: true }), x);
  };
  await p.goto(`${at}/tools/breach-desk`);
  await tap("Something may have leaked");
  if (!(await has(start[0]!))) await tap("Something may have leaked"); // an earlier case is still open: the desk shows that one first
  for (const x of start) await tap(x);
  for (let i = 0; i < 60; i++) {
    const h = (await q.locator("h1").textContent())!;
    if (/is closed/.test(h)) break;
    if (await q.locator("textarea").count() && !/is closed/.test(h)) { await q.locator("textarea").fill("The laptop was open and signed in when it went missing tonight"); typed++; }
    if (/Which number/.test(h)) { await q.locator("input.f").first().fill("12345"); typed++; }
    if (/How did you tell/.test(h)) told ||= path.length + 1;
    const next = ["Yes, I am reasonably certain", "Just now", "Copy the text", "By e-mail", "A high risk", "No, it has stopped", "Done", "Lift the freeze", "Write down", "I filed it", "Yes"];
    let x = ""; for (const n of next) if (await has(n)) { x = n; break; }
    if (!x) { bad++; console.error(`FAIL ${name}: no answer to press at "${h}"`); break; }
    await tap(x);
  }
  if (!/is closed/.test((await q.locator("h1").textContent())!)) { bad++; console.error(`FAIL ${name}: not closed`); }
  after[name] = { presses: path.length, typed, presses_to_first_customer_told: told, path };
  console.log(`${name}: ${path.length} presses, ${typed} typed, first customer told at press ${told}\n  ${path.join(" > ")}`);
  await ctx.close();
}
await browser.close(); close(); c.close(); void alder;
if (process.argv.includes("--record")) writeFileSync("docs/compliance/breach-presses.json", `${JSON.stringify({ format: "purser.breach-presses/v1", note: "Presses and typed fields on the breach desk for two whole cases with two made-up companies, by a scripted browser. No person was timed.", before: BEFORE, after }, null, 2)}\n`);
if (bad) process.exitCode = 1;
