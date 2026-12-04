// The Purser PQ Authenticator's service worker: Chrome's glue around ./core/authenticator.ts. Every key operation runs
// here (unwrap, sign, wipe), never in the page's JavaScript and never in the approval window.
//
//   page (MAIN world wrapper) --postMessage--> relay (isolated world) --runtime.sendMessage--> here
//   here --windows.create--> the approval window (its own extension page, not the page's) --postMessage--> here
//
// A tab's request is checked here against what the browser says about the tab (MessageSender: this extension's own
// content script, the top frame, one of Purser's origins), never against what the message says.

import { Authenticator, type Pending, type Unlock } from "./core/authenticator.js";
import { KEY_HOST_NAME, type HostTransport } from "./core/keyHost.js";
import { originAllowed } from "./core/purser.js";
import type { Vault } from "./core/vault.js";
import type { Answer, PageRequest } from "./protocol.js";

declare const self: { location: Location; addEventListener(t: "message", cb: (e: MessageEvent & { source: { url?: string } | null; ports: readonly MessagePort[] }) => void): void };

const store = {
  async load(): Promise<Vault | null> {
    const v = (await chrome.storage.local.get("vault")).vault;
    return v && typeof v === "object" ? (v as Vault) : null;
  },
  async save(v: Vault): Promise<void> {
    await chrome.storage.local.set({ vault: v });
  },
};

// Chrome's native messaging, when the PQ key host is installed (it answers hello); else every key is the software one.
const runtime = chrome.runtime as unknown as { sendNativeMessage?: (host: string, m: unknown) => Promise<unknown> };
const host: HostTransport | null = typeof runtime.sendNativeMessage === "function" ? (m) => runtime.sendNativeMessage!(KEY_HOST_NAME, m) : null;
const auth = new Authenticator(store, host);

interface Open { pending: Pending; reply: (a: Answer) => void; windowId: number | null; done: boolean }
const open = new Map<string, Open>();

function finish(o: Open, a: Answer): void {
  if (o.done) return;
  o.done = true;
  o.reply(a);
  setTimeout(() => open.delete(o.pending.rid), 60_000);
}

// One approval window, reused while it is open (the same page of the extension, shown the next request): the platform
// passkey that unlocks the key store is asked from it, and it stays the authenticator's one place on screen.
let shown: { windowId: number; tabId: number } | null = null;

async function showWindow(o: Open): Promise<void> {
  const url = chrome.runtime.getURL(`confirm.html?r=${encodeURIComponent(o.pending.rid)}`);
  // A request still waiting in the window is answered first: one request at a time is shown.
  for (const other of open.values()) if (other !== o && !other.done && shown && other.windowId === shown.windowId) finish(other, { error: { name: "NotAllowedError", message: "Another request took the Purser PQ Authenticator window: nothing was signed." } });
  if (shown) {
    try {
      await chrome.tabs.update(shown.tabId, { url });
      await chrome.windows.update(shown.windowId, { focused: true });
      o.windowId = shown.windowId;
      return;
    } catch {
      shown = null;
    }
  }
  const w = await chrome.windows.create({ url, type: "popup", width: 460, height: 720, focused: true });
  const tabId = w.tabs?.[0]?.id;
  if (w.id !== undefined && tabId !== undefined) shown = { windowId: w.id, tabId };
  o.windowId = w.id ?? null;
}

chrome.windows.onRemoved.addListener((windowId) => {
  if (shown?.windowId === windowId) shown = null;
  for (const o of open.values()) if (o.windowId === windowId) finish(o, { error: { name: "NotAllowedError", message: "The Purser PQ Authenticator window was closed: nothing was signed." } });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const m = message as PageRequest;
  if (!m || typeof m !== "object" || typeof m.rid !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(m.rid)) return false;
  // Only this extension's own content script, in the top frame of a tab on one of Purser's origins.
  const origin = sender.origin;
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab || !originAllowed(origin)) { sendResponse({ fallthrough: true } satisfies Answer); return false; }
  if (m.kind === "pq/abort") {
    const o = open.get(m.rid);
    if (o && o.pending.origin === origin) {
      finish(o, { error: { name: "AbortError", message: "The page aborted the request." } });
      if (o.windowId !== null) void chrome.windows.remove(o.windowId).catch(() => undefined);
    }
    return false;
  }
  if (m.kind !== "pq/create" && m.kind !== "pq/get") return false;
  void (async () => {
    try {
      const took = m.kind === "pq/create" ? await auth.takeCreate(m.rid, origin, m.options) : await auth.takeGet(m.rid, origin, m.options);
      if ("answer" in took) { sendResponse(took.answer); return; }
      const o: Open = { pending: took.pending, reply: sendResponse, windowId: null, done: false };
      open.set(m.rid, o);
      // A challenge it cannot explain is refused at once, and the window says why (nothing to approve there).
      if (took.pending.refused) finish(o, { error: { name: "NotAllowedError", message: took.pending.refused } });
      await showWindow(o);
    } catch (e) {
      sendResponse({ error: { name: "NotAllowedError", message: `The Purser PQ Authenticator failed: ${(e as Error).message}` } } satisfies Answer);
    }
  })();
  return true;
});

// The approval window's requests: only from this extension's own confirm.html.
self.addEventListener("message", (e) => {
  const port = e.ports[0];
  const url = e.source && typeof e.source.url === "string" ? new URL(e.source.url) : null;
  if (!port || !url || url.origin !== self.location.origin || url.pathname !== "/confirm.html") return;
  const d = e.data as { op?: string; rid?: string; pin?: string; kek?: CryptoKey; prf?: { kek: CryptoKey; credentialId: string; salt: string }; host?: boolean };
  const o = typeof d.rid === "string" ? open.get(d.rid) : undefined;
  void (async () => {
    if (!o) { port.postMessage({ error: "This request is no longer open." }); return; }
    if (d.op === "load") { port.postMessage({ view: await auth.view(o.pending), done: o.done }); return; }
    if (d.op === "keepalive") { port.postMessage({ ok: true }); return; }
    if (o.done) { port.postMessage({ error: "This request is already answered." }); return; }
    if (d.op === "cancel") { finish(o, { error: { name: "NotAllowedError", message: "Cancelled in the Purser PQ Authenticator: nothing was signed." } }); port.postMessage({ ok: true }); return; }
    let a: Answer;
    try {
      if (d.op === "setup") a = await auth.setup(o.pending, { ...(d.prf ? { prf: d.prf } : {}), ...(typeof d.pin === "string" && d.pin ? { pin: d.pin } : {}) });
      else if (d.op === "approve") {
        const u: Unlock | null = d.kek instanceof CryptoKey ? { kek: d.kek } : typeof d.pin === "string" ? { pin: d.pin } : d.host === true ? { host: true } : null;
        if (!u) { port.postMessage({ error: "Unlock with your platform passkey or PIN." }); return; }
        a = await auth.approve(o.pending, u);
      } else { port.postMessage({ error: "unknown request" }); return; }
    } catch (x) {
      a = { error: { name: "NotAllowedError", message: (x as Error).message } };
    }
    // A wrong PIN with tries left keeps the request open (the window asks again); anything else answers the page.
    if ("error" in a && /^wrong PIN: \d+ tr(y|ies) left$/.test(a.error.message)) { port.postMessage({ error: a.error.message, retry: true }); return; }
    finish(o, a);
    port.postMessage("error" in a ? { error: a.error.message } : { ok: true });
  })();
});
