// How long a prompt is for a bill's worst case (25 Dec 2026, P18-022). Every ceiling on what a model may cost counts one
// token per three characters, which is more than ordinary text takes. Text that is not ordinary takes far more: an emoji
// or a rare script is up to one token for each of its UTF-8 bytes, so an invoice written in them was let through at a
// tenth of what it could cost. Here every character outside ASCII counts as all its bytes, a token each; ASCII counts as
// before. What ASCII can still take above a third is counted when the action is settled at what it really cost
// (cloud/src/engine/spend.ts). Pure, no import: the cloud Worker carries it without the engine.

/** The text's length in characters, three of which are a token at most: ASCII as it is, anything else three for each UTF-8 byte. */
export function promptSize(text: string): number {
  let n = text.length;
  for (const m of text.matchAll(/[\u0080-\u{10ffff}]+/gu)) n += new TextEncoder().encode(m[0]).length * 3 - m[0].length;
  return n;
}
