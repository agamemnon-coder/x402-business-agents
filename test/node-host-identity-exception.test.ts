// The one way past cloud/node-host/outbound.ts: the managed identity's token, which Container Apps hands out on this
// machine's own address. Asked for by managedIdentity.ts alone, over a way of its own, at the address the platform set when the
// process started. Every fetch of the process stays held to public addresses. In a process of its own: the rule is the
// process's.
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";

it("the token comes, and a fetch to the very same address does not get there", async () => {
  const asked: string[] = [];
  const server = createServer((q, r) => { asked.push(q.headers["x-identity-header"] ? "identity" : "fetch"); r.end(JSON.stringify({ access_token: "tok", expires_on: 9_999_999_999 })); });
  await new Promise<void>((ok) => { server.listen(0, "127.0.0.1", ok); });
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/msi/token`;
  const program = `
    import { onlyPublicAddresses } from "./cloud/node-host/outbound.ts";
    import { managedIdentity } from "./cloud/node-host/managedIdentity.ts";
    await onlyPublicAddresses();
    const source = managedIdentity({ resource: "https://storage.azure.com/", clientId: "c" }), at = process.env.IDENTITY_ENDPOINT;
    delete process.env.IDENTITY_ENDPOINT; delete process.env.IDENTITY_HEADER;
    const got = [await source.get()];
    for (const url of [at, at.replace("127.0.0.1", "localhost")]) got.push(await fetch(url).then(() => "THROUGH", (e) => String(e.cause?.code)));
    console.log(JSON.stringify(got));`;
  try {
    const p = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", program], { env: { ...process.env, IDENTITY_ENDPOINT: at, IDENTITY_HEADER: "h" }, stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    p.stdout.on("data", (b: Buffer) => { out += b.toString(); });
    await new Promise((ok) => { p.on("exit", ok); });
    expect(JSON.parse(out)).toEqual(["tok", "ERR_IP_BLOCKED", "ERR_IP_BLOCKED"]);
    expect(asked).toEqual(["identity"]);
  } finally { server.close(); }
});

it("nothing else of the Node host makes a connection of its own", () => {
  const dir = "cloud/node-host";
  const own = readdirSync(dir).filter((f) => f.endsWith(".ts") && /from "node:(?:https?|http2|net|tls|dgram)"/.test(readFileSync(`${dir}/${f}`, "utf8")) && /\b(?:request|connect|createConnection|createSocket|tcp)\b.*from "node:|import \{[^}]*\b(?:request|connect)\b/.test(readFileSync(`${dir}/${f}`, "utf8")));
  expect(own.sort()).toEqual(["managedIdentity.ts", "outbound.ts"]);
});
