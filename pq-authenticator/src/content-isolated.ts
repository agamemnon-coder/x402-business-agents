// The relay, in the content script's isolated world on Purser's origins only (manifest.json matches): the page's wrapper
// (content-main.ts) posts a request; it goes to the service worker, which reads the tab's origin from the browser; the
// answer comes back to this window only (targetOrigin: this origin). The page could post the same messages itself: it
// gains nothing it could not get by calling navigator.credentials, which is the point of the design.

import { MESSAGE_TAG, type Answer, type PageRequest } from "./protocol.js";

window.addEventListener("message", (e: MessageEvent) => {
  if (e.source !== window || e.origin !== location.origin) return;
  const d = e.data as { tag?: unknown; dir?: unknown; req?: PageRequest };
  if (!d || d.tag !== MESSAGE_TAG || d.dir !== "req" || !d.req || typeof d.req.rid !== "string") return;
  const rid = d.req.rid;
  chrome.runtime.sendMessage<Answer>(d.req).then(
    (ans) => window.postMessage({ tag: MESSAGE_TAG, dir: "res", rid, ans: ans ?? { fallthrough: true } }, location.origin),
    () => window.postMessage({ tag: MESSAGE_TAG, dir: "res", rid, ans: { fallthrough: true } }, location.origin),
  );
});
