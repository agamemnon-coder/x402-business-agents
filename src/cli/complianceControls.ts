// npm run compliance:controls: renders the control map (src/compliance/controls.ts, the single source) to
// docs/compliance/controls.md, the third-party register (docs/compliance/third-parties.json) to third-parties.md, and
// the generated blocks of docs/compliance/README.md (the dashboard), docs/compliance/gdpr.md (the record of
// processing) and, from the register, the per-provider tables of the contract templates and the transfers note
// (src/compliance/templates.ts), and the ISO/IEC 42001 Statement of Applicability (src/compliance/iso42001Soa.ts) to
// docs/compliance/iso42001-soa.md, and who answers for each control (src/compliance/ownership.ts). The tests fail when a file is behind its source.
import { readFileSync, writeFileSync } from "node:fs";
import { controlsMarkdown, dashboardMarkdown, frameworksBlock, replaceBlock } from "../compliance/controls.js";
import { controllerRecordMarkdown, processorRecordMarkdown, ropaMarkdown } from "../compliance/gdpr.js";
import { retentionBlock } from "../compliance/retention.js";
import { ownersMarkdown, OWNERS_FILE } from "../compliance/ownership.js";
import { ictProvidersBlock, subprocessorsBlock, transfersBlock } from "../compliance/templates.js";
import { registerMarkdown } from "../compliance/thirdParties.js";
import { soaMarkdown } from "../compliance/iso42001Soa.js";

writeFileSync("docs/compliance/controls.md", controlsMarkdown());
writeFileSync("docs/compliance/third-parties.md", registerMarkdown());
writeFileSync("docs/compliance/iso42001-soa.md", soaMarkdown());
writeFileSync(OWNERS_FILE, ownersMarkdown());
for (const [file, name, block] of [["docs/compliance/README.md", "dashboard", dashboardMarkdown()], ["docs/compliance/gdpr.md", "ropa", ropaMarkdown()], ["docs/compliance/gdpr.md", "controller-record", controllerRecordMarkdown()], ["docs/compliance/gdpr.md", "processor-record", processorRecordMarkdown()], ["docs/compliance/retention.md", "retention", retentionBlock()], ["docs/governance.md", "frameworks", frameworksBlock()], ["docs/compliance.md", "frameworks", frameworksBlock()],
  ["docs/compliance/templates/ict-contract-clauses.md", "ict-providers", ictProvidersBlock()], ["docs/compliance/templates/dpa.md", "subprocessors", subprocessorsBlock()], ["docs/compliance/transfers.md", "transfers", transfersBlock()]] as const) {
  writeFileSync(file, replaceBlock(readFileSync(file, "utf8"), name, block));
}
console.log("docs/compliance/controls.md, third-parties.md, README.md (dashboard), gdpr.md (record of processing), templates/ (providers, subprocessors), transfers.md, iso42001-soa.md, control-owners.md");
