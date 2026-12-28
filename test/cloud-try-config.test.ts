// cloud/wrangler.try.jsonc: the engine's deployment of its own on test money (purser-try). It is cloud/wrangler.jsonc
// with a handful of keys changed (its name, its workers.dev address, its own stores and the engine switched on), and
// nothing else: the two files are read with the parser the other tests use and compared key by key, so they cannot drift.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GUARD_CRON } from "../cloud/src/guard.js";
import { cloudWranglerConfig, stripJsonComments } from "./support/wranglerConfig.js";

const TRY = "cloud/wrangler.try.jsonc";
const tryText = () => readFileSync(TRY, "utf8");
const tryConfig = () => JSON.parse(stripJsonComments(tryText())) as Record<string, unknown>;

/** Every leaf of a configuration by its path (an array's items by their index). */
function leaves(value: unknown, at = ""): Map<string, unknown> {
  const out = new Map<string, unknown>();
  if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) for (const [p, x] of leaves(v, at ? `${at}.${k}` : k)) out.set(p, x);
  } else out.set(at, value);
  return out;
}

describe("the engine's deployment of its own on test money (cloud/wrangler.try.jsonc)", () => {
  it("differs from cloud/wrangler.jsonc in exactly these keys, and holds these values in them", () => {
    const base = leaves(cloudWranglerConfig());
    const mine = leaves(tryConfig());
    const changed: Record<string, [unknown, unknown]> = {};
    for (const path of new Set([...base.keys(), ...mine.keys()])) {
      if (base.get(path) !== mine.get(path)) changed[path] = [base.get(path), mine.get(path)];
    }
    expect(changed).toEqual({
      "name": ["purser-cloud", "purser-try"],
      "workers_dev": [false, true],
      "d1_databases.0.database_name": ["purser-cloud", "purser-try"],
      // No R2 in either (R2 is not enabled on the account, 12 Nov and 10 Dec): the documents live in D1.
      "vars.RP_ID": [expect.any(String), "purser-try.max-31b.workers.dev"],
      "vars.ORIGIN": [expect.any(String), "https://purser-try.max-31b.workers.dev"],
      // Its own database, created on 12 November: wrangler d1 create purser-try.
      "d1_databases.0.database_id": [base.get("d1_databases.0.database_id"), expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)],
      // 10 Dec (owner, the pilot programme): the product runs the engine on test money too, with kit11's AwxGateway
      // (services.0 in both); what differs is only the try deployment's own extra bindings.
      // 26 Nov: the site Worker's public font (/assets/inter.woff2), so a deploy uploads no new static asset.
      "services.4.binding": [undefined, "SITE"],
      "services.4.service": [undefined, "kit11"],
      // Capabilities only: lane C's switches decide at run time, and a missing switch is off.
      "vars.HANDS_ON": [undefined, "on"],
      // 5 Dec 2026 (ASVS V14.2.2): production refuses the demo and test companies; the test-money deployment does not.
      "vars.DEPLOYMENT": ["production", undefined],
      // X-PLAN-072 (10 Dec): the product's custom domain is in its config; /try stays on workers.dev.
      "routes.0.pattern": ["app.purseragent.com", undefined],
      "routes.0.custom_domain": [true, undefined],
      // X-PLAN-087 (10 Dec): its own rate-limit counters, never production's (test/deployment-share-nothing.test.ts).
      "ratelimits.0.namespace_id": ["4403", "4405"],
      // 18 Dec 2026: invoices by e-mail are the product's (in.purseragent.com and its queues); /try takes no mail.
      "vars.MAIL_DOMAIN": ["in.purseragent.com", undefined],
      "vars.MAIL_ZONE_ID": ["d0236fa7e8a6918d1ea0d2a88d02304a", undefined],
      // 26 Dec 2026: Purser's own e-mail out is the product's too; visitors' test companies mail nobody.
      // 27 Dec 2026: the platform owner's log-in code goes out on the product alone; the try site mails nobody.
      "vars.ADMIN_MAIL": ["max@purseragent.com", undefined],
      "vars.ALERT_EMAIL_SENDER": ["notices@purseragent.com", undefined],
      "send_email.0.name": ["ALERT_EMAIL", undefined],
      "send_email.0.allowed_sender_addresses.0": ["notices@purseragent.com", undefined],
      "queues.producers.0.queue": ["purser-cloud-inbox", undefined],
      "queues.producers.0.binding": ["INBOX_QUEUE", undefined],
      "queues.consumers.0.queue": ["purser-cloud-inbox", undefined],
      "queues.consumers.0.max_batch_size": [5, undefined],
      "queues.consumers.0.max_batch_timeout": [5, undefined],
      "queues.consumers.0.max_retries": [8, undefined],
      "queues.consumers.0.dead_letter_queue": ["purser-cloud-inbox-dlq", undefined],
      // Hourly, for the sweep of the visitors' companies; the cloud's own daily job is safe to run every hour.
      "triggers.crons.0": [base.get("triggers.crons.0"), "17 * * * *"],
      // Sentinel Guard's pass every five minutes (4 Dec, cloud/src/guard.ts GUARD_CRON) is the cloud's: the try deployment
      // was given none, as the guard branch built it (its visitor companies are throwaway and swept hourly).
      "triggers.crons.1": [base.get("triggers.crons.1"), undefined],
      // 26 Dec 2026: so its health answer waits for the hourly pass, not for one every five minutes (cloud/src/monitor.ts).
      "vars.GUARD_EVERY": [undefined, "hourly"],
      // Next to its D1 database (WEUR), not next to the visitor: each request makes several D1 calls in a row (12 Nov, speed).
      "placement.mode": [undefined, "targeted"],
      "placement.region": [undefined, "aws:eu-central-1"],
      // /try's live FX quote (14 Nov): the kit11 Worker's named entrypoint, which holds the Airwallex sandbox key; no key here.
      // 28 Dec 2026: the product alone reads who asked for a pilot (PILOT_INBOX); a visitor's site never does.
      "services.1.binding": ["PILOT_INBOX", "AWX_FX"],
      "services.1.entrypoint": ["PilotInbox", "AwxFx"],
      // The live Airwallex tab (14 Nov): the site Worker's read-only sandbox gateway, a named entrypoint; no key here.
      "services.2.binding": [undefined, "AWX_READ"],
      "services.2.service": [undefined, "kit11"],
      "services.2.entrypoint": [undefined, "AwxRead"],
      // The agents' live sandbox cards (14 Nov): kit11's AwxCards entrypoint, which holds the key and the card allow-list.
      "services.3.binding": [undefined, "AWX_CARDS"],
      "services.3.service": [undefined, "kit11"],
      "services.3.entrypoint": [undefined, "AwxCards"],
    });
    // Its own database, never the product's, and no bucket at all.
    expect(mine.get("d1_databases.0.database_id")).not.toBe(base.get("d1_databases.0.database_id"));
    expect(tryConfig()).not.toHaveProperty("r2_buckets");
    // Never the product's own stores or name, in any value.
    for (const [path, v] of mine) expect([path, v]).not.toEqual([path, expect.stringMatching(/^purser-cloud(-docs)?$/)]);
    // No value that looks like a secret: a whole value of 32 or more key-like characters (base64, hex or a token).
    // (The D1 database id is an identifier wrangler prints, not a secret.)
    for (const [path, v] of mine) if (typeof v === "string" && path !== "d1_databases.0.database_id") expect([path, v]).not.toEqual([path, expect.stringMatching(/^[A-Za-z0-9+/_=-]{32,}$/)]);
  });

  it("says that the guard's rhythm is hourly exactly where no five-minute cron runs it", () => {
    for (const [name, c] of [["product", cloudWranglerConfig() as unknown as Record<string, unknown>], ["try", tryConfig()]] as const) {
      const five = (c.triggers as { crons: string[] }).crons.includes(GUARD_CRON);
      expect([name, (c.vars as Record<string, string>).GUARD_EVERY]).toEqual([name, five ? undefined : "hourly"]);
    }
  });

  it("says what it is, and holds no secret", () => {
    const text = tryText();
    expect(text).toMatch(/deployment of its own/);
    expect(text).toMatch(/test money/);
    expect(text).toMatch(/never .*an existing Worker/);
    expect(text).toMatch(/no secret/i);
    expect(Object.keys(tryConfig().vars as Record<string, string>).sort()).toEqual(["ENGINE_CLAUDE", "ENGINE_MODE", "GUARD_EVERY", "HANDS_ON", "ORIGIN", "RP_ID"]);
    expect(text).toMatch(/never the product's deployment/);
    expect(text).toMatch(/DOCS binding is left out/);
    // The secrets are named in the comment (set with wrangler secret put), never given a value here.
    expect(text).not.toMatch(/"(SESSION_SECRET|ADMIN_TOKEN|ADMIN_TOKEN_SHA256)"\s*:|AIRWALLEX_|ANTHROPIC_|api[_-]?key/i);
  });
});
