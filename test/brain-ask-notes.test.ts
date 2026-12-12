// Which notes Ask Purser (and the knowledge summary) send to Claude: found by the brain's recall, current ones first,
// never a private note (private: yes or true, personal_data: yes, or under Private/), never a superseded one, each with
// its untrusted mark, and "outside" for one Purser signed that was changed since (one the owner typed in Obsidian is
// the owner's). Breaks if a private note reaches the model.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadVault } from "../appliance/workstation/src/kb.js";
import { notesForModel } from "../appliance/workstation/src/brain/forModel.js";
import { remember } from "../appliance/workstation/src/brain/memory.js";

const NOW = new Date("2026-12-11T09:00:00Z");

describe("the notes Ask sends to a model", () => {
  it("leaves out every private note and every superseded one; marks the untrusted and the changed", () => {
    const v = mkdtempSync(join(tmpdir(), "ask-notes-")), key = join(mkdtempSync(join(tmpdir(), "k-")), "k.pem");
    remember(v, { title: "Runway", body: "Runway is 14 months.", space: "Money", author: "owner" }, new Date("2026-11-01T00:00:00Z"), { keyFile: key });
    remember(v, { title: "Runway", body: "Runway is 11 months.", space: "Money", author: "owner" }, NOW, { keyFile: key });
    remember(v, { title: "Runway fx", body: "Runway in dollars.", space: "Money", author: "agent:treasury" }, NOW, { keyFile: key });
    writeFileSync(join(v, "Money/runway-health.md"), "---\nprivate: yes\n---\nMy runway of health.\n");
    writeFileSync(join(v, "Money/runway-contacts.md"), "---\npersonal_data: yes\n---\nRunway contact.\n");
    remember(v, { title: "Runway edited", body: "Runway as Purser wrote it.", space: "Money", author: "owner" }, NOW, { keyFile: key });
    writeFileSync(join(v, "Money/runway-edited.md"), "---\ntitle: Runway edited\n---\nRunway changed outside Purser.\n");
    writeFileSync(join(v, "Money/runway-obsidian.md"), "---\ntitle: Runway obsidian\n---\nRunway the owner typed in Obsidian.\n");
    const out = notesForModel(loadVault(v, null), "runway", { now: NOW, vault: v, keyFile: key, limit: 10 });
    const ids = out.map((n) => n.id);
    expect(ids).toContain("Money/runway-2026-12-11.md");
    expect(ids).not.toContain("Money/runway.md");
    expect(ids).not.toContain("Money/runway-health.md");
    expect(ids).not.toContain("Money/runway-contacts.md");
    expect(out.find((n) => n.id === "Money/runway-fx.md")!.untrusted).toBe("model");
    expect(out.find((n) => n.id === "Money/runway-edited.md")!.untrusted).toBe("outside");
    expect(out.find((n) => n.id === "Money/runway-2026-12-11.md")!.untrusted).toBeNull();
    expect(out.find((n) => n.id === "Money/runway-obsidian.md")!.untrusted).toBeNull();
  });
});
