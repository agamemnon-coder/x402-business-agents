/** A value of a test inside code that a page runs: as JSON, with what could end the script or a line written as an escape. */
export const inScript = (v: unknown): string => JSON.stringify(v).replace(/[<>\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
