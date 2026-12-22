// What the Growth desk may say about Purser (21 Dec 2026; docs/compliance/marketing-outreach.md, "What the message may
// claim"): this list and nothing else. Each line has the committed record behind it and the exact passage of that record
// it rests on; test/growth-claims.test.ts reads every record and fails when the passage is gone, so a line cannot outlive
// its proof. A figure is never typed here: {fact:…} is filled in from docs/evidence/agent-facts.json, which carries each
// figure's own record. The agents choose lines by id; they never write one (./rules.ts refuses any other sentence about
// Purser, whoever wrote it).
import facts from "../../docs/evidence/agent-facts.json" with { type: "json" };

export type Lang = "en" | "nl";
export interface Claim { id: string; en: string; nl: string; record: string; proof: string }

const REPO_BLOB = "https://github.com/agamemnon-coder/x402-business-agents/blob/main/";
/** A record's page on GitHub, for the owner to open beside the draft. */
export const recordUrl = (path: string): string => `${REPO_BLOB}${path}`;

const fact = (id: string): string => {
  const f = facts.facts.find((x) => x.id === id);
  if (!f) throw new Error(`docs/evidence/agent-facts.json has no fact ${id}`);
  return String(f.value);
};
/** The record a fact rests on, so a line's link always goes to the run its figure comes from. */
const recordOf = (id: string): string => facts.facts.find((x) => x.id === id)!.record;
const ofNl = (v: string): string => v.replace(" of ", " van de ");

export const CLAIMS: readonly Claim[] = [
  {
    id: "agents-propose", record: "docs/who-does-what.md", proof: "Claude's agents propose, Purser's code checks",
    en: "Purser's agents read supplier invoices and propose the payments. Purser's code checks every proposal.",
    nl: "De agents van Purser lezen leveranciersfacturen en stellen de betalingen voor. De code van Purser controleert elk voorstel.",
  },
  {
    id: "cfo-signs", record: "docs/assurance.md", proof: "Above its limit, an agent's payment needs the CFO's passkey signature over the exact terms.",
    en: "Above the limit you set in Purser, nothing is paid until your CFO signs the exact terms with a passkey (Face ID).",
    nl: "Boven de limiet die u in Purser instelt, wordt niets betaald voordat uw CFO de exacte voorwaarden tekent met een passkey (Face ID).",
  },
  {
    id: "one-cent", record: "docs/assurance.md", proof: "One cent changed after the signature is refused.",
    en: "If one cent changes after that signature, Purser refuses the payment.",
    nl: "Verandert er na die handtekening één cent, dan weigert Purser de betaling.",
  },
  {
    id: "duplicates", record: "docs/assurance.md", proof: "An invoice already paid is refused, however its number is written; a new IBAN is blocked until a person records",
    en: "Purser refuses an invoice that is already paid, and holds a changed bank account until a person has confirmed it.",
    nl: "Purser weigert een factuur die al betaald is, en betaalt niet op een gewijzigd rekeningnummer totdat iemand het heeft bevestigd.",
  },
  {
    id: "attacks", record: recordOf("attacks-stopped"), proof: "",
    en: `In Purser's own attack report, ${fact("attacks-stopped")} attacks on the payment path were stopped, on test money.`,
    nl: `In het eigen aanvalsrapport van Purser zijn ${ofNl(fact("attacks-stopped"))} aanvallen op betalingen tegengehouden, met testgeld.`,
  },
  {
    id: "pilot", record: "cloud/src/pilotWindow.ts", proof: "PILOT_WINDOW = { days: 30, invoices: 100 }",
    en: "A Purser pilot runs 30 days, for up to 100 of your own invoices, on test money.",
    nl: "Een pilot met Purser duurt 30 dagen, voor maximaal 100 van uw eigen facturen, met testgeld.",
  },
];
export const claimById = (id: string): Claim | undefined => CLAIMS.find((c) => c.id === id);
/** The lines a message takes when no agent chose: what it does, and who decides. */
export const DEFAULT_CLAIMS: readonly string[] = ["agents-propose", "cfo-signs"];

/** Said in every message and post, in these words. Its record: the fact "money" (test money only, no customer yet). */
export const SANDBOX_LINE: Record<Lang, string> = {
  en: "Purser runs in a sandbox with test money only: no real payments are made.",
  nl: "Purser draait in een sandbox met alleen testgeld: er worden geen echte betalingen gedaan.",
};
/** For posts and articles. The same record. */
export const NO_CUSTOMERS_LINE = "Purser has no customers yet.";
export const MONEY_FACT = { value: fact("money"), record: "docs/evidence/agent-facts.json" };
/** The attack figure as its record's fact has it (the claim "attacks" is held to it by the test). */
export const ATTACKS_FACT = { value: fact("attacks-stopped"), record: recordOf("attacks-stopped") };
