// The runner's start gate, rule 5 (src/ops/startGate.ts, src/lib/pqTls.ts): outbound TLS offers X25519MLKEM768 first
// where this Node can, set before anything connects (src/ops/runnerStart.ts). A runtime with no ML-KEM group, or a
// group list set elsewhere without it, starts with a warning naming why; it never turns a refusal into a start.
import tls from "node:tls";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyPqTls, mlkemAvailable, PQ_GROUP, PQ_GROUPS, type TlsGroups } from "../src/lib/pqTls.js";
import { pqKexWarnings, runnerStartGate, type GateDeps } from "../src/ops/startGate.js";

const deps: GateDeps = { platform: "linux", cwd: "/r", readFile: () => null, exec: () => null, realpath: (p) => p };
const fakeTls = (accepts: boolean): TlsGroups => ({ DEFAULT_ECDH_CURVE: "auto", createSecureContext: () => { if (!accepts) throw new Error("Failed setting ECDH curve"); return {}; } });

describe("start gate, rule 5: the post-quantum key exchange on outbound TLS", () => {
  it("a Node whose OpenSSL has no ML-KEM group starts with a warning that says classical only, and why", () => {
    const st = applyPqTls(fakeTls(false));
    expect(st.mode).toBe("classical");
    const w = pqKexWarnings(st);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(new RegExp(`cannot offer the post-quantum hybrid group ${PQ_GROUP} \\(Failed setting ECDH curve\\): outbound TLS uses classical key exchange only.*Node 22\\.20\\+ or 24`));
  });

  it("a group list set by someone else without ML-KEM warns; with it, or with ours, nothing", () => {
    expect(pqKexWarnings({ mode: "operator", groups: "X25519:P-256" })[0]).toMatch(/has no post-quantum group: outbound TLS uses classical key exchange only/);
    expect(pqKexWarnings({ mode: "operator", groups: "x25519mlkem768:X25519" })).toEqual([]);
    // Optional ("?"): counted only when this Node is known to offer it; otherwise OpenSSL would drop it silently.
    expect(pqKexWarnings({ mode: "operator", groups: "?*X25519MLKEM768/?*X25519" })[0]).toMatch(/is optional \(\?\) and this Node was not checked for it/);
    expect(pqKexWarnings({ mode: "operator", groups: "?*X25519MLKEM768/?*X25519" }, false)[0]).toMatch(/is optional \(\?\) and this Node cannot offer it/);
    expect(pqKexWarnings({ mode: "operator", groups: "?*X25519MLKEM768/?*X25519" }, true)).toEqual([]);
    expect(pqKexWarnings({ mode: "operator", groups: "*X25519MLKEM768/?*X25519" }, false)).toEqual([]);
    expect(pqKexWarnings({ mode: "operator", groups: "X25519MLKEM7680:X25519" })).toHaveLength(1);
    expect(pqKexWarnings({ mode: "pq-hybrid", groups: PQ_GROUPS })).toEqual([]);
    expect(pqKexWarnings(undefined)).toEqual([]);
  });

  it("this Node (OpenSSL 3.5) offers it: the real tls module takes the list and the gate says nothing", () => {
    const before = tls.DEFAULT_ECDH_CURVE;
    try {
      tls.DEFAULT_ECDH_CURVE = "auto";
      const st = applyPqTls(tls as unknown as TlsGroups);
      expect(st).toEqual({ mode: "pq-hybrid", groups: PQ_GROUPS });
      expect(tls.DEFAULT_ECDH_CURVE).toBe(PQ_GROUPS);
      expect(pqKexWarnings(st)).toEqual([]);
      expect(mlkemAvailable(tls as unknown as TlsGroups)).toBe(true);
      expect(mlkemAvailable(fakeTls(false))).toBe(false);
    } finally { tls.DEFAULT_ECDH_CURVE = before; }
  });

  it("the warning never weakens a refusal: certificate checks off are still refused beside it", () => {
    const env = { PURSER_SECRET_STORE: "env", PURSER_LEDGER_AT_REST: "unencrypted-ok", NODE_TLS_REJECT_UNAUTHORIZED: "0" };
    const g = runnerStartGate(env, deps, { root: "/r", ledger: ":memory:", pqTls: applyPqTls(fakeTls(false)) });
    expect(g.refusals.join(" ")).toMatch(/NODE_TLS_REJECT_UNAUTHORIZED/);
    expect(g.warnings.join(" ")).toMatch(/classical key exchange only/);
    const ok = runnerStartGate({ PURSER_SECRET_STORE: "env", PURSER_LEDGER_AT_REST: "unencrypted-ok" }, deps, { root: "/r", ledger: ":memory:", pqTls: { mode: "pq-hybrid", groups: PQ_GROUPS } });
    expect(ok.refusals).toEqual([]);
    expect(ok.warnings.join(" ")).not.toMatch(/post-quantum/);
  });

  it("the runner sets it before the gate runs and hands the gate its state", () => {
    const src = readFileSync("src/ops/runnerStart.ts", "utf8");
    expect(src.indexOf("ensurePqTls()")).toBeGreaterThan(0);
    expect(src.indexOf("ensurePqTls()")).toBeLessThan(src.indexOf("runnerStartGate("));
    expect(src).toMatch(/runnerStartGate\(process\.env, nodeGateDeps\(\), \{ root, ledger: .*, pqTls, mlkemAvailable: mlkemAvailable\(\) \?\? undefined \}\);/);
  });
});
