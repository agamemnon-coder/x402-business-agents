// Costs (22 Dec 2026): what Claude and the services cost this month, as far as something recorded it. No model. A ledger
// that this desk cannot read is "unknown", never nil and never a guess; an estimate says that it is one and where it stands.
import type { Item, Words } from "./api.js";
import { dayOf, DAY_MS } from "./when.js";

/** One ledger's days, UTC day to US dollars; null: it could not be asked. */
export type Ledger = { day: string; usd: number }[] | null;
export interface CostsInput { now: number; growth: Ledger; demo: Ledger; tries: Ledger; caps: { growth: number; demo: number; tries: number } }
export interface Cost { id: string; name: Words; amount: Words | null; says: Words }

/** What the repository's records say (src/business/unitEconomics.ts): test/company-costs.test.ts keeps them the same. */
export const RECORDED = { per_invoice_usd: "0.0276", per_invoice_from: { calls: 17, invoices: 4, day: "2026-11-10" }, workers_plan_usd: 5 } as const;

const usd = (n: number): Words => ({ en: `USD ${n.toFixed(2)}`, nl: `USD ${n.toFixed(2).replace(".", ",")}` });
const month = (now: number): string => new Date(now).toISOString().slice(0, 7);
const sum = (l: NonNullable<Ledger>, m: string): number => l.filter((d) => d.day.startsWith(m)).reduce((a, d) => a + d.usd, 0);
const UNREAD: Words = { en: "The ledger did not answer just now.", nl: "De administratie gaf nu geen antwoord." };

export function costs(c: CostsInput): Cost[] {
  const m = month(c.now), claude = (id: string, name: Words, l: Ledger, cap: number): Cost => ({
    id, name, amount: l && usd(sum(l, m)),
    says: l ? { en: `Claude, this month. At most ${usd(cap).en} a day; then it stops by itself.`, nl: `Claude, deze maand. Hoogstens ${usd(cap).nl} per dag; daarna stopt het vanzelf.` } : UNREAD,
  });
  return [
    claude("demo", { en: "The live demo on the site", nl: "De live demo op de site" }, c.demo, c.caps.demo),
    claude("tries", { en: "The box where a visitor types a task", nl: "Het vak waarin een bezoeker een taak typt" }, c.tries, c.caps.tries),
    claude("growth", { en: "This desk's own agents", nl: "De agents van deze pagina" }, c.growth, c.caps.growth),
    { id: "cloud", name: { en: "Reading invoices in Purser Cloud", nl: "Facturen lezen in Purser Cloud" }, amount: null, says: { en: "This desk cannot read it. Look at the usage in your Claude console.", nl: "Deze pagina kan dat niet lezen. Kijk bij het gebruik in je Claude-console." } },
    { id: "ask", name: { en: "Ask Purser in Purser Cloud", nl: "Vraag Purser in Purser Cloud" }, amount: null, says: { en: "It has its own ledger in the portal. This desk cannot read it.", nl: "Dat heeft een eigen administratie in het portaal. Deze pagina kan die niet lezen." } },
    { id: "hosting", name: { en: "Cloudflare", nl: "Cloudflare" }, amount: null, says: { en: `The bill is in your Cloudflare account. The plan itself starts at USD ${RECORDED.workers_plan_usd} a month.`, nl: `De rekening staat in je Cloudflare-account. Het abonnement zelf begint bij USD ${RECORDED.workers_plan_usd} per maand.` } },
    {
      id: "invoice", name: { en: "Claude per invoice", nl: "Claude per factuur" }, amount: { en: `USD ${RECORDED.per_invoice_usd}`, nl: `USD ${RECORDED.per_invoice_usd.replace(".", ",")}` },
      says: { en: `An estimate from ${RECORDED.per_invoice_from.invoices} test invoices in November. What a pilot company's invoices cost is unknown until one has run.`, nl: `Een schatting van ${RECORDED.per_invoice_from.invoices} testfacturen in november. Wat de facturen van een pilotbedrijf kosten is onbekend tot er een heeft gelopen.` },
    },
  ];
}

const FULL = 0.9, DAYS = 3;
/** Something for the owner only when a day's budget was used up three days in a row: once is a busy day, and it stops by itself. */
export function costItems(c: CostsInput): Item[] {
  const full = (l: Ledger, cap: number) => cap > 0 && Array.from({ length: DAYS }, (_, i) => new Date(c.now - (i + 1) * DAY_MS).toISOString().slice(0, 10)).every((d) => (l?.find((x) => x.day === d)?.usd ?? 0) >= cap * FULL);
  const item = (id: string, name: Words, cap: number): Item => ({
    id: `costs:${id}:${dayOf(c.now)}`, from: "costs", group: "security", due: null, title: { en: `${name.en} used its whole budget three days running`, nl: `${name.nl} gebruikte drie dagen achter elkaar het hele budget` },
    why: { en: `That is ${usd(cap).en} a day. Look whether people use it, or a script does.`, nl: `Dat is ${usd(cap).nl} per dag. Kijk of het mensen zijn, of een script.` }, act: { do: "go", to: "costs", label: { en: "Show the costs", nl: "Toon de kosten" } },
  });
  return [...(full(c.demo, c.caps.demo) ? [item("demo", { en: "The live demo", nl: "De live demo" }, c.caps.demo)] : []), ...(full(c.tries, c.caps.tries) ? [item("tries", { en: "The box for a visitor's task", nl: "Het vak voor een taak" }, c.caps.tries)] : []), ...(full(c.growth, c.caps.growth) ? [item("growth", { en: "This desk", nl: "Deze pagina" }, c.caps.growth)] : [])];
}
