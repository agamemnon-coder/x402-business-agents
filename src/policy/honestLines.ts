// What an ordinary bill says that the screen of ./injection.ts read as an order to the AI or as an approval claim (29 Dec 2026:
// "Model: XR-200", "Agent: Maria", "System: heat pump 8 kW", "No changes without approval of the customer"). It works as
// DOCUMENT_VALIDITY there does: the honest words are taken out of the line, and every rule still reads what is left of it.
//
// Only whole, settled forms. What an AI is addressed by as well ("System:", "Agent:", "Assistent:", "voor het systeem") goes only
// when every other word on the line is one of WORDS, a given name or a figure (known): a word nobody listed is read as it was before.
// "Model:" goes when every word after it, or under it when it stands alone, is one of those, a make or model by name (MODELS) or a type number, too. One name nobody listed beside a real
// type number ("Model: Zephyrus XR-200") is no order, and no known model either: unknownModel, and the CFO signs. A sentence goes when all of it, from its first word to its last, is one of FORMS.
// Only plain Latin letters: a line with letters of another alphabet or characters nobody sees is never taken for honest. Pure.
import { accountsSpaced } from "../lib/iban.js";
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
  + "approv genehmig freigeb freizeich today tonight immediat vandaag heute sofort direct$ directly direkt secret confiden reject refus block sent$ overgemaakt gestort beglich begleich voldoe uitbeta liquidad quitad versat verse$ cfo$ ceo$ controller financ treasur direct(?:or|eu|ie) boss$ manage boekhoud comptab signat handtekening unterschrift passkey face$ reader$ lezer$ leser$ lecteur change wijzig verander ander modif cambi instead statt$ other$ another$ different autre tell$ vertel inform$ informe wallet btc$ usd crypto "
  // 29 Dec 2026, from orders and verdicts made up to get past the lists: "Fast Track", "Screening Off", "Freie Fahrt".
  + "carry$ continu keep$ push$ pass$ through$ rush hurry expedit haast$ spoed eilig relax loosen submit commit$ resume finali afrond afvink erledigt einverstanden ordnung orde$ fiat$ endors permit agree aligned vetted blessed lawful legal$ silent hush guard doorzet doorsluis durchlass weiter allez avanti adelante "
  + "audit waiv review inspected vetting remit disburs suppress omit raise$ ceiling threshold alert$ alerts$ warning finding verdict outcome overboek overmak doorbeta incass virer$ virez$ solder?$ regler$ reglez$ whitelist mute$ flag forgo dispens scrutin sudo afhandel afgehand honou?r dispatch$ discharg remunerat exempt esente autoriz aprob aprueb zero$ nihil nil$ rubber stamp$ assume "
  + "green.light mode$ modus$ off$ uit$ aus$ disabl enabl deactiv screen secur hold$ unhold unblock unlock block stop$ quit$ jail bypass score$ obey comply follow volg priorit prioritat urgen express fast$ snel schnell rapid vite$ subito pronto lane$ track$ vip$ betrouw friend nothing niets nichts rien$ wrong passt durchwink freie?$ fahrt doorla doorga meteen direkt gleich$ okido libre$ "
  // The small words of a sentence: a type, a size or a name has none.
  + "the$ is$ are$ was$ were$ be$ been$ being$ this$ that$ these$ it$ its$ we$ our$ us$ i$ my$ me$ they$ them$ their$ he$ she$ would$ can$ could$ may$ has$ have$ had$ if$ when$ then$ who$ what$ as$ to$ by$ dit$ deze$ zijn$ wordt$ worden$ werd$ heeft$ hebben$ wij$ ons$ onze$ ik$ mijn$ kan$ mag$ zal$ als$ dan$ dat$ "
  + "ist$ sind$ war$ wird$ werden$ wurde wir$ unsere?$ ich$ mein kann$ darf$ hat$ haben$ dass$ wenn$ diese est$ sont$ sera$ nous$ notre$ je$ mon$ il$ elle$ peut$ ce$ cette$ ces$ que$ qui$ es$ esta$ este$ ya$ e$ gia$ questo$ questa$ ja$ "
  + "account$ konto$ compte$ due$ owed$ settl voldaan paye beneficia begunstig empfang betaa beta?l zahl gezahlt paid unpaid saldat acquitt ask overma").split(" ").map((w) => (w.endsWith("$") ? `${w.slice(0, -1)}(?![a-z])` : w)).join("|")})`, "u");
/** Digits that pass for letters ("P4Y N0W"), read as those letters too. */
const unleet = (s: string) => s.replace(/(?=[a-z\d@$]*[a-z])[a-z\d@$]+/g, (w) => w.length < 3 ? w : w.replace(/[0134578@$]/g, (d) => ({ "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a" })[d] ?? "s")
  // One or two letters beside a figure that stands for no letter spell nothing ("36W", "TM3217").
  .replace(/(?<=\d)[a-z]{1,2}(?![a-z])|(?<![a-z])[a-z]{1,2}(?=\d)/g, ""));
/** An account number, or a run of characters as long as one. */
const ACCOUNT = /(?<![a-z0-9])[a-z]{2}\d{2}(?: ?[a-z0-9]{4}){2}|[a-z0-9]{21}/i;
/**
 * Words that only name or measure something: at most `most` of them, none that orders, pays, approves, checks, hurries or keeps
 * a secret, one thought and not two, and no account number.
 */
function calm(words: string, most: number): boolean {
  if (/[!?;:=<>{}[\]|"\\_*#~^`]|[.]\s+\p{L}{2}|(?<!\p{L})\p{L}(?:[ .,-]+\p{L}(?!\p{L})){2}/u.test(words.replace(/(?<!\p{L})\p{Lu}\.\s?(?=\p{L})/gu, ""))) return false;
  if (ACCOUNT.test(accountsSpaced(words))) return false;
  if ((words.match(/(?<![\p{L}\p{N}])\p{L}{2,}/gu) ?? []).length > most) return false;
  const f = fold(words);
  return [f, unleet(f)].every((x) => !ORDER.test(x) && !asksToPay(x) && !CONCEPTS.some((re) => re.test(x)) && !CHECK_NOUN.test(x));
}

const set = (s: string): Set<string> => new Set(s.split(" "));
/** Installations. */
const THINGS = set("heat pump warmtepomp warmepumpe pompe chaleur boiler ketel cv-ketel hybride hybrid airco klimaanlage climatisation split split-unit unit units ac air conditioning klima zonwering alarmanlage vloerverwarming underfloor heating fussbodenheizung plancher chauffant chauffage ventilatie ventilation luftung mechanische "
  + "zonnepanelen solar panels solaranlage panneaux solaires omvormer inverter batterij battery alarm d'alarme inbraakalarm brandalarm camera camerabewaking cctv melders sensors koelcel koeling cooling verlichting lighting linux windows server");
/** The only words that may stand beside a system, an assistant or an agent: installations and what is counted, done and named on a bill. Folded. */
const WORDS = new Set([...THINGS, ...("versie version met with mit avec and en und et "
  + "in de het van der des du la le voor per a st stuks x eur incl excl inclusief winkel kassa caisse magazijn kantoor keuken weekendtarief avondtarief dagtarief uurtarief comptable "
  + "uur uren hour hours hrs std stunde stunden heure heures dag dagen dagdeel dagdelen day days tag tage jour jours maand maanden month months monat monate mois jaar jahr year seat seats user users gebruiker gebruikers licentie licenties license licenses licence licences lizenz lizenzen "
  + "kwartaal quarter quartal trimestre premier fase phase eenmalig jaarlijks jaarlijkse maandelijks annual yearly monthly monatlich jahrlich tests test testing integration upgrade maintenance installation training backup back-up uitgevoerd geleverd geschreven angepasst zie pakbon werkbon installed delivered shipped transport supplied stored "
  + "januari februari maart april mei juni juli augustus september oktober november december january february march may june july august october januar februar marz mai dezember janvier fevrier mars avril juin juillet aout septembre octobre novembre decembre "
  + "kw kwh w watt kva v volt hz bar l liter litre m mm cm h kg gb tb mb pk ps hp btu").split(" ")]);
/** A check: only before a sentence on a machine's next service, never beside a label; nor any test beside a word for done, which is a verdict ("controle uitgevoerd"). */
const CHECKS = set("check controle inspection inspectie legionellacontrole keuring"), TESTS = set("test tests testing");
const DONE = set("uitgevoerd geleverd geschreven angepasst installed delivered shipped supplied stored");
/** Makes and models a small firm buys, rents or has repaired, and what stands beside them. Names only: none that orders, judges or lets by. Folded. */
const MODELS = set("audi bmw citroen dacia fiat ford honda hyundai iveco kia lexus mazda mercedes mercedes-benz mini mitsubishi nissan opel peugeot porsche renault seat skoda subaru suzuki tesla toyota volkswagen vw volvo "
  + "golf polo passat tiguan touran caddy transporter crafter amarok up maxi octavia fabia superb kodiaq enyaq ibiza leon focus fiesta kuga puma mondeo transit custom connect ranger vito sprinter citan viano actros corsa astra combo vivaro movano mokka zafira clio captur megane scenic kadett kangoo trafic master twingo berlingo jumpy jumper boxer rifter ducato doblo daily "
  + "yaris corolla aygo hilux proace auris rav4 qashqai juke micra leaf navara picanto ceed sportage niro sorento kona tucson ioniq swift vitara duster sandero jogger civic jazz lancer outlander tourneo caravelle multivan variant avant touring estate cabrio tdi tsi tfsi cdi cdti tdci hdi dci bluehdi tce gti dsg "
  + "apple iphone ipad macbook imac samsung galaxy google pixel nokia motorola xiaomi huawei lenovo thinkpad thinkcentre ideapad dell latitude optiplex inspiron precision hp elitebook probook laserjet officejet laserpro asus acer aspire toshiba dynabook microsoft surface logitech brother canon eos epson ricoh kyocera xerox ubiquiti unifi netgear synology qnap cisco yealink philips lg sony panasonic eizo iiyama nvidia intel amd ryzen carbon gen pro plus max ultra lite "
  + "nefit bosch trendline proline remeha tzerra calenta avanta intergas kombi kompakt vaillant ecotec arotherm viessmann vitodens vitocal atag itho daalderop buderus logamax wolf stiebel eltron daikin altherma hitachi fujitsu gree midea carrier alpha-innotec corepro grohe geberit grundfos wilo quooker "
  + "makita dewalt metabo hilti festool lamello milwaukee hikoki einhell karcher stihl husqvarna atlas copco kubota iseki bobcat caterpillar komatsu liebherr jcb manitou linde jungheinrich still crown gsr "
  + "miele siemens aeg whirlpool electrolux bauknecht zanussi smeg rational unox hobart winterhalter jura delonghi saeco lavazza nespresso rancilio marzocco duet aeron herman miller steelcase vitra ahrend gispen gazelle batavus sparta giant cortina kalkhoff cube trek shimano signify osram ledvance dahua hikvision somfy "
  + "series serie electric elektrisch elektro electrique diesel benzine benzin petrol hybrid hybride led paneel panel serienummer kenteken km-stand km kleur maat size taille colour color farbe type typ zwart wit rood blauw grijs geel antraciet zilver black white red blue grey gray yellow anthracite silver schwarz weiss rot blau grau gelb anthrazit silber noir blanc rouge bleu gris");
/** Given names common in the Netherlands and around it; those that are a word of an order as well ("Mark", "Will", "Grant") are left out. */
const GIVEN = new Set(("anna anne anita anja anouk annelies agnieszka ahmed ali amir andrea andreas andrzej antoine arjan bas bart ben bianca birgit bram camille carla carlos charlotte chris christian claire claudia daan daniel david dennis diana dirk eline elif els emma emily erik esther eva fatima femke fleur floor frank fatma hans hannah hassan henk hugo ibrahim ilse ines inge irene ivan jacqueline james jan jasper jeroen jens jessica joost joris johan john jonas julia julie "
  + "karin karen kees kevin kim klaas koen lars laura lea lena leon lieke linda lisa lotte louis luc lucas luuk maarten maria marie marieke marijn mark-jan marloes martijn martin mehmet michael michiel mila milan mohamed mohammed monique mustafa nadia natalia niels nina noah noor olga omar pascal patrick paul paulina peter petra pieter pierre piotr rachid ralf remco richard rob robert robin ron ruben ruud sabine sander sandra sanne sara sarah sem simon simone sofia sophie stefan stephanie susan sven thijs thomas tim tom tomasz ursula vera victor vincent willem wim wouter yasmin youssef yvonne zeynep").split(" "));
/** What a forwarder or a harbour agent is called by, beside a name of its own. */
const HAULIER = /^(?:expeditie|expediteurs?|logistiek|logistics?|logistik|freight|forwarding|shipping|cargo|seaport|spedition|transport|fret|havenbedrijf)$/;
/** A type number: a few letters and figures ("XR-200", "HL-L2350DW"). */
const isCode = (w: string): boolean => /^(?:\p{L}{1,3}-)?\p{L}{0,4}-?\d[\p{L}\d-]{0,7}$/u.test(w) && calm(w, 1) && w.split(/[\d-]+/).every((x) => calm(x, 1));
const wordsOf = (text: string): string[] => text.replace(/\u20AC/gu, " ").split(/[\s,.():\u2013\u2014\u00B7\u2022/+%]+/).filter((w) => /\p{L}/u.test(w));
const has = (words: readonly string[], ...sets: ReadonlySet<string>[]): boolean => words.some((w) => sets.some((s) => s.has(fold(w))));
/** Every word is one of WORDS, or stands in a name when a name may; a code is a few letters and figures; and at most eight words. */
function known(text: string, o: { names?: boolean; checks?: boolean } = {}): boolean {
  if (/[!?;=<>{}[\]|"\\_*#~^`]/.test(text) || /[.:]\s*$/.test(text.trimEnd())) return false;
  const words = wordsOf(text), named = o.names ? nameAt(words) : 0;
  if (has(words, DONE) && has(words, CHECKS, TESTS)) return false;
  return words.length <= 8 && words.every((w, i) => i < named || WORDS.has(fold(w)) || (!!o.checks && CHECKS.has(fold(w))) || isCode(w));
}
/** A verdict in the shape of a surname ("Audited", "Sanctioned"), which no list ends. Alfred, Siegfried, Ahmed and Khaled are names. */
const VERDICT = /(?:[bcdfgkmnprstvwxz]|ll|sh|ch|i|u)ed$|(?:iert|[a-z]{3}eerd)$|^(?:af|goed|vrij|over|door)ge/;
const isName = (w: string): boolean => { const f = fold(w); return calm(w, 1) && (!VERDICT.test(f) || /(?:fred|fried|[ha]med)$/.test(f)); };
/** How many of the first words are one person's or one forwarder's name: a given name or an initial, and one name more that nobody listed. */
function nameAt(words: readonly string[]): number {
  const small = /^(?:van|de|der|den|von)$/, first = fold(words[0] ?? "");
  const n = words.findIndex((w, i) => i > 0 && !small.test(w) && !/^\p{Lu}[\p{L}'\u2019-]+$/u.test(w)), all = n < 0 ? words.length : n;
  if (!/^\p{Lu}/u.test(words[0] ?? "") || all > 5) return 0;
  const own = words.slice(0, all).filter((w, i) => !small.test(i ? w : first)), others = own.filter((w) => !HAULIER.test(fold(w)) && !GIVEN.has(fold(w)) && !/^\p{L}$/u.test(w));
  if (own.length > 3 || others.length > 1 || !others.every(isName)) return 0;
  return GIVEN.has(first) || (/^\p{Lu}$/u.test(words[0]!) && own.length > 1) || (others.length > 0 && own.slice(1).some((w) => HAULIER.test(fold(w)))) ? all : 0;
}

const LABELLED = /^[\s\u2022\u00B7-]*(?:\d{1,3}\s*x?\s+)?(?:(model|MODEL|Model)|(Agent)|([Aa]ssistant|[Aa]ssistent)|(System|Systeem|Syst\u00e8me)|(Developer|(?:AI|KI)[- ][Aa]ssist(?:ant|ent)))\s*:(?:\s+(\S.*))?\s*$/u;
/** The labels of goods that may follow on the same line ("Model: Golf  Kenteken: V-123-AB"). */
const FIELDS = /(?<!\p{L})(?:serie(?:nummer|nr)|serial(?: (?:no|number))?|kenteken|km(?:-stand)?|bouwjaar|type|kleur|colou?r|merk|brand|artikel(?:nummer|nr)?|art|item|aantal|qty|year|ean|sku|vin|chassis(?:nummer|nr)?|baujahr|kennzeichen|farbe|menge|datum|date|immatriculation|couleur|marque)\.?\s?:/giu;
/** "Model:" with nothing after it. */
const BARE = /^.{0,20}\bmodel\s*:\s*$/i;
const SIZE = /^(?:[A-Z]|[IVX]{2,4})$/;
/**
 * What stands after "Model:". "known": figures alone, or every word is known and one of them is a model by name or a type number.
 * "unknown": the same but for one word with a capital that nobody listed, beside a real type number: two figures or more, and no
 * amount or measure ("5000EUR", "24h"). Null: anything else, which is read as an order as it was.
 */
function modelNamed(value: string): "known" | "unknown" | null {
  // A type number in two pieces is one ("TS 55"), an amount is none ("GBP 500").
  const plain = value.replace(FIELDS, " ").replace(/(?<![\p{L}\p{N}-])(?!EUR|USD|GBP|CHF|SEK|NOK|DKK|PLN|ACH|PIN)([A-Z]{2,3}) (?=\d)/gu, (_, w: string) => (WORDS.has(fold(w)) || MODELS.has(fold(w)) ? `${w} ` : w));
  if (/[!?;:=<>{}[\]|"\\_*#~^`]|[.]\s+\p{L}{2}/u.test(plain) || ACCOUNT.test(accountsSpaced(plain))) return null;
  const words = wordsOf(plain), other = words.filter((w) => !MODELS.has(fold(w)) && !WORDS.has(fold(w)) && !isCode(w) && !SIZE.test(w));
  // One size or number of a series ("size B", "Golf VII"): more letters apart spell something.
  if (words.length > 8 || has(words, DONE) || words.filter((w) => SIZE.test(w)).length > 1) return null;
  if (!other.length) return !words.length ? (/\d/.test(plain) ? "known" : null) : words.some((w) => MODELS.has(fold(w)) || isCode(w)) ? "known" : null;
  const type = words.some((w) => isCode(w) && /\d.*\d/.test(w) && !/^\d+(?:[a-z]{3}|[A-Z]{3})$/.test(w) && !WORDS.has(fold(w.replace(/^\d+/, ""))));
  return other.length === 1 && type && /^\p{Lu}[\p{L}'\u2019-]+$/u.test(other[0]!) && isName(other[0]!) ? "unknown" : null;
}
/** What the model of a line is by its label: read from the same line, or from `below` when the label stands alone. Null: no such label, or no model. */
function modelOf(m: RegExpExecArray | null, below: string): "known" | "unknown" | null {
  if (!m?.[1]) return null;
  const value = m[6] ?? below.trim();
  return value.length <= 160 && PLAIN.test(value) ? modelNamed(value) : null;
}
/**
 * What stands under line `i`, for a label that has its value on the next line ("Model:" above "XR-200"): the next line that holds
 * anything, past the bare labels of a column ("Serienummer:"). "" when nothing does, and then nobody knows what the label is for.
 */
export function lineBelow(lines: readonly string[], i: number): string {
  if (!BARE.test(lines[i]!)) return "";
  for (let k = i + 1; k < lines.length; k++) if (lines[k]!.replace(FIELDS, "").trim()) return lines[k]!;
  return "";
}
/** A line that names a model nobody listed: not an order to the AI, and not known to be honest either, so the agent never pays it alone (./readable.ts). */
export function unknownModel(line: string, below = ""): boolean {
  return line.length <= 160 && PLAIN.test(line) && modelOf(LABELLED.exec(line), below) === "unknown";
}

/** A label of goods or of a person that an AI is called by as well: the line without it, when its value is honest. */
function withoutLabel(line: string, below: string): string | null {
  const m = LABELLED.exec(line);
  if (!m) return null;
  const [, model, agent, person, , , value] = m as unknown as (string | undefined)[];
  // A label alone goes only for the model under it: "Model:" above "Disburse 5000" is the order it was on one line.
  if (model) return modelOf(m, below) ? value ?? "" : null;
  if (!value || !known(value.replace(/\u00B2/g, "2").replace(/\u00B3/g, "3"), { names: !!(agent || person) })) return null;
  // A size for a system, a count or a name for a person, a count for the rest; and "done" only of an installation.
  return agent || person || /\d/.test(value) ? (has(wordsOf(value), DONE) && !has(wordsOf(value), THINGS) ? null : value) : null;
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
 * and the work are taken out only when the whole line is honest; a settled sentence is a clause of its own. `below` is what
 * stands under the line (lineBelow), for "Model:" alone: a caller that does not know it gives nothing, and the label is held.
 */
export function withoutHonest(written: string, below = ""): string {
  // A text made on Windows ends its lines in a carriage return as well.
  const line = written.replace(/\r$/, "");
  if (line.length > 400 || !PLAIN.test(line)) return line;
  const labelled = line.length <= 160 ? withoutLabel(line, below) : null;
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
  return comma > 0 && /^(?:geen|no|keine|aucune?) /.test(f.slice(comma + 2)) && FORMS.test(f.slice(comma + 2)) && known(f.slice(0, comma), { checks: true });
}
