// What a person reads of the Caseworker's step (1 January 2027; docs/casework.md): one short sentence, what it rests on, the one
// thing to press, and where somebody has to be asked the finished mail. Written by code from the ledger's own facts, in two
// languages. Nothing of it is a model's: a model names a step and an id (./caseCore.ts), never a word or an amount.
//
// Purser sends no mail: a person does, from their own address. A mail to a supplier says nothing of an account, and of the
// supplier's own words only the invoice number, where it reads as one (./supplierQuestion.ts safeNumber).
import { fromCents } from "../lib/money.js";
import type { CaseMade, CaseOrder, CaseStep, CaseTwin, CaseWhy } from "./caseCore.js";
import { safeNumber, type Lang, type Mail } from "./supplierQuestion.js";

/** One thing of the ledger the step rests on, by its id: looked up when it is shown, never kept as it was said. */
export type CaseFact =
  | { kind: "order"; id: string; currency: string; ordered: string; received: string; on_others: string; also_on: string[] }
  | { kind: "invoice"; id: string; no: string; currency: string; total: string; date: string; status: string };
/** What the one button does: each is a route that a person has already, with its rights. null: there is nothing to press but the mail. */
export type CaseAct = { do: "link"; po_no: string } | { do: "receive"; po_no: string; amount: string } | { do: "do_not_pay"; of: string; reason: string } | null;
export interface CaseSaid { h: string; p: string }
export interface CaseView {
  step: Exclude<CaseStep, "cannot_tell">; why: CaseWhy; by: "code" | "model"; model: string | null; made_at: string;
  facts: CaseFact[]; says: Record<Lang, CaseSaid>; act: CaseAct; mail: Record<Lang, Mail> | null;
  /** What is written on the invoice once somebody was asked: the page finds it again by these very words. */
  note: string | null;
}

export interface CaseGround { invoice: { invoice_no: string; currency: string; total: number; subtotal: number | null; account_ending: string }; order: (CaseOrder & { also_on: string[] }) | null; twin: CaseTwin | null; /** How many orders it could be for. */ fitting: string[]; vendor: string }

const sign = (cur: string): string => ({ EUR: "€", GBP: "£", USD: "$" })[cur] ?? cur;
/** An amount as the portal writes it: "€ 1.850,00" and "€1,850.00". */
export function caseMoney(cur: string, n: number, l: Lang): string {
  const [w, c] = fromCents(n).split("."), s = sign(cur), g = w!.replace(/\B(?=(\d{3})+(?!\d))/g, l === "nl" ? "." : ",");
  return `${s}${l === "nl" || s === cur ? "\u00a0" : ""}${g}${l === "nl" ? "," : "."}${c}`;
}

const TWIN: Record<Lang, Record<string, string>> = {
  en: { paid: "That one is paid.", paid_elsewhere: "That one was paid another way.", waiting_cfo: "That one is waiting to be paid.", ready: "That one is ready to pay.", other: "That one is stopped too." },
  nl: { paid: "Die is al betaald.", paid_elsewhere: "Die is op een andere manier betaald.", waiting_cfo: "Die wacht op betaling.", ready: "Die staat klaar om te betalen.", other: "Die is ook tegengehouden." },
};

/** The sentence and what stands under it. null where a fact it needs is gone: then nothing is said at all. */
export function caseSays(m: CaseMade, g: CaseGround, l: Lang): CaseSaid | null {
  const nl = l === "nl", $ = (n: number) => caseMoney(g.invoice.currency, n, l), o = g.order, t = g.twin, asks = $(g.invoice.total), both = g.fitting.slice(0, 3), names = both.length > 1 ? `${both.slice(0, -1).join(", ")} ${nl ? "en" : "and"} ${both.at(-1)!}` : "";
  const say = (h: string, p: string): CaseSaid => ({ h, p }), near = !!t && t.total !== g.invoice.total;
  switch (m.why) {
    case "number": return o && say(nl ? `Dit lijkt order ${o.po_no}.` : `This looks like order ${o.po_no}.`, nl ? "Het nummer staat op de factuur, alleen anders geschreven. Klopt dat?" : "The number is on the invoice, only written another way. Is that right?");
    case "amount": return o && say(nl ? `Dit lijkt order ${o.po_no}.` : `This looks like order ${o.po_no}.`, nl ? `De factuur noemt geen order. Het bedrag, ${asks}, past precies bij deze. Klopt dat?` : `The invoice names no order. The amount, ${asks}, fits this one exactly. Is that right?`);
    case "model": return m.step === "link_order" ? o && say(nl ? `Dit lijkt order ${o.po_no}.` : `This looks like order ${o.po_no}.`, nl ? "De factuur noemt geen order. Onze AI leidde dit af uit de tekst. Kijk zelf of het klopt." : "The invoice names no order. Our AI worked this out from the text. Look for yourself whether it is right.")
      : t && say(nl ? `Dit lijkt dezelfde factuur als ${t.id}.` : `This looks like the same invoice as ${t.id}.`, `${TWIN[l][t.status] ?? TWIN[l].other!} ${nl ? "Onze AI vergeleek de twee. Kijk zelf of het klopt." : "Our AI compared the two. Look for yourself whether it is right."}`);
    case "part_came": return o && say(nl ? `Dit is order ${o.po_no}.` : `This is order ${o.po_no}.`, nl ? `Er is ${$(o.received)} van ${$(o.ordered)} binnen. Vraag wie de rest ontving.` : `${$(o.received)} of ${$(o.ordered)} came in. Ask who received the rest.`);
    case "none_came": return o && say(nl ? `Dit is order ${o.po_no}.` : `This is order ${o.po_no}.`, nl ? `Je bestelde ${$(o.ordered)}, en er is nog niets als binnen genoteerd. Vraag wie het ontving.` : `You ordered ${$(o.ordered)}, and nothing is noted as received yet. Ask who received it.`);
    case "more_than_ordered": return o && say(nl ? `Dit is meer dan je bestelde.` : "This is more than you ordered.", o.drawn > 0
      ? nl ? `Order ${o.po_no} was ${$(o.ordered)}. Daarvan staat ${$(o.drawn)} al op ${o.also_on[0] ?? "een andere factuur"}, en deze vraagt nog ${asks}. Vraag de leverancier waarom.` : `Order ${o.po_no} was for ${$(o.ordered)}. ${$(o.drawn)} of it is on ${o.also_on[0] ?? "another invoice"} already, and this one asks another ${asks}. Ask the supplier why.`
      : nl ? `Order ${o.po_no} was ${$(o.ordered)}, en deze factuur vraagt ${asks}. Vraag de leverancier waarom.` : `Order ${o.po_no} was for ${$(o.ordered)}, and this invoice asks ${asks}. Ask the supplier why.`);
    case "without_vat": return o && say(nl ? "Het verschil is de btw." : "The difference is the VAT.", nl ? `Order ${o.po_no} staat op ${$(o.ordered)}. Deze factuur vraagt precies dat bedrag plus btw, samen ${asks}. Vraag wie bestelde of de order zonder btw is ingevoerd.` : `Order ${o.po_no} says ${$(o.ordered)}. This invoice asks exactly that plus VAT, ${asks} together. Ask who ordered it whether the order was recorded without VAT.`);
    case "same_number": case "same_paper": return t && say(m.why === "same_number" ? nl ? `Dit is dezelfde factuur als ${t.id}.` : `This is the same invoice as ${t.id}.` : nl ? `Dit lijkt dezelfde factuur als ${t.id}.` : `This looks like the same invoice as ${t.id}.`, `${m.why === "same_number" ? nl ? "Hetzelfde nummer, alleen anders geschreven, en hetzelfde bedrag." : "The same number, only written another way, and the same amount." : nl ? "Dezelfde datum, dezelfde regels en hetzelfde bedrag, onder een ander nummer." : "The same date, the same lines and the same amount, under another number."} ${TWIN[l][t.status] ?? TWIN[l].other!}`);
    case "other_amount": return !t || t.total === null ? null : say(nl ? "Je kreeg dit nummer al, met een ander bedrag." : "You had this number before, for another amount.", nl ? `${t.id} vroeg ${caseMoney(t.currency, t.total, l)}, deze vraagt ${asks}. Vraag de leverancier welke klopt.` : `${t.id} asked ${caseMoney(t.currency, t.total, l)}, this one asks ${asks}. Ask the supplier which one is right.`);
    case "no_order_fits": return say(nl ? "Geen van je orders past hierbij." : "None of your orders fits this.", nl ? "De factuur noemt geen order, en op geen open order bij deze leverancier is nog zoveel over. Vraag de leverancier bij welke bestelling hij hoort." : "The invoice names no order, and no open order with this supplier has that much left. Ask the supplier which order it is for.");
    case "which_order": return say(nl ? "Welke bestelling is dit?" : "Which order is this?", names ? nl ? `De factuur noemt geen order. ${names} kunnen ${both.length > 2 ? "alle drie" : "allebei"} passen. Vraag het de leverancier.` : `The invoice names no order. ${names} could ${both.length > 2 ? "all" : "both"} fit. Ask the supplier.` : nl ? "De factuur noemt geen order. Vraag de leverancier bij welke hij hoort." : "The invoice names no order. Ask the supplier which one it is for.");
    case "who_ordered": return say(nl ? "Wie heeft dit besteld?" : "Who ordered this?", nl ? `De factuur noemt geen order${names ? `, en ${names} kunnen passen` : ""}. Vraag het een collega.` : `The invoice names no order${names ? `, and ${names} could fit` : ""}. Ask a colleague.`);
    case "bought_twice": return t && say(nl ? "Is dit twee keer gekocht?" : "Was this bought twice?", nl ? `${t.id} is van dezelfde leverancier en voor ${near ? "bijna " : ""}hetzelfde bedrag. ${m.step === "ask_supplier" ? "Vraag de leverancier of dit een nieuwe factuur is." : "Vraag een collega of dit een tweede bestelling is."}` : `${t.id} is from the same supplier for ${near ? "almost " : ""}the same amount. ${m.step === "ask_supplier" ? "Ask the supplier whether this is a new invoice." : "Ask a colleague whether this is a second order."}`);
    case "which_vat": return say(nl ? "Welk bedrag is de btw?" : "Which amount is the VAT?", nl ? "Dat staat niet duidelijk op de factuur. Vraag het de leverancier." : "The invoice does not say it clearly. Ask the supplier.");
    case "unsure": return null;
  }
}

/** The finished mail where somebody has to be asked; null for the two steps that a person decides alone. */
export function caseMail(m: CaseMade, g: CaseGround, company: string, l: Lang): Mail | null {
  if (!["ask_receipt", "ask_supplier", "ask_colleague"].includes(m.step)) return null;
  const nl = l === "nl", $ = (n: number, cur = g.invoice.currency) => caseMoney(cur, n, l).replace(/\u00a0/g, " "), no = safeNumber(g.invoice.invoice_no, g.invoice.account_ending), o = g.order, t = g.twin, asks = $(g.invoice.total);
  const it = no ? `${nl ? "factuur" : "invoice"} ${no}` : nl ? "een factuur" : "an invoice", yours = no ? it : nl ? "jullie factuur" : "your invoice", tno = t && safeNumber(t.invoice_no, g.invoice.account_ending);
  const under = company.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80), cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const mail = (subject: string, ...lines: string[]): Mail => ({ subject, body: [nl ? "Hallo," : "Hello,", "", lines.join(" "), "", m.step === "ask_supplier" ? nl ? "Met vriendelijke groet," : "Kind regards," : nl ? "Groet," : "Thanks,", ...(m.step === "ask_supplier" ? [under] : [])].join("\n") });
  const near = !!t && t.total !== g.invoice.total, from = g.vendor.replace(/[\p{Cc}\p{Cf}<>]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80), wait = nl ? "Wij betalen deze factuur zodra we dat weten." : "We pay this invoice once we know.";
  switch (m.why) {
    case "part_came": case "none_came": return o && mail(nl ? `Order ${o.po_no}: wie heeft dit ontvangen?` : `Order ${o.po_no}: who received this?`,
      nl ? `We kregen ${it} van ${from} voor ${asks}. Die hoort bij order ${o.po_no}. In Purser staat dat er voor ${$(o.received)} van ${$(o.ordered)} binnen is.` : `We got ${it} from ${from} for ${asks}. It is for order ${o.po_no}. Purser says that ${$(o.received)} of ${$(o.ordered)} came in.`,
      nl ? `Heb jij ${m.why === "part_came" ? "de rest" : "het"} ontvangen, of weet je wie? Laat het me weten, dan kan de factuur verder.` : `Did you receive ${m.why === "part_came" ? "the rest" : "it"}, or do you know who did? Let me know, so the invoice can go on.`);
    case "without_vat": return o && mail(nl ? `Order ${o.po_no}: met of zonder btw?` : `Order ${o.po_no}: with or without VAT?`, nl ? `Order ${o.po_no} bij ${from} staat op ${$(o.ordered)}. De factuur vraagt ${asks}, dat is hetzelfde bedrag plus btw.` : `Order ${o.po_no} with ${from} says ${$(o.ordered)}. The invoice asks ${asks}, the same amount plus VAT.`, nl ? "Is de order zonder btw ingevoerd?" : "Was the order recorded without VAT?");
    case "more_than_ordered": return o && mail(`${cap(yours)}: order ${o.po_no}`, nl ? `${cap(yours)} vraagt ${asks}. Wij bestelden onder nummer ${o.po_no} voor ${$(o.ordered)}${o.drawn > 0 ? `, en daarvan is ${$(o.drawn)} al gefactureerd` : ""}.` : `${cap(yours)} asks ${asks}. Our order ${o.po_no} was for ${$(o.ordered)}${o.drawn > 0 ? `, and ${$(o.drawn)} of it was invoiced already` : ""}.`, nl ? "Kunnen jullie uitleggen waar het verschil vandaan komt, of een verbeterde factuur sturen?" : "Could you explain the difference, or send a corrected invoice?", wait);
    case "other_amount": return !t || t.total === null ? null : mail(nl ? `${cap(yours)}: twee bedragen` : `${cap(yours)}: two amounts`, nl ? `Van ${yours} kregen wij twee versies: een voor ${$(t.total, t.currency)} en een voor ${asks}.` : `We have two versions of ${yours}: one for ${$(t.total, t.currency)} and one for ${asks}.`, nl ? "Welke klopt?" : "Which one is right?", wait);
    case "no_order_fits": case "which_order": return mail(nl ? `${cap(yours)}: bij welke bestelling?` : `${cap(yours)}: for which order?`, nl ? `Op ${yours} van ${asks} staat geen ordernummer van ons.` : `${cap(yours)} for ${asks} does not show our order number.`, nl ? "Bij welke bestelling hoort deze factuur?" : "Which order is it for?", wait);
    case "which_vat": return mail(nl ? `${cap(yours)}: welk bedrag is de btw?` : `${cap(yours)}: which amount is the VAT?`, nl ? `Op ${yours} van ${asks} is niet duidelijk welk bedrag de btw is.` : `${cap(yours)} for ${asks} does not show clearly which amount is the VAT.`, nl ? "Kunnen jullie dat zeggen, of een factuur sturen waar het op staat?" : "Could you tell us, or send an invoice that shows it?", wait);
    case "who_ordered": return mail(nl ? `Wie bestelde dit bij ${from}?` : `Who ordered this from ${from}?`, nl ? `We kregen ${it} van ${from} voor ${asks}. Er staat geen ordernummer op.` : `We got ${it} from ${from} for ${asks}. It shows no order number.`, nl ? "Weet jij wie dit bestelde, en onder welk nummer?" : "Do you know who ordered this, and under which number?");
    case "bought_twice": return t && (m.step === "ask_supplier"
      ? mail(nl ? `${cap(yours)}: een nieuwe factuur?` : `${cap(yours)}: a new invoice?`, nl ? `${cap(yours)} (${asks}) is voor ${near ? "bijna " : ""}hetzelfde bedrag als ${tno ? `factuur ${tno}` : "een eerdere factuur"}.` : `${cap(yours)} (${asks}) is for ${near ? "almost " : ""}the same amount as ${tno ? `invoice ${tno}` : "an earlier invoice"}.`, nl ? "Is dit een nieuwe bestelling, of dezelfde factuur nog een keer?" : "Is this a new order, or the same invoice again?", wait)
      : mail(nl ? `Twee keer besteld bij ${from}?` : `Ordered twice from ${from}?`, nl ? `We kregen ${it} van ${from} voor ${asks}. Eerder kregen we er al een voor ${near ? "bijna " : ""}hetzelfde bedrag.` : `We got ${it} from ${from} for ${asks}. We had one for ${near ? "almost " : ""}the same amount before.`, nl ? "Is dit een tweede bestelling?" : "Is this a second order?"));
    default: return null;
  }
}

/** What the one button does. Every id and amount in it is the ledger's; the route asks everything again. */
export function caseAct(m: CaseMade, g: CaseGround): CaseAct {
  if (m.step === "link_order" && g.order) return { do: "link", po_no: g.order.po_no };
  // What this invoice still lacks, and never more than is open on the order.
  if (m.step === "ask_receipt" && g.order) return { do: "receive", po_no: g.order.po_no, amount: fromCents(g.invoice.total - g.order.left) };
  if (m.step === "same_bill" && g.twin) return { do: "do_not_pay", of: g.twin.id, reason: `the same invoice as ${g.twin.id}` };
  return null;
}
