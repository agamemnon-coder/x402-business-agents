// How a person of a pilot gets in, for the walks (23 Dec 2026): the key alone opens the company on its Welcome page, and
// the passkey is made at the first step that needs one, in the page's own window. The first minute (cloud/src/consoleOpening.ts)
// plays over it; these walks press its one button until it is over. Since 28 Dec 2026 nothing comes in by itself: a walk about what a company
// does with invoices asks for a pack of ten here (the Sandbox's own route), and one about the first steps does not (ten: false).
import type { Page } from "playwright";

/** The key is in (typed, or in the link that was opened): skip the first minute, wait for the Welcome page. No passkey may be asked on the way. */
export async function onWelcome(page: Page, o: { ten?: boolean } = {}): Promise<void> {
  // 27 Dec 2026: the terms first. The key is filled in already, the button waits for the box, and nothing is open before it.
  await page.waitForSelector("#terms-ok, #opening #po-next, #wl-now h1", { timeout: 30_000 });
  if (await page.locator("#terms-ok").count()) {
    if (!(await page.isDisabled("#start-go")) || await page.isChecked("#terms-ok")) throw new Error("the terms were accepted for somebody");
    await acceptTerms(page);
  }
  // It plays once in a browser: whoever comes back with the same link lands on the page itself.
  await page.waitForSelector("#opening #po-next, #wl-now h1", { timeout: 30_000 });
  if (await page.locator("#opening").count()) { await page.waitForSelector("#opening .po-win.in"); for (let n = 0; n < 5 && await page.locator("#opening:not(.out) #po-next").count(); n++) { await page.locator("#po-next").click({ timeout: 3_000 }).catch(() => undefined); await page.waitForTimeout(400); } await page.waitForSelector("#opening", { state: "detached" }); }
  await page.waitForSelector("#wl-now h1", { timeout: 30_000 });
  if (o.ten !== false) await tenInvoices(page);
  if (await page.locator("dialog.pkdlg").count()) throw new Error("a passkey was asked before the first step that needs one");
}

/** Ten practice invoices, as "Generate" in the Sandbox asks for them, where the company has none yet; the page is read again. */
export async function tenInvoices(page: Page): Promise<void> {
  const made = await page.evaluate(`(async()=>{const had=await api('/v1/engine/invoices');if((had.items||[]).length)return 0;return (await api('/v1/sandbox/generate',{method:'POST',body:{pack:'mixed',n:10}})).filed.length})()`);
  if (made !== 0 && made !== 10) throw new Error(`ten practice invoices were asked for, ${String(made)} came`);
  if (made) { await page.evaluate("route()"); await page.waitForSelector("#wl-now h1", { timeout: 30_000 }); }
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
