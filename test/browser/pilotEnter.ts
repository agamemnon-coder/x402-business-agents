// How a person of a pilot gets in, for the walks (23 Dec 2026): the key alone opens the company on its first page, and
// the passkey is made there or at the first thing that needs one, in the page's own window. The welcome (cloud/src/consoleOpening.ts)
// plays over it; these walks press its one button until it is over. Nothing comes in by itself: a walk about what a company
// does with invoices asks for a pack of ten here (the Sandbox's own route), and one about the start does not (ten: false).
import type { Page } from "playwright";

/** The first page of a pilot stands (cloud/src/consoleWelcome.ts): the screen for Face ID, or the three things to do. */
export const FIRST_PAGE = ".wg[data-at] > h1";

/** The key is in (typed, or in the link that was opened): skip the first minute, wait for the first page. No passkey may be asked on the way, and nothing may be made. */
export async function onWelcome(page: Page, o: { ten?: boolean } = {}): Promise<void> {
  const made: string[] = [], onMade = (r: { method(): string; url(): string }): void => { if (r.method() === "POST" && /\/v1\/(?:sandbox|engine)\//.test(r.url())) made.push(new URL(r.url()).pathname); };
  page.on("request", onMade);
  // 27 Dec 2026: the terms first. The key is filled in already, the button waits for the box, and nothing is open before it.
  await page.waitForSelector(`#terms-ok, #opening #po-next, ${FIRST_PAGE}`, { timeout: 30_000 });
  if (await page.locator("#terms-ok").count()) {
    if (!(await page.isDisabled("#start-go")) || await page.isChecked("#terms-ok")) throw new Error("the terms were accepted for somebody");
    await acceptTerms(page);
  }
  // It plays once in a browser: whoever comes back with the same link lands on the page itself.
  await page.waitForSelector(`#opening #po-next, ${FIRST_PAGE}`, { timeout: 30_000 });
  if (await page.locator("#opening").count()) { await page.waitForSelector("#opening .po-win.in", { state: "attached" }); for (let n = 0; n < 5 && await page.locator("#opening:not(.out) #po-next").count(); n++) { await page.locator("#po-next").click({ timeout: 3_000 }).catch(() => undefined); await page.waitForTimeout(400); } await page.waitForSelector("#opening", { state: "detached" }); }
  await page.waitForSelector(FIRST_PAGE, { timeout: 30_000 });
  page.off("request", onMade);
  if (made.length) throw new Error(`the start made something by itself: ${made.join(", ")}`);
  if (o.ten !== false) await tenInvoices(page);
  if (await page.locator("dialog.pkdlg").count()) throw new Error("a passkey was asked before somebody pressed for one");
}

/** Ten practice invoices, as "Generate" in the Sandbox asks for them, where the company has none yet; the page is read again. */
export async function tenInvoices(page: Page): Promise<void> {
  const made = await page.evaluate(`(async()=>{const had=await api('/v1/engine/invoices');if((had.items||[]).length)return 0;return (await api('/v1/sandbox/generate',{method:'POST',body:{pack:'mixed',n:10}})).filed.length})()`);
  if (made !== 0 && made !== 10) throw new Error(`ten practice invoices were asked for, ${String(made)} came`);
  if (made) { await page.evaluate("route()"); await page.waitForSelector(FIRST_PAGE, { timeout: 30_000 }); }
}

/** The box for the terms, ticked by the person, and Continue. */
export async function acceptTerms(page: Page): Promise<void> { await page.check("#terms-ok"); await page.click("#start-go"); }

/** The first passkey, in the window every step that needs one opens. */
export async function makePasskey(page: Page): Promise<void> {
  // A page only an owner's passkey reads: it offers to use the passkey, and with none made yet that makes the first one.
  const here = page.url();
  await page.goto(new URL("/#/claude", here).toString());
  await page.click("#pk-bar .btn", { timeout: 20_000 });
  await page.waitForSelector("dialog.pkdlg[open]");
  await page.check("#privacy-ok"); await page.click("#pk-first");
  await page.waitForSelector("dialog.pkdlg", { state: "detached", timeout: 30_000 });
  if (await page.locator("#pk-bar").count()) throw new Error("the page still asks for the passkey after it was made");
  await page.goto(here);
}
