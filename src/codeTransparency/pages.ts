// The approval pages each deploy target serves, and the scripts each runs, for the code manifest (./manifest.ts pages):
// rendered from the same code the Worker bundles, as src/approve/pageRecord.ts renders them. Node only (it reads the
// relay's page sources from disk). The post-deploy check (./live.ts) then fetches each page live and holds it to this.
//
// kit11: the phone's approve, enrol and policy pages (their one script inline, under a CSP of its hash) and the installed
// app's start page (one script from /assets/app.js, with its integrity attribute). purser-try: the console at /, where
// an owner or CFO approves in the browser (its scripts inline under a per-response nonce: the nonce is an attribute,
// not part of the script's text, so the text's hash is fixed at build), and the PDF frame /pdfview. purser-cloud: the same.

import { createHash } from "node:crypto";
import { consolePage, pdfViewPage } from "../../cloud/src/console.js";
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
export function approvalPages(target: string, origin: string): ManifestPage[] {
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
    return [
      { path: "/", scripts: pageScripts(consolePage("NONCE", cfg), {}) },
      { path: "/pdfview", scripts: pageScripts(pdfViewPage("NONCE", o.origin), {}) },
    ];
  }
  throw new Error(`no approval pages are known for ${target}`);
}
