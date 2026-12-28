// The table of e-mails that were deleted or asked about (./mailEnds.ts). By itself, with no more than one import: the storage
// quota (./storageQuota.ts) reads it too, and reaching it through ./mailEnds.ts made a ring of imports, in which a list of
// ./sealedFiles.ts was read before it was there (25 Dec 2026).
import { oncePerDb } from "./oncePerDb.js";

export const MAIL_ENDS_SCHEMA = ["CREATE TABLE IF NOT EXISTS mail_ends (tenant_id TEXT NOT NULL, mail_id TEXT NOT NULL, reminded_at TEXT, deleted_at TEXT, PRIMARY KEY (tenant_id, mail_id))"] as const;
export const mailEndsTable = oncePerDb(MAIL_ENDS_SCHEMA);
