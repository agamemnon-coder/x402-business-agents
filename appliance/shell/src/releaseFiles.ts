// The one list of release keys and signed release files (mkosi.extra/usr/lib/purser/release-files.json), for the
// TypeScript side: the freshness check, the Updates centre and its download. The shell scripts read the same file.
import { z } from "zod";
import list from "../../mkosi.extra/usr/lib/purser/release-files.json" with { type: "json" };

const List = z.object({
  schema: z.literal("purser.release-files/v1"), about: z.string(),
  keys: z.array(z.object({ id: z.enum(["slh-dsa-pem", "slh-dsa", "hss", "timestamp", "sigstore"]), path: z.string().startsWith("/usr/lib/purser/"), starts: z.string().min(1), need: z.enum(["always", "when-pinned"]) }).strict()),
  release: z.array(z.object({ name: z.string().regex(/^[A-Za-z0-9._-]+$/), need: z.enum(["always", "hss"]), made_by: z.string() }).strict()),
  attestation_suffix: z.literal(".purser-attestation"),
}).strict();
export const RELEASE_FILES = List.parse(list);

export function keyPath(id: (typeof RELEASE_FILES.keys)[number]["id"]): string {
  const k = RELEASE_FILES.keys.find((x) => x.id === id);
  if (!k) throw new Error(`release-files.json names no ${id} key`);
  return k.path;
}

/** The signed files to fetch from a release that offers `offered`; one this image needs and the release lacks is named. */
export function signedFiles(offered: readonly string[], hssPinned: boolean): string[] {
  const out: string[] = [];
  for (const f of RELEASE_FILES.release) {
    if (offered.includes(f.name)) out.push(f.name);
    else if (f.need === "always" || hssPinned) throw new Error(`the release has no ${f.name}`);
  }
  return [...out, ...offered.filter((n) => n.endsWith(RELEASE_FILES.attestation_suffix))];
}
