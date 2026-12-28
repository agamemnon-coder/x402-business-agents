// Five made-up firms do the whole pilot, day by day (24 Dec 2026): a bakery on a phone, a builder with photos and scans,
// a web shop with dollars, a bookkeeper with eight clients, an office with a CFO. Their month is in fixtures/pilot-firms;
// how it is played, and how taps and seconds are counted, in ./support/pilotFirm.ts.
//
//   ok     what must hold for a pilot firm. One that does not, fails the walk.
//   KNOWN  what a firm met on 24 Dec 2026 that costs it time or trust. It does not fail. Once it is mended the line says
//          MENDED: then turn it into an ok here.
//
// At the end of each walk: what the month cost in taps and seconds, beside the same bills typed into a bank's own app.
// No network, no model (a stand-in that never misreads), test money. A real model can misread a photo.
// Run: npx tsx test/browser/pilot-firms.check.ts [bakery|builder|webshop|bookkeeper|office|people|looked ...]   (SHOTS=dir for pictures)
// A firm takes one to three minutes; bookkeeper:1-4 and bookkeeper:5-8 play half of the clients each.
import { onWelcome } from "./pilotEnter.js";
import { runPilotEnds } from "../../cloud/src/pilotEnd.js";
import { amounts, BY_HAND, FIRMS, firmOf, flat, launch, openCompany, plus, readWith, seconds, type Bill, type Company, type Cost, type Firm, type Person } from "./support/pilotFirm.js";

const asked = process.argv.slice(2), SHOTS = process.env.SHOTS;
let failed = 0;
const ok = (v: unknown, m: string) => { if (!v) failed++; console.log(`${v ? "ok    " : "FAIL  "}${m}`); };
const known = (still: unknown, m: string) => console.log(`${still ? "KNOWN " : "MENDED"} ${m}`);
const zero: Cost = { taps: 0, keys: 0, faces: 0, waited: 0, screens: 0 };
const min = (s: number) => `${Math.floor(s / 60)}m${String(Math.round(s % 60)).padStart(2, "0")}`;
type Finding = { code: string };
type Seen = { id: string; status: string; total: string | null; body_json: string };

const browser = await launch();
readWith("right");

/** Every bill of the month that a person would pay in a bank app: no reminder, second copy, credit note or direct debit. */
const payable = (f: Firm, of: readonly Bill[] = f.documents) => of.filter((b) => b.kind === "invoice" && !b.double_of && !b.collects && b.change !== "false");
/** The days of a sitting: the bakery does its bills on Sunday, the others on the day they come. */
const sittingOf = (f: Firm, b: Bill) => f.key === "bakery" ? Math.min(28, Math.ceil(b.day / 7) * 7) : b.day;

function byHand(f: Firm, of: readonly Bill[]): Cost {
  let c = zero; const met = new Set<string>(), days = new Set<string>();
  for (const b of payable(f, of)) {
    const s = f.suppliers[b.supplier]!, a = amounts(f, b), who = `${b.client ?? 0}/${b.supplier}`;
    days.add(`${b.client ?? 0}/${sittingOf(f, b)}`);
    c = plus(c, met.has(who) && !b.new_iban ? BY_HAND.known(a.total, b.no) : BY_HAND.fresh(a.total, b.no, s.name, b.new_iban ?? s.iban ?? s.account ?? ""));
    met.add(who);
  }
  for (const _ of days) c = plus(c, BY_HAND.sitting());
  return c;
}

/** One company's month, from the link to the day after the last. */
async function month(f: Firm, o: { name: string; slug: string; bills: Bill[]; brief?: boolean }): Promise<{ first: Cost; bills: Cost; sign: Cost; signed: number }> {
  // A firm starts on the day of its first bill: 30 days from there.
  const w = await openCompany(browser, { slug: o.slug, name: o.name, lang: f.lang, day: o.bills[0]!.day, ...(SHOTS ? { shots: `${SHOTS}/${o.slug}` } : {}) });
  const nl = f.lang === "nl", p = await w.person("Owner", f.device), out = { first: zero, bills: zero, sign: zero, signed: 0 };
  p.page.on("dialog", (d) => void d.accept());
  const page = async (hash: string) => { await w.go(p, hash); const t = flat(await w.text(p)); ok(await w.over(p) <= 0 && !/undefined|NaN|\[object|\{[a-z_]+\}/.test(t), `${hash} fits the ${f.device} and is finished`); return t; };
  const bill = async (no: string, kind: string): Promise<Seen | undefined> => (await w.c.env.sql.all<Seen>("SELECT id, status, total, body_json FROM invoices WHERE tenant_id = ? ORDER BY id", [w.t.id])).filter((r) => { const b = JSON.parse(r.body_json) as { invoice_no?: string }; return b.invoice_no === no; }).at(kind === "first" ? 0 : -1);
  const codes = (r: Seen | undefined) => ((JSON.parse(r?.body_json ?? "{}") as { findings?: Finding[] }).findings ?? []).map((x) => x.code);
  try {
    // Day 1: the link, the first bill of their own, the first Face ID.
    out.first = await w.cost(p, async () => { await p.page.goto(w.invite); p.cost.taps += 2; await onWelcome(p.page); await w.settle(p); });
    ok(!p.page.url().includes("pck_") && flat(await w.text(p)).includes(o.name), `the link opens on the first steps of ${o.name}`);
    const mine = o.bills[0]!, sittings = [...new Set(o.bills.slice(1).map((b) => sittingOf(f, b)))].sort((a, b) => a - b);
    let r!: Awaited<ReturnType<Company["handIn"]>>;
    out.first = plus(out.first, await w.cost(p, async () => { r = await w.handIn(p, f, mine); }));
    ok(r.ok && r.invoice?.total === amounts(f, mine).total, `day ${mine.day}: the first own bill is read to the cent (${String(r.invoice?.total)}), and a passkey is made on the way`);
    ok(!["ready", "approved", "paid"].includes(String(r.invoice?.status)), "a bill with a real account is never payable here");
    await w.shot(p, "1-list");
    if (!o.brief) await firstSignature(w, p, f, o.bills, nl, out);

    // The month: each sitting its own sign-in, and the bills of that day picked together.
    for (const d of sittings) {
      const bills = o.bills.slice(1).filter((b) => sittingOf(f, b) === d);
      let said = "";
      out.bills = plus(out.bills, await w.cost(p, async () => { await w.day(d); await w.back(p); said = await w.handInAll(p, f, bills); }));
      if (!said) { failed++; console.log(`FAIL  day ${d}: the page says nothing about ${bills.length} bills`); }
    }
    const all = await w.rows();
    for (const b of o.bills) {
      const got = await bill(b.no, b.double_of || b.kind === "reminder" ? "last" : "first"), c = codes(got), a = amounts(f, b);
      if (b.change) ok(!got || c.some((x) => ["bank_details_changed", "bank_change_language", "text_not_read"].includes(x)), `${b.no}: a new account number (${b.change === "false" ? "a fraud" : "honest"}) is noticed: ${c.join(", ")}`);
      else if (b.collects) ok(c.includes("direct_debit"), `${b.no}: the supplier collects it; Purser says so`);
      else if (b.double_of || b.kind === "reminder") ok(c.includes("duplicate") || all.filter((x) => x.invoice_no === b.no).length === 1, `${b.no}: the ${b.kind === "reminder" ? "reminder" : "second copy"} is not a new bill`);
      else if (got && b.kind === "invoice" && got.total !== a.total) ok(false, `${b.no}: read as ${got.total}, on the paper ${a.total}`);
    }
    // The ten samples of the first minute are Purser's own practice invoices, as recorded when they were made: not this firm's papers.
    const samples = new Set((await w.c.env.sql.all<{ invoice_id: string }>("SELECT invoice_id FROM sandbox_generated WHERE tenant_id = ? AND scenario <> 'practice_copy'", [w.t.id])).map((x) => x.invoice_id)), own = all.filter((x) => !samples.has(x.id));
    ok(own.length > 0 && own.every((x) => /^Practice-copy-/.test(x.invoice_no) || !["ready", "approved", "paid", "waiting_cfo"].includes(x.status)), `${own.length} documents in, none of their own can be paid`);
    const lost = [];
    for (const b of o.bills) if (!(await bill(b.no, "last"))) lost.push(`${b.no} (${f.suppliers[b.supplier]!.lang})`);
    // French labels were read for a day and taken back (24 Dec 2026: more bills came out wrong than right). Such a bill goes to a person, without its number.
    const french = lost.filter((x) => x.endsWith("(fr)"));
    ok(lost.length === french.length, `every bill is kept under its own number${lost.length > french.length ? `: not ${lost.join(", ")}` : ", but for the French"}`);
    if (o.bills.some((b) => f.suppliers[b.supplier]!.lang === "fr" && b.via === "pdf")) known(french.length, `a bill in French is held for a person, and its number is not read: ${french.join(", ")}`);

    // Month end, and the question: do we go on?
    if (!o.brief) {
      await w.day(mine.day + 28); await w.back(p);
      for (const h of ["overview", "invoices", "suppliers", "books", "pilot"]) await page(h);
      const calls = await page("callbacks"), bad = o.bills.find((b) => b.change === "false");
      if (bad) {
        ok(calls.includes(nl ? "Facturen waarover je belt" : "Bills to call about") && calls.includes(bad.no), `Call-backs names the bill with the false account (${bad.no})`);
        const id = (await bill(bad.no, "last"))!.id; await w.go(p, `invoices/${id}`); await callAbout(w, p, nl, "NOT_THEIRS");
        await w.go(p, "invoices"); const line = flat(await p.page.locator(`a[href='#/invoices/${id}'], tr:has-text('${id}')`).first().innerText().catch(() => ""));
        const text = flat(await w.text(p)), at = text.indexOf(id);
        ok(!(line || text.slice(at, at + 160)).includes(nl ? "Nieuwe leverancier" : "New supplier"), "the list does not call that bill a new supplier");
      }
      const honest = o.bills.find((b) => b.change && b.change !== "false"), held = honest && await bill(honest.no, "last");
      if (honest && held && calls.includes(honest.no)) { await w.go(p, `invoices/${held.id}`); await callAbout(w, p, nl, "THEIRS"); ok((await bill(honest.no, "last"))!.status === held.status, `${honest.no}: an honest change is called about and noted, and the bill is as unpayable as before`); }
    }
    const report = await page("exit"); await w.shot(p, "report", true);
    ok(!/is niet gestart|is not started/.test(report) && (nl ? /Dag \d+ van \d+/ : /Day \d+ of \d+/).test(report), "the report names the day of the pilot, also when the practice schedule was never started");
    // Whose they were is said on the tile itself: planted among the practice invoices, or so many of the firm's own.
    const planted = (nl ? /van \d+ in de oefenfacturen/ : /of \d+ sent in the practice invoices/).test(report), own_ = new RegExp(nl ? "nooit betaald: (\\d+) van je eigen facturen" : "never paid: (\\d+) of your own invoices").exec(report), real = o.bills.filter((b) => b.double_of || b.collects || b.change || b.kind === "reminder").length;
    ok(planted || (!!own_ && Number(own_[1]) <= real), `the report says whose the stopped ones were: ${planted ? "practice invoices" : `${own_?.[1]} of the firm's own, on paper there were ${real}`}`);

    // The last day and the day after.
    if (!o.brief) {
      await w.day(mine.day + 26); ok((await runPilotEnds(w.c.env, new Date())).told + (await runPilotEnds(w.c.env, new Date())).told === 1, "the owner is told once that the pilot is ending");
      await w.day(mine.day + 30, 11); await w.back(p);
      const home = await page("overview"); await w.shot(p, "ended", true);
      ok(home.includes(nl ? "Je pilot is afgelopen" : "Your pilot has ended") || /pilot (is|has) (over|ended)/i.test(home), `the day after: ${home.slice(0, 140)}`);
      const before = (await w.rows()).length; await w.handInAll(p, f, [{ ...mine, no: `${mine.no}-9` }]);
      ok((await w.rows()).length === before && flat(await w.text(p)).includes(nl ? "Je pilot is geëindigd" : "Your pilot ended"), "a bill handed in after the end is refused in words, and not kept");
    }
    if (w.errors.length) ok(false, `the browser's own log: ${w.errors.slice(0, 3).join(" | ")}`);
    const odd = w.refused.filter((x) => !/passkey_required|step_up_required|copy_amount|^401 |pilot_(ended|over)|"code":"pilot/.test(x));
    ok(odd.length === 0, `nothing else was refused: ${odd.slice(0, 3).join(" | ")}`);
  } finally { await w.close(); }
  return out;
}

/** The call about a bill held for its account: a number they already had put on file, what was said, one Face ID. */
async function callAbout(w: Company, p: Person, nl: boolean, said: "THEIRS" | "NOT_THEIRS"): Promise<void> {
  const card = p.page.locator("#bill-call"); await card.waitFor({ timeout: 15_000 }); await w.shot(p, `call-${said}`, true);
  const cost = await w.cost(p, async () => {
    if (await card.locator("input[type=tel]").count()) {
      await w.type(p, card.locator("input.field").nth(0), "+31 113 555 0142"); await w.type(p, card.locator("input.field").nth(1), nl ? "het contract van 2024" : "our 2024 contract");
      await w.tap(p, card.locator(".btn.primary")); await card.locator("input[value=THEIRS], [data-act=make_key]").first().waitFor({ timeout: 20_000 });
    }
    if (await card.locator("[data-act=make_key]").count()) { await w.tap(p, card.locator("[data-act=make_key]")); await card.locator("input[value=THEIRS]").waitFor({ timeout: 20_000 }); }
    await w.tap(p, card.locator(`input[value=${said}]`)); await w.tap(p, card.locator("[data-act=note_call]")); await card.locator(".cbdone").waitFor({ timeout: 20_000 });
  });
  const text = flat(await card.innerText()); await w.shot(p, `called-${said}`, true);
  ok(text.includes(nl ? "Dit is een notitie. Purser betaalt hier niets mee" : "This is a note. Purser pays nothing with it"), `the call is noted in ${cost.taps} taps, ${cost.keys} keys and ${cost.faces} times Face ID, and the card says it pays nothing`);
  if (said === "NOT_THEIRS") { await p.page.reload(); await w.settle(p, 600); ok(await p.page.locator("#account-denied").count() === 1, "a 'no' stands first on the bill"); }
}

/** The practice copy of an own bill, put to them, signed, and let go: paid once. */
async function firstSignature(w: Company, p: Person, f: Firm, bills: Bill[], nl: boolean, out: { sign: Cost; signed: number }): Promise<void> {
  const b = bills[0]!, id = (await w.row(b.no))!.id, cents = Math.round(Number(amounts(f, b).total) * 100);
  await w.go(p, `invoices/${id}`); await w.shot(p, "2-own-bill", true);
  const copy = p.page.locator(`main button:has-text("${nl ? "oefenkopie" : "practice copy"}")`);
  const text = flat(await w.text(p));
  if (!(await copy.count()) && f.suppliers[b.supplier]!.cc === "US") {
    ok(text.includes(nl ? "Purser betaalt nog niet naar dit land" : "Purser does not pay to this country yet"), `${b.no}: the page says Purser does not pay this country`);
    known(true, `${b.no}: the first own bill is from outside Purser's countries, so nothing is signed on day one`); return;
  }
  if (!(await copy.count())) {
    ok(cents < 10_000 || cents > 500_000 || !["EUR", "USD"].includes(amounts(f, b).currency), `${b.no}: a practice copy is offered where one can be made (${amounts(f, b).currency} ${amounts(f, b).total})`);
    ok(text.includes(nl ? "Een oefenkopie kan" : "A practice copy can be made"), "where there is no practice copy, the page says why");
    known(true, `${b.no}: the first own bill of ${amounts(f, b).total} has no practice copy, so nothing is signed on day one`); return;
  }
  await w.tap(p, copy);
  await p.page.waitForURL((u) => !u.hash.endsWith(id), { timeout: 15_000 }); await w.settle(p, 600); await w.shot(p, "3-copy", true);
  ok(!flat(await w.text(p)).includes("Purser's checks do not understand"), "the practice copy passes Purser's own check on text it does not understand");
  const no = (await w.rows()).find((x) => x.invoice_no.startsWith("Practice-copy-"))!;
  out.sign = await w.cost(p, async () => {
    for (let i = 0; i < 7 && (await w.row(no.invoice_no))!.status !== "paid"; i++) if (!(await w.next(p))) break;
  });
  await w.shot(p, "4-signed", true);
  const card = flat(await p.page.locator("#pay").innerText());
  ok(nl ? /wordt betaald om/.test(card) : /will be paid at|is paid at/i.test(card), `signed and let go: ${out.sign.taps} taps and ${out.sign.faces} times Face ID (one to set up): ${card.slice(0, 120)}`);
  ok(!/UTC/.test(card), "the moment until which it can be cancelled is on the clock on their wall");
  known(out.sign.taps > 3, `one signature on a practice copy takes ${out.sign.taps} taps, because no alert channel is set up`);
  // Ten minutes later it goes, once.
  await w.day(b.day, 9.4); await w.back(p); await w.go(p, `invoices/${(await w.row(no.invoice_no))!.id}`);
  // The service's own timer asks this; here the walk does. A second time it is not paid again.
  const proposal = (JSON.parse((await w.c.env.sql.first<Seen>("SELECT body_json FROM invoices WHERE tenant_id = ? AND invoice_no = ?", [w.t.id, no.invoice_no]))!.body_json) as { proposal_id: string }).proposal_id;
  const retry = async () => (await w.c.req("POST", `/v1/engine/proposals/${proposal}/retry`, { key: (await w.token(p))!, headers: { origin: w.origin } })).status;
  ok(await retry() === 200 && await retry() !== 200, "it goes out once the time is over; asked again, it does not go again");
  await p.page.reload(); await w.settle(p, 500);
  await w.shot(p, "5-paid", true); out.signed = 1;
  ok((await w.row(no.invoice_no))!.status === "paid", `after the ten minutes it is ${(await w.row(no.invoice_no))!.status}`);
}

/** The office: the CFO signs, the clerk hands in, and the week the CFO is ill. */
async function office(f: Firm): Promise<void> {
  const w = await openCompany(browser, { slug: "office-people", name: f.name, lang: "en", ...(SHOTS ? { shots: `${SHOTS}/office-people` } : {}) }), p = await w.person("Owner", "laptop");
  p.page.on("dialog", (d) => void d.accept());
  const join = async (name: string, role: string): Promise<Person> => {
    await w.go(p, "overview"); await w.go(p, "settings?at=people");
    const form = p.page.locator("section, .card", { has: p.page.locator("table.ppl") }).last();
    await w.type(p, form.locator("input.field").first(), name); await form.locator(".form-row").last().locator("select").selectOption({ label: role });
    await w.tap(p, form.locator(".form-row .btn.primary")); await p.page.waitForSelector("#invite-link", { timeout: 30_000 });
    const link = await p.page.locator("#invite-link").innerText(), s = await w.person(name, "phone");
    s.page.on("dialog", (d) => void d.accept());
    await s.page.goto(link); await w.tap(s, "#privacy-ok"); await w.tap(s, "main .btn.primary"); await s.page.waitForTimeout(1200);
    return s;
  };
  try {
    await p.page.goto(w.invite); await onWelcome(p.page); await w.settle(p);
    const own = f.documents.filter((b) => { const c = Number(amounts(f, b).total); return b.kind === "invoice" && !b.currency && !b.change && b.via === "pdf" && c >= 100 && c <= 5000; });
    await w.handIn(p, f, own[0]!);
    const cfo = await join("Chris", "CFO"), clerk = await join("Kim", "AP clerk");
    const by = await w.handIn(clerk, f, own[1]!); ok(by.ok, "the clerk hands a bill in");
    const copyOf = async (b: Bill) => { await w.go(p, `invoices/${(await w.row(b.no))!.id}`); await w.tap(p, `main button:has-text("practice copy")`); await p.page.waitForURL((u) => !u.hash.endsWith("AP-0001"), { timeout: 15_000 }).catch(() => undefined); await w.settle(p, 700); return (await w.row(`Practice-copy-${b.no}`))!; };
    const c = await copyOf(own[0]!);
    await w.go(cfo, `invoices/${c.id}`); await w.shot(cfo, "cfo-cannot", true);
    ok(flat(await w.text(cfo)).includes("an owner sends this one to you first"), "the CFO reads that an owner sends it to them first");
    ok(await w.next(p), "the owner sends it for signing");
    ok(!(await p.page.locator("#pay .btn.primary:visible").count()), "with a CFO in the company, the owner cannot sign it");
    await cfo.page.reload(); await w.settle(cfo, 800); await w.shot(cfo, "cfo-signs", true);
    for (let i = 0; i < 6; i++) if (!(await w.next(cfo))) break;
    const said = flat(await cfo.page.locator("#pay").innerText()); ok(/paid at|approved/i.test(said), `the CFO signs it on their phone: ${said.slice(0, 160)}`);
    await w.go(clerk, `invoices/${(await w.row(own[1]!.no))!.id}`);
    // The week the CFO is ill.
    await w.day(f.ill.days[0]); await w.back(p);
    const d = await copyOf(own[1]!); await w.next(p); await w.shot(p, "cfo-ill", true);
    const card = flat(await p.page.locator("#pay").innerText());
    ok((await w.row(d.invoice_no))!.status !== "paid" && !(await p.page.locator("#pay .btn.primary:visible").count()), "the CFO is ill: nobody else signs in their place");
    ok(/second CFO/i.test(card), `the card says what to do when the CFO is away: ${card.slice(-170)}`);
    ok(w.errors.length === 0, `the browser's own log is empty: ${w.errors.slice(0, 2).join(" | ")}`);
  } finally { await w.close(); }
}

/** Somebody who only looked on the first day, made no passkey, and comes back the next. */
async function looked(f: Firm): Promise<void> {
  const w = await openCompany(browser, { slug: "looked", name: f.name, lang: f.lang, ...(SHOTS ? { shots: `${SHOTS}/looked` } : {}) }), p = await w.person("Owner", f.device), first = () => onWelcome(p.page);
  try {
    await p.page.goto(w.invite); await first(); await w.settle(p);
    await w.day(2); await p.page.reload(); await w.settle(p, 600);
    ok(/#\/sign-in/.test(p.page.url()), "the next day they are signed out");
    await w.tap(p, "main .btn.primary"); await p.page.waitForTimeout(2500); await w.shot(p, "next-day");
    const said = flat(await w.text(p));
    ok(/uitnodiging/i.test(said), "asked for a passkey they never made, they are told to open the link of the invitation again");
    await p.page.goto(w.invite); await first(); ok(true, "the link of the invitation still opens");
  } finally { await w.close(); }
}

const lines: string[] = [];
for (const key of asked.length ? asked : [...FIRMS, "people", "looked"]) {
  // "bookkeeper:5-8" plays those clients only, so that two halves can run beside each other.
  const [firm = "", part] = key.split(":"), [from = 1, to = 99] = (part ?? "").split("-").filter(Boolean).map(Number);
  const t0 = performance.now(), f = firmOf(firm === "people" ? "office" : firm === "looked" ? "bakery" : firm);
  console.log(`--- ${key}: ${f.name}`);
  try {
    if (key === "people") { await office(f); continue; }
    if (key === "looked") { await looked(f); continue; }
    let first = zero, bills = zero, sign = zero;
    // A bookkeeper has a company for each client: each its own link, passkey and sign-in.
    const companies = f.clients ? f.clients.map((name, i) => ({ name, slug: `client-${i + 1}`, bills: f.documents.filter((b) => b.client === i + 1), brief: i > 0 })).slice(from - 1, to) : [{ name: f.name, slug: `firm-${key}`, bills: f.documents }];
    for (const c of companies) { if (!c.bills.length) continue; const r = await month(f, c); first = plus(first, r.first); bills = plus(bills, r.bills); if (r.signed) sign = r.sign; }
    const played = companies.flatMap((c) => c.bills), hand = byHand(f, played), s = (c: Cost) => seconds(c, f.device), big = payable(f, played).filter((b) => Number(amounts(f, b).total) > 500).length;
    lines.push(`${key.padEnd(10)} ${String(played.length).padStart(3)} papers, ${payable(f, played).length} to pay | bank app ${hand.taps} taps ${hand.keys} keys ${min(s(hand))} | Purser, handing in: first day ${first.taps} taps ${min(s(first))}, the rest ${bills.taps} taps ${min(s(bills))} | one signature ${sign.taps} taps ${min(s(sign))}, ${big} bills above 500`);
  } catch (e) { failed++; console.log(`FAIL  ${key} stopped: ${String(e).slice(0, 600)}`); }
  console.log(`      (${Math.round((performance.now() - t0) / 1000)} s)`);
}
await browser.close();
console.log(lines.join("\n"));
console.log(failed ? `pilot-firms: ${failed} failed` : "pilot-firms: all passed");
process.exit(failed ? 1 : 0);
