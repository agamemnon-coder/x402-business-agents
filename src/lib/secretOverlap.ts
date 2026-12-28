// A shared secret that changes without missing a message (P04-022): while one is being replaced both count, the present
// one and the next; afterwards one. No keys kept, no network; the Workers and the runner read it.

/** The secrets that count now: the present one and, during a change, the next. Set to the same value (the moment a next one becomes the present one), they are one. */
export const secretsInForce = (present: string | undefined, next: string | undefined): string[] =>
  [...new Set([present, next].filter((s): s is string => !!s))];

/** A runner's secret file: one line, or two during a change. More, or the same one twice, is refused: nobody could say which one is over. */
export function secretsOfFile(text: string, file: string): string[] {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length > 2) throw new Error(`${file} holds ${lines.length} secrets: the present one and, during a change, the next one`);
  if (lines.length === 2 && lines[0] === lines[1]) throw new Error(`${file} holds the same secret twice: a change needs another one`);
  return lines;
}
