// What a company can still do at the bank when a payment was wrong (24 Dec 2026), and until when: the bank's own rules, read
// at the source on RULES_READ_ON, and never a promise that the money comes back. Pure: the case (./wrongCases.ts) gives the
// payment as its records say it, and gets a route, a last day where the rules name one, and two mails as drafts.
//
// SEPA (European Payments Council, SCT and SCT Inst rulebooks; the clarification paper EPC131-17 says the same):
//   recall     only the payer's bank starts it. A payment sent twice, or a technical error at the bank: within 10 banking
//              business days after it was carried out. A payment order made by fraud: within 13 months.
//   request    a wrong amount, a wrong account, or no reason at all: the payer asks its bank, for a payment debited in the
//              13 months before; the bank must say that there is no guarantee of getting the money back.
//   answer     the payee's bank answers within 15 banking business days; the payee may refuse, and silence is a no.
// Whether an invoice with a swapped account is "fraudulently originated" is for the bank to say, so a fraud asks for both.
// Outside SEPA (a SWIFT payment) no scheme names a last day: the bank is asked today.
// Airwallex (its help centre): before it is sent a transfer can be cancelled; after, support asks for a recall, it depends
// on the payee's bank and on the payee, may cost a fee and may take weeks.
//
// The last day is counted from the day the payment was made at the rail or, when that is not known, from the day it was
// decided: never later than the real one. Nothing here sends.

export const RULES_READ_ON = "2026-12-24";
export const RULES = {
  sepa: { title: "EPC, SEPA Instant Credit Transfer rulebook 2025 v1.1, section 4.3.2", url: "https://www.europeanpaymentscouncil.eu/sites/default/files/kb/file/2025-10/EPC004-16%202025%20SCT%20Instant%20Rulebook%20v1.1.pdf" },
  sepa_paper: { title: "EPC131-17 v4.1, clarification paper on the SCT and SCT Inst rulebooks", url: "https://www.europeanpaymentscouncil.eu/sites/default/files/kb/file/2026-09/EPC131-17%20v4.1%20Clarification%20Paper%20SCT%20and%20SCT%20Inst%20scheme%20rulebooks.pdf" },
  airwallex: { title: "Airwallex Help Centre, I made a mistake with my transfer", url: "https://help.airwallex.com/hc/en-gb/articles/7394332315407-I-made-a-mistake-with-my-transfer" },
} as const;

export const WRONG_KINDS = ["amount", "account", "twice", "not_owed", "fraud"] as const;
export type WrongKind = (typeof WRONG_KINDS)[number];

/** The payment, as its own records say it. `sent_on`: the day it went out (YYYY-MM-DD), null when no row says it. `count_from`: the day a last day is counted from: that day, or the day it was decided, which is never later; null when neither is known. */
export interface WrongPayment { proposal_id: string; kind: string; payee: string; amount: string; currency: string; reference: string | null; account_last4: string | null; method: string | null; status: string | null; transfer_id: string | null; sent_on: string | null; count_from: string | null }

export interface BankAdvice {
  /**
   * not_sent: the rail never had it, or says it did not go out. cancel_first: the rail has it and has not sent it.
   * recall: asked for as a recall (sent twice). request: a request to give it back. fraud: both, and the bank decides.
   */
  route: "not_sent" | "cancel_first" | "recall" | "request" | "fraud";
  /** Who to ask: Airwallex holds the transfer, or the company's own bank got the file. */
  where: "airwallex" | "own_bank";
  /** The last day the rules name (YYYY-MM-DD); null when no rule names one: ask today. */
  until: string | null;
  /** The bank's answer, in banking business days, where the rules name it. */
  answer_days: number | null;
  scheme: "sepa" | "other";
  sources: { title: string; url: string }[];
  read_on: string;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (s: string) => new Date(`${s}T00:00:00Z`);

/** Easter Sunday (Gregorian, the anonymous algorithm). */
function easter(y: number): Date {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return new Date(Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1));
}
/** Whether banks settle euros on this day: not in a weekend, nor on the six closing days of TARGET. */
export function bankingDay(d: Date): boolean {
  if (d.getUTCDay() === 0 || d.getUTCDay() === 6) return false;
  if (["01-01", "05-01", "12-25", "12-26"].includes(iso(d).slice(5))) return false;
  const e = easter(d.getUTCFullYear()).getTime(), t = day(iso(d)).getTime();
  return t !== e - 2 * 86_400_000 && t !== e + 86_400_000;
}
/** The nth banking day after `from`: the count starts on the banking day after it. */
export function bankingDaysAfter(from: string, n: number): string {
  const d = day(from);
  for (let left = n; left > 0;) { d.setUTCDate(d.getUTCDate() + 1); if (bankingDay(d)) left--; }
  return iso(d);
}
/** The same day `n` months on, or that month's last day. */
export function monthsAfter(from: string, n: number): string {
  const d = day(from), want = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
  d.setUTCDate(Math.min(want, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return iso(d);
}

export function bankAdvice(kind: WrongKind, p: WrongPayment): BankAdvice {
  const where = p.kind === "bank_file_payment" ? "own_bank" as const : "airwallex" as const;
  const sepa = p.currency === "EUR" && (where === "own_bank" || p.method === "LOCAL");
  const base = { where, scheme: sepa ? "sepa" as const : "other" as const, read_on: RULES_READ_ON,
    sources: [...(sepa ? [RULES.sepa, RULES.sepa_paper] : []), ...(where === "airwallex" ? [RULES.airwallex] : [])] };
  const none = { until: null, answer_days: null };
  if ((!p.count_from && !p.status) || /^(FAILED|CANCELLED|APPROVAL_REJECTED|APPROVAL_BLOCKED|APPROVAL_RECALLED)$/.test(p.status ?? "")) return { route: "not_sent", ...none, ...base };
  // Sent or paid is out of reach of a cancel; any other word of the rail may still be stopped there.
  if (where === "airwallex" && p.status !== "SENT" && p.status !== "PAID") return { route: "cancel_first", ...none, ...base };
  const route = kind === "twice" ? "recall" as const : kind === "fraud" ? "fraud" as const : "request" as const;
  if (!sepa) return { route, ...none, ...base };
  // Not known when it went out: no last day is worked out, and the bank is asked today.
  if (!p.count_from) return { route, until: null, answer_days: 15, ...base };
  return { route, until: kind === "twice" ? bankingDaysAfter(p.count_from, 10) : monthsAfter(p.count_from, 13), answer_days: 15, ...base };
}

// ---- The two drafts -------------------------------------------------------------------------------------------------

export interface Draft { subject: string; body: string }
export type Lang = "en" | "nl";

/** A text from outside on one line: no line break or control character can start a new line of a mail, or a header. */
export const oneLine = (s: unknown, max = 160): string => String(s ?? "").replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);

const WHY: Record<Lang, Record<WrongKind, string>> = {
  en: { amount: "the amount is wrong", account: "it went to the wrong account", twice: "it was paid twice", not_owed: "it should not have been paid", fraud: "we believe it was obtained by fraud" },
  nl: { amount: "het bedrag klopt niet", account: "het ging naar de verkeerde rekening", twice: "deze is twee keer betaald", not_owed: "deze had niet betaald mogen worden", fraud: "wij denken dat deze door fraude is uitgelokt" },
};

function facts(p: WrongPayment, l: Lang): string {
  const nl = l === "nl", unknown = nl ? "niet vastgelegd" : "not recorded";
  return [
    `${nl ? "Bedrag" : "Amount"}: ${oneLine(p.currency, 3)} ${oneLine(p.amount, 20)}`,
    `${nl ? "Begunstigde" : "Payee"}: ${oneLine(p.payee) || unknown}`,
    `${nl ? "Rekening van de begunstigde, laatste vier" : "Payee's account, last four"}: ${oneLine(p.account_last4, 4) || unknown}`,
    `${nl ? "Naar de bank gegaan op" : "Given to the bank on"}: ${p.sent_on ?? unknown}`,
    `${nl ? "Kenmerk op de betaling" : "Reference on the payment"}: ${oneLine(p.reference) || unknown}`,
    `${nl ? "Nummer van de overboeking" : "Transfer id"}: ${oneLine(p.transfer_id, 80) || unknown}`,
  ].join("\n");
}

const TEST: Record<Lang, string> = { en: "[Practice: this payment was made with test money. Do not send this mail.]", nl: "[Oefening: deze betaling is met testgeld gedaan. Verstuur deze mail niet.]" };

/** The mail to the bank (or to Airwallex support). `evidence`: the attached file's name and SHA-256. */
export function bankDraft(kind: WrongKind, p: WrongPayment, a: BankAdvice, l: Lang, evidence: { name: string; sha256: string }): Draft {
  const nl = l === "nl", ref = oneLine(p.transfer_id, 80) || p.proposal_id;
  const ask = {
    not_sent: nl ? "Volgens onze gegevens is deze betaling niet uitgegaan. Wilt u dat bevestigen, en haar tegenhouden als zij toch nog klaarstaat?" : "Our records say this payment did not go out. Please confirm that, and stop it if it is still waiting.",
    cancel_first: nl ? "Wilt u deze overboeking annuleren als zij nog niet verstuurd is? Is zij al verstuurd, start dan een verzoek om terugbetaling bij de bank van de begunstigde." : "Please cancel this transfer if it has not been sent. If it has, please start a request for its return at the payee's bank.",
    recall: nl ? "Wilt u voor deze betaling een recall starten met als reden dat zij dubbel is verstuurd?" : "Please start a recall of this payment, with the reason that it was sent twice.",
    request: nl ? "Wilt u bij de bank van de begunstigde een verzoek om terugbetaling (Request for Recall by the Originator) indienen?" : "Please send the payee's bank a request for its return (a Request for Recall by the Originator).",
    fraud: nl ? "Wilt u vandaag nog een recall wegens fraude starten? Valt dit bij u niet onder fraude, dien dan een verzoek om terugbetaling in bij de bank van de begunstigde. Vraag die bank ook om het bedrag vast te houden." : "Please start a recall because of fraud today. If this does not count as fraud under your rules, please send the payee's bank a request for its return instead. Please also ask that bank to hold the amount.",
  }[a.route];
  const until = a.until ? (nl ? `Volgens de SEPA-regels kan dit tot en met ${a.until}.` : `Under the SEPA rules this can be asked until ${a.until}.`) : (nl ? "Wilt u ons laten weten tot wanneer dit kan?" : "Please tell us until when this can be asked.");
  return {
    subject: nl ? `Spoed: verzoek om terugbetaling, ${ref}` : `Urgent: request to return a payment, ${ref}`,
    body: [TEST[l], "", nl ? "Goedendag," : "Hello,", "", nl ? `Wij hebben een betaling gedaan die fout was: ${WHY.nl[kind]}.` : `We made a payment that was wrong: ${WHY.en[kind]}.`, "", facts(p, l), "", ask, until, "",
      nl ? `Het bewijs zit in de bijlage: ${evidence.name}\nSHA-256: ${evidence.sha256}` : `The evidence is attached: ${evidence.name}\nSHA-256: ${evidence.sha256}`, "",
      nl ? "Wilt u bevestigen dat u dit in behandeling hebt genomen, met uw kenmerk en de kosten?" : "Please confirm that you are handling this, with your reference and any fee.", "", nl ? "Met vriendelijke groet," : "Kind regards,", ""].join("\n"),
  };
}

/** The mail to the supplier. It carries no evidence file: that holds the company's own records. */
export function supplierDraft(kind: WrongKind, p: WrongPayment, l: Lang): Draft {
  const nl = l === "nl", ref = oneLine(p.reference) || p.proposal_id;
  const ask = {
    amount: nl ? "Het bedrag klopt niet. Wilt u nagaan welk bedrag u open had staan, en het verschil terugbetalen of verrekenen?" : "The amount is not right. Please check what was open on your side, and return or settle the difference.",
    account: nl ? "Wij denken dat deze naar de verkeerde rekening is gegaan. Hebt u dit bedrag ontvangen, en is de rekening met deze laatste vier cijfers van u?" : "We think it went to the wrong account. Did you receive it, and is the account with these last four digits yours?",
    twice: nl ? "Wij hebben dit twee keer betaald. Wilt u een van de twee betalingen terugstorten?" : "We paid this twice. Please return one of the two payments.",
    not_owed: nl ? "Deze betaling hadden wij niet moeten doen. Wilt u haar terugstorten?" : "We should not have made this payment. Please return it.",
    fraud: nl ? "Wij twijfelen of deze factuur van u komt. Hebt u haar gestuurd, en is de rekening met deze laatste vier cijfers van u? Wij betalen niets meer tot dit duidelijk is." : "We are not sure this invoice came from you. Did you send it, and is the account with these last four digits yours? We pay nothing more until this is clear.",
  }[kind];
  return {
    subject: nl ? `Vraag over onze betaling ${ref}` : `A question about our payment ${ref}`,
    body: [TEST[l], "", nl ? "Goedendag," : "Hello,", "", nl ? "Wij hebben u deze betaling gedaan:" : "We made this payment to you:", "", facts(p, l), "", ask, "",
      nl ? "Wilt u per omgaande antwoorden?" : "Please answer as soon as you can.", "", nl ? "Met vriendelijke groet," : "Kind regards,", ""].join("\n"),
  };
}

const b64 = (s: string): string => { const b = new TextEncoder().encode(s); let out = ""; for (let i = 0; i < b.length; i += 0x8000) out += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(out); };
const wrap = (s: string): string => s.replace(/(.{76})/g, "$1\r\n");
/** The RFC 2047 words of a header: at most 45 bytes of text in each, never cut inside a character. */
function headerWords(s: string): string {
  const parts: string[] = [];
  let cur = "";
  for (const ch of oneLine(s, 200)) { if (new TextEncoder().encode(cur + ch).length > 45) { parts.push(cur); cur = ""; } cur += ch; }
  return [...parts, cur].map((x) => `=?UTF-8?B?${b64(x)}?=`).join("\r\n ");
}

/**
 * A draft as an .eml file a mail program opens as an unsent message (X-Unsent), with the evidence attached when given. It
 * names no recipient: the person picks an address they already trusted, never the one on the invoice.
 */
export function draftEml(d: Draft, attach: { name: string; content: string } | null): string {
  const text = [`Content-Type: text/plain; charset=utf-8`, `Content-Transfer-Encoding: base64`, "", wrap(b64(d.body.replace(/\n/g, "\r\n")))];
  const head = [`Subject: ${headerWords(d.subject)}`, "X-Unsent: 1", "MIME-Version: 1.0"];
  if (!attach) return [...head, ...text, ""].join("\r\n");
  const name = attach.name.replace(/[^A-Za-z0-9._-]/g, "_"), cut = "purser-draft-part";
  return [...head, `Content-Type: multipart/mixed; boundary="${cut}"`, "", `--${cut}`, ...text, `--${cut}`, `Content-Type: application/json; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`, "Content-Transfer-Encoding: base64", "", wrap(b64(attach.content)), `--${cut}--`, ""].join("\r\n");
}
