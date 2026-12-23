// Purser Cloud's object store (R2, or D1 where there is none: ./blobsSql.ts) swept for personal data and secrets
// (P15-010), on the daily cron (./worker.ts), beside the sweep of the log tables (./storeSweep.ts). Each object is read
// (its first `maxBytes`) and tested as the log rows are (../../src/security/sweepText.ts). What each place may hold:
//
// - t/<company>/docs/ (supplier documents), t/<company>/mail/ (received mail), t/<company>/vault/ (the archive: the
//   originals and the reports) and exports/<company>/<id>/ (the company's own export, a day): account numbers and
//   addresses by design (a supplier invoice names its IBAN), never a key; so a key there is a finding, and the
//   accounts and addresses are counted per place (the inventory of where personal data lives), not reported one by one.
// - Anything else (health/ and every other prefix): nothing of the three; an object outside the known places is a
//   finding by itself.
// - An object of a company that no longer exists or was purged (its row kept as '[purged]'; the purge left it behind,
//   ./privacy.ts), and an export past its day
//   or with no row (./exports.ts sweepExports runs first on the same cron), is a finding: it should have been deleted.
//
// - An encrypted file that does not open (./sealedFiles.ts) is a finding too.
//
// The report names the place, the company id and a short hash of the object's key (a vault key spells a supplier's
// name), and the kinds; never a value, so it can go to the Worker's log. A store with more objects than one day reads
// is read in a window that moves each day, so every object is read within ceil(objects / perDay) days.

import { createHash } from "node:crypto";
import { sweepText, type Kind } from "../../src/security/sweepText.js";
import { SealError } from "./sealed.js";
import type { Blobs, Sql } from "./store.js";
import { isKeyAway } from "./sealedFiles.js";

export type Place = "docs" | "mail" | "vault" | "exports" | "other";
export type BlobProblem = Kind | "unexpected_place" | "company_gone" | "export_expired" | "unopenable";
export interface BlobFinding { place: Place; tenant: string | null; object: string; problems: BlobProblem[] }
export interface BlobSweep {
  objects: number;
  read: number;
  /** Objects longer than the bytes read of each (only their start was read). */
  partial: number;
  window: { from: number; count: number };
  /** Objects per place holding accounts or addresses where they are expected (the inventory, not findings). */
  holding: Record<Exclude<Place, "other">, { account: number; address: number }>;
  findings: BlobFinding[];
}

/** Where personal data is expected: the four places of a company's own documents. */
const EXPECTED: ReadonlySet<Place> = new Set(["docs", "mail", "vault", "exports"]);

/** The place of a key and the company it belongs to. */
export function placeOf(key: string): { place: Place; tenant: string | null; exportId?: string } {
  const t = /^t\/([A-Za-z0-9_-]+)\/(docs|mail|vault)\//.exec(key);
  if (t) return { place: t[2] as Place, tenant: t[1]! };
  const x = /^exports\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\//.exec(key);
  if (x) return { place: "exports", tenant: x[1]!, exportId: x[2]! };
  return { place: "other", tenant: null };
}

const keyHash = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 16);

/** The day's window over the sorted keys: all of them, or `perDay` starting where the day's turn falls. */
function windowOf(keys: string[], perDay: number, now: Date): { from: number; picked: string[] } {
  if (keys.length <= perDay) return { from: 0, picked: keys };
  const day = Math.floor(now.getTime() / 86_400_000);
  const from = (day * perDay) % keys.length;
  const picked: string[] = [];
  for (let i = 0; i < perDay; i++) picked.push(keys[(from + i) % keys.length]!);
  return { from, picked };
}

export async function sweepCloudBlobs(sql: Sql, blobs: Blobs, now: Date, o: { perDay?: number; maxBytes?: number } = {}): Promise<BlobSweep> {
  const perDay = Math.max(1, o.perDay ?? 200);
  const maxBytes = Math.max(1, o.maxBytes ?? 256 * 1024);
  // The encrypted copy the daily job is putting in a file's place (./sealedFiles.ts) is that file, not one of its own.
  const keys = [...new Set(await blobs.list(""))].filter((k) => !/^t\/[^/]+\/resealing\//.test(k)).sort();
  // A purged company keeps its row (its inbox address stays taken, ./privacy.ts purgeExpired) under the name
  // '[purged]': it is gone, and anything of it still in the store is a leftover.
  const tenants = new Set((await sql.all<{ id: string }>("SELECT id FROM tenants WHERE name <> '[purged]'")).map((r) => r.id));
  const live = new Map<string, boolean>();
  const exportLive = async (tenant: string, id: string) => {
    const k = `${tenant}/${id}`;
    if (!live.has(k)) {
      const row = await sql.first<{ status: string; expires_at: string }>("SELECT status, expires_at FROM exports WHERE tenant_id = ? AND id = ?", [tenant, id]).catch(() => null);
      live.set(k, !!row && (row.status === "building" || (row.status === "ready" && row.expires_at > now.toISOString())));
    }
    return live.get(k)!;
  };
  const { from, picked } = windowOf(keys, perDay, now);
  const holding: BlobSweep["holding"] = { docs: { account: 0, address: 0 }, mail: { account: 0, address: 0 }, vault: { account: 0, address: 0 }, exports: { account: 0, address: 0 } };
  const findings: BlobFinding[] = [];
  let read = 0;
  let partial = 0;
  for (const key of picked) {
    const at = placeOf(key);
    const problems: BlobProblem[] = [];
    if (at.place === "other") problems.push("unexpected_place");
    if (at.tenant !== null && !tenants.has(at.tenant)) problems.push("company_gone");
    else if (at.exportId && !(await exportLive(at.tenant!, at.exportId))) problems.push("export_expired");
    // An encrypted file that does not open (./sealedFiles.ts) is a finding, and its company's security event; the others
    // are read all the same. A key that is away (a company's own KMS key
    // refusing Purser is that company's choice; this cloud's own has an alarm of its own) is not a finding about a file.
    let bytes: Uint8Array | null = null;
    try { bytes = await blobs.get(key); } catch (e) {
      if (!(e instanceof SealError)) throw e;
      if (!isKeyAway(e) && !problems.includes("company_gone")) problems.push("unopenable");
    }
    if (bytes) {
      read++;
      if (bytes.byteLength > maxBytes) partial++;
      // Latin-1 reads every byte as one character: text, a PDF's uncompressed parts and a mail's headers all show.
      const kinds = sweepText(Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, maxBytes)).toString("latin1"));
      for (const k of kinds) {
        if (k !== "secret" && EXPECTED.has(at.place)) holding[at.place as Exclude<Place, "other">][k]++;
        else problems.push(k);
      }
    }
    if (problems.length) findings.push({ place: at.place, tenant: at.tenant, object: keyHash(key), problems });
  }
  return { objects: keys.length, read, partial, window: { from, count: picked.length }, holding, findings };
}
