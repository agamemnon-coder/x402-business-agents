// The Worker entry: pages are served straight from the bundle; every /api/ request goes to the one Durable Object
// that holds the relay's state (the runner's last push, the queue, the tickets), so all of them see it in order.

import { CARD_OPS_THROUGH_FREEZE, KIT_FROZEN_WORDS, kitFrozen } from "../../src/lib/platformFreeze.js";
import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import type { GatewayEnv } from "./awxGateway.js";
import { answer, ProofLedger, withOld, type Carried, type ProofMemory, type ProofQuestion } from "./awxProof.js";
import { COMMON_HEADERS, markdownResponse, notFoundResponse, pageResponse, Relay, type LiveAgentsSpend, withSiteBaseline } from "./core.js";
import { goResponse } from "./go.js";
import { httpsRedirect } from "../../src/lib/httpsRedirect.js";
import { TryDesk } from "./try.js";
import { isTrySignPath, trySignNotFound, trySignRoute, TrySignDesk } from "./trySign.js";
import { SandboxQuotes } from "./fxQuote.js";
import { AwxFxDesk, type AwxFxAnswer, type AwxFxAsk } from "./awxFx.js";
import { AwxCardsDesk } from "./awxCards.js";
import { AGENT_CARDS_PATH, agentCardsLive } from "./agentCardsLive.js";
import type { CardsAnswer, CardsAsk } from "../../src/airwallex/cardGate.js";
import { AwxPayoutDesk, SandboxPayouts, type PayoutAnswer, type PayoutAsk, type SimulateAnswer } from "./awxPayout.js";
import { invoiceReaderSource, treasuryAdvisorSource } from "./agentLine.js";
import { talkSource } from "./talkRound.js";
import { anthropicBaseUrl } from "../../src/lib/anthropicBase.js";
import { aiFetch } from "../../src/lib/aiChain.js";
import { PAGES } from "./pages.gen.js";
import { legalEntityProblem, parseLegalEntity } from "../../src/lib/legalEntity.js";
import { pageAsMade } from "../../src/lib/pageAsMade.js";
import { X402Desk, isX402Path } from "./x402.js";
import { agentCommerceResponse } from "./agentCommerce.js";
import { METAL_INSPECTOR_PATH, MetalInspector, inspectorOff } from "./metalInspector.js";
import { AltaTxDesk, altaTxOff, isAltaTxPath } from "./altaTx.js";
import { tryEngineResponse, withLegalFooter } from "./tryEngine.js";
import { AWX_READ_PATH, AwxReadDesk, isAwxView, type AwxReadAnswer } from "./awxRead.js";
import { AWX_EVENTS_PATH, type AwxEventsAnswer } from "./awxEvents.js";
import { CARD_ASK_PATH } from "./cardAsk.js";
import { awxBooksResponse, booksCache, isAwxBooksPath } from "./awxBooks.js";
import type { AwxBadgeCache } from "../../src/finance/awxBadge.js";
import { StatusDesk } from "./statusDesk.js";
import { UptimeDesk } from "./uptimeDesk.js";
import { LogShipDesk } from "./logShipDesk.js";
import type { ShipState } from "../../src/ops/logShip.js";
import type { UptimeStatus } from "../../src/ops/uptime.js";
import { withChecks, type StatusSummary } from "../../src/ops/syntheticChecks.js";
import { pushSender, vapidFromEnv } from "./webPush.js";
import { withWorkerBuild } from "./healthBuild.js";
import { INBOX_KEY_MIN, CONFIRM_TIMEOUT_MS, PilotDesk, isPilotPath, pilotChannelReport, pilotNotifier } from "./pilotDesk.js";
import { mailDomainCheck } from "./mailDomain.js";
import { askDesk, type PilotInboxAnswer } from "./pilotInbox.js";
import { pilotConfirm } from "./pilotMail.js";
import { settingsFrom } from "../../src/company/watchReads.js";
import { growthAgentSource, growthSender } from "./growthDesk.js";
import { pageReader } from "../../src/growth/readPage.js";
import { pilotSigninResponse, signinTicketCheck } from "./pilotSignin.js";
import { canonicalHostResponse } from "./canonicalHost.js";
import { cfErrorResponse } from "./cfErrors.js";
import { mtaStsResponse } from "../../src/lib/mtaSts.js";
import { accessCerts, inboxDoors, inboxSessionRequest, withInboxSession } from "./inboxSession.js";
import { fetchWithoutHostLog, instrumentFetch } from "../../src/lib/tlsFailures.js";
import { withRequestLine } from "./requestLine.js";
import { addressKey, edgeLimit, networkKey, withAddressKey, type RateLimitBinding } from "./edgeLimit.js";
import { DecoyDesk, decoyResponse, noteDecoyPhrase, type DecoyRpc } from "./decoyDesk.js";
import type { Given } from "../../src/decoys/door.js";
import { directoryResponse, signedFetch } from "./webBotAuth.js";

// ASVS V9.2.5: every outbound call of this Worker that fails its TLS connection is logged (host and reason only).
instrumentFetch((event, f) => console.warn(JSON.stringify({ level: "warn", event, ...f })));

export interface Env extends GatewayEnv {
  RELAY: DurableObjectNamespace<RelayObject>;
  /** The runner's bearer token, set with `wrangler secret put RELAY_TOKEN` by the deploy (scripts/deploy.ts). */
  RELAY_TOKEN: string;
  /** P04-022: the next relay token while it is rotated in (`wrangler secret put RELAY_TOKEN_NEXT`); unset otherwise. */
  RELAY_TOKEN_NEXT?: string;
  /** D20: "on" turns on passkey sessions and the weekly viewer key (a plain var in wrangler.toml; off by default). */
  MFA_SESSIONS?: string;
  /** Airwallex's webhook signing secret, set by npm run cards -- webhook. Without it the webhook route answers 503. */
  AIRWALLEX_WEBHOOK_SECRET?: string;
  /** The secret of a new subscription while it takes over (P04-022): set by npm run cards -- webhook --replace, gone with --finish. */
  AIRWALLEX_WEBHOOK_SECRET_NEXT?: string;
  AIRWALLEX_REMOTE_AUTH_SECRET_NEXT?: string;
  /** Airwallex's shared secret for questions about a card charge (./cardAsk.ts), set by npm run cards -- remote-auth on. Without it that route answers 503, and Airwallex declines the charge. */
  AIRWALLEX_REMOTE_AUTH_SECRET?: string;
  /** Claude for Try Purser, and for /try/sign's live agents (Sonnet reads the invoice, Opus advises): a Worker secret
   *  Max sets himself; no script in this repo sets it (test/try-fx.test.ts). Without it the pages read by code alone,
   *  show a recorded output or fixed text, labelled. */
  ANTHROPIC_API_KEY?: string;
  /** Optional, not a secret: the owner's Cloudflare AI Gateway for Claude (../../src/lib/anthropicBase.ts); unset: api.anthropic.com. */
  ANTHROPIC_GATEWAY_URL?: string;
  /** Optional, off unless all three are set (../../src/lib/aiChain.ts): Claude through Amazon Bedrock when Anthropic's API is down. Plain vars, and one secret. */
  AI_BEDROCK_REGION?: string;
  AI_BEDROCK_MODELS?: string;
  AWS_BEARER_TOKEN_BEDROCK?: string;
  /** /try/sign's emergency switch for every live agent call (Sonnet and Opus): "off" (any case, trimmed) stops them;
   *  any other value, or none, leaves them on. Max sets it himself when needed (dashboard or wrangler); no script or
   *  config here does. */
  TRY_SIGN_AGENTS?: string;
  /** The switch's old name, still honoured: "off" here stops every live agent call too (a Worker deployed with it stays off). */
  TRY_SIGN_HAIKU?: string;
  /**
   * /try/sign's live FX quote (read-only, sandbox only): a Worker secret Max sets himself, from a scoped sandbox key
   * (Conversion: Write only); no script in this repo sets it (test/try-fx.test.ts). The client id.
   */
  AIRWALLEX_CLIENT_ID?: string;
  /** Its API key, the same way. Without both, /try/sign shows the main run's recorded quote, labelled, in no signature. */
  AIRWALLEX_API_KEY?: string;
  /**
   * The uptime monitor's alert channels (src/ops/uptime.ts CHANNEL_ENV; worker/src/uptimeDesk.ts): Worker secrets the
   * owner sets with wrangler secret put; no script or config in this repo sets them. Unset, the monitor still probes and
   * records, and says on /status/uptime.json that it cannot alert (fails closed and visibly).
   */
  UPTIME_EMAIL_WEBHOOK_URL?: string;
  UPTIME_EMAIL_WEBHOOK_TOKEN?: string;
  UPTIME_NTFY_URL?: string;
  UPTIME_NTFY_TOKEN?: string;
  UPTIME_SLACK_WEBHOOK_URL?: string;
  /**
   * The owner's channel for /business's pilot requests (worker/src/pilotDesk.ts, 10 Dec): an ntfy topic's https URL and,
   * when the topic needs one, its token; Worker secrets the owner sets with wrangler secret put, never in code or config.
   * Each stored request sends one notice there with its reference, the name and the work e-mail address. Unset: the
   * request is stored and answered all the same, and nobody is told.
   */
  PILOT_NTFY_URL?: string;
  PILOT_NTFY_TOKEN?: string;
  /** Pilot requests to Telegram and WhatsApp (worker/src/pilotDesk.ts pilotMessengers): Worker secrets, never in config. */
  PILOT_TELEGRAM_BOT_TOKEN?: string;
  /** The owner's inbox key for /inbox (worker/src/pilotDesk.ts inboxKey): a Worker secret, at least 32 characters. */
  PILOT_INBOX_KEY?: string;
  /** /inbox's Growth desk (./growthDesk.ts): "on" lets its agents ask Claude, within their own small daily budget; off when missing. */
  GROWTH_AGENTS?: string;
  /** Optional: a GitHub token that can only read public repositories, so Watch (./companyDesk.ts) is not turned away when it asks which scheduled checks failed. Sent to api.github.com only. */
  GITHUB_READ_TOKEN?: string;
  /** Who may open /inbox through Cloudflare Access (./inboxSession.ts ownerEmail), comma-separated: a secret, as it names people. Unset, nobody signs in that way. */
  PILOT_OWNER_EMAILS?: string;
  /**
   * The key pilot requests' sample invoices and optional fields are sealed under at rest (./pilotSeal.ts, 21 Dec 2026):
   * a Worker secret of at least 32 characters the owner sets with wrangler secret put. Unset: nothing is sealed, and
   * /inbox says so. Never the relay token (rotating it would lose what it sealed).
   */
  PILOT_SEAL_KEY?: string;
  /** The seal key before a rotation (docs/security/key-management.md): it opens what it sealed until the sweep has re-sealed it. */
  PILOT_SEAL_KEY_PREVIOUS?: string;
  /** /inbox opened by the owner's Cloudflare Access login (./inboxSession.ts): the team domain and the app's audience tag. */
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  PILOT_TELEGRAM_CHAT_ID?: string;
  PILOT_WHATSAPP_PHONE?: string;
  PILOT_WHATSAPP_APIKEY?: string;
  PILOT_DISCORD_WEBHOOK_URL?: string;
  /**
   * Sign-in to fill in the pilot form (./pilotSignin.ts, 20 Dec 2026): each provider's OAuth client, Worker secrets the
   * owner sets with `npx wrangler secret put` (worker/README.md). A provider without both is not offered.
   */
  OAUTH_GITHUB_CLIENT_ID?: string;
  OAUTH_GITHUB_CLIENT_SECRET?: string;
  OAUTH_GOOGLE_CLIENT_ID?: string;
  OAUTH_GOOGLE_CLIENT_SECRET?: string;
  OAUTH_MICROSOFT_CLIENT_ID?: string;
  OAUTH_MICROSOFT_CLIENT_SECRET?: string;
  /**
   * The pilot in 5 minutes (src/business/pilotTicket.ts, 21 Dec 2026): the secret shared with purser-try (the same value
   * there) that signs the ticket a signed-in visitor's page takes to /v1/pilot/start. Unset: no ticket, no pilot.
   */
  PILOT_TICKET_KEY?: string;
  /** The security log's sink (src/ops/logShip.ts; worker/src/logShipDesk.ts): a Logpush-compatible HTTPS endpoint and its
   *  bearer token, secrets the owner sets. Unset: nothing is shipped, and /status/uptime.json says log_shipping is off. */
  LOG_SINK_URL?: string;
  LOG_SINK_TOKEN?: string;
  /** "on" declares a live run (a plain var, off by default): /health then keeps the alarm however long the runner is silent. */
  LIVE_RUN?: string;
  /**
   * "on" when a runner is expected to sync to the relay (a plain var, off by default): /health/live then raises
   * runner_down when it stops. Off, the demo runner (retired 14 Nov 2026) is reported as retired and its silence is no
   * alarm; a security alarm still is (src/ops/publicHealth.ts retiredHealth). LIVE_RUN=on implies it.
   */
  RUNNER_EXPECTED?: string;
  /**
   * Who runs Purser (src/lib/legalEntity.ts, 21 Dec 2026): a JSON object, not a secret, that the owner sets
   * (worker/README.md); never committed. Parsed with zod: the footer's imprint line, /legal's imprint and /terms and
   * /dpa appear only while it parses. Unset or malformed: none of them, and /terms and /dpa answer 404.
   */
  PURSER_LEGAL_ENTITY?: string;
  /**
   * Web Bot Auth (./webBotAuth.ts): an Ed25519 private JWK that signs the hourly status checks and is published, public
   * part only, at /.well-known/http-message-signatures-directory; the _NEXT key while one is rotated in. Worker secrets the
   * owner makes with scripts/web-bot-auth-key.ts; no script or config here sets them. Unset: nothing signed, directory 404.
   */
  WEB_BOT_AUTH_KEY?: string;
  WEB_BOT_AUTH_KEY_NEXT?: string;
  /**
   * The rate limits per network address (./edgeLimit.ts): Cloudflare's rate limiting bindings (wrangler.jsonc
   * "ratelimits"), one per bucket. Absent (a test, a local run): the isolate's own token buckets alone.
   */
  EDGE_LIMIT_PILOT?: RateLimitBinding;
  EDGE_LIMIT_SIGNIN?: RateLimitBinding;
  EDGE_LIMIT_X402?: RateLimitBinding;
  EDGE_LIMIT_MARKDOWN?: RateLimitBinding;
  EDGE_LIMIT_TRY?: RateLimitBinding;
  EDGE_LIMIT_WEBHOOK?: RateLimitBinding;
  /** The commit (short sha) and build time scripts/deploy.ts stamps in as vars: never secrets. */
  GIT_SHA?: string;
  BUILT_AT?: string;
  /** The security log's alarm thresholds (a var), e.g. "auth_failures=20,rate_limited=100,window=300"; unset: the defaults (src/lib/securityEvents.ts). */
  SECURITY_ALARMS?: string;
  /** Where the short URL /go points (a plain var, an https URL; never an event token). Default: worker/src/go.ts. */
  TRY_GO_URL?: string;
  /** /x402/proof's testnet settlement (worker/src/x402.ts): "on" only with the owner's go; off by default. */
  X402_TESTNET_SETTLE?: string;
  /** /x402/proof's payee on Alta testnet; Northwind's business account when unset. */
  X402_PAY_TO?: string;
  /**
   * /metal's live mandate inspector (GET /api/metal/mandates, worker/src/metalInspector.ts): the Alta testnet RPC URL,
   * a Worker secret Max sets himself; no script in this repo sets it. Read-only calls, at most 500 a UTC day. Without it
   * the inspector answers the record's read of 12 November, labelled as recorded.
   */
  METAL_RPC_URL?: string;
  /** The inspector's switch: "off" (any case, trimmed) stops every call to the chain; any other value, or none, leaves it on. */
  METAL_INSPECTOR?: string;
  /**
   * /proof's "Check it on chain" (GET /api/alta/tx/<hash>, worker/src/altaTx.ts) reads with METAL_RPC_URL too, only the
   * transactions of the committed records; "off" here, or METAL_INSPECTOR "off", stops its calls.
   */
  ALTA_TX_CHECK?: string;
  /** "on": /try/sign's "talk the agent round" step (worker/src/talkRound.ts); off when missing. */
  TRY_TALK?: string;
  /**
   * The hands-on demo's engine, purser-try (cloud/wrangler.try.jsonc), as a service binding (wrangler.jsonc): /try and
   * the paths its page calls go there (./tryEngine.ts). Without it the site answers /try with its own page.
   */
  TRY_ENGINE?: Fetcher;
  /** Purser Cloud's live Airwallex tab (./awxRead.ts): "off" (any case, trimmed) stops every read; anything else, or none, leaves it on. */
  AWX_READ?: string;
  /**
   * /try's live FX quote (worker/src/awxFx.ts, the AwxFx entrypoint): "off" (any case, trimmed) stops every call to
   * Airwallex from it; any other value, or none, leaves it on. Max sets it himself when needed; no script here does.
   */
  AWX_FX?: string;
  /**
   * /try's sandbox payout (worker/src/awxPayout.ts): its own scoped sandbox key (transfers write, balances read), Worker
   * secrets Max sets himself; no script in this repo sets them. Without both, the existing sandbox key is used (Max may
   * widen it instead); purser-try's switch awx_payout keeps every payout off until it is set.
   */
  AIRWALLEX_PAYOUT_CLIENT_ID?: string;
  AIRWALLEX_PAYOUT_API_KEY?: string;
  /** The payout's switch on this Worker: "off" (any case, trimmed) stops every payout call; anything else leaves it to the key and purser-try's awx_payout. */
  AWX_PAYOUT?: string;
  /**
   * The agents' live sandbox cards (./awxCards.ts, the AwxCards entrypoint): "on" lets card writes and the purchase
   * simulation through (create a card, freeze or unfreeze it, set its limits). Off when missing; reads need only the key.
   */
  AWX_CARDS_WRITE?: string;
  /**
   * Web Push to the CFO's phone (./webPush.ts, docs/app/README.md): the VAPID key pair and its contact (mailto: or
   * https:), Worker secrets the owner sets (`npx tsx scripts/vapid-keys.ts` prints a pair); never in code or config.
   * Without all three the relay sends no push and the dashboard shows no "Notify me".
   */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  /** Decoys for programs that probe (../../src/decoys/door.ts), off when unset: a secret of at least 32 characters, never in config. */
  PURSER_DECOY_KEY?: string;
  /** Anything in it switches the decoys off at once, whatever PURSER_DECOY_KEY holds. */
  PURSER_DECOYS_STOP?: string;
}

/** /try's live quote may take this long at Airwallex; the engine waits at most 3 s for the whole answer (cloud/src/engine/liveFx.ts). */
const AWX_FX_TIMEOUT_MS = 2_500;

/** The try-sign instance's answer to the relay's /health: today's spend on its live agents. Not a public path. */
export const LIVE_AGENTS_PATH = "/internal/try-sign/live-agents";

export class RelayObject extends DurableObject<Env> implements DecoyRpc {
  // Each desk is made on its instance's first request, so an instance holds only its own desk's tables: the try-sign
  // instance never has the relay's, and is handed only the Airwallex sandbox key, inside a client that can do nothing but
  // ask for an FX quote (worker/src/fxQuote.ts), and the Anthropic key inside the functions that read the invoice and ask for the advice.
  private relay?: Relay;
  private tryDesk?: TryDesk;
  private trySign?: TrySignDesk;
  private x402?: X402Desk;
  private metal?: MetalInspector;
  private altaTx?: AltaTxDesk;
  private awxRead?: AwxReadDesk;
  private awxBooks?: AwxBadgeCache;
  private awxFx?: AwxFxDesk;
  private awxPayout?: AwxPayoutDesk;
  private status?: StatusDesk;
  private uptime?: UptimeDesk;
  private logShip?: LogShipDesk;
  private pilot?: PilotDesk;

  /** The "pilot" instance's desk (./pilotDesk.ts): /business's pilot requests, in this instance's own tables. */
  private pilotDesk(): PilotDesk {
    // The terms (src/lib/legalEntity.ts): asked for only while PURSER_LEGAL_ENTITY parses, as /terms is served only then.
    const terms = parseLegalEntity(this.env.PURSER_LEGAL_ENTITY) && PAGES.legalTerms ? PAGES.legalTerms : null;
    return (this.pilot ??= new PilotDesk(this.ctx.storage.sql, { adminToken: this.env.RELAY_TOKEN, botCheck: true, terms, signin: signinTicketCheck(this.env.RELAY_TOKEN), confirm: pilotConfirm(this.env as unknown as Record<string, unknown>, CONFIRM_TIMEOUT_MS), takesMail: mailDomainCheck((u, init) => fetch(u, init)), ...(typeof (this.env as unknown as Record<string, unknown>).PILOT_EMAIL_TO === "string" ? { owner: (this.env as unknown as Record<string, string>).PILOT_EMAIL_TO!.trim() } : {}), ...(this.env.PILOT_INBOX_KEY ? { inboxKey: this.env.PILOT_INBOX_KEY } : {}), ...(this.env.PILOT_SEAL_KEY ? { sealKey: this.env.PILOT_SEAL_KEY } : {}), ...(this.env.PILOT_SEAL_KEY_PREVIOUS ? { sealKeyPrevious: this.env.PILOT_SEAL_KEY_PREVIOUS } : {}), notify: pilotNotifier(this.env as unknown as Record<string, unknown>, (url, init) => fetch(url, init)), channels: pilotChannelReport(this.env as unknown as Record<string, unknown>),
      // The Growth desk behind the same key. It reads a company's page with the fetch that logs no host: the host names the company.
      growth: { agents: growthAgentSource(this.env, aiFetch(this.env)), page: pageReader((url, init) => fetchWithoutHostLog()(url, init)), sender: growthSender(this.env), work: PAGES.growthWork ?? [] },
      // The company desk: Watch asks the public health pages, GitHub and the registers, and this Worker's own probes.
      company: { get: (url, init) => fetch(url, init), uptime: () => this.env.RELAY.get(this.env.RELAY.idFromName("uptime")).uptimeStatus(), alarms: () => this.env.RELAY.get(this.env.RELAY.idFromName("uptime")).uptimeOpen(), seen: (ids) => this.env.RELAY.get(this.env.RELAY.idFromName("uptime")).uptimeSeen(ids), demoSpend: () => this.env.RELAY.get(this.env.RELAY.idFromName("try-sign")).demoSpend(new Date(Date.now() - 32 * 86_400_000).toISOString().slice(0, 10)), trySpend: () => this.env.RELAY.get(this.env.RELAY.idFromName("try")).trySpend(new Date(Date.now() - 32 * 86_400_000).toISOString().slice(0, 10)), deadlines: PAGES.deadlines ?? [], ...(this.env.GITHUB_READ_TOKEN ? { githubToken: this.env.GITHUB_READ_TOKEN } : {}),
        settings: settingsFrom(this.env as unknown as Record<string, unknown>, pilotChannelReport(this.env as unknown as Record<string, unknown>).channels.length, inboxDoors(this.env as unknown as Record<string, unknown>)) } }));
  }
  /** The hourly job's deletion of pilot requests past their 12 months, and sealing of rows stored plain (RPC from the cron trigger only). */
  async pilotPrune(): Promise<{ requests: number; sealed: { files: number; fields: number; who: number; failed: number; growth?: number; records?: number } }> {
    const desk = this.pilotDesk();
    const pruned = desk.prune();
    const sealed = await desk.sealPending();
    await desk.watchRun();
    return { ...pruned, sealed };
  }

  /** The "status" instance's desk (./statusDesk.ts): the hourly checks' rows, in this instance's own tables. */
  private statusDesk(): StatusDesk {
    // The Worker's global fetch: with global_fetch_strictly_public (wrangler.jsonc) it goes over the public internet,
    // as a visitor's request does, even to this Worker's own address.
    return (this.status ??= new StatusDesk(this.ctx.storage.sql, { fetch: signedFetch((url, init) => fetch(url, init), this.env.WEB_BOT_AUTH_KEY) }));
  }
  /** One round of the hourly checks, by RPC from the cron trigger only (no HTTP path reaches it). */
  async statusRun(): Promise<{ checks: number; passed: number }> {
    return this.statusDesk().run();
  }
  /** What /status and /status.json show: read only. */
  async statusSummary(): Promise<StatusSummary> {
    return this.statusDesk().summary();
  }

  /** The "uptime" instance's desk (./uptimeDesk.ts): the five-minute probes, the alerts and their notices. */
  private uptimeDesk(): UptimeDesk {
    return (this.uptime ??= new UptimeDesk(this.ctx.storage.sql, { fetch: (url, init) => fetch(url, init), env: this.env as unknown as Record<string, unknown> }));
  }
  /** One round of the uptime monitor, by RPC from the five-minute cron only (no HTTP path reaches it). */
  async uptimeRun(): Promise<{ probes: number; failed: number; notices: number; alerting_ok: boolean }> {
    return this.uptimeDesk().run();
  }
  /** The "relay" instance's security log (sec_log) to the owner's sink, by RPC from the five-minute cron only. */
  async securityShip(): Promise<ShipState> {
    // Which networks the decoys kept busy in the hours that are over, so that they go along.
    if (this.env.PURSER_DECOY_KEY) try { this.decoyDesk().tell(); } catch (e) { console.error(JSON.stringify({ level: "error", event: "decoys_not_told", error: e instanceof Error ? e.message.slice(0, 200) : "unknown" })); }
    return (this.logShip ??= new LogShipDesk(this.ctx.storage.sql, { env: this.env as unknown as Record<string, unknown>, fetch: (u, i) => fetch(u, i) })).run();
  }
  /** The last shipping outcome, for /status/uptime.json (never the sink's URL or token). */
  async securityShipState(): Promise<ShipState | null> {
    return (this.logShip ??= new LogShipDesk(this.ctx.storage.sql, { env: this.env as unknown as Record<string, unknown>, fetch: (u, i) => fetch(u, i) })).state();
  }
  /** What /status/uptime.json shows: read only (channel kinds, never their URLs or tokens). */
  async uptimeStatus(): Promise<UptimeStatus> {
    return this.uptimeDesk().status();
  }
  /** The alarms that stand and the owner's "Seen", by RPC from the pilot instance's desk behind /inbox only. */
  async uptimeOpen(): Promise<ReturnType<UptimeDesk["open"]>> { return this.uptimeDesk().open(); }
  /** What the live demo spent, by RPC from the pilot instance's desk behind /inbox only. */
  async demoSpend(day: string): Promise<ReturnType<TrySignDesk["spentSince"]>> { return this.trySignDesk().spentSince(day); }
  /** The same for the box for a visitor's task: the "try" instance's ledger. */
  async trySpend(day: string): Promise<ReturnType<TryDesk["spentSince"]>> { return this.tries().spentSince(day); }
  async uptimeSeen(ids: string[]): Promise<boolean> { return ids.map((id) => this.uptimeDesk().markSeen(id)).some(Boolean); }

  /** /try's sandbox payout, by RPC from the AwxFx entrypoint only: the "awx-payout" instance's desk, with the payout key inside its client. */
  private payoutDesk(): AwxPayoutDesk {
    // Its own payout key when both are set; else the Worker's existing sandbox key (widened by Max). Either way the
    // client's own allow-list (four sandbox calls) is the guard, not the key's scopes.
    const own = this.env.AIRWALLEX_PAYOUT_CLIENT_ID && this.env.AIRWALLEX_PAYOUT_API_KEY;
    const { id, key } = own
      ? { id: this.env.AIRWALLEX_PAYOUT_CLIENT_ID, key: this.env.AIRWALLEX_PAYOUT_API_KEY }
      : { id: this.env.AIRWALLEX_CLIENT_ID, key: this.env.AIRWALLEX_API_KEY };
    return (this.awxPayout ??= new AwxPayoutDesk(this.ctx.storage.sql, {
      rail: id && key ? new SandboxPayouts({ clientId: id, apiKey: key }) : null,
      off: (this.env.AWX_PAYOUT ?? "").trim().toLowerCase() === "off",
    }));
  }

  /** The gateway's memory of what it let through (./awxProof.ts), by RPC from the AwxGateway entrypoint only: the "awx-proof" instance. */
  private proofs?: ProofLedger;
  async awxProof<K extends keyof ProofMemory>(what: K, ...a: Parameters<ProofMemory[K]>): Promise<Awaited<ReturnType<ProofMemory[K]>>> {
    return await answer(withOld(this.proofLedger(), undefined), what, a) as Awaited<ReturnType<ProofMemory[K]>>;
  }
  /** The same first question under its name of before 27 December 2026: a Worker of that version still asks it while a deploy is under way. */
  async awxProofSeen(a: Parameters<ProofMemory["seen"]>[0]): Promise<string | null> { return this.awxProof("seen", a); }
  /** What that memory holds about one call, for the gateway's own Worker (./gatewayWorker.ts), by RPC from AwxProofMemory only. Read only. */
  async awxProofKnown(q: ProofQuestion): Promise<Carried> {
    return this.proofLedger().known(q);
  }
  private proofLedger(): ProofLedger { return (this.proofs ??= new ProofLedger(this.ctx.storage.sql)); }

  async awxPayoutCreate(a: PayoutAsk): Promise<PayoutAnswer> {
    return this.payoutDesk().payout(a);
  }
  /** The visitor's "Sandbox: move to PAID" for its company's own transfer (the sandbox's simulation). */
  async awxPayoutSimulate(a: { company: string; terms_sha256: string }): Promise<SimulateAnswer> {
    return this.payoutDesk().simulatePaid(a);
  }

  /**
   * /try's live FX quote, by RPC from the AwxFx entrypoint only (the Worker routes no request here): the "awx-fx"
   * instance's desk, with its own sandbox quote client (the key stays inside it) and its caps.
   */
  async awxFxQuote(a: AwxFxAsk): Promise<AwxFxAnswer> {
    const { AIRWALLEX_CLIENT_ID: id, AIRWALLEX_API_KEY: key } = this.env;
    this.awxFx ??= new AwxFxDesk(this.ctx.storage.sql, {
      source: id && key ? new SandboxQuotes({ clientId: id, apiKey: key, timeoutMs: AWX_FX_TIMEOUT_MS }) : null,
      off: (this.env.AWX_FX ?? "").trim().toLowerCase() === "off",
    });
    return this.awxFx.quote(a);
  }

  /** The awx-read instance's gateway to the Airwallex sandbox (./awxRead.ts), made on its first request. */
  private awxReadDesk(): AwxReadDesk {
    return (this.awxRead ??= new AwxReadDesk(this.ctx.storage.sql, { clientId: this.env.AIRWALLEX_CLIENT_ID, apiKey: this.env.AIRWALLEX_API_KEY, off: (this.env.AWX_READ ?? "").trim().toLowerCase() === "off" }));
  }

  /** The try-sign instance's desk, made on its first request (it holds only its own tables). */
  /** The box for a visitor's task (./try.ts), one per instance. */
  private tries(): TryDesk { return (this.tryDesk ??= new TryDesk(this.ctx.storage.sql, { anthropicKey: this.env.ANTHROPIC_API_KEY, anthropicBase: anthropicBaseUrl(this.env), fetcher: aiFetch(this.env) })); }
  private trySignDesk(): TrySignDesk {
    const { AIRWALLEX_CLIENT_ID: id, AIRWALLEX_API_KEY: key } = this.env;
    return (this.trySign ??= new TrySignDesk(this.ctx.storage.sql, {
      fx: id && key ? new SandboxQuotes({ clientId: id, apiKey: key }) : null,
      // Section 6: the runner's invoice reader (Sonnet), live; spec 6b: the Treasury agent's advice (Opus). Only
      // functions that make those calls: the desk never holds the key itself. Both under the switch and the budget.
      reader: invoiceReaderSource(this.env, aiFetch(this.env)),
      advisor: treasuryAdvisorSource(this.env, aiFetch(this.env)),
      // "Talk the agent round" (worker/src/talkRound.ts): only with TRY_TALK=on; under the same switch and budget.
      ...(this.env.TRY_TALK === "on" ? { talk: talkSource(this.env, aiFetch(this.env)) } : {}),
      // The recorded real outputs, built into the bundle, for when a live agent is unavailable.
      recorded: PAGES.tryAgentsRecorded ?? null,
      // 1.1: the main run's recorded rate, built in with the pages, for step 0's worst case.
      rate: PAGES.exposureRate ?? null,
    }));
  }

  /** The "relay" instance's desk, made on its first request. */
  private relayDesk(): Relay {
    const vapid = vapidFromEnv(this.env);
    return (this.relay ??= new Relay(this.ctx.storage.sql, {
      // The private key goes into the sender only; the relay holds the public key.
      ...(vapid ? { push: { publicKey: vapid.publicKey, send: pushSender(vapid) } } : {}),
      relayToken: this.env.RELAY_TOKEN, ...(this.env.RELAY_TOKEN_NEXT ? { relayTokenNext: this.env.RELAY_TOKEN_NEXT } : {}), webhookSecret: this.env.AIRWALLEX_WEBHOOK_SECRET, cardAskSecret: this.env.AIRWALLEX_REMOTE_AUTH_SECRET, ...(this.env.AIRWALLEX_WEBHOOK_SECRET_NEXT ? { webhookSecretNext: this.env.AIRWALLEX_WEBHOOK_SECRET_NEXT } : {}), ...(this.env.AIRWALLEX_REMOTE_AUTH_SECRET_NEXT ? { cardAskSecretNext: this.env.AIRWALLEX_REMOTE_AUTH_SECRET_NEXT } : {}), mfa: this.env.MFA_SESSIONS === "on", liveRun: this.env.LIVE_RUN === "on", runnerExpected: this.env.RUNNER_EXPECTED === "on" || this.env.LIVE_RUN === "on", build: { sha: this.env.GIT_SHA ?? null, built_at: this.env.BUILT_AT ?? null },
      ...(this.env.SECURITY_ALARMS ? { securityAlarms: this.env.SECURITY_ALARMS } : {}),
      // /health's live agents: read from the try-sign instance, where their spend is kept (code review, 13 Nov).
      liveAgents: async () => {
        const r = await this.env.RELAY.get(this.env.RELAY.idFromName("try-sign")).fetch(`https://relay.internal${LIVE_AGENTS_PATH}`);
        return r.ok ? ((await r.json()) as LiveAgentsSpend | null) : null;
      },
    }));
  }

  /** The decoys' count and their phrases (./decoyDesk.ts), in the "relay" instance, by RPC only. */
  private decoys?: DecoyDesk;
  private decoyDesk(): DecoyDesk {
    const relay = this.relayDesk();
    return (this.decoys ??= new DecoyDesk(this.ctx.storage.sql, { note: (...a) => { relay.note(...a); }, env: this.env as unknown as Record<string, unknown>, fetch: (url, init) => fetch(url, init) }));
  }
  async decoyGiven(g: Given): Promise<{ address: number; all: number }> { return this.decoyDesk().given(g); }
  async decoyPhrase(a: { phrase: string; network: string; path: string }): Promise<void> { return this.decoyDesk().phrase(a); }

  override fetch(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname;
    // The relay's /health asks the try-sign instance for today's spend on its live agents. LIVE_AGENTS_PATH reaches an
    // instance only from the relay's own (the Worker routes no outside request to it).
    if (path === LIVE_AGENTS_PATH) return Promise.resolve(Response.json(this.trySignDesk().spentToday()));
    // /business's pilot requests (./pilotDesk.ts): their own instance, their own tables.
    if (isPilotPath(path)) return this.pilotDesk().fetch(req);
    if (isTrySignPath(path)) return this.trySignDesk().fetch(req);
    if (isX402Path(path)) return (this.x402 ??= new X402Desk(this.ctx.storage.sql, { settle: this.env.X402_TESTNET_SETTLE, payTo: this.env.X402_PAY_TO })).fetch(req);
    // The mandate inspector's own instance holds only the RPC URL and the switch, inside the desk.
    if (path === METAL_INSPECTOR_PATH) return (this.metal ??= new MetalInspector(this.ctx.storage.sql, { rpcUrl: this.env.METAL_RPC_URL, off: inspectorOff(this.env.METAL_INSPECTOR) ? "switched off" : null, recorded: PAGES.metalRecorded ?? null })).fetch(req);
    // "Check it on chain" (./altaTx.ts): its own instance holds the same RPC URL, its own cache and count of calls.
    if (isAltaTxPath(path)) return (this.altaTx ??= new AltaTxDesk(this.ctx.storage.sql, { rpcUrl: this.env.METAL_RPC_URL, off: altaTxOff(this.env.ALTA_TX_CHECK, this.env.METAL_INSPECTOR) ? "switched off" : null, targets: PAGES.altaTxTargets ?? [] })).fetch(req);
    // Purser Cloud's live Airwallex reads (./awxRead.ts): their own instance, reached only through the AwxRead entrypoint.
    if (path === AWX_READ_PATH) return this.awxReadDesk().fetch(req);
    // The reconciliation badge on /proof and Home (./awxBooks.ts): the same instance's reads, kept 5 minutes.
    // Its own instance ("awx-books"): it can only ask the gateway's instance for the financial view, and answers counts.
    if (isAwxBooksPath(path)) return awxBooksResponse(req, (this.awxBooks ??= booksCache(async () => (await this.env.RELAY.get(this.env.RELAY.idFromName("awx-read")).fetch(`https://relay.internal${AWX_READ_PATH}?view=financial`)).json())));
    if (path === "/api/try") return this.tries().fetch(req);
    return this.relayDesk().fetch(req);
  }
}

/**
 * Purser Cloud's way to the Airwallex sandbox (14 Nov): a named entrypoint that only a service binding reaches
 * (cloud/wrangler.try.jsonc, AWX_READ with entrypoint "AwxRead"); no HTTP request can call it, and the Worker routes
 * no outside path to AWX_READ_PATH. It answers one read-only view at a time (./awxRead.ts): never a key, never a token.
 */
export class AwxRead extends WorkerEntrypoint<Env> {
  async read(view: string): Promise<AwxReadAnswer | { error: string }> {
    if (!isAwxView(view)) return { error: "no such view" };
    const r = await this.env.RELAY.get(this.env.RELAY.idFromName("awx-read")).fetch(`https://relay.internal${AWX_READ_PATH}?view=${view}`);
    return (await r.json()) as AwxReadAnswer;
  }

  /** The live Airwallex events feed (./awxEvents.ts): the same public answer /awx-live/events.json gives. */
  async events(): Promise<AwxEventsAnswer | { error: string }> {
    const r = await this.env.RELAY.get(this.env.RELAY.idFromName("relay")).fetch(`https://relay.internal${AWX_EVENTS_PATH}`);
    return r.ok ? ((await r.json()) as AwxEventsAnswer) : { error: "no answer" };
  }
}

/**
 * The named entrypoint purser-try binds to (cloud/wrangler.try.jsonc, AWX_FX): one method, a live Airwallex sandbox
 * quote for a test company, or a fixed reason. A named entrypoint has no public URL: only a Worker bound to it calls it.
 */
export class AwxFx extends WorkerEntrypoint<Env> {
  private payoutStub() {
    return this.env.RELAY.get(this.env.RELAY.idFromName("awx-payout"));
  }
  async quote(a: AwxFxAsk): Promise<AwxFxAnswer> {
    return this.env.RELAY.get(this.env.RELAY.idFromName("awx-fx")).awxFxQuote(a);
  }
  /** Step 2: one sandbox transfer for a test company's signed payment (worker/src/awxPayout.ts), or a fixed reason. */
  async payout(a: PayoutAsk): Promise<PayoutAnswer> {
    // The platform freeze (src/lib/platformFreeze.ts): nothing is sent.
    if (kitFrozen(this.env.PLATFORM_FREEZE)) return { ok: false, reason: "switched_off" };
    return this.payoutStub().awxPayoutCreate(a);
  }
  /** Step 2's labelled "Sandbox: move to PAID": the sandbox's own simulation of the company's transfer. */
  async payoutSimulate(a: { company: string; terms_sha256: string }): Promise<SimulateAnswer> {
    if (kitFrozen(this.env.PLATFORM_FREEZE)) return { ok: false, reason: "switched_off" };
    return this.payoutStub().awxPayoutSimulate(a);
  }
}

/** The bank gateway as the site Worker still offers it, and its memory of proofs, read by the gateway's own Worker (./siteGateway.ts). */
export { AwxGateway, AwxProofMemory } from "./siteGateway.js";

/** The pilot requests for Purser Cloud's admin page (./pilotInbox.ts): its service binding only; the inbox key stays here. */
export class PilotInbox extends WorkerEntrypoint<Env> {
  async ask(a: { op: string; reference?: string; status?: string; delivery?: { outcome: string; why: string; at: number } }): Promise<PilotInboxAnswer> {
    // As the desk itself judges it (./pilotDesk.ts): the relay token counts only while no inbox key is set.
    const own = this.env.PILOT_INBOX_KEY?.trim() ?? "";
    return askDesk((req) => this.env.RELAY.get(this.env.RELAY.idFromName("pilot")).fetch(req), own.length >= INBOX_KEY_MIN ? own : this.env.RELAY_TOKEN, a);
  }
}

/**
 * The agents' live sandbox cards (14 Nov): the named entrypoint purser-try binds to (cloud/wrangler.try.jsonc,
 * AWX_CARDS). No HTTP request reaches it. One method; every call to Airwallex on the card allow-list
 * (src/airwallex/cardGate.ts); the answer carries the last four digits at most, never a key, a token or card data.
 */
let cardsDesk: AwxCardsDesk | undefined;
export class AwxCards extends WorkerEntrypoint<Env> {
  async ask(a: CardsAsk): Promise<CardsAnswer> {
    if (kitFrozen(this.env.PLATFORM_FREEZE) && !CARD_OPS_THROUGH_FREEZE.has(String((a as { op?: unknown }).op))) return { ok: false, code: "writes_off", reason: KIT_FROZEN_WORDS, status: 503 };
    cardsDesk ??= new AwxCardsDesk({ AIRWALLEX_CLIENT_ID: this.env.AIRWALLEX_CLIENT_ID, AIRWALLEX_API_KEY: this.env.AIRWALLEX_API_KEY, AWX_CARDS_WRITE: this.env.AWX_CARDS_WRITE });
    return cardsDesk.ask(a);
  }
}

export default {
  /** Hourly (wrangler.jsonc triggers.crons): the synthetic checks behind /status (src/ops/syntheticChecks.ts). Every
   *  five minutes (UPTIME_CRON): the uptime monitor alone (./uptimeDesk.ts, src/ops/uptime.ts). */
  async scheduled(controller, env, ctx): Promise<void> {
    if (controller.cron === UPTIME_CRON) { ctx.waitUntil(env.RELAY.get(env.RELAY.idFromName("uptime")).uptimeRun().then(() => undefined)); ctx.waitUntil(env.RELAY.get(env.RELAY.idFromName("relay")).securityShip().then(() => undefined)); return; }
    ctx.waitUntil(env.RELAY.get(env.RELAY.idFromName("status")).statusRun().then(() => undefined));
    // Pilot requests are kept 12 months (src/business/pilotRequest.ts): the hourly job deletes the older ones.
    ctx.waitUntil(env.RELAY.get(env.RELAY.idFromName("pilot")).pilotPrune().then(() => undefined));
  },
  /** Every request, with one request line of Purser's own (./requestLine.ts): method, path without its query, status,
   *  time. Cloudflare's invocation logs are off (wrangler.jsonc), so no URL query, header or visitor location is logged. */
  fetch(req, env, ctx): Promise<Response> {
    return withRequestLine(req, async () => pageAsMade(req, withSiteBaseline(await siteFetch(req, env, ctx))));
  },
} satisfies ExportedHandler<Env>;

/** The site's routing, behind the request line. */
async function siteFetch(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
  // A login phrase from a decoy, tried anywhere on the site: told beside the answer, which it does not change (./decoyDesk.ts).
  const tried = env.PURSER_DECOY_KEY ? noteDecoyPhrase(req, env) : null;
  if (tried && ctx) ctx.waitUntil(tried);
  // Plain http goes to https before anything else (v1.7.0; never a local host: ../../src/lib/httpsRedirect.ts).
  const toHttps = httpsRedirect(req);
  if (toHttps) return toHttps;
  // mta-sts.purseragent.com: the MTA-STS policy and nothing else (../../src/lib/mtaSts.ts).
  const mtaSts = mtaStsResponse(req);
  if (mtaSts) return mtaSts;
  // Purser's pages for Cloudflare's own error screens, the templates the zone's Error Pages read (./cfErrors.ts).
  const cfError = await cfErrorResponse(req);
  if (cfError) return cfError;
  // On the workers.dev address, where the zone's WAF, rate limit and Page Shield do not run: a public page answers 301
  // to purseragent.com and the pilot form's steps 421; machine endpoints and the passkey pages stay (./canonicalHost.ts).
  const offZone = canonicalHostResponse(req);
  if (offZone) return offZone;
  // Rate limits per network address, before the route runs (./edgeLimit.ts): the pilot form, the sign-in, x402, the
  // Markdown twin, Try Purser and the webhook; the counters' keys are an HMAC of the address under a daily key, never the address.
  const limit = await edgeLimit(req, { secret: env.RELAY_TOKEN, env: env as unknown as Record<string, unknown> });
  if (limit.refused) return limit.refused;
  // /go: the short URL under the QR code, 302 to the hands-on demo (TRY_GO_URL, or its default).
  const go = goResponse(req, env.TRY_GO_URL);
  if (go) return go;
  // /airwallex's live block: the agents' cards at the Airwallex sandbox, read only, last four digits only (./agentCardsLive.ts).
  if (new URL(req.url).pathname === AGENT_CARDS_PATH && req.method === "GET") {
    cardsDesk ??= new AwxCardsDesk({ AIRWALLEX_CLIENT_ID: env.AIRWALLEX_CLIENT_ID, AIRWALLEX_API_KEY: env.AIRWALLEX_API_KEY, AWX_CARDS_WRITE: env.AWX_CARDS_WRITE });
    const desk = cardsDesk;
    const body = await agentCardsLive((a) => desk.ask(a), { off: (env.AWX_READ ?? "").trim().toLowerCase() === "off" });
    // The Worker's baseline on every answer (./core.ts COMMON_HEADERS); surface review, 21 Dec 2026: it had only two of them.
    return Response.json(body, { headers: { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8" } });
  }
  // A public page as Markdown to an agent that asks for it (./core.ts markdownResponse), /try's included.
  const markdown = markdownResponse(req, PAGES);
  if (markdown) return markdown;
  // /try and its page's calls, to purser-try when the binding is there (./tryEngine.ts): the request as it came.
  const tryEngine = tryEngineResponse(req, env.TRY_ENGINE);
  if (tryEngine) return withLegalFooter(await tryEngine, parseLegalEntity(env.PURSER_LEGAL_ENTITY));
  // /status and /status.json: the hourly checks, read from their own instance (./statusDesk.ts).
  const status = await statusResponse(req, env);
  if (status) return status;
  // /status/uptime.json: the five-minute uptime monitor and its objectives, read from its instance (./uptimeDesk.ts).
  const uptime = await uptimeResponse(req, env);
  if (uptime) return uptime;
  // /openapi.json and /.well-known/x402: where an agent finds the paid x402 endpoints, test money (./agentCommerce.ts).
  const commerce = agentCommerceResponse(req);
  if (commerce) return commerce;
  // Web Bot Auth's key directory, signed by its keys at request time (./webBotAuth.ts); 404 while no key is set.
  const botKeys = await directoryResponse(req, env);
  if (botKeys) return botKeys;
  sayLegalEntity(env.PURSER_LEGAL_ENTITY);
  const page = pageResponse(req, PAGES, { sha: env.GIT_SHA ?? null, legalEntity: env.PURSER_LEGAL_ENTITY ?? null, now: new Date() });
  // /inbox behind Cloudflare Access: a checked Access token gives the page a session cookie (./inboxSession.ts).
  if (page) return withInboxSession(req, page, env as unknown as Record<string, unknown>, accessKeys, Date.now());
  const path = new URL(req.url).pathname;
  // /try/sign's test worlds (TRY_SIGN_ENABLED, baked into the bundle): their own instance, their own tables; with
  // the feature off every one of its paths is a 404, before the relay sees it.
  const trySign = trySignRoute(path, PAGES);
  if (trySign) return trySign === "desk" ? env.RELAY.get(env.RELAY.idFromName("try-sign")).fetch(req) : trySignNotFound();
  // /x402/proof and /api: one x402 desk, one nonce table (./x402.ts).
  if (isX402Path(path)) return env.RELAY.get(env.RELAY.idFromName("x402")).fetch(req);
  // /metal's mandate inspector in its own instance: its cache and its daily count of calls stay apart.
  if (path === METAL_INSPECTOR_PATH) return env.RELAY.get(env.RELAY.idFromName("metal-inspector")).fetch(req);
  // /proof's "Check it on chain" in its own instance: its cache and its daily count stay apart.
  if (isAltaTxPath(path)) return env.RELAY.get(env.RELAY.idFromName("alta-tx")).fetch(req);
  // Try Purser runs in its own instance: its storage and its load stay apart from the approvals.
  if (path === "/api/try") return env.RELAY.get(env.RELAY.idFromName("try")).fetch(req);
  // /health and /health/live are the relay's too: it knows when the runner last synced (B7).
  // The live Airwallex badge (./awxBooks.ts): its own instance, which asks the gateway for one view; never the gateway itself.
  if (isAwxBooksPath(path)) return env.RELAY.get(env.RELAY.idFromName("awx-books")).fetch(req);
  // Sign-in to fill in the pilot form (./pilotSignin.ts): stateless, its state in a signed cookie; no Durable Object.
  // The trial's ticket carries the site's terms while they are live, so its start records the same clickwrap (21 Dec 2026).
  const signin = await pilotSigninResponse(req, env as unknown as Record<string, unknown>, { secret: env.RELAY_TOKEN, fetch: (url, init) => fetch(url, init), terms: parseLegalEntity(env.PURSER_LEGAL_ENTITY) && PAGES.legalTerms ? PAGES.legalTerms : null });
  if (signin) return signin;
  // /business's pilot requests and the owner's read of them (./pilotDesk.ts): the "pilot" instance, never the relay's.
  // With /inbox's session cookie, the owner paths get the inbox key added here (./inboxSession.ts), never in the page.
  // Its own ten-minute window counts the address key (./edgeLimit.ts), never the network address itself.
  if (isPilotPath(path)) {
    const ip = req.headers.get("cf-connecting-ip"), ipKey = limit.key ?? await addressKey(ip, env.RELAY_TOKEN, Date.now());
    return env.RELAY.get(env.RELAY.idFromName("pilot")).fetch(withAddressKey(await inboxSessionRequest(req, env as unknown as Record<string, unknown>, Date.now()), ipKey, await networkKey(ip, env.RELAY_TOKEN, Date.now())));
  }
  // /health's build is this Worker's own, the deployed version, whatever the relay instance still runs (./healthBuild.ts).
  if (path === "/health" || path === "/health/live") return withWorkerBuild(await env.RELAY.get(env.RELAY.idFromName("relay")).fetch(req), { sha: env.GIT_SHA ?? null, built_at: env.BUILT_AT ?? null });
  // Nothing above has this path. For a program that probes, a decoy in place of the 404 it would get below, where the owner
  // switched them on; it has no address of the relay's (test/decoys-routes.test.ts), and what fails in it is that 404.
  const decoy = await decoyResponse(req, env, ctx);
  if (decoy) return decoy;
  if (path.startsWith("/api/") || path === "/hooks/airwallex" || path === CARD_ASK_PATH || path === AWX_EVENTS_PATH) return env.RELAY.get(env.RELAY.idFromName("relay")).fetch(req);
  return notFoundResponse(PAGES, { sha: env.GIT_SHA ?? null, legalEntity: env.PURSER_LEGAL_ENTITY ?? null, now: new Date() });
}

/** A refused PURSER_LEGAL_ENTITY, said once per isolate, without its values (src/lib/legalEntity.ts). */
let legalEntitySaid = false;
function sayLegalEntity(raw: string | undefined): void {
  const why = legalEntitySaid ? null : legalEntityProblem(raw);
  if (why) { legalEntitySaid = true; console.warn(JSON.stringify({ level: "warn", event: "legal_entity.refused", why })); }
}

/** The Access team's public keys, read at most hourly (./inboxSession.ts). */
const accessKeys = accessCerts((url, init) => fetch(url, init));

/** The uptime monitor's cron (wrangler.jsonc triggers.crons): every five minutes. */
export const UPTIME_CRON = "*/5 * * * *";
export const UPTIME_PATH = "/status/uptime.json";

/** /status/uptime.json from the "uptime" instance; null for any other request. 503 when it cannot be read. */
async function uptimeResponse(req: Request, env: Env): Promise<Response | null> {
  if ((req.method !== "GET" && req.method !== "HEAD") || new URL(req.url).pathname !== UPTIME_PATH) return null;
  const headers = { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
  try {
    const [status, ship] = await Promise.all([env.RELAY.get(env.RELAY.idFromName("uptime")).uptimeStatus(), env.RELAY.get(env.RELAY.idFromName("relay")).securityShipState().catch(() => null)]);
    // The security log's shipping (./logShipDesk.ts): ok, why not, the backlog. Never the sink's URL or token.
    const log_shipping = ship ? { ok: ship.ok, problem: ship.problem, last_ok_at: ship.last_ok_at, backlog: ship.backlog, shipped_total: ship.shipped_total } : { ok: false, problem: "not run yet", last_ok_at: null, backlog: null, shipped_total: 0 };
    return Response.json({ ...status, log_shipping }, { headers });
  } catch {
    return Response.json({ error: "the uptime monitor could not be read just now" }, { status: 503, headers });
  }
}

/** /status.json, and /status with its checks' card filled in, from the "status" instance; null for any other request. */
async function statusResponse(req: Request, env: Env): Promise<Response | null> {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  const path = new URL(req.url).pathname;
  if (path !== "/status" && path !== "/status.json") return null;
  let summary: StatusSummary | null;
  try {
    summary = await env.RELAY.get(env.RELAY.idFromName("status")).statusSummary();
  } catch {
    summary = null;
  }
  if (path === "/status.json") {
    return summary
      ? Response.json(summary, { headers: { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8" } })
      : Response.json({ error: "the hourly checks could not be read just now" }, { status: 503, headers: { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8" } });
  }
  return PAGES.status ? pageResponse(req, { ...PAGES, status: withChecks(PAGES.status, summary) }, { sha: env.GIT_SHA ?? null, legalEntity: env.PURSER_LEGAL_ENTITY ?? null, now: new Date() }) : null;
}
