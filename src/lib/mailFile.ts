/**
 * Whether a file is taken in as an e-mail, each invoice in it filed: the inbox (src/ap/inbox.ts), the engine (src/engine/host.ts)
 * and the gate of an upload (cloud/src/engine/routes.ts) ask it here. No imports: the gate runs before the engine is loaded.
 */
export const isEml = (d: { filename: string; mime?: string | null }): boolean => /\.eml$/i.test(d.filename) || d.mime === "message/rfc822";
