// A participant's side of shared fraud intelligence (docs/security/fraud-intel.md): blinds its identifiers, has them
// evaluated (sealed to the evaluator over X-Wing HPKE), checks the evaluator's VOPRF proof against the key it pinned,
// unblinds, and then either contributes the tags (a confirmed fraud) or looks its own tags up in the shared list (a
// check before a payment). The membership test runs HERE, on the participant's own copy of the list: the store never
// learns what was checked, the evaluator never learns what was evaluated, and the participant learns, for each of its
// own identifiers, only whether another participant reported it, and if so the category and how long ago (a band).
//
// A report is sealed under a key derived from the account's own PRF output: the checker can open only the reports of
// accounts it evaluated itself. What a report says is untrusted text from another company: parsed with zod (invariant 6).

import { z } from "zod";
import { secureRandomBytes } from "../crypto/random.js";
import { aeadOpen, aeadSeal, concatBytes, hkdfExpand, hkdfExtract } from "../crypto/pqenc/hpke.js";
import { prfInput, type Identifier, type IdentifierKind } from "./identifiers.js";
import { FraudIntelError } from "./errors.js";
import { requireSuite } from "./suite.js";
import { b64u, fromB64u, sealRequest, type EvaluatorPublic, type Purpose } from "./transport.js";
import { SnapshotSchema, type Contribution, type Snapshot } from "./store.js";
import { blind, finalize, scalarFromRandom } from "./voprf.js";

/** What a report may say an account was used for. */
export const CATEGORIES = ["invoice_redirect", "fake_supplier", "account_takeover", "mule_account", "other"] as const;
export type Category = (typeof CATEGORIES)[number];
/** How long ago it was reported, never the date. */
export const BANDS = ["under 2 months", "2 to 6 months", "6 to 12 months", "over a year"] as const;
export type Band = (typeof BANDS)[number];

const ReportSchema = z.strictObject({ category: z.enum(CATEGORIES), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });

export interface Match { kind: IdentifierKind; category: Category; band: Band | "unknown" }
export type CheckResult =
  | { status: "match"; matches: Match[] }
  | { status: "no_match" }
  | { status: "unavailable"; code: string; reason: string };

/** How the client reaches the two services, each call made as this tenant's authenticated session. */
export interface Ports {
  evaluate(wire: string): Promise<string>;
  contribute(body: Contribution): Promise<{ added: number; already: number }>;
  snapshot(): Promise<unknown>;
}

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

/** The tag of a PRF output, and the key its report is sealed under: both from HKDF-SHA256 over it, bound to the key id. */
export function tagAndKey(y: Uint8Array, kid: string): { tag: string; key: Uint8Array } {
  const prk = hkdfExtract(enc.encode("purser.fraudintel/tag/v1"), y);
  return { tag: hex(hkdfExpand(prk, enc.encode(`tag\n${kid}`), 32)), key: hkdfExpand(prk, enc.encode(`report\n${kid}`), 32) };
}

export function bandOf(month: string, now: Date): Band {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const ago = (now.getUTCFullYear() - y) * 12 + (now.getUTCMonth() + 1 - m);
  return ago < 2 ? BANDS[0] : ago < 6 ? BANDS[1] : ago < 12 ? BANDS[2] : BANDS[3];
}

export class FraudIntelClient {
  readonly #tenant: string;
  readonly #evaluator: EvaluatorPublic;
  readonly #ports: Ports;
  readonly #now: () => Date;

  constructor(o: { tenant: string; evaluator: EvaluatorPublic; ports: Ports; now?: () => Date }) {
    this.#tenant = o.tenant;
    this.#evaluator = { ...o.evaluator };
    this.#ports = o.ports;
    this.#now = o.now ?? (() => new Date());
  }

  /** The PRF outputs of these identifiers, evaluated obliviously under one binding; the proof is checked first. */
  async #evaluate(purpose: Purpose, binding: string, ids: Identifier[]): Promise<Uint8Array[]> {
    requireSuite();
    const inputs = ids.map(prfInput);
    const blinded = inputs.map((x) => blind(x, scalarFromRandom(secureRandomBytes(64))));
    const req = sealRequest(this.#evaluator, this.#tenant, purpose, { request_id: b64u(secureRandomBytes(18)), binding, elements: blinded.map((b) => b64u(b.blindedElement)) });
    const answer = req.open(await this.#ports.evaluate(req.wire));
    if (!answer.ok) throw new FraudIntelError(answer.code as FraudIntelError["code"], `the evaluator refused: ${answer.reason}`);
    if (answer.evaluated.length !== ids.length) throw new FraudIntelError("verify", "the evaluator answered for other elements than were sent");
    try {
      return finalize(this.#evaluator.oprfPublicKey, inputs, blinded.map((b) => b.blind), blinded.map((b) => b.blindedElement), answer.evaluated.map(fromB64u), fromB64u(answer.proof));
    } catch {
      throw new FraudIntelError("verify", "the evaluator's proof does not verify against the key this participant pinned: refused, nothing is concluded");
    }
  }

  /** Reports confirmed-fraud identifiers, bound to the confirmed case (its terms_sha256). */
  async contribute(caseSha256: string, reports: { id: Identifier; category: Category }[]): Promise<{ added: number; already: number }> {
    if (!reports.length) throw new FraudIntelError("malformed", "nothing to report");
    const category = z.array(z.object({ category: z.enum(CATEGORIES) })).safeParse(reports);
    if (!category.success) throw new FraudIntelError("malformed", `a category is one of ${CATEGORIES.join(", ")}`);
    const ys = await this.#evaluate("contribute", caseSha256, reports.map((r) => r.id));
    const month = this.#now().toISOString().slice(0, 7);
    const entries = ys.map((y, i) => {
      const { tag, key } = tagAndKey(y, this.#evaluator.kid);
      const nonce = secureRandomBytes(12);
      const sealed = aeadSeal(key, nonce, enc.encode(`${tag}\n${this.#evaluator.kid}`), enc.encode(JSON.stringify({ category: reports[i]!.category, month })));
      return { tag, report: b64u(concatBytes(nonce, sealed)) };
    });
    return this.#ports.contribute({ evaluator_kid: this.#evaluator.kid, entries });
  }

  /**
   * Checks a payee's identifiers before a payment, bound to the pending payment's terms_sha256. The list is fetched
   * first: when it is not served (too small), nothing is evaluated and no budget is spent.
   */
  async check(termsSha256: string, ids: Identifier[]): Promise<CheckResult> {
    requireSuite();
    let snap: Snapshot;
    try {
      const p = SnapshotSchema.safeParse(await this.#ports.snapshot());
      if (!p.success) throw new FraudIntelError("malformed", "the shared list is not a snapshot");
      snap = p.data;
    } catch (e) {
      if (e instanceof FraudIntelError && e.code === "list_too_small") return { status: "unavailable", code: e.code, reason: e.message };
      throw e;
    }
    if (snap.evaluator_kid !== this.#evaluator.kid) throw new FraudIntelError("verify", "the shared list is under another evaluator key than the one pinned");
    const ys = await this.#evaluate("check", termsSha256, ids);
    const byTag = new Map(snap.entries.map((e) => [e.tag, e.reports]));
    const matches: Match[] = [];
    ys.forEach((y, i) => {
      const { tag, key } = tagAndKey(y, this.#evaluator.kid);
      for (const r of byTag.get(tag) ?? []) {
        const raw = fromB64u(r);
        const plain = raw.length > 12 ? aeadOpen(key, raw.subarray(0, 12), enc.encode(`${tag}\n${this.#evaluator.kid}`), raw.subarray(12)) : null;
        // A report that does not open, or does not parse, still says another participant reported this account.
        let parsed: z.infer<typeof ReportSchema> | null;
        try { parsed = plain ? ReportSchema.parse(JSON.parse(dec.decode(plain))) : null; } catch { parsed = null; }
        matches.push({ kind: ids[i]!.kind, category: parsed?.category ?? "other", band: parsed ? bandOf(parsed.month, this.#now()) : "unknown" });
      }
    });
    return matches.length ? { status: "match", matches } : { status: "no_match" };
  }
}
