// Asks for the lease in <file> at the moment <at> (ms), as several of these do at once, and says what it got
// (test/node-host-parts.test.ts). Run with: node --import tsx test/support/nodeLeaseChild.ts <file> <at>
import { localLease } from "../../cloud/node-host/localLease.js";

const [file, at] = process.argv.slice(2) as [string, string];
while (Date.now() < Number(at)) { /* all of them at the same moment */ }
void localLease(file).acquire(60_000).then((token) => { process.stdout.write(token === null ? "REFUSED" : "TOOK"); });
