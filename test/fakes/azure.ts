// Azure's two AI services, played: what each request held is kept, and each is answered from a list. No network. The
// shapes are those of Microsoft's documentation (read 29 December 2026), not of a call that was ever made.
import type { AzureSettings } from "../../src/azure/settings.js";
import type { TokenSource } from "../../src/azure/http.js";

/** Made-up names and prices: no model of Azure's, and no bill was ever paid at these. */
export const SETTINGS_TEXT = JSON.stringify({
  openai: {
    endpoint: "https://purser-test.openai.azure.com",
    read: { model: "stand-in-small", version: "2026-01-02", reasoning: false, input_usd_per_million: 1, output_usd_per_million: 4 },
    review: { model: "stand-in-large", version: "2026-01-03", reasoning: true, input_usd_per_million: 2, output_usd_per_million: 8 },
  },
  document_intelligence: { endpoint: "https://purser-test.cognitiveservices.azure.com", usd_per_1000_pages: 10 },
});
export const SMALL = "stand-in-small-2026-01-02", LARGE = "stand-in-large-2026-01-03", DOCS = "prebuilt-invoice-2024-11-30";
export const ALL = [SMALL, LARGE, DOCS];
export const settingsOf = (): AzureSettings => ({ ...(JSON.parse(SETTINGS_TEXT) as AzureSettings), openai: { ...(JSON.parse(SETTINGS_TEXT) as AzureSettings).openai, read: { ...(JSON.parse(SETTINGS_TEXT) as AzureSettings).openai.read, max_output_tokens: 4000 }, review: { ...(JSON.parse(SETTINGS_TEXT) as AzureSettings).openai.review, max_output_tokens: 4000 } } });

export interface Sent { method: string; url: string; auth: string | null; body: Record<string, unknown> | null; redirect: string | undefined }
export type Answer = Response | Error | "never" | ((s: Sent) => Response);
/** A fetch that answers from `answers`, in order; past the last it fails the test. */
export function azureFetch(answers: Answer[]): { fetcher: typeof fetch; sent: Sent[] } {
  const sent: Sent[] = [];
  const fetcher = (async (url: string, init: RequestInit = {}) => {
    const s: Sent = { method: init.method ?? "GET", url: String(url), auth: new Headers(init.headers).get("authorization"), body: typeof init.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null, redirect: init.redirect };
    sent.push(s);
    const a = answers.shift();
    if (a === undefined) throw new Error(`no answer left for ${s.method} ${s.url}`);
    if (a === "never") return new Promise<Response>((_ok, no) => { init.signal!.addEventListener("abort", () => no(init.signal!.reason as Error)); });
    if (a instanceof Error) throw a;
    return typeof a === "function" ? a(s) : a;
  }) as unknown as typeof fetch;
  return { fetcher, sent };
}
export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response => new Response(status === 204 ? null : JSON.stringify(body), { status, headers });

/** A whole answer of the Responses API with this as its text. */
export const said = (value: unknown, over: Record<string, unknown> = {}): Response => json({
  id: "resp_1", status: "completed", model: SMALL, incomplete_details: null,
  output: [{ type: "reasoning", content: null }, { type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: typeof value === "string" ? value : JSON.stringify(value) }] }],
  usage: { input_tokens: 1000, output_tokens: 200 }, ...over,
}, 200, { "apim-request-id": "req-1" });

export const RESULT_ID = "3b31320d-8bab-4f88-b19c-2322a7f11034";
export const accepted = (at = `https://purser-test.cognitiveservices.azure.com/documentintelligence/documentModels/prebuilt-invoice/analyzeResults/${RESULT_ID}?api-version=2024-11-30`): Response => json({}, 202, { "operation-location": at });
const field = (content: string, more: Record<string, unknown> = {}) => ({ type: "string", content, confidence: 0.9, ...more });
/** The fields as Document Intelligence gives them for a Dutch bill: its own printing in `content`, the value it makes of it beside that. */
export const FIELDS = {
  VendorName: field("Zeeland Verpakkingen\nB.V.", { valueString: "Zeeland Verpakkingen\nB.V." }),
  InvoiceTotal: field("€ 484,00", { type: "currency", valueCurrency: { amount: 484, currencyCode: "EUR", currencySymbol: "€" } }),
  DueDate: field("17-11-2026", { type: "date", valueDate: "2026-11-17" }),
  PaymentDetails: { type: "array", valueArray: [{ type: "object", valueObject: { IBAN: field("NL91 ABNA 0417 1643 00", { valueString: "NL91 ABNA 0417 1643 00" }) } }] },
};
export const analysed = (fields: Record<string, unknown> = FIELDS, over: Record<string, unknown> = {}): Response => json({
  status: "succeeded", analyzeResult: { apiVersion: "2024-11-30", modelId: "prebuilt-invoice", pages: [{ pageNumber: 1 }], documents: [{ docType: "invoice", fields, confidence: 1 }], ...over },
});
export const running = (): Response => json({ status: "running" }, 200, { "retry-after": "1" });
export const gone = (): Response => json(null, 204);

/** Tokens that are plainly no tokens; `asked` counts them, and a new one follows a forget(). */
export function tokens(): TokenSource & { asked: number; forgotten: number } {
  const t = { asked: 0, forgotten: 0, get: async () => { t.asked++; return `stand-in-token-${t.forgotten}`; }, forget: () => { t.forgotten++; } };
  return t;
}
