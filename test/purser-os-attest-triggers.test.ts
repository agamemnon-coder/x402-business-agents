// P07-017: attestation after every update, configuration change and recovery, not only on request. A quote at every
// boot covers updates and recoveries (both end in a reboot into the new or rescued image), a daily one bounds the gap,
// and a path unit asks for one whenever Purser OS's configuration changes. All three run the one quote service, whose
// evidence N1 checks; none of them can sign or approve anything.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SYS = "appliance/hardening/mkosi.extra/usr/lib/systemd/system";
const R = (f: string) => readFileSync(`${SYS}/${f}`, "utf8");
const preset = readFileSync("appliance/hardening/mkosi.extra/usr/lib/systemd/system-preset/05-purser-secureblue.preset", "utf8");

describe("attestation triggers", () => {
  it("a quote at every boot and daily", () => {
    const t = R("purser-attest.timer");
    expect(t).toMatch(/^OnBootSec=\d+min$/m);
    expect(t).toMatch(/^OnCalendar=daily$/m);
    expect(t).toMatch(/^Persistent=true$/m);
    expect(t).toMatch(/^Unit=purser-attest\.service$/m);
  });
  it("a quote after a configuration change", () => {
    const p = R("purser-attest-config.path");
    expect(p).toMatch(/^PathChanged=\/etc\/purser$/m);
    expect(p).toMatch(/^Unit=purser-attest\.service$/m);
  });
  it("both enabled in the image, and the service they start stays offline and only quotes", () => {
    expect(preset).toMatch(/^enable purser-attest\.timer$/m);
    expect(preset).toMatch(/^enable purser-attest-config\.path$/m);
    const s = R("purser-attest.service");
    expect(s).toMatch(/PrivateNetwork=yes/);
    expect(s).toMatch(/purser-attest quote "\$n"/);
    expect(s).not.toMatch(/sign|approve|enrol/);
  });
});

// The engine's own feed (src/notary/deviceFeed.ts): each trigger and a 10-minute timer carry the engine's nonce to the
// TPM and the quote back. curl and purser-attest are faked on PATH; no TPM, no network.
describe("the quote reaches the engine: purser-attest-feed", () => {
  const FEED = resolve("appliance/hardening/mkosi.extra/usr/libexec/purser/purser-attest-feed");
  const NONCE = Buffer.alloc(32, 7).toString("base64url");
  const KEY = "pk_attest_fake_0123456789abcdef";
  const exe = (p: string, body: string) => { writeFileSync(p, body); chmodSync(p, 0o755); };
  function laptop(o: { conf?: string | null; key?: string | null; nonceReply?: string; nonceFails?: boolean; answer?: string } = {}) {
    const d = mkdtempSync(join(tmpdir(), "attest-feed-")), bin = join(d, "bin"), creds = join(d, "creds"), log = join(d, "log");
    mkdirSync(bin); mkdirSync(creds); mkdirSync(log);
    if (o.conf !== null) writeFileSync(join(d, "feed.conf"), o.conf ?? "url=https://cloud.example\ndevice=thinkpad-1\n");
    if (o.key !== null) writeFileSync(join(creds, "purser-device-attest-key"), `${o.key ?? KEY}\n`);
    writeFileSync(join(d, "nonce.json"), o.nonceReply ?? JSON.stringify({ nonce: NONCE, expires_at: "2026-12-12T10:05:00Z" }));
    writeFileSync(join(d, "answer.json"), o.answer ?? JSON.stringify({ ok: true, at: "2026-12-12T10:00:01Z", max_age_seconds: 900 }));
    // curl: records its argv and the header file it was given, keeps the posted body, answers by path.
    exe(join(bin, "curl"), `#!/bin/bash
printf '%s\n' "$*" >>"${log}/argv"
prev=""; for a in "$@"; do
  if [ "$prev" = "-H" ] && [ "\${a:0:1}" = "@" ]; then cat "\${a:1}" >>"${log}/headers"; fi
  if [ "$prev" = "--data-binary" ] && [ "\${a:0:1}" = "@" ]; then cp "\${a:1}" "${log}/body.json"; fi
  prev="$a"; url="$a"
done
case "$url" in
  */nonce) ${o.nonceFails ? `echo '{"error":"thinkpad-1 was reported lost"}'; exit 22` : `cat "${d}/nonce.json"`} ;;
  */attest) cat "${d}/answer.json" ;;
  *) exit 6 ;;
esac
`);
    exe(join(bin, "purser-attest"), `#!/bin/bash\nprintf '%s\\n' "$*" >>"${log}/attest"\necho '{"ak":"AAAA","quote":"BBBB","pcrs":{}}'\n`);
    const run = () => spawnSync(FEED, [], { encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin`, PURSER_ATTEST_FEED_CONF: join(d, "feed.conf"), PURSER_ATTEST: join(bin, "purser-attest"), CREDENTIALS_DIRECTORY: creds } });
    const read = (f: string) => (existsSync(join(log, f)) ? readFileSync(join(log, f), "utf8") : "");
    return { run, read };
  }

  it("sends what the engine asks for with its nonce, and only that: an answer that says no, or says something odd, adds nothing", () => {
    const asked = (reply: object) => { const l = laptop({ nonceReply: JSON.stringify({ nonce: NONCE, expires_at: "2026-12-12T10:05:00Z", ...reply }) }); expect(l.run().status).toBe(0); return l.read("attest").trim().replace(`quote ${"07".repeat(32)}`, "").trim(); };
    expect(asked({ bios: true, recovery: true, boot_log: true, release: true, pcrs: "0,2,4,7,11" })).toBe("--bios --recovery --boot-log --release --pcrs 0,2,4,7,11");
    expect(asked({ bios: true })).toBe("--bios");
    expect(asked({ bios: true, recovery: true, boot_log: false, release: false, pcrs: "0,2,7,11" })).toBe("--bios --recovery --pcrs 0,2,7,11");
    expect(asked({ bios: "true", recovery: 1, pcrs: "0,2;reboot" })).toBe("");
  });

  it("fetches the engine's nonce, quotes over exactly it (hex) and posts the evidence with it; the key only in a header file", () => {
    const l = laptop();
    const r = l.run();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/recorded a passing attestation for thinkpad-1/);
    expect(l.read("attest").trim()).toBe(`quote ${"07".repeat(32)}`);
    expect(JSON.parse(l.read("body.json"))).toEqual({ nonce: NONCE, evidence: { ak: "AAAA", quote: "BBBB", pcrs: {} } });
    const argv = l.read("argv");
    expect(argv).toContain("https://cloud.example/v1/engine/notary/devices/thinkpad-1/nonce");
    expect(argv).toContain("https://cloud.example/v1/engine/notary/devices/thinkpad-1/attest");
    expect(argv).toContain("--proto =https");
    expect(argv).not.toContain(KEY);
    expect(l.read("headers")).toContain(`Authorization: Bearer ${KEY}`);
  });

  it("not configured: nothing sent, exit 0 (the engine then counts this laptop's N2 key for nothing)", () => {
    const l = laptop({ conf: null });
    const r = l.run();
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/not configured/);
    expect(l.read("argv")).toBe("");
  });

  it("refuses: a URL that is not https, a malformed device, no credential, a malformed key; nothing is sent", () => {
    for (const [o, why] of [
      [{ conf: "url=http://cloud.example\ndevice=thinkpad-1\n" }, /url must be https/],
      [{ conf: "url=https://cloud.example/x?y\ndevice=thinkpad-1\n" }, /url must be https/],
      [{ conf: "url=https://cloud.example\ndevice=../keys\n" }, /device must be/],
      [{ key: null }, /no device-attest key/],
      [{ key: "short" }, /malformed/],
    ] as const) {
      const l = laptop(o);
      const r = l.run();
      expect(r.status, String(why)).toBe(1);
      expect(r.stderr).toMatch(why);
      expect(l.read("argv")).toBe("");
      expect(l.read("attest")).toBe("");
    }
  });

  it("refuses: the engine gives no nonce (a lost laptop: 409) or an answer without one; the TPM is never asked", () => {
    for (const o of [{ nonceFails: true }, { nonceReply: JSON.stringify({ nonce: "short" }) }, { nonceReply: "<html>" }]) {
      const l = laptop(o);
      const r = l.run();
      expect(r.status).toBe(1);
      expect(l.read("attest")).toBe("");
      expect(l.read("body.json")).toBe("");
    }
  });

  it("a failing verdict from the engine fails the unit, with the engine's reason", () => {
    const l = laptop({ answer: JSON.stringify({ ok: false, reason: "pcr11_not_blessed" }) });
    const r = l.run();
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/FAILING attestation for thinkpad-1: .*pcr11_not_blessed/);
  });

  it("the units: every trigger of purser-attest.service also starts the feed; a 10-minute timer, enabled; the key a sealed credential", () => {
    expect(R("purser-attest.service")).toMatch(/^Wants=purser-attest-feed\.service$/m);
    const s = R("purser-attest-feed.service");
    expect(s).toMatch(/^ConditionPathExists=\/etc\/purser\/attest-feed\.conf$/m);
    expect(s).toMatch(/^LoadCredentialEncrypted=purser-device-attest-key$/m);
    expect(s).toMatch(/^DevicePolicy=closed$/m);
    expect(s).toMatch(/^DeviceAllow=\/dev\/tpmrm0 rw$/m);
    expect(s).toMatch(/^NoNewPrivileges=yes$/m);
    const t = R("purser-attest-feed.timer");
    expect(t).toMatch(/^OnUnitActiveSec=10min$/m);
    expect(t).toMatch(/^Unit=purser-attest-feed\.service$/m);
    expect(preset).toMatch(/^enable purser-attest-feed\.timer$/m);
  });
});
