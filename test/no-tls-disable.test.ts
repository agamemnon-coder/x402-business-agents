// P02-023: no code, script, service or config turns certificate checks off or lets TLS below 1.2 in, in any language
// this repository holds, and every connection the code opens with node:tls or node:https says itself that it checks.
// Each pattern is first shown a line it must catch, so a pattern that catches nothing fails here.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Every tracked text file that could run or configure something: not the tests, the written evidence or generated pages. */
const FILES = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 64 << 20 }).split("\0")
  .filter((f) => f && !/^(test|docs)\//.test(f) && !/(^|\/)tests?\//.test(f) && !/\.gen\.ts$/.test(f)
    && (/\.(ts|mts|js|mjs|cjs|py|rs|go|swift|kt|sh|bash|ps1|ya?ml|toml|json|jsonc|service|socket|conf|env|example|nix)$/.test(f) || !/\.[a-z0-9]+$/i.test(f)) && !/(^|\/)package-lock\.json$|\.(cdx|spdx)\.json$/.test(f));
const TEXT = new Map(FILES.flatMap((f): [string, string][] => { try { const t = readFileSync(f, "utf8"); return t.includes("\0") ? [] : [[f, t]]; } catch { return []; } }));

/** What switches a check off: a name, the pattern, and a line it must catch. */
const OFF: [string, RegExp, string[]][] = [
  ["Node: NODE_TLS_REJECT_UNAUTHORIZED set", /NODE_TLS_REJECT_UNAUTHORIZED["']?\s*[:=]\s*["']?(0|false|no)?["']?\s*($|[,;})#])|NODE_TLS_REJECT_UNAUTHORIZED["']?\]?\s*=[^=]/m, ["NODE_TLS_REJECT_UNAUTHORIZED=0", "process.env[\"NODE_TLS_REJECT_UNAUTHORIZED\"] = \"0\"", "  NODE_TLS_REJECT_UNAUTHORIZED: '0'"]],
  ["Node: rejectUnauthorized false", /rejectUnauthorized["']?\s*[:=]\s*(false|0|!1)/, ["{ rejectUnauthorized: false }"]],
  ["Node: TLS below 1.2", /(min|max)Version["']?\s*:\s*["']TLSv1(\.[01])?["']|DEFAULT_(MIN|MAX)_VERSION\s*=[^=]|--tls-min-v1\.[01](?![^\n]*(refus|"--tls-min-v1\.1"\]))|secureProtocol\s*:/, ["minVersion: \"TLSv1\"", "tls.DEFAULT_MIN_VERSION = x", "node --tls-min-v1.0 a.js", "secureProtocol: \"TLSv1_method\""]],
  ["OpenSSL: security level 0", /SECLEVEL\s*=\s*0/i, ["ciphers: \"ALL:@SECLEVEL=0\""]],
  ["curl or wget without checks", /\bcurl\b[^\n|;]*\s(-[a-zA-Z]*k[a-zA-Z]*|--insecure|--proxy-insecure)(\s|$)|--no-check-certificate/m, ["curl -sk https://x", "curl --insecure https://x", "wget --no-check-certificate https://x"]],
  ["curl below TLS 1.2", /\bcurl\b[^\n|;]*\s(--tlsv1(\.[01])?|--sslv[23]|-1)(\s|$)/m, ["curl --tlsv1.0 https://x"]],
  ["Python without checks", /verify\s*=\s*False|_create_unverified_context|CERT_NONE|check_hostname\s*=\s*False|PROTOCOL_TLSv1(_1)?\b/, ["requests.get(u, verify=False)", "ssl._create_unverified_context()"]],
  ["Go, Rust, .NET, PowerShell without checks", /InsecureSkipVerify\s*:\s*true|danger_accept_invalid_(certs|hostnames)\s*\(\s*true|ServerCertificateValidationCallback|-SkipCertificateCheck/, ["InsecureSkipVerify: true", "danger_accept_invalid_certs(true)", "irm $u -SkipCertificateCheck"]],
  ["Swift trusting any server", /URLCredential\(trust:/, ["completionHandler(.useCredential, URLCredential(trust: t))"]],
  ["git, npm or pip without checks", /sslVerify["']?\s*[= ]\s*["']?false|GIT_SSL_NO_VERIFY\s*[:=]\s*["']?(1|true)|strict-ssl["']?\s*[= ]\s*["']?false|--trusted-host/i, ["git -c http.sslVerify=false clone x", "npm config set strict-ssl false"]],
  ["ssh without a known host", /StrictHostKeyChecking["']?\s*[= ]\s*["']?(no|off)\b/i, ["ssh -o StrictHostKeyChecking=no x"]],
];
/** A line that names a switch to refuse it, with the reason it may stand. */
const NAMED: Record<string, string[]> = {
  "src/ops/startGate.ts": ["Node: TLS below 1.2", "OpenSSL: security level 0"], // the gate that refuses them
};
/** Where such a function goes through another name, and the options that name is called with. */
const HANDED_ON: Record<string, RegExp> = {
  "src/icc/pqTransport.ts": /const send = o\.request \?\? httpsRequest;[\s\S]*?= send\(\{[\s\S]*?minVersion: "TLSv1\.3"[\s\S]*?rejectUnauthorized: true,/,
  "appliance/shell/src/net.ts": /const maker = o\.insecureForTest \? httpRequest : httpsRequest;[\s\S]*?= maker\(\{[^\n]*createConnection: \(\) => sock/,
};

describe("certificate checks are never switched off", () => {
  it("each pattern catches the line it is for", () => {
    for (const [name, re, lines] of OFF) for (const l of lines) expect(re.test(l), `${name}: ${l}`).toBe(true);
    expect(TEXT.size).toBeGreaterThan(1500);
    for (const kind of [".ts", ".sh", ".py", ".rs", ".swift", ".yml", ".service", ".ps1"]) expect([...TEXT.keys()].some((f) => f.endsWith(kind)), kind).toBe(true);
  });

  it("no code, script, service or config does it", () => {
    const hits = [...TEXT].flatMap(([f, t]) => OFF.filter(([name, re]) => re.test(t) && !NAMED[f]?.includes(name)).map(([name]) => `${f}: ${name}`));
    expect(hits).toEqual([]);
  });

  it("every connection the code opens with node:tls or node:https itself states that it checks, and TLS 1.2 at least", () => {
    const open: string[] = [];
    for (const [f, t] of TEXT) {
      if (!/\.(ts|mts|js|mjs|cjs)$/.test(f)) continue;
      // The names this file calls node:tls's connect and node:https's request by.
      const names = [...t.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']node:(tls|https)["']/g)].flatMap((m) => m[1]!.split(",").map((x) => x.trim()).filter((x) => /^(connect|request|get)\b/.test(x)).map((x) => x.split(/\s+as\s+/).at(-1)!));
      if (/import\s+(\*\s+as\s+)?\w+\s+from\s*["']node:(tls|https|http2)["']|require\(["'](node:)?(tls|https|http2)["']\)|from\s*["']node:http2["']/.test(t)) open.push(`${f}: takes all of node:tls, node:https or node:http2: name what it uses`);
      // Called with anything but its options written out, or handed on under another name: the rule below would not see it.
      const code = t.replace(/^\s*(\/\/|\*|\/\*).*$/gm, "").replace(/\s\/\/ .*$/gm, "").replace(/^import .*$/gm, "");
      for (const n of names) for (const m of code.matchAll(new RegExp(`(?<![.\\w"'\`-]|typeof )\\b${n}\\b(?!\\(\\{|[\\w"'\`-]|:)`, "g"))) {
        if (!HANDED_ON[f]?.test(code)) open.push(`${f}: ${n} used without its options in sight: ${code.slice(m.index!, m.index! + 60)}`);
      }
      for (const n of names) for (const m of t.matchAll(new RegExp(`(?<![.\\w])${n}\\(\\{`, "g"))) {
        // The options object, to its closing brace.
        let depth = 0, end = m.index! + m[0].length - 1;
        for (; end < t.length; end++) { if (t[end] === "{") depth++; else if (t[end] === "}" && --depth === 0) break; }
        const o = t.slice(m.index!, end + 1);
        // A request over a socket made with tls.connect: that connect is the one held to it.
        if (/createConnection:/.test(o)) continue;
        if (!/rejectUnauthorized:\s*true/.test(o) || !/minVersion:\s*["']TLSv1\.[23]["']|\.\.\.TLS_OPTIONS/.test(o)) open.push(`${f}: ${o.slice(0, 80)}`);
      }
    }
    expect(open).toEqual([]);
    // The one spread it may stand for says so itself.
    expect(TEXT.get("notary/src/dialout.ts")).toMatch(/TLS_OPTIONS = \{ minVersion: "TLSv1\.3"/);
  });

  it("a name check of one's own stands in one place, where it compares the pinned certificate", () => {
    const own = [...TEXT].filter(([f, t]) => /\.(ts|js|mjs)$/.test(f) && /checkServerIdentity\s*[:=]/.test(t)).map(([f]) => f);
    expect(own).toEqual(["notary/src/dialoutClient.ts"]);
    expect(TEXT.get(own[0]!)).toMatch(/certSha256\(cert\.raw\) === pinnedSha/);
  });
});
