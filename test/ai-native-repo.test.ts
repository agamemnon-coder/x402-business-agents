// The repository as a coding agent finds it (2 December 2026): .mcp.json, AGENTS.md, the project slash commands under
// .claude/commands/ and the money-path-reviewer subagent under .claude/agents/. Each file has the frontmatter its tool
// reads; every file, npm script, test filter and MCP tool it names exists; and the MCP server .mcp.json starts answers
// over stdio: initialize, then tools/list with the demo company's 15 read tools (the 2 propose tools only for a token
// made to propose, 17 in all), through the official MCP client, with no network and no key.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";
import { DEMO_CONNECTOR_TOKEN } from "../cloud/src/auth.js";
import { PUBLIC_PURPOSE, READ_TOOLS, toolsFor } from "../cloud/src/claude/mcp.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = (p: string) => readFileSync(`${ROOT}${p}`, "utf8");
const exists = (p: string) => existsSync(`${ROOT}${p}`);
const scripts = (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts;

/** A Markdown file's YAML frontmatter as flat key: value pairs, and the body after it; null when there is none. */
function frontmatter(md: string): { meta: Record<string, string>; body: string } | null {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(md);
  if (!m) return null;
  const meta: Record<string, string> = {};
  for (const line of m[1]!.split("\n")) {
    const kv = /^([a-z-]+):\s*(.*)$/.exec(line);
    if (kv) meta[kv[1]!] = kv[2]!.replace(/^"(.*)"$/, "$1");
  }
  return { meta, body: m[2]! };
}

/** The repository paths a file names in backticks (src/…, test/…, docs/…), placeholders like <group> left out. */
const PATH = /^(?:src|test|docs|cloud|scripts|\.github|\.claude)\/[\w./-]*$|^(?:AGENTS|CONTRIBUTING|README)\.md$|^\.mcp\.json$/;
const pathsIn = (md: string) => [...md.matchAll(/`([^`\s]+)`/g)].map((m) => m[1]!.replace(/[.,:;]$/, "")).filter((p) => PATH.test(p));
/** The npm scripts a file runs. */
const npmRuns = (md: string) => [...md.matchAll(/npm run (?:-s )?([a-z][\w:-]*)/g)].map((m) => m[1]!);

const COMMANDS = ["explain-payment", "new-rail", "purser-security-review", "verify-money-path"];
const commandFiles = () => readdirSync(`${ROOT}.claude/commands`).filter((f) => f.endsWith(".md")).sort();
const mcpJson = () => JSON.parse(read(".mcp.json")) as { mcpServers: Record<string, { type: string; command?: string; args?: string[]; url?: string; headers?: Record<string, string> }> };

describe("the project slash commands and the subagent", () => {
  it("are the four commands, each with a description in its frontmatter", () => {
    expect(commandFiles()).toEqual(COMMANDS.map((c) => `${c}.md`));
    for (const f of commandFiles()) {
      const fm = frontmatter(read(`.claude/commands/${f}`));
      expect({ f, fm: !!fm }).toEqual({ f, fm: true });
      expect({ f, description: (fm!.meta.description ?? "").length >= 20 }).toEqual({ f, description: true });
      expect({ f, short: fm!.body.split("\n").length <= 40 }).toEqual({ f, short: true });
    }
  });

  it("money-path-reviewer has a name, a description and its tools, and refuses what weakens an invariant", () => {
    const fm = frontmatter(read(".claude/agents/money-path-reviewer.md"))!;
    expect(fm.meta.name).toBe("money-path-reviewer");
    expect(fm.meta.description!.length).toBeGreaterThan(40);
    expect(fm.meta.tools!.split(",").map((t) => t.trim())).toEqual(["Read", "Grep", "Glob", "Bash"]);
    for (const word of ["REFUSE", "APPROVE", "SUBMITTING", "terms_sha256", "purser/approve/v1", "test of the refusal"]) expect(fm.body).toContain(word);
  });

  const files = () => [...commandFiles().map((f) => `.claude/commands/${f}`), ".claude/agents/money-path-reviewer.md", "AGENTS.md"];
  it("every file, npm script and test filter they name exists", () => {
    let named = 0;
    for (const f of files()) {
      const md = read(f);
      named += pathsIn(md).length;
      for (const p of pathsIn(md)) expect({ f, p, there: exists(p) }).toEqual({ f, p, there: true });
      for (const s of npmRuns(md)) expect({ f, script: s, there: s in scripts }).toEqual({ f, script: s, there: true });
    }
    expect(named).toBeGreaterThan(40);
    // /verify-money-path's filter: each word picks at least one test file.
    const tests = readdirSync(`${ROOT}test`).filter((f) => f.endsWith(".test.ts"));
    const run = /npx vitest run ([a-z][a-z ]*[a-z])`/.exec(read(".claude/commands/verify-money-path.md"))![1]!.trim().split(" ");
    expect(run).toEqual(["approval", "executor", "passkey", "resume", "resilience"]);
    for (const w of run) expect({ w, files: tests.filter((t) => t.includes(w)).length > 0 }).toEqual({ w, files: true });
  });

  it("the MCP tools a command may call are the demo server's read tools, on a server .mcp.json names", () => {
    const servers = Object.keys(mcpJson().mcpServers), names = new Set(READ_TOOLS.map((t) => t.name));
    for (const f of commandFiles()) {
      const allowed = (frontmatter(read(`.claude/commands/${f}`))!.meta["allowed-tools"] ?? "").split(",").map((t) => t.trim()).filter((t) => t.startsWith("mcp__"));
      for (const t of allowed) {
        const [, server, tool] = t.split("__") as [string, string, string];
        expect({ t, server: servers.includes(server), read: names.has(tool) }).toEqual({ t, server: true, read: true });
      }
    }
    expect(read(".claude/commands/explain-payment.md")).toMatch(/explain_payment[\s\S]*payment_audit_trail/);
  });

  it("AGENTS.md is short and names each command and the subagent that exist", () => {
    const md = read("AGENTS.md");
    expect(md.split("\n").length).toBeLessThanOrEqual(70);
    for (const c of COMMANDS) expect(md).toContain(`/${c}`);
    expect(md).toContain(".claude/agents/money-path-reviewer.md");
    expect(md).toMatch(/Test money only/);
  });
});

describe(".mcp.json", () => {
  it("is valid: the demo company on stdio through a package script, and the hosted test cloud with the public demo token", () => {
    const s = mcpJson().mcpServers;
    expect(Object.keys(s).sort()).toEqual(["purser-demo", "purser-try"]);
    const local = s["purser-demo"]!;
    expect(local).toEqual({ type: "stdio", command: "npm", args: ["run", "-s", "mcp:demo"] });
    expect(spawnSync(local.command!, ["--version"], { encoding: "utf8", shell: process.platform === "win32" }).status).toBe(0);
    const script = /^tsx (\S+)$/.exec(scripts["mcp:demo"]!)![1]!;
    expect(exists(script)).toBe(true);
    const hosted = s["purser-try"]!;
    const registry = JSON.parse(read("server.json")) as { remotes: { url: string }[] };
    expect(hosted.type).toBe("http");
    expect(registry.remotes.map((r) => r.url)).toContain(hosted.url);
    // The demo company's public, read-only token: no secret, and it can propose nothing.
    expect(hosted.headers).toEqual({ Authorization: `Bearer ${DEMO_CONNECTOR_TOKEN}` });
  });

  it("its stdio server answers initialize and tools/list: the 15 read tools, the 2 propose tools withheld from the demo, 17 in all", async () => {
    const local = mcpJson().mcpServers["purser-demo"]!;
    const transport = new StdioClientTransport({ command: local.command!, args: local.args!, cwd: ROOT, env: process.env as Record<string, string>, stderr: "pipe" });
    const client = new Client({ name: "ai-native-repo-test", version: "1.0.0" });
    try {
      await client.connect(transport);
      expect(client.getServerVersion()?.name).toBe("purser");
      expect(client.getInstructions()).toContain("demo company");
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toEqual(READ_TOOLS.map((t) => t.name));
      expect(tools).toHaveLength(15);
      for (const t of tools) expect({ t: t.name, readOnly: t.annotations?.readOnlyHint }).toEqual({ t: t.name, readOnly: true });
      const all = toolsFor({ purpose: PUBLIC_PURPOSE } as never).map((t) => t.name);
      expect(all).toHaveLength(17);
      expect(all.filter((n) => !tools.some((t) => t.name === n)).sort()).toEqual(["payment_proposal", "propose_invoice_payment"]);
      const { prompts } = await client.listPrompts();
      expect(prompts).toHaveLength(5);
      const r = await client.callTool({ name: "pending_approvals", arguments: {} }) as { content: { type: string; text?: string }[] };
      expect(r.content[0]!.text).toMatch(/demo data/);
      const refused = await client.callTool({ name: "propose_invoice_payment", arguments: { invoice_id: "AP-0005" } }).then(() => "answered", (e: Error) => e.message);
      expect(refused).toMatch(/reads only|needs_propose_token|no tool/);
    } finally {
      await client.close();
    }
  }, 120_000);
});
