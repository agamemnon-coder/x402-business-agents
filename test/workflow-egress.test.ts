// P09-007: a build job may speak only to the hosts it needs (Harden-Runner, egress-policy: block with a list). The jobs that
// still only record what they reach (audit) are named here: the list may get shorter, never longer, so a new workflow blocks
// from its first day. Then each list against what its own job asks: the badge check's images, the actions' own hosts.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { allBadges } from "../scripts/badges-check.js";

type Job = { steps?: { uses?: string; run?: string; with?: Record<string, string> }[] };
const DIR = ".github/workflows";
const jobs = readdirSync(DIR).filter((f) => f.endsWith(".yml")).sort().flatMap((f) => Object.entries((parse(readFileSync(`${DIR}/${f}`, "utf8")) as { jobs: Record<string, Job> }).jobs).filter(([, j]) => j.steps).map(([name, j]) => {
  const w = j.steps!.find((s) => s.uses?.startsWith("step-security/harden-runner@"))?.with;
  return { f: f.slice(0, -4), name, policy: w?.["egress-policy"], hosts: (w?.["allowed-endpoints"] ?? "").split(/\s+/).filter(Boolean), steps: j.steps! };
}));

/** Why each still only records: its hosts are not certain yet. A job that moves to block leaves this list. */
const AUDIT: Record<string, { jobs: number; why: string }> = {
  accessibility: { jobs: 1, why: "browser downloads" },
  ci: { jobs: 16, why: "browsers, Java, Dafny, container images: read from the runs' own records first" },
  "copilot-setup-steps": { jobs: 1, why: "the dev container's tools" },
  "dast-zap": { jobs: 1, why: "a scanner's own downloads" },
  "dast-zap-nightly": { jobs: 1, why: "a scanner's own downloads" },
  "dependency-review": { jobs: 1, why: "a required check whose action asks licence and scorecard services" },
  fuzz: { jobs: 1, why: "builds and runs with npm's cache" },
  "nightly-evidence": { jobs: 2, why: "browser downloads" },
  observatory: { jobs: 1, why: "asks outside scanners" },
  publish: { jobs: 1, why: "PyPI's publish action runs in a container" },
  "purser-os-rebuild": { jobs: 1, why: "Fedora's mirrors and build tools" },
  "release-verify": { jobs: 2, why: "slsa-verifier's trust roots" },
  "tap-interop": { jobs: 1, why: "another project's sources and packages" },
};

describe("egress of the workflows' jobs", () => {
  it("only the jobs named above still record without blocking; none was added", () => {
    const now: Record<string, number> = {};
    for (const j of jobs) if (j.policy === "audit") now[j.f] = (now[j.f] ?? 0) + 1;
    expect(now).toEqual(Object.fromEntries(Object.entries(AUDIT).map(([f, a]) => [f, a.jobs])));
    expect(jobs.filter((j) => j.policy === "block").length).toBeGreaterThan(jobs.filter((j) => j.policy === "audit").length);
  });
  it("a job that blocks lists hosts one by one, on 443, with no wildcard, and no list is empty", () => {
    for (const j of jobs) if (j.policy === "block") {
      expect(j.hosts.length, `${j.f} ${j.name}`).toBeGreaterThan(0);
      expect(new Set(j.hosts).size, `${j.f} ${j.name}`).toBe(j.hosts.length);
    }
    for (const j of jobs.filter((x) => ["dco", "change-ticket", "threat-model", "knip", "security-insights", "scorecard", "badges", "pq-tls", "osv-scanner"].includes(x.f))) {
      expect(j.policy, j.f).toBe("block");
      for (const h of j.hosts) expect(h, j.f).toMatch(/^[a-z0-9.-]+:443$/);
    }
  });
  it("each list holds what the job's own steps ask", () => {
    const of = (f: string) => jobs.find((j) => j.f === f)!;
    for (const b of allBadges()) expect(of("badges").hosts).toContain(`${new URL(b.url).host}:443`);
    for (const j of jobs.filter((x) => x.policy === "block")) {
      const run = j.steps.map((s) => s.run ?? "").join("\n"), uses = j.steps.map((s) => s.uses ?? "");
      if (uses.some((u) => u.startsWith("actions/checkout@")) || /\bgh (api|release|attestation)\b/.test(run)) expect(j.hosts, `${j.f} ${j.name}`).toEqual(expect.arrayContaining(["github.com:443", "api.github.com:443"]));
      if (/\bnpm (ci|install)\b/.test(run)) expect(j.hosts, `${j.f} ${j.name}`).toContain("registry.npmjs.org:443");
      if (/\bgo install\b/.test(run)) expect(j.hosts, `${j.f} ${j.name}`).toEqual(expect.arrayContaining(["proxy.golang.org:443", "sum.golang.org:443"]));
    }
  });
});
