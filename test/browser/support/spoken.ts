// What a screen reader has to say for a page, read from Chromium's own accessibility tree (CDP Accessibility.getFullAXTree)
// in reading order: one line per piece, its text and what it is ("button", "heading 1"), as NVDA and VoiceOver give them.
// It is a model of them, not one of them: a voice, its verbosity and its verdict on odd markup are the reader's own, so a
// check on this text never replaces a person with a screen reader (docs/accessibility-statement.md). Where ARIA forbids a
// name (a paragraph, a code, a plain span or div: ARIA 1.2, "Roles which cannot be named") readers mostly drop it, so the
// name is dropped here too and the text inside is said.
import type { CDPSession, Page } from "playwright";

interface AxValue { value?: unknown }
interface AxNode { nodeId: string; ignored: boolean; role?: AxValue; name?: AxValue; description?: AxValue; value?: AxValue; properties?: { name: string; value: AxValue }[]; childIds?: string[]; backendDOMNodeId?: number }

/** Said as one piece with their role: what is inside them is their name already. */
const ONE = new Set(["button", "link", "checkbox", "switch", "radio", "textbox", "searchbox", "combobox", "menuitem", "tab", "slider", "spinbutton", "DisclosureTriangle", "image", "img", "option", "Date", "date"]);
/** Regions a reader names on the way in. */
const REGION = new Set(["banner", "main", "navigation", "contentinfo", "complementary", "region", "form", "dialog", "alertdialog", "alert", "status", "group", "search", "note", "table"]);
const SAY: Record<string, string> = { DisclosureTriangle: "button", image: "graphic", img: "graphic", textbox: "edit", searchbox: "search edit", combobox: "combo box", switch: "switch", contentinfo: "footer", Date: "date edit" };

const SESSIONS = new WeakMap<Page, CDPSession>();
const str = (v?: AxValue) => (v?.value === undefined || v.value === null ? "" : String(v.value)).replace(/\s+/g, " ").trim();

/** The page (or the part under `root`, a CSS selector) as it is read out, line by line. */
export async function spoken(page: Page, root?: string): Promise<string[]> {
  // One session per page, kept open: detaching one turns the page's virtual authenticator (WebAuthn domain) off.
  const cdp = SESSIONS.get(page) ?? await page.context().newCDPSession(page);
  if (!SESSIONS.has(page)) { SESSIONS.set(page, cdp); await cdp.send("Accessibility.enable"); }
  const { nodes } = await cdp.send("Accessibility.getFullAXTree") as unknown as { nodes: AxNode[] };
  const by = new Map(nodes.map((n) => [n.nodeId, n]));
  let from: AxNode | undefined = nodes[0];
  if (root) {
    const { root: doc } = await cdp.send("DOM.getDocument", { depth: 0 });
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: doc.nodeId, selector: root });
    if (!nodeId) throw new Error(`no ${root} on the page`);
    const { node } = await cdp.send("DOM.describeNode", { nodeId });
    from = nodes.find((n) => n.backendDOMNodeId === node.backendNodeId);
    if (!from) return []; // hidden from the reader altogether
  }
  const out: string[] = [];
  const walk = (n: AxNode | undefined): void => {
    if (!n) return;
    const role = str(n.role), name = str(n.name), kids = (n.childIds ?? []).map((id) => by.get(id));
    if (n.ignored) { kids.forEach(walk); return; }
    const prop = (k: string) => n.properties?.find((p) => p.name === k)?.value.value;
    if (role === "StaticText") { if (name) out.push(name); return; }
    if (role === "InlineTextBox" || role === "LineBreak" || role === "ListMarker") return;
    if (role === "heading") { out.push(`${name}, heading ${String(prop("level") ?? "")}`.trim()); return; }
    if (ONE.has(role)) {
      const state = [prop("disabled") ? "unavailable" : "", prop("expanded") === true ? "expanded" : prop("expanded") === false ? "collapsed" : "", ["true", "mixed"].includes(String(prop("checked"))) ? "checked" : prop("checked") !== undefined ? "not checked" : "", String(prop("pressed")) === "true" ? "pressed" : "", prop("required") ? "required" : "", prop("invalid") && prop("invalid") !== "false" ? "invalid" : ""].filter(Boolean);
      const value = str(n.value), more = str(n.description);
      out.push([name || "(no name)", SAY[role] ?? role, ...state, value && value !== name ? value : "", more && more !== name ? more : ""].filter(Boolean).join(", "));
      return;
    }
    if (REGION.has(role) && name) out.push(`(${name}, ${SAY[role] ?? role})`);
    kids.forEach(walk);
  };
  walk(from);
  return out;
}

/**
 * What the page's live regions make a reader say by themselves, from now on: `heard()` gives each announcement in order
 * and empties the list. As the browsers do it: a change inside a live region (aria-live, role status, alert or log; not
 * "off") is said by its nearest one; text put into a region hidden from the reader is not. Changes in one frame are one
 * announcement, so a region written twice is heard twice.
 */
export async function listen(page: Page): Promise<{ heard(): Promise<string[]> }> {
  // A string: the runner's transform would name the inner functions with a helper the page does not have.
  const code = `(() => {
    if (window.__heard) return; window.__heard = [];
    const LIVE = "[aria-live],[role=status],[role=alert],[role=log]";
    const live = (n) => { const e = n.nodeType === 1 ? n : n.parentElement; const l = e && e.closest(LIVE); return l && (l.getAttribute("aria-live") || "on") !== "off" ? l : null; };
    const hidden = (e) => { for (let x = e; x; x = x.parentElement) { if (x.getAttribute("aria-hidden") === "true" || x.hidden) return true; const s = getComputedStyle(x); if (s.display === "none" || s.visibility === "hidden") return true; } return false; };
    const text = (n) => { if (n.nodeType === 3) return n.data; if (n.nodeType !== 1) return ""; if (n.getAttribute("aria-hidden") === "true" || n.hidden || getComputedStyle(n).display === "none") return ""; if (n.tagName === "STYLE" || n.tagName === "SCRIPT") return ""; const block = getComputedStyle(n).display !== "inline"; const inner = [...n.childNodes].map(text).join(""); return block ? " " + inner + " " : inner; };
    new MutationObserver((ms) => { const said = new Map(); const put = (r, n) => { const t = text(n).replace(/\\s+/g, " ").trim(); if (t) said.set(r, (said.has(r) ? said.get(r) + " " : "") + t); };
      for (const m of ms) {
        if (m.type === "characterData") { const r = live(m.target); if (r && !hidden(r)) put(r, m.target); continue; }
        if (m.type === "attributes") { const r = live(m.target); if (r && r !== m.target && !hidden(m.target)) put(r, m.target); continue; }
        for (const n of m.addedNodes) { if (!n.isConnected) continue; const own = n.nodeType === 1 && n.matches && n.matches("[role=alert]") ? n : null, r = own || live(m.target); if (r && !hidden(r)) put(r, n); else if (n.nodeType === 1) for (const a of n.querySelectorAll("[role=alert]")) if (!hidden(a)) put(a, a); }
      }
      for (const t of said.values()) window.__heard.push(t);
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
  })()`;
  await page.addInitScript(code);
  await page.evaluate(code);
  return { heard: () => page.evaluate("window.__heard ? window.__heard.splice(0) : []") as Promise<string[]> };
}
