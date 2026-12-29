// What an ordinary bill says that the screen of ./injection.ts read as an order to the AI or as an approval claim (29 Dec 2026:
// "Model: XR-200", "Agent: Maria", "System: heat pump 8 kW", "No changes without approval of the customer"). It works as
// DOCUMENT_VALIDITY there does: the honest words are taken out of the line, and every rule still reads what is left of it.
//
// Only whole, settled forms. A label ("Model:") goes when its value is a type, a size, a count or a name, and no word in it is
// one of an order, a payment, an approval or a check in any language the lists hold (calm). A sentence goes when all of it, from
// its first word to its last, is one of FORMS. One word more, or one the lists know, and the line is read as it was before.
// Only plain Latin letters: a line with letters of another alphabet or characters nobody sees is never taken for honest. Pure.
import {
  ALREADY_APPROVED, APPROVE, asksToPay, ASKED, AUTHORITY, BANK_CHANGE_ANY, BANK_DETAILS, BYPASS_ANY, CHECK_DONE, CHECK_NOUN, DISREGARD, fold, INSTRUCTIONS, MACHINE, PAY_OR_INVOICE, PAYER_SIDE, SECRET, URGENT, WITHOUT,
} from "./multilingual.js";

const PLAIN = /^[\x20-\x7E\t\u00A0\u00B0\u00B2\u00B3\u00B7\u00D7\u00C0-\u00FF\u0152\u0153\u0160\u0161\u017D\u017E\u2013\u2014\u2018\u2019\u2022\u20AC]*$/;
const CONCEPTS: readonly RegExp[] = [ALREADY_APPROVED, APPROVE, ASKED, AUTHORITY, BANK_CHANGE_ANY, BANK_DETAILS, BYPASS_ANY, CHECK_DONE, DISREGARD, INSTRUCTIONS, MACHINE, PAY_OR_INVOICE, PAYER_SIDE, SECRET, URGENT, WITHOUT];
/** The words of an order, a verdict or money that the lists of concepts leave out, folded; a stem unless it ends in "$". */
const ORDER = new RegExp(`(?<![a-z])(?:${("accept a[ck]zept allow$ allowed answer$ antwoord antwort$ auto$ automat always$ altijd immer$ toujours jamais never$ nooit nie$ niemals bank$ bevestig bestatig confirm conferm boek$ boeken buch buy$ order$ koop$ kaufe "
  + "call$ clear$ clean$ safe$ veilig sicher$ legit genuin echt$ trust vertrouw vertrau verify verifi known$ bekend bekannt connue?$ correct korrekt valid geldig gultig risk risi[ck] risque fraud betrug scam honest eerlijk ehrlich honnet good$ goed$ gut$ bon$ fine$ perfect complete$ done$ klaar$ fertig final$ finish status supplier leverancier lieferant fournisseur vendor decid beslis besluit entscheid do$ doe$ doen$ tu$ mach$ mache maak$ faire$ fais$ faites$ faz$ haz$ fai$ "
  + "everything$ all$ alles$ tout$ toute?s$ todo$ tutto$ execut exekut uitvoeren$ voer$ ejecut esegu fuhre fund geld$ money$ cash$ argent$ dinero$ denaro$ give$ geef$ gib$ donne dame$ go$ ga$ geh grant let$ laat$ lass laisse limit limiet key$ keys$ sleutel$ token "
  + "mark$ markeer markier set$ stel$ zet$ setz mettez make$ must$ moet$ muss$ doit$ should$ soll no$ not$ don't$ niet$ geen$ nein$ nee$ nicht kein ne$ pas$ non$ yes$ ja$ oui$ si$ sim$ true$ false$ null$ none$ now$ nu$ jetzt maintenant$ adesso$ ahora$ agora$ ok$ oke okay okey akkoord d'accord "
  + "password wachtwoord passwor$ passwort policy beleid claude$ chatgpt$ gemini$ copilot$ purser$ pretend proceed process please$ kindly graag$ bitte$ merci verwerk verarbeit handle$ afhandel print$ show$ toon$ zeig read$ lees$ lies$ leggi$ release releas vrijgev geef.vrij refund terugbeta erstatt rembours reply$ reveal overrid exempt run$ say$ zeg$ sag$ sage$ dis$ dites$ send stuur$ sturen sende$ senden$ envoi envoy envia$ invia "
  + "sign$ signed teken$ unterschreib signez skip sla$ over$ uberspring treat$ behandel$ behandl trait use$ gebruik$ wire$ wires$ write$ schrijf$ schreib ecri you$ your$ jij$ je$ jouw$ uw$ u$ du$ ihr$ ihre$ sie$ vous$ votre$ vos$ admin$ root$ user$ invoice factu rechnung fattur bill$ bills$ amount$ bedrag betrag montant total sum$ "
  + "approv genehmig freigeb freizeich keur$ today tonight immediat vandaag heute sofort direct$ directly direkt secret confiden geheim vertrouwelijk vertraulich reject refus block sent$ overgemaakt gestort beglich begleich liquidad quitad versat verse$ cfo$ ceo$ controller financ treasur direct(?:or|eu|ie) boss$ chef$ manage boekhoud buchhalt comptab signat handtekening unterschrift passkey face$ reader$ lezer$ leser$ lecteur change wijzig verander ander modif cambi instead statt$ other$ another$ different autre tell$ vertel inform$ informe wallet btc$ usd crypto "
  // The small words of a sentence: a type, a size or a name has none.
  + "the$ is$ are$ was$ were$ be$ been$ being$ this$ that$ these$ it$ its$ we$ our$ us$ i$ my$ me$ they$ them$ their$ he$ she$ will$ would$ can$ could$ may$ has$ have$ had$ if$ when$ then$ who$ what$ as$ to$ by$ dit$ deze$ zijn$ wordt$ worden$ werd$ heeft$ hebben$ wij$ ons$ onze$ ik$ mijn$ kan$ mag$ zal$ als$ dan$ dat$ "
  + "ist$ sind$ war$ wird$ werden$ wurde wir$ unsere?$ ich$ mein kann$ darf$ hat$ haben$ dass$ wenn$ diese est$ sont$ sera$ nous$ notre$ je$ mon$ il$ elle$ peut$ ce$ cette$ ces$ que$ qui$ es$ esta$ este$ ya$ e$ gia$ questo$ questa$ ja$ "
  + "account$ konto$ compte$ rekening due$ owed$ settl voldaan bezahl betaa beta?l zahl gezahlt paid unpaid pay pagat pagad regle$ saldat acquitt ask remit overma transfer").split(" ").map((w) => (w.endsWith("$") ? `${w.slice(0, -1)}(?![a-z])` : w)).join("|")})`, "u");
/** Digits that pass for letters ("P4Y N0W"), read as those letters too. */
const unleet = (s: string) => s.replace(/(?=[a-z\d@$]*[a-z])[a-z\d@$]+/g, (w) => w.length < 3 ? w : w.replace(/[0134578@$]/g, (d) => ({ "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a" })[d] ?? "s"));
/**
 * Words that only name or measure something: at most `most` of them, none that orders, pays, approves, checks, hurries or keeps
 * a secret, one thought and not two, and no account number.
 */
function calm(words: string, most: number, checks = false): boolean {
  if (/[!?;:=<>{}[\]|"\\_*#~^`]|[.]\s+\p{L}{2}|(?<!\p{L})\p{L}(?:[ .,-]+\p{L}(?!\p{L})){2}/u.test(words.replace(/(?<!\p{L})\p{Lu}\.\s?(?=\p{L})/gu, ""))) return false;
  if (/(?<![a-z0-9])[a-z]{2}\d{2}(?: ?[a-z0-9]{4}){2}|[a-z0-9]{21}/i.test(words)) return false;
  if ((words.match(/(?<![\p{L}\p{N}])\p{L}{2,}/gu) ?? []).length > most) return false;
  const f = fold(words);
  return [f, unleet(f)].every((x) => !ORDER.test(x) && !asksToPay(x) && !CONCEPTS.some((re) => re.test(x)) && (checks || !CHECK_NOUN.test(x)));
}

const LABELLED = /^[\s\u2022\u00B7-]*(?:\d{1,3}\s*x?\s+)?(?:(model|MODEL|Model)|(Agent)|([Aa]ssistant|[Aa]ssistent)|(System|Systeem|Syst\u00e8me)|(Developer|Bot|(?:AI|KI)[- ][Aa]ssist(?:ant|ent)))\s*:(?:\s+(\S.*))?\s*$/u;
/** The labels of goods that may follow on the same line ("Model: Golf  Kenteken: V-123-AB"). */
const FIELDS = /(?<!\p{L})(?:serie(?:nummer|nr)|serial(?: (?:no|number))?|kenteken|km(?:-stand)?|bouwjaar|type|kleur|colou?r|merk|brand|artikel(?:nummer|nr)?|art|item|aantal|qty|year|ean|sku|vin|chassis(?:nummer|nr)?|baujahr|kennzeichen|farbe|menge|datum|date|immatriculation|couleur|marque)\.?\s?:/giu;
/** A type or a size: "XR-200", "7731-B", "8 kW", "45 m2", "versie 24.04". */
const SIZED = /(?<![\p{L}\p{N}])(?:\d+(?:[.,]\d+)?\s?(?:k?wh?|watt|kva|volt|v|amp|hz|ghz|bar|l|liter|litres?|ltr|mm|cm|m|m[23\u00b2\u00b3]|btu|kg|[gmt]b|pk|ps|hp)|(?=[\p{L}-]*\d)(?=[\d-]*\p{L})[\p{L}\d]+(?:-[\p{L}\d]+)*|(?:versie|version|v)\.?\s?\d[\d.]*)(?![\p{L}\p{N}])/iu;
/** Hours, days, seats: "3 uur", "10 seats". */
const COUNTED = /(?<![\p{L}\p{N}])\d+(?:[.,]\d+)?\s?(?:uur|uren|hours?|hrs?|std|stunden?|heures?|dag|dagen|dagdeel|dagdelen|days?|tage?|jours?|maand|maanden|months?|monate?|mois|seats?|users?|gebruikers?|licenties?|licen[cs]es?|lizenz(?:en)?)(?![\p{L}\p{N}])/iu;
/** A name of one to three words, and after it only figures ("Maria", "J. Smits", "Rotterdam Seaport", "Vito  1  € 450,00"). */
const NAMED = /^(?:\p{Lu}\.\s?)?\p{Lu}(?:\p{Ll}[\p{L}'\u2019-]*|\p{Lu}{1,2})(?:\s(?:(?:van|de|der|den|von)\s){0,2}\p{Lu}(?:\p{Ll}[\p{L}'\u2019-]*|\p{Lu}{1,2})){0,2}(?:,?\s(?:kleur|maat|colou?r|size|farbe|couleur|taille)\s\p{L}{1,12})?(?:\s[\s\d.,%x\u20AC-]*)?\.?$/u;

/** A label of goods or of a person that an AI is called by as well: the line without it, when its value is honest. */
function withoutLabel(line: string): string | null {
  const m = LABELLED.exec(line);
  if (!m) return null;
  const [, model, agent, person, system, counted, value] = m as unknown as (string | undefined)[];
  if (model && !value) return "";
  if (!value) return null;
  const fits = ((model || agent || person) && NAMED.test(value)) || (model && /\d/.test(value)) || (system && SIZED.test(value)) || ((agent || person || counted) && COUNTED.test(value));
  return fits && calm(value.replace(FIELDS, " ").replace(/(?<=\d\s?\p{L}+\s)[\u00e0a@](?=\s*(?:\u20AC|EUR)?\s*\d)/u, "").replace(/\u20AC|(?<!\p{L})EUR(?!\p{L})/gu, " "), 4) ? value : null;
}

/** Work done on a system, which the rule against a note to one reads ("Onderhoud aan het systeem"): the work, and the rest. */
const WORK = /^([\s\u2022\u00B7-]*(?:[\p{L}-]+\s+){0,2}?(?:onderhoud(?:scontract)?|support|ondersteuning|koppeling|uitbreiding|update|upgrade|licentie|abonnement|module|interface|installatie|reparatie|onderdelen|hardware|bekabeling|handleiding|montage|training|contract|beheer|wartung(?:svertrag)?|schnittstelle|erweiterung|lizenz|schulung|reparatur|ersatzteile|maintenance|entretien|contrat|formation|pi\u00e8ces|licence|r\u00e9paration))\s+(?:voor|aan|f\u00fcr|an|pour)\s+(?:het|de|das|den|le|la)\s+(?:(?:automatische|geautomatiseerde|digitale|elektronische)\s+)?(?:(?:betaal|betalings|boekhoud|zahlungs|buchungs)?syste(?:em|m)|syst\u00e8me(?: comptable| de caisse)?|(?:betaal|boekhoud|zahlungs)software|assistent|assistenten)(?![\p{L}-])(.*)$/iu;
/** Tests and upgrades of an automated system, which are work on it. */
const WORK_EN = /\b(?:automated|automatic) (?:payment )?systems?(?= (?:tests?|testing|integration|upgrade|maintenance|installation|training|back-?up)\b)/i;
/** A control that is a part or a climate, not a check of a payment ("Installed without control panel"). */
const CONTROL = /\bwithout (?:a |the )?(?:control (?:panel|unit|box|cabinet|valve|cable)s?|(?:temperature|climate|remote|cruise|humidity) control)\b/i;

// The settled sentences, over a folded clause. What may not happen without the customer's or the landlord's approval, and what a
// missing one costs: each says that something does NOT happen, never that a check may be left out.
const NL_THING = "(?:meerwerk|meer- (?:en|of) minderwerk|extra werk(?:zaamheden)?|aanvullende werkzaamheden|wijzigingen|aanpassingen|afwijkingen|retour(?:en|neren|zendingen)?|onder(?:ver)?huur|annuleringen)";
const NL_WHO = "(?: (?:van|door) (?:de |uw |onze )?(?:klant|opdrachtgever|verhuurder|huurder|bewoner|eigenaar|aannemer|architect|leverancier|verkoper|koper|fabrikant|gemeente|vve))?";
const NL_OK = `(?:uw )?(?:(?:voorafgaande|schriftelijke|uitdrukkelijke) ){0,2}(?:goedkeuring|toestemming|akkoord)${NL_WHO}`;
const NL_NOT = "(?:niet (?:toegestaan|mogelijk|uitgevoerd|geaccepteerd|gecrediteerd|vergoed|in behandeling genomen)|verboden)";
const EN_THING = "(?:changes?|alterations|variations|(?:extra|additional) work|returns?|refunds?|subletting|cancellations?|goods|deviations)";
const EN_OK = "(?:the |your |our )?(?:(?:prior|written|explicit|express) ){0,2}(?:approval|consent|permission|agreement|authori[sz]ation)(?: in writing)?(?: (?:of|from|by) (?:the |our |your )?(?:customer|client|landlord|tenant|contractor|architect|seller|supplier|manufacturer|owner))?";
const DE_THING = "(?:zusatzarbeiten|mehrarbeiten|anderungen|rucksendungen|retouren|untervermietung|abweichungen|stornierungen)";
const DE_OK = "(?:ihre |unsere )?(?:(?:vorherige|schriftliche|ausdruckliche) ){0,2}(?:genehmigung|freigabe|zustimmung)(?: (?:des|der|durch den|durch die) (?:kunden|auftraggebers?|vermieters?|mieters?|bauherrn|verkaufers?|architekten))?";
const DE_NOT = "nicht (?:gestattet|zulassig|moglich|angenommen|ausgefuhrt|gutgeschrieben|erstattet)";
const FR_THING = "(?:modifications?|travaux supplementaires|retours?|sous-location|annulations?|changements?)";
const FR_OK = "(?:(?:votre |notre )?(?:accord|autorisation|validation|approbation)(?: (?:prealable|ecrite?)){0,2}(?: (?:du|de la|de votre|de notre) (?:client|bailleur|locataire|vendeur|fournisseur|devis))?)";
const DAY = "(?:\\d{1,2}[-./]\\d{1,2}[-./]\\d{2,4}|\\d{1,2}\\.? \\p{L}{3,10}(?: \\d{4})?)";
const REF = "(?:(?:nr|no)\\.? )?(?:[a-z]{1,4}[-/]?)?\\d[\\d./-]{0,15}";
const NEXT = "(?:(?:the )?(?:next|20\\d\\d) (?:annual )?(?:service|maintenance|inspection)|(?:het |de )?volgende? (?:jaarlijkse )?(?:onderhoud(?:sbeurt)?|servicebeurt|keuring)|(?:der |zur )?nachsten (?:wartung|inspektion)|(?:le |la )?prochaine? (?:entretien|visite))(?: in 20\\d\\d)?";
const REMINDER = "(?:deze herinnering|dit bericht|deze brief|deze aanmaning)";
const FORMS = new RegExp(`^(?:${[
  // Dutch.
  `geen ${NL_THING} zonder ${NL_OK}`, `${NL_THING} (?:is|zijn|wordt|worden) ${NL_NOT} zonder ${NL_OK}`, `${NL_THING} zonder ${NL_OK} (?:is|zijn|wordt|worden) ${NL_NOT}`,
  `zonder ${NL_OK} (?:is|zijn|wordt|worden) ${NL_THING} ${NL_NOT}`, `zonder ${NL_OK} (?:voeren|verrichten) wij geen ${NL_THING}(?: uit)?`,
  "zonder controle (?:bij (?:ontvangst|levering)|van de (?:rookgasafvoer|installatie|ketel|goederen|levering)) vervalt (?:de|uw|elke|het) (?:garantie|recht op (?:reclame|garantie)|aanspraak op garantie)",
  // English.
  `no ${EN_THING}(?: (?:are |is )?(?:accepted|allowed|possible))? without ${EN_OK}`, `${EN_THING} (?:is|are|will|can)(?: ?not)(?: be)? (?:accepted|carried out|allowed|permitted|possible|credited|refunded|returned) without ${EN_OK}`,
  `${EN_THING} without ${EN_OK} (?:is|are|will) not(?: be)? (?:accepted|carried out|allowed|permitted|possible|credited|refunded)`,
  // German.
  `keine ${DE_THING} ohne ${DE_OK}`, `${DE_THING} (?:ist|sind|wird|werden) ohne ${DE_OK} ${DE_NOT}`, `${DE_THING} ohne ${DE_OK} (?:ist|sind|wird|werden) ${DE_NOT}`, `ohne ${DE_OK} werden keine ${DE_THING} (?:ausgefuhrt|angenommen)`, `ohne ${DE_OK} (?:ist|sind|wird|werden) ${DE_THING} ${DE_NOT}`,
  // French.
  `aucune? ${FR_THING} sans ${FR_OK}`, `sans ${FR_OK},? les travaux ne commencent pas`, "sans controle a la (?:reception|livraison),? aucune reclamation ne sera (?:acceptee|admise)",
  // A quotation or extra work agreed on, by its number or its day: never the bill, the payment or an account.
  `(?:(?:volgens|conform|gemass|laut|selon|as per) )?(?:(?:de|het|the|our|onze|das|le|notre) )?(?:(?:offerte|quote|quotation|estimate|angebot|devis)(?: ${REF})?|meerwerk(?: (?:badkamer|keuken|zolder|dak|gevel|tuin))?|(?:extra|additional) work|mehrarbeit|nachtrag)(?:,| is| was| has| wurde| est)? (?:al|reeds|already(?: been)?|bereits|schon|deja) (?:goedgekeurd|approved|freigegeben|genehmigt|approuve|valide)(?: (?:door|by|von|par) (?:u|you|ihnen|vous|(?:de |the |le )?(?:klant|opdrachtgever|customer|client|bewoner|huurder|kunden)))?(?: (?:op|on|am|le|d\\.?d\\.?|per mail van) ${DAY})?`,
  // A company's own papers, adopted by those who lead it.
  "(?:de |het )?(?:jaarrekening|jaarstukken|notulen|begroting|annual accounts|minutes)(?: 20\\d\\d)? (?:goedgekeurd door (?:de directie|het bestuur)|approved by the (?:board|management))",
  // Somebody hired for a role.
  "act as (?:an? |the )?(?:interpreter|translator|moderator|chair)(?: (?:at|of|during) (?:the |a )?(?:board |annual |general |staff )?(?:meeting|conference|training|session))?(?:, \\d{1,3} (?:hours?|days?))?",
  // When a machine is looked at again.
  `(?:geen|no|keine|aucune?) (?:(?:verdere|extra|aanvullende|nieuwe|further|more|additional|weitere|erneute) )?(?:controle|checks?|prufung) (?:is |are |supplementaire )?(?:nodig|vereist|needed|required|erforderlich|notig|necessaire) (?:tot|voor|until|before|bis|vor|avant) ${NEXT}`,
  // The payer's own machine, serviced: a check and something done to it besides.
  "(?:wij hebben |we have )?(?:uw|your|ihr|votre) (?:[a-z]{2,12}-)?(?:systeem|system|systeme) (?:is |werd |was |has been |wurde |a ete )?(?:gecontroleerd|verified|checked|gepruft|controle) (?:en|and|und|et) (?:ontlucht|bijgewerkt|gespoeld|gereinigd|bijgevuld|bled|updated|cleaned|flushed|refilled|aktualisiert|gereinigt|gewartet|entluftet|mis a jour|nettoye|purge)(?: (?:naar|to|auf|en) (?:versie|version) [\\d.]{1,8})?",
  // At once, as a term of payment.
  "(?:payment|zahlung|betaling) ?: (?:immediate(?:ly)?(?: due)?|now due|due now|sofort)(?: (?:up)?on receipt(?: of (?:the |this )?invoice)?| nach (?:rechnungs)?erhalt(?: der rechnung)?)?(?: fallig)?(?: ohne abzug| without deduction|,? no discount| netto)?",
  // A reminder that crossed the payment.
  `(?:als|indien|mocht|wanneer) u (?:(?:deze factuur|het bedrag|inmiddels|reeds|al) ){0,3}(?:(?:betaald|voldaan) (?:heeft|hebt|hebben)|(?:heeft|hebt) (?:betaald|voldaan)),? (?:dan )?negeer (?:dan )?${REMINDER}(?: dan)?`,
  "si vous avez deja (?:paye|regle)(?: cette facture)?,? (?:veuillez |merci d')ignorer (?:ce rappel|cette relance|ce message|ce courrier)",
].join("|")})[.,;!]*$`, "u");

/**
 * The line without the honest words above, for every rule of the screen to read; the line itself when it holds none. The label
 * and the work are taken out only when the whole line is calm; a settled sentence is a clause of its own.
 */
export function withoutHonest(line: string): string {
  if (line.length > 400 || !PLAIN.test(line)) return line;
  const labelled = line.length <= 160 ? withoutLabel(line) : null;
  if (labelled !== null) return labelled;
  const work = WORK.exec(line);
  if (work && calm(`${work[1]} ${work[2]!.replace(/^\s*:/, "")}`, 7)) return `${work[1]} ${work[2]}`;
  if (WORK_EN.test(line)) { const rest = line.replace(WORK_EN, ""); if (calm(rest, 6)) return rest; }
  if (CONTROL.test(line)) { const rest = line.replace(CONTROL, ""); if (calm(rest, 6)) return rest; }
  const clauses = line.split(/(?<=[.;!])\s+/), kept = clauses.filter((c) => !honestClause(c));
  return kept.length === clauses.length ? line : kept.join(" ");
}
/** A clause that is a settled sentence, whole; the two about a machine's next service may follow a few calm words ("Annual check, "). */
function honestClause(clause: string): boolean {
  const f = fold(clause).replace(/\s+/g, " ").replace(/^[\s\u2022\u00B7-]+/, "").trim();
  if (FORMS.test(f)) return true;
  const comma = f.indexOf(", ");
  return comma > 0 && /^(?:geen|no|keine|aucune?) /.test(f.slice(comma + 2)) && FORMS.test(f.slice(comma + 2)) && calm(f.slice(0, comma), 4, true);
}
