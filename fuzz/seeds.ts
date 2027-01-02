// Writes the fuzz targets' seed inputs into fuzz/corpus/<target>/ from the repository's own fixtures and a software
// passkey (src/redteam/authenticator.ts), so the fuzzer starts from inputs that pass the first checks: real canonical
// terms, real invoices, a real registration and assertion, small PDFs with Flate, ASCIIHex and ASCII85 streams.
// Deterministic apart from the passkey's fresh key. Run again only to change the seeds:
//   npx tsx fuzz/seeds.ts              every target below
//   npx tsx fuzz/seeds.ts <name>...    only these
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { canonicalize } from "../src/approve/client.js";
import { EV } from "../src/attest/eventLog.js";
import { TPM_ALG } from "../src/attest/tpm2.js";
import { lmsSignatureBytes } from "../src/crypto/lms/hss.js";
import { sealWithLocalKey } from "../src/crypto/pqenc/envelope.js";
import { ed25519FromSeed, signTapCheckout } from "../src/visa/tapSig.js";
import { SKILL_LIST } from "../cloud/src/a2aSkills.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const SEP = Buffer.from([0xff, 0x00]);
const wanted = process.argv.slice(2);
const make = (target: string) => !wanted.length || wanted.includes(target);
const write = (target: string, name: string, data: Uint8Array | string) => {
  if (!make(target)) return;
  const dir = join(here, "corpus", target);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), data);
};
for (const t of ["agent-messages", "approval-terms", "bill-files", "device-evidence", "forwarded-mail", "invoice-text", "jcs-canonical", "outside-answers", "pdf-budget", "sanctions-lists", "webauthn-runner", "webauthn-worker"]) if (make(t)) rmSync(join(here, "corpus", t), { recursive: true, force: true });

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

// bill-files: one file of each kind, with the byte that picks its reader before it.
const b64 = (x: string) => Buffer.from(x, "base64");
const pick = (n: number, b: Uint8Array | string) => Buffer.concat([Buffer.from([n]), Buffer.from(b as Uint8Array)]);
const file = (path: string) => readFileSync(join(root, path));
const attached = (type: string, name: string, body: string) => ["--b42", `Content-Type: ${type}; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`, "Content-Transfer-Encoding: base64", "", Buffer.from(body).toString("base64")].join("\r\n");
write("bill-files", "mail", pick(0, ["From: Accounts <accounts@supplier.example>", "To: payables@northwind.example", "Subject: =?utf-8?B?SW52b2ljZSDigqw=?=", "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="b42"', "",
  "--b42", "Content-Type: text/html; charset=iso-8859-1", "Content-Transfer-Encoding: quoted-printable", "", "<p>Please pay =E9=E9n invoice</p>", attached("application/pdf", "invoice.pdf", "%PDF-1.4\n%%EOF"), attached("application/xml", "invoice.xml", "<Invoice/>"), "--b42--", ""].join("\r\n")));
write("bill-files", "ubl", pick(1, file("fixtures/peppol/handcrafted-bergtex-invoice.xml")));
write("bill-files", "ubl-credit-note", pick(1, file("fixtures/peppol/handcrafted-bergtex-credit-note.xml")));
write("bill-files", "ubl-xxe", pick(1, file("fixtures/peppol/handcrafted-xxe.xml")));
write("bill-files", "ksef", pick(1, file("fixtures/ksef/handcrafted-fa2-invoice.xml")));
const filled: Record<string, string> = { ACCOUNT: "NL91ABNA0417164300", CCY: "EUR", AMOUNT: "1850.00", STATUS: "BOOK", DAY: "2026-11-10", MSG_ID: "M-1", REF: "R-1", E2E: "PURSER-1", CREDITOR_IBAN: "DE89370400440532013000" };
for (const n of ["debit", "return", "xxe"]) write("bill-files", `statement-${n}`, pick(2, file(`test/fixtures/camt053/statement-${n}.xml`).toString("utf8").replace(/\{\{([A-Z0-9_]+)\}\}/g, (_, k: string) => filled[k] ?? "1")));
write("bill-files", "past-payments", pick(3, file("docs/shadow/sample-paid-invoices.csv").toString("utf8").split("\n").slice(0, 8).join("\n")));
write("bill-files", "orders", pick(4, 'po,vendor,currency,amount,received\nPO-1,"Bergtex, GmbH",EUR,1850.00,2026-11-02\nPO-2,"a ""b"" c",EUR,"1,00",\n'));

// device-evidence: the recorded quotes and reports the tests verify, a boot log and an envelope made here.
write("device-evidence", "tpm-public", pick(0, file("test/fixtures/tpm2/ak.pub")));
write("device-evidence", "tpm-attest", pick(0, file("test/fixtures/tpm2/attest.bin")));
write("device-evidence", "tpm-signature", pick(0, file("test/fixtures/tpm2/sig.bin")));
write("device-evidence", "tdx-quote", pick(1, file("test/fixtures/tdx/go-tdx-guest-spr-e4-quote.dat").subarray(0, 4935))); // the file has 39 bytes behind the quote
write("device-evidence", "snp-report", pick(2, file("test/fixtures/sev-snp/virtee-milan-report.bin")));
write("device-evidence", "snp-certificate", pick(4, file("test/fixtures/sev-snp/virtee-milan-vcek.der")));
write("device-evidence", "snp-revocations", pick(4, file("test/fixtures/sev-snp/milan-vcek-crl.der")));
const u32 = (n: number) => { const x = Buffer.alloc(4); x.writeUInt32LE(n); return x; }, u16 = (n: number) => { const x = Buffer.alloc(2); x.writeUInt16LE(n); return x; };
const spec = Buffer.concat([Buffer.from("Spec ID Event03\0", "latin1"), u32(0), Buffer.from([0, 2, 0, 2]), u32(1), u16(TPM_ALG.SHA256), u16(32), Buffer.from([0])]);
const event = (pcr: number, type: number, d: string) => Buffer.concat([u32(pcr), u32(type), u32(1), u16(TPM_ALG.SHA256), createHash("sha256").update(d).digest(), u32(d.length), Buffer.from(d)]);
write("device-evidence", "boot-log", pick(3, Buffer.concat([u32(0), u32(EV.NO_ACTION), Buffer.alloc(20), u32(spec.length), spec, event(7, EV.EFI_VARIABLE_DRIVER_CONFIG, "SecureBoot=1"), event(4, EV.EFI_BOOT_SERVICES_APPLICATION, "path:shim"), event(4, EV.SEPARATOR, "sep")])));
write("device-evidence", "envelope", pick(5, sealWithLocalKey({ tenant: "runner", purpose: "ledger-backup", contentType: "application/vnd.sqlite3", plaintext: Buffer.from("a backup") }, new Uint8Array(32).fill(7))));
const rfc = JSON.parse(file("test/fixtures/lms/rfc8554-appendix-f.json").toString("utf8")) as { test_case_1: { public_key: string; signature: string } };
const hssKey = Buffer.from(rfc.test_case_1.public_key, "hex"), hssSig = Buffer.from(rfc.test_case_1.signature, "hex");
write("device-evidence", "hss", pick(6, Buffer.concat([hssKey, SEP, hssSig])));
// The same without the two count fields in front: the top tree's own LMS key and signature.
write("device-evidence", "lms", pick(6, Buffer.concat([hssKey.subarray(4), SEP, hssSig.subarray(4, 4 + lmsSignatureBytes(5, 4))])));

// outside-answers: a mail whose sender the receiving server vouched for, a signed checkout, a real authority's stamp and the
// answers of the Roughtime RFC's own example.
const mta = "mx.cloudflare.net", results = (dkim: string) => `dkim=${dkim} header.d=bergtex.example header.s=s1; spf=pass smtp.mailfrom=billing@bergtex.example; dmarc=${dkim} (p=REJECT) header.from=bergtex.example`;
const mailOf = (...above: string[]) => [...above, 'From: "Bergtex (invoices)" <billing@bergtex.example>', "To: payables@northwind.example", "Subject: =?utf-8?Q?Invoice?=", "", "Please pay."].join("\r\n");
write("outside-answers", "mail-pass", pick(0, mailOf(`Authentication-Results: ${mta};\r\n\t${results("pass")}`, `Authentication-Results: elsewhere.example; ${results("fail")}`)));
write("outside-answers", "mail-arc", pick(0, mailOf(`ARC-Authentication-Results: i=1; ${mta}; ${results("pass")}`)));
write("outside-answers", "mail-fail", pick(0, mailOf(`Authentication-Results: ${mta}; ${results("fail")}`)));
const agent = ed25519FromSeed(new Uint8Array(32).fill(9));
const tap = signTapCheckout({ authority: "packwise.example", target: "/checkout", method: "POST", body: '{"total":"12.00"}', keyId: "purser-1", privateKey: agent.privateKey, created: 1_798_200_000, nonce: "0123456789abcdef0123", tag: "agent-payer-auth" }) as unknown as Record<string, string>;
const header = (name: string) => Object.entries(tap).find(([k]) => k.toLowerCase() === name)?.[1] ?? "";
for (const [n, i, s] of [["tap-visa", "signature-input", "signature"], ["tap-purser", "purser-signature-input", "purser-signature"]] as const) write("outside-answers", n, pick(1, Buffer.concat([Buffer.from(header(i)), SEP, Buffer.from(header(s)), SEP, Buffer.from(header("content-digest"))])));
write("outside-answers", "time-stamp", pick(2, file("test/fixtures/eidas/freetsa-2026-11-19.tsr")));
const roughtime = JSON.parse(file("test/fixtures/roughtime-rfc10049-appendix-b.json").toString("utf8")) as { responses: { request: string; response: string }[] };
roughtime.responses.slice(0, 2).forEach((r, i) => { write("outside-answers", `roughtime-${i + 1}`, pick(3, Buffer.concat([b64(r.request), SEP, b64(r.response)]))); });

// sanctions-lists: one small file of each publisher's shape; every name is made up.
const euOne = (id: string, type: string, name: string) => `<sanctionEntity euReferenceNumber="${id}" logicalId="1"><subjectType code="${type}"/><nameAlias wholeName="${name}"/><citizenship countryIso2Code="AA"/></sanctionEntity>`;
write("sanctions-lists", "eu", pick(0, `<?xml version="1.0" encoding="UTF-8"?><export xmlns="http://eu.europa.ec/fpi/fsd/export" generationDate="2026-12-20T10:00:00.000+01:00">${euOne("EU.1.1", "enterprise", "Zarnovia Heavy Industries")}${euOne("EU.2.2", "person", "Quorvin Talbeck")}</export>`));
write("sanctions-lists", "un", pick(1, '<?xml version="1.0"?><CONSOLIDATED_LIST dateGenerated="2026-12-20T00:00:00Z"><INDIVIDUALS><INDIVIDUAL><FIRST_NAME>QUORVIN</FIRST_NAME><SECOND_NAME>TALBECK</SECOND_NAME><REFERENCE_NUMBER>QDi.900</REFERENCE_NUMBER><INDIVIDUAL_ALIAS><ALIAS_NAME>Q. Talbek</ALIAS_NAME></INDIVIDUAL_ALIAS></INDIVIDUAL></INDIVIDUALS><ENTITIES><ENTITY><DATAID>2</DATAID><FIRST_NAME>ZARNOVIA HI</FIRST_NAME></ENTITY></ENTITIES></CONSOLIDATED_LIST>'));
write("sanctions-lists", "ofac", pick(2, `36,"VELMORA SHIPPING",-0- ,"SDGT",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,"a.k.a. 'VELMORA LINES'; Digital Currency Address - ETH 0x${"0".repeat(38)}BA."\r\n37,"TALBECK, Quorvin","individual","SDGT",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- \r\n\u001a`));

// agent-messages: every skill's own example as a request, one with a field too many, one that is no request.
const rpc = (data: unknown) => JSON.stringify({ jsonrpc: "2.0", id: 1, method: "message/send", params: { message: { role: "user", messageId: "m-1", parts: [{ kind: "data", data }] } } });
for (const s of SKILL_LIST) write("agent-messages", s.name, rpc({ skill: s.name, ...s.example }));
write("agent-messages", "wrong-field", rpc({ skill: "invoice_status", invoice_no: "INV-1", iban: "DE02120300000000202051" }));
write("agent-messages", "no-request", '{"jsonrpc":"1.0","id":"abc","method":7}');
// 200 characters, of which one is two of a string's length (the night of 2 January 2027).
write("agent-messages", "long-id", JSON.stringify({ jsonrpc: "1.0", id: `\u{1F9FE}${"a".repeat(199)}`, method: 7 }));

// forwarded-mail: two addresses, Gmail's code, and Cloudflare's answers.
write("forwarded-mail", "address", pick(0, "acme-bv@in.purser.example"));
write("forwarded-mail", "address-plus", pick(0, " Acme-BV+november@in.purser.example"));
write("forwarded-mail", "gmail-code", pick(1, Buffer.concat([Buffer.from("forwarding-noreply@google.com"), SEP, Buffer.from("From: Gmail Team <forwarding-noreply@google.com>\r\nSubject: (#123456789) Gmail Forwarding Confirmation - Receive Mail from\r\n bills@gmail.example\r\n\r\nHello")])));
const ruled = (to: string, worker: string) => ({ matchers: [{ type: "literal", field: "to", value: to }], actions: [{ type: "worker", value: [worker] }] });
write("forwarded-mail", "route-made", pick(2, Buffer.concat([Buffer.from(JSON.stringify({ success: true, result: [ruled("other@in.purser.example", "purser-cloud"), { matchers: [{ type: "all" }] }] })), SEP, Buffer.from('{"success":true,"result":{}}')])));
write("forwarded-mail", "route-there", pick(2, Buffer.concat([Buffer.from(JSON.stringify({ success: true, result: [ruled("acme-bv@in.purser.example", "purser-cloud")] })), SEP])));
write("forwarded-mail", "route-refused", pick(2, Buffer.concat([Buffer.from('{"success":false}'), SEP])));
console.log(`seeds written to fuzz/corpus/${wanted.length ? ` (${wanted.join(", ")})` : ""}`);
