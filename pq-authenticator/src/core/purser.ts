// What the Purser PQ Authenticator agrees to sign, and for whom. It works for Purser's own origins only (ALLOWED), and
// it signs only a challenge it can explain from what it shows the person in its own window:
//
//   approve  SHA-256("purser/approve/v1" ‖ SHA-256(canonical terms)): a payment (or any decision) whose terms it shows,
//            every member of them, or refuses by name;
//   bind     the same tag over pqBindHash(passkey id, this key's id, SHA-256 of this key's SPKI): binding it to the person's
//            hardware passkey at enrolment (src/passkey/pqLeg.ts on the server computes the same);
//   vouch    the same over another new key's bind hash: this key vouches for a new post-quantum key;
//   revoke   the same over pqRevokeHash(this key's id): removing this key.
//
// The page passes what it claims in the WebAuthn options (extensions.purser); nothing is taken on its word: each claim is
// hashed here and must give exactly the challenge, or nothing is signed. The terms are canonical JSON (RFC 8785 for JSON
// without numbers, as Purser's terms are: money is a decimal string), the same as src/approve/client.ts canonicalize.

import { concat, equal, fromHex, sha256, sha256Hex, utf8 } from "./bytes.js";

/** Purser's own origins: the hands-on demo and the site. Never any other site. */
export const ALLOWED_ORIGINS = ["https://purser-try.max-31b.workers.dev", "https://kit11.max-31b.workers.dev"] as const;

/** Set by the build (esbuild define, ../../build.mjs): true only in a dev build (`npm run build:dev`). */
declare const __PURSER_DEV_BUILD__: boolean | undefined;
/**
 * Whether this is a dev build: only then is http://localhost (any port) a Purser origin, for local tests. A release
 * build (`npm run build`, what is packed and force-installed) refuses localhost, and so does this code run unbuilt.
 */
export const DEV_BUILD: boolean = typeof __PURSER_DEV_BUILD__ === "boolean" && __PURSER_DEV_BUILD__;

export function originAllowed(origin: unknown): origin is string {
  if (typeof origin !== "string") return false;
  return (ALLOWED_ORIGINS as readonly string[]).includes(origin) || (DEV_BUILD && /^http:\/\/localhost(?::\d{1,5})?$/.test(origin));
}

/** The RP ID for this origin: its host, the only one Purser uses (workers.dev is a public suffix). Anything else: an Error. */
export function rpIdFor(origin: string, asked: unknown): string | Error {
  const host = new URL(origin).hostname;
  if (asked === undefined || asked === null || asked === host) return host;
  return new Error(`the page asked for the relying party "${String(asked)}", which is not ${host}`);
}

export const APPROVE_TAG = "purser/approve/v1";

/** RFC 8785 canonical JSON for values without numbers: keys sorted by UTF-16 code units, no whitespace. */
export function canonical(v: unknown): string {
  if (v === null || typeof v === "boolean" || typeof v === "string") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  throw new Error("the terms carry a number or another type Purser's terms never have");
}

export const termsSha256 = (terms: unknown): Promise<string> => sha256Hex(canonical(terms));

/** The challenge of a decision over a hash: SHA-256 of the tag's bytes, then the hash's 32 bytes. */
export async function taggedChallenge(hashHex: string): Promise<Uint8Array> {
  return sha256(concat(utf8(APPROVE_TAG), fromHex(hashHex)));
}

export const pqBindHash = (partner: string, pq: string, pqSpkiSha256: string): Promise<string> => sha256Hex(`purser.pq-leg.bind/v1\n${partner}\n${pq}\n${pqSpkiSha256}`);
export const pqRevokeHash = (pq: string): Promise<string> => sha256Hex(`purser.pq-leg.revoke/v1\n${pq}`);

/** What the approval window shows, and the hash the challenge was found to stand for. */
export type Explained =
  | { kind: "approve"; sha256: string; terms: Record<string, unknown>; canonical: string; rows: [string, string][]; title: string; headline: { payee: string; amount: string } | null }
  | { kind: "bind"; sha256: string; partner: string; pq: string; spki: string; rows: [string, string][] }
  | { kind: "vouch"; sha256: string; partner: string; pq: string; spki: string; rows: [string, string][] }
  | { kind: "revoke"; sha256: string; pq: string; rows: [string, string][] };

const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= 400 ? v : null);
const HEX64 = /^[0-9a-f]{64}$/;
const ID = /^[A-Za-z0-9_-]{8,400}$/;

/** The kinds that pay somebody: only these are called a payment. Any other kind, known here or not, is a request. */
export const PAYMENT_KINDS: ReadonlySet<string> = new Set(["invoice_payment", "supplier_payment", "bank_file_payment", "payment_batch", "refund_batch"]);

/** The facts the window names in plain words, each from the first of these members that the terms have. */
const FACTS = { what: ["kind"], payee: ["beneficiary_name", "vendor", "payee", "counterparty"], amount: ["amount", "total"], currency: ["currency"], invoice: ["invoice_no"], account: ["iban_last4"], bic: ["bic"], proposal: ["proposal_id"], expires: ["expires_at"] } as const;
const FACT_PATHS: ReadonlySet<string> = new Set(Object.values(FACTS).flat().map((k) => `terms.${k}`));
/** The longest fact and member's name this window shows; a longer one is refused, never cut, and never skipped for another member. */
const MAX_FACT = 400;
/** The longest other value: it wraps in the list. A task mandate is one text with up to 50 payees (src/policy/taskMandateCore.ts), 13,000 characters at most. */
const MAX_SHOWN = 20_000;
/**
 * Control, format (bidi, zero-width), private-use and line-separator characters, and those that draw nothing (Unicode's
 * default ignorables: fillers, joiners, variation selectors; and the blank braille cell): a person cannot see them, or sees another order.
 */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u;
const unshown = (text: string, max: number): string | null => (UNSEEN.test(text) ? "a control or invisible character" : text.length > max ? `longer than ${max} characters` : null);

/**
 * Every value in the terms by its path, in canonical order: terms.a, terms.b[0].c, terms["odd name"]; an empty list or
 * object is a value. Refused by name: a value, or a member's name, that the window cannot show in full.
 */
function valuesOf(v: unknown, path: string): [string, unknown][] {
  if (v !== null && typeof v === "object") {
    const at: [string, unknown][] = Array.isArray(v) ? v.map((x, i) => [`${path}[${i}]`, x]) : Object.keys(v).sort().map((k) => {
      const why = unshown(k, MAX_FACT);
      if (why) throw new Error(`this window cannot show the name of a member of ${path} in full (${why}): nothing is signed`);
      return [/^[A-Za-z0-9_-]+$/.test(k) ? `${path}.${k}` : `${path}[${JSON.stringify(k)}]`, (v as Record<string, unknown>)[k]];
    });
    if (at.length) return at.flatMap(([p, x]) => valuesOf(x, p));
  }
  const why = typeof v === "string" ? unshown(v, FACT_PATHS.has(path) ? MAX_FACT : MAX_SHOWN) : null;
  if (why) throw new Error(`this window cannot show ${path} in full (${why}): nothing is signed`);
  return [[path, v]];
}

/**
 * What the window shows of the terms: the facts a person checks first, under plain names, then every other member by its
 * path with its canonical value, so nothing that is signed is left out. Throws, naming the member, when one cannot be
 * shown in full. A payment's headline is its payee and amount; any other kind has none.
 */
export function rowsOf(terms: Record<string, unknown>): { rows: [string, string][]; title: string; headline: { payee: string; amount: string } | null } {
  const all = valuesOf(terms, "terms");
  const first = (keys: readonly string[]) => keys.find((k) => Object.hasOwn(terms, k) && str(terms[k]) !== null);
  const text = (k: string | undefined) => (k === undefined ? null : str(terms[k]));
  const payee = first(FACTS.payee), amount = first(FACTS.amount);
  const currency = amount === undefined ? undefined : first(FACTS.currency);
  const money = amount === undefined ? null : [text(amount), text(currency)].filter(Boolean).join(" ");
  const named: [string, string | undefined][] = [["What", first(FACTS.what)], ["Payee", payee], ["Amount", amount], ["Invoice", first(FACTS.invoice)], ["Account ends", first(FACTS.account)], ["BIC", first(FACTS.bic)], ["Proposal", first(FACTS.proposal)], ["Expires", first(FACTS.expires)]];
  const rows = named.flatMap(([label, k]): [string, string][] => (k === undefined ? [] : [[label, k === amount ? money! : text(k)!]]));
  const shown = new Set([...named.map(([, k]) => k), currency].filter((k) => k !== undefined).map((k) => `terms.${k}`));
  for (const [path, v] of all) if (!shown.has(path)) rows.push([path, canonical(v)]);
  if (!PAYMENT_KINDS.has(String(terms.kind))) return { rows, title: "Approve this request?", headline: null };
  return { rows, title: "Approve this payment?", headline: { payee: text(payee) ?? "(the payee is in the list below)", amount: money ?? "(the amount is in the list below)" } };
}

/**
 * The challenge explained from the page's claim, for this credential (its id and SPKI hash), or why not. Only an
 * explanation whose hash gives exactly `challenge` is returned; the window shows it and signs nothing else.
 */
export async function explain(challenge: Uint8Array, claim: unknown, own: { id: string; spkiSha256: string }): Promise<Explained | { refused: string }> {
  const c = claim && typeof claim === "object" ? (claim as Record<string, unknown>) : {};
  const matches = async (hash: string) => equal(await taggedChallenge(hash), challenge);
  if (c.terms !== undefined) {
    const terms = c.terms;
    if (!terms || typeof terms !== "object" || Array.isArray(terms)) return { refused: "the page sent terms that are not a JSON object" };
    let text: string;
    try { text = canonical(terms); } catch (e) { return { refused: (e as Error).message }; }
    const hash = await sha256Hex(text);
    if (!(await matches(hash))) return { refused: "the challenge the page asked to sign is not the one of the terms shown here: nothing is signed" };
    let shown: ReturnType<typeof rowsOf>;
    try { shown = rowsOf(terms as Record<string, unknown>); } catch (e) { return { refused: (e as Error).message }; }
    return { kind: "approve", sha256: hash, terms: terms as Record<string, unknown>, canonical: text, ...shown, rows: [...shown.rows, ["Terms SHA-256", hash]] };
  }
  for (const kind of ["bind", "vouch"] as const) {
    if (c[kind] === undefined) continue;
    const b = (c[kind] && typeof c[kind] === "object" ? c[kind] : {}) as Record<string, unknown>;
    const partner = str(b.partner_credential_id), pq = str(b.pq_credential_id), spki = str(b.pq_spki_sha256);
    if (!partner || !ID.test(partner) || !pq || !ID.test(pq) || !spki || !HEX64.test(spki)) return { refused: `the page's ${kind} claim is not well formed` };
    if (kind === "bind" && (pq !== own.id || spki !== own.spkiSha256)) return { refused: "the page asked this key to bind a different key: nothing is signed" };
    if (kind === "vouch" && pq === own.id) return { refused: "a key does not vouch for itself" };
    const hash = await pqBindHash(partner, pq, spki);
    if (!(await matches(hash))) return { refused: `the challenge is not the ${kind} of the keys shown here: nothing is signed` };
    const rows: [string, string][] = kind === "bind"
      ? [["What", "Bind this post-quantum key to your passkey"], ["Your passkey", partner], ["This key", pq], ["This key's SPKI SHA-256", spki]]
      : [["What", "Vouch for a NEW post-quantum key"], ["Its passkey", partner], ["New key", pq], ["New key's SPKI SHA-256", spki]];
    return { kind, sha256: hash, partner, pq, spki, rows };
  }
  if (c.revoke !== undefined) {
    const r = (c.revoke && typeof c.revoke === "object" ? c.revoke : {}) as Record<string, unknown>;
    if (r.pq_credential_id !== own.id) return { refused: "the page asked to remove a different key" };
    const hash = await pqRevokeHash(own.id);
    if (!(await matches(hash))) return { refused: "the challenge is not the removal of this key: nothing is signed" };
    return { kind: "revoke", sha256: hash, pq: own.id, rows: [["What", "REMOVE this post-quantum key"], ["This key", own.id]] };
  }
  return { refused: "this authenticator signs only what it can show you (Purser payment terms, a key binding or a removal), and the page explained nothing: nothing is signed" };
}
