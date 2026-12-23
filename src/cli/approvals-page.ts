// The local page of what waits for a decision: the browser twin of `npm run approve`. It shows the exact terms and only
// rejects; a passkey approves (npm run relay). Listens on loopback only.

import { openDb } from "../db/open.js";
import { approvalsApp } from "../servers/approvals.js";

const port = Number(process.env.KIT11_APPROVALS_PORT ?? 4200);
const approver = process.env.KIT11_APPROVER ?? "max";

const app = approvalsApp(openDb(), { approver });
// 127.0.0.1 only: the page shows every proposal and can reject one, so it must not be reachable from the network.
const server = app.listen(port, "127.0.0.1", () => {
  console.log(`rejections page for ${approver} (it approves nothing): http://127.0.0.1:${port}/`);
});
server.on("error", (e) => {
  console.error(`cannot listen on 127.0.0.1:${port}: ${(e as Error).message}`);
  process.exit(1);
});
