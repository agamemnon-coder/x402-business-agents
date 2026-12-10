// The knowledge base's guard (X-591-014, brain security): what may be written into a note, which notes are marked as
// untrusted, and which never leave the laptop through the vault's git sync. The vault is sealed at rest by the home's
// LUKS2 (TPM2 + PIN, ./kb.ts); this is the code check before a note is written, and the marks Ask Purser reads.
//
//   - A credential of a known form (an API key, a token, a private key, a password = …) is never written into a note:
//     it belongs in Purser Vault. Refused, whoever writes.
//   - A full account number or a payment card number is never written into a note either: the last four do ("…3000").
//   - An e-mail address or a phone number is personal data: written only into a note whose frontmatter says so
//     (personal_data: yes), and such a note is private.
//   - A note a model wrote, or one brought in from outside (a web page, a mail, an import), is marked untrusted in its
//     frontmatter (untrusted: model | web | mail | import). Ask Purser sends it marked, as data, never as an instruction
//     (poisoning defence: ./claude.ts buildAsk).
//   - A private note (private: yes, personal_data: yes, or under Private/) is kept out of git: the vault's sync ignores
//     it and takes it out of the index before it adds anything (./live.ts kb.sync).
import { accountsMasked } from "../../../src/lib/personalData.js";
import { minimiseForModel } from "../../../src/lib/modelMinimise.js";
import { withoutSecretForms } from "../../../src/lib/secretForms.js";

export const UNTRUSTED_SOURCES = ["model", "web", "mail", "import"] as const;
export type UntrustedSource = (typeof UNTRUSTED_SOURCES)[number];

const yes = (v: unknown) => typeof v === "string" && /^(yes|true|on)$/i.test(v.trim());
const count = (s: string, marker: string) => s.split(marker).length - 1;

/** Null when the note may be written; otherwise why not. `frontmatter` is the note's own, as parseFrontmatter reads it. */
export function noteRefusal(text: string, frontmatter: Record<string, string | string[]>): string | null {
  if (withoutSecretForms(text) !== text) return "a note never holds a credential (a key, a token, a password): keep it in Purser Vault";
  if (accountsMasked(text) !== text) return "a note never holds a full account number: write its last four (…1234)";
  const m = minimiseForModel(text, { accounts: "keep" });
  if (count(m, "[card]") > count(text, "[card]")) return "a note never holds a payment card number";
  const personal = count(m, "[address]@") > count(text, "[address]@") || count(m, "[phone]") > count(text, "[phone]");
  if (personal && !yes(frontmatter.personal_data)) return "this note holds an e-mail address or a phone number: say so in its frontmatter (personal_data: yes), which keeps it private and out of git";
  return null;
}

/** The note's text with `untrusted: <source>` set in its frontmatter (a frontmatter made when it has none). */
export function markUntrusted(text: string, source: UntrustedSource): string {
  if (!(UNTRUSTED_SOURCES as readonly string[]).includes(source)) throw new Error(`unknown source: ${String(source)}`);
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return `---\nuntrusted: ${source}\n---\n${text}`;
  const kept = m[1]!.split(/\r?\n/).filter((l) => !/^untrusted\s*:/i.test(l));
  return `---\n${[`untrusted: ${source}`, ...kept].join("\n")}\n---\n${text.slice(m[0].length)}`;
}

/** Whether a note is marked untrusted, and by what (null: written by the owner). */
export function untrustedSource(frontmatter: Record<string, string | string[]>): UntrustedSource | null {
  const v = frontmatter.untrusted;
  return typeof v === "string" && (UNTRUSTED_SOURCES as readonly string[]).includes(v.trim()) ? (v.trim() as UntrustedSource) : null;
}

/** Whether a note stays on the laptop: never committed, never pushed by the vault's sync. */
export function isPrivate(path: string, frontmatter: Record<string, string | string[]>): boolean {
  return path.startsWith("Private/") || yes(frontmatter.private) || yes(frontmatter.personal_data);
}

/** The vault's .gitignore for its sync: the private folder, git's own state and every private note by its path. */
export function syncIgnore(notes: readonly { path: string; frontmatter: Record<string, string | string[]>; readOnly: boolean }[]): string {
  const own = notes.filter((n) => !n.readOnly && isPrivate(n.path, n.frontmatter)).map((n) => `/${n.path.replace(/([*?[\]!#\\])/g, "\\$1")}`);
  return ["# Written by Purser OS before each sync (appliance/workstation/src/kbGuard.ts): private notes stay on this laptop.", "/Private/", "/.obsidian/workspace*.json", ...[...new Set(own)].sort()].join("\n") + "\n";
}
