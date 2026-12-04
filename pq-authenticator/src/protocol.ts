// What travels between the page's wrapper (MAIN world), the relay (isolated world), the service worker and the approval
// window. Everything from the page is untrusted: the service worker reads the tab's origin from the browser
// (MessageSender.origin), never from a message, and checks every field it uses.

/** WebAuthn options as the wrapper sends them: every buffer as base64url. */
export interface OptionsJSON {
  challenge: string;
  rp?: { id?: string; name?: string };
  rpId?: string;
  user?: { id: string; name: string; displayName: string };
  pubKeyCredParams?: { type: string; alg: number }[];
  excludeCredentials?: { type: string; id: string }[];
  allowCredentials?: { type: string; id: string }[];
  extensions?: { purser?: unknown; purserPqLeg?: unknown };
}

export type PageRequest = { kind: "pq/create" | "pq/get"; rid: string; options: OptionsJSON } | { kind: "pq/abort"; rid: string };

export type CredentialJSON = {
  id: string; rawId: string; type: "public-key"; authenticatorAttachment: "platform"; clientExtensionResults: Record<string, never>;
  response: { clientDataJSON: string; attestationObject?: string; authenticatorData: string; publicKey?: string; publicKeyAlgorithm?: number; transports?: string[]; signature?: string; userHandle?: null };
};

export type Answer = { fallthrough: true } | { credential: CredentialJSON } | { error: { name: string; message: string } };

/** What the approval window is shown (from the service worker), and re-checks itself before it offers to sign. */
export interface WindowView {
  rid: string;
  op: "create" | "get";
  origin: string;
  rpId: string;
  challenge: string;
  claim: unknown;
  credential: { id: string; spkiSha256: string; backend: "software" | "tpm" } | null;
  user: string | null;
  refused: string | null;
  vault: { exists: boolean; prf: { credentialId: string; salt: string } | null; pin: { failures: number } | null };
  /** The native PQ key host (TPM-sealed keys), when one answers: a new key is made there, and its PIN unlocks it. */
  keyHost: { name: string; version: string } | null;
}

export const MESSAGE_TAG = "purser-pq/v1";
