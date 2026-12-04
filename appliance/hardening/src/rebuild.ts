// The independent rebuild check (docs/security/purser-os-hardening.md, 13). A second builder (the CI job
// .github/workflows/purser-os-rebuild.yml, or anyone with appliance/hardening/scripts/rebuild-check.sh) builds the
// release's source commit from the same pins and compares the result with the published release, artifact by
// artifact. The owner's signing keys never leave the offline machine, so a rebuild cannot reproduce a signature: what
// must match are the unsigned payloads, above all the /usr partition and its dm-verity root hash (which covers every
// byte of the OS). What carries a signature (the UKIs, the verity signature partition, the whole disk image that holds
// them, the signature files) is expected to differ, and the report says so per file instead of hiding it.
// When everything that must match does, the job attests the release's SHA256SUMS (GitHub's build provenance, a
// Sigstore bundle); the Updates centre then shows "independently rebuilt: yes", verified offline like the release's own
// attestation (appliance/shell/src/sigstore.ts) but only from the rebuild workflow's identity.
import { verifyJsonl, type SigstoreTrust } from "../../shell/src/sigstore.js";

export const REBUILD_WORKFLOW = ".github/workflows/purser-os-rebuild.yml";
export const REBUILD_ASSET = "SHA256SUMS.rebuild.intoto.jsonl";

/** Signature-bearing artifacts: a rebuild with other keys cannot reproduce them (expected, listed, not a finding). */
export const SIGNED = [/\.efi$/, /verity-sig/, /\.raw(\.zst)?$/, /^SHA256SUMS\./, /\.pcrsig$/] as const;
/** Must match exactly: the OS itself and what describes it. */
export const MUST_MATCH = [/\.usr-x86-64\.[0-9a-f-]+\.raw(\.zst)?$/, /\.usr-x86-64-verity\.[0-9a-f-]+\.raw(\.zst)?$/, /\.roothash$/, /\.image\.json$/, /\.manifest$/, /\.changelog$/] as const;

const parseSums = (t: string) => new Map(t.split("\n").map((l) => /^([0-9a-f]{64}) {2}(\S+)$/.exec(l)).filter((m): m is RegExpExecArray => !!m).map((m) => [m[2]!, m[1]!] as const));

export interface Comparison { reproduced: boolean; same: string[]; differs: string[]; expected_differences: string[]; missing: string[]; extra: string[] }

export function compare(publishedSums: string, rebuiltSums: string): Comparison {
  const a = parseSums(publishedSums), b = parseSums(rebuiltSums);
  const c: Comparison = { reproduced: false, same: [], differs: [], expected_differences: [], missing: [], extra: [] };
  for (const [f, h] of a) {
    const r = b.get(f);
    const must = MUST_MATCH.some((re) => re.test(f));
    if (r === undefined) { if (must) c.missing.push(f); else c.expected_differences.push(f); continue; }
    if (r === h) c.same.push(f);
    else if (!must && SIGNED.some((re) => re.test(f))) c.expected_differences.push(f);
    else c.differs.push(f);
  }
  for (const f of b.keys()) if (!a.has(f)) c.extra.push(f);
  const mustSeen = c.same.filter((f) => MUST_MATCH.some((re) => re.test(f)));
  c.reproduced = c.differs.length === 0 && c.missing.length === 0 && mustSeen.some((f) => /\.roothash$/.test(f));
  return c;
}

/** The Updates centre's line: an attestation by the rebuild workflow over exactly this SHA256SUMS, or not. */
export function rebuildStatus(jsonl: string | null, sumsSha256: string, trust: SigstoreTrust, repo: string): { rebuilt: boolean; detail: string } {
  if (jsonl === null) return { rebuilt: false, detail: "no independent rebuild attestation is published for this release" };
  const t: SigstoreTrust = { ...trust, identity: { ...trust.identity, san_prefix: `https://github.com/${repo}/${REBUILD_WORKFLOW}@` } };
  const v = verifyJsonl(jsonl, sumsSha256, t);
  return v.ok ? { rebuilt: true, detail: `rebuilt independently from source by ${REBUILD_WORKFLOW}: ${v.detail}` } : { rebuilt: false, detail: `the rebuild attestation does not verify: ${v.detail}` };
}
