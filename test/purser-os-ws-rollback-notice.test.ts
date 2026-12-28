// When the boot health check rolls a new image back (appliance/workstation/src/bootHealth.ts), the owner is told once,
// in words, from the top bar (state.js notifications), and the update timer never stages that image again
// (purser-update-may, test/purser-os-ws-updates.test.ts). No GNOME here: the record, the state file and the
// notifications are pure.
import { describe, expect, it } from "vitest";
import { BootHealthState, decide, REQUIRED_UNITS, rollbackNotice, type HealthInputs, type UnitState } from "../appliance/workstation/src/bootHealth.js";
import { normalise, notifications } from "../appliance/workstation/rootfs/usr/share/gnome-shell/extensions/purser@purser.os/state.js";

const A = (c: string) => `sha256:${c.repeat(64)}`;
const ok: UnitState[] = REQUIRED_UNITS.map((unit) => ({ unit, state: "active", load: "loaded", enabled: "enabled" }));
const AT = "2026-12-21T09:00:00Z", NOW = Date.parse("2026-12-21T09:05:00Z");
const prev = BootHealthState.parse({ schema: "purser.boot-health/v1", at: AT, boot_id: null, booted: { digest: null, version: null, svn: null }, healthy: true, units: ok, baseline: [...REQUIRED_UNITS], action: "none", detail: "", known_good: [A("a")], rolled_back: [], kernel: null, firmware: null });
const inputs = (o: Partial<HealthInputs> = {}): HealthInputs => ({ at: AT, bootId: null, booted: { digest: A("b"), version: "45.208", svn: 4 }, rollback: { digest: A("a"), version: "45.201", svn: 4 }, rollbackQueued: false, staged: false, reportOnly: false, units: ok, previous: prev, kernel: null, ...o });
const state = (o: Record<string, unknown> = {}) => ({ at: new Date(NOW - 5_000).toISOString(), guard: { state: "ok", incidents: 0 }, vault: { state: "ready" }, n1: "authenticated", approvals: { waiting: 0 }, ...o });

describe("the rollback notice", () => {
  it("is there only after a rollback was queued, with the image it went back from", () => {
    const rolled = decide(inputs({ units: ok.map((u) => (u.unit === "usbguard.service" ? { ...u, state: "failed" } : u)) }));
    expect(rolled.action).toBe("rollback_queued");
    expect(rollbackNotice(JSON.stringify(rolled))).toMatchObject({ at: AT, from: A("b"), version: "45.208" });
    expect(rollbackNotice(JSON.stringify(decide(inputs())))).toBeNull();
    for (const bad of [null, "", "{", JSON.stringify({ ...rolled, schema: "other" })]) expect(rollbackNotice(bad)).toBeNull();
  });
  it("raises one notification per rollback, never on the first read, and only opens the Security Center", () => {
    const rb = { at: AT, from: A("b"), version: "45.208", detail: "x" };
    expect(notifications(null, state({ rollback: rb }), NOW)).toEqual([]);
    const n = notifications(state(), state({ rollback: rb }), NOW).filter((x: { id: string }) => x.id === "rollback");
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ title: "Back to the previous version", open: "security", urgency: "normal" });
    expect(n[0]!.body).toMatch(/45\.208 failed its health check.*will not be installed again by itself/);
    expect(notifications(state({ rollback: rb }), state({ rollback: rb }), NOW).some((x: { id: string }) => x.id === "rollback")).toBe(false);
    expect(notifications(state({ rollback: rb }), state({ rollback: { ...rb, at: "2026-12-22T09:00:00Z" } }), NOW).some((x: { id: string }) => x.id === "rollback")).toBe(true);
  });
  it("a malformed notice in the state file is ignored, never shown half", () => {
    for (const bad of [{ at: "nope", from: A("b") }, { at: AT, from: "sha256:short" }, "rolled", 7]) expect(normalise(state({ rollback: bad })).rollback, JSON.stringify(bad)).toBeNull();
  });
});
