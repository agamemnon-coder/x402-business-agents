// The notary's own store, on its data volume: two append-only JSON-lines files, each line fsynced before the notary
// answers (a co-signature is never returned before the record that it was given is on disk).
//   enrolments.jsonl  every enrolment accepted: the signed document, its hash, from when it counts
//   notarized.jsonl   every co-signature given: the terms hash, the request id, the co-signature (the replay store)
// Loaded whole at start (a notary sees a few payments a day). One process owns the files: run exactly one notary per
// data volume. A last line cut short by a crash (no newline, not JSON) was never answered, and is dropped at start;
// any other unreadable line stops the notary (fail closed: a person looks).

import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, truncateSync, writeSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { HEX64, ISO_UTC, REQUEST_ID } from "./canonical.js";
import { readEnrolment, type Enrolment } from "./enrolment.js";
import type { Cosignature } from "./cosign.js";

const enrolmentLine = z.object({
  type: z.literal("enrolment"),
  company: z.string(),
  version: z.string(),
  terms: z.string(),
  terms_sha256: z.string().regex(HEX64),
  accepted_at: z.string().regex(ISO_UTC),
  active_from: z.string().regex(ISO_UTC),
  via: z.enum(["console", "signed-update"]),
}).strict();
const notarizedLine = z.object({
  type: z.literal("notarized"),
  company: z.string(),
  terms_sha256: z.string().regex(HEX64),
  request_id: z.string().regex(REQUEST_ID),
  cosignature: z.object({
    scheme: z.literal("ed25519+ml-dsa-65"), key_id: z.string(), terms_sha256: z.string(), policy_sha256: z.string(), request_id: z.string(),
    notarized_at: z.string(), ed25519: z.string(), ml_dsa_65: z.string(),
  }).strict(),
}).strict();
export type EnrolmentRecord = z.infer<typeof enrolmentLine> & { enrolment: Enrolment };
type NotarizedRecord = z.infer<typeof notarizedLine>;

/** The records of an append-only JSON-lines file (partner.ts keeps its own two files the same way). */
export function readLines(path: string): unknown[] {
  if (!existsSync(path)) return [];
  const text = readFileSync(path, "utf8");
  const lines = text.split("\n");
  const last = lines.pop() ?? "";
  if (last !== "") {
    // A crash in the middle of an append: that record was never answered. Dropped, and the file cut back to whole lines.
    let whole = false;
    try { JSON.parse(last); whole = true; } catch { /* cut short */ }
    if (whole) throw new Error(`${path}: the last line has no newline but is whole; a person checks the file before the notary starts`);
    truncateSync(path, Buffer.byteLength(text) - Buffer.byteLength(last));
  }
  return lines.map((l, i) => {
    try { return JSON.parse(l) as unknown; } catch { throw new Error(`${path}: line ${i + 1} is not JSON; a person checks the file before the notary starts`); }
  });
}

/** Appends one record and fsyncs it before returning. */
export function append(path: string, record: unknown): void {
  const fd = openSync(path, "a", 0o600);
  try {
    writeSync(fd, `${JSON.stringify(record)}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export class NotaryStore {
  private readonly enrolments = new Map<string, EnrolmentRecord[]>();
  private readonly byTerms = new Map<string, NotarizedRecord>();
  private readonly byRequest = new Map<string, NotarizedRecord>();
  private readonly enrolPath: string;
  private readonly notarizedPath: string;

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.enrolPath = join(dir, "enrolments.jsonl");
    this.notarizedPath = join(dir, "notarized.jsonl");
    for (const raw of readLines(this.enrolPath)) {
      const r = enrolmentLine.parse(raw);
      const { enrolment, sha256 } = readEnrolment(r.terms);
      if (sha256 !== r.terms_sha256 || enrolment.company !== r.company || enrolment.version !== r.version) throw new Error(`${this.enrolPath}: a record does not match its document`);
      this.keepEnrolment({ ...r, enrolment });
    }
    for (const raw of readLines(this.notarizedPath)) this.keepNotarized(notarizedLine.parse(raw));
  }

  private keepEnrolment(r: EnrolmentRecord): void {
    const list = this.enrolments.get(r.company) ?? [];
    list.push(r);
    list.sort((a, b) => Number(a.version) - Number(b.version));
    this.enrolments.set(r.company, list);
  }

  private keepNotarized(r: NotarizedRecord): void {
    this.byTerms.set(r.terms_sha256, r);
    this.byRequest.set(`${r.company}\n${r.request_id}`, r);
  }

  /** The enrolment that counts for `company` at `now`: the highest version whose delay has passed. */
  active(company: string, now: Date): EnrolmentRecord | null {
    const list = (this.enrolments.get(company) ?? []).filter((r) => Date.parse(r.active_from) <= now.getTime());
    return list.at(-1) ?? null;
  }

  /** The highest version on record for `company`, counting or still waiting. */
  latest(company: string): EnrolmentRecord | null {
    return this.enrolments.get(company)?.at(-1) ?? null;
  }

  addEnrolment(r: Omit<EnrolmentRecord, "type" | "enrolment">): EnrolmentRecord {
    const line = enrolmentLine.parse({ type: "enrolment", ...r });
    const { enrolment } = readEnrolment(line.terms);
    append(this.enrolPath, line);
    const rec = { ...line, enrolment };
    this.keepEnrolment(rec);
    return rec;
  }

  /** A co-signature already given over these terms, or under this request id for this company. */
  given(company: string, termsSha256: string, requestId: string): { byTerms?: NotarizedRecord; byRequest?: NotarizedRecord } {
    return { byTerms: this.byTerms.get(termsSha256), byRequest: this.byRequest.get(`${company}\n${requestId}`) };
  }

  /** Records a co-signature, on disk, before it is returned. */
  recordNotarized(company: string, c: Cosignature): void {
    const line = notarizedLine.parse({ type: "notarized", company, terms_sha256: c.terms_sha256, request_id: c.request_id, cosignature: c });
    append(this.notarizedPath, line);
    this.keepNotarized(line);
  }

  counts(): { companies: number; notarized: number } {
    return { companies: this.enrolments.size, notarized: this.byTerms.size };
  }
}
