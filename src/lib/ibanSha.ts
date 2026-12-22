import { createHash } from "node:crypto";

/** An account as the ledger keeps and compares it: SHA-256 of the IBAN without spaces, in capitals. A leaf, so src/policy can read it. */
export const ibanSha = (iban: string) => createHash("sha256").update(iban.replace(/\s+/g, "").toUpperCase()).digest("hex");
