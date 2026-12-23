// Gradual rollout (P10-021): `npm run deploy -- --canary <percent>` uploads the bundle as a new Worker version, serves
// it to that share of requests beside the live one, checks the new version itself (the version override header) and the
// mix, then promotes it to 100% or puts the old version back alone. These are the steps and the decision, without
// Cloudflare: the arguments wrangler gets, the version ids read from its output, and the refusals.
import { describe, expect, it } from "vitest";
import { canaryAbortStep, canaryDecision, canaryPercent, canaryRefusal, canaryUploadStep, currentVersionId, splitStep, TARGETS, uploadedVersionId, versionOverride } from "../scripts/deploy.js";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const OLD = "11111111-2222-4333-8444-555555555555";
const NEW = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const TRY = TARGETS.find((t) => t.name === "purser-try")!;
const KIT = TARGETS.find((t) => t.name === "kit11")!;

describe("canary deploy (P10-021)", () => {
  it("reads the percentage, 1 to 50, and refuses anything else", () => {
    expect(canaryPercent([])).toBeNull();
    expect(canaryPercent(["--canary", "10"])).toBe(10);
    expect(canaryPercent(["--canary=25"])).toBe(25);
    for (const bad of [["--canary"], ["--canary", "0"], ["--canary", "51"], ["--canary", "12.5"], ["--canary", "all"]]) expect(() => canaryPercent(bad)).toThrow(/1 to 50/);
  });

  it("refuses kit11, whose secret put would deploy a version at once", () => {
    expect(canaryRefusal({ ...TRY, forwardOnly: undefined })).toBeNull(); // while it only goes forward it is refused: test/deploy-safe.test.ts
    expect(canaryRefusal(KIT)).toMatch(/RELAY_TOKEN/);
  });

  it("uploads the prebuilt bundle as a version that serves nothing yet, with its assets and stamp", () => {
    const s = canaryUploadStep(TRY, "/b", ["--var", "GIT_SHA:0123456"], "/usr/bin/node");
    expect(s.args.slice(1, 3)).toEqual(["versions", "upload"]);
    expect(s.args).toContain("--no-bundle");
    expect(s.args).toEqual(expect.arrayContaining(["--assets", "/b/purser-try/assets", "-c", TRY.config, "--var", "GIT_SHA:0123456"]));
    expect(s.args).not.toContain("deploy");
  });

  it("reads the new version id from wrangler's output, and the live one only when it alone serves 100%", () => {
    expect(uploadedVersionId(`Uploaded purser-try\nWorker Version ID: ${NEW}\n`)).toBe(NEW);
    expect(uploadedVersionId("Uploaded, no id")).toBeNull();
    expect(currentVersionId(JSON.stringify({ versions: [{ version_id: OLD, percentage: 100 }] }))).toBe(OLD);
    expect(currentVersionId(JSON.stringify({ versions: [{ version_id: OLD, percentage: 90 }, { version_id: NEW, percentage: 10 }] }))).toBeNull();
    expect(currentVersionId("not json")).toBeNull();
    expect(currentVersionId(JSON.stringify({ versions: [{ version_id: "not-a-uuid", percentage: 100 }] }))).toBeNull();
  });

  it("splits the traffic, promotes to the new version alone, or puts the old one back alone", () => {
    expect(splitStep(TRY, NEW, OLD, 10, SHA, "/n").args.slice(1)).toEqual(["versions", "deploy", `${NEW}@10%`, `${OLD}@90%`, "-y", "-c", TRY.config, "-m", "canary 10% 0123456789ab"]);
    expect(splitStep(TRY, NEW, OLD, 100, SHA, "/n").args.slice(1)).toEqual(["versions", "deploy", `${NEW}@100%`, "-y", "-c", TRY.config, "-m", "promote 0123456789ab"]);
    expect(canaryAbortStep(TRY, OLD, SHA, "/n").args.slice(1)).toEqual(["versions", "deploy", `${OLD}@100%`, "-y", "-c", TRY.config, "-m", "canary failed its check for 0123456789ab"]);
    expect(versionOverride(TRY, NEW)).toEqual({ "Cloudflare-Workers-Version-Overrides": `purser-try="${NEW}"` });
  });

  it("promotes only when the new version and the mix both passed (the refusal: any problem aborts)", () => {
    expect(canaryDecision({ newVersion: [], mixed: [] })).toBe("promote");
    expect(canaryDecision({ newVersion: ["purser-try: the live health reports fedcba987654, not 0123456789ab"], mixed: [] })).toBe("abort");
    expect(canaryDecision({ newVersion: [], mixed: ["purser-try: during the canary answered 500"] })).toBe("abort");
  });
});
