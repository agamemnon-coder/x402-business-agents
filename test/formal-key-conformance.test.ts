// The key lifecycle model and the code cannot drift apart silently (P19-006, docs/evidence/formal-model.md). The vectors
// in formal/vectors/key-recovery.json are what the model's recovery rules (formal/KeyRecoveryGuard.tla, the operators
// formal/PurserKeyRotation.tla runs) decide, as TLC printed them for formal/KeyVectors.tla; npm run formal fails while
// the file differs from TLC's output. Here every vector is replayed against the REAL recovery (src/passkey/pqLegRecovery.ts):
// a ledger with six approval passkeys (two of one name, two of one account, one of another account under a name already
// taken), a recovery requested for one of them, the vector's confirmations signed by the named passkeys in order, then
// usableLegRecovery asked before the cooling-off ends, in the use window and after it, before and after a cancellation.
// Each confirmation must be taken or refused as the model says, and the recovery usable exactly when the model says.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processRegistration, type InboxItem } from "../src/passkey/process.js";
import { cancelLegRecovery, confirmLegRecovery, RECOVERY_COOLING_MS, RECOVERY_USE_MS, requestLegRecovery, usableLegRecovery } from "../src/passkey/pqLegRecovery.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
interface Confirmer { key: string; acct: string; name: string }
interface KeyVector { group: string; view: { seq: Confirmer[]; cancelled: boolean; phase: "cooling" | "use" | "late" }; pass: boolean; refusal: string }
const file = JSON.parse(readFileSync(join(ROOT, "formal/vectors/key-recovery.json"), "utf8")) as { guard_sha256: string; groups: Record<string, { vectors: number; pass: number }>; vectors: KeyVector[] };

const RP = "keymodel.example.workers.dev";
const C = { origin: `https://${RP}`, rpId: RP };
const T = new Date("2026-12-04T10:00:00Z");
const HOUR = 3_600_000;
const AT: Record<KeyVector["view"]["phase"], Date> = {
  cooling: new Date(T.getTime() + RECOVERY_COOLING_MS - HOUR),
  use: new Date(T.getTime() + RECOVERY_COOLING_MS + HOUR),
  late: new Date(T.getTime() + RECOVERY_COOLING_MS + RECOVERY_USE_MS + HOUR),
};
let tickets = 0;
const item = (body: unknown): InboxItem => ({ ticket: `kv-${++tickets}`, kind: "registration", proposal_id: null, body: JSON.stringify(body), received_at: T.toISOString() });

/** A ledger with one approval passkey per distinct confirmer of the vectors, labelled with its name, its account recorded. */
async function ledger(people: Confirmer[]): Promise<{ db: DB; keys: Map<string, { hw: FakeAuthenticator; counter: number }> }> {
  const db = openDb(":memory:");
  db.exec("CREATE TABLE IF NOT EXISTS engine_passkey_people (credential_id TEXT PRIMARY KEY, person TEXT NOT NULL)");
  const keys = new Map<string, { hw: FakeAuthenticator; counter: number }>();
  const named = new Set<string>();
  for (const [i, p] of people.entries()) {
    const hw = new FakeAuthenticator();
    // A second key under a name already enrolled is that person's other key ("max (kMax2)" is max's, as four eyes reads it).
    const label = named.has(p.name) ? `${p.name} (${p.key})` : p.name;
    const { window, code } = openEnrolment(db, i === 0 ? C : named.has(p.name) ? { ...C, extraKey: label } : { ...C, addPerson: p.name }, T);
    named.add(p.name);
    await processRegistration(db, item({ code, credential: hw.register({ challenge: window.challenge, ...C }) }), { label }, T);
    confirmPasskey(db, fingerprintOf(hw.spkiSha256), T);
    if (p.acct !== "none") db.prepare("INSERT INTO engine_passkey_people (credential_id, person) VALUES (?, ?)").run(hw.credentialId, p.acct);
    keys.set(p.key, { hw, counter: 0 });
  }
  return { db, keys };
}

describe("the key model's recovery rules and the real recovery decide alike (formal/vectors/key-recovery.json)", () => {
  it("the vectors file is the model's guard, with both verdicts", () => {
    expect(file.guard_sha256).toBe(createHash("sha256").update(readFileSync(join(ROOT, "formal/KeyRecoveryGuard.tla"))).digest("hex"));
    expect(Object.keys(file.groups)).toEqual(["recovery"]);
    expect(file.vectors).toHaveLength(file.groups.recovery!.vectors);
    expect(file.vectors.length).toBeGreaterThan(300);
    const g = file.groups.recovery!;
    expect(g.pass > 0 && g.pass < g.vectors).toBe(true);
    // Refused confirmations occur (the same key, the same name, the same account, a third after the cooling-off started).
    expect(file.vectors.some((v) => v.refusal.includes("refused"))).toBe(true);
  });

  it(`replays the ${file.vectors.length} recovery vectors against request, confirm, cancel and usableLegRecovery`, async () => {
    const people = new Map<string, Confirmer>();
    for (const v of file.vectors) for (const p of v.view.seq) people.set(p.key, p);
    // The recovered passkey is the first enrolled (the model's "kMax"): every vector names its confirmers among these.
    const order = [...people.values()].sort((a, b) => (a.key === "kMax" ? -1 : b.key === "kMax" ? 1 : a.key < b.key ? -1 : 1));
    const bySeq = new Map<string, KeyVector[]>();
    for (const v of file.vectors) { const k = JSON.stringify(v.view.seq); bySeq.set(k, [...(bySeq.get(k) ?? []), v]); }
    let usable = 0;
    for (const [seqJson, vs] of bySeq) {
      const seq = JSON.parse(seqJson) as Confirmer[];
      const { db, keys } = await ledger(order);
      const partner = keys.get("kMax")!.hw.credentialId;
      const r = requestLegRecovery(db, { partner, by: "max", reason: "the laptop holding the post-quantum key was stolen" }, "human", T);
      const verdicts = seq.map((p) => {
        const k = keys.get(p.key)!;
        try {
          confirmLegRecovery(db, { recoveryId: r.recovery_id, response: k.hw.sign({ challenge: r.challenge, ...C, counter: ++k.counter }) }, "human", T);
          return "ok";
        } catch { return "refused"; }
      }).join(" ");
      const decide = (cancelled: boolean) => {
        for (const v of vs.filter((x) => x.view.cancelled === cancelled)) {
          expect({ seq: seqJson, verdicts }).toEqual({ seq: seqJson, verdicts: v.refusal });
          const got = usableLegRecovery(db, partner, AT[v.view.phase]) !== null;
          expect({ seq: seqJson, cancelled, phase: v.view.phase, usable: got }).toEqual({ seq: seqJson, cancelled, phase: v.view.phase, usable: v.pass });
          if (got) usable++;
        }
      };
      decide(false);
      cancelLegRecovery(db, r.recovery_id, { by: "anna" }, "human", T);
      decide(true);
      db.close();
    }
    expect(usable).toBe(file.groups.recovery!.pass);
  }, 180_000);
});
