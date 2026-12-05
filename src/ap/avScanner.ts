// A signature scanner beside the built-in scan (ASVS V12.4.2; src/lib/fileScan.ts): with PURSER_AV_URL set (an
// HTTPS address, or http on loopback), every file the inbox takes in is POSTed there as application/octet-stream
// before it is stored. The scanner answers JSON {"clean": true} or {"clean": false, "signature": "<name>"} (a thin
// front on clamd, for example). Anything else (an error, a timeout, another shape) refuses the file: fail closed.
import { z } from "zod";
import type { ScanVerdict } from "../lib/fileScan.js";

const Answer = z.object({ clean: z.boolean(), signature: z.string().max(200).optional() });

export async function avScan(bytes: Uint8Array, env: Record<string, string | undefined>, fetchFn: typeof fetch = fetch): Promise<ScanVerdict> {
  const url = env.PURSER_AV_URL?.trim();
  if (!url) return { ok: true };
  let u: URL;
  try { u = new URL(url); } catch { return { ok: false, finding: "PURSER_AV_URL is not an address; nothing is filed until it is" }; }
  if (!(u.protocol === "https:" || (u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)))) return { ok: false, finding: "PURSER_AV_URL must be https (or http on this machine)" };
  try {
    const res = await fetchFn(u, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: new Uint8Array(bytes), signal: AbortSignal.timeout(30_000) });
    if (!res.ok) return { ok: false, finding: `the virus scanner answered ${res.status}; the file is not filed` };
    const a = Answer.safeParse(await res.json());
    if (!a.success) return { ok: false, finding: "the virus scanner's answer could not be read; the file is not filed" };
    return a.data.clean ? { ok: true } : { ok: false, finding: `the virus scanner found ${a.data.signature ?? "malware"}` };
  } catch {
    return { ok: false, finding: "the virus scanner did not answer; the file is not filed" };
  }
}
