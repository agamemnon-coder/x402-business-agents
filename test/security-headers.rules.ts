// The security headers each kind of relay answer must carry (A3), in one place: test/security-headers.test.ts
// checks them against the Worker's code, test/browser/headers.check.ts against the local stand-in or the deployed site.

export type AnswerKind = "page" | "not-found" | "json" | "asset" | "redirect";

/** The answers to check on a running relay (no key needed), each with its kind and status. */
export const HEADER_PATHS: { path: string; kind: AnswerKind; status: number }[] = [
  ...["/", "/home", "/watch", "/proof", "/month", "/film", "/lab", "/alta", "/metal/report", "/visa", "/airwallex", "/claude", "/security", "/docs", "/business", "/one-pager", "/status", "/tools/admin-key", "/approve/P-0001", "/enrol", "/policy"]
    .map((path) => ({ path, kind: "page" as const, status: 200 })),
  { path: "/no/such/page", kind: "not-found", status: 404 },
  { path: "/health", kind: "json", status: 200 },
  { path: "/api/snapshot", kind: "json", status: 401 },
  { path: "/live", kind: "redirect", status: 302 },
  // 13 Nov, evening (owner): the product tour and Pricing are gone; their addresses land on Home.
  { path: "/tour", kind: "redirect", status: 302 },
  { path: "/pricing", kind: "redirect", status: 302 },
  // 21 Dec 2026: the demo is on Home; /try leads there.
  { path: "/try", kind: "redirect", status: 302 },
  ...["/assets/approve.js", "/assets/approve.css", "/assets/inter.woff2", "/assets/logo-metal.svg", "/assets/favicon.svg", "/favicon.ico"]
    .map((path) => ({ path, kind: "asset" as const, status: 200 })),
];

/**
 * The one other origin a page may name: /watch plays the published demo in youtube-nocookie.com's player, loaded on a
 * click (src/redesign/filmWatch.ts; 30 Nov). Only that page, only as a frame, only that host.
 */
export const WATCH_FRAME = "; frame-src https://www.youtube-nocookie.com";
export const cspWithoutWatchFrame = (csp: string, path = "") => (path === "/watch" && csp.endsWith(WATCH_FRAME) ? csp.slice(0, -WATCH_FRAME.length) : csp);

/** The pages that may ask for Secure Payment Confirmation (payment=(self)): the approval and enrolment pages. */
export const SPC_PAGE = /^\/(approve\/[^/]+|enrol)$/;

/** What is wrong with one answer's headers; empty when nothing is. `path`: the answer's path (/watch may frame the demo). */
export function headerFaults(kind: AnswerKind, h: Headers, path = ""): string[] {
  const faults: string[] = [];
  const want = (name: string, ok: (v: string) => boolean, expected: string) => {
    const v = h.get(name);
    if (v === null || !ok(v)) faults.push(`${name}: ${v === null ? "missing" : `"${v}"`}, expected ${expected}`);
  };
  // Every answer.
  want("strict-transport-security", (v) => /^max-age=(\d+); includeSubDomains$/.test(v) && Number(/\d+/.exec(v)![0]) >= 31536000, "max-age of a year or more; includeSubDomains");
  want("x-content-type-options", (v) => v === "nosniff", "nosniff");
  want("referrer-policy", (v) => v === "no-referrer", "no-referrer");
  want("x-frame-options", (v) => v === "DENY", "DENY");
  want("content-security-policy", (c) => { const v = cspWithoutWatchFrame(c, path); return /(^|; )default-src 'none'(;|$)/.test(v) && /frame-ancestors 'none'/.test(v) && /base-uri 'none'/.test(v)
    && !/'unsafe-inline'|'unsafe-eval'|https?:|\*/.test(v); }, "default-src 'none', frame-ancestors 'none', base-uri 'none', nothing inline by keyword, no other origin (but /watch's demo player)");
  // An asset asked for with its content version (?v=, src/ui/assetVersions.ts) is cached for a year, immutable (20 Nov).
  want("cache-control", (v) => v === "no-store" || (kind === "asset" && (v === "public, max-age=86400" || v === "public, max-age=31536000, immutable")), kind === "asset" ? "no-store, a day's public cache, or a year's for a versioned file" : "no-store");
  // Each HTML document, the 404 included: passkeys for this site only, no camera, microphone or location; its own window.
  if (kind === "page" || kind === "not-found") {
    want("content-type", (v) => v.startsWith("text/html"), "text/html");
    // The approval and enrolment pages only may use the Payment Request API for this site: Secure Payment Confirmation,
    // where the browser itself shows the payee and amount the passkey signs (src/passkey/spc.ts). Every other page: off.
    const payment = SPC_PAGE.test(path) ? "payment=(self)" : "payment=()";
    want("permissions-policy", (v) => ["publickey-credentials-get=(self)", "camera=()", "microphone=()", "geolocation=()", payment, "usb=()"].every((p) => v.includes(p)) && !/payment=\([^)]*\*/.test(v),
      `passkeys for self; camera, microphone, geolocation and usb off; ${payment}`);
    want("cross-origin-opener-policy", (v) => v === "same-origin", "same-origin");
  }
  if (kind === "json") want("content-type", (v) => v.startsWith("application/json"), "application/json");
  if (kind === "redirect") want("location", (v) => v.startsWith("/"), "a path on this site");
  return faults;
}
