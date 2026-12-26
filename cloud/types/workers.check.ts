// Cloudflare's own binding types against the ones the cloud's code declares by hand (30 Nov). The cloud's modules run in
// the Worker and in Node (tests, local runs), so they name only what they use of a binding (cloud/src/store.ts D1Like,
// R2Like; cloud/src/engine/client.ts EngineNamespace; src/db/doSql.ts DoStorage) and stay checkable under the root
// tsconfig. This file is checked only under cloud/tsconfig.json (npm run cloud:typecheck), with @cloudflare/workers-types
// imported as a module (its global form clashes with the DOM's Element in the page code the console bundles): a
// hand-written type that asks for more than the runtime's binding gives fails here. Nothing imports this file.
//
// It found one on its first run: DoStorage's cursor.raw() was typed with toArray(), which Cloudflare's type
// (IterableIterator) does not promise; src/db/doSql.ts now reads it with Array.from.

import type { D1Database, DurableObjectNamespace, DurableObjectStorage, Fetcher, R2Bucket, Request as CfRequest, SendEmail } from "@cloudflare/workers-types";
import type { D1Like, R2Like } from "../src/store.js";
import type { EngineNamespace } from "../src/engine/client.js";
import type { HostCtx } from "../src/engine/hostWorker.js";
import type { Bindings } from "../src/worker.js";

/** Compiles only when T is true. */
type Holds<T extends true> = T;
type Fits<Real, Declared> = [Real] extends [Declared] ? true : false;

export type Checks = [
  // DB: the D1 database (cloud/wrangler*.jsonc d1_databases).
  Holds<Fits<D1Database, D1Like>>,
  Holds<Fits<D1Database, Bindings["DB"]>>,
  // DOCS: the R2 bucket (cloud/wrangler.jsonc r2_buckets).
  Holds<Fits<R2Bucket, R2Like>>,
  Holds<Fits<R2Bucket, NonNullable<Bindings["DOCS"]>>>,
  // ALERT_EMAIL: Cloudflare's Email Sending (cloud/wrangler.jsonc send_email), its structured send().
  Holds<Fits<SendEmail, NonNullable<Bindings["ALERT_EMAIL"]>>>,
  // ENGINE: the company engines' Durable Object namespace: its ids and jurisdiction. Its get() is the RPC stub of
  // CompanyEngine (cloud/src/engine/object.ts call), which the namespace's generic type names only with that class.
  Holds<Fits<DurableObjectNamespace, Omit<EngineNamespace, "get">>>,
  // The Durable Object's storage, as the engine's host takes it (its SQL cursor included).
  Holds<Fits<DurableObjectStorage, HostCtx["storage"]>>,
  // ASSETS and SITE: a fetcher (the static assets, the site Worker's service binding), called with one Request. The
  // Worker's Request is the global one; Cloudflare's module types name their own, so the call is checked on theirs.
  Holds<Fits<[CfRequest], Parameters<Fetcher["fetch"]>>>,
  Holds<Fits<"fetch", keyof NonNullable<Bindings["ASSETS"]> & keyof Fetcher>>,
  Holds<Fits<"fetch", keyof NonNullable<Bindings["SITE"]> & keyof Fetcher>>,
];
