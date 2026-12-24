// The two pages inside "Proof of a period" (./proofPeriod.ts), English and Dutch beside each other: what is in the file,
// and how to check it without Purser. They say what the records say and call it no audit opinion.
export interface ProofFacts {
  company: string; period: string; from: string; to: string; running: boolean; made_at: string; by: string;
  payments: number; checked: number; rules: number; held: number; reviews: number; incidents: number; months: number; events: number; cut: boolean;
  first_row: number; rows: number; before: string; head: string; log_rows: number; log_head: string; key_id: string | null;
}
type Page = Record<"en" | "nl", (f: ProofFacts) => string>;
const time = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

export const START_HERE: Page = {
  en: (f) => `Proof of a period: ${f.period}
${f.company}
${f.from} to ${f.to}${f.running ? " (this period is still running: what came later is not in here)" : ""}

Made on ${time(f.made_at)} by ${f.by}. That it was made is in the company's security events, which every owner can read.
Test money only: no real money moved.

What is in it
  payments.csv            ${f.payments} payments that something happened to in this period. ${f.checked} carry an approval whose signature checks.
  payments/               Per payment a dossier to read (PDF) and to check (JSON): the exact terms, who approved, the
                          passkey's signature, the checks and the log's lines about it.
  rules.csv               ${f.rules} times a payment rule was changed or asked to change.
  held-and-refused.csv    ${f.held} times something was held or refused.
  access-reviews.json     ${f.reviews} times an owner signed off who has access.
  monthly/                ${f.months} monthly reports. One that says "made_now" was made for this file.
  incidents.json          ${f.incidents} data breaches the company wrote down.
  cloud-events.csv        ${f.events} events about access and settings.${f.cut ? " This list is cut off: ask for a shorter period to get all of it." : ""}
  audit/                  The period's part of the audit log: ${f.rows} rows, from row ${f.first_row}.
  SHA256SUMS.txt          The SHA-256 of every other file.${f.key_id ? "\n  signature.json          The same list, signed by the company's key in Purser." : ""}

What it does not say
  This is not an audit opinion. It is what Purser's records say, and nobody outside Purser looked at it.
  ${f.key_id ? "The list of hashes is signed, so nobody can change a file and the list without it showing." : "The files carry hashes, not signed. The hashes show that a file changed after this one was made, but someone who\n  changes a file can change the list too. Keep the SHA-256 of the whole zip somewhere else, on the day you make it."}
  Bank details and names of people are in here. Keep it safe, and give it only to who needs it.

How to check it yourself: HOW-TO-CHECK.txt
`,
  nl: (f) => `Bewijs van een periode: ${f.period}
${f.company}
${f.from} tot en met ${f.to}${f.running ? " (deze periode loopt nog: wat later kwam, staat er niet in)" : ""}

Gemaakt op ${time(f.made_at)} door ${f.by}. Dat het is gemaakt, staat bij de beveiligingsmeldingen van het bedrijf. Elke eigenaar kan die lezen.
Alleen testgeld: er is geen echt geld overgemaakt.

Wat erin zit
  payments.csv            ${f.payments} betalingen waar in deze periode iets mee gebeurde. ${f.checked} hebben een goedkeuring met een handtekening die klopt.
  payments/               Per betaling een dossier om te lezen (PDF) en om te controleren (JSON): de precieze gegevens, wie
                          goedkeurde, de handtekening van de passkey, de controles en de regels uit het logboek.
  rules.csv               ${f.rules} keer werd een betaalregel gewijzigd of werd daarom gevraagd.
  held-and-refused.csv    ${f.held} keer werd iets tegengehouden of geweigerd.
  access-reviews.json     ${f.reviews} keer tekende een eigenaar af wie toegang heeft.
  monthly/                ${f.months} maandverslagen. Staat er "made_now", dan is het voor dit bestand gemaakt.
  incidents.json          ${f.incidents} datalekken die het bedrijf opschreef.
  cloud-events.csv        ${f.events} gebeurtenissen over toegang en instellingen.${f.cut ? " Deze lijst is afgekapt: vraag een kortere periode om alles te krijgen." : ""}
  audit/                  Het deel van het logboek van deze periode: ${f.rows} regels, vanaf regel ${f.first_row}.
  SHA256SUMS.txt          De SHA-256 van elk ander bestand.${f.key_id ? "\n  signature.json          Dezelfde lijst, getekend met de sleutel van het bedrijf in Purser." : ""}

Wat het niet zegt
  Dit is geen oordeel van een accountant. Het is wat er in Purser staat, en niemand buiten Purser keek ernaar.
  ${f.key_id ? "De lijst met hashes is getekend, dus niemand kan een bestand en de lijst wijzigen zonder dat je het ziet." : "De bestanden hebben hashes, geen handtekening. De hashes laten zien dat een bestand later is gewijzigd, maar wie een\n  bestand wijzigt, kan ook de lijst wijzigen. Bewaar de SHA-256 van de hele zip ergens anders, op de dag dat je hem maakt."}
  Er staan bankgegevens en namen van mensen in. Bewaar het veilig en geef het alleen aan wie het nodig heeft.

Zo controleer je het zelf: HOW-TO-CHECK.txt
`,
};

const POWERSHELL = `Get-Content SHA256SUMS.txt | ForEach-Object { $h, $p = $_ -split "  ", 2; if ((Get-FileHash $p).Hash -ne $h) { "\${p}: CHANGED" } }`;
const CHAIN = `{"actor":<actor>,"event":<event>,"payload":<payload_json as it stands>,"seq":<seq>,"subject":<subject>,"ts":<ts>}`;

export const HOW_TO_CHECK: Page = {
  en: (f) => `How to check this file without Purser

1. Did a file change? Open a terminal in the unpacked folder.
   Mac:      shasum -a 256 -c SHA256SUMS.txt
   Linux:    sha256sum -c SHA256SUMS.txt
   Windows:  ${POWERSHELL}
   It names each file that changed. On Windows, no answer means nothing changed.

2. Is the log unbroken? Each line in audit/ is one row. Go through them in order.
   The row's prev_hash is the row_hash of the row before it. The first row here (${f.first_row}) has prev_hash
   ${f.before}
   Its row_hash is the SHA-256, in small hex letters, of prev_hash followed directly by this text, without spaces, each value
   as JSON:
   ${CHAIN}
   ${f.rows ? `The last row here has row_hash\n   ${f.head}` : "Nothing was written in this period, so audit/ is empty and there is no row to go through."}
   The whole log had ${f.log_rows} rows when this file was made, the last with row_hash
   ${f.log_head}
   What came before the period is not in here: only that one hash stands for it. Purser checked the whole log, from its first
   row, before it made this file.

3. Did a person approve exactly this payment? Take payments/<payment>/dossier.json. The approval's receipt holds the
   passkey's public key, the signed data and the signature (ES256). The challenge inside clientDataJSON is the SHA-256 of
   the words "purser/approve/v1" followed directly by the 32 bytes of terms_sha256. Any WebAuthn library checks it. That the public
   key belongs to that person is what Purser recorded: ask the person.
${f.key_id ? `
4. Is the list signed by the company's key? signature.json carries an Ed25519 and an ML-DSA-65 signature. Key: ${f.key_id}
   Compare it with the key Purser shows on its Post-quantum page, where you can also download it as keys.json. Then, in
   Purser's public code: npm run verify-cloud-export -- signature.json --keys keys.json
` : `
4. This file is not signed: this Purser had no signing key when it was made.
`}`,
  nl: (f) => `Zo controleer je dit bestand zonder Purser

1. Is er een bestand gewijzigd? Open een terminal in de uitgepakte map.
   Mac:      shasum -a 256 -c SHA256SUMS.txt
   Linux:    sha256sum -c SHA256SUMS.txt
   Windows:  ${POWERSHELL}
   Je ziet de naam van elk gewijzigd bestand. Krijg je op Windows geen antwoord, dan is er niets gewijzigd.

2. Is het logboek ongebroken? Elke regel in audit/ is een regel van het logboek. Loop ze op volgorde na.
   De prev_hash van een regel is de row_hash van de regel ervoor. De eerste regel hier (${f.first_row}) heeft prev_hash
   ${f.before}
   De row_hash is de SHA-256, in kleine hexletters, van prev_hash met direct daarachter deze tekst, zonder spaties, elke waarde
   als JSON:
   ${CHAIN}
   ${f.rows ? `De laatste regel hier heeft row_hash\n   ${f.head}` : "In deze periode werd niets geschreven. Daarom is audit/ leeg en is er geen regel om na te lopen."}
   Het hele logboek had ${f.log_rows} regels toen dit bestand werd gemaakt, de laatste met row_hash
   ${f.log_head}
   Wat voor de periode kwam, staat hier niet in: alleen die ene hash staat ervoor. Purser controleerde het hele logboek, vanaf
   de eerste regel, voordat dit bestand werd gemaakt.

3. Keurde een mens precies deze betaling goed? Neem payments/<betaling>/dossier.json. In de "receipt" van de goedkeuring staan
   de publieke sleutel van de passkey, de getekende gegevens en de handtekening (ES256). De challenge in clientDataJSON is de
   SHA-256 van de woorden "purser/approve/v1" met direct daarachter de 32 bytes van terms_sha256. Elke WebAuthn-bibliotheek kan dit
   controleren. Dat de sleutel van die persoon is, is wat Purser opschreef: vraag het die persoon.
${f.key_id ? `
4. Is de lijst getekend met de sleutel van het bedrijf? In signature.json staan een Ed25519- en een ML-DSA-65-handtekening.
   Sleutel: ${f.key_id}
   Vergelijk die met de sleutel op de pagina Post-quantum in Purser. Daar kun je hem ook downloaden als keys.json. Daarna,
   in de openbare code van Purser: npm run verify-cloud-export -- signature.json --keys keys.json
` : `
4. Dit bestand is niet getekend: deze Purser had geen sleutel om mee te tekenen toen het werd gemaakt.
`}`,
};
