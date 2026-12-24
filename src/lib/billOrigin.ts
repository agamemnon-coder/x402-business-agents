// Where a bill came in from, when Purser fetched it itself (cloud/src/sources/): which connected folder or mailbox, the
// provider's own id of the file, and the folder's name. Kept with the document; it is data. It decides one thing: such a bill is never paid
// alone, the CFO signs it (src/policy/fetchedBill.ts). No
// import but zod, so the Worker's start and the engine both read it here.
import { z } from "zod";

/** Files: one folder. */
export const FOLDER_SOURCES = ["gdrive", "onedrive", "sharepoint", "dropbox"] as const;
/** Mail: one mail folder or label. */
export const MAIL_SOURCES = ["outlook", "gmail"] as const;
export const BILL_SOURCES = [...FOLDER_SOURCES, ...MAIL_SOURCES] as const;
export type BillSource = (typeof BILL_SOURCES)[number];
/** The services by their own names, for a person to read. */
export const SOURCE_NAMES: Readonly<Record<BillSource, string>> = { gdrive: "Google Drive", onedrive: "OneDrive", sharepoint: "SharePoint", dropbox: "Dropbox", outlook: "Outlook", gmail: "Gmail" };
export const isMailSource = (p: BillSource): boolean => (MAIL_SOURCES as readonly string[]).includes(p);

export const BillOrigin = z.strictObject({ via: z.enum(BILL_SOURCES), ref: z.string().min(1).max(200).regex(/^[\x21-\x7e]+$/), folder: z.string().max(200).regex(/^[^\p{Cc}]*$/u) });
export type BillOrigin = z.infer<typeof BillOrigin>;
