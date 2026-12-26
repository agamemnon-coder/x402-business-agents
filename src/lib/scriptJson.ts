// A value as JSON inside a script: nothing in it can end the script's tag, start a comment in the page, or break a line.
const CODE = (c: string): string => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`;
export const scriptJson = (v: unknown): string => JSON.stringify(v).replace(/[<>\u2028\u2029]/g, CODE);
