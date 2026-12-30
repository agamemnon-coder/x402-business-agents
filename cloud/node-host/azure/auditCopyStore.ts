// What ./auditCopy.ts asks of the place that keeps the copy of the audit logs, and all it knows of it. There are two:
//   ./auditCopyBlobs.ts      files in Azure Blob Storage that only grow, under a rule against changes. The usual one
//   ./auditCopyDatabase.ts   a table in Azure's PostgreSQL that only grows
// Both answer the same three questions, and both throw for whatever is not a clear answer: a store never guesses.

/** The newest row kept of a company, or where a person let it go on (`restart`); row 0 and the hash of nothing where there is neither. */
export interface KeptRow { readonly company: string; readonly restart: number; readonly seq: number; readonly hash: string }
/** One row more, as the ledger has it. */
export interface NewRow { readonly seq: number; readonly prev_hash: string; readonly row_hash: string }

/** The store, once it was seen that what it keeps cannot be changed from here. */
export interface CopyStore {
  newest(company: string): Promise<KeptRow>;
  /** Adds these rows right after exactly that one, all or none; what is the newest then. A row that somebody else added meanwhile is a throw. */
  add(after: KeptRow, rows: readonly NewRow[]): Promise<KeptRow>;
  /** It was looked at too long ago: whether what is kept could be changed from here is asked anew before the next question. */
  readonly stale: boolean;
  /** Whether the process may end while it stands open. */
  idle(is: boolean): void;
  close(): void;
}

/** What is kept could be changed from here, or was not set up whole. */
export class NotKept extends Error {}
