// The console's source as tests read it: ./console.ts and the seven files its own pages and styles stand in. A test that
// looks for words in "the console" reads all of them, so a part that moves to a file of its own is not lost from sight.
import { readFileSync } from "node:fs";

export const CONSOLE_FILES = ["console", "consoleInvoices", "consoleInvoice", "consoleBooksPages", "consoleSettingsPage", "consoleConnectionsPage", "consolePlatform", "consoleCss"]
  .map((n) => `cloud/src/${n}.ts`);

export const consoleText = (): string => CONSOLE_FILES.map((f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8")).join("\n");
