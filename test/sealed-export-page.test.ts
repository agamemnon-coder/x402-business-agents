// The sealed export's browser side as it is served (docs/security/sealed-export.md): the committed module and opener are
// what npm run sealed:build builds; the opener asks no one for anything, and its own policy forbids it to; the file a
// person saves is byte for byte the one whose SHA-256 the console shows; the console's own policy stays strict.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { consoleCsp } from "../cloud/src/console.js";
import { OPENER_CSP, OPENER_HTML, OPENER_SHA256, SEALED_EXPORT_JS, SEALED_EXPORT_JS_SHA256 } from "../cloud/src/sealedExport.gen.js";
import { OPENER_FILE_PATH, OPENER_PAGE_PATH, SEALED_EXPORT_JS as PAGE_JS, SEALED_EXPORT_PATH } from "../cloud/src/sealedExportUi.js";
import { sealedExportGen } from "../scripts/sealedExportBuild.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

const sha = (s: string | Uint8Array, as: "hex" | "base64" = "hex") => createHash("sha256").update(s).digest(as);
let c: TestCloud;
beforeAll(() => { c = testCloud(); });
afterAll(() => c.close());
const get = (path: string) => c.fetch(`https://cloud.test${path}`);

describe("the sealed export's browser files", () => {
  it("are what the build makes from src/sealedout", async () => {
    expect(readFileSync(new URL("../cloud/src/sealedExport.gen.ts", import.meta.url), "utf8") === await sealedExportGen()).toBe(true);
    expect([sha(SEALED_EXPORT_JS), sha(OPENER_HTML)]).toEqual([SEALED_EXPORT_JS_SHA256, OPENER_SHA256]);
  }, 30_000);

  it("the opener is one file that may connect to nothing and runs only its own script", () => {
    const script = /<script>([\s\S]*)<\/script><\/body>/.exec(OPENER_HTML)![1]!, style = /<style>([\s\S]*?)<\/style>/.exec(OPENER_HTML)![1]!;
    expect(OPENER_CSP).toBe(`default-src 'none'; script-src 'sha256-${sha(script, "base64")}'; style-src 'sha256-${sha(style, "base64")}'; connect-src 'none'; form-action 'none'; base-uri 'none'`);
    expect(OPENER_HTML).toContain(`<meta http-equiv="content-security-policy" content="${OPENER_CSP}">`);
    expect(OPENER_HTML).not.toMatch(/\ssrc=|<link|<iframe|<form|@import|url\(/);
    for (const js of [script, SEALED_EXPORT_JS]) expect(js).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|importScripts|\bimport\(|localStorage|sessionStorage|indexedDB|innerHTML|document\.write/);
  });

  it("are served so: the module for this origin, the opener as the exact file, and the hosted page with the passkey's address", async () => {
    const mod = await get(`${SEALED_EXPORT_PATH}?v=${SEALED_EXPORT_JS_SHA256.slice(0, 12)}`);
    expect([mod.status, mod.headers.get("content-type"), mod.headers.get("cross-origin-resource-policy")]).toEqual([200, "text/javascript; charset=utf-8", "same-origin"]);
    expect(await mod.text()).toBe(SEALED_EXPORT_JS);
    const file = await get(OPENER_FILE_PATH);
    expect(sha(new Uint8Array(await file.arrayBuffer()))).toBe(OPENER_SHA256);
    expect(file.headers.get("content-disposition")).toBe('attachment; filename="purser-opener.html"');
    const page = await get(OPENER_PAGE_PATH), html = await page.text();
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("connect-src 'none'");
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(html.replace(/<meta name="purser-rp" content="[^"]*">/, "")).toBe(OPENER_HTML);
    expect(html).toContain('<meta name="purser-rp" content="');
  });

  it("the console loads the module from its own origin, by its version, under a policy that stays strict", () => {
    expect(PAGE_JS).toContain(`import('${SEALED_EXPORT_PATH}?v=${SEALED_EXPORT_JS_SHA256.slice(0, 12)}')`);
    expect(PAGE_JS).toContain(OPENER_SHA256);
    expect(consoleCsp("n0nce")).not.toMatch(/unsafe-eval|unsafe-inline'? *;? *script/);
  });
});
