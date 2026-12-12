// X-591-029: near-duplicate notes in Purser Brain, by similarity (appliance/workstation/src/brain/related.ts
// nearDuplicates), merged only by the owner's click (memory.ts merge). The refusals first: a note into itself, a
// superseded note, a note that is not there, an agent merging a note a person wrote; nothing merges by itself.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadVault } from "../appliance/workstation/src/kb.js";
import { merge, remember } from "../appliance/workstation/src/brain/memory.js";
import { nearDuplicates } from "../appliance/workstation/src/brain/related.js";

const NOW = new Date("2026-12-12T10:00:00Z");
const vault = () => mkdtempSync(join(tmpdir(), "brain-dup-"));
function seeded() {
  const v = vault();
  remember(v, { title: "Backup schedule", body: "The ledger backup runs every night at 02:00 to the encrypted volume, checked each morning by the restore drill.", space: "Ops", author: "owner" }, new Date("2026-12-01T10:00:00Z"));
  remember(v, { title: "Nightly backup", body: "Every night at 02:00 the ledger backup runs to the encrypted volume; the restore drill checks it each morning.", space: "Ops", author: "agent:sentinel" }, new Date("2026-12-10T10:00:00Z"));
  remember(v, { title: "Supplier terms", body: "Acme invoices are due in 30 days; early payment earns two percent discount on the gross amount.", space: "Money", author: "owner" }, NOW);
  return v;
}

describe("near-duplicate notes", () => {
  it("pairs notes whose words are nearly the same, the older kept; an unrelated note is not paired", () => {
    const pairs = nearDuplicates(loadVault(seeded(), null), { threshold: 0.6 });
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ keep: "Ops/backup-schedule.md", drop: "Ops/nightly-backup.md" });
    expect(pairs[0]!.score).toBeGreaterThan(0.6);
    expect(nearDuplicates(loadVault(seeded(), null), { threshold: 0.99 })).toEqual([]);
  });
  it("refuses: an agent merging a note a person wrote; a note into itself; a missing note", () => {
    const v = seeded();
    expect(merge(v, "Ops/nightly-backup.md", "Ops/backup-schedule.md", NOW, { by: "agent:sentinel" })).toMatchObject({ ok: false, reason: expect.stringMatching(/an agent merges only notes it wrote/) });
    expect(merge(v, "Ops/backup-schedule.md", "Ops/backup-schedule.md", NOW)).toMatchObject({ ok: false });
    expect(merge(v, "Ops/backup-schedule.md", "Ops/nope.md", NOW)).toMatchObject({ ok: false, reason: "no note Ops/nope.md" });
    expect(readFileSync(join(v, "Ops/backup-schedule.md"), "utf8")).not.toMatch(/superseded/);
  });
  it("the owner's merge marks the newer superseded by the one kept, deletes nothing, and the pair is no longer suggested", () => {
    const v = seeded();
    expect(merge(v, "Ops/backup-schedule.md", "Ops/nightly-backup.md", NOW)).toEqual({ ok: true });
    const dropped = readFileSync(join(v, "Ops/nightly-backup.md"), "utf8");
    expect(dropped).toMatch(/status: superseded/);
    expect(dropped).toMatch(/Merged into \[\[backup-schedule\]\]/);
    expect(dropped).toMatch(/02:00/); // its text is kept
    expect(nearDuplicates(loadVault(v, null), { threshold: 0.6 })).toEqual([]);
    expect(merge(v, "Ops/backup-schedule.md", "Ops/nightly-backup.md", NOW)).toMatchObject({ ok: false, reason: expect.stringMatching(/superseded/) });
  });
  it("never pairs a private note for a model", () => {
    const v = vault();
    remember(v, { title: "A", body: "Salary review for Jane at the end of the quarter with the board present.", space: "People", author: "owner", private: true }, NOW);
    remember(v, { title: "B", body: "Salary review for Jane at the quarter's end with the board present.", space: "People", author: "owner" }, NOW);
    expect(nearDuplicates(loadVault(v, null), { threshold: 0.5 })).toHaveLength(1);
    expect(nearDuplicates(loadVault(v, null), { threshold: 0.5, forModel: true })).toEqual([]);
  });
});
