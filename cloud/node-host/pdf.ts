// A PDF somebody sent is opened in a process of its own (src/ap/pdfTextProcess.ts), not beside the keys and the ledgers of
// every company. In Cloudflare's runtime the isolate is that wall, and the engine reads a PDF where it runs; here one process
// holds all of it. So each PDF gets a process without a setting or a key, that can read nothing but the PDF library, write
// nothing and start nothing. It has ten seconds, 256 MB for its script, and PDF_PROCESS_MB for all of it, its opened pictures
// with it: the script's limit does not count those. Two at a time, so together well under the 2 GB of the container.
// That process can still open a connection: Node has no wall for that, and it has nothing to send but the PDF itself.
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { PDF_MAX_MS, usePdfReader } from "../../src/ap/pdfText.js";
import { processPdfCropper, processPdfReader, type ProcessOptions } from "../../src/ap/pdfTextProcess.js";

/** Where ../scripts/nodeHost.ts lays the PDF library, from the folder of the program. */
export const UNPDF = "node_modules/unpdf/dist/index.mjs";

/** How many at once. */
const AT_ONCE = 2;

/** Every PDF of this server goes through it from here on, whatever the engines ask for when they open. Throws where the library is not there: a server that could read no PDF, or would read it here, does not start. */
export function readPdfsApart(here: string, o: Omit<ProcessOptions, "unpdf"> = {}): void {
  const at = join(here, UNPDF);
  if (!existsSync(at)) throw new Error(`the PDF library is not beside the program (${UNPDF})`);
  // As it lies on the disk: the folder it may read is held to that, not to a link.
  const unpdf = realpathSync(at);
  usePdfReader(processPdfReader({ ...o, unpdf }), (o.timeoutMs ?? PDF_MAX_MS) + 2_000, { keep: true, atOnce: AT_ONCE, crop: processPdfCropper({ ...o, unpdf }) });
}
