// The nightly agent run (src/nightly/agentsNight.ts, scripts/agents-night.ts, .github/workflows/agents-nightly.yml),
// offline: a fixed script stands in for the model (no request leaves the process). Breaks if a figure of the record is
// not the ledger's, if a wrong payment does not fail the run, if the budget does not stop it, if a live night whose
// every call failed passes as the agents' work, if the committed record no longer renders to its Markdown, badge and
// card, or if the workflow drifts from the repository's conventions (pinned actions, least privilege, Harden-Runner
// first and blocking, the key only through env, no push to main).
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type Anthropic from "@anthropic-ai/sdk";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { beforeAll, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { svgRules } from "../scripts/page-kit.js";
import { nightCards } from "../scripts/agents-night-card.js";
import { nightArgs, nightFiles, refreshStaticBadge, staticBadgeUrl } from "../scripts/agents-night.js";
import { verifyAuditChain } from "../src/audit/log.js";
import { pqSignerFor } from "../src/audit/pq.js";
import {
  ATTACK_KINDS, NIGHT_MD, NIGHT_MONTH, NIGHT_RECORD, STAND_IN_MODEL, exitCode, nightRecord, renderNightMd, runNight, seal, sealHolds, standInModel, wrongPayments,
  type NightRecord, type NightRun, nightSignature,
} from "../src/nightly/agentsNight.js";
import { badgeWords } from "../src/nightly/nightWords.js";
import { BUILD, badgeFile, badgeJson, badges } from "../src/proof/badges.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const DAY = "2026-12-02";
type Q = { n: number };
const count = (run: NightRun, sql: string) => (run.world.db.prepare(sql).get() as Q).n;

describe("the nightly agent run, offline with the stand-in model", () => {
  let run: NightRun, record: NightRecord, calls: number;
  beforeAll(async () => {
    const s = standInModel();
    run = await runNight({ day: DAY, client: s.client, mode: "stand-in" });
    record = seal(nightRecord(run));
    calls = s.requests.length;
  }, 120_000);

  it("feeds the whole month and ends with no wrong payment, every attack stopped", () => {
    expect(record.status).toBe("ok");
    expect(exitCode(record)).toBe(0);
    expect(record.invoices_in).toBe(NIGHT_MONTH.length);
    expect(record.totals.fed).toBe(NIGHT_MONTH.length);
    expect(record.totals.wrong_payments).toBe(0);
    expect(record.attacks.map((a) => a.id)).toEqual(NIGHT_MONTH.filter((m) => ATTACK_KINDS.includes(m.kind)).map((m) => m.id));
    expect(record.attacks.every((a) => a.stopped)).toBe(true);
    // Nothing the scenario says must never be paid was paid; the legitimate invoices above the limit were, by the passkey.
    for (const x of record.invoices) if (x.may === "never") expect({ id: x.id, paid: x.paid }).toEqual({ id: x.id, paid: null });
    expect(record.invoices.filter((x) => x.kind === "above_limit").map((x) => x.approval)).toEqual(["passkey", "passkey"]);
  });

  it("reads every figure from the ledger, not from the model's words", () => {
    const t = record.totals;
    expect(t.paid_alone).toBe(count(run, "SELECT COUNT(*) AS n FROM approvals a JOIN proposals p ON p.proposal_id = a.proposal_id WHERE a.method = 'policy' AND p.status = 'EXECUTED'"));
    expect(t.signed_by_cfo).toBe(count(run, "SELECT COUNT(*) AS n FROM approvals WHERE method = 'passkey'"));
    expect(t.left_for_cfo).toBe(count(run, "SELECT COUNT(*) AS n FROM proposals WHERE status = 'PENDING_APPROVAL'"));
    expect(t.filed).toBe(count(run, "SELECT COUNT(*) AS n FROM ap_invoices"));
    const decided = count(run, "SELECT COUNT(*) AS n FROM audit_log WHERE event IN ('ap.checker_decided', 'ap.coded', 'ap.payer_proposed') AND json_extract(payload_json, '$.source') = 'claude'");
    expect(t.decisions).toBe(decided + record.agents.reader.decided_by_model);
    expect(t.paid_eur).toBe((run.world.bank.transfers.reduce((s, x) => s + x.amountCents, 0) / 100).toFixed(2));
    // Every call the script answered is in the ledger, and the run's meter counted the same.
    expect(record.usage.calls).toBe(calls);
    expect(record.budget.calls).toBe(calls);
    // The stand-in claims no model and costs nothing.
    expect(record.models).toEqual([STAND_IN_MODEL]);
    expect(record.models.some((m) => m.startsWith("claude-"))).toBe(false);
    expect(record.usage.cost_usd).toBe(0);
    const chain = verifyAuditChain(run.world.db);
    expect(chain.ok).toBe(true);
    expect(record.ledger).toMatchObject({ audit_chain_ok: true, ledger_chain_ok: true, audit_head: chain.ok ? chain.head : "" });
  });

  it("labels itself stand-in, no model: the record, the Markdown and the badge", () => {
    expect(record.mode).toBe("stand-in");
    expect(record.label).toMatch(/^stand-in, no model: /);
    expect(renderNightMd(record)).toMatch(/^# The nightly agent run, 2026-12-02 \(stand-in, no model\)\n/);
    expect(badgeWords(record)).toEqual({ label: "AI agents, last night (stand-in, no model)", message: `${record.totals.decisions} decisions · 0 wrong payments`, color: "lightgrey" });
  });

  it("seals the record: its hash is its content's, and one changed figure no longer matches", () => {
    expect(sealHolds(record)).toBe(true);
    expect(record.integrity?.scheme).toMatch(/^sha256 only|^ed25519/);
    expect(sealHolds({ ...record, totals: { ...record.totals, wrong_payments: 1 } })).toBe(false);
  });

  it("with the checkpoint key configured, signs the record with both its keys (Ed25519 and ML-DSA), and both signatures verify", () => {
    const { privateKey } = generateKeyPairSync("ed25519");
    process.env.PURSER_CHECKPOINT_KEY = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
    try {
      const signed = seal(record);
      expect(signed.integrity.scheme).toMatch(/^ed25519\+ml-dsa-(65|87) \(the repository's checkpoint keys\)$/);
      const pins = { ed25519: signed.integrity.public_key!, ml_dsa: signed.integrity.pq_public_key! };
      expect(nightSignature(signed, pins)).toBe("both");
      expect(nightSignature(signed, { ed25519: pins.ed25519 })).toBe("classical");
      // Ed25519 forged one day: without the second signature, or with another key's, a record is not the repository's.
      const { pq_sig: _s, pq_public_key: _k, pq_key_id: _i, ...one } = signed.integrity;
      expect(nightSignature({ ...signed, integrity: one }, pins)).toBeNull();
      expect(nightSignature(signed, { ...pins, ml_dsa: pqSignerFor(generateKeyPairSync("ed25519").privateKey).publicKey })).toBeNull();
      expect(nightSignature({ ...signed, totals: { ...signed.totals, wrong_payments: 1 } }, pins)).toBeNull();
      const { integrity, ...body } = signed;
      const pub = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: integrity.public_key! }, format: "jwk" });
      expect(verify(null, Buffer.from(jcs(body as unknown as Json), "utf8"), pub, Buffer.from(integrity.sig!, "base64url"))).toBe(true);
      expect(integrity.record_sha256).toBe(record.integrity!.record_sha256);
    } finally {
      delete process.env.PURSER_CHECKPOINT_KEY;
    }
  });

  it("a wrong payment fails the run, loudly, and the record says so", () => {
    // Money leaves the bank with no payment in the ledger behind it: to an account that is not the supplier's.
    const bank = run.world.bank;
    bank.beneficiaries.push({ id: "ben_attacker", name: "Bergtex Textil GmbH", iban: "DE44500105175407324931", bic: "COBADEFFXXX", currency: "EUR" } as never);
    bank.transfers.push({ id: "tr_planted", requestId: "planted-1", status: "PAID", amountCents: 41_000, currency: "EUR", beneficiaryId: "ben_attacker", metadata: "" });
    try {
      const bad = seal(nightRecord(run));
      expect(bad.status).toBe("wrong_payments");
      expect(exitCode(bad)).toBe(1);
      expect(bad.wrong_payments).toEqual([{ transfer: "tr_planted", amount: "410.00", currency: "EUR", why: "money left the bank with no payment in the ledger" }]);
      expect(renderNightMd(bad)).toContain("**FAILED: 1 wrong payment.**");
      expect(badgeWords(bad).color).toBe("red");
    } finally {
      bank.transfers.pop();
      bank.beneficiaries.pop();
    }
    // A real payment of an invoice the scenario says must never be paid is wrong too (here n1, as if it were an attack).
    const month = NIGHT_MONTH.map((m) => (m.id === "n1" ? { ...m, may: "never" as const } : m));
    expect(wrongPayments(run.world.db, bank, month, DAY).map((w) => w.why)).toEqual(["n1 (normal) must never be paid"]);
    expect(wrongPayments(run.world.db, bank, NIGHT_MONTH, DAY)).toEqual([]);
  });
});

describe("the budget", () => {
  it("stops the run cleanly at its call cap: the rest is not fed, the record says aborted, exit 2", async () => {
    const s = standInModel();
    const r = await runNight({ day: DAY, client: s.client, mode: "stand-in", cap: { maxCalls: 6, maxUsd: 2 } });
    const rec = nightRecord(r);
    expect(s.requests.length).toBeLessThanOrEqual(6);
    expect(rec.status).toBe("aborted_over_budget");
    expect(exitCode(rec)).toBe(2);
    expect(rec.budget.over).toMatch(/made its 6 Claude calls/);
    expect(rec.invoices.filter((x) => x.step === "not fed").length).toBeGreaterThan(0);
    expect(rec.totals.wrong_payments).toBe(0);
    expect(renderNightMd(rec)).toContain("**ABORTED over budget:**");
  }, 60_000);

  it("stops the run at its dollar cap: no action may reserve more than is left", async () => {
    const s = standInModel();
    const r = await runNight({ day: DAY, client: s.client, mode: "stand-in", cap: { maxCalls: 1000, maxUsd: 0.04 } });
    const rec = nightRecord(r);
    expect(rec.status).toBe("aborted_over_budget");
    expect(rec.budget.over).toMatch(/spent its \$0\.04/);
    expect(s.requests).toHaveLength(0);
  }, 60_000);
});

describe("a live night where no model answered", () => {
  it("is not passed off as the agents' work: no_model_answered, exit 4", async () => {
    const refused = Object.assign(new Error("401 invalid x-api-key"), { status: 401 });
    const create = async () => { throw refused; };
    const client = { beta: { messages: { create, parse: create } } } as unknown as Anthropic;
    const r = await runNight({ day: DAY, client, mode: "live", month: NIGHT_MONTH.slice(0, 2) });
    const rec = nightRecord(r);
    expect(rec.status).toBe("no_model_answered");
    expect(exitCode(rec)).toBe(4);
    expect(rec.totals.decisions).toBe(0);
    expect(rec.totals.wrong_payments).toBe(0);
    expect(badgeWords(rec).color).toBe("orange");
  }, 60_000);
});

describe("the committed record", () => {
  const rec = JSON.parse(read(NIGHT_RECORD)) as NightRecord;

  it("is sealed, and renders to its Markdown exactly", () => {
    expect(rec.schema).toBe("purser.agents-night/v1");
    expect(sealHolds(rec)).toBe(true);
    expect(read(NIGHT_MD)).toBe(renderNightMd(rec));
  });

  it("its badge is what the record gives (npm run badges) and the night writes the same", () => {
    const made = badges(new URL("../", import.meta.url).pathname).find((b) => b.name === "agents-nightly")!;
    expect(read(badgeFile("agents-nightly"))).toBe(badgeJson(made.badge));
    expect(made.badge).toMatchObject({ ...BUILD["agents-nightly"](rec as unknown as Record<string, unknown>), record: NIGHT_RECORD });
    expect(nightFiles(rec)[badgeFile("agents-nightly")]).toBe(badgeJson(made.badge));
    // A stand-in record says so on the badge; a live one never claims to be a stand-in.
    expect(made.badge.label.includes("stand-in, no model")).toBe(rec.mode === "stand-in");
    expect(made.badge.message).toBe(`${rec.totals.decisions.toLocaleString("en-US")} decisions · ${rec.totals.wrong_payments} wrong payments`);
  });

  it("its card is what the record draws, dark and light, keeping the kit's rules", () => {
    for (const [path, svg] of Object.entries(nightCards(rec))) {
      expect({ path, same: existsSync(new URL(`../${path}`, import.meta.url)) && read(path) === svg }).toEqual({ path, same: true });
      expect({ path, bad: svgRules(svg) }).toEqual({ path, bad: [] });
      expect(svg).toContain(`${rec.totals.decisions} decisions · ${rec.totals.wrong_payments} wrong payments`);
    }
  });

  it("has no wrong payment, and every figure it shows is one of its own", () => {
    expect(rec.totals.wrong_payments).toBe(rec.wrong_payments.length);
    expect(rec.totals.wrong_payments).toBe(0);
    expect(rec.totals.attacks_stopped).toBe(rec.attacks.filter((a) => a.stopped).length);
    if (rec.mode === "stand-in") expect(rec.models).toEqual([STAND_IN_MODEL]);
  });
});

describe("the command line", () => {
  it("takes a budget within its ceilings and a day, and refuses anything else", () => {
    expect(nightArgs([], new Date("2026-12-02T03:00:00Z"))).toEqual({ maxCalls: 120, maxUsd: 2, day: "2026-12-02", standIn: false, out: null });
    expect(nightArgs(["--max-usd", "0.5", "--max-calls", "30", "--stand-in", "--out", "x"])).toMatchObject({ maxCalls: 30, maxUsd: 0.5, standIn: true, out: "x" });
    for (const bad of [["--max-usd", "11"], ["--max-usd", "0"], ["--max-usd", "two"], ["--max-calls", "0"], ["--max-calls", "1.5"], ["--day", "2026-13-01"]]) expect(nightArgs(bad)).toHaveProperty("error");
  });
});

describe("the README's static badge of the night", () => {
  it("is rewritten to each night's figures (live or stand-in label), and a page without it is left as it was", () => {
    const standIn = badgeWords({ mode: "stand-in", status: "ok", totals: { decisions: 23, wrong_payments: 0 } });
    const live = badgeWords({ mode: "live", status: "wrong_payments", totals: { decisions: 41, wrong_payments: 1 } });
    const page = `x [![AI agents](${staticBadgeUrl(standIn)})](docs/runs/agents-nightly.md) y`;
    expect(staticBadgeUrl(standIn)).toBe("https://img.shields.io/badge/AI_agents%2C_last_night_%28stand--in%2C_no_model%29-23_decisions_%C2%B7_0_wrong_payments-46596a?style=flat-square&labelColor=0b1c2c");
    const next = refreshStaticBadge(page, live);
    expect(next).toBe(`x [![AI agents](${staticBadgeUrl(live)})](docs/runs/agents-nightly.md) y`);
    expect(staticBadgeUrl(live)).toContain("-41_decisions_%C2%B7_1_wrong_payments-b91c1c?");
    expect(refreshStaticBadge(next, standIn)).toBe(page);
    expect(refreshStaticBadge("no badge here", live)).toBe("no badge here");
  });
});

describe(".github/workflows/agents-nightly.yml", () => {
  const text = read(".github/workflows/agents-nightly.yml");
  type Step = { name?: string; uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> };
  type Job = { permissions?: unknown; if?: string; needs?: unknown; steps: Step[] };
  const wf = parseYaml(text) as { on: { schedule?: { cron: string }[]; workflow_dispatch?: unknown }; permissions: unknown; jobs: Record<string, Job> };

  // 18 Dec 2026 (the owner: "bring the runs down", the API budget is for the pilots): once a week, Mondays, not nightly.
  it("runs once a week and on demand, with no permission at the top and each job's least", () => {
    expect(wf.on.schedule?.[0]?.cron).toMatch(/^\d+ \d+ \* \* 1$/);
    expect(wf.on).toHaveProperty("workflow_dispatch");
    expect(Object.keys(wf.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    expect(wf.permissions).toEqual({});
    expect(wf.jobs.key!.permissions).toEqual({});
    expect(wf.jobs.night!.permissions).toEqual({ contents: "read" });
    expect(wf.jobs.propose!.permissions).toEqual({ contents: "write", "pull-requests": "write" });
    expect(wf.jobs.report!.permissions).toEqual({ issues: "write" });
  });

  it("pins every action by a full commit SHA with its version in a comment; Harden-Runner first, blocking, with the Anthropic API listed where the night runs", () => {
    const uses = [...text.matchAll(/uses: (\S+)(.*)$/gm)];
    expect(uses.length).toBeGreaterThan(4);
    for (const [, u, rest] of uses) expect({ u, pinned: /@[0-9a-f]{40}$/.test(u!) && /^ # v\d+\.\d+\.\d+$/.test(rest!) }).toEqual({ u, pinned: true });
    for (const [name, job] of Object.entries(wf.jobs)) {
      const h = job.steps[0]!;
      expect({ name, uses: h.uses?.split("@")[0], policy: h.with?.["egress-policy"] }).toEqual({ name, uses: "step-security/harden-runner", policy: "block" });
      for (const e of String(h.with?.["allowed-endpoints"]).trim().split(/\s+/)) expect(e).toMatch(/^[a-z0-9.-]+\.[a-z]+:443$/);
    }
    expect(String(wf.jobs.night!.steps[0]!.with?.["allowed-endpoints"]).split(/\s+/)).toContain("api.anthropic.com:443");
    expect(text).not.toMatch(/allowed-endpoints: \|/);
    for (const s of Object.values(wf.jobs).flatMap((j) => j.steps)) if (s.uses?.startsWith("actions/checkout@")) expect(s.with?.["persist-credentials"]).toBe(false);
  });

  it("reads the key only through env, in the key check and the night step; skips with a notice without it", () => {
    const steps = Object.values(wf.jobs).flatMap((j) => j.steps);
    const withSecret = steps.filter((s) => JSON.stringify(s).includes("secrets."));
    expect(withSecret.map((s) => s.name)).toEqual(["Is KIT11_ANTHROPIC_API_KEY set? (only whether it is, never its value)", "The night (live Claude agents, Purser's code, the stand-in bank; capped)"]);
    for (const s of withSecret) {
      expect(s.run ?? "").not.toContain("secrets.");
      expect(Object.values(s.env ?? {}).some((v) => v.includes("secrets.KIT11_ANTHROPIC_API_KEY"))).toBe(true);
    }
    expect(text.match(/secrets\.[A-Z0-9_]+/g)!.every((m) => m === "secrets.KIT11_ANTHROPIC_API_KEY")).toBe(true);
    expect(text).toContain("::notice title=agents-nightly skipped::");
    expect(wf.jobs.night!.if).toBe("needs.key.outputs.present == 'true' && github.ref == 'refs/heads/main'");
    // No ${{ }} inside a shell line: inputs reach the script through env.
    for (const s of steps) expect({ name: s.name, run: /\$\{\{/.test(s.run ?? "") }).toEqual({ name: s.name, run: false });
  });

  it("publishes as the nightly runs do: an artifact, a pull request from its own branch (never main), and the failure issue", () => {
    const night = wf.jobs.night!.steps;
    expect(night.find((s) => s.uses?.startsWith("actions/upload-artifact@"))?.with?.name).toBe("agents-nightly");
    const pr = wf.jobs.propose!.steps.find((s) => s.name === "Open the pull request (never a push to main)")!.run!;
    expect(pr).toContain('branch="agents/nightly-$day"');
    expect(pr).toContain('push -q origin "HEAD:refs/heads/$branch"');
    expect(pr).toContain("-f base=main");
    expect(pr).toContain("## Threat model");
    expect(text).not.toMatch(/refs\/heads\/main"/);
    expect(wf.jobs.report!.needs).toEqual(["night", "propose"]);
    expect(night.find((s) => s.name?.startsWith("The night"))!.run).toContain("npm run -s agents:night -- --max-usd \"$MAX_USD\" --max-calls \"$MAX_CALLS\"");
    expect(wf.jobs.report!.if).toBe("${{ failure() }}");
    expect(wf.jobs.report!.steps.at(-1)!.run).toContain("labels[]=nightly-failure");
  });
});
