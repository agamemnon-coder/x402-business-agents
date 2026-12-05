// The host's side of the vault (purser-vault-broker, user purser-vault, no network but the N2 relay's one address):
//
//   desktop apps ──/run/purser-vault/api.sock (0660, group purser-desktop)──► broker ──vsock 5100──► vault agent
//   vault agent ──vsock 5101──► broker ──► purser-vault-prompt on VT 9 (the trusted prompt) ──► answer back
//   vault's N2  ──vsock 5102──► broker ──TCP──► N1:7443 only (bytes only: TLS 1.3 + PQ end to end, N2 to N1)
//
// Firecracker's vsock is "hybrid": the host reaches the guest by connecting to the VM's Unix socket and writing
// "CONNECT <port>\n" (answer "OK <port>\n"); the guest reaches the host on CID 2 port P, which Firecracker turns into a
// connection to "<uds>_<P>" on the host (Firecracker docs/vsock.md). There is no shared file, no shared memory, no
// network device: these three byte streams are the whole interface.
//
// The broker parses every desktop request with the API's schema before it forwards it, and every vault reply before it
// passes it back (a compromised vault cannot feed the desktop malformed data either); the vault parses again.
import { connect, createServer, type Server, type Socket } from "node:net";
import { type ApiReply, MAX_FRAME, parseReply, parseRequest, PROMPT_PORT, refusal } from "./vaultApi.js";
import { PromptAnswer, PromptRequest } from "./prompt.js";

export const API_SOCKET = "/run/purser-vault/api.sock";
export const VSOCK_UDS = "/run/purser-vault/vsock.sock";

/** Read exactly one newline-terminated line (at most MAX_FRAME bytes) from a socket. */
export function readLine(s: Socket, max = MAX_FRAME, timeoutMs = 30_000): Promise<string | null> {
  return new Promise((resolve) => {
    let buf = "";
    const finish = (v: string | null) => { s.off("data", onData); clearTimeout(t); resolve(v); };
    const onData = (c: Buffer) => {
      buf += c.toString("utf8");
      const nl = buf.indexOf("\n");
      if (nl >= 0) { const line = buf.slice(0, nl); s.pause(); const rest = buf.slice(nl + 1); if (rest) s.unshift(Buffer.from(rest)); finish(line); }
      else if (Buffer.byteLength(buf) > max) finish(null);
    };
    const t = setTimeout(() => finish(null), timeoutMs);
    s.on("data", onData);
    s.once("end", () => finish(null));
    s.once("error", () => finish(null));
    s.resume();
  });
}

/** Host-initiated vsock to the guest through Firecracker's Unix socket: the CONNECT handshake, then one line each way. */
export async function vsockRequest(uds: string, port: number, line: string, timeoutMs = 60_000): Promise<string | null> {
  const s = connect(uds);
  try {
    await new Promise<void>((ok, bad) => { s.once("connect", ok); s.once("error", bad); });
    s.write(`CONNECT ${port}\n`);
    const ack = await readLine(s, 64, 5_000);
    if (!ack || !/^OK \d+$/.test(ack)) return null;
    s.write(`${line}\n`);
    return await readLine(s, MAX_FRAME, timeoutMs);
  } catch {
    return null;
  } finally {
    s.destroy();
  }
}

export type Forward = (line: string) => Promise<string | null>;

/** The desktop-facing broker. `forward` is vsockRequest to API_PORT in production. */
/** purser-uptime's door (status.sock, group purser-uptime): the vault's `status` and nothing else, so the monitor can
 *  see whether the vault is ready without being able to ask it for an approval. */
export const STATUS_SOCKET = "/run/purser-vault/status.sock";

/** The listening sockets systemd passed (LISTEN_FDS, named by FileDescriptorName=): fd 3 onwards, by name. */
export function passedFds(env: NodeJS.ProcessEnv): Record<string, number> {
  const n = Number(env.LISTEN_FDS ?? "0");
  if (!Number.isInteger(n) || n < 1 || n > 8) return {};
  const names = (env.LISTEN_FDNAMES ?? "").split(":");
  return Object.fromEntries(Array.from({ length: n }, (_, i) => [names[i] || (i === 0 ? "api" : `fd${i}`), 3 + i]));
}

export function createBroker(o: { forward: Forward; log?: (e: Record<string, unknown>) => void; statusOnly?: boolean }): Server {
  const log = o.log ?? (() => undefined);
  const answer = async (line: string): Promise<ApiReply> => {
    const req = parseRequest(line);
    if (!req.ok) { log({ event: "broker.refused", code: req.code }); return refusal(req.id, req.code, req.message); }
    if (o.statusOnly && req.value.op !== "status") { log({ event: "broker.refused", code: "status_only", op: req.value.op }); return refusal(req.value.id, "not_in_api", "this socket answers status only"); }
    const raw = await o.forward(JSON.stringify(req.value));
    if (raw === null) return refusal(req.value.id, "internal", "the vault did not answer");
    const rep = parseReply(raw);
    if (!rep.ok) { log({ event: "broker.bad_reply" }); return refusal(req.value.id, "internal", rep.message); }
    if (rep.value.id !== req.value.id) return refusal(req.value.id, "internal", "the vault answered another request");
    return rep.value;
  };
  return createServer((sock) => {
    void (async () => {
      const line = await readLine(sock);
      const reply = line === null ? refusal(null, "too_large", "no request line (or larger than the API allows)") : await answer(line);
      sock.end(`${JSON.stringify(reply)}\n`);
    })();
  });
}

/** The trusted prompt's relay (guest-initiated, "<uds>_5101"): parse the vault's PromptRequest, show it, parse the answer. */
export function createPromptRelay(o: { show: (r: PromptRequest) => Promise<unknown>; log?: (e: Record<string, unknown>) => void }): Server {
  const log = o.log ?? (() => undefined);
  return createServer((sock) => {
    void (async () => {
      const line = await readLine(sock, MAX_FRAME, 10_000);
      let req: PromptRequest;
      try { req = PromptRequest.parse(JSON.parse(line ?? "")); } catch { log({ event: "prompt.bad_request" }); sock.end(); return; }
      const raw = await o.show(req).catch(() => null);
      const a = PromptAnswer.safeParse(raw);
      sock.end(`${JSON.stringify(a.success && a.data.request === req.request ? a.data : { request: req.request, decision: "refuse" })}\n`);
    })();
  });
}

/** N2's link (guest-initiated, "<uds>_5102"): bytes to N1's one address and port, from /etc/purser/notary-link.conf. */
export function createLinkRelay(o: { target: { host: string; port: number } | null; dial?: (host: string, port: number) => Socket; log?: (e: Record<string, unknown>) => void }): Server {
  const dial = o.dial ?? ((host, port) => connect({ host, port }));
  const log = o.log ?? (() => undefined);
  return createServer((guest) => {
    if (!o.target) { log({ event: "link.refused", why: "no N1 address configured" }); guest.destroy(); return; }
    const up = dial(o.target.host, o.target.port);
    up.on("error", () => guest.destroy());
    guest.on("error", () => up.destroy());
    up.pipe(guest); guest.pipe(up);
  });
}

/** notary-link.conf: HUB=<IPv4>:<port>. Only an IPv4 literal and a port: the relay never resolves a name. */
export function readLinkTarget(text: string | null): { host: string; port: number } | null {
  const m = /^HUB=((?:\d{1,3}\.){3}\d{1,3}):(\d{1,5})$/m.exec(text ?? "");
  if (!m) return null;
  const port = Number(m[2]);
  return m[1]!.split(".").every((x) => Number(x) <= 255) && port > 0 && port < 65536 ? { host: m[1]!, port } : null;
}

export const PROMPT_UDS = `${VSOCK_UDS}_${PROMPT_PORT}`;
