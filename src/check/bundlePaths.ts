// Where the free invoice check's worker and the PDF reader it loads are served, and the worker's own policy. Apart from
// src/check/bundle.ts, which needs esbuild: the site's Worker reads this file.
export const CHECK_WORKER_PATH = "/assets/invoice-check.mjs";
/** pdf.js, unpdf's build: Purser Cloud's own file, which the site passes through (worker/src/tryEngine.ts). */
export const PDFJS_PATH = "/assets/pdfjs.mjs";
/** The worker may load pdf.js from this site and can reach nothing else. */
export const checkWorkerCsp = (origin: string) => `default-src 'none'; script-src ${origin}${PDFJS_PATH}; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
