// Where a bill came in from, when Purser fetched it itself (cloud/src/sources/): which connected folder or mailbox, the
// provider's own id of the file, and the folder's name. Kept with the document; it is data, and decides nothing. No
// import but zod, so the Worker's start and the engine both read it here.
import { z } from "zod";

/** Files: one folder. */
export const FOLDER_SOURCES = ["gdrive", "onedrive", "sharepoint", "dropbox"] as const;
/** Mail: one mail folder or label. */
export const MAIL_SOURCES = ["outlook", "gmail"] as const;
export const BILL_SOURCES = [...FOLDER_SOURCES, ...MAIL_SOURCES] as const;
export type BillSource = (typeof BILL_SOURCES)[number];
export const isMailSource = (p: BillSource): boolean => (MAIL_SOURCES as readonly string[]).includes(p);

export const BillOrigin = z.strictObject({ via: z.enum(BILL_SOURCES), ref: z.string().min(1).max(200).regex(/^[\x21-\x7e]+$/), folder: z.string().max(200).regex(/^[^\p{Cc}]*$/u) });
export type BillOrigin = z.infer<typeof BillOrigin>;
