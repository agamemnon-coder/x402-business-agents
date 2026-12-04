# The CVP research sandbox

Claude, in auto mode, doing defensive security work against **Purser's own code only**, on the appliance, under
Anthropic's Cyber Verification Program (CVP). Opt-in: build the image with `--profile research-sandbox`. The design,
the threat model and the best-practice mapping are in [docs/security/research-sandbox.md](../../docs/security/research-sandbox.md);
this page is the map of the files. Test money only: the target is a staging copy, never production.

```
operator (tty2, run0 purser-sandbox run --task task.md)
   │  location guard · preflight · y/N for every mutating tool call (broker) · Ctrl+Alt+Shift+K kills everything
   ▼
host (appliance)                                              microVM (Firecracker, jailer, no network device)
  purser-sandbox-proxy@<run>  ◄── vsock 8443 ──  127.0.0.1:8443 ◄─ Claude Code (auto mode, managed settings)
    · only POST /v1/messages(+count_tokens)                     │
    · injects the API key (TPM-bound credential)                ├─ PreToolUse hook ── vsock 8445 ──► broker (CLI)
    · scope monitor on every response                           ├─ stream-json ────── vsock 8444 ──► vm.jsonl
    · hash-chained transcript                                   └─ staging Purser on 127.0.0.1:8787 (the only target)
    · cgroup IP allowlist: Anthropic's API ranges only
   │
   └─► https://api.anthropic.com  (through WireGuard)
```

| Path | What it is |
|---|---|
| `host/proxy.ts` | The egress proxy and scope monitor (one per run) |
| `host/policy.ts`, `policy.json` | Allowed API calls, header rules, tool classes, scope rules |
| `host/chain.ts` | Append-only, hash-chained logs (the audit log's construction) |
| `host/events.ts` | The hand-off record for the Purser Security agent (`purser.sandbox-event/v1`) |
| `host/hook.ts` | The PreToolUse hook inside the VM (read-only / mutating → person / forbidden) |
| `host/cli.ts` | `purser-sandbox`: run, validate, kill, status, verify-log, report, prune |
| `host/config.ts`, `sandbox.conf.example` | Settings, the location guard, the 30-day retention floor |
| `host/defense.ts`, `host/defense-run.ts`, `systemd/purser-defense@.service` | The Defense console's mode (Purser OS v2, "Security research (your own systems)"): the typed scope of the owner's own systems, its checks before and during a run, the non-interactive read-only run, typed findings (docs/security/purser-os.md, "Defense"). Off by default (Settings, Claude) |
| `host/killswitch.ts` | The key-combination kill switch (evdev) |
| `systemd/` | The proxy and VM template units, the kill switch, the retention timer |
| `vm/` | The VM image: mkosi config, `init`, `check-tools`, `tools.json`, `static-probes.sh`, managed settings, `build-vm.sh` |
| `validation/escape-probe.md` | The supervised pre-engagement validation task |

Tests: `npx vitest run test/appliance-sandbox.test.ts` (no network: the proxy runs on a Unix socket with a fake
upstream).
