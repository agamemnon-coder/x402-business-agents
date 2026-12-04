// Outbound TLS offers the hybrid post-quantum group first (a pq-scan fixture: scanned, never run).
import tls from "node:tls";

export function preferHybridTls(): void {
  tls.DEFAULT_ECDH_CURVE = "X25519MLKEM768:X25519:P-256";
}
