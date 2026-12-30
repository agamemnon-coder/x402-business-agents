// The JSON of a file that proves something, and that may come from anybody: read only when it says each thing once and nothing in it
// can be passed over. Used by npm run dossier -- --verify (src/dossier/verify.ts) and by the check of a payment's proof in a ledger
// outside Purser (cloud/scripts/evidenceCheck.ts).
//
// JSON.parse takes the last of two fields with one name and says nothing of the first, which is the one a person reads. And a copy of
// an object, such as the canonical JSON a signature is over, can leave out a field named "__proto__" without a word: what stands in it
// would be neither compared nor hashed.

/** Throws a SyntaxError for what is no JSON, and an Error in words for what two readers could read as two things. */
export function strictJson(text: string): unknown {
  const raw: unknown = JSON.parse(text, (name, value: unknown) => { if (name === "__proto__") throw new Error("it has a field named __proto__, which a program can pass over"); return value; });
  // The same text without its spaces, each string in its one writing.
  if (text.replace(/"[^"\\]*(?:\\.[^"\\]*)*"|\s+/g, (m) => (m.startsWith('"') ? JSON.stringify(JSON.parse(m)) : "")) !== JSON.stringify(raw)) throw new Error("it has a field twice, or a number in another writing");
  return raw;
}
