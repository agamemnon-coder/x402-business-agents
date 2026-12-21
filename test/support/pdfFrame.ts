// The console's drawPdf (cloud/src/console.ts) on a page that is not there: when does the frame get the file?
import { runInNewContext } from "node:vm";
import { consolePage } from "../../cloud/src/console.js";

export async function drawNothingEarly(): Promise<{ beforeSeen: number; afterSeen: number; twice: number; failed: string[] }> {
  const html = consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "" });
  const at = html.indexOf("async function drawPdf("), src = html.slice(at, html.indexOf("\n}\n", at) + 2);
  let sent = 0, seen: (es: { isIntersecting: boolean }[]) => void = () => undefined, message: (ev: object) => void = () => undefined;
  const win = { postMessage: () => { sent++; } };
  const node = (tag: string, text = "") => ({ tag, text, style: {}, isConnected: true, contentWindow: win, setAttribute: () => undefined, remove: () => undefined });
  const box = { kids: [] as { text: string }[], replaceChildren(...k: { text: string }[]) { this.kids = k; } };
  const ctx = {
    api: async () => ({ arrayBuffer: async () => new ArrayBuffer(8) }), PDF_MAX_BYTES: 1e6, Expired: class {}, t: (k: string) => k, el: (tag: string, _c: string, text: string) => node(tag, text), Array, Math,
    document: { createElement: (tag: string) => node(tag) }, window: { addEventListener: (_n: string, f: typeof message) => { message = f; }, removeEventListener: () => undefined },
    IntersectionObserver: class { constructor(f: typeof seen) { seen = f; } observe() { /* the test says when it is seen */ } disconnect() { /* one look is enough */ } },
  };
  await (runInNewContext(`${src};drawPdf`, ctx) as (src: string, box: object, name: string) => Promise<void>)("/v1/x", box, "x.pdf");
  message({ source: win, origin: "null", data: { type: "ready" } });
  const beforeSeen = sent;
  seen([{ isIntersecting: true }]);
  const afterSeen = sent;
  message({ source: win, origin: "null", data: { type: "ready" } });
  const twice = sent;
  message({ source: win, origin: "null", data: { type: "failed" } });
  return { beforeSeen, afterSeen, twice, failed: box.kids.map((k) => k.text) };
}
