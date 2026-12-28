// The post-deploy check (docs/security/code-transparency.md, "After a deploy"): fetch what the live site serves and hold
// it to the manifest that was published for it. Fails loudly on any difference:
// - /.well-known/purser-code-manifest.json is the record published (canonical JSON, byte for byte), and it verifies;
// - every file of the bundle that has a URL answers there with exactly its bytes (SHA-384 and size);
// - every approval page answers, every script it runs is the manifest's (./verify.ts verifyPageAgainstManifest, the
//   client's own check), and each script tag with a src carries the integrity attribute of the bytes listed.
// What it proves: what this address serves now, to this machine (as npm run verify-approval-page). A server that
// answers this check one way and a phone another is what the client's own check (the extension, the key host) is for.

import { canonicalJson, CODE_MANIFEST_PATH, samplePath, scriptsOfHtml, sriOf, type CodeLogRecord } from "./manifest.js";
import { sha384B64, verifyPageAgainstManifest, verifyRecord, type CodeTrust, type LoadedScript } from "./verify.js";

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const NO_CACHE: RequestInit = { headers: { "cache-control": "no-cache" }, redirect: "manual" };

/** The problems with the live site against the published record; [] when it serves exactly that. Lines say what passed. */
export async function liveCodeCheck(record: CodeLogRecord, trust: CodeTrust, doFetch: FetchLike = (u, i) => fetch(u, i)): Promise<{ problems: string[]; lines: string[] }> {
  const m = record.signed.manifest;
  const problems: string[] = [];
  const lines: string[] = [];
  const at = (path: string) => `${m.origin}${path}`;
  const get = async (path: string): Promise<{ status: number; bytes: Uint8Array } | null> => {
    try {
      const r = await doFetch(at(path), NO_CACHE);
      return { status: r.status, bytes: new Uint8Array(await r.arrayBuffer()) };
    } catch (e) { problems.push(`${path}: not reached (${e instanceof Error ? e.message : String(e)})`); return null; }
  };

  // The record the site serves is the one published.
  const own = await verifyRecord({ record, trust });
  if (!own.ok) problems.push(`the published record itself does not verify (${own.reason}: ${own.details.join("; ")})`);
  const served = await get(CODE_MANIFEST_PATH);
  if (served) {
    let same = false;
    try { same = served.status === 200 && canonicalJson(JSON.parse(new TextDecoder().decode(served.bytes))) === canonicalJson(record); } catch { /* not JSON */ }
    if (!same) problems.push(`${CODE_MANIFEST_PATH} answered ${served.status} and is not the record published for commit ${m.git.commit.slice(0, 12)}`);
    else lines.push(`ok    ${CODE_MANIFEST_PATH}: the record published (log index ${record.entry.logIndex})`);
  }

  // Every served file, byte for byte.
  let files = 0;
  for (const f of m.files) {
    if (f.route === null) continue;
    const r = await get(f.route);
    if (!r) continue;
    const h = await sha384B64(r.bytes);
    if (r.status !== 200) problems.push(`${f.route}: answered ${r.status}`);
    else if (h !== f.sha384 || r.bytes.length !== f.size) problems.push(`${f.route}: serves sha384-${h} (${r.bytes.length} bytes), the manifest lists sha384-${f.sha384} (${f.size} bytes)`);
    else files++;
  }
  lines.push(`ok    ${files} served file(s) byte for byte as listed`);

  // Every approval page: its scripts, as the client checks them, and the integrity attribute of each script from a URL.
  for (const p of m.pages) {
    const path = samplePath(p.path);
    const r = await get(path);
    if (!r) continue;
    if (r.status !== 200) { problems.push(`${path}: answered ${r.status}`); continue; }
    const html = new TextDecoder().decode(r.bytes);
    const loaded: LoadedScript[] = [];
    for (const t of scriptsOfHtml(html)) {
      if (t.src === null) { loaded.push({ src: null, content: t.text }); continue; }
      const listed = p.scripts.find((s) => s.src === t.src);
      if (listed && t.integrity !== sriOf(listed.sha384)) problems.push(`${path}: <script src="${t.src}"> carries integrity ${t.integrity ?? "none"}, not ${sriOf(listed.sha384)}`);
      const body = t.src.startsWith("/") ? await get(t.src) : null;
      loaded.push(body ? { src: t.src, content: body.bytes } : { src: t.src, sha384: "" });
    }
    // What the page's own script loads later (Purser Cloud's screens): every file the manifest lists for it, as served now.
    for (const s of p.scripts) if (s.src !== null && !loaded.some((l) => l.src === s.src)) { const body = await get(s.src); if (body) loaded.push({ src: s.src, content: body.bytes }); }
    const v = await verifyPageAgainstManifest(m.origin, loaded, { record, trust, page: path });
    if (!v.ok) problems.push(...v.details.map((d) => `${path}: ${d}`));
    else lines.push(`ok    ${path}: ${v.scripts_checked} script(s) as listed`);
  }
  return { problems, lines };
}
