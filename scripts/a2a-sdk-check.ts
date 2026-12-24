// Purser's A2A endpoints against the A2A project's own JavaScript SDK (@a2a-js/sdk), as a client: npx tsx scripts/a2a-sdk-check.ts
//
// A check for a developer, not part of the product or of the test run: the SDK is no dependency of this repository. It is
// installed at the exact version below into a temporary directory, without its install scripts, and loaded from there; so
// this script needs the npm registry, and nothing else: the client talks to a test company in this process
// (test/support/a2aNext.ts), test money only, no key of anyone's. It prints what the client did, and exits 1 at the first thing
// that is not so.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { cardSigner, loadCardPq } from "../cloud/src/cardSignature.js";
import { a2aNext } from "../test/support/a2aNext.js";
import { STOCKLINE, supplierKey, testInvoice } from "../test/support/a2aSupplier.js";
import { testCloud } from "../test/support/cloud.js";

const SDK = "@a2a-js/sdk@1.3.0";
const CARD_KEY = "test-card-secret-".padEnd(48, "x");
/** What this script uses of the SDK: loaded at run time, so its own types are not here to check it by. */
interface SdkTask { id: string; contextId: string; status?: { state: unknown }; artifacts: { parts: unknown[] }[] }
interface SdkClient { sendMessage(p: unknown): Promise<SdkTask>; getTask(p: unknown): Promise<SdkTask>; cancelTask(p: unknown): Promise<unknown>; protocolVersion?: string }
interface SdkClientModule { ClientFactory: new (o?: unknown) => { createFromAgentCard(card: unknown): Promise<SdkClient> }; ClientFactoryOptions: { default: object; createFrom(a: unknown, b: unknown): unknown }; DefaultAgentCardResolver: new (o: unknown) => { resolve(url: string): Promise<Record<string, unknown>> }; JsonRpcTransportFactory: new (o: unknown) => unknown }
interface SdkModule { Role: Record<string, unknown>; TaskState: Record<string, unknown>; verifyAgentCardSignature(key: (kid: string) => Promise<unknown>): (card: unknown) => Promise<void> }

const dir = mkdtempSync(join(tmpdir(), "a2a-sdk-"));
const c = testCloud({ engine: true });
const said = (line: string) => console.log(`ok  ${line}`);
try {
  writeFileSync(join(dir, "package.json"), '{"private":true}');
  execFileSync("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--silent", SDK], { cwd: dir, stdio: "inherit" });
  const from = createRequire(join(dir, "package.json"));
  const load = async <T>(name: string) => await import(pathToFileURL(from.resolve(name)).href) as T;
  const client = await load<SdkClientModule>("@a2a-js/sdk/client"), sdk = await load<SdkModule>("@a2a-js/sdk");

  const A = await c.tenant("a2a-sdk-buyer", { pilot: true });
  const key = await supplierKey(c, A, STOCKLINE.name);
  const next = a2aNext(c, { cardKey: CARD_KEY });
  const withKey = (input: string | URL | Request, init?: RequestInit) => { const h = new Headers(init?.headers); h.set("authorization", `Bearer ${key}`); return next(input, { ...init, headers: h }); };

  const card = await new client.DefaultAgentCardResolver({ fetchImpl: next }).resolve("https://cloud.test");
  assert.equal((card.supportedInterfaces as { protocolVersion: string }[])[0]!.protocolVersion, "1.0");
  said(`${SDK} reads the card at the well-known address as a 1.0 card`);

  await loadCardPq();
  const signer = cardSigner(CARD_KEY)!;
  const verify = sdk.verifyAgentCardSignature(async (kid) => { if (kid !== signer.keyId) throw new Error("another key"); return { kty: "OKP", crv: "Ed25519", x: signer.publicKey }; });
  // The card as it was served: the verifier reads JSON, not the object the resolver has made of it (which it would read twice).
  const served = await (await next("https://cloud.test/.well-known/agent-card.json", { headers: { "A2A-Version": "1.0" } })).json() as Record<string, unknown>;
  const quiet = console.debug;
  console.debug = () => {}; // It logs every signature that does not hold, also the ones that must not.
  await verify(served);
  await assert.rejects(verify({ ...served, name: "Someone else" }));
  console.debug = quiet;
  said("its verifier accepts the card's Ed25519 signature over the canonical form, and refuses the card with one field changed");

  // The supplier's address, both versions of it, is the one this client is for: the card lists the public one first.
  const mine = { ...card, supportedInterfaces: (card.supportedInterfaces as { url: string }[]).filter((i) => i.url.endsWith("/v1/a2a")) };
  const factory = new client.ClientFactory(client.ClientFactoryOptions.createFrom(client.ClientFactoryOptions.default, { transports: [new client.JsonRpcTransportFactory({ fetchImpl: withKey })] }));
  const a2a = await factory.createFromAgentCard(mine);
  const data = (value: unknown) => ({ content: { $case: "data", value }, metadata: undefined, filename: "", mediaType: "application/json" });
  const message = (messageId: string, value: unknown) => ({ tenant: "", message: { messageId, contextId: "", taskId: "", role: sdk.Role.ROLE_USER, parts: [data(value)], metadata: undefined, extensions: [], referenceTaskIds: [] }, configuration: undefined, metadata: undefined });
  const sent = await a2a.sendMessage(message("sdk-1", { skill: "invoice_submit", invoice: testInvoice("SDK-1") }));
  assert.match(sent.id, /^tsk_/);
  assert.equal(sent.status?.state, sdk.TaskState.TASK_STATE_WORKING);
  said("sendMessage files an invoice and reads the task back as working");
  assert.equal((await a2a.sendMessage(message("sdk-1", { skill: "invoice_submit", invoice: testInvoice("SDK-1") }))).id, sent.id);
  said("the same message sent again is the same task");
  const got = await a2a.getTask({ tenant: "", id: sent.id, historyLength: 0 });
  assert.equal(got.id, sent.id);
  assert.match(JSON.stringify(got.artifacts), /89000/);
  said("getTask reads it, with its amount");
  await assert.rejects(a2a.getTask({ tenant: "", id: `tsk_${"0".repeat(32)}` }), (e: Error) => { assert.match(`${e.name} ${e.constructor.name}`, /TaskNotFound/); return true; });
  await assert.rejects(a2a.cancelTask({ tenant: "", id: sent.id, metadata: undefined }), (e: Error) => { assert.match(`${e.name} ${e.constructor.name}`, /TaskNotCancelable/); return true; });
  said("its own error classes come out of a task that is not there and a filed invoice that cannot be cancelled");
  console.log(`\n${SDK}: everything above ran against a local test company`);
} finally {
  c.close();
  rmSync(dir, { recursive: true, force: true });
}
