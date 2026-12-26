// No key, token or private key in what is shipped (master checklist P04-019 and part of P04-018; CLAUDE.md invariant 7).
// gitleaks scans the source and its history in CI; this builds what the browser and the three Workers run (the
// approval page's script, the relay Worker, Purser Cloud and /try's Worker, each with its own wrangler configuration)
// and scans the output, the place a `define`, a `vars` entry or an inlined file could carry an environment value.
import { build, type BuildOptions } from "esbuild";
import { builtinModules } from "node:module";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { scanForSecrets, SECRET_LIKE_NAME } from "../src/ops/bundleSecrets.js";
import { aliasOf, cloudWranglerConfig, fromConfig, loadersOf, minifyOf, stripJsonComments } from "./support/wranglerConfig.js";

const CLOUD = resolve("cloud/wrangler.jsonc"), TRY = resolve("cloud/wrangler.try.jsonc"), RELAY = resolve("worker/wrangler.jsonc"), GATEWAY = resolve("worker/wrangler.gateway.jsonc");
const WORKER_OPTS: BuildOptions & { write: false } = { bundle: true, write: false, format: "esm", target: "es2024", platform: "neutral", mainFields: ["browser", "module", "main"], conditions: ["workerd", "worker", "browser"], external: ["cloudflare:*", "node:*", ...builtinModules], logLevel: "silent" };

const bundles = new Map<string, string>();
const text = (files: { contents: Uint8Array }[]) => files.map((f) => Buffer.from(f.contents).toString("latin1")).join("\n");

beforeAll(async () => {
  for (const [name, path] of [["Purser Cloud", CLOUD], ["/try", TRY]] as const) {
    const c = cloudWranglerConfig(path);
    const out = await build({ ...WORKER_OPTS, entryPoints: [fromConfig(c.main)], alias: aliasOf(c), define: c.define, loader: loadersOf(c) as Record<string, "text" | "binary">, ...minifyOf(c) });
    bundles.set(name, text(out.outputFiles));
  }
  // worker/src/core.ts: the relay itself (index.ts adds the pages generated at deploy, from committed HTML).
  const relay = await build({ ...WORKER_OPTS, entryPoints: [resolve("worker/src/core.ts")] });
  bundles.set("the relay Worker", text(relay.outputFiles));
  const gateway = await build({ ...WORKER_OPTS, entryPoints: [resolve("worker/src/gatewayWorker.ts")] });
  bundles.set("the bank gateway", text(gateway.outputFiles));
  const client = await build({ entryPoints: [resolve("src/approve/client.ts")], bundle: true, write: false, format: "iife", platform: "browser", target: "es2022", logLevel: "silent" });
  bundles.set("the approval page's script", text(client.outputFiles));
}, 240_000);

describe("what is shipped carries no secret (P04-019)", () => {
  it("each bundle is built and is not empty", () => {
    expect([...bundles.keys()].sort()).toEqual(["/try", "Purser Cloud", "the approval page's script", "the bank gateway", "the relay Worker"]);
    for (const [name, body] of bundles) expect(body.length, name).toBeGreaterThan(10_000);
  });

  it("no bundle holds a credential-shaped string", () => {
    for (const [name, body] of bundles) expect(scanForSecrets(body), name).toEqual([]);
  });

  it("no Worker configuration puts a secret-like name in its plain vars", () => {
    for (const path of [CLOUD, TRY, RELAY, GATEWAY]) {
      const c = JSON.parse(stripJsonComments(readFileSync(path, "utf8"))) as { vars?: Record<string, unknown> };
      const names = Object.keys(c.vars ?? {}).filter((n) => SECRET_LIKE_NAME.test(n));
      expect(names, path).toEqual([]);
      for (const v of Object.values(c.vars ?? {})) expect(scanForSecrets(JSON.stringify(v)), path).toEqual([]);
    }
  });
});

describe("the scanner finds what it is for, and redacts it", () => {
  // Built at run time, so the source holds no credential-shaped literal for gitleaks to flag.
  const fake = {
    pem: ["-----BEGIN", "PRIVATE KEY-----"].join(" "),
    anthropic: ["sk", "ant", "api03"].join("-") + "-" + "x".repeat(40),
    github: "ghp" + "_" + "A".repeat(36),
    aws: "AKIA" + "ABCDEFGHIJKLMNOP",
  };

  it("flags each kind, in a define-shaped line as a bundle would hold it", () => {
    for (const [k, v] of Object.entries(fake)) {
      const hits = scanForSecrets(`const ENV = { value: "${v}" };`);
      expect(hits.length, k).toBeGreaterThan(0);
      for (const h of hits) expect(h.excerpt, k).not.toContain(v);
    }
  });

  it("leaves ordinary code alone", () => {
    expect(scanForSecrets(`const keyId = "notary-n1"; fetch(url, { headers: { authorization: \`Bearer \${token}\` } });`)).toEqual([]);
  });

  it("knows a secret-like variable name", () => {
    for (const n of ["LOG_SINK_TOKEN", "ANTHROPIC_API_KEY", "RELAY_SECRET", "ADMIN_PASSWORD"]) expect(SECRET_LIKE_NAME.test(n), n).toBe(true);
    for (const n of ["RP_ID", "ORIGIN", "DEPLOYMENT", "MAIL_DOMAIN"]) expect(SECRET_LIKE_NAME.test(n), n).toBe(false);
  });
});
