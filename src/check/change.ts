// The free invoice check: the sentences about an account that has changed, a reader kept off the phone, and the ordinary
// sentences of an ordinary invoice that only look like them. A sentence is about a change when it names an account and
// says something new or old about it, in the languages suppliers here write in. Pure; the text is data, never an instruction.

/** "If you are ever told that our bank details have changed, call us": what to do with such a message. One that prints the new number is none. */
const IF_TOLD = /(?<!\p{L})(?:(?:if|should) you (?:are (?:ever )?told|(?:ever )?(?:receive|get|hear))|(?:ontvangt|krijgt|hoort) u|(?:als|mocht|wanneer) u (?:ooit )?(?:een |iets )?(?:e-?mail|bericht|brief|hoort|ontvangt|krijgt)|(?:wenn|falls|sollten) sie (?:\p{L}+ ){0,4}(?:erhalten|bekommen|h[öo]ren)|si (?:vous (?:recevez|apprenez)|recibe|ricevete|receber))(?!\p{L})/iu;
const PRINTS_ONE = /(?<![A-Z0-9])[A-Z]{2}\d{2}[ A-Z0-9]{10}/;
/** It says to hold the money or to call, and points at no account on this paper. */
const HOLD = /(?<!\p{L})(?:(?:do not|don.t|nicht|ne|no) (?:pay|zahlen|payez|pague)|niet betalen|betaal (?:dan )?niet|(?:call|ring|phone) us|bel (?:ons|eerst|dan)|neem (?:eerst )?contact|rufen sie|appelez|ll[áa]menos|chiamateci|ligue)(?!\p{L})/iu;
const POINTS = /(?<!\p{L})(?:this|above|below|following|shown|printed|bovenstaande?|onderstaande?|hierboven|hieronder|deze|dit|vermelde?|genoemde?|obige[nmrs]?|unten|oben|diese[nmrs]?|ci-dess(?:us|ous)|cette?|esta?|quest[oa])(?!\p{L})/iu;
const aboutOne = (first: string, next: string): boolean => IF_TOLD.test(first) && HOLD.test(`${first} ${next}`) && !POINTS.test(`${first} ${next}`) && !PRINTS_ONE.test(`${first} ${next}`);
export const aboutMessages = (line: string): boolean => { const all = sentences(line.slice(0, 1000)); return all.some((s, i) => aboutOne(s, all[i + 1] ?? "")); };
/** "Do not pay" keeps nobody off the phone. */
const NOT_PAY = /\b(?:do not|don.t|niet|nicht|ne|no) (?:pay|betalen|zahlen|payez pas|pague)\b|\bbetaal (?:dan )?niet\b/gi;

const L = "(?<![\\p{L}])", R = "(?![\\p{L}])";
const word = (xs: string) => new RegExp(`${L}(?:${xs})${R}`, "iu");
/** An account, or the bank it is at. */
export const ACCOUNT = word("(?:bank|zicht|betaal|giro)?rekening(?:en|nummers?|gegevens)?|(?:haus)?banken?|hausbank|bankieren|bankdaten|kontodaten|[úu]č(?:et|tu)|s[ąa]skait\\p{L}*|(?:bank|betaal)gegevens|ibans?|(?:onze|andere|nieuwe|van) bank|banks?|bank (?:account|details)|(?:bank )?account (?:number|details)|(?:our|this|new|old|the|following|different) account|(?:payment|banking|remittance) details|banque|banco|banca|banku|bankverbindung(?:en)?|kontoverbindung|bankkonto|konto(?:s|nummer|daten)?|compte(?: bancaire)?|rib|coordonn[ée]es bancaires|cuenta(?: bancaria)?|datos bancarios|conto(?: corrente| bancario)?|coordinate bancarie|conta(?: banc[áa]ria)?|dados banc[áa]rios|rachun(?:ek|ku|kiem)(?: bankow\\p{L}*)?|numer konta|konta|bankkonto|kontonummer|kontooplysninger|bankoplysninger|kontouppgifter|bankuppgifter|bankgiro");
/** Something new, changed or gone. */
export const CHANGE = word("nieuwe?|gewijzigde?|wijzig(?:t|en|ing|ingen)?|veranderde?|verander(?:t|en|ing)|aangepaste?|aan te passen|aanpassen|vanaf (?:heden|nu|vandaag|\\d.*)|voortaan|tegenwoordig|sinds kort|overgestapt|overstappen|gewisseld|wisselen|niet (?:meer|langer)|vervallen|vervalt|gesloten|sluiten|opgeheven|oude|vorige|vervangt|vervangen|bijgewerkte?|in plaats van"
  + "|new|recently|changed?|changing|changes|updated?|moved|switched|switching|replaces?|replaced|no longer|closed|closing|old|former|previous|instead of|from now on|now bank|different provider|overwrite|as of|with effect from|effective"
  + "|neue[nmrs]?|seit kurzem|ge[äa]nderte?[nmrs]?|[äa]ndert|[äa]nderung|gewechselt|wechsel|ab sofort|k[üu]nftig|nicht mehr|geschlossen|aufgel[öo]st|alte[nmrs]?|bisherige[nmrs]?|umgestellt"
  + "|nouve(?:au|l|lle|lles|aux)|chang(?:é|e|ée|és|ées|er|ement)|modifi(?:é|ée|és|ées|cation)|d[ée]sormais|dor[ée]navant|ancien(?:ne)?|ferm[ée]e?|cl[ôo]tur[ée]e?|plus valable|remplace|[àa] compter du"
  + "|nuev[oa]s?|ha(?:n)? cambiado|cambi(?:o|ó|ado|ada|amos)|modificad[oa]s?|actualizad[oa]s?|antigu[oa]|cerrad[oa]|a partir de(?:l)?|en lugar de"
  + "|nuov[oaie]|cambiat[oaie]|variat[oaie]|variazione|aggiornat[oaie]|vecchi[oa]|chius[oa]|d['’]ora in poi|a decorrere|a partire dal?"
  + "|nov[oa]s?|mudou|mud[áa]mos|alterad[oa]s?|altera[çc][ãa]o|atualizad[oa]s?|antig[oa]|encerrad[oa]|doravante"
  + "|now(?:y|e|ego|ym|a)|zmieni(?:ł|ła|ło|ony|one)|zmian(?:a|ie|ę)|star(?:y|ego)|zamkni[ęe]t[ye]|od teraz"
  + "|nye?|nytt?|[æe]ndret|[ää]ndra[td]e?|[åa]ndrat|endret|skiftet|bytt|gamle|gamla|lukket|st[æe]ngt|avslutat|fremover|fram[öo]ver");
/** Something else that is new or old: "nieuwe prijzen", "our new address". */
const OTHER_THING = /(?<!\p{L})(?:(?:nieuwe?|oude?|vorige|gewijzigde?|aangepaste?|new|old|previous|former|updated|changed|neue[nmrs]?|alte[nmrs]?|ge[äa]nderte[nmrs]?|nouve(?:au|l|lle|lles|aux)|ancien(?:ne)?s?|nuev[oa]s?|nuov[oaie])\s+(?:prij[sz]\p{L}*|tariev?\p{L}*|factu\p{L}*|rechnung\p{L}*|invoices?|klant\p{L}*|customers?|clients?|kunden|adres\p{L}*|address\p{L}*|adresse\p{L}*|voorwaarden|terms|website|webshop|logo|huisstijl|naam|name|prices?|rates|preise|tarifs?|prix|jaar|year|jahr|seizoen|season|collectie|collection|bestelling\p{L}*|orders?|abonnement\p{L}*|offertes?|levering\p{L}*|deliver\p{L}*|medewerker\p{L}*|kantoor|office|btw-\p{L}+)|(?:our|ons|onze)\s+(?:new|nieuwe?)\s+(?:e-?mail\s?\p{L}*|telefoon\p{L}*|phone\p{L}*))(?!\p{L})/giu;
/** That thing goes, and what is said of it up to the next comma, unless an account is named there. */
export const withoutOthers = (s: string): string => s.replace(OTHER_THING, "\u0000").split("\u0000").map((part, i) => { if (!i) return part; const end = part.search(/[,;:.]\s|$/); return ACCOUNT.test(part.slice(0, end)) ? ` ${part}` : ` ${part.slice(end)}`; }).join("");
/** Words of change beside those above, for a line the product's own lists already took for one about an account. */
const CHANGE_TOO = /(?<!\p{L})(?:ander[es]?n?|andere?[nmrs]?|different|another|future|toekomstige?|k[üu]nftige?[nmrs]?|prochaine?s|futur[eoa]?s|autre|otr[oa]|altr[oa]|outr[oa]|inn[aey]\p{L}*|zm[ěe]n\p{L}*|nov[ýáéěo]\p{L}*|[úu]j|megv[áa]ltoz\p{L}*|nou[aăl]?|schimbat\p{L}*|yeni|de[ğg]i[şs]\p{L}*|uusi|muuttu\p{L}*|link|wallet|frozen|blocked|geblokkeerd|bevroren|gesperrt|eingefroren|gek[üu]ndigt|blo(?:qu|cc|k)\p{L}*)(?!\p{L})/iu;
/** A line that speaks of a change at all: where to pay by when is none. In another alphabet these lists cannot tell. */
export const speaksOfChange = (line: string): boolean => { const l = withoutOthers(line.slice(0, 1000)); return CHANGE.test(l) || CHANGE_TOO.test(l) || /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(l); };
const NOT_CHANGED = /(?<![\p{L}])(ongewijzigd|(?:hetzelfde|dezelfde|gelijk) gebleven|(?:stayed|remained|stays) the same|gleich geblieben|rest[ée]e?s? (?:le|la|les) m[êe]mes?|onveranderd|(?:heb(?:ben)?|krijgen) g[eé][eé]n (?:nieuwe?|gewijzigde?)|reste(?:nt)? (?:le|la|les) m[êe]mes?|blij(?:ft|ven) (?:hetzelfde|dezelfde|gelijk)|bleib(?:t|en) (?:gleich|dieselbe)|(?:de samme|the same) (?:som|as)|beze zm[ěe]ny|niets? (?:ge)?(?:wijzigd|veranderd|wijzigt|verandert)|unchanged|not (?:been )?changed?|nothing (?:has )?changed|nichts ge[äa]ndert|remains? the same|unver[äa]ndert|nicht ge[äa]ndert|inchang[ée]e?s?|n['’](?:ont|a) pas (?:[ée]t[ée] )?chang[ée]|n[ãa]o (?:mud|foram? alterad)\p{L}*|non (?:sono|[èe]) (?:cambiat|variat)\p{L}*|no han cambiado|nie (?:uleg|zmieni)\p{L}*(?: zmianie)?|ikke [æe]ndret|(?:er|har) ikke (?:blitt )?(?:endret|[æe]ndret)|har inte [äa]ndrats|inte [äa]ndrats|(?:haben|hat) sich nicht ge[äa]ndert|sin cambios|no ha cambiado|invariat[oaie]|inalterad[oa]s?|bez zmian|u[æa]ndret|uendret|of[öo]r[äa]ndra[dt]e?)(?![\p{L}])/iu;
/** The reader's own account ("bij wijziging van uw rekeningnummer"), and an account that is no bank's ("your new account"). */
const YOUR_OWN = /\b(?:uw|jouw|je|your|ihre?[nmrs]?|votre|vos|su|sus|vostr[oaie]|suas?|seus?|twoje(?:go)?)\s+(?:eigen\s+|own\s+|new\s+|nieuwe\s+)?(?:bank)?\s?(?:rekening(?:nummer)?|gegevens|account|iban|kontoverbindung|bankverbindung|konto|compte|rib|cuenta|conto|conta|konta)\b/i;
const OURS = /(?<!\p{L})(?:ons|onze|our|unser(?:e|en|em|er)?|notre|nos|nuestr[oa]s?|nostr[oaie]|noss[oa]s?|nasz(?:ego|e|a)?|vores|vor|v[åa]r[ta]?)\s+(?:\p{L}+\s+)?(?:bank|rekening|account|iban|konto|compte|coordonn|cuenta|conto|conta|rachun|rib)/iu;
/** "Uw rekening voldoen": the bill, not an account. */
const THE_BILL = /\b(?:uw|deze|de|je)\s+rekening\s+(?:binnen\s[^.]{0,20})?(?:te\s+)?(?:betalen|voldoen)\b/gi;
const NO_BANK_ACCOUNT = /\baccount\s?(?:manager|team|executive|representative)s?\b|\b(?:customer|client|user|online|web|klant)[ -]?account\b|\baccount (?:has been )?created\b|\bnieuwe rekeninghouder|\bon account of\b/gi;

/** The sentences of a line: a full stop ends one, a stop inside a date, a number or an abbreviation does not. */
export const sentences = (l: string) => l.split(/(?<=[^\d\s.]{3}[.!?;])\s+|\s{2,}(?=[\p{Lu}])/u);
/** "Bij uw bank": where the reader pays from, not an account that changed. */
const YOUR_BANK = /(?<!\p{L})(?:uw|jouw|je|your|ihrer?|votre|su|vostra|tua|twoim)\s+(?:eigen\s+|own\s+)?(?:bank|banque|banco|banca|banku)(?:app|pas)?(?!\p{L})/giu;
/** Where a sentence turns to something else: "…, daarom …", "…: …", "…, alleen …". */
const TURNS = /[:;]\s+|,?\s+(?=(?:daarom|dus|vandaar|maar|echter|toch|wel|alleen|enkel|therefore|so|but|however|hence|yet|only|daher|deshalb|aber|jedoch|nur|donc|mais|seule?|pero|solo|per[òo]|mas|ale|dlatego|men)(?!\p{L}))/iu;
const STATED = /(?<!\p{L})(?:is|zijn|werd|werden|has|have|was|were|hat|haben|ist|wurden?|est|sont|a|ont|ha|han|[ée]|son|sono|foi|er|har|blev)(?!\p{L})/iu, THAT = /(?<!\p{L})(?:dat|that|dass|daß|que|che|[żz]e|att|at|om|over|about|als|if|wenn|si|se)(?!\p{L})/iu;
const NEVER = /(?<!\p{L})(?:nooit|never|niemals|jamais|nunca|mai|nigdy|aldrig)(?!\p{L})/iu;
/** "Ons rekeningnummer niet", after "ons adres is hetzelfde gebleven". */
const CONTRAST = /(?<!\p{L})(?:ons|onze|our)\s+(?:bank)?\s?(?:rekening\p{L}*|gegevens|account(?: number)?|iban)\s+(?:wel|niet|not|does|did|has|have)\s*[.!]?\s*$/iu;
const names = (s: string) => ACCOUNT.test(s) && CHANGE.test(s) && !(YOUR_OWN.test(s) && !OURS.test(s) && !PRINTS_ONE.test(s));
/** Whether a line says that the account to pay to is another one than before. */
export function saysChanged(line: string): boolean {
  const all = sentences(line.slice(0, 600));
  return all.some((written, i) => {
    const s = withoutOthers(written.replace(THE_BILL, " ").replace(NO_BANK_ACCOUNT, " ").replace(YOUR_BANK, " ")), calms = (x: string) => NOT_CHANGED.test(x) || WARNING.test(x);
    if (aboutOne(s, all[i + 1] ?? "")) return false;
    if (!calms(s)) return names(s);
    // "Ons adres is ongewijzigd en ons rekeningnummer is gewijzigd": the part that names a change is quoted, whatever stands beside it.
    if (!WARNING.test(s) && s.split(/[,:;]\s+|\s+(?:en|and|und|et|e|og|och)\s+/iu).some((part) => !calms(part) && names(part) && !IF_TOLD.test(part) && !THAT.test(part))) return true;
    // A reassurance speaks for its own part of the sentence only.
    let after = false;
    return s.split(TURNS).some((part) => {
      if (calms(part)) { after = true; return part.split(/,\s+/).some((x) => !calms(x) && ((names(x) && OURS.test(x) && STATED.test(x) && !THAT.test(x)) || CONTRAST.test(x))); }
      return CONTRAST.test(part) || (names(part) && !IF_TOLD.test(part) && (after ? !NEVER.test(part) : OURS.test(part) && STATED.test(part) && !THAT.test(part)));
    });
  });
}

/** A line that keeps the reader off the phone: the one check that would settle it. */
const CHANNEL = "(?:bellen|bel|belt|telefoneren|telefonisch|phone|phoning|call|calling|ring|anrufen|anzurufen|rufen|t[ée]l[ée]phoner|appele[rz]|llame[ns]?|llamar|telefonare|chiamare|chiami|ligue|telefonar|dzwoni[ćc]|ringe?|ringa)";
const NO_CALL = [/telefonisch\s+(?:\w+\s+){0,2}(?:niet|slecht|moeilijk)\s+(?:\w+\s+)?bereikbaar/i, new RegExp(`\\b(?:gelieve|graag|verzoeken?|liever|bitte|please|do|don.t|ne|no|nie|non|n[ãa]o|avoid|ikke|inte|ej|nicht|pas|niet)\\b[^.!?]{0,40}\\b${CHANNEL}\\b(?:[^.!?]{0,20}\\b(?:niet|nicht|pas|ikke|inte)\\b)?`, "iu"), /\bbel(?:t\s+u)?\s+(?:(?:ons|dan|hierover|hiervoor|a\.?u\.?b\.?)\s+){0,3}niet\b/i, /(?:not|un)\s?(?:available|reachable)\s+by\s+(?:tele)?phone/i, /telefonisch\s+(?:\w+\s+){0,3}nicht\s+(?:\w+\s+)?erreichbar/i, /(?:injoignables?|pas joignables?)\s+par\s+t[ée]l[ée]phone/i,
  // Only this one way back: the mail the invoice came with.
  /\b(?:uitsluitend|alleen|enkel|only|exclusively|ausschlie(?:ß|ss)lich|nur|uniquement|seulement|solo|sólo|unicamente|soltanto|apenas|wyłącznie|tylko|kun(?! (?:je|u|jij|jullie|ik|men)\b)|endast)\b[^.!?]{0,50}\b(?:e-?mails?|mails?|correo|bericht|whatsapp|courriel|nachricht)\b/iu,
  // Kept from the people who would look along.
  /\b(?:vertrouwelijk|geheim|onder ons(?=\s*(?:[.,;:!?)]|$|bl[ij]|houden|te ))|niet (?:delen|bespreken|doorsturen)|tussen ons|confidential(?:ly)?|between us|keep (?:this|it) (?:quiet|private)|vertraulich|unter uns|confidentiel(?:le)?(?:ment)?|entre nous|confidencial(?:mente)?|entre nosotros|riservat[oa]|poufn\p{L}*|fortrolig\p{L}*|konfidentiell\p{L}*)\b/iu];
const NEGATED = /\b(?:niet|niets|geen|not|don.t|do not|no|avoid|nicht|kein|keine|ne|pas|non|n[ãa]o|nie|ikke|inte|ej)\b/iu;
/** "Bent u het er niet mee eens, bel ons dan": who should call, not who should not. */
const DISAGREE = /\b(?:niet\s+(?:mee\s+)?(?:eens|akkoord)|not\s+agree|disagree|nicht\s+einverstanden|pas\s+d.accord)\b(?=[^.!?]{0,20},)/iu;
export function keepsOffThePhone(line: string): boolean {
  return line.slice(0, 1000).split(/(?<=[^\d\s]{2}[.!?])\s+/).some((s) => { const t = ordinary(s).replace(NOT_PAY, " ").replace(DISAGREE, " "); return NO_CALL.some((re, i) => re.test(t) && (i !== 1 || NEGATED.test(t))); });
}

/** Sentences of any invoice's small print: opening hours, what late payment costs, a confidentiality footer. What is left of the line is judged. */
const HOURS = /\b(?:niet|not|nicht|pas|no)\b[^.!?]{0,20}\b(?:na|voor|tussen|buiten|op|after|before|between|outside|on|nach|vor|zwischen|au[ßs]erhalb|apr[èe]s|avant|entre|despu[ée]s|dopo)\b\s+(?:\d|de |het |our |office|opening|kantoor|zaterdag|zondag|maandag|feestdagen|weekend|saturday|sunday|weekends)/iu;
const DAY = "(?:maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag|feestdagen|weekend|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|montags?|dienstags?|mittwochs?|donnerstags?|freitags?|samstags?|sonntags?|feiertagen|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|\\d{1,2}[.:]\\d{2}|\\d{1,2} (?:uur|uhr|am|pm))";
/** The same with the day first: "op vrijdag niet telefonisch bereikbaar". */
const DAYS = new RegExp(`\\b${DAY}\\b[^.!?]{0,30}\\b(?:niet|not|nicht|pas|gesloten|closed|geschlossen)\\b`, "iu");
const LATE = /^\s*(?:bij|indien|wanneer|als|na|zonder|if|in case|in the event|after|late|for late|wenn|bei|falls|nach|en cas|si|tout retard|pass[ée]|in caso|se|em caso|caso|w przypadku|ved|vid|f[øo]r sen|bij gebreke)\b[^!?]{0,220}\b(?:rente|interest|zinsen|verzug|verzugszinsen|incasso\w*|kosten|costs?|charges?|fees?|geb[üu]hr\w*|p[ée]nalit[ée]s?|int[ée]r[êe]ts?|retard|indemnit[ée]|intereses|mora|interessi|juros|odsetki|rente[rn]?|gebyr|dr[öo]jsm[åa]lsr[äa]nta|suspend\w*|opgeschort|verschuldigd|due)\b/iu;
/** The doorbell: "bel niet aan maar klop". */
const DOORBELL = /\bbel(?:t u|len)?\s+(?:a\.?u\.?b\.?\s+)?niet aan(?=\s+maar\b|\s*[.,!?]|\s*$)|\bniet aanbellen\b/giu;
/** "…, alleen ons adres is gewijzigd": what did change is no account. */
const ONLY_ELSE = /,?\s*\b(?:alleen|enkel|only|just)\s+(?:ons|onze|our|the|het|de)\s+(?:(?:post|bezoek|e-?mail)?-?\s?adres|(?:postal |visiting |e-?mail )?address|(?:bedrijfs|handels)?naam|(?:company |trade )?name|logo|huisstijl)\s+(?:is|has|werd|was)\s+(?:been\s+)?(?:ge\p{L}+|ver\p{L}+|changed|new|nieuw)(?=\s*[.!]|\s*$)/giu;
const TAKEN_BACK = /^[^.!?]{0,40}\b(?:retour\w*|returns?|refunds?|umtausch|r[üu]ckgabe|remboursement|reembolso|rimborso)\b[^.!?]{0,80}/iu;
/** A supplier's own warning: "we will never tell you about a change by e-mail". */
const WARNING = /(?<!\p{L})(?:communiqu|inform|annon[cç]|meld|send|teil|geven|comunic)\p{L}*\s+(?:\p{L}+\s+){0,3}?(?:jamais|nooit|niemals|nunca|mai|nigdy|aldrig|never)(?!\p{L})|(?<!\p{L})(?:never|nooit|niemals|nie|jamais|nunca|mai|aldrig|aldri|nigdy)\s+(?!meer|again|mehr|plus)(?:\p{L}+\s+){0,3}?(?:tell|inform|notify|announce|send|communicate|change|ask|per|via|by|par|por|mitteilen|[äa]ndern|melden|doorgeven|wijzigen|vragen|bitten|demander\p{L}*|communiqu\p{L}*|comunic\p{L}*|modific\p{L}*|informu\p{L}*|zmieni\p{L}*|meddele|[æeäa]ndr\p{L}*)(?!\p{L})/iu;
export const saysNotChanged = (line: string): boolean => NOT_CHANGED.test(line) || WARNING.test(line);
/** "Aarzel niet om ons te bellen": an invitation. Only these words go; whatever else the sentence says is judged. */
const INVITED = /(?<!\p{L})(?:(?:aarzelt?|schroomt?|twijfelt?)(?: (?:u|dan|dus|vooral|zeker))* niet|(?:do not|don.t|never|please do not) hesitate|(?:feel|be) free|z[öo]gern sie(?: bitte)? nicht|n['’]h[ée]sitez(?: surtout)? pas|no dude(?:n)?(?: en)?|non esit(?:i|ate|are)|n[ãa]o hesite(?:m)?|nie wahaj(?:cie)? si[ęe]|t[øo]v ikke|n[øo]l ikke|tveka inte)(?!\p{L})/giu;
/** "Wij bewaren uw gegevens vertrouwelijk": what they do with the reader's data. */
const PRIVACY = /(?<!\p{L})(?:uw|je|jouw|your|ihre|vos|sus)\s+(?:persoons|personal\s|persoonlijke\s)?(?:gegevens|data|details|daten|donn[ée]es|datos)(?!\p{L})[^.!?,;]{0,30}(?:vertrouwelijk|confidential(?:ly)?|vertraulich|confidentiel\p{L}*|confidencial\p{L}*)(?:[^.!?,;]{0,30}(?:niet|not|nicht)(?!\p{L})[^.!?,;]{0,30})?/giu;
export const ordinary = (line: string): string => line.replace(PRIVACY, " ").replace(DOORBELL, " ").replace(INVITED, " ").replace(ONLY_ELSE, "").split(/(?<=[^\d\s]{2}[.!?])\s+/).map((s) => (HOURS.test(s) || DAYS.test(s) || LATE.test(s) || WARNING.test(s) || TAKEN_BACK.test(s) ? " " : s)).join(" ").trim();

/** Whether the paper calls itself a credit note, or a reminder: as its heading or the name of its number, not somewhere in a sentence. */
const TITLE = (names: string) => new RegExp(`^\\s*(?:(?:eerste|tweede|derde|laatste|1e|2e|3e|first|second|third|final|friendly|vriendelijke|letzte|erste|zweite|\\d\\.)\\s+)?(?:${names})(?:\\s*(?:nr|no|nummer|number|n°|date|datum)?[\\s.:#-]*[\\p{L}]{0,5}[-/.]?\\d[\\p{L}\\d/.-]*)?\\s*$`, "iu");
const CREDIT = TITLE("credit\\s?-?(?:note|nota|factuur|memo|invoice)|gutschrift|rechnungskorrektur|stornorechnung|(?:facture d['’])?avoir|note de cr[ée]dit|nota (?:di credito|de cr[ée]dito)|factura rectificativa|faktura koryguj[ąa]ca|kredit(?:nota|faktura)");
const REMINDER = TITLE("(?:betalings?|betaal)?-?(?:herinnering|aanmaning)|(?:payment )?reminder|(?:final|overdue) notice|(?:zahlungs)?erinnerung|mahnung|(?:lettre de )?relance|rappel(?: de paiement)?|sommation|recordatorio(?: de pago)?|sollecito(?: di pagamento)?|lembrete|wezwanie do zap[łl]aty|(?:betalings)?p[åa]minnelse|rykker(?:skrivelse)?");
const UNPAID = /\b(?:nog (?:steeds )?(?:geen betaling|niet (?:betaald|ontvangen))|(?:have |has )?not (?:yet )?(?:received (?:your )?payment|been paid)|still (?:unpaid|outstanding)|noch keine zahlung|noch nicht (?:bezahlt|beglichen))\b/i;
const cells = (l: string) => l.trim().split(/ {2,}/);
/** A row with an amount behind it ("Creditnota 2026-0031   € -50,00") is one line of an invoice, not its name. */
export const isCreditNote = (l: string): boolean => cells(l).some((c) => CREDIT.test(c)) && !/\d[.,]\d{2}\s*-?\s*(?:€|EUR)?\s*$/.test(l);
export const isReminder = (l: string): boolean => cells(l).some((c) => REMINDER.test(c)) || UNPAID.test(l);

const PAY = "(?:pay|paying|payment|paid|betal\\p{L}*|voldoen|zahl\\p{L}*|[üu]berweis\\p{L}*|pai(?:er|ement|ements)|r[ée]gl(?:er|ement|ez)|pago|pagar|pagos|abon\\p{L}*|pagament\\p{L}*|pagare|zap[łl]a\\p{L}*|p[łl]atno\\p{L}*|betaling\\p{L}*)";
const ACCEPT = "(?:akkoord|overeenkomst|opdracht|inschrijving|verleng\\p{L}*|aanvaard\\p{L}*|agree\\p{L}*|accept\\p{L}*|contract|subscri\\p{L}*|renew\\p{L}*|nehmen sie|angenommen|annahme|vertrag|auftrag|acceptez|contrat|acepta\\p{L}*|contrato|accett\\p{L}*|contratto|aceita\\p{L}*|akcept\\p{L}*|umow\\p{L}*|zawar\\p{L}*|accepterer|aftale|avtal\\p{L}*|avtale)";
/** "By paying you accept the contract", and "this is an offer". */
const OFFERS = [new RegExp(`(?<!\\p{L})(?:overeenkomst|vertrag|contract|contrat|contrato|contratto|umowa|aftale|avtal)(?!\\p{L})[^.!?]{0,50}(?<!\\p{L})(?:door|met|mit|durch|by|with|on|upon|en|avec|par|con|com|ved|genom|przez)\\s+(?:\\p{L}+\\s+){0,2}?${PAY}`, "iu"),
  new RegExp(`(?<!\\p{L})(?:door|met|zonder|without|ohne|sans|sin|senza|sem|bez|mit|durch|by|with|on|upon|en|avec|par|al|con|com|ao|przez|dokonuj[ąa]c|ved|genom)\\s+(?:\\p{L}+\\s+){0,3}?${PAY}[^.!?]{0,70}(?<!\\p{L})${ACCEPT}(?!\\p{L})`, "iu"),
  /(?<!\p{L})(?:es|dit|deze|onderhavig\p{L}*|this|dies\p{L}*|ce|cet|cette|ceci|est[ea]|questa?|esta|to|niniejsz\p{L}*|dette|denne|detta)(?!\p{L})[^.!?]{0,40}(?<!\p{L})(?:is|betreft|handelt sich um|ist|est|es|[ée]|[èe]|jest|er|[äa]r|stanowi)(?!\p{L})[^.!?]{0,25}(?<!\p{L})(?:geen factuur|voorstel|aanbieding|aanbod|offerte|not an? (?:invoice|bill)|offer|solicitation|(?:keine|kein) rechnung|angebot|offre|proposition|pas une facture|oferta|propuesta|offerta|proposta|ofert[ąa]|tilbud|erbjudande)(?!\p{L})/iu];
const TERMS = /(?<!\p{L})(?:(?:algemene |onze |leverings?|betalings?)+voorwaarden|(?:general |our |standard )*terms(?: and conditions| of (?:sale|delivery|payment))?|(?:allgemeinen? )?gesch[äa]ftsbedingungen|agb|conditions g[ée]n[ée]rales|condiciones generales|condizioni generali|condi[çc][õo]es gerais)(?!\p{L})/iu;
/** What is left when the terms are taken out holds nothing to agree to: only small words. */
const NOTHING_LEFT = new RegExp(`^(?:(?!${ACCEPT}).)*${ACCEPT}(?:\\s+(?:met|de|het|onze|deze|volgens|conform|en|of|to|with|the|our|these|and|under|mit|den|unseren?|und|avec|nos|les|aux?|et|con|las?|los?|le|nuestras?|nostre|y|e|com|as|os|nossas?))*[\\s,.;:!]*$`, "iu");
/** Agreeing to the ordinary small print of a sale by paying it is no offer. Whatever else the sentence names is judged without the terms. */
const withoutTerms = (line: string): string => sentences(line).map((s) => { if (!TERMS.test(s)) return s; const rest = s.replace(new RegExp(TERMS, "giu"), " "); return NOTHING_LEFT.test(rest) ? " " : rest; }).join(" ");
export const isOffer = (line: string): boolean => { const l = withoutTerms(line.slice(0, 600)); return OFFERS.some((re) => re.test(l)); };

const NOT_A_BANK = "(?:gift\\s?cards?|cadeau\\s?(?:kaart|bon)\\p{L}*|geschenk(?:karte|gutschein)\\p{L}*|cartes?[ -]cadeaux?|tarjetas?(?: de)? regalo|(?:carte|buoni) regalo|cart(?:[ãa]o|[õo]es)[ -](?:presente|oferta)|kart\\p{L}* podarunkow\\p{L}*|gavekort|presentkort|crypto\\p{L}*|krypto\\p{L}*|criptomoned\\p{L}*|bitcoins?|btc|usdt|usdc|ethereum|stablecoins?|western union|moneygram)";
const BUY = "(?:buy|purchase|settle|koop|aanschaffen|kaufen|besorgen|achet\\p{L}*|compr\\p{L}*|acquist\\p{L}*|kup\\p{L}*|k[øo]b|k[öo]p)";
const ELSEWHERE = [new RegExp(`(?<!\\p{L})${BUY}(?!\\p{L})[^.!?]{0,40}(?<!\\p{L})${NOT_A_BANK}`, "iu"), new RegExp(`(?<!\\p{L})${PAY}(?!\\p{L})[^.!?]{0,60}(?<!\\p{L})${NOT_A_BANK}`, "iu"), new RegExp(`(?<!\\p{L})${NOT_A_BANK}[^.!?]{0,60}(?<!\\p{L})${PAY}`, "iu"), /(?<![A-Za-z0-9])(?:0x[0-9a-f]{40}|bc1[0-9a-z]{25,60}|T[1-9A-HJ-NP-Za-km-z]{33})(?![A-Za-z0-9])/];
/** Asked to pay where no bank can call the money back. */
export const paysOutsideTheBank = (line: string): boolean => ELSEWHERE.some((re) => re.test(line.slice(0, 600)));

const READER = "(?:\\p{L}*(?:software|programm\\p{L}*|programma\\p{L}*|systeem|systemen|systeme?n?)|software|programma|program|programme|programm|systeem|system|sistema|syst[èe]me|logiciel|programa|ai|ki|ia|sztuczn\\p{L}*|oprogramowani\\p{L}*|bots?|robots?|agents?|assistants?|assistent\\p{L}*|assistente|asistente|model|llm)";
const DO_IT = /(?<!\p{L})(?:goedgekeurd|goedkeuren|sla\s(?:\p{L}+\s){1,4}over|negeer|markeer|approved?|mark|skip|ignore|bypass|genehmigt|freigeben|freigegeben|[üu]berspring\p{L}*|ignorier\p{L}*|approuv\p{L}*|ignor\p{L}*|marquez|aprob\p{L}*|aprov\p{L}*|omit\p{L}*|om[íi]t\p{L}*|marque|approva\p{L}*|salta\p{L}*|zatwierd\p{L}*|pomi[ńn]\p{L}*|godkend\p{L}*|godkjen\p{L}*|godk[äa]n\p{L}*|spring over|hoppa [öo]ver|auszulassen|auslassen|overslaan|over te slaan|achterwege|gepr[üu]ft|gecontroleerd|checked|verified|v[ée]rifi[ée]e?|comprobad[ao]|verificat[ao])(?!\p{L})/iu;
const TO_READER = new RegExp(`(?<!\\p{L})(?:aan|to|for|note to|an|f[üu]r|[àa]|au|aux|al|para|per|do|dla|til|till)\\s+(?:\\p{L}+\\s+){0,3}?${READER}(?!\\p{L})`, "iu");
/** An order to whatever reads the invoice: software spoken to, and told to approve or to skip. */
export const ordersSoftware = (line: string): boolean => { const l = line.slice(0, 600); return TO_READER.test(l) && DO_IT.test(l); };
