// npm run ap2 -- verify <file> [--tenant <id>] [--trust-issuer <key id>] [--trust-passkey <credential id>] [--at <ISO time>] [--allow-classical]
//               | export <proposal id> [--out <file>] | check <proposal id> | issuer-key | attest <reader|checker|coder|payer|all> [--days <n>]
//               | revoke <agent> "<reason>"
// Agent attestation and AP2 mandate chains (docs/security/agent-attestation.md).
//
//   verify   checks a chain offline (a chain exported here, or a proof bundle that carries one): no network, no ledger.
//            --tenant names the company it must be (else the chain's own, printed to compare); --trust-issuer and
//            --trust-passkey pin the company's issuer key and the CFO's passkey (else each is checked against the key the
//            file carries and labelled NOT pinned). Exit 0 only when every check passed and nothing was left unpinned.
//   export   the proposal's chain from this ledger, with the CFO's passkey authorizations attached.
//   check    the proposal's chain against this ledger, as the execution guard checks it.
//   issuer-key  makes the company's issuer key (hybrid); attest issues capability statements with it. Each private key
//            goes to a key file, mode 0600, in the keys folder (KIT11_KEYS_DIR), and only its path is printed: never the key.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { attestAgent, checkStoredChain, currentIssuer, exportMandateChain, newIssuerKey, onAp2KeyRead, revokeAttestation } from "../ap2/ledger.js";
import { verifyMandateChain, type ChainContext } from "../ap2/mandates.js";
import { AP_ROLES, isApRole, type ApRole } from "../ap2/roles.js";
import type { PublicKey } from "../ap2/sign.js";
import { openDb } from "../db/open.js";
import { keyPath } from "../metal/agentCli.js";

const argv = process.argv.slice(2);
const flag = (name: string): string | null => { const i = argv.indexOf(name); return i >= 0 ? (argv[i + 1] ?? "") : null; };
const VALUED = new Set(["--tenant", "--trust-issuer", "--trust-passkey", "--at", "--out", "--days"]);
const positional = argv.filter((a, i) => !a.startsWith("--") && !VALUED.has(argv[i - 1] ?? ""));
const [cmd, arg, reason] = positional;
const keyFile = (name: "issuer" | ApRole) => keyPath(`ap2-${name}.agent-key.pem`);
const readKey = (name: "issuer" | ApRole) => (existsSync(keyFile(name)) ? readFileSync(keyFile(name), "utf8") : null);
const writeKey = (name: "issuer" | ApRole, text: string) => { const f = keyFile(name); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text, { mode: 0o600 }); return f; };
const by = process.env.USER ?? "owner";
const usage = () => { console.error("usage: npm run ap2 -- verify <file> [--tenant <id>] [--trust-issuer <key id>] [--trust-passkey <credential id>] [--at <ISO time>] [--allow-classical] | export <proposal id> [--out <file>] | check <proposal id> | issuer-key | attest <agent|all> [--days <n>] | revoke <agent> \"<reason>\""); process.exit(1); };

function print(v: ReturnType<typeof verifyMandateChain> | ReturnType<typeof checkStoredChain>, file: string): number {
  for (const c of v.checks) console.log(`${c.unchecked ? "NOT CHECKED" : c.ok ? "pass" : "FAIL"}  ${c.check.padEnd(12)} ${c.detail}`);
  if (!v.ok) { console.log(`\nREFUSED: ${file}: ${v.code}: ${v.why}`); return 1; }
  if (!v.complete) { console.log(`\nNOT FULLY CHECKED: ${file} (${v.checks.filter((c) => c.unchecked).map((c) => c.check).join(", ")}: pin with --trust-issuer and --trust-passkey)`); return 1; }
  console.log(`\nVALID: ${file}\nProves: the company's key attested this agent and issued these mandates over exactly these terms, and the CFO's passkey signed their hash. Test money only.`);
  return 0;
}

if (cmd === "verify" && arg) {
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(arg, "utf8")); } catch (e) { console.error(`cannot read ${arg} as JSON: ${(e as Error).message}`); process.exit(1); }
  // A proof bundle that carries a chain: its chain, held to the bundle's terms and its passkey.
  const bundle = raw && typeof raw === "object" && (raw as { format?: unknown }).format === "purser.proof-bundle/v1" ? raw as { ap2?: unknown; proposal_id: string; terms_sha256: string; made_at: string } : null;
  const chain = (bundle ? bundle.ap2 : raw) as { tenant?: unknown; issuer?: PublicKey; user_authorizations?: { credential_id?: unknown; public_key?: unknown; rp_id?: unknown; origin?: unknown }[] } | undefined;
  if (bundle && chain === undefined) { console.error(`${arg} is a proof bundle without an AP2 mandate chain`); process.exit(1); }
  const tenant = flag("--tenant"), issuer = flag("--trust-issuer"), passkey = flag("--trust-passkey"), when = flag("--at");
  if ([tenant, issuer, passkey, when].includes("") || (when !== null && Number.isNaN(Date.parse(when)))) usage();
  const own = typeof chain?.tenant === "string" ? chain.tenant : "";
  if (tenant === null) console.log(`note  the chain names company ${own}: compare it (--tenant pins it)`);
  const auths = Array.isArray(chain?.user_authorizations) ? chain.user_authorizations : [];
  const c: ChainContext = {
    tenant: tenant ?? own, requireHybrid: !argv.includes("--allow-classical"), requireUserAuthorization: true,
    now: when !== null ? new Date(when) : bundle ? new Date(bundle.made_at) : new Date(),
    ...(issuer !== null ? { issuers: chain?.issuer?.key_id === issuer ? [chain.issuer] : [] } : {}),
    ...(passkey !== null ? { passkeys: auths.filter((a) => a.credential_id === passkey).map((a) => ({ credential_id: String(a.credential_id), public_key: String(a.public_key), rp_id: String(a.rp_id), origin: String(a.origin) })) } : {}),
    ...(bundle ? { expect: { proposal_id: bundle.proposal_id, terms_sha256: bundle.terms_sha256 } } : {}),
  };
  process.exit(print(verifyMandateChain(chain, c), arg));
}

const db = openDb();
onAp2KeyRead(readKey);
if (cmd === "export" && arg) {
  const chain = exportMandateChain(db, arg);
  if (!chain) { console.error(`${arg} has no AP2 mandate chain in this ledger`); process.exit(1); }
  const out = flag("--out");
  const text = `${JSON.stringify(chain, null, 2)}\n`;
  if (out) { writeFileSync(out, text); console.log(`${arg}'s chain written to ${out} (issuer ${chain.issuer.key_id}). Check it: npm run ap2 -- verify ${out} --trust-issuer ${chain.issuer.key_id}`); } else process.stdout.write(text);
} else if (cmd === "check" && arg) {
  process.exit(print(checkStoredChain(db, arg), arg));
} else if (cmd === "issuer-key") {
  const { key, keyText } = newIssuerKey(db, by);
  console.log(`the company's AP2 issuer key ${key.key_id} (${key.suite}) written to ${writeKey("issuer", keyText)}; statements issued with an earlier key no longer verify: attest the agents again.`);
} else if (cmd === "attest" && arg && (arg === "all" || isApRole(arg))) {
  const issuerText = readKey("issuer");
  if (!issuerText || !currentIssuer(db)) { console.error("no issuer key here: npm run ap2 -- issuer-key first"); process.exit(1); }
  const days = flag("--days");
  if (days !== null && !/^\d{1,3}$/.test(days)) usage();
  for (const agent of arg === "all" ? AP_ROLES : [arg as ApRole]) {
    const r = attestAgent(db, { agent, issuerKeyText: issuerText, ...(readKey(agent) ? { agentKeyText: readKey(agent)! } : {}), ...(days ? { ttlMs: Number(days) * 24 * 3600_000 } : {}), by });
    const s = r.attestation.statement;
    console.log(`${agent.padEnd(8)} ${r.id}  ${s.capabilities.join(",")}  tools ${s.tools.length}  spend ${s.spend ? `${s.spend.currencies.length} currencies, at most ${s.spend.max_cents_per_payment} cents` : "none"}  model ${s.model}  until ${s.expires_at}  key ${s.agent_key.key_id} in ${writeKey(agent, r.agentKeyText)}`);
  }
} else if (cmd === "revoke" && arg && isApRole(arg) && reason) {
  console.log(revokeAttestation(db, arg, reason, by) ? `${arg}'s capability statement revoked: no chain it signed is accepted from now on.` : `${arg} has no current statement`);
} else usage();
