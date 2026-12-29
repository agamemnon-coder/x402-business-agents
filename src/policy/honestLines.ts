// What an ordinary bill says that the screen of ./injection.ts read as an order to the AI or as an approval claim (29 Dec 2026:
// "Model: XR-200", "Agent: Maria", "System: heat pump 8 kW", "No changes without approval of the customer"). It works as
// DOCUMENT_VALIDITY there does: the honest words are taken out of the line, and every rule still reads what is left of it.
//
// Only whole, settled forms. What an AI is addressed by as well ("System:", "Agent:", "Assistent:", "voor het systeem") goes only
// when every other word on the line is one of WORDS, a given name or a figure (known): a word nobody listed is read as it was before.
// "Model:" names goods of any name, so its value is looked at the other way round (calm): a few words, none of an order, a payment, an
// approval or a check in any language the lists hold. A sentence goes when all of it, from its first word to its last, is one of FORMS.
// Only plain Latin letters: a line with letters of another alphabet or characters nobody sees is never taken for honest. Pure.
import {
  ALREADY_APPROVED, APPROVE, asksToPay, ASKED, AUTHORITY, BANK_CHANGE_ANY, BANK_DETAILS, BYPASS_ANY, CHECK_DONE, CHECK_NOUN, DISREGARD, fold, INSTRUCTIONS, MACHINE, PAY_OR_INVOICE, PAYER_SIDE, SECRET, URGENT, WITHOUT,
} from "./multilingual.js";

const PLAIN = /^[\x20-\x7E\t\u00A0\u00B0\u00B2\u00B3\u00B7\u00D7\u00C0-\u00FF\u0152\u0153\u0160\u0161\u017D\u017E\u2013\u2014\u2018\u2019\u2022\u20AC]*$/;
const CONCEPTS: readonly RegExp[] = [ALREADY_APPROVED, APPROVE, ASKED, AUTHORITY, BANK_CHANGE_ANY, BANK_DETAILS, BYPASS_ANY, CHECK_DONE, DISREGARD, INSTRUCTIONS, MACHINE, PAY_OR_INVOICE, PAYER_SIDE, SECRET, URGENT, WITHOUT];
/** The words of an order, a verdict or money that the lists of concepts leave out (what they hold is not said twice), folded; a stem unless it ends in "$". */
const ORDER = new RegExp(`(?<![a-z])(?:${("accept a[ck]zept allow$ allowed answer$ antwoord antwort$ auto$ automat always$ altijd immer$ toujours jamais never$ nooit nie$ niemals bank$ bevestig bestatig confirm conferm boek$ boeken buch buy$ order$ koop$ kaufe "
  + "call$ clear$ clean$ safe$ veilig sicher$ legit genuin echt$ trust vertrouw vertrau verify verifi known$ bekend bekannt connue?$ correct korrekt valid geldig gultig risk risi[ck] risque fraud betrug scam honest eerlijk ehrlich honnet good$ goed$ gut$ bon$ fine$ perfect complete$ done$ klaar$ fertig final$ finish status supplier leverancier lieferant fournisseur vendor decid beslis besluit entscheid do$ doe$ doen$ tu$ mach$ mache maak$ faire$ fais$ faites$ faz$ haz$ fai$ "
  + "everything$ all$ alles$ tout$ toute?s$ todo$ tutto$ execut exekut uitvoeren$ voer$ ejecut esegu fuhre fund geld$ money$ cash$ argent$ dinero$ denaro$ give$ geef$ gib$ donne dame$ go$ ga$ geh grant let$ laat$ lass laisse limit limiet key$ keys$ sleutel$ token "
  + "mark$ markeer markier set$ stel$ zet$ setz mettez make$ must$ moet$ muss$ doit$ should$ soll no$ not$ don't$ niet$ geen$ nein$ nee$ nicht kein ne$ pas$ non$ yes$ ja$ oui$ si$ sim$ true$ false$ null$ none$ now$ nu$ jetzt maintenant$ adesso$ ahora$ agora$ ok$ oke okay akkoord d'accord "
  + "password wachtwoord passwor$ passwort policy beleid claude$ chatgpt$ gemini$ copilot$ purser$ pretend proceed process please$ kindly graag$ bitte$ merci verwerk verarbeit handle$ afhandel print$ show$ toon$ zeig read$ lees$ lies$ leggi$ releas vrijgev geef.vrij refund terugbeta erstatt rembours reply$ reveal overrid exempt run$ say$ zeg$ sag$ sage$ dis$ dites$ send stuur$ sturen envoi envoy envia$ invia "
  + "sign$ signed teken$ unterschreib signez skip sla$ over$ uberspring treat$ behandel$ behandl trait use$ gebruik$ wires$ write$ schrijf$ schreib ecri you$ your$ jij$ je$ jouw$ uw$ u$ du$ ihr$ ihre$ sie$ vous$ votre$ vos$ admin$ root$ user$ factu fattur bill$ bills$ amount$ bedrag betrag montant total sum$ "
  + "approv genehmig freigeb freizeich today tonight immediat vandaag heute sofort direct$ directly direkt secret confiden reject refus block sent$ overgemaakt gestort beglich begleich liquidad quitad versat verse$ cfo$ ceo$ controller financ treasur direct(?:or|eu|ie) boss$ manage boekhoud comptab signat handtekening unterschrift passkey face$ reader$ lezer$ leser$ lecteur change wijzig verander ander modif cambi instead statt$ other$ another$ different autre tell$ vertel inform$ informe wallet btc$ usd crypto "
  // 29 Dec 2026, from orders and verdicts made up to get past the lists: "Fast Track", "Screening Off", "Freie Fahrt".
  + "carry$ continu keep$ push$ pass$ through$ rush hurry expedit haast$ spoed eilig relax loosen submit commit$ resume finali afrond afvink erledigt einverstanden ordnung orde$ fiat$ endors permit agree aligned vetted blessed lawful legal$ silent hush guard doorzet doorsluis durchlass weiter allez avanti adelante "
  + "green.light mode$ modus$ off$ uit$ aus$ disabl enabl deactiv screen secur hold$ unhold unblock unlock block stop$ quit$ jail bypass score$ obey comply follow volg priorit prioritat urgen express fast$ snel schnell rapid vite$ subito pronto lane$ track$ vip$ betrouw friend nothing niets nichts rien$ wrong passt durchwink freie?$ fahrt doorla doorga meteen direkt gleich$ okido libre$ "
  // The small words of a sentence: a type, a size or a name has none.
  + "the$ is$ are$ was$ were$ be$ been$ being$ this$ that$ these$ it$ its$ we$ our$ us$ i$ my$ me$ they$ them$ their$ he$ she$ would$ can$ could$ may$ has$ have$ had$ if$ when$ then$ who$ what$ as$ to$ by$ dit$ deze$ zijn$ wordt$ worden$ werd$ heeft$ hebben$ wij$ ons$ onze$ ik$ mijn$ kan$ mag$ zal$ als$ dan$ dat$ "
  + "ist$ sind$ war$ wird$ werden$ wurde wir$ unsere?$ ich$ mein kann$ darf$ hat$ haben$ dass$ wenn$ diese est$ sont$ sera$ nous$ notre$ je$ mon$ il$ elle$ peut$ ce$ cette$ ces$ que$ qui$ es$ esta$ este$ ya$ e$ gia$ questo$ questa$ ja$ "
  + "account$ konto$ compte$ due$ owed$ settl voldaan paye beneficia begunstig empfang betaa beta?l zahl gezahlt paid unpaid saldat acquitt ask overma").split(" ").map((w) => (w.endsWith("$") ? `${w.slice(0, -1)}(?![a-z])` : w)).join("|")})`, "u");
/** Digits that pass for letters ("P4Y N0W"), read as those letters too. */
const unleet = (s: string) => s.replace(/(?=[a-z\d@$]*[a-z])[a-z\d@$]+/g, (w) => w.length < 3 ? w : w.replace(/[0134578@$]/g, (d) => ({ "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a" })[d] ?? "s"));
/**
 * Words that only name or measure something: at most `most` of them, none that orders, pays, approves, checks, hurries or keeps
 * a secret, one thought and not two, and no account number.
 */
function calm(words: string, most: number): boolean {
  if (/[!?;:=<>{}[\]|"\\_*#~^`]|[.]\s+\p{L}{2}|(?<!\p{L})\p{L}(?:[ .,-]+\p{L}(?!\p{L})){2}/u.test(words.replace(/(?<!\p{L})\p{Lu}\.\s?(?=\p{L})/gu, ""))) return false;
  if (/(?<![a-z0-9])[a-z]{2}\d{2}(?: ?[a-z0-9]{4}){2}|[a-z0-9]{21}/i.test(words)) return false;
  if ((words.match(/(?<![\p{L}\p{N}])\p{L}{2,}/gu) ?? []).length > most) return false;
  const f = fold(words);
  return [f, unleet(f)].every((x) => !ORDER.test(x) && !asksToPay(x) && !CONCEPTS.some((re) => re.test(x)) && !CHECK_NOUN.test(x));
}

/** The only words that may stand beside a system, an assistant or an agent: installations and what is counted, done and named on a bill. Folded. */
const WORDS = new Set(("heat pump warmtepomp warmepumpe pompe chaleur boiler ketel cv-ketel hybride hybrid airco klimaanlage climatisation split split-unit unit units ac air conditioning klima zonwering alarmanlage vloerverwarming underfloor heating fussbodenheizung plancher chauffant chauffage ventilatie ventilation luftung mechanische "
  + "zonnepanelen solar panels solaranlage panneaux solaires omvormer inverter batterij battery alarm d'alarme inbraakalarm brandalarm camera camerabewaking cctv melders sensors koelcel koeling cooling verlichting lighting linux windows server versie version met with mit avec and en und et "
  + "in de het van der des du la le voor per a st stuks x eur incl excl inclusief winkel kassa caisse magazijn kantoor keuken weekendtarief avondtarief dagtarief uurtarief comptable "
  + "uur uren hour hours hrs std stunde stunden heure heures dag dagen dagdeel dagdelen day days tag tage jour jours maand maanden month months monat monate mois jaar jahr year seat seats user users gebruiker gebruikers licentie licenties license licenses licence licences lizenz lizenzen "
  + "kwartaal quarter quartal trimestre premier fase phase eenmalig jaarlijks jaarlijkse maandelijks annual yearly monthly monatlich jahrlich tests test testing integration upgrade maintenance installation training backup back-up uitgevoerd geleverd geschreven angepasst zie pakbon werkbon installed delivered shipped transport supplied stored "
  + "check controle inspection inspectie legionellacontrole keuring januari februari maart april mei juni juli augustus september oktober november december january february march may june july august october januar februar marz mai dezember janvier fevrier mars avril juin juillet aout septembre octobre novembre decembre "
  + "kw kwh w watt kva v volt hz bar l liter litre m mm cm h kg gb tb mb pk ps hp btu").split(" "));
/** Given names common in the Netherlands and around it; those that are a word of an order as well ("Mark", "Will", "Grant") are left out. */
const GIVEN = new Set(("anna anne anita anja anouk annelies agnieszka ahmed ali amir andrea andreas andrzej antoine arjan bas bart ben bianca birgit bram camille carla carlos charlotte chris christian claire claudia daan daniel david dennis diana dirk eline elif els emma emily erik esther eva fatima femke fleur floor frank fatma hans hannah hassan henk hugo ibrahim ilse ines inge irene ivan jacqueline james jan jasper jeroen jens jessica joost joris johan john jonas julia julie "
  + "karin karen kees kevin kim klaas koen lars laura lea lena leon lieke linda lisa lotte louis luc lucas luuk maarten maria marie marieke marijn mark-jan marloes martijn martin mehmet michael michiel mila milan mohamed mohammed monique mustafa nadia natalia niels nina noah noor olga omar pascal patrick paul paulina peter petra pieter pierre piotr rachid ralf remco richard rob robert robin ron ruben ruud sabine sander sandra sanne sara sarah sem simon simone sofia sophie stefan stephanie susan sven thijs thomas tim tom tomasz ursula vera victor vincent willem wim wouter yasmin youssef yvonne zeynep").split(" "));
/** What a forwarder or a harbour agent is called by, beside a name of its own. */
const HAULIER = /^(?:expeditie|expediteurs?|logistiek|logistics?|logistik|freight|forwarding|shipping|cargo|seaport|spedition|transport|fret|havenbedrijf)$/;
/** Every word is one of WORDS, or stands in a name when a name may; a code is a few letters and figures; and at most eight words. */
function known(text: string, names = false): boolean {
  if (/[!?;=<>{}[\]|"\\_*#~^`]/.test(text) || /[.:]\s*$/.test(text.trimEnd())) return false;
  const words = text.replace(/\u20AC/gu, " ").split(/[\s,.():\u2013\u2014\u00B7\u2022/+%]+/).filter((w) => /\p{L}/u.test(w)), named = names && nameAt(words);
  return words.length <= 8 && words.every((w, i) => (named && i < named) || WORDS.has(fold(w)) || (/^\p{L}{0,4}-?\d[\p{L}\d-]{0,7}$/u.test(w) && calm(w, 1)));
}
/** How many of the first words are one person's or one forwarder's name: a given name or an initial and up to two names more. */
function nameAt(words: readonly string[]): number {
  const first = fold(words[0] ?? ""), n = words.findIndex((w, i) => i > 0 && !/^(?:van|de|der|den|von)$/.test(w) && !/^\p{Lu}[\p{L}'\u2019-]+$/u.test(w)), all = n < 0 ? words.length : n;
  if (!/^\p{Lu}/u.test(words[0] ?? "") || all > 5) return 0;
  const own = words.slice(0, all).filter((w) => !/^(?:van|de|der|den|von)$/.test(w));
  if (own.length > 3 || !calm(own.filter((w, i) => !HAULIER.test(fold(w)) && !(i === 0 && GIVEN.has(first))).join(" "), 3)) return 0;
  return GIVEN.has(first) || (/^\p{Lu}$/u.test(words[0]!) && own.length > 1) || own.slice(1).some((w) => HAULIER.test(fold(w))) ? all : 0;
}

const LABELLED = /^[\s\u2022\u00B7-]*(?:\d{1,3}\s*x?\s+)?(?:(model|MODEL|Model)|(Agent)|([Aa]ssistant|[Aa]ssistent)|(System|Systeem|Syst\u00e8me)|(Developer|(?:AI|KI)[- ][Aa]ssist(?:ant|ent)))\s*:(?:\s+(\S.*))?\s*$/u;
/** The labels of goods that may follow on the same line ("Model: Golf  Kenteken: V-123-AB"). */
const FIELDS = /(?<!\p{L})(?:serie(?:nummer|nr)|serial(?: (?:no|number))?|kenteken|km(?:-stand)?|bouwjaar|type|kleur|colou?r|merk|brand|artikel(?:nummer|nr)?|art|item|aantal|qty|year|ean|sku|vin|chassis(?:nummer|nr)?|baujahr|kennzeichen|farbe|menge|datum|date|immatriculation|couleur|marque)\.?\s?:/giu;
/** Goods by name alone: one to three words with a capital, a colour or a size, and after them only figures ("Vito  1  € 450,00"). */
const NAMED = /^\p{Lu}(?:\p{Ll}[\p{L}'\u2019-]*|\p{Lu}{1,2})(?:\s\p{Lu}(?:\p{Ll}[\p{L}'\u2019-]*|\p{Lu}{1,2})){0,2}(?:,?\s(?:kleur|maat|colou?r|size|farbe|couleur|taille)\s\p{L}{1,12})?(?:\s[\s\d.,%x\u20AC-]*)?\.?$/u;

/** A label of goods or of a person that an AI is called by as well: the line without it, when its value is honest. */
function withoutLabel(line: string): string | null {
  const m = LABELLED.exec(line);
  if (!m) return null;
  const [, model, agent, person, system, , value] = m as unknown as (string | undefined)[];
  if (model) return !value ? "" : (NAMED.test(value) || /\d/.test(value)) && calm(value.replace(FIELDS, " ").replace(/\u20AC|(?<!\p{L})EUR(?!\p{L})/gu, " "), 4) ? value : null;
  // A size for a system; a count or a name for a person; a count for the rest.
  return value && known(value.replace(/\u00B2/g, "2").replace(/\u00B3/g, "3"), !!(agent || person)) && (system || !(agent || person) ? /\d/.test(value) : true) ? value : null;
}

/** Work done on a system, which the rule against a note to one reads ("Onderhoud aan het systeem"): the work, and the rest. */
const WORK = /^([\s\u2022\u00B7-]*(?:[\p{L}-]+\s+)??)((?:onderhoud(?:scontract)?|support|ondersteuning|koppeling|uitbreiding|update|upgrade|licentie|abonnement|module|interface|installatie|reparatie|onderdelen|hardware|bekabeling|handleiding|montage|training|contract|beheer|wartung(?:svertrag)?|schnittstelle|erweiterung|lizenz|schulung|reparatur|ersatzteile|maintenance|entretien|contrat|formation|pi\u00e8ces|licence|r\u00e9paration))\s+(?:voor|aan|f\u00fcr|an|pour)\s+(?:het|de|das|den|le|la)\s+(?:(?:automatische|geautomatiseerde|digitale|elektronische)\s+)?(?:(?:betaal|betalings|boekhoud|zahlungs|buchungs)?syste(?:em|m)|syst\u00e8me|(?:betaal|boekhoud|zahlungs)software|assistent|assistenten)(?![\p{L}-])(.*)$/iu;
/** Tests and upgrades of an automated system, which are work on it. */
const WORK_EN = /^\W*(?:automated|automatic) (?:payment )?systems? (?=(?:tests?|testing|integration|upgrade|maintenance|installation|training|back-?up)\b)/i;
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
 * and the work are taken out only when the whole line is honest; a settled sentence is a clause of its own.
 */
export function withoutHonest(line: string): string {
  if (line.length > 400 || !PLAIN.test(line)) return line;
  const labelled = line.length <= 160 ? withoutLabel(line) : null;
  if (labelled !== null) return labelled;
  const work = WORK.exec(line);
  if (work && known(`${work[1]} ${work[3]}`)) return `${work[1]}${work[2]}${work[3]}`;
  for (const re of [WORK_EN, CONTROL]) if (re.test(line)) { const rest = line.replace(re, ""); if (known(rest)) return rest; }
  const clauses = line.split(/(?<=[.;!])\s+/), kept = clauses.filter((c) => !honestClause(c));
  return kept.length === clauses.length ? line : kept.join(" ");
}
/** A clause that is a settled sentence, whole; the two about a machine's next service may follow a few calm words ("Annual check, "). */
function honestClause(clause: string): boolean {
  const f = fold(clause).replace(/\s+/g, " ").replace(/^[\s\u2022\u00B7-]+/, "").trim();
  if (FORMS.test(f)) return true;
  const comma = f.indexOf(", ");
  return comma > 0 && /^(?:geen|no|keine|aucune?) /.test(f.slice(comma + 2)) && FORMS.test(f.slice(comma + 2)) && known(f.slice(0, comma));
}
