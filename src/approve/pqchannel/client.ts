// The app's side of the post-quantum approval channel, in TypeScript (src/approve/pqchannel/ratchet.ts): the reference
// the iOS app follows, and what the tests drive. It opens the channel to Purser's channel key (pinned in the app: its
// id is the first 16 bytes of SHA-256 of the key, ratchet.ts keyIdOf), receives approval requests, recomputes each
// one's terms hash before anything is shown or signed, and sends approvals and declines back. It signs nothing itself:
// the leg (the Secure Enclave's ML-DSA key) and the passkey sign, over the challenge of the terms it shows.

import { termsHash, type Terms } from "../../lib/terms.js";
import { ApprovalRequest, decodePayload, encodePayload, type Hello } from "./messages.js";
import { ChannelError, initiate, open, seal, stateFromJson, stateToJson, type ChannelState } from "./ratchet.js";

export class PqChannelClient {
  private constructor(private state: ChannelState) {}

  /**
   * Opens a channel for the leg `leg` to Purser's channel key; `signHello` is the leg's signature over the challenge
   * it is given (a WebAuthn-shaped assertion, as for an approval). Returns the client and the opening message to send.
   */
  static open(serverPublicKey: Uint8Array, leg: string, signHello: (challenge: string) => Record<string, unknown>, o: { rekeyEvery?: number } = {}): { client: PqChannelClient; wire: string } {
    const r = initiate(serverPublicKey, leg, (challenge) => encodePayload({ kind: "hello", leg, signature: signHello(challenge) } satisfies Hello), o);
    return { client: new PqChannelClient(r.state), wire: r.wire };
  }

  static fromState(json: string): PqChannelClient {
    return new PqChannelClient(stateFromJson(json));
  }

  /** The state to keep between launches (it holds secret keys: the iOS app keeps it in the keychain, this device only). */
  exportState(): string {
    return stateToJson(this.state);
  }

  get sid(): string { return this.state.sid; }

  /**
   * Opens Purser's next message: an approval request whose terms hash to its terms_sha256 (recomputed here), or a
   * refusal. The channel moves on once the message opens, whatever it says.
   */
  receive(wire: string): ApprovalRequest {
    const r = open(this.state, wire);
    this.state = r.state;
    const req = decodePayload(ApprovalRequest, r.plaintext);
    if (!req) throw new ChannelError("malformed", "Purser's message is not an approval request");
    if (termsHash(req.terms as Terms) !== req.terms_sha256) throw new ChannelError("malformed", "the request's terms do not hash to its terms_sha256: nothing is shown or signed");
    return req;
  }

  /** Sends the approval of `req`: the leg's signature (and the passkey's, when it is on this phone) over its terms. */
  approve(req: ApprovalRequest, pq: Record<string, unknown>, passkey?: Record<string, unknown>): string {
    return this.send({ kind: "approval", proposal_id: req.proposal_id, terms_sha256: req.terms_sha256, pq, ...(passkey ? { passkey } : {}) });
  }

  decline(req: ApprovalRequest): string {
    return this.send({ kind: "decline", proposal_id: req.proposal_id, terms_sha256: req.terms_sha256 });
  }

  private send(payload: unknown): string {
    const r = seal(this.state, encodePayload(payload));
    this.state = r.state;
    return r.wire;
  }
}
