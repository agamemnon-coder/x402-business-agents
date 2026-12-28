// Purser Cloud's portal as a browser gets it: the document at / and every file it names (cloud/src/parts/page.ts), each
// checked against the document's SHA-384 as the browser does, put after one another. For a test of what is served.
import { createHash } from "node:crypto";

export async function portalWhole(get: (path: string) => Promise<Response>): Promise<{ response: Response; document: string; parts: Map<string, string>; whole: string }> {
  const response = await get("/"), document = await response.text(), parts = new Map<string, string>();
  const named = new Map<string, string>();
  for (const m of document.matchAll(/"(\/assets\/portal\/[^"]+)","(sha384-[^"]+)"/g)) named.set(m[1]!, m[2]!);
  const look = /href="(\/assets\/portal\/[^"]+)" integrity="(sha384-[^"]+)"/.exec(document);
  if (look) named.set(look[1]!, look[2]!);
  if (named.size < 3) throw new Error("the portal's document names no parts");
  for (const [path, sri] of named) {
    const r = await get(path), body = Buffer.from(await r.arrayBuffer());
    if (r.status !== 200) throw new Error(`${path} answered ${r.status}`);
    if (`sha384-${createHash("sha384").update(body).digest("base64")}` !== sri) throw new Error(`${path} is not the file the document names`);
    parts.set(path, body.toString("utf8"));
  }
  return { response, document, parts, whole: [document, ...parts.values()].join("\n") };
}
