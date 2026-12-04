// purser-fetch (systemd --user, socket-activated on 127.0.0.1:8452): the Purser OS fetch proxy, reused
// (appliance/shell/src/egress.ts): CONNECT to exactly the host:port pairs of ~/.config/purser/egress-fetch.conf, which
// purser-desk writes from Settings (config.ts renderFetchConf); public addresses only; TLS stays end to end.
import { homedir } from "node:os";
import { join } from "node:path";
import { createEgress, readAllow } from "../../shell/src/egress.js";

const conf = join(homedir(), ".config/purser/egress-fetch.conf");
const server = createEgress({ host: "", allow: readAllow(conf), state: join(process.env.XDG_RUNTIME_DIR ?? "/tmp", "purser/fetch.json") });
if (process.env.LISTEN_FDS === "1") server.listen({ fd: 3 }); else server.listen(8452, "127.0.0.1");
