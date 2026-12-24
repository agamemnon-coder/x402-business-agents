// The page says, before a bill is handed in, which countries Purser can pay to and who can add one (24 Dec 2026). The
// words are fixed; this holds them to the table the engine decides by (src/payouts/routes.ts), so neither moves alone.
import { expect, it } from "vitest";
import { payoutCountries } from "../src/payouts/routes.js";
import { MESSAGES } from "../src/ui/i18n.js";

it("names every country beyond SEPA that the engine has a rule for, and says only Purser adds one", () => {
  const beyond = payoutCountries().filter((c) => c.clearing !== "SEPA" && !["NL", "DE"].includes(c.country)).map((c) => c.country).sort();
  expect(beyond).toEqual(["CN", "GB", "TR", "US"]);
  const say = (d: Record<string, string>) => d["cs.eng.upload_where"]!;
  for (const w of ["SEPA", "United States", "United Kingdom", "Turkey", "China", "only Purser"]) expect(say(MESSAGES.en)).toContain(w);
  for (const w of ["SEPA", "Verenigde Staten", "Verenigd Koninkrijk", "Turkije", "China", "alleen Purser"]) expect(say(MESSAGES.nl)).toContain(w);
});
