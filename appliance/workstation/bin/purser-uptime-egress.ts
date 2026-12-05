// purser-uptime-egress (system service, socket-activated on 127.0.0.1:8453; DynamicUser with the static name
// purser-uptime-egress): the Purser OS fetch proxy, reused (appliance/shell/src/egress.ts), with a fixed allowlist:
// CONNECT to exactly Purser's two public hosts on 443 (/usr/lib/purser/workstation/uptime-egress.conf), public
// addresses only, TLS end to end. nftables (workstation.nft) lets only this user out, on 443, and the resolver.
import { createEgress, readAllow } from "../../shell/src/egress.js";

const server = createEgress({ host: "", allow: readAllow("/usr/lib/purser/workstation/uptime-egress.conf"), state: "/run/purser-uptime-egress/state.json" });
if (process.env.LISTEN_FDS === "1") server.listen({ fd: 3 }); else server.listen(8453, "127.0.0.1");
