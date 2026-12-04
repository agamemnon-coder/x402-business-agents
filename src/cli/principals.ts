// npm run principals -- list | revoke <agent> "<reason>" | expire <agent> <ISO time> | rotate <agent>
//   | keys <agent> | revoke-key <agent> <key id> "<reason>" | require-hybrid
// Agent identities (backend review B5). Revoking or shortening is a restriction and takes effect at once, like the
// emergency stop; it is the CFO's to undo. rotate writes the new key to a key file (mode 0600) in the keys folder and
// prints only where it is: the key itself never reaches the screen, a log or git.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { openDb } from "../db/open.js";
import { keyPath } from "../metal/agentCli.js";
import { identityKeyHistory, requireHybridAgents, revokeIdentityKey } from "../policy/agentIdentity.js";
import { expirePrincipal, listPrincipals, revokePrincipal, rotatePrincipalKey } from "../policy/principals.js";
import { keepIdentityKeysOnDisk, writeIdentityKey } from "./identityKeys.js";

const [cmd = "list", agent, arg] = process.argv.slice(2);
const db = openDb();
// An agent's signing key pair made here (a principal's first) goes to its key file, never to the screen.
keepIdentityKeysOnDisk();
const by = process.env.USER ?? "cfo";

if (cmd === "list") {
  for (const p of listPrincipals(db)) {
    const c = p.capabilities;
    console.log(`${p.id.padEnd(22)} ${p.active ? "ACTIVE " : p.status === "REVOKED" ? "REVOKED" : "EXPIRED"}  rails ${c.rails.join(",")}  ${c.currencies.join(",")}  pays ${c.payees.join(",")}  tools ${c.tools.join(",")}${p.expires_at ? `  until ${p.expires_at}` : ""}${p.key_version ? `  key v${p.key_version}` : ""}`);
  }
} else if (cmd === "revoke" && agent && arg) {
  revokePrincipal(db, agent, arg, by);
  console.log(`${agent} revoked: it is refused before any payment, and its card is frozen at the next card sync. The other agents carry on.`);
} else if (cmd === "expire" && agent && arg && !Number.isNaN(Date.parse(arg))) {
  expirePrincipal(db, agent, new Date(arg), by);
  console.log(`${agent} ends at ${new Date(arg).toISOString()}.`);
} else if (cmd === "rotate" && agent) {
  const { key, version, identity } = rotatePrincipalKey(db, agent, by);
  const file = keyPath(`principal-${agent.replace(/[^a-z0-9-]/gi, "_")}.key`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${key}\n`, { mode: 0o600 });
  console.log(`${agent} key v${version} written to ${file} (the old key no longer works). Give the agent KIT11_AGENT_KEY from that file.`);
  // Its signing key (src/policy/agentIdentity.ts): the private half to its own file; the ledger has the public half.
  if (identity) console.log(`${agent} signing key ${identity.key_id} written to ${writeIdentityKey(agent, identity.private_pem)} (the old one no longer verifies).`);
} else if (cmd === "keys" && agent) {
  // Its signing keys (public metadata only): suite, labelled (Ed25519 alone is classical only), status, and which key signed each rotation.
  for (const k of identityKeyHistory(db, agent)) console.log(`${k.key_id.padEnd(38)} ${k.revoked ? "REVOKED" : k.status.toUpperCase().padEnd(7)}  ${k.label}${k.rotated_from ? `  from ${k.rotated_from}${k.signed_by_previous ? " (signed by it)" : ""}` : ""}`);
} else if (cmd === "revoke-key" && agent && arg && process.argv[5]) {
  revokeIdentityKey(db, agent, arg, process.argv[5], by);
  console.log(`${agent}'s signing key ${arg} revoked: nothing it signs is accepted. Rotate the agent to give it a new key.`);
} else if (cmd === "require-hybrid") {
  requireHybridAgents(db, by);
  console.log("Hybrid agent keys required: an Ed25519-only signature is refused from every agent. Rotate each classical agent (npm run principals -- rotate <agent>) to migrate it.");
} else {
  console.error('usage: npm run principals -- list | revoke <agent> "<reason>" | expire <agent> <ISO time> | rotate <agent> | keys <agent> | revoke-key <agent> <key id> "<reason>" | require-hybrid');
  process.exit(2);
}
