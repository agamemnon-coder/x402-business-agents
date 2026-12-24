// In place of zod in the free invoice check's bundle (src/check/bundle.ts): src/ap/reading.ts declares the schema of a
// model's reading beside its parser, and the browser's check has no model and never parses with it.
const nothing = () => null;
export const z = { object: nothing, string: nothing };
