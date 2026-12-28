// Gradual rollout (P10-021): `npm run deploy -- --canary <percent>` uploads the bundle as a new Worker version, serves
// it to that share of requests beside the live one, checks the new version itself (the version override header) and the
// mix, then promotes it to 100% or puts the old version back alone. These are the steps and the decision, without
// Cloudflare: the arguments wrangler gets, the version ids read from its output, and the refusals.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkFirst, checkFirstAsked, type CheckFirstDeps, type Step, triggersStep, WRANGLER, canaryAbortStep, canaryDecision, canaryPercent, canaryRefusal, canaryUploadStep, currentVersionId, splitStep, TARGETS, uploadedVersionId, versionOverride } from "../scripts/deploy.js";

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

describe("checked before it serves (--check-first, P10-021)", () => {
  const status = JSON.stringify({ versions: [{ version_id: OLD, percentage: 100 }] });
  /** A Cloudflare that keeps what serves; `check` is what the new version's health says through the override. */
  function cloudflare(o: { status?: string; upload?: string; check?: () => Promise<string[]> } = {}) {
    let serves = `${OLD}@100%`;
    const did: string[] = [], servedDuringCheck: string[] = [];
    const say = (s: Step) => s.args.slice(1).filter((a, i, all) => a !== "-c" && all[i - 1] !== "-c" && a !== "-y").join(" ");
    const d: CheckFirstDeps = {
      run: (steps) => { for (const s of steps) { did.push(say(s)); if (s.args[1] === "versions" && s.args[2] === "deploy") serves = s.args.filter((a) => /@\d+%$/.test(a)).join(" "); } },
      read: (s) => { did.push(say(s)); return s.args[1] === "deployments" ? o.status ?? status : o.upload ?? `Worker Version ID: ${NEW}`; },
      check: async (_t, _s, headers) => { servedDuringCheck.push(serves); expect(headers).toEqual({ "Cloudflare-Workers-Version-Overrides": expect.stringContaining(NEW) }); return (o.check ?? (async () => []))(); },
    };
    return { d, did, serves: () => serves, servedDuringCheck };
  }
  const go = (t: typeof TRY, c: ReturnType<typeof cloudflare>) => checkFirst(t, { dir: "/b", stamp: ["--var", "GIT_SHA:0123456"], sha: SHA }, c.d);

  it("every target, the forward-only ones too: nobody gets the new version until its own health is right, then it serves alone and the triggers follow", async () => {
    for (const t of TARGETS) {
      const c = cloudflare();
      expect(await go(t, c), t.name).toMatchObject({ ok: true });
      expect(c.servedDuringCheck, t.name).toEqual([`${NEW}@0% ${OLD}@100%`]);
      expect(c.serves(), t.name).toBe(`${NEW}@100%`);
      expect(c.did.at(-1), t.name).toBe("triggers deploy");
      // The database's migrations go in before the version that needs them, after the bookmark.
      const at = (w: string) => c.did.findIndex((x) => x.startsWith(w));
      if (t.d1) expect([at("d1 time-travel") < at("d1 migrations"), at("d1 migrations") < at("versions upload")]).toEqual([true, true]);
      // Never a deploy that serves at once, and never kit11's secret put, which does.
      expect(c.did.some((x) => x.startsWith("deploy ") || x.startsWith("secret "))).toBe(false);
    }
  });

  it("a wrong health, or a check that breaks: the old version serves alone, as it did all along, and no trigger changes", async () => {
    for (const check of [async () => ["purser-try: the live health reports fedcba987654, not 0123456789ab"], async () => { throw new Error("no network"); }]) {
      const c = cloudflare({ check }), r = await go(TRY, c);
      expect(r.ok).toBe(false);
      expect(r.lines.join(" ")).toMatch(/was never served to anybody/);
      expect(c.serves()).toBe(`${OLD}@100%`);
      expect(c.did.some((x) => x.startsWith("triggers"))).toBe(false);
      expect(c.did.some((x) => x.includes(`${NEW}@100%`))).toBe(false);
    }
  });

  it("two versions already serving, or an upload that names none: nothing new is served", async () => {
    const two = cloudflare({ status: JSON.stringify({ versions: [{ version_id: OLD, percentage: 90 }, { version_id: NEW, percentage: 10 }] }) });
    expect((await go(TRY, two)).lines[0]).toMatch(/Nothing was uploaded/);
    expect(two.did).toHaveLength(1);
    const none = cloudflare({ upload: "Uploaded" });
    expect((await go(TRY, none)).ok).toBe(false);
    expect(none.serves()).toBe(`${OLD}@100%`);
  });

  it("is asked with the flag or the workflow's box, and only then", () => {
    expect(checkFirstAsked(["--check-first"], {})).toBe(true);
    expect(checkFirstAsked([], { PURSER_DEPLOY_CHECK_FIRST: "true" })).toBe(true);
    for (const v of [undefined, "", "false", "1"]) expect(checkFirstAsked(["--only", "kit11"], { PURSER_DEPLOY_CHECK_FIRST: v })).toBe(false);
    const wf = readFileSync(".github/workflows/deploy.yml", "utf8");
    expect(wf).toMatch(/check_first:\n {8}description: [^\n]+\n {8}type: boolean\n {8}default: false/);
    expect(wf.split("PURSER_DEPLOY_CHECK_FIRST: ${{ inputs.check_first }}")).toHaveLength(TARGETS.length + 1);
    expect(triggersStep(KIT, "/n").args).toEqual([WRANGLER, "triggers", "deploy", "-c", KIT.config]);
  });
});
