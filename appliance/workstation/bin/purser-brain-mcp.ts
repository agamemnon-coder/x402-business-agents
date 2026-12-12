// purser-brain-mcp --agent <name>: Purser Brain as an MCP server over stdio (../src/brain/mcp.ts), started by the
// owner's AI client on this laptop, e.g.
//   claude mcp add purser-brain -- purser-brain-mcp --agent claude
// It reads and writes ~/Purser/Knowledge (the repository's docs read-only beside it) as "agent:<name>": what it writes
// is marked untrusted and signed with the note key; private notes are never read. It listens on no port. Each write
// is told on stderr as one JSON line, for the client's log.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { brainMcpServer } from "../src/brain/mcp.js";
import { commitBrainWrite, gitRunner } from "../src/brain/history.js";

const i = process.argv.indexOf("--agent");
const agent = i > 0 ? process.argv[i + 1] ?? "" : "";
const HOME = homedir();
const vault = join(HOME, "Purser/Knowledge");
const docs = join(HOME, "Purser/Repository/docs");
const noteKey = join(HOME, ".config/purser/note-signing.pem");
try {
  const server = brainMcpServer({
    vault, docs: existsSync(docs) ? docs : null, agent,
    ...(existsSync(noteKey) ? { sign: { keyFile: noteKey } } : {}),
    onWrite: (e) => {
      process.stderr.write(`${JSON.stringify({ event: "purser_brain.write", agent, ...e, at: new Date().toISOString() })}\n`);
      // In the vault's history too, when it is a repository (../src/brain/history.ts).
      if (e.action !== "deduplicated") { try { commitBrainWrite(gitRunner(vault), e.path, `${agent} ${e.tool === "brain_link" ? "link" : "remember"}`); } catch { /* history is a by-product */ } }
    },
  });
  await server.connect(new StdioServerTransport());
} catch (e) {
  process.stderr.write(`purser-brain-mcp: ${(e as Error).message}\n  usage: purser-brain-mcp --agent <name: lower-case letters, digits, dashes>\n`);
  process.exit(2);
}
