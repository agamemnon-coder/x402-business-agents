// The approval-time half of an app-enclave leg (docs/security/app-enclave.md): the leg's ML-DSA signature is checked
// like every leg's (src/passkey/pqLeg.ts checkPqLeg); this adds what only Purser's iOS app can bring, an Apple App
// Attest assertion over the very same client data (so over the same challenge, SHA-256("purser/approve/v1" ‖
// terms_sha256)), by the App Attest key attested at binding, whose counter must increase and must be the counter in
// the leg's own signed authenticator data. Kept apart from the binding code so pqLeg.ts imports no binding (no cycle).
// The execution guard (src/passkey/pqLegGuard.ts) has no special path for this kind: it re-verifies the stored ML-DSA
// signature over the exact terms, as for every leg.

import { parseAuthenticatorData } from "@simplewebauthn/server/helpers";
import { z } from "zod";
import type { DB } from "../db/open.js";
import { AppAttestError, verifyAppAssertion, type AppAttestEnvironment } from "./appAttest.js";
import type { PqLegRow } from "./pqLegGuard.js";

/** Where the app carries its App Attest assertion: the leg's assertion's client extension results. */
export const APP_ATTEST_EXTENSION = "purserAppAttest";

export function ensureAppEnclaveTables(db: DB): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS app_enclave_legs (
  credential_id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL,
  environment TEXT NOT NULL CHECK (environment IN ('production', 'development')),
  attest_key_id TEXT NOT NULL UNIQUE,
  attest_public_key TEXT NOT NULL,
  receipt TEXT NOT NULL,
  validation_category INTEGER,
  bundle_version TEXT,
  client_data TEXT NOT NULL,
  attested_at TEXT NOT NULL
);`);
}

export interface AppEnclaveRow {
  credential_id: string;
  app_id: string;
  environment: AppAttestEnvironment;
  attest_key_id: string;
  attest_public_key: string;
  receipt: string;
  validation_category: number | null;
  bundle_version: string | null;
  client_data: string;
  attested_at: string;
}

export function appEnclaveOf(db: DB, legId: string): AppEnclaveRow | null {
  ensureAppEnclaveTables(db);
  return (db.prepare("SELECT * FROM app_enclave_legs WHERE credential_id = ?").get(legId) as AppEnclaveRow | undefined) ?? null;
}

const B64U = z.string().regex(/^[A-Za-z0-9_-]+$/).max(8192);
const Carried = z.object({
  id: z.string(),
  response: z.object({ clientDataJSON: B64U, authenticatorData: B64U }).passthrough(),
  clientExtensionResults: z.object({ [APP_ATTEST_EXTENSION]: z.object({ assertion: B64U }).strict() }).passthrough(),
}).passthrough();

/**
 * Why the app-enclave leg's approval is refused, or null: no App Attest key was attested for this leg, no assertion
 * came, it does not verify over the leg's client data with the attested key and App ID, its counter did not increase
 * (unless `again`: the stored approval sent once more to pay), or it is not the leg's own counter. Never throws.
 */
export function appEnclaveRefusal(db: DB, a: { leg: PqLegRow; pq: unknown; legCounter: number; again: boolean }): string | null {
  const row = appEnclaveOf(db, a.leg.credential_id);
  if (!row) return "this post-quantum key claims to be Purser's iOS app, but no Apple App Attest key was attested for it: refused";
  const p = Carried.safeParse(a.pq);
  if (!p.success) return "the app's signature carries no Apple App Attest assertion (clientExtensionResults.purserAppAttest)";
  try {
    const clientData = Buffer.from(p.data.response.clientDataJSON, "base64url");
    const v = verifyAppAssertion(Buffer.from(p.data.clientExtensionResults[APP_ATTEST_EXTENSION]!.assertion, "base64url"), {
      clientData, publicKeySpki: row.attest_public_key, appId: row.app_id, previousCounter: a.again ? null : a.leg.counter,
    });
    const legCounter = parseAuthenticatorData(Buffer.from(p.data.response.authenticatorData, "base64url")).counter;
    if (v.counter !== legCounter || legCounter !== a.legCounter) return `the App Attest counter (${v.counter}) is not the counter the post-quantum key signed (${legCounter})`;
    return null;
  } catch (e) {
    return `Apple App Attest: ${e instanceof AppAttestError ? e.message : "the assertion cannot be read"}`;
  }
}
