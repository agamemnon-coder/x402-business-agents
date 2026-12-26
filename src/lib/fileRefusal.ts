// What a person reads when the malware scan refuses a file (24 Dec 2026). The scan and the inbox say it for a log
// ("a PDF with active content (/EmbeddedFile) ... npm run payables -- quarantine"); a normal German or French e-invoice
// (ZUGFeRD, Factur-X) is refused that way, so its owner gets a plain sentence and what to do. Words only: the scan
// (./fileScan.ts) decides, and nothing here takes a file in.
export const FILE_REFUSED = {
  inside: {
    en: "This PDF has another file inside it. Purser does not open files like that, so nothing was filed. Ask the supplier for a PDF without it, or print it to a new PDF and upload that one.",
    nl: "In deze pdf zit nog een ander bestand. Purser opent zulke bestanden niet, dus er is niets ingelezen. Vraag de leverancier om een pdf zonder dat bestand, of print hem naar een nieuwe pdf en upload die.",
  },
  locked: {
    en: "This PDF is locked, so Purser cannot check it and nothing was filed. Ask the supplier for a PDF without a lock, or print it to a new PDF and upload that one.",
    nl: "Deze pdf zit op slot. Purser kan hem niet controleren, dus er is niets ingelezen. Vraag de leverancier om een pdf zonder slot, of print hem naar een nieuwe pdf en upload die.",
  },
  active: {
    en: "This PDF can do things by itself when you open it. Purser does not take files like that, so nothing was filed. Ask the supplier for a plain PDF.",
    nl: "Deze pdf kan uit zichzelf dingen doen als je hem opent. Purser neemt zulke bestanden niet aan, dus er is niets ingelezen. Vraag de leverancier om een gewone pdf.",
  },
  unchecked: {
    en: "Purser cannot check all of this PDF, so nothing was filed. Ask the supplier to send it again, or print it to a new PDF and upload that one.",
    nl: "Purser kan deze pdf niet helemaal controleren, dus er is niets ingelezen. Vraag de leverancier hem opnieuw te sturen, of print hem naar een nieuwe pdf en upload die.",
  },
  virus: {
    en: "The virus check stopped this file, so nothing was filed. Do not open it. Call the supplier on a number you already have and ask if they sent it.",
    nl: "De viruscontrole hield dit bestand tegen, dus er is niets ingelezen. Open het niet. Bel de leverancier op een nummer dat je al had en vraag of het van hen komt.",
  },
  hidden: {
    en: "There is something else hidden in this file, so Purser does not take it and nothing was filed. Ask the supplier for a plain PDF.",
    nl: "In dit bestand zit iets anders verstopt. Purser neemt het niet aan, dus er is niets ingelezen. Vraag de leverancier om een gewone pdf.",
  },
  // An e-mail's attachment of a kind Purser never opens (./closedFormats.ts, 25 Dec 2026).
  format: {
    en: "Purser does not open Word files, spreadsheets, archives or programs, so nothing was filed. Ask the supplier for a PDF.",
    nl: "Purser opent geen Word-bestanden, spreadsheets, archieven of programma's, dus er is niets ingelezen. Vraag de leverancier om een pdf.",
  },
  away: {
    en: "The virus check does not work right now, so nothing was filed. Try again later.",
    nl: "De viruscontrole werkt nu niet, dus er is niets ingelezen. Probeer het later opnieuw.",
  },
} as const;
export type FileRefusal = keyof typeof FILE_REFUSED;

/** Which refusal the scan's own finding (./fileScan.ts, ../ap/avScanner.ts) is. One not known here is still a refusal. */
export function refusalOf(finding: string): FileRefusal {
  if (/^a PDF with a file attached inside it/.test(finding)) return "inside";
  if (/^an attachment Purser never opens/.test(finding)) return "format";
  if (/active content/.test(finding)) return "active";
  if (/encrypted PDF/.test(finding)) return "locked";
  if (/EICAR|^the virus scanner found/.test(finding)) return "virus";
  if (/^PURSER_AV_URL|virus scanner/.test(finding)) return "away";
  return /^(an image|XML|a PDF that is also)/.test(finding) ? "hidden" : "unchecked";
}

/**
 * The scan's refusal in what the inbox threw (src/ap/inbox.ts: where the file is kept
 * apart, then "nothing was filed"), or null when it threw something else. The file's name comes first and anyone chooses it, so the
 * last finding counts. Pure.
 */
export function scanRefusal(said: string): FileRefusal | null {
  const m = /^[\s\S]*was refused by the malware scan: ([\s\S]*) \(kept apart for review as [^()]*\); nothing was filed$/.exec(said);
  return m ? refusalOf(m[1]!) : null;
}
