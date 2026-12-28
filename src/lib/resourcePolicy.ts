// Cross-Origin-Resource-Policy, one rule for the site and Purser Cloud (worker/src/core.ts withSiteBaseline,
// cloud/src/baseHeaders.ts): another site's page may not load an answer of ours as its own script, picture or frame.
// Two kinds may be loaded anywhere: a picture (Purser's icon in an MCP client, the portal's pictures from the site;
// none holds a company's data without its bearer token) and a file that says any origin may read it. A redirect holds
// nothing and a browser checks each step of a load, so it never stops such a picture on its way (http to https).
export function resourcePolicyOf(h: Headers, status: number): "same-origin" | "cross-origin" {
  return (status >= 300 && status < 400) || (h.get("content-type") ?? "").toLowerCase().startsWith("image/") || h.get("access-control-allow-origin") === "*" ? "cross-origin" : "same-origin";
}
