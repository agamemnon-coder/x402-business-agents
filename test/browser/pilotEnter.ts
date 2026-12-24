// How a person of a pilot gets in, for the walks (23 Dec 2026): the key alone opens the company on its Welcome page, and
// the passkey is made at the first step that needs one, in the page's own window. The first minute (cloud/src/consoleOpening.ts)
// plays over it; these walks skip it. Its ten invoices stay: they came in while it played.
import type { Page } from "playwright";

/** The key is in (typed, or in the link that was opened): skip the first minute, wait for the Welcome page. No passkey may be asked on the way. */
export async function onWelcome(page: Page): Promise<void> {
  // It plays once in a browser: whoever comes back with the same link lands on the page itself.
  await page.waitForSelector("#opening .po-skip, .wl-s .now", { timeout: 30_000 });
  if (await page.locator("#opening").count()) { await page.click("#opening .po-skip"); await page.waitForSelector("#opening", { state: "detached" }); }
  await page.waitForSelector(".wl-s .now", { timeout: 30_000 });
  if (await page.locator("dialog.pkdlg").count()) throw new Error("a passkey was asked before the first step that needs one");
}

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
