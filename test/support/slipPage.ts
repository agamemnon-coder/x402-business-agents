// The full demo's own path (/try/full, cloud/src/try/oneSlip.ts) run as the browser runs it, over answers a test gives:
// the page's whole script, its own screens, no function of it copied. (test/one-slip.test.ts, test/try-sign-unseen.test.ts)
import { V2_COPY } from "../../cloud/src/try/presentMode.js";
import { tryPage } from "../../cloud/src/tryPage.js";
import { textOf, type FakeElement } from "./fakeDom.js";
import { runPage, type PageAnswer } from "./pageScript.js";

export const SHA = "a3".repeat(32), SENT = "b4".repeat(32);
export const terms = { kind: "invoice_payment", proposal_id: "P-1", amount: "1850.00", currency: "EUR", beneficiary_name: "Bergtex Textil GmbH", iban_last4: "3000", bic: "COBADEFFXXX", invoice_no: "BTX-2026-21 · Bergtex Textil GmbH", expires_at: "2099-01-01T00:00:00Z" };
export const facts: unknown[] = [["Amount", "EUR 1,850.00"], ["Payee", "Bergtex Textil GmbH, IBAN …3000"], ["Invoice", "BTX-2026-21"]];
export const proposal = (over: object = {}) => ({ id: "P-1", kind: "invoice_payment", status: "PENDING_APPROVAL", terms_sha256: SHA, challenge: "AAAA", facts, warnings: [], ...over });
export const invoice = (over: object = {}) => ({ id: "AP-2", status: "ready", status_words: "Ready to pay", payable: true, vendor: "Bergtex Textil GmbH", invoice_no: "BTX-2026-21", due_date: "2027-01-08", currency: "EUR", total: "1850.00", findings: [], checks_passed: ["a", "b", "c"], read_by: "code", ...over });

type Answer = PageAnswer | undefined;
export interface SlipRun {
  lang?: "en" | "nl";
  /** Answers before the usual ones; undefined falls through to them, null gives no answer (a lost connection), a promise one that takes its time. */
  answer?: (method: string, path: string, body: Record<string, unknown> | null, sent: number) => Answer | Promise<PageAnswer> | null;
  /** What the tab kept from before. */
  state?: object;
  passkey?: boolean;
}

/** Opens the page and gives its screen, what was sent, and which passkey prompts opened. */
export async function openSlip(o: SlipRun = {}) {
  const calls: { method: string; path: string; body: Record<string, unknown> | null }[] = [], prompts: string[] = [], timers: ((() => unknown) & { ms?: number })[] = [], bytes = new Uint8Array([1]).buffer;
  const listeners: { type: string; fn: (e: object) => unknown }[] = [];
  let made = o.passkey ?? false, inv: object = invoice();
  const signed = { id: "AAAA", rawId: bytes, type: "public-key", authenticatorAttachment: null, getClientExtensionResults: () => ({}), response: { clientDataJSON: bytes, authenticatorData: bytes, signature: bytes, userHandle: null, attestationObject: bytes, getTransports: () => [], getPublicKeyAlgorithm: () => -257, getPublicKey: () => bytes } };
  const usual = (method: string, path: string): Answer => {
    const json = (j: unknown, status = 200) => ({ status, json: j });
    if (path === "/v1/try/start") return json({ tenant: "t_try_1", session: "s1", expires_at: "2099-01-01T00:00:00Z", mode: {} }, 201);
    if (path === "/v1/engine") return json({ passkey: made ? { credential_id: "AAAA" } : null });
    if (path === "/v1/engine/samples/clean") return json({ kind: "invoice", sha256: "c".repeat(64), invoice: inv });
    if (path === "/v1/engine/invoices/AP-2/pay") { inv = invoice({ status: "waiting_cfo", payable: false, proposal: proposal() }); return json({ proposal: proposal() }); }
    if (path === "/v1/engine/invoices") return json({ items: [inv] });
    if (path === "/v1/engine/proposals/P-1/terms") return json({ proposal_id: "P-1", terms_sha256: SHA, terms });
    if (path === "/v1/engine/proposals/P-1/approve") return json({ status: "approved" });
    if (path === "/v1/engine/passkey/pq/wraps") return json({ company_id: "t_try_1", legs: [] });
    if (path === "/v1/engine/passkey/start") return json({ code: "c", challenge: "AAAA", rp: { id: "try.example.invalid", name: "Purser" }, user: { id: "u", name: "u", displayName: "u" } });
    if (path === "/v1/engine/passkey/finish") { made = true; return json({ credential_id: "AAAA" }); }
    return json({ error: "none" }, 404);
  };
  const html = tryPage("n", { origin: "https://try.example.invalid", rpId: "try.example.invalid" }, undefined, V2_COPY as unknown as Record<string, Record<string, unknown>>, o.lang ?? "en"); // as it is served (tryPageResponse)
  const page = runPage<{ main: FakeElement; S: Record<string, unknown>; show: (name: string, arg?: object | null) => unknown }>(html, "({main:document.querySelector('#main'),S,show:(n,a)=>show(n,a)})", {
    origin: "https://try.example.invalid", meta: "purser-try", timers, listeners, stored: o.state ? { "purser.try": JSON.stringify(o.state) } : {},
    credentials: { create: () => { prompts.push("make"); return Promise.resolve(signed); }, get: () => { prompts.push("sign"); return Promise.resolve(signed); } },
    answer: (method, path, raw) => {
      const body = raw ? JSON.parse(raw) as Record<string, unknown> : null; calls.push({ method, path, body });
      const own = o.answer?.(method, path, body, calls.filter((c) => c.path === path).length);
      if (own === null) return Promise.reject(new Error("no connection"));
      if (method === "POST" && path.endsWith("/P-1/pay")) return Promise.resolve(own ?? usual(method, path)).then((a) => {
        // As the engine does: where a test's pay route answers paid, the invoice it lists from then on is paid.
        if (/^paid/.test(String((a!.json as { outcome?: unknown }).outcome))) inv = invoice({ status: "paid", payable: false, status_words: "Paid", proposal: proposal({ status: "EXECUTED" }) });
        return a!;
      });
      return own ?? usual(method, path);
    },
  });
  /** Lets everything that was started finish; the page's own waits end at once, its long ones (a renewal, "this takes long") never. */
  const settle = async () => { for (let n = 0; n < 60; n++) { for (const t of timers.splice(0)) if ((t.ms ?? 0) <= 2500) t(); await new Promise((r) => setTimeout(r, 0)); } };
  await settle();
  const all = () => page.main.descendants(), one = (cls: string) => all().find((e) => e.classList.contains(cls));
  const buttons = () => all().filter((e) => e.classList.contains("sl-go") && !e.hidden);
  return {
    /** The page's own way to a screen, and the browser's Back or Forward to a history entry of one. */
    show: async (name: string, arg?: object | null) => { page.show(name, arg); await settle(); },
    pop: async (screen: string, arg: object | null = null) => { for (const l of listeners.filter((x) => x.type === "popstate")) l.fn({ state: { screen, arg } }); await settle(); },
    S: page.S, calls, prompts, settle, buttons, all, one,
    at: () => one("slip")?.dataset.at, text: () => textOf(page.main), label: () => buttons().map((b) => textOf(b)).join(" | "),
    seal: () => one("sl-seal")?.dataset ?? {},
    paySent: () => calls.filter((c) => c.path.endsWith("/P-1/pay")).map((c) => (c.body!.terms as { amount: string }).amount),
    press: async (words: string | RegExp) => {
      const b = all().find((e) => ["sl-go", "sl-a", "cb-back"].some((c) => e.classList.contains(c)) && (typeof words === "string" ? textOf(e) === words : words.test(textOf(e))));
      if (!b) throw new Error(`no button ${String(words)} on: ${textOf(page.main)}`);
      if (b.onclick) (b.onclick as () => unknown)(); else void b.click();
      await settle();
    },
  };
}
