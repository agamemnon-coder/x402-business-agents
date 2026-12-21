// Agent Skills discovery (21 Dec 2026, Cloudflare Agent Readiness): the skills Purser publishes for other agents, at
// /.well-known/agent-skills/index.json, in the Agent Skills Discovery index format v0.2.0
// (github.com/cloudflare/agent-skills-discovery-rfc): one entry per skill, its SKILL.md served byte for byte from the
// repository at /.well-known/agent-skills/<name>/SKILL.md, and the SHA-256 of those exact bytes as its digest.
//
// Only the skills an agent outside this repository can use: the Claude plugin's three (they drive Purser's MCP server)
// and purser-spend (Purser's agent API). The maintainers' own commands (.claude/commands: verify-money-path, new-rail,
// the security review) are for people working on this code and are not published. Each skill reads or proposes;
// none approves or pays: that is the CFO's passkey.

import { createHash } from "node:crypto";

export const SKILLS_INDEX_PATH = "/.well-known/agent-skills/index.json";
export const SKILLS_SCHEMA = "https://schemas.agentskills.io/discovery/0.2.0/schema.json";

/** The published skills: each one's SKILL.md in the repository, by the name its front matter gives. */
export const PUBLIC_SKILLS: readonly { name: string; file: string }[] = [
  { name: "show-my-books", file: "plugins/purser/skills/show-my-books/SKILL.md" },
  { name: "pay-an-invoice", file: "plugins/purser/skills/pay-an-invoice/SKILL.md" },
  { name: "agent-decisions", file: "plugins/purser/skills/agent-decisions/SKILL.md" },
  { name: "purser-spend", file: "skills/purser-spend/SKILL.md" },
];

export interface SkillEntry { name: string; type: "skill-md"; description: string; url: string; digest: string }

/** The front matter's name and description (YAML, the two single-line fields the Agent Skills format requires). */
export function frontMatter(text: string): { name: string; description: string } {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) throw new Error("a SKILL.md without front matter");
  const field = (k: string) => new RegExp(`^${k}:\\s*(.+)$`, "m").exec(m[1]!)?.[1]?.trim() ?? "";
  return { name: field("name"), description: field("description") };
}

const NAME = /^(?!-)(?!.*--)[a-z0-9-]{1,64}(?<!-)$/;

/**
 * The index and the files it names, read through `read` (a path relative to the repository root). Throws when a skill's
 * front matter does not give the name it is published under, or a name or description the format refuses.
 */
export function agentSkills(read: (path: string) => string, skills = PUBLIC_SKILLS): { index: { $schema: string; skills: SkillEntry[] }; files: Record<string, string> } {
  const files: Record<string, string> = {};
  const entries = skills.map(({ name, file }) => {
    const text = read(file);
    const fm = frontMatter(text);
    if (fm.name !== name || !NAME.test(name)) throw new Error(`${file}: its front matter names "${fm.name}", not "${name}"`);
    if (!fm.description || fm.description.length > 1024) throw new Error(`${file}: a description of 1 to 1024 characters`);
    files[name] = text;
    return { name, type: "skill-md" as const, description: fm.description, url: `/.well-known/agent-skills/${name}/SKILL.md`, digest: `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}` };
  });
  return { index: { $schema: SKILLS_SCHEMA, skills: entries }, files };
}
