// Whether a domain takes mail (28 Dec 2026, the owner: "emails should be real"): asked at Cloudflare's own DNS resolver, the
// company this site already runs on, with the domain only and never the whole address. False only when the answer is
// certain: the domain does not exist, or says itself that it takes none (RFC 7505, a single "." as its mail server).
// Anything else, a slow answer too, is null: a real person is never turned away for it, the button in the mail decides.
export function mailDomainCheck(get: (url: string, init: RequestInit) => Promise<Response>, timeoutMs = 2_500): (domain: string) => Promise<boolean | null> {
  return async (domain) => {
    if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/i.test(domain) || domain.length > 253) return null;
    try {
      const r = await get(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain.toLowerCase())}&type=MX`, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(timeoutMs) });
      const j = (await r.json()) as { Status?: unknown; Answer?: { type?: unknown; data?: unknown }[] };
      if (!r.ok) return null;
      if (j.Status === 3) return false;
      const mx = (Array.isArray(j.Answer) ? j.Answer : []).filter((a) => a.type === 15).map((a) => String(a.data).trim());
      return mx.length ? !mx.every((x) => /^\d+\s+\.$/.test(x)) : null;
    } catch { return null; }
  };
}
