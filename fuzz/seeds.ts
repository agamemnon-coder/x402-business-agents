// Writes the fuzz targets' seed inputs into fuzz/corpus/<target>/ from the repository's own fixtures and a software
// passkey (src/redteam/authenticator.ts), so the fuzzer starts from inputs that pass the first checks: real canonical
// terms, real invoices, a real registration and assertion, small PDFs with Flate, ASCIIHex and ASCII85 streams.
// Deterministic apart from the passkey's fresh key. Run again only to change the seeds:
//   npx tsx fuzz/seeds.ts
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { canonicalize } from "../src/approve/client.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const SEP = Buffer.from([0xff, 0x00]);
const write = (target: string, name: string, data: Buffer | string) => {
  const dir = join(here, "corpus", target);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), data);
};
for (const t of ["approval-terms", "invoice-text", "jcs-canonical", "pdf-budget", "webauthn-runner", "webauthn-worker"]) rmSync(join(here, "corpus", t), { recursive: true, force: true });

// approval-terms: the committed proposals' terms in canonical form.
const proposals = (JSON.parse(readFileSync(join(root, "test/fixtures/proposals.json"), "utf8")) as { proposals: { proposal_id: string; terms: unknown }[] }).proposals;
for (const p of proposals) write("approval-terms", `${p.proposal_id}.json`, canonicalize(p.terms));

// jcs-canonical: the same terms, and values where encoders most often part: keys that sort differently by UTF-16 code
// units than by code points, escapes, numbers in their shortest form, nesting and an empty key.
for (const p of proposals.slice(0, 3)) write("jcs-canonical", `${p.proposal_id}.json`, JSON.stringify(p.terms, null, 1));
write("jcs-canonical", "utf16-keys.json", JSON.stringify({ "\uffff": 1, "\ud83d\ude00": 2, "\u00e9": 3, e: 4, "": 5 }));
write("jcs-canonical", "escapes.json", '{"a":"\\u0000\\u001f\\"\\\\\\/\\u2028\\ud800","b":[true,false,null]}');
write("jcs-canonical", "numbers.json", "[0,-0,1e21,1e-7,0.1,123456789012345680000,5e-324,-1.5]");
write("jcs-canonical", "nested.json", JSON.stringify({ z: { y: [{ x: {} }, []] }, a: "1250.00" }));

// invoice-text: the committed invoices.
for (const f of readdirSync(join(root, "fixtures")).filter((f) => f.endsWith(".txt"))) write("invoice-text", f, readFileSync(join(root, "fixtures", f)));

// pdf-budget: one stream per filter chain the pre-check follows.
const pdf = (dict: string, body: Buffer) => Buffer.concat([Buffer.from(`%PDF-1.7\n1 0 obj\n<< ${dict} /Length ${body.length} >>\nstream\n`, "latin1"), body, Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1")]);
const text = Buffer.from("BT /F1 12 Tf 72 712 Td (Total due EUR 1,850.00) Tj ET");
write("pdf-budget", "flate.pdf", pdf("/Filter /FlateDecode", deflateSync(text)));
write("pdf-budget", "hex-flate.pdf", pdf("/Filter [/ASCIIHexDecode /FlateDecode]", Buffer.from(`${deflateSync(text).toString("hex")}>`)));
write("pdf-budget", "a85.pdf", pdf("/Filter /ASCII85Decode", Buffer.from("<~87cURD]i,\"Ebo80~>")));
write("pdf-budget", "flate-flate.pdf", pdf("/Filter /FlateDecode", deflateSync(deflateSync(text))));

// webauthn-*: a real registration and a real assertion from a software passkey, for this window and origin.
const RP = "kit11.max-31b.workers.dev";
const ORIGIN = `https://${RP}`;
const a = new FakeAuthenticator();
const reg = a.register({ challenge: "Y2hhbGxlbmdlLWZvci1mdXp6aW5nLTMyLWJ5dGVzISE", origin: ORIGIN, rpId: RP });
const b = (s: string) => Buffer.from(s, "base64url");
write("webauthn-runner", "registration", Buffer.concat([Buffer.from([0]), SEP, b(reg.response.clientDataJSON), SEP, b(reg.response.attestationObject)]));
const sig = a.sign({ challenge: "Y2hhbGxlbmdl", origin: ORIGIN, rpId: RP, counter: 1 });
write("webauthn-runner", "assertion", Buffer.concat([Buffer.from([1]), SEP, b(sig.response.clientDataJSON), SEP, b(sig.response.authenticatorData), SEP, b(sig.response.signature)]));
// The passkey's public key as COSE (kty 2, alg -7, crv 1, x, y), as a registration carries it.
const cose = Buffer.concat([Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]), b(a.publicJwk.x), Buffer.from([0x22, 0x58, 0x20]), b(a.publicJwk.y)]);
write("webauthn-runner", "cose", Buffer.concat([Buffer.from([2]), SEP, cose]));
write("webauthn-worker", "assertion", Buffer.concat([b(sig.response.authenticatorData), SEP, b(sig.response.clientDataJSON), SEP, b(sig.response.signature), SEP, Buffer.from([0])]));
console.log("seeds written to fuzz/corpus/");
