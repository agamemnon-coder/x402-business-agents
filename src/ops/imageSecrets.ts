// The secret scan of a container image before it is published (master checklist P04-018): the 8 GB Purser OS
// Workstation, saved as an OCI archive and read as a stream (src/ops/streamSecrets.ts), layer by layer. An image is
// public once it is pushed, and a key in one of its layers cannot be taken back, not even by a later layer that deletes
// the file: every layer is read, not the final file system.
//
// What does not stop it, each for a reason that can be checked:
//   - a layer of the base image, by its diff id: published already, by Fedora and in our own copy. Counted, not hidden;
//   - a file whose SHA-256 is the one in the image's rpm database: byte for byte what Fedora publishes in that package
//     (its test keys, its compressed firmware and modules). Path and name are not enough: a file of ours at the same
//     path has another hash;
//   - a rule in security/policies/image-secrets-allow.json, by path and kind.
// Everything else stops the publish, also what the scan could not open. Fail closed: a base that is not the first layers
// of this image, a manifest that does not match its configuration, or an empty rpm list is an error, never a pass. A
// finding never carries the value.
import { z } from "zod";
import type { AllowRule, ArtifactFinding } from "./artifactSecrets.js";

export class ImageScanError extends Error {}

const Sha = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const Index = z.object({ manifests: z.array(z.object({ digest: Sha })).length(1) });
const Manifest = z.object({ config: z.object({ digest: Sha }), layers: z.array(z.object({ digest: Sha })).min(1) });
const Config = z.object({ rootfs: z.object({ diff_ids: z.array(Sha).min(1) }) });

interface ImageLayers { base: Set<string>; own: Set<string> }

function parse<T>(schema: z.ZodType<T>, text: string, what: string): T {
  let j: unknown;
  try { j = JSON.parse(text); } catch { throw new ImageScanError(`${what} is not JSON`); }
  const r = schema.safeParse(j);
  if (!r.success) throw new ImageScanError(`${what} has another shape than an image's`);
  return r.data;
}

/** Which layer blobs of the archive are the base's and which are ours. `member` reads one small file of the archive,
 *  `names` lists every file in it: a layer that is named but not there was not read, and is an error. */
export function imageLayers(member: (path: string) => string, names: readonly string[], baseDiffIds: readonly string[]): ImageLayers {
  const blob = (d: string) => `blobs/sha256/${d.slice(7)}`;
  const manifest = parse(Manifest, member(blob(parse(Index, member("index.json"), "index.json").manifests[0]!.digest)), "the image's manifest");
  const ids = parse(Config, member(blob(manifest.config.digest)), "the image's configuration").rootfs.diff_ids;
  if (ids.length !== manifest.layers.length) throw new ImageScanError("the image's manifest and configuration name a different number of layers");
  if (!baseDiffIds.length || baseDiffIds.length >= ids.length || !baseDiffIds.every((d, i) => d === ids[i])) throw new ImageScanError("the base's layers are not the first layers of this image: nothing is taken for the base's");
  const there = new Set(names);
  if (!manifest.layers.every((l) => there.has(blob(l.digest)))) throw new ImageScanError("a layer named in the image's manifest is not in the archive");
  const hex = manifest.layers.map((l) => l.digest.slice(7));
  const own = new Set(hex.slice(baseDiffIds.length));
  // The same blob in both parts is held to the stricter rule.
  return { base: new Set(hex.slice(0, baseDiffIds.length).filter((h) => !own.has(h))), own };
}

/** The file digests of `rpm -qa --qf '[%{FILEDIGESTS}\n]'`; empty lines (folders, links) are dropped. */
export function rpmDigests(text: string): Set<string> {
  const lines = text.split("\n").filter((l) => l !== "");
  const bad = lines.find((l) => !/^[0-9a-f]{64}$/.test(l));
  if (bad !== undefined) throw new ImageScanError("the rpm list holds a line that is not a SHA-256");
  if (lines.length < 1000) throw new ImageScanError(`the rpm list names ${lines.length} files: that is not the image's rpm database`);
  return new Set(lines);
}

interface ImageVerdict { open: ArtifactFinding[]; base: number; published: number; accepted: number }

/** Sorts the findings of a stream scan with `hashes: true` into what stops the publish and what does not. */
export function judgeImage(findings: readonly ArtifactFinding[], layers: ImageLayers, rpm: ReadonlySet<string>, rules: readonly AllowRule[]): ImageVerdict {
  const compiled = rules.map((r) => ({ kind: r.kind, re: new RegExp(r.path) }));
  const v: ImageVerdict = { open: [], base: 0, published: 0, accepted: 0 };
  for (const f of findings) {
    const [, blob = "", ...inner] = f.where.split("!/");
    const layer = /^blobs\/sha256\/([0-9a-f]{64})$/.exec(blob)?.[1];
    // A finding on the whole layer (a broken stream, one nested too deep) has no path inside it, and is never a pass.
    if (layer && inner.length && layers.base.has(layer)) v.base++;
    else if (layer && inner.length && f.digests?.some((d) => rpm.has(d))) v.published++;
    else if (layer && inner.length && compiled.some((r) => r.kind === f.kind && r.re.test(inner.join("!/").replace(/^\.\//, "")))) v.accepted++;
    else v.open.push(f);
  }
  return v;
}
