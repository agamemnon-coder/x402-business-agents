// Does a text hold this number (a phone, a card, a code), whole or one of its groups of three digits or more? Asked of a text
// that also carries ids and hashes: those hold any three digits by chance (a random company id with "555" in it turned a run red on
// 29 December 2026), so a group counts only where it stands by itself, and the whole number counts however it is spaced.
export function holdsNumber(text: string, number: string): boolean {
  const groups = number.split(/\D+/).filter((g) => g.length >= 3), whole = number.replace(/\D/g, "");
  if (!groups.length) throw new Error("a number of three digits or more");
  if (whole.length >= 7 && text.replace(/(?<=\d)[ .\-]+(?=\d)/g, "").includes(whole.slice(-7))) return true;
  return groups.some((g) => new RegExp(`(?<![0-9A-Za-z])${g}(?![0-9A-Za-z])`).test(text));
}
