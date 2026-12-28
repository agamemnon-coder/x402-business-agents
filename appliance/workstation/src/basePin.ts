/**
 * The base image and its pin (ROADMAP.md #763, #776). quay.io prunes the untagged digests of Fedora's rolling tag within
 * days ("manifest unknown"), and Fedora publishes no dated tags: a pin on quay.io broke the workstation-image build
 * again and again in December 2026. So the build never pulls from quay.io. The owner starts
 * .github/workflows/workstation-base-copy.yml: it takes what `quay.io/fedora/fedora-silverblue:45` is today (resolveBase
 * below), copies its linux/amd64 image byte for byte, under the same digest, to this repository's own registry
 * (ghcr.io/agamemnon-coder/fedora-silverblue, tagged with its version, kept) and signs that digest (Sigstore).
 * The Containerfile pins the copy by digest; the build checks that signature before it uses it. The re-pin
 * (resolveCopy, scripts/repin-base.ts) reads the newest copy and prepares the change a person merges: the
 * Containerfile's `ARG BASE` line, the pin's record (base-pin.json: date, version, kernel, ostree commit, the package
 * names) and a pull request body with the package diff.
 *
 * Fedora signs neither the tag nor the digest of this image (no cosign signature beside it, 25 Dec 2026): what vouches
 * for the first step is TLS to quay.io and the hashes; from the copy on, the digest in git and our own signature.
 *
 * What a registry answers is data, never trusted as said:
 *   - only these two repositories and the tag 45 are ever resolved; the Containerfile's line must already name the copy,
 *     or nothing is written;
 *   - every manifest and the config are hashed here and must equal the digest they were asked by (a header is not proof);
 *   - Fedora's tag: only an OCI index or Docker manifest list with exactly one linux/amd64 manifest, whose config says it is a bootc
 *     image (`containers.bootc` = 1) of Fedora 45 (`org.opencontainers.image.version` 45.YYYYMMDD.N);
 *   - the version never goes backwards: a registry (or someone between) serving an older image than the recorded pin is
 *     refused (a rollback to a build with known holes), and so is the same version under another digest;
 *   - a bearer token is fetched only from the registry itself, anonymously (both repositories are public): no credential
 *     is sent.
 *
 * The package diff: rpm-ostree's chunked images name each layer's packages in the annotation `ostree.components`, and a
 * layer holding one package names its NEVRA in the config's history. So added and removed packages are exact, and version
 * changes are exact for every package with a layer of its own; for the rest, an `rpm -qa` list of the new image (the
 * workflow runs it in the pulled image) can be given, and is diffed against the recorded one.
 */
import { createHash } from "node:crypto";
import { z } from "zod";

export const REGISTRY = "quay.io";
export const REPOSITORY = "fedora/fedora-silverblue";
export const TAG = "45";
export const FEDORA_RELEASE = 45;
export const COPY = "ghcr.io/agamemnon-coder/fedora-silverblue";
export const COPY_WORKFLOW = "workstation-base-copy.yml";
export const BASE_LINE_RE = /^ARG BASE=ghcr\.io\/agamemnon-coder\/fedora-silverblue:45@sha256:([0-9a-f]{64})$/m;

/** The two registries ever asked, and the one place each may send us for an anonymous token. */
interface Source { host: string; repository: string; realm: string; gone: string }
const FEDORA: Source = { host: REGISTRY, repository: REPOSITORY, realm: "https://quay.io/v2/auth", gone: "pruned, or never there" };
const OURS: Source = { host: "ghcr.io", repository: "agamemnon-coder/fedora-silverblue", realm: "https://ghcr.io/token", gone: "never copied" };
const ACCEPT_INDEX = "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json";
const ACCEPT_MANIFEST = "application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json";
const MAX_BODY = 1 << 20;

export class RepinError extends Error {}
const fail = (why: string): never => { throw new RepinError(why); };
/** Our copy is not in the registry (or not public yet): not an attack and not a bug, a step nobody took. */
export class CopyMissing extends RepinError {}
/** What a person reads when the copy is not there: what is missing, why, and the three steps. */
export const copyMissing = (what: string): string => `the copy of the base image is not there yet: ${what}. `
  + `Fedora deletes each daily image within days, so the build uses a copy in this repository's own registry. `
  + `1) The owner starts ${COPY_WORKFLOW} on main (Actions, "Purser OS base copy", Run workflow). `
  + `2) The first time only: make the package fedora-silverblue public (Packages, Package settings), so everyone can build. `
  + `3) npx tsx appliance/workstation/scripts/repin-base.ts --write, and a pull request with the new pin.`;

export interface FetchAnswer { status: number; headers: { get(name: string): string | null }; arrayBuffer(): Promise<ArrayBuffer> }
export type Fetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal; redirect?: "follow" }) => Promise<FetchAnswer>;

const Digest = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const Index = z.object({
  schemaVersion: z.literal(2),
  mediaType: z.enum(["application/vnd.oci.image.index.v1+json", "application/vnd.docker.distribution.manifest.list.v2+json"]).optional(),
  manifests: z.array(z.object({ mediaType: z.string().max(200), digest: Digest, size: z.number().int().positive().max(MAX_BODY), platform: z.object({ architecture: z.string().max(32), os: z.string().max(32), variant: z.string().max(32).optional() }).optional() })).min(1).max(16),
});
const Manifest = z.object({
  schemaVersion: z.literal(2),
  config: z.object({ digest: Digest, size: z.number().int().positive().max(MAX_BODY) }),
  layers: z.array(z.object({ digest: Digest, annotations: z.record(z.string(), z.string().max(64_000)).optional() })).min(1).max(256),
  annotations: z.record(z.string(), z.string().max(4096)).optional(),
});
const Config = z.object({
  architecture: z.literal("amd64"),
  os: z.literal("linux"),
  config: z.object({ Labels: z.record(z.string(), z.string().max(4096)) }),
  history: z.array(z.object({ created_by: z.string().max(4096).optional(), empty_layer: z.boolean().optional() })).max(512).optional(),
});
const VERSION_RE = /^45\.(\d{8})\.(\d{1,3})$/;
const PKG_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/;
/** A NEVRA as rpm-ostree writes it in the history: name-[epoch:]version-release.arch. */
const NEVRA_RE = /^([A-Za-z0-9][A-Za-z0-9._+-]{0,127})-((?:\d{1,9}:)?[A-Za-z0-9._+~^]{1,64}-[A-Za-z0-9._+~^]{1,64})\.(x86_64|noarch|i686)$/;

/** The record of one pin, committed beside the Containerfile (appliance/workstation/base-pin.json). */
export const BasePin = z.strictObject({
  image: z.literal(`${COPY}:${TAG}`),
  copiedFrom: z.literal(`${REGISTRY}/${REPOSITORY}:${TAG}`),
  digest: Digest,
  pinnedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  version: z.string().regex(VERSION_RE),
  linux: z.string().regex(/^[0-9][0-9A-Za-z._+-]{0,63}$/).nullable(),
  ostreeCommit: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  packages: z.array(z.string().regex(PKG_RE)).max(8000),
  versions: z.record(z.string().regex(PKG_RE), z.string().max(140)),
});
export type BasePin = z.infer<typeof BasePin>;

export const sha256Digest = (b: Uint8Array) => `sha256:${createHash("sha256").update(b).digest("hex")}`;

/** Compare two Fedora image versions (45.YYYYMMDD.N): negative when a is older. */
export function compareVersions(a: string, b: string): number {
  const x = VERSION_RE.exec(a) ?? fail(`not a Fedora ${FEDORA_RELEASE} image version: ${a.slice(0, 40)}`);
  const y = VERSION_RE.exec(b) ?? fail(`not a Fedora ${FEDORA_RELEASE} image version: ${b.slice(0, 40)}`);
  return x[1] !== y[1] ? (x[1]! < y[1]! ? -1 : 1) : Number(x[2]) - Number(y[2]);
}

function parseJson(b: Uint8Array, what: string): unknown {
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(b)); } catch { return fail(`${what} is not JSON`); }
}

/** A registry client limited to one repository on one registry; anonymous bearer tokens from that registry only. */
function client(fetchFn: Fetch, from: Source, o: { timeoutMs?: number } = {}) {
  let token: string | null = null;
  const base = `https://${from.host}/v2/${from.repository}`;
  const timeout = () => AbortSignal.timeout(o.timeoutMs ?? 30_000);
  const ours = from === OURS;
  async function anonymousToken(challenge: string | null): Promise<string> {
    const m = /^Bearer\s+realm="([^"]{1,200})",\s*service="([^"]{1,100})"/i.exec(challenge ?? "");
    if (!m || m[1] !== from.realm || m[2] !== from.host) return fail(`the registry asked for a token from somewhere other than ${from.host}: refused`);
    const r = await fetchFn(`${from.realm}?service=${from.host}&scope=${encodeURIComponent(`repository:${from.repository}:pull`)}`, { signal: timeout() });
    // ghcr.io says DENIED for a package that does not exist and for one that is not public: it does not tell which.
    if (ours && (r.status === 401 || r.status === 403)) throw new CopyMissing(copyMissing(`${COPY} does not exist, or is not public`));
    if (r.status !== 200) fail(`${from.host} gave no anonymous token (HTTP ${r.status})`);
    const t = z.object({ token: z.string().min(8).max(8192).regex(/^[A-Za-z0-9._~+/=-]+$/) }).safeParse(parseJson(new Uint8Array(await r.arrayBuffer()).subarray(0, 16_384), `${from.host}'s token answer`));
    return t.success ? t.data.token : fail(`${from.host}'s token answer has no token`);
  }
  async function get(path: string, accept: string): Promise<Uint8Array> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const headers: Record<string, string> = { Accept: accept };
      if (token) headers.Authorization = `Bearer ${token}`;
      const r = await fetchFn(`${base}/${path}`, { headers, signal: timeout(), redirect: "follow" });
      if (r.status === 401 && !token) { token = await anonymousToken(r.headers.get("www-authenticate")); continue; }
      if (r.status === 404 && ours) throw new CopyMissing(copyMissing(`${COPY} has no ${path.slice(0, 90)}`));
      if (r.status === 404) fail(`${from.host}/${from.repository}/${path.slice(0, 90)}: not found (${from.gone})`);
      if (r.status !== 200) fail(`${from.host}/${from.repository}/${path.slice(0, 90)}: HTTP ${r.status}`);
      if (Number(r.headers.get("content-length") ?? "0") > MAX_BODY) fail(`${path}: larger than ${MAX_BODY} bytes`);
      const body = new Uint8Array(await r.arrayBuffer());
      if (body.length > MAX_BODY) fail(`${path}: larger than ${MAX_BODY} bytes`);
      return body;
    }
    return fail(`${path}: refused after a token`);
  }
  /** The body by digest, refused unless it hashes to that digest. */
  async function byDigest(kind: "manifests" | "blobs", digest: string, accept: string): Promise<Uint8Array> {
    const body = await get(`${kind}/${Digest.parse(digest)}`, accept);
    if (sha256Digest(body) !== digest) fail(`${kind}/${digest.slice(0, 19)}...: the bytes do not hash to the digest asked for`);
    return body;
  }
  /** Whether a digest is still served (the pinned one is pruned within days). */
  async function has(digest: string): Promise<boolean> {
    try { await byDigest("manifests", digest, `${ACCEPT_INDEX}, ${ACCEPT_MANIFEST}`); return true; }
    catch (e) { if (e instanceof CopyMissing || (e instanceof RepinError && /not found/.test(e.message))) return false; throw e; }
  }
  return { get, byDigest, has };
}
export const registry = (fetchFn: Fetch, o: { timeoutMs?: number } = {}) => client(fetchFn, FEDORA, o);
export const copyRegistry = (fetchFn: Fetch, o: { timeoutMs?: number } = {}) => client(fetchFn, OURS, o);

/** `digest`: what the tag names (Fedora's index; our copy's manifest). `amd64`: the image itself, which is what is pinned. */
export interface Resolved {
  digest: string; amd64: string; version: string; linux: string | null; ostreeCommit: string | null;
  packages: string[]; versions: Record<string, string>;
}

/** What Fedora's `fedora-silverblue:45` is today, every byte checked; or a RepinError saying why not. */
export async function resolveBase(fetchFn: Fetch, o: { timeoutMs?: number } = {}): Promise<Resolved> {
  const reg = registry(fetchFn, o);
  const tagBody = await reg.get(`manifests/${TAG}`, ACCEPT_INDEX);
  const digest = sha256Digest(tagBody);
  const index = Index.safeParse(parseJson(tagBody, "the tag's index"));
  if (!index.success) return fail("the tag is not an OCI index or a Docker manifest list (a single-architecture manifest is not pinned)");
  const amd = index.data.manifests.filter((m) => m.platform?.os === "linux" && m.platform.architecture === "amd64");
  if (amd.length !== 1) fail(`the index has ${amd.length} linux/amd64 manifests, not one`);
  return { digest, ...await readImage(reg, amd[0]!.digest, await reg.byDigest("manifests", amd[0]!.digest, ACCEPT_MANIFEST)) };
}

/** The newest copy in our own registry (the tag 45 there is the linux/amd64 image itself), checked the same way. */
export async function resolveCopy(fetchFn: Fetch, o: { timeoutMs?: number } = {}): Promise<Resolved> {
  const reg = copyRegistry(fetchFn, o);
  const body = await reg.get(`manifests/${TAG}`, ACCEPT_MANIFEST);
  const digest = sha256Digest(body);
  return { digest, ...await readImage(reg, digest, body) };
}

/** The Containerfile's pin must be in our registry, byte for byte; CopyMissing (with the steps) when it is not. */
export async function requireCopy(fetchFn: Fetch, digest: string, o: { timeoutMs?: number } = {}): Promise<void> {
  await copyRegistry(fetchFn, o).byDigest("manifests", digest, ACCEPT_MANIFEST);
}

async function readImage(reg: ReturnType<typeof client>, amd64: string, manifestBytes: Uint8Array): Promise<Omit<Resolved, "digest">> {
  const manifest = Manifest.safeParse(parseJson(manifestBytes, "the amd64 manifest"));
  if (!manifest.success) return fail("the amd64 manifest does not have an image manifest's shape");
  const cfgBytes = await reg.byDigest("blobs", manifest.data.config.digest, "application/vnd.oci.image.config.v1+json, application/vnd.docker.container.image.v1+json");
  const config = Config.safeParse(parseJson(cfgBytes, "the image config"));
  if (!config.success) return fail("the image config is not linux/amd64 with labels");
  const labels = config.data.config.Labels;
  if (labels["containers.bootc"] !== "1") fail("the image does not say it is a bootc image (containers.bootc)");
  const version = labels["org.opencontainers.image.version"] ?? "";
  if (!VERSION_RE.test(version)) fail(`the image's version is not Fedora ${FEDORA_RELEASE}'s (45.YYYYMMDD.N): ${version.slice(0, 40)}`);
  const linux = labels["ostree.linux"] ?? null, commit = labels["ostree.commit"] ?? null;
  const packages = new Set<string>(), versions: Record<string, string> = {};
  const history = (config.data.history ?? []).filter((h) => !h.empty_layer);
  manifest.data.layers.forEach((layer, i) => {
    const comps = (layer.annotations?.["ostree.components"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    for (const p of comps) if (PKG_RE.test(p)) packages.add(p);
    if (comps.length === 1) { const n = NEVRA_RE.exec(history[i]?.created_by ?? ""); if (n && n[1] === comps[0]) versions[n[1]!] = `${n[2]}.${n[3]}`; }
  });
  if (packages.size < 100) fail(`the layers name only ${packages.size} packages: not a chunked rpm-ostree image, or the annotations changed`);
  return { amd64, version, linux: linux && /^[0-9][0-9A-Za-z._+-]{0,63}$/.test(linux) ? linux : null, ostreeCommit: commit && /^[0-9a-f]{64}$/.test(commit) ? commit : null, packages: [...packages].sort(), versions };
}

/** `rpm -qa --qf '%{NAME}\t%{EPOCHNUM}:%{VERSION}-%{RELEASE}.%{ARCH}\n'`, strictly: name -> evr.arch (epoch 0 dropped). */
export function parseRpmList(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const m = /^([A-Za-z0-9][A-Za-z0-9._+-]{0,127})\t(\d{1,9}):([A-Za-z0-9._+~^]{1,64}-[A-Za-z0-9._+~^]{1,64}\.[a-z0-9_]{2,16})$/.exec(line);
    if (!m) return fail(`not an rpm -qa line: ${line.slice(0, 80)}`);
    const evr = m[2] === "0" ? m[3]! : `${m[2]}:${m[3]}`;
    // gpg-pubkey is not software; a multilib duplicate keeps the first, deterministic for one image.
    if (m[1] !== "gpg-pubkey" && !(m[1]! in out)) out[m[1]!] = evr;
  }
  if (Object.keys(out).length < 100) fail("the rpm list names fewer than 100 packages");
  return out;
}

export interface PackageDiff { added: string[]; removed: string[]; changed: { name: string; from: string; to: string }[]; unknownVersions: number }
export function diffPackages(before: Pick<BasePin, "packages" | "versions">, after: Pick<Resolved, "packages" | "versions">): PackageDiff {
  const b = new Set(before.packages), a = new Set(after.packages);
  const changed: PackageDiff["changed"] = [];
  let unknown = 0;
  for (const p of after.packages) {
    if (!b.has(p)) continue;
    const from = before.versions[p], to = after.versions[p];
    if (from && to) { if (from !== to) changed.push({ name: p, from, to }); } else unknown++;
  }
  return { added: after.packages.filter((p) => !b.has(p)), removed: before.packages.filter((p) => !a.has(p)), changed, unknownVersions: unknown };
}

/** Refuse what must never be pinned: an older image than the record, or the same version under another digest. */
export function checkAdvance(previous: BasePin | null, next: Resolved): void {
  if (!previous || next.amd64 === previous.digest) return;
  const c = compareVersions(next.version, previous.version);
  if (c < 0) fail(`the registry serves ${next.version}, older than the pinned ${previous.version}: refused (a rollback)`);
  if (c === 0) fail(`the registry serves ${next.version} under a new digest: the same version must not change; refused`);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The Containerfile with the new digest and the pin's date in its comment; refused unless the line names this base. */
export function rewriteContainerfile(text: string, digest: string, date: string): string {
  if (!BASE_LINE_RE.test(text)) fail(`the Containerfile's ARG BASE does not name ${COPY}:${TAG}@sha256:...: not rewritten`);
  const hex = Digest.parse(digest).slice(7);
  const [y, mo, d] = date.split("-").map(Number) as [number, number, number];
  const comment = `# Re-pinned ${d} ${MONTHS[mo - 1]} ${y} by scripts/repin-base.ts (record: base-pin.json): our own copy of Fedora's image, same digest.\n# quay.io deletes Fedora's within days; "denied" or "manifest unknown" here: start workstation-base-copy.yml, then re-pin.\n`;
  return text.replace(/^# Re-pinned [^\n]*\n# [^\n]*\n(?=ARG BASE=)/m, comment).replace(BASE_LINE_RE, `ARG BASE=${COPY}:${TAG}@sha256:${hex}`);
}

export function pinRecord(r: Resolved, date: string, rpm: Record<string, string> | null): BasePin {
  const versions = rpm ? Object.fromEntries(Object.entries(rpm).filter(([k]) => r.packages.includes(k)).sort(([x], [y]) => (x < y ? -1 : 1))) : r.versions;
  return BasePin.parse({ image: `${COPY}:${TAG}`, copiedFrom: `${REGISTRY}/${REPOSITORY}:${TAG}`, digest: r.amd64, pinnedAt: date, version: r.version, linux: r.linux, ostreeCommit: r.ostreeCommit, packages: r.packages, versions });
}

const LIST_MAX = 60;
const list = (xs: string[]) => (xs.length ? `${xs.slice(0, LIST_MAX).map((x) => `\`${x}\``).join(", ")}${xs.length > LIST_MAX ? `, and ${xs.length - LIST_MAX} more` : ""}` : "none");

/** The pull request's body: what moved, and what the owner checks before merging. Package names are Fedora's, as data. */
export function prBody(previous: BasePin | null, next: BasePin, diff: PackageDiff | null): string {
  const short = (d: string | undefined) => (d ? `\`${d.slice(0, 19)}…\`` : "unknown");
  const lines = [
    `Re-pins the Purser OS Workstation base to our own copy of Fedora's \`fedora-silverblue:45\` (\`${COPY}\`), ${next.pinnedAt} (appliance/workstation/ROADMAP.md #763).`,
    "",
    "| | Before | After |", "|---|---|---|",
    `| Version | ${previous?.version ?? "unknown"} | ${next.version} |`,
    `| Digest (linux/amd64) | ${short(previous?.digest)} | ${short(next.digest)} |`,
    `| Kernel | ${previous?.linux ?? "unknown"} | ${next.linux ?? "unknown"} |`,
    `| Packages | ${previous?.packages.length ?? "unknown"} | ${next.packages.length} |`,
    "",
    "Checked by `appliance/workstation/scripts/repin-base.ts`: the manifest and the config each hash to their digest; the config says `containers.bootc=1` and a Fedora 45 version; the version moved forward (an older image is refused).",
    "",
  ];
  if (diff) {
    const changed = diff.changed.slice(0, LIST_MAX).map((c) => `\`${c.name}\` ${c.from} → ${c.to}`).join("; ");
    lines.push("### Package diff", "",
      `- Added (${diff.added.length}): ${list(diff.added)}`,
      `- Removed (${diff.removed.length}): ${list(diff.removed)}`,
      `- New versions (${diff.changed.length}): ${changed || "none"}${diff.changed.length > LIST_MAX ? `; and ${diff.changed.length - LIST_MAX} more` : ""}`,
      `- Versions not compared: ${diff.unknownVersions} (packages sharing an image layer; pass \`--rpm-list\` from the new image to compare them all)`, "");
  }
  lines.push("### Before merging", "",
    "- [ ] `workstation-image` found the copy, checked its signature (made by workstation-base-copy.yml on main) and built this branch (the full profile) and `bootc container lint` passed",
    "- [ ] Nothing the Containerfile removes or checks for moved (the removed browser and terminal, `nodejs24-bin`, the shape of `gdm-password`)",
    "- [ ] A person merges; the robot never does",
    "", "Test money only: this changes the operating system's base image, not the money path.");
  return `${lines.join("\n")}\n`;
}
