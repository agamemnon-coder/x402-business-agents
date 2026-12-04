// Cross-check the device's ML-DSA-87 (libcrux, Rust) against the verifier Purser's server uses (@noble/post-quantum,
// pinned in package.json), over the WebAuthn approval message, with the empty context RFC 9964 requires.
//
//   cd hardware/purser-key/firmware/purser-key-core
//   PURSER_KEY_VECTOR_OUT=/tmp/v.json cargo test --features ml-dsa
//   node hardware/purser-key/firmware/cross-check.mjs /tmp/v.json      (from the repository root, after npm ci)
//
// Exits 0 when noble verifies the signature and refuses it with one bit of the message changed.
import { readFileSync } from "node:fs";
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";

const v = JSON.parse(readFileSync(process.argv[2], "utf8"));
const hex = (s) => Uint8Array.from(Buffer.from(s, "hex"));
const [pk, msg, sig] = [hex(v.public_key), hex(v.message), hex(v.signature)];
if (v.alg !== "ML-DSA-87" || v.context !== "" || pk.length !== 2592 || sig.length !== 4627) throw new Error("not an ML-DSA-87 vector");
const ok = ml_dsa87.verify(sig, msg, pk);
msg[msg.length - 1] ^= 1;
const tampered = ml_dsa87.verify(sig, msg, pk);
console.log(JSON.stringify({ noble_verifies: ok, noble_refuses_changed_message: !tampered }));
process.exit(ok && !tampered ? 0 : 1);
