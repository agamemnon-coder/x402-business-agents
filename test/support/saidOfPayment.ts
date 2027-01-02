// Everything Purser says of one invoice's payment, on every page, in every message and to every program that asks, from one company's copy of
// the record: for test/payment-never-said-unpaid.test.ts. Each answer is one line: who says it, and what. `wrong` picks those that call a
// payment of which money is out something it is not: waiting, held, stopped, open, failed, or not paid.
import { ownAnswer } from "../../cloud/src/ask/own.js";
import type { Caller } from "../../cloud/src/auth.js";
import { unsettledOf } from "../../cloud/src/billState.js";
import { pendingApprovals, withStands } from "../../cloud/src/claude/insight.js";
import { mcpAnswer } from "../../cloud/src/claude/mcp.js";
import { consolePage } from "../../cloud/src/console.js";
import { flowEvents, flowOpen } from "../../cloud/src/flow.js";
import { keepRows } from "../../cloud/src/keepsFacts.js";
import { PAYMENT_EVENTS, readLog } from "../../cloud/src/paymentLog.js";
import { paydayRoutes } from "../../cloud/src/payday.js";
import { loadInvoices } from "../../cloud/src/pilotFigures.js";
import { homeFigures } from "../../cloud/src/portalHome.js";
import { insights } from "../../cloud/src/read.js";
import { ON_ITS_WAY, type Stand } from "../../cloud/src/stands.js";
import { saidOutside } from "../../cloud/src/statement.js";
import type { Sql } from "../../cloud/src/store.js";
import { TenantDb } from "../../cloud/src/tenant.js";
import { shadowDecisions } from "../../cloud/src/valueRoutes.js";
import { officeAnswer } from "../../cloud/node-host/azure/officeAnswer.js";
import { readToday } from "../../cloud/node-host/azure/speechToday.js";
import { paymentMessage } from "../../cloud/node-host/azure/teamsNotices.js";
import { paymentsOf } from "../../cloud/node-host/azure/teamsView.js";
import { runPage } from "./pageScript.js";

const ORIGIN = "https://app.example";
const html = consolePage("n", { origin: ORIGIN, rpId: "app.example", mailDomain: "", engine: true, trial: false, idps: [], mailLogin: false } as Parameters<typeof consolePage>[1]);
interface Portal { head: string; word: string; chip: string; out: boolean; blind: boolean }
/** The portal's own script: the invoice's head line, its supplier's list, the invoices' list, and its counts with and without the first screen's record. */
const portal = (l: "en" | "nl") => runPage<(i: object, rows: object[], h: object) => Portal>(html,
  `(i,rows,h)=>{const o={stand:(h.stands||{})[i.id]||null,asks:!!(h.terms||{})[i.id],half:(h.half||[]).includes(i.id)},p=threadOf(i,threadRow(i,rows),o);HOME_AT={stands:h.stands||{},terms:h.terms||{},half:h.half||[]};
    return {head:payState(i,null,false,null,null,p),word:threadWord(p,i),chip:i.status==='waiting_cfo'?waitChip(i).textContent:'',out:mayBeOut(i,h.stands),blind:mayBeOut(i,undefined)}}`,
  { origin: ORIGIN, meta: "purser-cloud", stored: { "purser.cloud.language": l, "purser.cloud.session": JSON.stringify({ token: "t", exp: Date.now() + 3_600_000, slug: "acme" }) } });
const PAGE = { en: portal("en"), nl: portal("nl") };

export interface Says { who: string; what: string; /** Told as one that is paid, or of which a payment is, or may be, out. */ out: boolean }
/** What nobody may read of a payment that is out: also not that it is not paid yet. */
const NOTHING = /\bnot paid\b|\bnever paid\b|nothing (?:was|is|of it is) (?:paid|out|sent)|not sent|before it was sent|did not go through|niet betaald|niets (?:betaald|van weg|verstuurd)|nooit betaald|voordat hij weg was|niet doorgegaan|niet verstuurd/i;
/** The heading of one that Purser does not pay any more: what will be, and no word about what was. */
const ENDS = /Not to be paid\.|Wordt niet betaald\./;
const MAY = /may (?:already )?have been paid|may already be out|kan al betaald zijn|misschien al betaald|unknown|onbekend|not certain|onzeker|look at the bank|kijk (?:eerst )?bij de bank|paid twice|twee keer betaald/i;
/** That the own bank sent the money back, and to look there first: what is known, also where that bank took it back again and this ledger does not know it. Only of a bill whose record says it came back. */
const BACK = /your bank sent the money back(?: on [^.]+)?\. Look at your bank before you pay it again|je bank stuurde het geld terug(?: op [^.]+)?\. Kijk bij je bank voordat je hem opnieuw betaalt/i;

/** All of it, of one invoice. `own`: a payment by a file for the company's own bank says its own state (filed, booked), and is no question. */
export async function saysOf(sql: Sql, tenantId: string, id: string, now: Date): Promise<Says[]> {
  const db = new TenantDb(sql, tenantId), out: Says[] = [], say = (who: string, what: string, is: boolean) => { out.push({ who, what: what.replace(/\s+/g, " ").slice(0, 300), out: is && !NOTHING.test(what.replace(ENDS, "")) }); };
  const row = (await db.one<{ id: string; status: string; body_json: string; vendor: string }>("invoices", { id }))!, body = JSON.parse(row.body_json) as { proposal_id?: string | null; own_bank?: { state?: string } | null }, back = body.own_bank?.state === "returned", sent = (t: string) => back && BACK.test(t), item = { id, status: row.status, proposal_id: body.proposal_id ?? null };
  const [stood] = await withStands(db, [item]), stand = stood!.payment as Stand | undefined, may = stand === "unfinished", way = ["paid", "bank_file"].includes(row.status) && !may || !!stand && ON_ITS_WAY.has(stand);
  // A bill that a person closed as paid another way is in the figures as that, and as no other.
  const counted = way || row.status === "paid_elsewhere";
  say("an AI client's list", `${stand ?? "-"}: ${stood!.status_words ?? row.status}`, may || way || row.status === "paid_elsewhere" && MAY.test(stood!.status_words ?? ""));
  const line = (t: string) => t.split("\n").filter((x) => x.includes(`[${id}]`)).join("\n");
  for (const l of ["en", "nl"] as const) {
    const ask = async (q: string) => (await ownAnswer({ sql, tenantId, owner: true, now, origin: ORIGIN }, q, l, null))?.text ?? "";
    const one = await ask(l === "en" ? `Is ${id} paid?` : `Is ${id} betaald?`); say(`Ask Purser, ${l}: is it paid`, one, MAY.test(one) || way);
    for (const q of l === "en" ? ["What waits for me?", "Which invoices are held?", "Which invoices are overdue?"] : ["Wat wacht op mij?", "Welke facturen worden vastgehouden?", "Welke facturen zijn te laat?"]) { const t = line(await ask(q)); if (t) say(`Ask Purser, ${l}: ${q}`, t, MAY.test(t) || way); }
    const to = await ask(l === "en" ? `What did I pay ${row.vendor}?` : `Wat heb ik aan ${row.vendor} betaald?`); say(`Ask Purser, ${l}: what was paid to the supplier`, to, true);
    const all = await ask(l === "en" ? "What did I pay?" : "Wat heb ik betaald?"); if (all) say(`Ask Purser, ${l}: what was paid`, all, true);
    const today = (await readToday(db, l, now.toISOString().slice(0, 10))).lines.filter((x) => x.item?.id === id); for (const x of today) say(`the voice, ${l}`, `${x.item!.state}: ${x.text}`, x.item!.state === "unsure" || x.item!.state === "sent_back" && sent(x.text));
    const open = (await flowOpen(db, { lang: l, origin: ORIGIN, only: id })).items[0]; if (open) say(`a flow's list, ${l}`, `${open.state}: ${open.says}`, ["unsure", "on_its_way", "to_upload"].includes(open.state) || open.state === "sent_back" && sent(open.says));
    for (const kind of ["waiting", "held"] as const) for (const e of (await flowEvents(db, kind, `0-${"0".repeat(16)}`, { lang: l, origin: ORIGIN })).items) if (e.id === id) say(`a flow's news (${kind}), ${l}`, `${e.state}: ${e.says}`, e.state === "unsure" || e.state === "sent_back" && sent(e.says));
    for (const p of (await paymentsOf(sql, { tenantId, role: "owner" }, now)).items) if (p.id === id) { const m = paymentMessage(p, { now, lang: l, origin: ORIGIN }).says; say(`Teams, ${l}`, `${p.state}: ${m}`, ["unsure", "signed", "paid"].includes(p.state) || p.state === "sent_back" && sent(m)); }
    const office = await officeAnswer(sql, { tenantId, role: "owner" }, id, { now, lang: l, origin: ORIGIN, there: true }); if (office) say(`the pane in Office, ${l}`, `${office.pile}: ${office.head} ${office.say}`, office.pile === "unsure" || office.pile === "sent_back" && sent(office.say) || office.pile === "ready" && /paid twice|twee keer betaald/.test(office.say) || way || row.status === "paid_elsewhere" && MAY.test(office.say));
  }
  // The payment day, which reads the company's engine: here the invoice as the copy has it.
  if (row.status === "ready") {
    const engine = { invoices: async () => [{ ...body, id, status: row.status, vendor: row.vendor, findings: [], proposal: body.proposal_id ? { id: body.proposal_id, status: "" } : null }], peers: async () => [], sync: async () => undefined };
    const pd = await (await paydayRoutes({ json: (_s, b) => Response.json(b), body: async () => { throw new Error("nothing is sent"); } }).find((r) => r.method === "GET")!.run({ db, now, params: [], caller: { tenantId, kind: "key", principal: "k", scopes: new Set(["read"]), user: null }, env: { sql, engine: () => engine } } as never)).json() as Record<"now" | "later" | "maybe", { id: string }[]>;
    const at = (["maybe", "now", "later"] as const).find((g) => pd[g].some((x) => x.id === id)) ?? "nowhere"; say("the payment day", at === "maybe" ? "May have been paid already" : `ready to pay: ${at}`, at === "maybe");
  }
  const caller = { tenantId, kind: "key" as const, principal: "k", scopes: new Set(["read"]) as Caller["scopes"], user: null, purpose: "claude-propose" };
  const tool = async (name: string, args: object) => ((await mcpAnswer({ origin: ORIGIN, company: "N", demo: false, engine: {} as never, now, db, caller: caller as never }, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }), new Headers({ "mcp-protocol-version": "2025-11-25" }))).body as { result: { content: { text: string }[] } }).result.content.map((x) => x.text).join("\n");
  for (const name of ["get_invoice", "route_money_out"]) { const t = await tool(name, name === "get_invoice" ? { id } : { invoice_id: id }); say(`Copilot: ${name}`, t, MAY.test(t) || way); }
  const p = await pendingApprovals(db, ORIGIN) as { invoices: { id: string }[]; held: { id: string; state: string; reason: string }[] }, held = p.held.find((x) => x.id === id);
  if (p.invoices.some((x) => x.id === id)) say("what waits for the CFO", "waits for a signature", false); if (held) say("what waits for the CFO", `${held.state}: ${held.reason}`, held.state === "unfinished" || held.state === "sent_back" && sent(held.reason));
  // The figures and the papers.
  const audit = await readLog(db, PAYMENT_EVENTS), { invoices } = await loadInvoices(db, sql), i = invoices.find((x) => x.row.id === id)!, [kept] = await keepRows(db, invoices, [i], audit);
  say("the monthly report and the accountant's page", `${kept!.how}${kept!.stand ? `, ${kept!.stand}` : ""}`, ["unsure", "way", "bank"].includes(kept!.how) || counted);
  const did = (await shadowDecisions(db, sql) as { items: { invoice_id: string; did: string; did_words: string }[] }).items.find((x) => x.invoice_id === id)!;
  say("shadow mode", did.did_words, !["waiting_cfo", "held", "open", "other"].includes(did.did) || way);
  // A figure of the whole company: asked only where this bill is one of them.
  if (/paid twice/.test(stood!.status_words ?? "")) { const f = (await insights(db, now) as { maybe_paid_twice?: { count: number; say: string } }).maybe_paid_twice; say("the API's figures", f ? `${f.count}: ${f.say}` : "nothing", !!f); }
  if (may && !counted) { say("the API's figures", JSON.stringify((await insights(db, now) as { may_be_paid?: unknown }).may_be_paid ?? null), ((await insights(db, now)) as { may_be_paid?: { count: number } }).may_be_paid !== undefined); say("a supplier's statement", "asked about", (await saidOutside(db)).unsure.includes(id)); }
  const home = await homeFigures(db, now) as { stands: object; terms: object; half: string[] }, unsettled = (await unsettledOf(db, [item])).get(id)!;
  const txs = (await db.select<{ body_json: string }>("transactions", {})).map((x) => JSON.parse(x.body_json) as object);
  for (const l of ["en", "nl"] as const) {
    const got = PAGE[l]({ ...body, id, status: row.status, unsettled }, txs, home), sure = (t: string) => MAY.test(t) || /on its way|onderweg|at the bank|bij de bank|waiting for the bank|wacht op de bank|^signed|^getekend|^paid|^betaald|^the bank paid it|^file ready, not confirmed|^bestand klaar, nog niet bevestigd|^your bank|^je bank|^check this line on your bank|^controleer deze regel op je bank|^de bank betaalde hem/i.test(t);
    for (const [who, t] of [["the invoice's head line", got.head], ["the supplier's list", got.word], ["the invoices' list", got.chip]] as const) if (t) say(`the portal: ${who}, ${l}`, t, sure(t));
    if (l === "en") { say("the portal's counts", "as one that waits, is open or was stopped", got.out || counted); say("the portal's counts without the first screen's record", "as one that waits, is open or was stopped", got.blind || counted); }
  }
  return out;
}
