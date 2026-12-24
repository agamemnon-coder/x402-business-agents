// What the engine's inbox refused, told apart from what went wrong (24 Dec 2026): one place for every route and job that
// hands it a document. Its errors cross the company's object as words only, so they are known by their words.
import { FILE_REFUSED, scanRefusal } from "../../../src/lib/fileRefusal.js";
import { BadRequest, FileRefused } from "../read.js";

/**
 * The refusal to answer, or null when it was no refusal (an internal error). Not a PDF, too large, past a limit: 400 in
 * the inbox's own words. Stopped by the malware scan: 422 in plain words, or 503 while the virus check does not answer
 * (its status says whether to try again). Nothing was filed in either case.
 */
export function inboxRefusal(x: unknown): BadRequest | null {
  const said = x instanceof Error ? x.message : String(x), scan = scanRefusal(said);
  if (scan) return new FileRefused(scan === "away" ? 503 : 422, FILE_REFUSED[scan].en);
  return /nothing was filed$/.test(said) ? new BadRequest(said.slice(0, 500)) : null;
}
