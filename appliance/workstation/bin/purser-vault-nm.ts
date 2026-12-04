// purser-vault-nm: the native-messaging host com.purser.pq_key_host for the confined Purser Cloud browser profile. It
// speaks the PQ key host's message (node-linux/pq-key-host, op "get" with the exact terms) and hands the terms to the
// vault (src/vaultNm.ts); the vault shows them on its own screen and signs after the touch.
import { runNativeHost } from "../src/vaultNm.js";
await runNativeHost(process.stdin, process.stdout);
