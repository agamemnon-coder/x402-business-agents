// The one page to print (/tools/breach-card, and docs/compliance/breach-card.nl.html and .en.html from the same words,
// npm run breach:pages): the first hour, the first day, the first three days. On paper, because the laptop may be what is
// gone. It holds nothing secret. A4, one side; nothing under 10.5pt.
import { AP_FORM, AP_PHONE, type Lang } from "../../../src/breach/law.js";
import { DESK_CSS } from "./page.js";

export const BREACH_CARD_PATH = "/tools/breach-card";
export const breachCardCsp = (n: string) => `default-src 'none'; style-src 'nonce-${n}'; font-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`;

const DESK = "https://app.purseragent.com/tools/breach-desk";
interface Part { h: string; steps: string[] }
const CARD: Record<Lang, { title: string; lede: string; parts: Part[]; rules: { h: string; list: string[] }; blanks: { h: string; list: string[] }; foot: string }> = {
  nl: { title: "Er is misschien iets gelekt", lede: "Hang dit op of leg het in een la. Je hoeft niets te onthouden: doe wat er staat, van boven naar beneden.",
    parts: [
      { h: "Het eerste uur", steps: [
        `Pak een ander apparaat met je beheer-passkey. Open ${DESK.replace("https://", "")}.`,
        "Druk op ‘Er is misschien iets gelekt’. Beantwoord de vragen, één per scherm. ‘Weet ik niet’ is een goed antwoord.",
        "Druk op starten. Het stopt wat kan, bewaart het bewijs en schrijft de tijd op.",
        "Doe wat alleen jij kunt: een laptop op afstand wissen, een sleutel vervangen.",
        "Wis zelf niets en zet niets terug. Dat is bewijs.",
        "Lukt de pagina niet? Haal Purser Cloud offline: Cloudflare, Worker purser-cloud, Settings, Domains & Routes, verwijder app.purseragent.com. De gegevens blijven staan. Schrijf de tijd hier op: ____ : ____" ] },
      { h: "De eerste dag", steps: [
        "Laat tellen wat er te bereiken was, per klant.",
        "Beslis: weet je redelijk zeker dat persoonsgegevens zijn geraakt? Dat moment start de klok. Schrijf je reden op.",
        "Licht elke geraakte klant in, apart, met wat je nu weet. Wacht niet tot je alles weet.",
        "Vertel een klant nooit iets over een andere klant." ] },
      { h: "De eerste drie dagen", steps: [
        `Gaat het om Pursers eigen gegevens? Meld het binnen 72 uur bij de AP: ${AP_FORM.replace("https://www.", "")}. Voorlopig melden mag. Bewaar het nummer.`,
        "Niet melden mag alleen als een risico voor mensen onwaarschijnlijk is. Leg de reden vast.",
        "Hoog risico voor mensen? Vertel het ze zelf, in gewone taal.",
        "Stuur klanten wat je er nog bij weet. Hef de bevriezing op als het veilig is.",
        "Schrijf op wat je leerde en sluit de zaak." ] } ],
    rules: { h: "Goed om te weten", list: ["Bij gegevens van een klant beslist de klant of er wordt gemeld. Jij licht de klant in, zonder onredelijke vertraging.", "Beloof geen aantal uren, behalve als dat in een getekende overeenkomst staat.", "Weekend, ziekte of drukte is voor de AP geen reden om te laat te zijn.", `Vragen aan de AP: ${AP_PHONE}. Melden kan alleen online.`] },
    blanks: { h: "Vul nu vast in", list: ["Jurist", "Wie helpt als jij niet kunt", "Verzekeraar en polisnummer", "Waar de tweede passkey ligt"] },
    foot: "Geen juridisch advies. Bronnen, gelezen op 24 december 2026: docs/compliance/breach-law.md. Oefen met npm run breach:drill, of druk op de pagina op ‘Eerst oefenen’." },
  en: { title: "Something may have leaked", lede: "Put this on the wall or in a drawer. You need to remember nothing: do what it says, from top to bottom.",
    parts: [
      { h: "The first hour", steps: [
        `Take another device that has your admin passkey. Open ${DESK.replace("https://", "")}.`,
        "Press ‘Something may have leaked’. Answer the questions, one per screen. ‘I do not know’ is a good answer.",
        "Press start. It stops what it can, keeps the evidence and writes down the time.",
        "Do what only you can do: wipe a laptop from afar, replace a key.",
        "Delete nothing yourself and restore nothing. It is evidence.",
        "Does the page not work? Take Purser Cloud offline: Cloudflare, Worker purser-cloud, Settings, Domains & Routes, remove app.purseragent.com. The data stays. Write the time here: ____ : ____" ] },
      { h: "The first day", steps: [
        "Have it count what could be reached, for each customer.",
        "Decide: are you reasonably certain that personal data was touched? That moment starts the clock. Write down why.",
        "Tell each customer it touches, one by one, with what you know now. Do not wait until you know it all.",
        "Never tell a customer anything about another." ] },
      { h: "The first three days", steps: [
        `Is it Purser's own data? Report it to the AP within 72 hours: ${AP_FORM.replace("https://www.", "")}. A preliminary report is fine. Save the number.`,
        "You may leave it unreported only if a risk to people is unlikely. Record the reason.",
        "A high risk to people? Tell them yourself, in plain words.",
        "Send customers what you learned since. Lift the freeze when it is safe.",
        "Write down what you learned and close the case." ] } ],
    rules: { h: "Good to know", list: ["For a customer's data, the customer decides whether to report. You tell the customer, without undue delay.", "Promise no number of hours, unless a signed agreement holds one.", "To the AP, a weekend, illness or being busy is no reason to be late.", `Questions to the AP: ${AP_PHONE}. Reporting is online only.`] },
    blanks: { h: "Fill in now", list: ["Lawyer", "Who helps when you cannot", "Insurer and policy number", "Where the second passkey is"] },
    foot: "Not legal advice. Sources, read on 24 December 2026: docs/compliance/breach-law.md. Practise with npm run breach:drill, or press ‘Practise first’ on the page." },
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const CSS = `${DESK_CSS}
main{max-width:860px;margin:0 auto;padding:28px 20px 48px}h2{margin:22px 0 6px;padding-top:14px;border-top:2px solid var(--text);font-size:21px}ol,ul{margin:0;padding-left:26px}li{margin:6px 0}li::marker{font-weight:640}
.blank{display:grid;grid-template-columns:auto 1fr;gap:10px 14px;align-items:end;margin:0}.blank dd{margin:0;border-bottom:1px solid var(--text);height:28px}.foot{margin:22px 0 0;color:var(--muted)}
@media print{@page{size:A4;margin:12mm 15mm}:root{color-scheme:light;--bg:#fff;--surface:#fff;--text:#000;--muted:#000;--accent:#000}html,body{font-size:10.5pt;line-height:1.36}main{padding:0;max-width:none}h1{font-size:23pt}h2{font-size:13.5pt;margin:9pt 0 3pt;padding-top:5pt}li{margin:2.6pt 0}.foot{margin-top:9pt}.blank dd{height:18pt}section{break-inside:avoid}}`;

/** nonce null: a file on its own (docs/compliance), with no address to load a font from. */
export function breachCard(l: Lang, nonce: string | null): string {
  const c = CARD[l], css = nonce ? CSS : CSS.replace(/@font-face\{[^}]*\}\n?/, "");
  return `<!doctype html>
<html lang="${l}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="robots" content="noindex">
<title>${esc(c.title)} · Purser</title><style${nonce ? ` nonce="${nonce}"` : ""}>${css}</style></head><body><main>
<h1>${esc(c.title)}</h1><p>${esc(c.lede)}</p>
${c.parts.map((p) => `<section><h2>${esc(p.h)}</h2><ol>${p.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol></section>`).join("\n")}
<section><h2>${esc(c.rules.h)}</h2><ul>${c.rules.list.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></section>
<section><h2>${esc(c.blanks.h)}</h2><dl class="blank">${c.blanks.list.map((s) => `<dt>${esc(s)}</dt><dd></dd>`).join("")}</dl></section>
<p class="foot">${esc(c.foot)}</p>
</main></body></html>
`;
}
