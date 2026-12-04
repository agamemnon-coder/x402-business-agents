// The authenticator itself, apart from Chrome (the service worker is its glue; the tests drive it directly):
// which requests it takes, what it shows, how it unlocks, and what it returns. It takes:
//
//   create  only a request that offers ML-DSA-65 (alg -49) AND asks for a Purser post-quantum leg
//           (extensions.purserPqLeg): the leg that signs beside the person's hardware passkey (src/passkey/pqLeg.ts).
//           Every other create falls through to the browser's own WebAuthn, untouched (the hardware passkey);
//   get     only a request whose allowCredentials names one of its own credentials for this origin; anything else
//           falls through. It signs only a challenge it explains from the page's claim (./purser.ts explain).
//
// Both read the page's options only after a strict zod parse (./options.ts): a request it would take that carries
// anything Purser's page does not send is refused, never half read.
//
// The origin is the browser's (MessageSender.origin), never the page's word; it must be one of Purser's own.

import { b64u, hex, sha256, unb64u, wipe } from "./bytes.js";
import { hostAvailable, hostCreate, hostSign, KEY_HOST_AAGUID, type HostTransport } from "./keyHost.js";
import { asksForLeg, CreateOptions, firstIssue, GetOptions, namedIds } from "./options.js";
import { explain, originAllowed, rpIdFor, type Explained } from "./purser.js";
import { createVault, newCredentialId, openSeed, sealSeed, unlockWithPin, unwrapVk, type CredRecord, type Vault } from "./vault.js";
import { assertionInput, chooseAlg, getAssertion, makeCredential, registration, verifies, type MlDsaAlg, type UvMethod } from "./webauthn.js";
import type { Answer, CredentialJSON, WindowView } from "../protocol.js";

export interface Store { load(): Promise<Vault | null>; save(v: Vault): Promise<void> }

export interface Pending {
  rid: string;
  op: "create" | "get";
  /** At a create: the algorithm to make (ML-DSA-87 when offered, else ML-DSA-65). */
  alg: MlDsaAlg;
  origin: string;
  rpId: string;
  challenge: Uint8Array;
  claim: unknown;
  user: { id: Uint8Array; name: string } | null;
  partner: string | null;
  credential: CredRecord | null;
  explained: Explained | null;
  refused: string | null;
}

export type Unlock = { kek: CryptoKey } | { pin: string } | { host: true };

const err = (name: string, message: string): Answer => ({ error: { name, message } });
const notAllowed = (message: string): Answer => err("NotAllowedError", message);

export class Authenticator {
  constructor(private readonly store: Store, private readonly host: HostTransport | null = null) {}

  /**
   * Takes a create, or says to fall through, or refuses it. The options are the page's word: parsed strictly
   * (./options.ts CreateOptions) before anything in them is used; a Purser leg request that does not parse is refused.
   */
  async takeCreate(rid: string, origin: string, raw: unknown): Promise<{ pending: Pending } | { answer: Answer }> {
    if (!originAllowed(origin)) return { answer: { fallthrough: true } };
    const parsed = CreateOptions.safeParse(raw);
    if (!parsed.success) return { answer: asksForLeg(raw) ? err("TypeError", `the page's request is not one Purser sends (${firstIssue(parsed.error)}): nothing is made`) : { fallthrough: true } };
    const o = parsed.data;
    const alg = chooseAlg(o.pubKeyCredParams);
    if (alg === null) return { answer: { fallthrough: true } };
    const rpId = rpIdFor(origin, o.rp.id);
    if (rpId instanceof Error) return { answer: err("SecurityError", rpId.message) };
    let challenge: Uint8Array, userId: Uint8Array;
    try { challenge = unb64u(o.challenge); userId = unb64u(o.user.id); } catch { return { answer: err("TypeError", "the request's challenge or user id is not base64url") }; }
    if (challenge.length < 16 || userId.length < 1 || userId.length > 64) return { answer: err("TypeError", "the request's challenge or user id has the wrong length") };
    const leg = o.extensions.purserPqLeg;
    const vault = await this.store.load();
    const mine = new Set((vault?.credentials ?? []).filter((c) => c.rpId === rpId).map((c) => c.id));
    if ((o.excludeCredentials ?? []).some((c) => mine.has(c.id))) return { answer: err("InvalidStateError", "this browser already holds a post-quantum key for this account") };
    return { pending: { rid, op: "create", alg, origin, rpId, challenge, claim: leg, user: { id: userId, name: o.user.name.slice(0, 120) }, partner: leg.partner_credential_id ?? null, credential: null, explained: null, refused: null } };
  }

  /**
   * Takes a get for one of its own credentials (or falls through); a challenge it cannot explain is refused, said in its
   * window. The options are parsed strictly (./options.ts GetOptions); a request naming one of its credentials that does
   * not parse is refused. The claim is then recomputed into the challenge (./purser.ts explain), here and when signing.
   */
  async takeGet(rid: string, origin: string, raw: unknown): Promise<{ pending: Pending } | { answer: Answer }> {
    if (!originAllowed(origin)) return { answer: { fallthrough: true } };
    const vault = await this.store.load();
    const parsed = GetOptions.safeParse(raw);
    if (!parsed.success) {
      const own = new Set((vault?.credentials ?? []).filter((c) => c.origin === origin).map((c) => c.id));
      return { answer: namedIds(raw).some((id) => own.has(id)) ? notAllowed(`the page's request is not one Purser sends (${firstIssue(parsed.error)}): nothing is signed`) : { fallthrough: true } };
    }
    const o = parsed.data;
    const rpId = rpIdFor(origin, o.rpId);
    if (rpId instanceof Error) return { answer: { fallthrough: true } };
    const allow = new Set(o.allowCredentials.map((c) => c.id));
    const cred = (vault?.credentials ?? []).find((c) => allow.has(c.id) && c.rpId === rpId && c.origin === origin) ?? null;
    if (!cred) return { answer: { fallthrough: true } };
    let challenge: Uint8Array;
    try { challenge = unb64u(o.challenge); } catch { return { answer: err("TypeError", "the challenge is not base64url") }; }
    const claim = o.extensions?.purser ?? null;
    const ex = await explain(challenge, claim, { id: cred.id, spkiSha256: cred.spkiSha256 });
    const pending: Pending = { rid, op: "get", alg: cred.alg, origin, rpId, challenge, claim, user: null, partner: cred.partner, credential: cred, explained: "refused" in ex ? null : ex, refused: "refused" in ex ? ex.refused : null };
    return { pending };
  }

  /** What the window shows; it re-checks the claim against the challenge itself before it offers to sign. */
  async view(p: Pending): Promise<WindowView> {
    const vault = await this.store.load();
    const host = p.op === "create" && this.host ? await hostAvailable(this.host) : null;
    return {
      rid: p.rid, op: p.op, origin: p.origin, rpId: p.rpId, challenge: b64u(p.challenge), claim: p.claim,
      credential: p.credential ? { id: p.credential.id, spkiSha256: p.credential.spkiSha256, backend: p.credential.backend } : null,
      user: p.user?.name ?? null, refused: p.refused,
      vault: { exists: vault !== null, prf: vault?.prf ? { credentialId: vault.prf.credentialId, salt: vault.prf.salt } : null, pin: vault?.pin ? { failures: vault.pin.failures } : null },
      keyHost: p.op === "create" ? (host ? { name: host.name, version: host.version } : null) : (p.credential?.backend === "tpm" ? { name: "Purser PQ key host", version: "" } : null),
    };
  }

  /** First use: sets up the vault (PRF and/or PIN), then does the request. */
  async setup(p: Pending, a: { prf?: { kek: CryptoKey; credentialId: string; salt: string }; pin?: string }): Promise<Answer> {
    const before = await this.store.load();
    if (before && (before.prf || before.pin)) return notAllowed("this authenticator is already set up");
    const { vault, vk } = await createVault(a);
    vault.credentials = before?.credentials ?? [];
    await this.store.save(vault);
    return this.perform(p, vault, vk, a.prf ? "prf" : "pin");
  }

  /** The person approved in the window: unlock (PRF, PIN, or the key host's own PIN), then make or sign. */
  async approve(p: Pending, u: Unlock): Promise<Answer> {
    if (p.refused) return notAllowed(p.refused);
    const vault = await this.store.load();
    const tpm = p.op === "create" ? ("host" in u && this.host !== null) : p.credential?.backend === "tpm";
    if (tpm) {
      if (!this.host) return notAllowed("the PQ key host that holds this key is not installed");
      return this.perform(p, vault, null, "tpm");
    }
    if (!vault) return notAllowed("set up this authenticator first");
    let vk: CryptoKey, uv: UvMethod;
    if ("kek" in u) {
      if (!vault.prf) return notAllowed("no platform passkey is set up to unlock this authenticator");
      const k = await unwrapVk(vault.prf.vk, u.kek);
      if (!k) return notAllowed("this platform passkey does not unlock this authenticator");
      vk = k;
      uv = "prf";
    } else if ("pin" in u) {
      const r = await unlockWithPin(vault, u.pin, (v) => this.store.save(v));
      if ("error" in r) return notAllowed(r.error);
      vk = r.vk;
      uv = "pin";
    } else return notAllowed("unlock with your platform passkey or PIN");
    return this.perform(p, vault, vk, uv);
  }

  private async perform(p: Pending, vault: Vault | null, vk: CryptoKey | null, uv: UvMethod): Promise<Answer> {
    if (p.op === "create") return this.create(p, vault, vk, uv);
    return this.sign(p, vault, vk, uv);
  }

  private async create(p: Pending, vault: Vault | null, vk: CryptoKey | null, uv: UvMethod): Promise<Answer> {
    let made, record: CredRecord;
    if (uv === "tpm") {
      const k = await hostCreate(this.host!, { rpId: p.rpId, userHandle: p.user!.id, alg: p.alg });
      made = await registration({ alg: p.alg, publicKey: k.publicKey, credentialId: k.credentialId, rpId: p.rpId, origin: p.origin, challenge: p.challenge, uv, aaguid: KEY_HOST_AAGUID });
      record = this.record(p, made, "tpm", null);
    } else {
      const seed = crypto.getRandomValues(new Uint8Array(32));
      try {
        const id = newCredentialId();
        made = await makeCredential({ alg: p.alg, seed, credentialId: id, rpId: p.rpId, origin: p.origin, challenge: p.challenge, uv });
        record = this.record(p, made, "software", await sealSeed(vk!, seed, b64u(id), p.rpId));
      } finally {
        wipe(seed);
      }
    }
    record.spkiSha256 = hex(await sha256(made.spki));
    const v = vault ?? { v: 1 as const, prf: null, pin: null, credentials: [] };
    v.credentials.push(record);
    await this.store.save(v);
    const credential: CredentialJSON = {
      id: record.id, rawId: record.id, type: "public-key", authenticatorAttachment: "platform", clientExtensionResults: {},
      response: { clientDataJSON: b64u(made.clientDataJSON), attestationObject: b64u(made.attestationObject), authenticatorData: b64u(made.authenticatorData), publicKey: b64u(made.spki), publicKeyAlgorithm: made.alg, transports: ["internal"] },
    };
    return { credential };
  }

  private record(p: Pending, made: { credentialId: Uint8Array; publicKey: Uint8Array }, backend: "software" | "tpm", seed: CredRecord["seed"]): CredRecord {
    return { id: b64u(made.credentialId), rpId: p.rpId, origin: p.origin, user: p.user?.name ?? "", alg: p.alg, publicKey: b64u(made.publicKey), spkiSha256: "", backend, seed, signCount: 0, createdAt: new Date().toISOString(), partner: p.partner };
  }

  private async sign(p: Pending, vault: Vault | null, vk: CryptoKey | null, uv: UvMethod): Promise<Answer> {
    const rec = vault?.credentials.find((c) => c.id === p.credential!.id) ?? (uv === "tpm" ? p.credential : null);
    if (!rec) return notAllowed("this key is no longer here");
    // Checked once more at the moment of signing: the challenge is what the window showed.
    const ex = await explain(p.challenge, p.claim, { id: rec.id, spkiSha256: rec.spkiSha256 });
    if ("refused" in ex || !p.explained || ex.sha256 !== p.explained.sha256) return notAllowed("refused" in ex ? ex.refused : "the request changed while it was shown");
    const signCount = rec.signCount + 1;
    let out: { authenticatorData: Uint8Array; clientDataJSON: Uint8Array; signature: Uint8Array };
    if (uv === "tpm") {
      const input = await assertionInput({ rpId: p.rpId, origin: p.origin, challenge: p.challenge, signCount, uv });
      const signature = await hostSign(this.host!, { alg: rec.alg, rpId: p.rpId, credentialId: unb64u(rec.id), authenticatorData: input.authenticatorData, clientDataJSON: input.clientDataJSON });
      // The host's signature is checked here before it leaves: a host that signs something else is caught at once.
      if (!verifies(rec.alg, signature, input.message, unb64u(rec.publicKey))) return notAllowed("the PQ key host's signature does not verify with this credential's key");
      out = { authenticatorData: input.authenticatorData, clientDataJSON: input.clientDataJSON, signature };
    } else {
      if (!rec.seed) return notAllowed("this key's seed is not here");
      const seed = await openSeed(vk!, rec.seed, rec.id, rec.rpId);
      try { out = await getAssertion({ alg: rec.alg, seed, rpId: p.rpId, origin: p.origin, challenge: p.challenge, signCount, uv }); } finally { wipe(seed); }
    }
    rec.signCount = signCount;
    if (vault) await this.store.save(vault);
    const credential: CredentialJSON = {
      id: rec.id, rawId: rec.id, type: "public-key", authenticatorAttachment: "platform", clientExtensionResults: {},
      response: { clientDataJSON: b64u(out.clientDataJSON), authenticatorData: b64u(out.authenticatorData), signature: b64u(out.signature), userHandle: null },
    };
    return { credential };
  }
}

/** The PRF salt for a new vault passkey, and the label a page shows. */
export const newPrfSalt = (): string => b64u(crypto.getRandomValues(new Uint8Array(32)));
export const PRF_RP_NAME = "Purser PQ Authenticator";
