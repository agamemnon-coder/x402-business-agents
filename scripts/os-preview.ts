// npm run os:preview: Purser OS's apps in your own browser, offline, on the sample machine (branding/sample.ts: made-up
// data, every page says "sample"). The same desk as the image (appliance/workstation/src/desk.ts) on 127.0.0.1 only;
// nothing is sent anywhere, no key is read, no command of this machine is run. Ctrl+C stops it.
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createDesk } from "../appliance/workstation/src/desk.js";
import { sampleBackend } from "../appliance/workstation/branding/sample.js";

const want = Number(process.env.PORT ?? 8470);
const ui = join(import.meta.dirname, "../appliance/workstation/ui");
const start = async (port: number) => {
  const s = createDesk({ uiDir: ui, backend: sampleBackend(Date.now()), port });
  await new Promise<void>((ok, no) => { s.once("error", no); s.listen(port, "127.0.0.1", ok); });
  return s;
};
// The desk checks the Host and Origin against its own port, so it is made for the port it ends up on.
const server = await start(want).catch(async () => { const probe = await start(0); const p = (probe.address() as AddressInfo).port; probe.close(); return start(p); });
const port = (server.address() as AddressInfo).port;
console.log(`Purser OS preview (sample machine, offline): http://127.0.0.1:${port}/`);
console.log(`  one app in its own window: http://127.0.0.1:${port}/?window=scan#scan   (scan, stack, net, devices, pulse, pilot, …)`);
console.log("  Ctrl+C stops it.");
process.on("SIGINT", () => { server.close(); process.exit(0); });
