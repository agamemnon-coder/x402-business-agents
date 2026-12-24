// Why Purser Cloud takes in no invoice of a company's own yet: the agreement gate's refusal codes, in the order it asks
// (cloud/src/pilotAgreement.ts). One list for the cloud, its pages, the MCP server and the runner's push, so a new
// condition cannot be known in one place and pass for something else in another.
export const GATE_CODES = ["agreement_missing", "agreement_withdrawn", "agreement_draft", "leak_contact_missing", "subprocessor_agreement_missing", "transfer_record_missing"] as const;
export type GateCode = (typeof GATE_CODES)[number];
export const isGateCode = (code: unknown): code is GateCode => (GATE_CODES as readonly unknown[]).includes(code);
