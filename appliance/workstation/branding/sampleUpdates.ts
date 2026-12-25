// The Updates center's sample (never in a bundle): `bootc status --json` as bootc 1.x prints it on this image (the
// org.containers.bootc/v1 BootcHost: spec, then status with staged, booted and rollback, each with its image, ostree
// checksum and deploy serial), the image's own policy.json and the owner's public key, and a machine on AC power with no
// call. Made-up digests and checksums; the shape is bootc's. test/purser-os-ws-updates.test.ts drives the same samples.
import { createUpdates, type UpdateDeps } from "../src/updates.js";

const REF = "ghcr.io/agamemnon-coder/purser-os-workstation:latest";
const hex = (c: string) => c.repeat(64);
const image = (version: string, timestamp: string, digest: string, signature: unknown = "containerPolicy") => ({
  image: { image: REF, transport: "registry", signature },
  version, timestamp, imageDigest: `sha256:${digest}`, architecture: "amd64",
});
const entry = (img: ReturnType<typeof image>, checksum: string, serial: number) => ({
  image: img, cachedUpdate: null, incompatible: false, pinned: false, store: "ostreeContainer",
  ostree: { checksum, deploySerial: serial, stateroot: "fedora" },
});

export const SAMPLE_DIGESTS = { booted: `sha256:${hex("b")}`, staged: `sha256:${hex("5")}`, rollback: `sha256:${hex("a")}` };
export const SAMPLE_CHECKSUMS = { booted: hex("1"), staged: hex("2"), rollback: hex("3") };

/** bootc status --json, bootc 1.x: an image staged, one booted, one kept for rollback. */
export function sampleBootcStatus(o: { stagedSignature?: unknown; staged?: boolean } = {}): string {
  return JSON.stringify({
    apiVersion: "org.containers.bootc/v1",
    kind: "BootcHost",
    metadata: { name: "host" },
    spec: { image: { image: REF, transport: "registry", signature: "containerPolicy" }, bootOrder: "default" },
    status: {
      staged: o.staged === false ? null : entry(image("45.212", "2026-12-03T06:12:44Z", hex("5"), "stagedSignature" in o ? o.stagedSignature : "containerPolicy"), SAMPLE_CHECKSUMS.staged, 0),
      booted: entry(image("45.208", "2026-11-26T05:40:02Z", hex("b")), SAMPLE_CHECKSUMS.booted, 0),
      rollback: entry(image("45.201", "2026-11-19T05:31:57Z", hex("a")), SAMPLE_CHECKSUMS.rollback, 0),
      rollbackQueued: false,
      type: "bootcHost",
    },
  }, null, 2);
}

/** appliance/workstation/rootfs/etc/containers/policy.json, as the image ships it. */
export const SAMPLE_POLICY = JSON.stringify({
  default: [{ type: "insecureAcceptAnything" }],
  transports: {
    docker: { "ghcr.io/agamemnon-coder/purser-os-workstation": [{ type: "sigstoreSigned", keyPath: "/usr/share/purser/workstation/image-signing.pub", signedIdentity: { type: "matchRepository" } }] },
    "docker-daemon": { "": [{ type: "insecureAcceptAnything" }] },
  },
});

/** appliance/workstation/keys/image-signing.pub (a public key). */
export const SAMPLE_OWNER_KEY = "-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEPzkzmIs5Inu7pCQ5ZubmDHpzfyLh\nqNGg6hcsqNHcjC+MCcevSdhDd4c3YEOLVOdMiI52oUptfpEdMaGsW9XDfQ==\n-----END PUBLIC KEY-----\n";

export const SAMPLE_NOTES = JSON.stringify({
  schema: "purser.ws-release-notes/v1",
  title: "Updates you can trust",
  notes: ["Updates page: the booted, staged and rollback images, each with whether the owner's key signed it.", "Roll back with your PIN and key on the secure screen, bound to the exact previous image."],
});

const osRelease = (v: string, svn: number) => `NAME="Purser OS Workstation"\nIMAGE_ID=purser-os-workstation\nIMAGE_VERSION=${v}\nSECURITY_VERSION=${svn}\n`;
const deploy = (c: string) => `/ostree/deploy/fedora/deploy/${c}.0`;

/** The files of the sample machine: the policy, the owner's key, each deployment's os-release, the staged notes. */
export function sampleFiles(svn: { booted?: number; staged?: number | null } = {}): Record<string, string> {
  const files: Record<string, string> = {
    "/etc/containers/policy.json": SAMPLE_POLICY,
    "/usr/share/purser/workstation/image-signing.pub": SAMPLE_OWNER_KEY,
    [`${deploy(SAMPLE_CHECKSUMS.booted)}/usr/lib/os-release`]: osRelease("45.208", svn.booted ?? 1),
    [`${deploy(SAMPLE_CHECKSUMS.rollback)}/usr/lib/os-release`]: osRelease("45.201", 1),
    [`${deploy(SAMPLE_CHECKSUMS.staged)}/usr/share/purser/workstation/release-notes.json`]: SAMPLE_NOTES,
  };
  if (svn.staged !== null) files[`${deploy(SAMPLE_CHECKSUMS.staged)}/usr/lib/os-release`] = osRelease("45.212", svn.staged ?? 1);
  return files;
}

/** The sample machine's Updates center: on battery with the charge of every other sample page (79%), no call; nothing restarts, the gate is never reached. */
export function sampleUpdates(over: Partial<UpdateDeps> = {}) {
  const files = sampleFiles();
  return createUpdates({
    status: () => sampleBootcStatus(),
    readText: (p) => files[p] ?? null,
    power: () => [{ name: "AC", type: "Mains", online: false, capacity: null, scope: null }, { name: "BAT0", type: "Battery", online: null, capacity: 79, scope: "System" }],
    call: () => ({ meeting: false, camera: [] }),
    start: () => true,
    reboot: () => true,
    gate: async () => ({ ok: false, code: "gate", reason: "Roll back: confirm on the secure screen with your PIN and key (sample: no gate here)" }),
    doctor: async () => ({ checks: [{ id: "apps.healthz", level: "ok", label: "purser-desk answers", detail: "Running." }] }),
    record: { read: () => SAMPLE_DIGESTS.booted, write: () => undefined },
    ...over,
  });
}
