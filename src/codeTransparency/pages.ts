// The approval pages each deploy target serves, and the scripts each runs, for the code manifest (./manifest.ts pages):
// rendered from the same code the Worker bundles, as src/approve/pageRecord.ts renders them. Node only (it reads the
// relay's page sources from disk). The post-deploy check (./live.ts) then fetches each page live and holds it to this.
//
// kit11: the phone's approve, enrol and policy pages (their one script inline, under a CSP of its hash) and the installed
// app's start page (one script from /assets/app.js, with its integrity attribute). purser-try: the console at /, where
// an owner or CFO approves in the browser (two short scripts inline under a per-response nonce, an attribute
// and no part of their text, and the files they load, cloud/src/parts/page.ts, each by its address), and the PDF frame /pdfview. purser-cloud: the same.

import { createHash } from "node:crypto";
import { consolePage, pdfViewPage } from "../../cloud/src/console.js";
import { portalOf, portalPage } from "../../cloud/src/parts/page.js";
import { APP_START_SCRIPT, appStartPage } from "../pwa/appPage.js";
import { phonePages } from "../relay/assets.js";
import { ICON_VERSION } from "../ui/brand/mark.js";
import { scriptsOfHtml, type ManifestPage, type PageScript } from "./manifest.js";

const sha384 = (s: string) => createHash("sha384").update(s, "utf8").digest("base64");

/** The scripts of a page: inline ones by their text's hash, those from a URL by the bytes served there. */
export function pageScripts(html: string, served: Record<string, string>): PageScript[] {
  return scriptsOfHtml(html).map((t) => {
    if (t.src === null) return { src: null, sha384: sha384(t.text) };
    const body = served[t.src];
    if (body === undefined) throw new Error(`no source for the script at ${t.src}`);
    return { src: t.src, sha384: sha384(body) };
  });
}

/** The approval pages of a target, with their scripts. */
export async function approvalPages(target: string, origin: string): Promise<ManifestPage[]> {
  if (target === "kit11") {
    const phone = phonePages();
    const served = { "/assets/app.js": APP_START_SCRIPT };
    return [
      { path: "/approve/*", scripts: pageScripts(phone.approve.page, served) },
      { path: "/enrol", scripts: pageScripts(phone.enrol.page, served) },
      { path: "/policy", scripts: pageScripts(phone.policy.page, served) },
      { path: "/app", scripts: pageScripts(appStartPage(ICON_VERSION), served) },
    ];
  }
  // purser-cloud (app.purseragent.com, in the deploy since 16 Dec 2026) is the same Worker as purser-try under another
  // origin: the same console and PDF frame.
  if (target === "purser-try" || target === "purser-cloud") {
    const o = new URL(origin);
    const cfg = { origin: o.origin, rpId: o.hostname, mailDomain: "", engine: true };
    // The console's document (two short scripts) and every file it may load, each by its address and its bytes.
    const page = (n: string) => consolePage(n, cfg), files = [...(await portalOf(page)).files.values()].filter((f) => f.type.startsWith("text/javascript"));
    return [
      { path: "/", scripts: [...pageScripts(await portalPage("NONCE", JSON.stringify(cfg), page), {}), ...files.map((f) => ({ src: f.path, sha384: sha384(String(f.body)) }))] },
      { path: "/pdfview", scripts: pageScripts(pdfViewPage("NONCE", o.origin), {}) },
    ];
  }
  throw new Error(`no approval pages are known for ${target}`);
}
