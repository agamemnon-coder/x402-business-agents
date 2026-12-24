// npx tsx scripts/fit-test/round-3/six-pictures.mts <out> [tree]: Home, Payments, Settings, light, dark and a phone, of a new pilot firm.
const R = process.argv[3] ?? process.cwd(); process.chdir(R);
const { launch, openCompany, flat } = await import(R + "/test/browser/support/pilotFirm.ts") as any;
const out = process.argv[2]!, b = await launch();
const w = await openCompany(b, { slug: "design", name: "Voorbeeld Techniek", lang: "en", shots: out });
const p = await w.person("Owner", "desk"), { page } = p; page.on("dialog", (d: any) => void d.accept());
try {
  await page.goto(w.invite); await page.waitForSelector(".wl-s .now, #opening", { timeout: 30_000 });
  console.log("opening:", await page.locator("#opening").count());
  if (await page.locator("#opening .po-skip").count()) { await page.click("#opening .po-skip"); await page.waitForSelector("#opening", { state: "detached" }); }
  if (await page.locator("#wl-n:visible").count()) { await page.fill("#wl-n", "120"); await page.fill("#wl-h", "26"); await w.tap(p, ".wl-q button[type=submit]"); }
  if (await page.locator("#wl-get:visible").count()) await w.tap(p, "#wl-get");
  await page.waitForSelector("#wl-small", { timeout: 60_000 }); await page.click("#wl-small"); await page.waitForSelector("dialog.pkdlg[open]"); await page.check("#privacy-ok"); await page.click("#pk-first"); await page.waitForSelector("#wl-small-step.done", { timeout: 60_000 }); await w.settle(p);
  const id = (await w.rows()).find((r: any) => r.status === "ready")?.id;
  if (id) { await w.go(p, `invoices/${id}`); await page.screenshot({ path: `${out}/x-invoice.png` }); const badge=async(x:string)=>console.log("@@",x,flat(await page.locator("nav a[href='#/invoices']").first().innerText()),"|",flat(await w.text(p)).slice(0,260)); await badge("invoice before"); await w.go(p,"overview"); await badge("home before"); await w.go(p,"settings"); await badge("settings before"); await w.go(p,`invoices/${id}`); if (await w.next(p)) await page.waitForTimeout(1500); await badge("invoice after"); await w.go(p,"invoices"); await badge("list after"); await w.go(p,"overview"); await badge("home after"); await w.go(p,`invoices/${id}`); await page.screenshot({ path: `${out}/x-invoice-asked.png` }); }
  for (const scheme of ["light", "dark"] as const) { await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    for (const h of ["overview", "transactions", "settings"]) { await w.go(p, h); await page.waitForTimeout(900); await page.screenshot({ path: `${out}/${h}-${scheme}.png` }); if (scheme === "light") console.log(`## ${h}: `, flat(await w.text(p)).slice(0, 300)); } }
  await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  for (const h of ["overview", "transactions", ...(id ? [`invoices/${id}`] : [])]) { await w.go(p, h); await page.waitForTimeout(900); await page.screenshot({ path: `${out}/phone-${h.split("/")[0]}.png` }); console.log("wide?", h, await page.evaluate(() => document.documentElement.scrollWidth)); }
} finally { await w.close(); await b.close(); }
