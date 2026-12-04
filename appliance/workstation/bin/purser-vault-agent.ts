// purser-vault-agent: inside the vault microVM. Its sockets are bridged to vsock by socat (Node has no AF_VSOCK):
//   VSOCK-LISTEN:5100 -> /run/vault/api.sock (this agent)       the desktop's API, through the host's broker
//   /run/vault/prompt.sock -> VSOCK-CONNECT:2:5101              the trusted prompt on the host's VT 9
//   /run/vault/seed.sock -> VSOCK-CONNECT:2:5103                the seed, unsealed by the host's TPM, once per start
// The seed derives the ML-DSA-65 passkey (FIPS 204 key generation from a 32-byte seed); it stays in this process.
import { createServer } from "node:net";
import { readFileSync, rmSync } from "node:fs";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { askSocket } from "../src/io.js";
import { credentialIdB64u, EnrolledKey } from "../src/prompt.js";
import { readLine } from "../src/broker.js";
import { createVault, type VaultConfig } from "../src/vault.js";
import { writeN2Keys } from "../src/vaultN2.js";

const CONF = "/etc/vault/vault.json"; // the vault's own config disk (read-only): rp_id, origin, credential_id, phrase
const cfg = JSON.parse(readFileSync(CONF, "utf8")) as VaultConfig & { touch_key: unknown; image: string };
const seed = (await askSocket("/run/vault/seed.sock", { op: "seed" }, 30_000)) as { ok?: boolean; seed?: string };
const pair = seed.ok && seed.seed && /^[0-9a-f]{64}$/.test(seed.seed) ? ml_dsa65.keygen(Buffer.from(seed.seed, "hex")) : null;
const secretKey = pair?.secretKey ?? null;
// Notary N2's key pair, derived here from the same unsealed seed (src/vaultN2.ts); vault-init starts N2 once it exists.
if (seed.ok && seed.seed && /^[0-9a-f]{64}$/.test(seed.seed)) writeN2Keys(Buffer.from(seed.seed, "hex"));
// A config written before base64url (fido2-cred's base64 id): read as base64url, the prompt's one alphabet.
const tk = cfg.touch_key as { credential_id?: unknown } | null;
const touch = EnrolledKey.safeParse(tk && typeof tk.credential_id === "string" ? { ...tk, credential_id: (() => { try { return credentialIdB64u(tk.credential_id); } catch { return ""; } })() } : tk);
const n2 = () => { try { return (JSON.parse(readFileSync("/run/purser-notary/link.json", "utf8")) as { state?: string }).state === "authenticated" ? "authenticated" as const : "connecting" as const; } catch { return "not_configured" as const; } };
const vault = createVault({
  config: { rp_id: cfg.rp_id, origin: cfg.origin, credential_id: cfg.credential_id, phrase: cfg.phrase },
  secretKey, publicKey: pair?.publicKey ?? null, touchKey: touch.success ? touch.data : null,
  prompt: (r) => askSocket("/run/vault/prompt.sock", r, 120_000),
  base: () => ({ measured: true, image: cfg.image, n2: n2() }),
  log: (e) => process.stdout.write(`PURSER_VAULT_EVENT=${JSON.stringify(e)}\n`),
});
rmSync("/run/vault/api.sock", { force: true });
createServer((s) => { void readLine(s).then(async (line) => s.end(`${line === null ? JSON.stringify({ ok: false, id: null, code: "too_large", message: "no request line" }) : await vault.handle(line)}\n`)); }).listen("/run/vault/api.sock");
