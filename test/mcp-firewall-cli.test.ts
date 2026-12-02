// `npm run mcp:firewall -- --upstream <url or stdio command>` (src/cli/mcpFirewall.ts): how it reads its arguments and
// its configuration, and what it hands a stdio upstream. Breaks if Purser's own keys (the ledger path, Airwallex keys,
// PURSER_*) reach a third-party MCP server's process, if a token is taken from the command line instead of the
// environment, or if a configuration that does not parse is used instead of refused.
import { describe, expect, it } from "vitest";
import { parseFirewallArgs, parseFirewallConfig, upstreamEnv } from "../src/cli/mcpFirewall.js";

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

  it("hands a stdio upstream the environment without Purser's own keys", () => {
    const env = upstreamEnv({ PATH: "/usr/bin", HOME: "/home/x", BANK_MCP_TOKEN: "t", KIT11_DB: "/ledger.db", PURSER_FIREWALL_UPSTREAM_TOKEN: "u", AIRWALLEX_API_KEY: "k", AIRWALLEX_CLIENT_ID: "c", METAL_RPC_URL: "r", ANTHROPIC_API_KEY: "a" });
    expect(env).toEqual({ PATH: "/usr/bin", HOME: "/home/x", BANK_MCP_TOKEN: "t" });
  });
});
