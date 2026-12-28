// The portal tells what the testnet answers (24 Dec 2026): Alta's testnet returned none of the 163 transactions our
// records name (docs/evidence/alta-testnet-2026-12-22.json), so while that is the newest reading the portal links to
// none of them, and the Tokenisation page says so beside its "on chain" marks, dated, in both languages. No network.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { consolePage, type ConsoleConfig } from "../cloud/src/console.js";
import { tokenisation } from "../cloud/src/consoleData.js";
import { UI_JS } from "../cloud/src/consoleUi.js";
import { MESSAGES } from "../src/ui/i18n.js";

const newest = readdirSync("docs/evidence").filter((f) => /^alta-testnet-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().at(-1)!;
const read = JSON.parse(readFileSync(`docs/evidence/${newest}`, "utf8")) as { read_at: string; asked: number; returned: number };

describe("the testnet's transactions in the portal", () => {
  it("no explorer link, in the data and in the page, while the newest reading says none was found", () => {
    expect(read.returned).toBe(0);
    expect(JSON.stringify(tokenisation())).not.toMatch(/testnet\.metalntwx\.com/);
    expect(consolePage("n", {} as ConsoleConfig)).not.toMatch(/testnet\.metalntwx\.com|cs\.tok\.explorer/);
    // The hash stays, to copy.
    expect(JSON.stringify(tokenisation())).toMatch(/"hash":"0x[0-9a-f]{64}"/);
  });
  it("the page says it beside the marks, with the day of that reading, in both languages, and promises no link", () => {
    expect(read.read_at.slice(0, 10)).toBe("2026-12-22");
    expect(UI_JS.indexOf("t('cs.tok.testnet_note')")).toBeGreaterThan(UI_JS.indexOf("t('cs.tok.read_back')"));
    expect(UI_JS.indexOf("t('cs.tok.testnet_note')")).toBeLessThan(UI_JS.indexOf("tokLife(tok),"));
    expect(MESSAGES.en["cs.tok.testnet_note"]).toMatch(/22 December 2026/);
    expect(MESSAGES.nl["cs.tok.testnet_note"]).toMatch(/22 december 2026/);
    for (const m of [MESSAGES.en, MESSAGES.nl]) expect(m["cs.tok.testnet_note" as never]).not.toMatch(/explorer|link/i);
  });
});
