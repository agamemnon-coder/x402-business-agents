// The notes Ask Purser and the knowledge summary send to Claude: the brain's recall (current notes first, by confidence
// and recency), never a private note (../kbGuard.ts isPrivate: private: yes, personal_data: yes, or under Private/),
// never a superseded one, each with its untrusted mark: what wrote it (a model, the web, mail, an import), or
// "outside" for a note whose text no longer verifies against Purser's signature (changed outside Purser; a note the
// owner wrote in Obsidian, never signed, is the owner's and not marked). The model
// reads them as data (../claude.ts buildAsk).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DOCS_PREFIX, type Note } from "../kb.js";
import { isPrivate, untrustedSource, type UntrustedSource } from "../kbGuard.js";
import { noteSignature } from "../noteSig.js";
import { recall } from "./memory.js";

export function notesForModel(notes: readonly Note[], q: string, o: { now: Date; vault: string; keyFile: string; limit?: number }): { id: string; text: string; untrusted: UntrustedSource | "outside" | null }[] {
  const usable = notes.filter((n) => !isPrivate(n.path, n.frontmatter));
  const byPath = new Map(usable.map((n) => [n.path, n]));
  return recall(usable, q, { now: o.now, forModel: true, limit: o.limit ?? 6 }).map((h) => {
    const n = byPath.get(h.path)!;
    let mark: UntrustedSource | "outside" | null = untrustedSource(n.frontmatter);
    if (!mark && !n.path.startsWith(DOCS_PREFIX)) {
      try { if (noteSignature(o.keyFile, o.vault, n.path, readFileSync(join(o.vault, n.path), "utf8")) === "invalid") mark = "outside"; } catch { mark = "outside"; }
    }
    return { id: n.path, text: n.body, untrusted: mark };
  });
}
