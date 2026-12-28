// `npm run mcp:firewall -- --upstream <url or stdio command>` (src/cli/mcpFirewall.ts): how it reads its arguments and
// its configuration, and what it hands a stdio upstream. Breaks if anything but the short list a program needs to run,
// and the names the owner lists, reaches a third-party MCP server's process, if one of Purser's own keys can be listed
// there, if a token is taken from the command line instead of the
// environment, or if a configuration that does not parse is used instead of refused.
import { describe, expect, it } from "vitest";
import { parseFirewallArgs, parseFirewallConfig, upstreamEnv } from "../src/cli/mcpFirewall.js";
import { RUNNER_SECRETS } from "../src/ops/startGate.js";

describe("mcp:firewall's arguments", () => {
  it("takes an http(s) URL or a stdio command, quoted parts kept together", () => {
    expect(parseFirewallArgs(["--upstream", "https://bank.test/mcp"])).toEqual({ upstream: { kind: "http", url: "https://bank.test/mcp" }, upstreamId: "https://bank.test/mcp", configPath: null });
    expect(parseFirewallArgs(["--upstream", "npx -y @acme/bank-mcp --profile 'test money'", "--config", "fw.json"]))
      .toEqual({ upstream: { kind: "stdio", command: "npx", args: ["-y", "@acme/bank-mcp", "--profile", "test money"] }, upstreamId: "npx -y @acme/bank-mcp --profile 'test money'", configPath: "fw.json" });
  });

  it("refuses no upstream, and a URL that carries credentials", () => {
    expect(() => parseFirewallArgs([])).toThrow(/--upstream/);
    expect(() => parseFirewallArgs(["--upstream", "https://user:secret@bank.test/mcp"])).toThrow(/credentials/);
    expect(() => parseFirewallArgs(["--upstream", "https://bank.test/mcp?token=abc"])).toThrow(/credentials/);
  });

  it("parses the configuration strictly", () => {
    expect(parseFirewallConfig('{"read":["balances"],"money":["sweep"],"terms":{"sweep":{"amount":"qty","amount_unit":"minor"}}}'))
      .toEqual({ read: ["balances"], money: ["sweep"], terms: { sweep: { amount: "qty", amount_unit: "minor" } } });
    expect(() => parseFirewallConfig('{"allow_all":true}')).toThrow();
    expect(() => parseFirewallConfig('{"terms":{"x":{"amount_unit":"pennies"}}}')).toThrow();
  });

  // 24 Dec 2026: a list of Purser's own prefixes was left out and everything else passed on, among it the bookkeeping,
  // Cloudflare and Google secrets of RUNNER_SECRETS. Now a short list passes, and what the owner names.
  it("hands a stdio upstream only what a program needs to start, and the names the owner lists", () => {
    const own = { PATH: "/usr/bin", HOME: "/home/x", LC_ALL: "C.UTF-8" };
    const secrets = Object.fromEntries([...RUNNER_SECRETS, "SOME_NEW_VENDOR_SECRET", "BANK_MCP_TOKEN", "HTTPS_PROXY", "NODE_OPTIONS", "KIT11_DB"].map((n) => [n, "x"]));
    expect(upstreamEnv({ ...own, ...secrets })).toEqual(own);
    expect(upstreamEnv({ ...own, ...secrets }, ["BANK_MCP_TOKEN", "NOT_SET"])).toEqual({ ...own, BANK_MCP_TOKEN: "x" });
  });

  it("one of Purser's own secrets is refused also when the owner lists it", () => {
    for (const n of [...RUNNER_SECRETS, "KIT11_DB", "purser_ledger_key"]) expect(() => upstreamEnv({ [n]: "x" }, [n]), n).toThrow(/never handed/);
    expect(parseFirewallConfig(JSON.stringify({ env: ["BANK_MCP_TOKEN"] }))).toEqual({ env: ["BANK_MCP_TOKEN"] });
    expect(() => parseFirewallConfig(JSON.stringify({ env: ["BANK*"] }))).toThrow();
  });

  it("passes a name the owner lists for that server, and refuses one of Purser's own there too", () => {
    const { env } = parseFirewallConfig('{"env":["BANK_MCP_TOKEN","NOT_SET_HERE"]}');
    expect(upstreamEnv({ PATH: "/usr/bin", BANK_MCP_TOKEN: "t", OTHER_TOKEN: "o" }, env)).toEqual({ PATH: "/usr/bin", BANK_MCP_TOKEN: "t" });
    for (const own of ["KIT11_DB", "PURSER_FIREWALL_UPSTREAM_TOKEN", "AIRWALLEX_API_KEY", "ERP_MONEYBIRD_TOKEN", "RELAY_TOKEN", "CLOUDFLARE_API_TOKEN", "OWNERS_DONOR_KEY", "OAUTH_TOKEN_KEY", "anthropic_api_key"]) {
      expect(() => parseFirewallConfig(JSON.stringify({ env: [own] })), own).toThrow(/Purser's own/);
      expect(() => upstreamEnv({ [own]: "k" }, [own]), own).toThrow(/Purser's own/);
    }
    expect(() => parseFirewallConfig('{"env":["BANK_*"]}')).toThrow();
  });
});
