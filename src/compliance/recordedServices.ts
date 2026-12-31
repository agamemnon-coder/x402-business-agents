// The optional services an AI question could fall back to, and whether each one's row in the third-party register
// (docs/compliance/third-parties.json) is recorded in full (24 Dec 2026, the auditor's visit: GDPR Art. 28(2) and (4)).
// Switching such a service on takes only settings, so data could reach a company nobody was told about. While the value
// here is false, the settings are refused and the service stays off (../lib/aiChain.ts, cloud/src/ask/fallback.ts).
// A value is not a choice: test/fallback-recorded.test.ts holds each to transferGaps of the register's row, so it turns
// true only with a complete row, in the same change. Booleans and no import, so every Worker's bundle can carry it.
// 29 Dec 2026: Azure's two readers (src/azure/readers.ts), for the sandbox on Azure, are held to it too.
// 29 Dec 2026: the second check of an invoice's text by Azure, for the sandbox there (cloud/node-host/azure/shield.ts), is held to it too.
// 31 Dec 2026: the translator there (cloud/node-host/azure/translate.ts) is held to it too. Its pages were read by software;
// nobody has taken its open points for his account yet, so its row is not whole.
// 30 Dec 2026: its row is whole. Software read the pages, on the owner's instruction, and the row says so. It is still off until that sandbox is given it.
export const RECORDED_FALLBACKS = { "aws-bedrock": false, "cloudflare-workers-ai": false, "microsoft-azure": false, "azure-content-safety": true, "azure-translator": false } as const satisfies Record<string, boolean>;
export type OptionalFallback = keyof typeof RECORDED_FALLBACKS;
/** Whether the register holds the whole row: the company, its country, where data goes, the legal basis, a link, a date and who read it. */
export const fallbackRecorded = (id: OptionalFallback): boolean => RECORDED_FALLBACKS[id];
