// purser-vault-broker (system service, user purser-vault): the desktop's API socket, the trusted prompt's relay and
// N2's link relay (broker.ts). Firecracker's vsock Unix socket is /run/purser-vault/vsock.sock.
import { readFileSync, rmSync } from "node:fs";
import { askSocket } from "../src/io.js";
import { API_SOCKET, createBroker, createLinkRelay, createPromptRelay, PROMPT_UDS, readLinkTarget, VSOCK_UDS, vsockRequest } from "../src/broker.js";
import { API_PORT, N2_LINK_PORT } from "../src/vaultApi.js";

const log = (e: Record<string, unknown>) => process.stdout.write(`PURSER_BROKER_EVENT=${JSON.stringify(e)}\n`);
for (const p of [API_SOCKET, PROMPT_UDS, `${VSOCK_UDS}_${N2_LINK_PORT}`]) rmSync(p, { force: true });
createBroker({ forward: (line) => vsockRequest(VSOCK_UDS, API_PORT, line), log }).listen(process.env.LISTEN_FDS === "1" ? { fd: 3 } : API_SOCKET);
createPromptRelay({ show: (r) => askSocket("/run/purser-vault-prompt/prompt.sock", r, 180_000), log }).listen(PROMPT_UDS);
let conf: string | null;
try { conf = readFileSync("/etc/purser/notary-link.conf", "utf8"); } catch { conf = null; }
createLinkRelay({ target: readLinkTarget(conf), log }).listen(`${VSOCK_UDS}_${N2_LINK_PORT}`);
