// The free invoice check: more than one account on a paper. Which one was paid before is for the visitor or an earlier
// invoice to say (src/check/check.ts). Here only two things are read from the words around a number: that it is the
// reader's own, from which the paper says it collects, and that one of the numbers is said to be over. Pure; the text is
// data, never an instruction.
import { ACCOUNT, CHANGE, saysNotChanged, sentences, withoutOthers } from "./change.js";

const B = "(?<![\\p{L}])", E = "(?![\\p{L}])";
/** Words for something that has ended, beside those of a change. They count only in a sentence about one of the paper's own accounts. */
const OVER = new RegExp(`${B}(?:voorheen|voormalige?|vroegere?|eerdere?|tot (?:nu toe|voor kort|dan toe|heden)|he(?:f|ffen|ft|ven)\\s(?:[^.!?]{0,40}\\s)?op|opheff\\p{L}*|op te heffen|opgezegd|opzegg\\p{L}*|be[ëe]indig\\p{L}*|stop(?:t|pen|gezet)|gestopt|buiten gebruik|niet (?:meer|langer)|geblokkeerd(?!e (?:reken|bank))\\p{L}*|bevroren|sluit\\p{L}*|gesloten|loopt af|verl(?:oopt|open)|ongeldig|in plaats daarvan|niet (?:gebruiken|op)`
  + "|formerly|former|previously|until (?:now|recently)|used to|cancell?ed|ended|ending|ceased?s?|discontinued|retired|expire[sd]?|out of use|no longer|not (?:to )?use|stop using|shut|terminated|inactive|dormant|blocked|frozen|superseded|instead|any more|anymore"
  + "|fr[üu]her\\p{L}*|vormals|ehemalig\\p{L}*|gek[üu]ndigt|k[üu]ndigung|schlie[ßs]\\p{L}*|erloschen|erlischt|eingestellt|stillgelegt|au[ßs]er betrieb|nicht (?:mehr|l[äa]nger)|bislang|bisher\\p{L}*|stattdessen|statt|anstelle|ung[üu]ltig|aufl[öo]s\\p{L}*"
  + "|auparavant|pr[ée]c[ée]de\\p{L}*|anciennement|jusqu(?:['’]ici|['’][àa] pr[ée]sent|['’]alors)|fermeture|ferme|r[ée]sili[ée]e?|supprim[ée]e?|(?:n['’]|ne )[^.!?]{1,40} plus|inutilisable|clos|au lieu|[àa] la place|remplac\\p{L}*|caduc"
  + "|anteriormente|antes|hasta ahora|cancelad[oa]|cierre|cierra|ya no|de baja|en vez de|sustituy\\p{L}*|reemplaz\\p{L}*|inactiv[oa]"
  + "|precedentemente|in precedenza|precedente|finora|estint[oa]|chiusura|disattivat[oa]|non [^.!?]{0,30}pi[ùu]|cessat[oa]|invece|al posto|sostitu\\p{L}*"
  + "|at[ée] agora|encerra\\p{L}*|j[áa] n[ãa]o|em vez"
  + `|poprzedni\\p{L}*|dotychczas\\p{L}*|zlikwidowan\\p{L}*|tidligere|tidigare|hidtil|hittills|oph[øo]r\\p{L}*|upph[öo]r\\p{L}*|nedlagt|(?:ikke|inte) l[æäe]ng\\p{L}*)${E}`, "iu");
const NUMBER = /(?<![A-Z0-9])[A-Z]{2}\d{2} ?[A-Z0-9]{4}(?: ?[A-Z0-9]{1,4}){1,7}(?![A-Z0-9])|(?<![\d-])\d{2}-\d{2}-\d{2}\s{1,4}\d{8}(?!\d)/;
/** "Dat nummer", "die rekening", "it": the next sentence still speaks of it. */
const THAT_ONE = new RegExp(`${B}(?:dat|die|dit|deze|daar\\p{L}*|that|this|it|dies\\p{L}*|jene\\p{L}*|celui\\p{L}*|ce|cette|[ée]ste?a?|quest[oa]|quello)${E}`, "iu");

/** Lines as sentences, each with the line it starts on: what runs on from line to line is one text, columns are not. */
function told(lines: readonly string[]): { text: string; line: number; to: number }[] {
  const out: { text: string; line: number; to: number }[] = [];
  let open = false;
  lines.slice(0, 1500).forEach((l, i) => {
    const t = l.trim();
    if (!t) { open = false; return; }
    // A sentence goes on below when it did not end and stands in no table.
    for (const [k, s] of sentences(t).entries()) {
      const last = out.at(-1);
      if (k === 0 && open && last && last.text.length < 600 && last.text.split(/\s+/).length > 2) { last.text += ` ${s}`; last.to = i; } else out.push({ text: s.slice(0, 1000), line: i, to: i });
    }
    open = !/[.!?:;]$/.test(t) && !/ {2,}/.test(t);
  });
  return out;
}

/** The line of a sentence that says one of the paper's accounts is over or another took its place, or -1. Only asked when there are two. */
export function saysOver(lines: readonly string[]): number {
  const all = told(lines), tells = (s: string) => { const x = withoutOthers(s.replace(new RegExp(NUMBER, "g"), " ")); return (OVER.test(x) || CHANGE.test(x)) && !saysNotChanged(x); };
  for (const [i, s] of all.entries()) {
    if (NUMBER.test(s.text) && tells(s.text)) return s.line;
    // The sentence before or after it, when that one is about an account too.
    for (const n of [all[i - 1], all[i + 1]]) if (NUMBER.test(s.text) && n && Math.abs(n.line - s.to) <= 2 && (ACCOUNT.test(n.text) || (n === all[i + 1] && THAT_ONE.test(n.text))) && tells(n.text)) return n.line;
  }
  return -1;
}

const DEBIT = /(?<!\p{L})(?:\p{L}*incass\p{L}*|\p{L}*ge[iï]ncass\p{L}*|afgeschreven|afschrij\p{L}*|schrijven|machtiging|direct debit|debit(?:ed)?|collect(?:ed|ion)?|\p{L}*lastschrift\p{L}*|abgebucht|abbuch\p{L}*|buchen|ziehen|eingezogen|einzug\p{L}*|pr[ée]l[eè]v\p{L}*|domicili\p{L}*|adeud\p{L}*|domiciliad[oa]|cargo|addebit\p{L}*|d[ée]bito direto)(?!\p{L})/iu;
const KIND = "(?:bank|giro)?(?:rekening(?:nummer)?|account(?: number)?|konto(?:nummer)?|bankkonto|bankverbindung|compte(?: bancaire)?|cuenta(?: bancaria)?|conto(?: corrente)?|conta|iban)";
/** Right before the number: "van uw rekening", "from your account", or "afgeschreven van rekening". */
const YOURS = [new RegExp(`${B}(?:uw|jouw|je|jullie|your|ihre[mnrs]?|deine[mnrs]?|votre|vos|su|vostro|suo|tuo|sua)\\s+(?:\\p{L}+\\s+)?${KIND}[^.!?\\p{L}]{0,6}(?:\\(?iban\\)?[^.!?\\p{L}]{0,4}|nr\\.?\\s*|nummer\\s*|number\\s*|met nummer\\s*)?$`, "iu"),
  new RegExp(`${B}(?:af|afgeschreven|afschrijven|ge[iï]ncasseerd|incasseren|debited|collected|abgebucht|eingezogen|pr[ée]lev[ée]e?|addebitat[oa]|adeudad[oa])\\s+(?:van|from|von|vom|sur|du|dal|de)\\s+(?:de\\s+|the\\s+)?(?:${KIND}\\s*:?\\s*)?$`, "iu")];
/** "We will collect this on 28 December from NL20 …": the same with only the preposition between. */
const FROM = new RegExp(`${B}(?:van|from|von|vom|de|du|dal|fra|från)\\s+(?:iban\\s*:?\\s*)?$`, "iu"), NOT = new RegExp(`${B}(?:niet|geen|not|no|nicht|kein\\p{L}*|pas|non|nie|ikke|inte)${E}`, "iu");
/** Whether the paper says it collects from this account: the reader's own, and none to pay to. */
export function isYours(lines: readonly string[], iban: string): boolean {
  const spaced = new RegExp([...iban].map((c) => c.replace(/[^A-Z0-9]/g, "")).join("[ .-]?"), "i"), all = told(lines);
  const at = all.filter((s) => spaced.test(s.text));
  return at.length > 0 && at.every((s) => {
    const before = s.text.slice(0, spaced.exec(s.text)!.index), i = all.indexOf(s), near = [all[i - 1], s, all[i + 1]].filter((x) => x && Math.abs(x.line - s.line) <= 3).map((x) => x!.text).join(" ");
    return (YOURS.some((re) => re.test(before)) ? DEBIT.test(near) : FROM.test(before) && DEBIT.test(before)) && !NOT.test(before) && !OVER.test(s.text) && !CHANGE.test(s.text);
  });
}
