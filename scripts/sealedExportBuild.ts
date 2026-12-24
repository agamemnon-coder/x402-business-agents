// The browser side of the sealed export (docs/security/sealed-export.md), built from src/sealedout/: the module the
// console seals with, and the opener, one HTML file that works offline. scripts/sealed-export.ts writes them;
// test/sealed-export-page.test.ts builds them again and compares.
import { createHash } from "node:crypto";
import { build } from "esbuild";

const bundle = async (entry: string, format: "esm" | "iife") => (await build({
  entryPoints: [entry], bundle: true, format, platform: "browser", target: "es2022", minify: true, write: false, logLevel: "silent", legalComments: "none", charset: "utf8",
})).outputFiles[0]!.text;
const sha = (s: string, as: "hex" | "base64") => createHash("sha256").update(s).digest(as);

const STYLE = `:root{color-scheme:light dark;--ink:#132536;--soft:#4b6072;--line:#d5dee5;--bg:#f6f9fa;--card:#fff;--act:#007f78;--on:#fff;--bad:#b42318}
@media (prefers-color-scheme:dark){:root{--ink:#e8eef2;--soft:#a5b6c4;--line:#2a3d4d;--bg:#0b1722;--card:#12222f;--act:#3fd0bf;--on:#06231f;--bad:#ff9a8f}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:640px;margin:0 auto;padding:40px 20px 64px}h1{font-size:28px;line-height:1.2;margin:0 0 8px}h2{font-size:20px;margin:0 0 12px}h3{font-size:18px;margin:16px 0 4px}
section,details{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:20px;margin:20px 0}summary{cursor:pointer;font-weight:600;min-height:28px}
.field{margin:14px 0}label{display:block;font-size:14px;color:var(--soft);margin-bottom:6px}
input{width:100%;min-height:46px;padding:10px 12px;font:inherit;color:inherit;background:var(--bg);border:1px solid var(--line);border-radius:10px}
button{min-height:46px;padding:10px 18px;margin:4px 8px 4px 0;font:inherit;font-weight:600;color:var(--on);background:var(--act);border:1px solid var(--act);border-radius:10px;cursor:pointer}button.second{background:transparent;color:var(--act)}
button:disabled{opacity:.55;cursor:default}:focus-visible{outline:3px solid var(--act);outline-offset:2px}
button.link{min-height:32px;padding:4px 0;margin:0;background:none;border:0;color:var(--act);text-align:left;overflow-wrap:anywhere}
.say{margin-top:12px}.bad{color:var(--bad);font-weight:600}.fine{font-size:14px;color:var(--soft)}
.files{list-style:none;padding:0;margin:16px 0 0}.files li{border-top:1px solid var(--line);padding:8px 0}.files span{float:right;font-size:14px;color:var(--soft);padding-top:6px}.files code{display:block;font-size:12px;color:var(--soft);overflow-wrap:anywhere}
.code{display:block;font-size:20px;letter-spacing:.04em;padding:12px;margin:8px 0;border:1px solid var(--line);border-radius:10px;overflow-wrap:anywhere}`;

export async function sealedExportGen(): Promise<string> {
  const mod = await bundle("src/sealedout/consoleModule.ts", "esm"), js = (await bundle("src/sealedout/openerApp.ts", "iife")).trim();
  if (/<\/script|<!--/i.test(js)) throw new Error("the opener's script would end its own tag");
  // The page's own policy, in the file too, so it holds when the file is opened from a disk: this script, this style, no connection.
  const csp = `default-src 'none'; script-src 'sha256-${sha(js, "base64")}'; style-src 'sha256-${sha(STYLE, "base64")}'; connect-src 'none'; form-action 'none'; base-uri 'none'`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="content-security-policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer">
<title>Purser opener</title><style>${STYLE}</style></head>
<body><main><noscript>This page needs JavaScript. It sends nothing.</noscript></main><script>${js}</script></body></html>
`;
  return `// Written by npm run sealed:build (scripts/sealed-export.ts) from src/sealedout/. Do not edit.\n`
    + `export const SEALED_EXPORT_JS = ${JSON.stringify(mod)};\n`
    + `export const SEALED_EXPORT_JS_SHA256 = ${JSON.stringify(sha(mod, "hex"))};\n`
    + `export const OPENER_CSP = ${JSON.stringify(csp)};\n`
    + `export const OPENER_HTML = ${JSON.stringify(html)};\n`
    + `export const OPENER_SHA256 = ${JSON.stringify(sha(html, "hex"))};\n`;
}
