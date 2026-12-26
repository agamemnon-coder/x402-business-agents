// The owner lets a changed tool, or another server at the same address, through the approval firewall again
// (docs/mcp-firewall.md): `npm run -s mcp:firewall -- accept-tool | accept-server`. The firewall blocks what changed
// since it pinned it (./firewall.ts); here a person reads the new definition and types the tool's or server's name.
// What is pinned is exactly what that person read: another change a moment later is blocked again. It opens nothing on
// the money path: a payment or payee call still waits for the CFO's passkey over its exact terms.
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type { DB } from "../db/open.js";
import { sha256Hex } from "../lib/terms.js";
import { acceptServerChange, acceptToolChange, allTools, definitionSha, poisonedDescription, serverIdentity, type Upstream } from "./firewall.js";
import { ReviewInput, reviewState } from "./review.js";

export interface AcceptDeps {
  db: DB;
  upstream: Upstream;
  upstreamId: string;
  /** One line on the person's screen. */
  say: (line: string) => void;
  /** The person's typed answer. */
  ask: (question: string) => Promise<string>;
  now?: () => Date;
}

/** The upstream's own text on a screen: every control, direction and invisible character written out, line breaks too. */
const shown = (s: string) => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}}`);

const serverWords = (s: { name: string; version: string } | null) => (s ? `${shown(s.name)} ${shown(s.version)}` : "no name");

/** The server the firewall pinned for this upstream, or null. The tables exist once the firewall ran for any upstream. */
function serverPin(db: DB, sha: string): { name: string; version: string } | null {
  try { return (db.prepare("SELECT server_name AS name, server_version AS version FROM mcp_firewall_server_pins WHERE upstream_sha256 = ?").get(sha) as { name: string; version: string } | undefined) ?? null; } catch { return null; }
}

function toolPin(db: DB, sha: string, tool: string): { definition_sha256: string; pinned_at: string } | null {
  try { return (db.prepare("SELECT definition_sha256, pinned_at FROM mcp_firewall_tool_pins WHERE upstream_sha256 = ? AND tool = ?").get(sha, tool) as { definition_sha256: string; pinned_at: string } | undefined) ?? null; } catch { return null; }
}

/** A revoked upstream is not reopened tool by tool: its review comes first. */
function notRevoked(d: AcceptDeps, at: Date): void {
  const r = reviewState(d.db, d.upstreamId, at);
  if (r.state === "revoked") throw new Error(r.why);
}

/** A person reads a changed tool's new definition and types its name; then that definition is the pinned one. */
export async function acceptTool(d: AcceptDeps, name: string, who: unknown): Promise<void> {
  const w = ReviewInput.parse(who);
  const at = (d.now ?? (() => new Date()))(), sha = sha256Hex(d.upstreamId);
  notRevoked(d, at);
  const pinnedServer = serverPin(d.db, sha);
  if (pinnedServer && serverIdentity(d.upstream)?.name !== pinnedServer.name) throw new Error("another server answers at this address than the one the firewall pinned: check it first, with accept-server");
  const found: Tool[] = (await allTools(d.upstream)).filter((t) => t.name === name);
  if (!found.length) throw new Error(`the upstream has no tool named ${shown(name)}`);
  if (found.length > 1) throw new Error(`the upstream lists ${shown(name)} more than once; it stays blocked`);
  const tool = found[0]!, poison = poisonedDescription(`${tool.title ?? ""} ${tool.description ?? ""}`);
  if (poison) throw new Error(`its description carries ${poison}; it stays blocked`);
  const pin = toolPin(d.db, sha, name), now = definitionSha(tool);
  if (!pin || pin.definition_sha256 === now) throw new Error(`${shown(name)} has not changed since the firewall pinned it; there is nothing to accept`);
  d.say(`${shown(name)} changed since the firewall pinned it on ${pin.pinned_at.slice(0, 10)}.`);
  d.say(`before    SHA-256 ${pin.definition_sha256} (the firewall keeps the hash, not the old text)`);
  d.say(`now       SHA-256 ${now}`);
  d.say("The new definition, as the upstream wrote it (its words, not Purser's):");
  const { title, description, inputSchema, outputSchema, annotations } = tool;
  for (const line of JSON.stringify({ title, description, inputSchema, outputSchema, annotations }, null, 2).split("\n")) d.say(`  ${shown(line)}`);
  if ((await d.ask("Type the tool's name to accept this definition: ")).trim() !== shown(name)) throw new Error("that is not its name; nothing was accepted");
  acceptToolChange(d.db, d.upstreamId, name, at, { definition: tool, ...w });
}

/** A person checks the server that now answers and types its name ("no name" when it gives none); then it is the pinned one. */
export async function acceptServer(d: AcceptDeps, who: unknown): Promise<void> {
  const w = ReviewInput.parse(who);
  const at = (d.now ?? (() => new Date()))();
  notRevoked(d, at);
  const pin = serverPin(d.db, sha256Hex(d.upstreamId)), now = serverIdentity(d.upstream);
  if (!pin || pin.name === now?.name) throw new Error("the server at this address has not changed since the firewall pinned it; there is nothing to accept");
  d.say(`before    ${serverWords(pin)}`);
  d.say(`now       ${serverWords(now)}`);
  d.say("A name is what the server says of itself, not a proof: check the address or the package first. Its tools keep their own pins.");
  if ((await d.ask(`Type the server's new name to accept it${now ? "" : " (it gives none: type no name)"}: `)).trim() !== (now ? shown(now.name).trim() : "no name")) throw new Error("that is not its name; nothing was accepted");
  acceptServerChange(d.db, d.upstreamId, at, { server: now, ...w });
}
