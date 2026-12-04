// The fake bank for the MPC-TLS prototype (docs/security/mpc-tls.md): an HTTPS server in front of the Airwallex fake
// (test/fakes/airwallex.ts), answering GET /api/v1/transfers/<id> with the fake's own transfer as JSON. TLS 1.2 only,
// ECDHE over P-256 with AES-128-GCM: what TLSNotary v0.1.0-beta.1's MPC-TLS can speak. Test world only: a test CA made
// for the run, a token made for the run, no real account, no network beyond 127.0.0.1.

import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { FakeAirwallex } from "../../test/fakes/airwallex.js";

/** The bank's JSON for one transfer: amounts as decimal strings of the fake's integer cents. */
export function transferJson(t: { id: string; requestId: string; status: string; amountCents: number; currency: string; beneficiaryId?: string | null; reference?: string; fee?: { cents: number; currency: string } | null }): string {
  const dec = (c: number) => `${Math.trunc(c / 100)}.${String(c % 100).padStart(2, "0")}`;
  return JSON.stringify({
    id: t.id,
    request_id: t.requestId,
    status: t.status,
    amount: dec(t.amountCents),
    currency: t.currency,
    beneficiary_id: t.beneficiaryId ?? null,
    reference: t.reference ?? null,
    fee: t.fee ? { amount: dec(t.fee.cents), currency: t.fee.currency } : null,
  });
}

/** The IBAN standard's own documentation example (ISO 13616): no one's account. */
const TEST_IBAN = "DE89370400440532013000";

/** One paid EUR 1,850.00 transfer in a fresh fake, as the prototype's demo asks for it. */
export async function seededFake(): Promise<{ fake: FakeAirwallex; transferId: string }> {
  const fake = new FakeAirwallex();
  const ben = await fake.createBeneficiary({ name: "Bergwerk Outdoor GmbH (test)", iban: TEST_IBAN, bic: "PBNKDEFFXXX", currency: "EUR", countryCode: "DE", bankName: "Test Bank", address: { street: "Teststrasse 1", city: "Berlin", postcode: "10115", countryCode: "DE" } });
  const tr = await fake.createTransfer({ requestId: "mpctls-demo-0001", beneficiaryId: ben.id, amountCents: 185_000, currency: "EUR", sourceCurrency: "EUR", reference: "INV-2026-1187", reason: "professional_business_services", approvalSha256: "0".repeat(64) });
  await fake.transitionTransfer(tr.id, "PAID");
  return { fake, transferId: tr.id };
}

/** Starts the fake bank on 127.0.0.1 (an ephemeral port); only `Bearer <token>` is answered. */
export async function startFakeBank(o: { key: string; cert: string; token: string; fake: FakeAirwallex }): Promise<{ server: Server; port: number; requests: string[] }> {
  const requests: string[] = [];
  const server = createServer({ key: o.key, cert: o.cert, minVersion: "TLSv1.2", maxVersion: "TLSv1.2", ciphers: "ECDHE-ECDSA-AES128-GCM-SHA256", ecdhCurve: "prime256v1" }, (req, res) => {
    requests.push(`${req.method} ${req.url}`);
    const send = (code: number, body: string) => { res.writeHead(code, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), Connection: "close" }); res.end(body); };
    if (req.headers.authorization !== `Bearer ${o.token}`) return send(401, JSON.stringify({ code: "unauthorized" }));
    const m = /^\/api\/v1\/transfers\/([A-Za-z0-9_-]{1,64})$/.exec(req.url ?? "");
    const t = m && req.method === "GET" ? o.fake.transfers.find((x) => x.id === m[1]) : undefined;
    if (!t) return send(404, JSON.stringify({ code: "not_found" }));
    send(200, transferJson(t));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return { server, port: (server.address() as AddressInfo).port, requests };
}
