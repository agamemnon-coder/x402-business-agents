// npm run innovationhub: the one page with which the owner asks DNB and AFM, through their InnovationHub, which way of paying
// needs a licence (22 Dec 2026). Writes docs/compliance/innovationhub.md, its three drawings and the same page as a PDF to
// send. The owner reads it, changes it and sends it: nothing here sends. It says what Purser is today and asks; it holds no
// opinion on the law. `-- --no-pdf` leaves the PDF as it is (it needs a browser).
import { mkdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

export const HUB_PAGE = "docs/compliance/innovationhub.md", HUB_DIR = "docs/compliance/innovationhub";
interface Way { file: string; title: string; today: string; steps: readonly [string, string][]; arrows: readonly string[]; money: string; signs: string; sends: string }

/** Who holds the money, who signs and who sends, for each way: the three things the answer turns on. */
export const WAYS: readonly Way[] = [
  {
    file: "bestand.svg", title: "1. Een betaalbestand", today: "Gebouwd. Nog geen bank heeft een bestand ontvangen.",
    steps: [["Purser", "maakt een SEPA-bestand"], ["Het bedrijf", "uploadt het zelf"], ["De eigen bank", "vraagt akkoord en betaalt"]], arrows: ["bestand", "bestand"],
    money: "De bank van het bedrijf. Nooit Purser.", signs: "De financieel verantwoordelijke, eerst in Purser en daarna bij de bank.", sends: "Het bedrijf zelf. Purser heeft geen verbinding met de bank.",
  },
  {
    file: "koppeling.svg", title: "2. Een betaling via een koppeling", today: "Gebouwd met Airwallex, alleen in de testomgeving. Met banken is er geen koppeling.",
    steps: [["Purser", "stuurt de getekende betaling"], ["De koppeling", "met toestemming van het bedrijf"], ["De eigen rekening", "bank of betaalinstelling betaalt"]], arrows: ["opdracht", "opdracht"],
    money: "De bank of betaalinstelling van het bedrijf. Nooit Purser.", signs: "De financieel verantwoordelijke, in Purser. Of de bank daarna nog akkoord vraagt, hangt van de koppeling af.", sends: "Purser, met de toestemming die het bedrijf gaf.",
  },
  {
    file: "saldo.svg", title: "3. Alleen saldo en afschriften tonen", today: "Gebouwd met Airwallex, alleen in de testomgeving.",
    steps: [["De eigen rekening", "bank of betaalinstelling"], ["De koppeling", "met toestemming van het bedrijf"], ["Purser", "toont saldo en afschriften"]], arrows: ["gegevens", "gegevens"],
    money: "De bank of betaalinstelling van het bedrijf. Nooit Purser.", signs: "Niemand: er gaat geen geld weg.", sends: "Niemand. Purser leest alleen.",
  },
];
const TODAY = [
  "Purser is een eenmanszaak in Nederland (KvK 99470160) met één persoon.",
  "Purser leest inkoopfacturen en stelt betalingen voor. Boven een limiet tekent de financieel verantwoordelijke van het bedrijf elke betaling zelf, op de telefoon.",
  "Er is alleen testgeld: de testomgeving van Airwallex en een testnetwerk. Purser heeft geen klanten, geen vergunning en heeft nooit geld van een ander gehad.",
];
export const QUESTIONS = [
  "Is weg 1 een betaaldienst, als Purser alleen het bestand maakt?",
  "Is weg 2 een betaalinitiatiedienst? Maakt het uit of een partij met vergunning de koppeling levert?",
  "Is weg 3 een rekeninginformatiedienst, als Purser dit voor andere bedrijven doet?",
  "Met welke weg kan een klein bedrijf als Purser het eerst beginnen, en wat is daarvoor nodig?",
];
/** The repository is public, so it holds a placeholder. `--name "…" --out <dir>` writes the copy to send, outside it. */
const OWNER = "[naam van de eigenaar]", sign = (name: string) => [name, "Purser, KvK 99470160", "https://purseragent.com"];
const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

/** Three boxes and two arrows on its own light ground, so it reads the same in a dark page, on paper and in a mail. */
export function drawing(w: Way): string {
  const box = (i: number) => { const x = 16 + i * 256, [a, b] = w.steps[i]!, own = a === "Purser"; return `<rect x="${x}" y="24" width="192" height="80" rx="12" fill="${own ? "#0b1c2c" : "#ffffff"}" stroke="#0b1c2c" stroke-width="1.5"/><text x="${x + 96}" y="58" font-size="17" font-weight="700" fill="${own ? "#ffffff" : "#0b1c2c"}">${esc(a)}</text><text x="${x + 96}" y="82" font-size="12" fill="${own ? "#d5e0e6" : "#46596a"}">${esc(b)}</text>`; };
  const arrow = (i: number) => { const x = 212 + i * 256; return `<path d="M${x} 64h48m-9-6 9 6-9 6" fill="none" stroke="#007f78" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><text x="${x + 24}" y="50" font-size="11" fill="#46596a">${esc(w.arrows[i]!)}</text>`; };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 736 128" width="736" height="128" role="img" aria-label="${esc(`${w.title}: ${w.steps.map((s) => s.join(" ")).join(", dan ")}`)}"><rect width="736" height="128" rx="14" fill="#eef4f5"/><g font-family="Arial, Helvetica, sans-serif" text-anchor="middle">${[0, 1, 2].map(box).join("")}${[0, 1].map(arrow).join("")}</g></svg>\n`;
}

export const hubPage = (name = OWNER): string => `# One page for the InnovationHub of DNB and AFM

**A draft for the owner to read, change and send personally.** It asks one free question: which way of paying needs a
licence, so that Purser knows what it may start with. It says what Purser is on 22 December 2026 and gives no opinion on
the law; Purser's own reading is in [financial-regulation.md](financial-regulation.md). As a PDF of one page:
[innovationhub.pdf](innovationhub/innovationhub.pdf).

To send it: open the PDF on the phone, share it, and use the contact form or address on the InnovationHub's page at DNB or
AFM. When it is sent, write the day under
[Tasks without a date](regulatory-perimeter.md#tasks-without-a-date).

Made by \`npm run innovationhub\` ([scripts/innovationhub.ts](../../scripts/innovationhub.ts)); change it there.

---

## Vraag aan de InnovationHub: welke weg heeft een vergunning nodig?

${TODAY.map((t) => `- ${t}`).join("\n")}

Purser wil straks met echt geld werken. Er zijn drie wegen. Bij geen ervan staat er geld op een rekening van Purser.

${WAYS.map((w) => `### ${w.title}

![${w.title}: ${w.steps.map((s) => s.join(" ")).join(", dan ")}](innovationhub/${w.file})

- **Wie heeft het geld:** ${w.money}
- **Wie tekent:** ${w.signs}
- **Wie verstuurt:** ${w.sends}
- **Vandaag:** ${w.today}
`).join("\n")}
### De vragen

${QUESTIONS.map((q, i) => `${i + 1}. ${q}`).join("\n")}

${sign(name).join("<br>\n")}
`;

/** The Dutch part alone, on one sheet. */
export const hubHtml = (name = OWNER): string => `<!doctype html><html lang="nl"><head><meta charset="utf-8"><title>Vraag aan de InnovationHub</title><style>
@page { size: A4; margin: 12mm 17mm; } body { font: 9.6pt/1.36 Arial, Helvetica, sans-serif; color: #0b1c2c; margin: 0; } h1 { font-size: 17pt; margin: 0 0 8px; line-height: 1.15; } h2 { font-size: 11pt; margin: 11px 0 5px; } p { margin: 6px 0; } ul, ol { margin: 4px 0; padding-left: 17px; } svg { width: 84%; height: auto; display: block; margin-bottom: 5px; } dl { display: grid; grid-template-columns: 34mm 1fr; gap: 1px 8px; margin: 0; } dt { color: #46596a; } dd { margin: 0; }
</style></head><body><h1>Vraag aan de InnovationHub: welke weg heeft een vergunning nodig?</h1><ul>${TODAY.map((t) => `<li>${esc(t)}</li>`).join("")}</ul><p>Purser wil straks met echt geld werken. Er zijn drie wegen. Bij geen ervan staat er geld op een rekening van Purser.</p>
${WAYS.map((w) => `<h2>${esc(w.title)}</h2>${drawing(w)}<dl><dt>Wie heeft het geld</dt><dd>${esc(w.money)}</dd><dt>Wie tekent</dt><dd>${esc(w.signs)}</dd><dt>Wie verstuurt</dt><dd>${esc(w.sends)}</dd><dt>Vandaag</dt><dd>${esc(w.today)}</dd></dl>`).join("\n")}
<h2>De vragen</h2><ol>${QUESTIONS.map((q) => `<li>${esc(q)}</li>`).join("")}</ol><p>${sign(name).map(esc).join("<br>")}</p></body></html>`;

if (process.argv[1]?.endsWith("innovationhub.ts")) {
  const { values: o } = parseArgs({ options: { "no-pdf": { type: "boolean" }, name: { type: "string" }, out: { type: "string" } } });
  if (Boolean(o.name) !== Boolean(o.out)) throw new Error("--name and --out go together: the filled copy never goes into the repository");
  const root = resolve(o.out ?? "."), inside = relative(process.cwd(), root);
  if (o.name && !inside.startsWith("..") && !isAbsolute(inside)) throw new Error("--out must be outside the repository");
  const dir = join(root, o.out ? "innovationhub" : HUB_DIR), md = o.out ? join(root, "innovationhub.md") : HUB_PAGE;
  mkdirSync(dir, { recursive: true });
  writeFileSync(md, hubPage(o.name));
  for (const w of WAYS) writeFileSync(join(dir, w.file), drawing(w));
  if (!o["no-pdf"]) {
    const { chromium } = await import("playwright"), b = await chromium.launch();
    try { const p = await b.newPage(); await p.setContent(hubHtml(o.name)); await p.pdf({ path: join(dir, "innovationhub.pdf"), preferCSSPageSize: true, printBackground: true, tagged: true }); } finally { await b.close(); }
  }
  console.log(`${md}, ${WAYS.length} drawings${o["no-pdf"] ? "" : " and the PDF"} written.`);
}
