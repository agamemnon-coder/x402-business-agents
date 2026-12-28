// The checklist's page from its record (scripts/checklist-tracker.ts): what is in the record is on the page, a moved item
// moves, a status nobody knows is refused, and the page in the repository is already its record.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { trackerPage, type Item } from "../scripts/checklist-tracker.js";

const dir = new URL("../docs/security/master-checklist/", import.meta.url);
const page = readFileSync(new URL("TRACKER.md", dir), "utf8"), { items } = JSON.parse(readFileSync(new URL("tracker.json", dir), "utf8")) as { items: Item[] };

describe("the checklist's page", () => {
  it("is its record as committed", () => { expect(trackerPage(page, items)).toBe(page); });
  it("a P1 item that is done leaves its table and the counts follow", () => {
    const id = items.find((i) => i.priority === "P1" && i.owner === "code" && i.status === "partial")!.id, count = (p: string, s: string) => Number(new RegExp(`^\\| ${s} \\| (\\d+) \\|$`, "m").exec(p)![1]);
    const next = trackerPage(page, items.map((i) => (i.id === id ? { ...i, status: "done" } : i)));
    expect(page).toContain(`\n| ${id} |`); expect(next).not.toContain(`\n| ${id} |`);
    expect([count(next, "done"), count(next, "partial")]).toEqual([count(page, "done") + 1, count(page, "partial") - 1]);
  });
  it("refuses a status nobody knows, and a page without its tables", () => {
    expect(() => trackerPage(page, [{ ...items[0]!, status: "nearly" }])).toThrow('no status "nearly"');
    expect(() => trackerPage(page.replace("## P1 for code", "## Something"), items)).toThrow("P1 for code");
  });
});
