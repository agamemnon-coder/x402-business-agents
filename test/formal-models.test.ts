// P19-004, P19-015: every committed TLC configuration is run by scripts/formal.sh (a config nobody runs proves nothing),
// and the three small models, the key's whole life, the three further adversaries and the budgets (P19-003), are checked here when Java and the
// pinned tla2tools.jar are on this machine: each bound holds, each removed rule is caught with the violation named.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");
const FORMAL = join(ROOT, "formal");
const script = readFileSync(join(ROOT, "scripts/formal.sh"), "utf8");

describe("scripts/formal.sh runs every committed configuration", () => {
  it("names each formal/*.cfg", () => {
    const unrun = readdirSync(FORMAL).filter((f) => f.endsWith(".cfg")).map((f) => f.slice(0, -4))
      .filter((c) => !script.includes(c) && !/^(ApprovalMut|ApprovalExp|Bug|KeyBug|KeyExp)_/.test(c)); // these five families are listed by their suffix
    expect(unrun).toEqual([]);
  });
});

const JAR = join(process.env.TLA_CACHE ?? join(homedir(), ".cache/purser-tla"), "tla2tools-v1.7.4.jar");
const hasTlc = existsSync(JAR) && spawnSync("java", ["-version"]).status === 0;

function tlc(cfg: string, spec: string): string {
  const meta = mkdtempSync(join(tmpdir(), "purser-tlc-"));
  try {
    const r = spawnSync("java", ["-Xmx600m", "-cp", JAR, "tlc2.TLC", "-workers", "1", "-cleanup", "-metadir", meta, "-config", cfg, spec], { cwd: FORMAL, encoding: "utf8", timeout: 240_000 });
    return `${r.stdout}${r.stderr}`;
  } finally { rmSync(meta, { recursive: true, force: true }); }
}

describe.skipIf(!hasTlc)("the key's whole life, the further adversaries and the budgets, model-checked", () => {
  const cases: Array<[string, string, string]> = [
    ["KeyLifeBug_no_cooling", "PurserKeyLifecycle.tla", "Invariant NoAttackerKeyApproves is violated"],
    ["KeyLifeBug_no_revoke_check", "PurserKeyLifecycle.tla", "Invariant NoRevokedApproval is violated"],
    ["KeyLifeBug_unrevoke", "PurserKeyLifecycle.tla", "Action property RevokedStaysRevoked is violated"],
    ["KeyLifeBug_one_admin", "PurserKeyLifecycle.tla", "Invariant NoAttackerKeyApproves is violated"],
    ["KeyLifeExp_owner_not_watching", "PurserKeyLifecycle.tla", "Invariant NoAttackerKeyApproves is violated"],
    ["AdvBug_agent_word", "PurserAdversaries.tla", "Invariant OnlyIntendedAboveLimit is violated"],
    ["AdvBug_no_cooling", "PurserAdversaries.tla", "Invariant NoCoolingPayee is violated"],
    ["AdvBug_db_keys", "PurserAdversaries.tla", "Invariant NoRevokedKeyAfterRollback is violated"],
    ["AdvBug_fresh_rid", "PurserAdversaries.tla", "Invariant NeverPaidTwice is violated"],
    ["AdvExp_no_trusted_display", "PurserAdversaries.tla", "Invariant SignedOnlyIntended is violated"],
    ["BudgetBug_own_agent_only", "PurserBudget.tla", "Invariant NeverOverALimit is violated"],
    ["BudgetBug_check_then_hold", "PurserBudget.tla", "Invariant NeverOverALimit is violated"],
    ["BudgetBug_release_on_lost_answer", "PurserBudget.tla", "Invariant NothingUncounted is violated"],
    ["BudgetBug_believe_empty_look_up", "PurserBudget.tla", "Invariant NothingUncounted is violated"],
    ["BudgetBug_settle_before_booking", "PurserBudget.tla", "Invariant NothingUncounted is violated"],
    ["BudgetBug_recover_releases_all", "PurserBudget.tla", "Invariant NothingUncounted is violated"],
  ];
  it.each(cases)("refuses: %s is caught", (cfg, spec, want) => {
    expect(tlc(`${cfg}.cfg`, spec)).toContain(want);
  }, 300_000);
  it.each([["PurserKeyLifecycle", "PurserKeyLifecycle.tla"], ["PurserAdversaries", "PurserAdversaries.tla"], ["Budget", "PurserBudget.tla"]])("%s: the bound holds", (cfg, spec) => {
    expect(tlc(`${cfg}.cfg`, spec)).toContain("Model checking completed. No error has been found.");
  }, 300_000);
});
