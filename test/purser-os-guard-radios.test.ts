// X-591-134: a radio turned on outside the gate. The guard compares this minute's radios (rfkill --json) with the last
// pass; one that came on with no grant from purser-gated in the ten minutes before is turned off again at once (every
// radio, rfkill block all) and raised. With the gate's grant it stands; the first pass and an unknown reading are quiet.
import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { collect, detect, emptyState, guardPass, plan, RADIO_GRANT, type Signals } from "../appliance/shell/src/guard.js";

const at = "2026-12-12T10:00:00.000Z", now = Date.parse(at);
const base = (x: Partial<Signals>): Signals => ({ at, usb_blocked: 0, pin_failures: 0, pin_locked: false, journal_ok: true, selftest: null, fw_drops: 0, link: "", defense: [], ...x });
const last = (radios: string[] | null) => ({ ...emptyState().last, radios });

describe("a radio turned on outside the gate", () => {
  it("is found, and every radio goes off at once with an alert", () => {
    const f = detect(base({ radios: ["bluetooth", "wlan"] }), last(["wlan"]));
    expect(f).toMatchObject([{ kind: "radio-unblocked", severity: "high", summary: "bluetooth turned on without the owner's PIN and key" }]);
    const p = plan(f);
    expect(p.auto.map((x) => x.action).sort()).toEqual(["alert", "block_radios"]);
    expect(p.proposals).toEqual([]);
  });
  it("with the gate's grant in the ten minutes before, it stands; an older grant does not count", () => {
    expect(detect(base({ radios: ["wlan"], radio_grant_at: now - 60_000 }), last([]))).toEqual([]);
    expect(detect(base({ radios: ["wlan"], radio_grant_at: now - 11 * 60_000 }), last([])).map((x) => x.kind)).toEqual(["radio-unblocked"]);
    expect(detect(base({ radios: ["wlan"], radio_grant_at: now + 60_000 }), last([])).map((x) => x.kind)).toEqual(["radio-unblocked"]);
  });
  it("the first pass, an unknown reading and a radio turned off are quiet", () => {
    expect(detect(base({ radios: ["wlan"] }), last(null))).toEqual([]);
    expect(detect(base({ radios: null }), last([]))).toEqual([]);
    expect(detect(base({ radios: [] }), last(["wlan", "bluetooth"]))).toEqual([]);
  });
  it("collect reads rfkill and the gate's grant; a pass turns the radios off and remembers none", () => {
    const root = mkdtempSync(join(tmpdir(), "guard-radios-")), ran: string[] = [];
    mkdirSync(dirname(join(root, RADIO_GRANT)), { recursive: true });
    writeFileSync(join(root, RADIO_GRANT), JSON.stringify({ at: now - 30 * 60_000, radio: "wlan" }));
    const rfkill = JSON.stringify({ rfkilldevices: [{ id: 0, type: "wlan", device: "phy0", soft: "unblocked", hard: "unblocked" }, { id: 1, type: "bluetooth", device: "hci0", soft: "blocked", hard: "unblocked" }] });
    const env = { root, now: () => now, log: () => undefined, run: (c: string[]) => { ran.push(c.join(" ")); return c[0] === "rfkill" && c[1] === "--json" ? { status: 0, stdout: rfkill } : { status: 0, stdout: "" }; } };
    const s = collect(env);
    expect(s.radios).toEqual(["wlan"]); expect(s.radio_grant_at).toBe(now - 30 * 60_000);
    mkdirSync(join(root, "var/lib/purser/guard"), { recursive: true });
    writeFileSync(join(root, "var/lib/purser/guard/state.json"), JSON.stringify({ ...emptyState(), last: last([]) }));
    const st = guardPass(env, s);
    expect(ran).toContain("rfkill block all");
    expect(st.last.radios).toEqual([]);
    expect(JSON.parse(readFileSync(join(root, "var/lib/purser/guard/state.json"), "utf8")).findings.map((f: { kind: string }) => f.kind)).toContain("radio-unblocked");
  });
});
