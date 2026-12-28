// /bank-check's own script, run without a browser: the script block and the data block are cut from the page as it is
// served, and the elements the script asks for are plain objects made from the ids the page really has (an id it lacks is
// an error, as in a browser). The check itself is the page's, on Node's WebCrypto.
import { scriptBlocks, scriptBody } from "./scriptBlocks.js";

interface El { id: string; textContent: string; className: string; dataset: Record<string, string>; attrs: Record<string, string>; kids: Record<string, El>; click?: (e: { target: El }) => void }
export interface BankScreen { says: string; code: string; word: string; why: string; steps: string[]; pressed: string[]; /** Each row that can change: [what was signed, what is there now]. */ shown: Record<string, [string, string]> }

const element = (id = "") => {
  const el: El = { id, textContent: "", className: "", dataset: {}, attrs: {}, kids: {} };
  return Object.assign(el, {
    setAttribute: (k: string, v: string) => { el.attrs[k] = v; },
    addEventListener: (_: string, f: NonNullable<El["click"]>) => { el.click = f; },
    querySelector: (s: string) => (el.kids[s] ??= element()),
    closest: (s: string) => (s === "[data-change]" && el.dataset.change ? el : null),
  });
};

export async function bankCheckScreen(html: string): Promise<{ now(): BankScreen; press(id: string): Promise<void> }> {
  const blocks = scriptBlocks(html), data = blocks.filter((b) => b.includes('id="run-data"')), code = blocks.filter((b) => b.includes("bc-says"));
  if (data.length !== 1 || code.length !== 1) throw new Error("the page has not one data block and one script");
  const byId = new Map([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => [m[1]!, element(m[1]!)]));
  byId.get("run-data")!.textContent = scriptBody(data[0]!);
  const buttons = [...html.matchAll(/<button[^>]* data-change="([^"]+)"/g)].map((m) => { const b = element(); b.dataset.change = m[1]!; return b; });
  const steps = [...html.matchAll(/<li data-step="">/g)].map(() => element()), acts = element();
  const document = {
    getElementById: (id: string) => byId.get(id) ?? null,
    querySelector: (s: string) => (s === ".bc-acts" ? acts : null),
    querySelectorAll: (s: string) => (s === ".bc-steps li" ? steps : s === "[data-change]" ? buttons : []),
  };
  new Function("document", "navigator", "window", scriptBody(code[0]!))(document, {}, { document, crypto: globalThis.crypto });
  const says = byId.get("bc-says")!;
  /** Until the script has written an answer for what is pressed now: it sets the word anew each time. */
  const answered = async () => {
    for (let i = 0; i < 400; i++) { if (byId.get("bc-word")!.textContent) return; await new Promise((r) => setTimeout(r, 5)); }
    throw new Error("the page's script gave no answer");
  };
  await answered();
  return {
    now: () => ({
      says: says.dataset.says ?? "", code: says.dataset.code ?? "", word: byId.get("bc-word")!.textContent, why: byId.get("bc-why")!.textContent, steps: steps.map((s) => s.dataset.step ?? ""),
      pressed: buttons.filter((b) => b.attrs["aria-pressed"] === "true").map((b) => b.dataset.change!),
      shown: Object.fromEntries([...byId.values()].filter((e) => e.kids.s).map((e) => [e.id, [e.kids.s!.textContent, e.kids.span!.textContent]])),
    }),
    press: async (id) => {
      const b = buttons.find((x) => x.dataset.change === id);
      if (!b) throw new Error(`the page has no button ${id}`);
      byId.get("bc-word")!.textContent = "";
      acts.click!({ target: b });
      await answered();
    },
  };
}
