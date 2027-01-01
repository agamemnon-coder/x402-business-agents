// Who sent an inbound invoice e-mail (security review item 6, 30 Nov). Cloudflare Email Routing checks SPF, DKIM and
// DMARC on arrival and writes its results into the message it hands the Worker, as an ARC set (ARC-Authentication-
// Results, authserv-id mx.cloudflare.net). The reading is one implementation for the Worker and the runner's intake:
// src/lib/mailAuth.ts (only a trusted server's result counts; the verdict holds an invoice for a person, never pays one).
export { HANDED_ON, envelopeShown, fromAddressOf, headersOf, ownedDomain, senderAddressOf, senderAuthOf, senderAuthWords, TRUSTED_AUTHSERV } from "../../src/lib/mailAuth.js";
export type { SenderAuth } from "../../src/lib/mailAuth.js";
