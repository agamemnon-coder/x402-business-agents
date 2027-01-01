// The months as a sentence writes them, in the two languages: "14 december", "14 December".
export const MONTHS: Readonly<Record<"en" | "nl", readonly string[]>> = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  nl: ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"],
};
