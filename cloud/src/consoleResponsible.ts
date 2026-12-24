// "Who is responsible for what" (#/responsible; 24 Dec 2026): ten plain lines, in English and Dutch, for the four parties of
// a payment: the company, Purser, the bank and the maker of the AI. Each line says no more than a clause of the pilot
// agreement does, and names that clause; test/responsible.test.ts holds every line to the words of
// its clause in both languages. The clauses are the agreement, these lines are not: the page says so, and links to them.
// Where the agreement is silent the page is silent too; nothing here fills a gap, promises or limits anything.

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export type Party = "you" | "purser" | "bank" | "ai";
/** `clause`: of the pilot agreement (docs/compliance/templates/pilot-agreement.md and pilotovereenkomst.md). */
export interface ResponsibleLine { party: Party; clause: string; en: string; nl: string; /** Words the clause itself holds, per language. */ holds: { en: string; nl: string } }

export const RESPONSIBLE_LINES: readonly ResponsibleLine[] = [
  { party: "you", clause: "4.2", en: "You decide who may approve payments, and you set the limits.", nl: "Jij bepaalt wie betalingen mag goedkeuren en stelt de limieten in.", holds: { en: "The company decides who may approve, sets and changes its limits", nl: "De onderneming bepaalt wie mag goedkeuren, stelt haar limieten in en wijzigt ze" } },
  { party: "you", clause: "4.2", en: "You are responsible for every payment your approvers approve, and for the limits you set.", nl: "Jij bent verantwoordelijk voor elke betaling die jouw goedkeurders goedkeuren, en voor de limieten die je instelt.", holds: { en: "remains responsible for every payment its approvers authorise and for the limits it sets", nl: "blijft verantwoordelijk voor iedere betaling die haar goedkeurders goedkeuren en voor de limieten die zij instelt" } },
  { party: "you", clause: "4.1", en: "Above your limits, a payment needs the passkey of your own approver, for exactly that payment.", nl: "Boven jouw limieten heeft een betaling de passkey van je eigen goedkeurder nodig, voor precies die betaling.", holds: { en: "given with their own passkey over the exact terms of that payment", nl: "gegeven met diens eigen passkey over de exacte voorwaarden van die betaling" } },
  { party: "you", clause: "5.2", en: "You check what you rely on.", nl: "Jij controleert waarop je vertrouwt.", holds: { en: "The company checks what it relies on", nl: "De onderneming controleert waarop zij vertrouwt" } },
  { party: "purser", clause: "4.2", en: "Purser never approves a payment for you.", nl: "Purser keurt nooit een betaling voor jou goed.", holds: { en: "Purser never approves a payment for the company", nl: "Purser keurt nooit een betaling goed voor de onderneming" } },
  { party: "purser", clause: "3.2", en: "Purser is software. It never holds, receives or sends your money.", nl: "Purser is software. Het houdt, ontvangt of verstuurt nooit jouw geld.", holds: { en: "Purser is software; it never holds, receives or transmits the company's money", nl: "Purser is software; het houdt, ontvangt of verstuurt nooit het geld van de onderneming" } },
  { party: "purser", clause: "9", en: "In the pilot you get Purser as it is, for free and with test money. There is no promise that it makes no mistakes.", nl: "In de pilot krijg je Purser zoals het is, gratis en met testgeld. Er is geen belofte dat het geen fouten maakt.", holds: { en: "as is and as available", nl: "geleverd in de staat waarin hij is" } },
  { party: "bank", clause: "6.1", en: "The bank carries out the payment under its own terms, between you and the bank.", nl: "De bank voert de betaling uit onder haar eigen voorwaarden, tussen jou en de bank.", holds: { en: "that provider's own terms govern the execution", nl: "gelden voor de uitvoering de eigen voorwaarden van die aanbieder" } },
  { party: "bank", clause: "6.2", en: "Purser is not responsible for what the bank does, or for when it cannot be reached.", nl: "Purser is niet verantwoordelijk voor wat de bank doet, of voor als ze niet bereikbaar is.", holds: { en: "is not responsible for the payment provider's acts or availability", nl: "is niet verantwoordelijk voor het handelen of de beschikbaarheid van de betaaldienstverlener" } },
  { party: "ai", clause: "5.1", en: "The AI is Claude, made by Anthropic. What it writes is advice, not a decision, and it can be wrong.", nl: "De AI is Claude, gemaakt door Anthropic. Wat die schrijft is advies, geen besluit, en kan fout zijn.", holds: { en: "advice to the company's people, not a decision", nl: "advies aan de mensen van de onderneming, geen besluit" } },
];

export const RESPONSIBLE_WORDS = {
  en: { h: "Who is responsible for what", lede: "Ten lines from the pilot agreement, in plain words.", you: "You", purser: "Purser", bank: "The bank", ai: "The maker of the AI", clause: "Clause {n}", law: "The agreement itself counts, not this page. It is a draft that no lawyer has reviewed yet.", read: "Read the agreement", more: "What the agreement does not say, this page does not say either. Ask before you sign.", see: "For one payment: open it and choose \"Who decided this\".", set_h: "When something goes wrong", set_p: "Who is responsible for what, and every payment that was wrong.", set_cases: "What went wrong" },
  nl: { h: "Wie is waarvoor verantwoordelijk", lede: "Tien regels uit de pilotovereenkomst, in gewone woorden.", you: "Jij", purser: "Purser", bank: "De bank", ai: "De maker van de AI", clause: "Artikel {n}", law: "De overeenkomst zelf telt, niet deze pagina. Het is een concept dat nog geen advocaat heeft bekeken.", read: "Lees de overeenkomst", more: "Wat de overeenkomst niet zegt, zegt deze pagina ook niet. Vraag het voordat je tekent.", see: "Voor één betaling: open haar en kies \"Wie besliste dit\".", set_h: "Als er iets misgaat", set_p: "Wie waarvoor verantwoordelijk is, en elke betaling die fout was.", set_cases: "Wat er misging" },
} as const;

export const RESPONSIBLE_JS = String.raw`
// --- Who is responsible for what (24 Dec 2026; ./consoleResponsible.ts) ------------------------------------------------
const RSW=` + json(RESPONSIBLE_WORDS) + String.raw`,RS_LINES=` + json(RESPONSIBLE_LINES.map(({ party, clause, en, nl }) => ({ party, clause, en, nl }))) + String.raw`;
const rsw=(k,v)=>vxw(RSW,k,v);
async function responsibleView(){title(rsw('h'));
  const part=(p)=>el('div','dc-row',[el('h2','',rsw(p)),el('div','',RS_LINES.filter((l)=>l.party===p).map((l)=>el('p','',[l[NL?'nl':'en']+' ',el('span','rs-c',rsw('clause',{n:l.clause}))])))]);
  const a=el('a','btn',rsw('read'));a.href=PP_DOCS+'compliance/templates/'+(NL?'pilotovereenkomst.md':'pilot-agreement.md');a.target='_blank';a.rel='noopener noreferrer';
  view().replaceChildren(el('div','dc',[head(rsw('h'),rsw('lede')),...['you','purser','bank','ai'].map(part),el('div','rs-end',[el('p','',rsw('law')),el('p','',rsw('more')),el('p','',rsw('see')),el('div','row2',[a])])]))}
function trustSettings(m){if(!CFG.engine||!m||m.kind!=='session')return null;
  const a=el('a','btn',rsw('h')),b=el('a','btn',rsw('set_cases'));a.href='#/responsible';b.href='#/cases';return settingsCard([settingsRow(rsw('set_h'),rsw('set_p'),el('div','row2',[a,b]))],{id:'when-wrong'})}
`;

export const RESPONSIBLE_CSS = `
.rs-c { white-space: nowrap; font-size: 14px; color: var(--muted); } .rs-end { border-top: 1px solid var(--border); padding: 16px 0; } .rs-end p { font-size: 16px; line-height: 1.5; margin: 0 0 8px; }
`;
