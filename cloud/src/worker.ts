// The Worker's entry point: HTTP (the API), e-mail (Cloudflare Email Routing) and the scheduled job (retention purge,
// housekeeping, expired staged exports). Bindings and secrets come from cloud/wrangler.jsonc and `wrangler secret put`; nothing secret is in git.

import { sendAlarmPushes } from "./alarmPush.js";
import { markOldAccounts, tokenOldAccounts } from "./accountMarks.js";
import { remindDueReviews } from "./accessReviewSign.js";
import { useDemoCompanyFile } from "./guest/seedFile.js";
import { runMonthlyDigests } from "./monthlyDigest.js";
import { noticeModelChanges } from "./agentModels.js";
import { freezeState } from "./platformFreeze.js";
import { ensureSchema, handle, startDueActs, type CloudEnv } from "./app.js";
import { receiveEmail, type InboundEmail } from "./mail.js";
import { deleteAtServices, runCopiesElsewhere } from "./copiesElsewhere.js";
import { purgeExpired } from "./privacy.js";
import { sweepExports } from "./exports.js";
import { warnExpiringKeys } from "./keyExpiry.js";
import { pruneSessions } from "./sessions.js";
import { pruneSpentStates } from "./spentStates.js";
import { pruneIdempotency } from "./idempotency.js";
import { fieldKeyring, resealAll } from "./sealedFields.js";
import { asSealedFiles, cloudBlobs } from "./sealedFiles.js";
import { pruneBrowserReports } from "./browserReports.js";
import { alarmLookBacks } from "./platformActs.js";
import { pruneKeyUses } from "./keyUse.js";
import { pruneProofs } from "./dpop.js";
import { alarmPlacements } from "./engine/placed.js";
import { prunePlaces } from "./newPlace.js";
import { pruneApprovalBrowsers } from "./sameBrowser.js";
import { noteSealingChanges } from "./sealingChange.js";
import { useSealingKeys } from "./sealingEnv.js";
import { adminDoorOf } from "./adminDoor.js";
import { openedEnv, SettingsRefused, type WrappedEnv } from "./wrappedEnv.js";
import { useCloudPqSecret } from "./pqSigning.js";
import { loadCompositePq } from "../../src/crypto/compositeSig.js";
import { loadXwing } from "../../src/crypto/xwingLean.js";
import { runSecurityCheckpoints } from "./securityCheckpoints.js";
import { hybridWrapDeks } from "./tenantDek.js";
import { forwardAllEvidence } from "./evidenceSink.js";
import { pruneRecoveryRequests, retryRecoveryRevocations } from "./recovery.js";
import { tellAnnounced } from "./announcedTold.js";
import { runMailEnds } from "./mailEnds.js";
import { elsewhere, otherReader, useDeployment, type Placed } from "./aiReader.js";
import { pruneAgreements, useBedrockSetting, useMailSetting } from "./pilotAgreement.js";
import { pruneKyb } from "./pilotKyb.js";
import { seedSanctionsList } from "./sanctionsList.js";
import { readKeyModels } from "./keyModels.js";
import { renewSanctionsList } from "./sanctionsRenewal.js";
import { pruneSecurityLog } from "./securityLog.js";
import { d1Sql, type D1Like, type R2Like, type Sql } from "./store.js";
import { ENGINE_MODE, engineStubs, type EngineNamespace } from "./engine/client.js";
import { placementLookup, placementSetting } from "./engine/placement.js";
import { withinRate } from "./auth.js";
import { pruneAutopilot, runAutopilot } from "./edge/autopilot.js";
import { runScheduledCheckpoints } from "./checkpointSchedule.js";
import { consumeMail, enqueueMail, requeueWaitingMail, type MailQueue, type QueuedMessage } from "./edge/inbox.js";
import { countsOf, countUp, pruneCounts, writeCounts } from "./edge/stats.js";
import { forgetChanges } from "./pendingChanges.js";
import { sweepTry } from "./try/sweep.js";
import { dropOldSalts } from "./try/start.js";
import { negotiateClaudeOf } from "./try/negotiateRoutes.js";
import { claudeAskModel } from "./ask/model.js";
import { anthropicBaseUrl } from "../../src/lib/anthropicBase.js";
import { aiFetch, aiStatus } from "../../src/lib/aiChain.js";
import { aiTeller } from "./aiOutage.js";
import { askWithFallback, workersAiAskModel, workersAiFrom, type WorkersAi } from "./ask/fallback.js";
import { expireStale } from "./engine/spend.js";
import { dropClosedKeys } from "./closing.js";
import { keyCheckClock } from "./askKey.js";
import { paydayClock } from "./payday.js";
import { runPilotEnds } from "./pilotEnd.js";
import { runPilotDrip } from "./pilotProgram.js";
import { logEvent } from "./log.js";
import { GUARD_CRON, guardCron } from "./guard.js";
import { pruneBaselines } from "./guardBaselines.js";
import { startDue } from "./looseningWait.js";
import { landLeaves } from "./eraseNow.js";
import type { ConnectEnv } from "./connect.js";
import { endLeftConnections } from "./connectEnd.js";
import type { OidcEnv } from "./oidc.js";
import type { AlertProviders } from "./alerts.js";
import { mailOf } from "./mailOut.js";
import type { SendEmailBinding } from "../../worker/src/pilotMail.js";
import { forRequest } from "./hostOrigin.js";
import type { AwxReadBinding } from "./awxLive.js";
import type { AwxReadPort } from "./claude/awxCodemode.js";
import type { GatewayRecordPort } from "./gatewayRecord.js";
import { takeMailEvents } from "./mailEvents.js";
import type { PilotInboxPort } from "./pilotAsks.js";
import type { CardsPort } from "./agentCards.js";
import { decoysOf } from "../../src/decoys/door.js";
import { tellDecoys } from "./decoyBook.js";
import { passConfigFrom } from "./walletPass.js";
import { httpsRedirect } from "../../src/lib/httpsRedirect.js";
import { pageAsMade } from "../../src/lib/pageAsMade.js";
import { sweepCloudLogs } from "./storeSweep.js";
import { sweepCloudBlobs } from "./blobSweep.js";
import { observeAdminKeys } from "./adminKeys.js";
import { integrityKeys, type IntegrityKeys } from "./integrityKeys.js";
import { instrumentFetch } from "../../src/lib/tlsFailures.js";
import { withBaseline } from "./baseHeaders.js";

// ASVS V9.2.5: every outbound call of this Worker that fails its TLS connection is logged (host and reason only).
instrumentFetch((event, f) => logEvent("warn", event, f));

import { shipSecurityLog } from "./logShip.js";
import { platformStorageOf } from "./storageQuota.js";

export interface Bindings extends Pick<WrappedEnv, "PURSER_SETTINGS_KMS_KEY" | "PURSER_SETTINGS_AWS_ACCESS_KEY_ID" | "PURSER_SETTINGS_AWS_SECRET_ACCESS_KEY" | "PURSER_SETTINGS_GCP_SERVICE_ACCOUNT"> {
  DB: D1Like;
  /** The documents' R2 bucket. Absent (a deployment without R2, cloud/wrangler.try.jsonc): they are kept in D1 (./blobsSql.ts). */
  DOCS?: R2Like;
  SESSION_SECRET: string;
  /**
   * The session secret before a PLANNED rotation, while sessions it signed may still be live (8 hours at most). Never set
   * it when rotating after a leak: it keeps the leaked secret valid. After a leak, rotate without it, so every session ends.
   */
  SESSION_SECRET_PREVIOUS?: string;
  /** The old single admin token: no deployment takes it any more (adminPasskeys below), so it is unset or on its way out. */
  ADMIN_TOKEN_SHA256?: string;
  /** The platform admin keys: "id:sha256:scopes:last-day" entries (npm run cloud:admin-key), set with wrangler secret put ADMIN_KEYS. */
  ADMIN_KEYS?: string;
  /** Cloudflare Access in front of the platform's routes (./adminDoor.ts): the team domain and the app's audience tag. No secrets; both or neither. */
  ADMIN_ACCESS_TEAM_DOMAIN?: string;
  ADMIN_ACCESS_AUD?: string;
  /** The one address the platform owner's log-in code goes to (./adminMail.ts); a var, no secret. */
  ADMIN_MAIL?: string;
  /** v1.7.0: signs the A2A Agent Card (./cardSignature.ts); absent, the card is served unsigned and says so. */
  PURSER_CLOUD_CARD_KEY?: string;
  RP_ID: string;
  ORIGIN: string;
  MAIL_DOMAIN?: string;
  /** The security log's alarm thresholds (a var), e.g. "auth_failures=20,rate_limited=100,window=300"; unset: the defaults. */
  SECURITY_ALARMS?: string;
  /** The ids (kHONEY..., never the tokens) of the honeytokens that are planted, separated by commas: a secret, never in config, or the traps are told. */
  HONEYTOKEN_IDS?: string;
  /** The operator's ntfy topic for security alarms (cloud/src/alarmPush.ts), admin sign-ins and testers' feedback (cloud/src/app.ts): Worker secrets, never in config. */
  OPERATOR_NTFY_URL?: string;
  /** A second topic, told only when a security alarm comes back unseen (cloud/src/alarmPush.ts); a secret. */
  OPERATOR_SECOND_NTFY_URL?: string;
  /** The ids of the honeytokens the owner planted, comma-separated (cloud/src/alarmPush.ts); a secret. */
  PLANTED_HONEYTOKENS?: string;
  /** 18 Dec 2026: a Cloudflare token that may edit the Email Routing rules of MAIL_ZONE_ID (./mailRoute.ts); a secret. */
  MAIL_ROUTE_TOKEN?: string;
  /** The zone that holds MAIL_DOMAIN (an id, not a secret). */
  MAIL_ZONE_ID?: string;
  OPERATOR_NTFY_TOKEN?: string;
  /** Decoys for programs that probe (../../src/decoys/door.ts), off when unset: a secret of at least 32 characters, never in config. */
  PURSER_DECOY_KEY?: string;
  /** Anything in it switches the decoys off at once, whatever PURSER_DECOY_KEY holds. */
  PURSER_DECOYS_STOP?: string;
  /**
   * Cloudflare's rate limiting binding (ASVS V11.1.4; wrangler "ratelimits"): counted by Cloudflare per address before
   * the Worker reads anything, across isolates. Absent (tests, an old config): the Worker's own limits in D1 only.
   */
  EDGE_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> };
  /** The deployed version, shown by /v1/health (a var set at deploy, e.g. the commit). */
  VERSION?: string;
  /** The commit (short sha) and build time scripts/deploy.ts stamps in as vars: never secrets. */
  GIT_SHA?: string;
  BUILT_AT?: string;
  /** Workers static assets (cloud/public, filled by npm run cloud:pdfjs): pdf.js for the console's invoice view. */
  ASSETS?: { fetch(req: Request): Promise<Response> };
  /** The site Worker (kit11), for its public font: /assets/inter.woff2 is the same file the console uses. */
  SITE?: { fetch(req: Request): Promise<Response> };
  /** The company engines' Durable Object (cloud/src/engine/object.ts), and the switch that turns the /v1/engine routes on: "test_money". */
  ENGINE?: EngineNamespace;
  ENGINE_MODE?: string;
  /**
   * The integrity keys (posture review, 4 Dec; ./integrityKeys.ts): the engine's audit checkpoint secret
   * (./engine/checkpoints.ts) and the passkey enrolment seal key (src/passkey/seal.ts, read in the engine's
   * process.env). Here only whether each is set is read, for GET /v1/health and GET /v1/status.
   */
  PURSER_CLOUD_CHECKPOINT_KEY?: string;
  PURSER_ENROLMENT_SEAL_KEY?: string;
  /** "off": no nightly autopilot (cloud/src/edge/autopilot.ts). Unset: it runs with the daily job wherever the engine is on. */
  AUTOPILOT?: string;
  /** Cloudflare Queues: inbound e-mail filed into the company's engine (cloud/src/edge/inbox.ts). Unbound: mail waits for the runner. */
  INBOX_QUEUE?: MailQueue;
  /** The most MB of files for every company together (./storageQuota.ts); unset: 5 GiB. Lower where the database's own limit is. */
  STORAGE_PLATFORM_MB?: string;
  /** "off": no daily counters, and GET /v1/stats answers 404 (cloud/src/edge/stats.ts). Unset: on. */
  STATS?: string;
  /** "on": the hands-on demo's routes (/v1/try, cloud/src/try/); at run time its switches decide, and a missing one is off. */
  HANDS_ON?: string;
  /** "production": a deployment with no samples (ASVS V14.2.2; cloud/src/app.ts CloudEnv.production). */
  DEPLOYMENT?: string;
  /**
   * "1": no file that stands unencrypted is read, for any company, whatever the database says (./sealedFiles.ts, ./engine/
   * fileKey.ts). Set by the owner once docs/security/key-management.md says every company's older files are encrypted.
   */
  PURSER_PLAIN_FILES_REFUSED?: string;
  /** "on": the engine may call Claude (with its key, under the demo's caps). */
  ENGINE_CLAUDE?: string;
  /** Who reads and who keeps the data on a host outside Cloudflare (./aiReader.ts). No Worker has one. */
  ELSEWHERE?: Placed["ELSEWHERE"];
  /** The demo's own capped Claude key (a secret, set by hand on purser-try); only whether it is set is read here. */
  KIT11_ANTHROPIC_API_KEY?: string;
  /**
   * Optional, not a secret: the owner's Cloudflare AI Gateway for Claude, https://gateway.ai.cloudflare.com/v1/<account
   * id>/<gateway>/anthropic (../../src/lib/anthropicBase.ts). Unset or malformed: Claude is called at api.anthropic.com.
   */
  ANTHROPIC_GATEWAY_URL?: string;
  /**
   * 21 Dec 2026, optional, off unless configured (../../src/lib/aiChain.ts): Claude through Amazon Bedrock when Anthropic's
   * API is down, slow or rate-limited. Plain vars AI_BEDROCK_REGION (e.g. eu-central-1) and AI_BEDROCK_MODELS (JSON:
   * Purser's model id to the Bedrock model or inference profile id), and one secret, AWS_BEARER_TOKEN_BEDROCK (a Bedrock
   * API key, wrangler secret put). All three or none: a partial or malformed set leaves the hop off and logs one word.
   */
  AI_BEDROCK_REGION?: string;
  AI_BEDROCK_MODELS?: string;
  AWS_BEARER_TOKEN_BEDROCK?: string;
  /**
   * Optional, off unless configured (./ask/fallback.ts): Ask Purser's fallback model on Workers AI, for the chat only,
   * labelled "Fallback model". The binding (wrangler: "ai": { "binding": "AI" }) and the plain var with its model id.
   */
  AI?: WorkersAi;
  AI_FALLBACK_WORKERS_AI_MODEL?: string;
  /** The security log's sink (../../src/ops/logShip.ts): a Logpush-compatible HTTPS endpoint and its bearer token,
   *  secrets the owner sets with wrangler secret put. Unset: nothing is shipped and every run logs log_shipping.off. */
  LOG_SINK_URL?: string;
  LOG_SINK_TOKEN?: string;
  /** Sentinel Guard's triage model (cloud/src/guard.ts): one of the evaluated models; unset, the pinned default. */
  GUARD_MODEL?: string;
  /** "off" keeps Sentinel Guard on its detectors alone even with a key; any other value lets it triage when the key is set. */
  GUARD_TRIAGE?: string;
  /**
   * "hourly": this deployment has no five-minute cron, so Sentinel Guard passes once an hour, with the hourly job, and GET
   * /v1/health waits that long before it says that the guard is silent (./monitor.ts guardSilentMs). Unset, any other word,
   * and the production deployment always: the five-minute rhythm.
   */
  GUARD_EVERY?: string;
  /** The hands-on demo's bot check secret (cloud/src/try/botCheck.ts); a secret set by hand, read only by that check. */
  TRY_BOTCHECK_SECRET?: string;
  /** Cloudflare Turnstile's secret key for the /try start (cloud/src/try/turnstile.ts); a secret set by hand, read only by that check. */
  TURNSTILE_SECRET?: string;
  /**
   * The pilot in 5 minutes (cloud/src/try/pilotFive.ts): the ticket's secret shared with the site's Worker (the same
   * value as kit11's PILOT_TICKET_KEY) and the share links' own secret; both set by hand, at least 32 characters.
   */
  PILOT_TICKET_KEY?: string;
  PILOT_SHARE_KEY?: string;
  /**
   * Connecting a company's own accounts by OAuth (cloud/src/connect.ts, docs/real-customers.md), off unless
   * PURSER_OAUTH_CONNECT is "on": the sealing key (32 bytes, base64) and, per provider, the OAuth application Purser
   * registered there. All secrets (wrangler secret put); the redirect URI is <ORIGIN>/v1/connect/<provider>/callback.
   */
  PURSER_OAUTH_CONNECT?: string;
  OAUTH_TOKEN_KEY?: string;
  /** During a rotation of OAUTH_TOKEN_KEY only: the key before it, which opens what it sealed and seals nothing (./sealed.ts). */
  OAUTH_TOKEN_KEY_PREVIOUS?: string;
  /** A planned change without the old value at hand: the next key beside the current one, and its public id from the owner's own copy (./sealingChange.ts). */
  OAUTH_TOKEN_KEY_NEXT?: string;
  OAUTH_TOKEN_KEY_NEXT_ID?: string;
  /**
   * The post-quantum layer of each company's data keys (12 Dec 2026; ./tenantDek.ts): an X-Wing (X25519 + ML-KEM-768)
   * key, 32 random bytes in base64. Set: every data key is wrapped hybrid (new ones at once, the rest on use and by the
   * daily job). The previous one only during its rotation. Unset: data keys stay wrapped by OAUTH_TOKEN_KEY alone.
   */
  PURSER_DEK_PQ_KEY?: string;
  PURSER_DEK_PQ_KEY_PREVIOUS?: string;
  /** Its planned change, the same way. */
  PURSER_DEK_PQ_KEY_NEXT?: string;
  PURSER_DEK_PQ_KEY_NEXT_ID?: string;
  /**
   * "1": no data key wrapped classically only (w1) is read or written for any company (./tenantDek.ts): the no-downgrade
   * anchor outside the database. The owner sets it once the daily job logs tenant_deks_hybrid_wrapped with
   * classical_left 0.
   */
  PURSER_DEK_CLASSICAL_REFUSED?: string;
  PURSER_SEALING_KEYS_LOST?: string;
  /** "on": accounts as marks under each company's own key (./sealingEnv.ts). */
  PURSER_SEAL_ACCOUNTS?: string;
  /** During a rotation of PURSER_CLOUD_CHECKPOINT_KEY: the one before it, whose composite keys still verify (./pqSigning.ts). */
  PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS?: string;
  /** The ML-DSA half's own secret (cloud/src/engine/checkpoints.ts; also of the key log, the approval log, the exports and the security checkpoints, ./pqSigning.ts), made apart from the one above; and the one before it, only while it changes. */
  PURSER_CLOUD_CHECKPOINT_PQ_KEY?: string;
  PURSER_CLOUD_CHECKPOINT_PQ_KEY_PREVIOUS?: string;
  /**
   * Purser's own IAM principal for companies' AWS KMS keys (./tenantKeys.ts, docs/security/byok.md): an access key
   * allowed only kms:GenerateDataKey and kms:Decrypt, on keys in other accounts whose key policy names it. Both secrets;
   * unset: "Your own key" does not offer AWS KMS.
   */
  BYOK_AWS_ACCESS_KEY_ID?: string;
  BYOK_AWS_SECRET_ACCESS_KEY?: string;
  AIRWALLEX_OAUTH_CLIENT_ID?: string;
  AIRWALLEX_OAUTH_CLIENT_SECRET?: string;
  AIRWALLEX_PARTNER_WEBHOOK_SECRET?: string;
  /** The next one while it is being replaced: set, changed at Airwallex, then moved to the name above (docs/security/key-management.md). */
  AIRWALLEX_PARTNER_WEBHOOK_SECRET_NEXT?: string;
  MONEYBIRD_OAUTH_CLIENT_ID?: string;
  MONEYBIRD_OAUTH_CLIENT_SECRET?: string;
  /** The accounting systems each company connects itself (Settings, "Connect Xero" and so on): the app the platform registered once at each. */
  XERO_OAUTH_CLIENT_ID?: string;
  XERO_OAUTH_CLIENT_SECRET?: string;
  QUICKBOOKS_OAUTH_CLIENT_ID?: string;
  QUICKBOOKS_OAUTH_CLIENT_SECRET?: string;
  EXACT_OAUTH_CLIENT_ID?: string;
  EXACT_OAUTH_CLIENT_SECRET?: string;
  /**
   * Approval alerts (cloud/src/alerts.ts). WhatsApp through Twilio: the account SID and auth token (secrets) and the
   * WhatsApp sender (the sandbox's number in a demo). E-mail through Resend: its API key (a secret) and the From address;
   * without those two through Cloudflare's Email Sending (./mailOut.ts): the binding ALERT_EMAIL, no key, and its sender's
   * address ALERT_EMAIL_SENDER (a var). Unset: those channels record no_provider; Slack, Teams and the signed webhook need nothing here.
   * ALERTS_LIVE_MONEY "on" drops the [TEST MONEY] mark, for a company that pays with real money (none does yet).
   */
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_WHATSAPP_FROM?: string;
  RESEND_API_KEY?: string;
  ALERT_EMAIL_FROM?: string;
  ALERT_EMAIL?: SendEmailBinding;
  ALERT_EMAIL_SENDER?: string;
  ALERTS_LIVE_MONEY?: string;
  /**
   * Sign in with Google, Microsoft, GitHub or Apple (cloud/src/oidc.ts): the OpenID Connect clients the platform registers once;
   * each person then links their own account in Settings. All secrets (wrangler secret put); a provider whose settings
   * are not all set is off. Redirect URI: <ORIGIN>/v1/auth/oidc/<provider>/callback.
   */
  OIDC_GOOGLE_CLIENT_ID?: string;
  OIDC_GOOGLE_CLIENT_SECRET?: string;
  OIDC_MICROSOFT_CLIENT_ID?: string;
  OIDC_MICROSOFT_CLIENT_SECRET?: string;
  /** X-PLAN-008: the certificate credential for private_key_jwt (secrets): its x5t#S256 thumbprint and RSA PKCS#8 key. */
  OIDC_MICROSOFT_CERT_THUMBPRINT_S256?: string;
  OIDC_MICROSOFT_CERT_KEY?: string;
  /** "common" (the default), "organizations" or one directory's id. */
  OIDC_MICROSOFT_TENANT?: string;
  /** Apple: the Services ID, the team id, the Sign in with Apple key's id and its private key (the .p8 file's text). */
  OIDC_APPLE_CLIENT_ID?: string;
  /** GitHub: an OAuth app of its own (its callback is this cloud's, not the pilot form's). */
  OIDC_GITHUB_CLIENT_ID?: string;
  OIDC_GITHUB_CLIENT_SECRET?: string;
  OIDC_APPLE_TEAM_ID?: string;
  OIDC_APPLE_KEY_ID?: string;
  OIDC_APPLE_PRIVATE_KEY?: string;
  /**
   * Apple Wallet passes for the agents' cards (./walletPass.ts): the Pass Type ID, the Apple Developer team id, the Pass
   * Type ID certificate and its private key (PEM), Apple's WWDR intermediate (PEM). Secrets; all five or no pass at all.
   */
  PASS_TYPE_ID?: string;
  TEAM_ID?: string;
  PASS_CERT_PEM?: string;
  PASS_KEY_PEM?: string;
  PASS_WWDR_PEM?: string;
  /**
   * How many hours a new or recovered approval key waits before it approves (review finding 2): 72 when unset; this
   * deployed Worker never takes less than 24 (cloud/src/engine/routes.ts coolingOffMs). A /try test company waits 0.
   */
  APPROVAL_KEY_COOLING_HOURS?: string;
  /** Hours a new or changed alert target, webhook or chat hook hears nothing unless a second owner confirms it (./activation.ts): 24 when unset. */
  ALERT_TARGET_DELAY_HOURS?: string;
  /** Where a company made from now on gets its engine object: "eu" (unset: the default) or "global" (./engine/placement.ts). Existing companies keep theirs. */
  ENGINE_JURISDICTION?: string;
  /** The site Worker's read-only Airwallex sandbox gateway (kit11's AwxRead entrypoint, a service binding): the live Airwallex tab. */
  AWX_READ?: AwxReadBinding;
  /** The agents' live Airwallex sandbox cards (cloud/src/agentCards.ts): kit11's AwxCards entrypoint, a service binding. */
  AWX_CARDS?: CardsPort;
  /** kit11's Airwallex gateway (AwxGateway entrypoint, a service binding): /mcp/airwallex reads the sandbox through it (GET only). */
  AWX_GATEWAY?: AwxReadPort & GatewayRecordPort;
  /** kit11's PilotInbox entrypoint, a service binding: who asked for a pilot, for the platform's own page (./pilotAsks.ts). */
  PILOT_INBOX?: PilotInboxPort;
}

/** What approval alerts are sent with: Twilio for WhatsApp, and Resend or Cloudflare for e-mail (./mailOut.ts), each only when all its settings are there. */
export function alertsOf(b: Bindings): AlertProviders {
  const email = mailOf(b, (url, init) => fetch(url, init));
  return {
    ...(b.TWILIO_ACCOUNT_SID && b.TWILIO_AUTH_TOKEN && b.TWILIO_WHATSAPP_FROM ? { twilio: { accountSid: b.TWILIO_ACCOUNT_SID, authToken: b.TWILIO_AUTH_TOKEN, whatsappFrom: b.TWILIO_WHATSAPP_FROM } } : {}),
    ...(email ? { email } : {}),
    testMoney: b.ALERTS_LIVE_MONEY !== "on",
  };
}

/** The OAuth connection configuration, or none (the default: the /v1/connect routes answer 404). */
export function connectOf(b: Bindings): ConnectEnv | undefined {
  if (b.PURSER_OAUTH_CONNECT !== "on") return undefined;
  if (!b.OAUTH_TOKEN_KEY) throw new Error("PURSER_OAUTH_CONNECT is on but OAUTH_TOKEN_KEY is not set (wrangler secret put OAUTH_TOKEN_KEY)");
  const client = (provider: string, id?: string, secret?: string) => (id && secret ? { clientId: id, clientSecret: secret, redirectUri: `${b.ORIGIN.replace(/\/$/, "")}/v1/connect/${provider}/callback` } : undefined);
  const airwallex = client("airwallex", b.AIRWALLEX_OAUTH_CLIENT_ID, b.AIRWALLEX_OAUTH_CLIENT_SECRET);
  const moneybird = client("moneybird", b.MONEYBIRD_OAUTH_CLIENT_ID, b.MONEYBIRD_OAUTH_CLIENT_SECRET);
  const xero = client("xero", b.XERO_OAUTH_CLIENT_ID, b.XERO_OAUTH_CLIENT_SECRET);
  const quickbooks = client("quickbooks", b.QUICKBOOKS_OAUTH_CLIENT_ID, b.QUICKBOOKS_OAUTH_CLIENT_SECRET);
  const exact = client("exact", b.EXACT_OAUTH_CLIENT_ID, b.EXACT_OAUTH_CLIENT_SECRET);
  return { tokenKey: b.OAUTH_TOKEN_KEY, ...(b.OAUTH_TOKEN_KEY_PREVIOUS ? { tokenKeyPrevious: b.OAUTH_TOKEN_KEY_PREVIOUS } : {}), ...(b.OAUTH_TOKEN_KEY_NEXT && b.OAUTH_TOKEN_KEY_NEXT_ID ? { tokenKeyNext: b.OAUTH_TOKEN_KEY_NEXT, tokenKeyNextId: b.OAUTH_TOKEN_KEY_NEXT_ID } : {}), fetch: (i, init) => fetch(i, init), clients: { ...(airwallex ? { airwallex } : {}), ...(moneybird ? { moneybird } : {}), ...(xero ? { xero } : {}), ...(quickbooks ? { quickbooks } : {}), ...(exact ? { exact } : {}) },
    ...(b.AIRWALLEX_PARTNER_WEBHOOK_SECRET ? { airwallexWebhookSecret: b.AIRWALLEX_PARTNER_WEBHOOK_SECRET, ...(b.AIRWALLEX_PARTNER_WEBHOOK_SECRET_NEXT ? { airwallexWebhookSecretNext: b.AIRWALLEX_PARTNER_WEBHOOK_SECRET_NEXT } : {}) } : {}) };
}

/** The OpenID Connect sign-in clients that are fully configured, or none (then /v1/auth/oidc lists no provider). */
export function oidcOf(b: Bindings): OidcEnv | undefined {
  const clients: OidcEnv["clients"] = {
    ...(b.OIDC_GOOGLE_CLIENT_ID && b.OIDC_GOOGLE_CLIENT_SECRET ? { google: { clientId: b.OIDC_GOOGLE_CLIENT_ID, clientSecret: b.OIDC_GOOGLE_CLIENT_SECRET } } : {}),
    // With the certificate credential set, Microsoft uses private_key_jwt and the client secret is not read (X-PLAN-008).
    ...(b.OIDC_MICROSOFT_CLIENT_ID && b.OIDC_MICROSOFT_CERT_THUMBPRINT_S256 && b.OIDC_MICROSOFT_CERT_KEY
      ? { microsoft: { clientId: b.OIDC_MICROSOFT_CLIENT_ID, certificate: { thumbprintS256: b.OIDC_MICROSOFT_CERT_THUMBPRINT_S256, privateKeyPem: b.OIDC_MICROSOFT_CERT_KEY }, tenant: b.OIDC_MICROSOFT_TENANT || "common" } }
      : b.OIDC_MICROSOFT_CLIENT_ID && b.OIDC_MICROSOFT_CLIENT_SECRET ? { microsoft: { clientId: b.OIDC_MICROSOFT_CLIENT_ID, clientSecret: b.OIDC_MICROSOFT_CLIENT_SECRET, tenant: b.OIDC_MICROSOFT_TENANT || "common" } } : {}),
    ...(b.OIDC_GITHUB_CLIENT_ID && b.OIDC_GITHUB_CLIENT_SECRET ? { github: { clientId: b.OIDC_GITHUB_CLIENT_ID, clientSecret: b.OIDC_GITHUB_CLIENT_SECRET } } : {}),
    ...(b.OIDC_APPLE_CLIENT_ID && b.OIDC_APPLE_TEAM_ID && b.OIDC_APPLE_KEY_ID && b.OIDC_APPLE_PRIVATE_KEY ? { apple: { clientId: b.OIDC_APPLE_CLIENT_ID, apple: { teamId: b.OIDC_APPLE_TEAM_ID, keyId: b.OIDC_APPLE_KEY_ID, privateKeyPem: b.OIDC_APPLE_PRIVATE_KEY } } } : {}),
  };
  return Object.keys(clients).length ? { clients, fetch: (i, init) => fetch(i, init) } : undefined;
}

/** The part of the Workers runtime's ExecutionContext used here: work that may finish after the answer is sent. */
interface Waits { waitUntil(p: Promise<unknown>): void }

/** In a run that is not the five-minute one: how long the guard waits for each job before it, and the jobs after it for the guard. */
const BEFORE_GUARD_MS = 60_000, GUARD_MS = 5 * 60_000;

let integrityLogged = false;

/** Which integrity keys are unset where the engine runs (never a value); logged once per isolate while one is. */
export function integrityOf(b: Bindings): IntegrityKeys {
  const k = integrityKeys(b, !!b.ENGINE && b.ENGINE_MODE === ENGINE_MODE);
  if (!k.ok && !integrityLogged) {
    integrityLogged = true;
    logEvent("warn", "integrity_keys_unset", { unset: k.unset.map((u) => u.name).join(","), broken: (k.broken ?? []).map((u) => u.name).join(",") });
  }
  return k;
}

/** The post-quantum code this isolate's secrets call for, loaded once (a dynamic import; src/crypto/compositeSig.ts, xwingLean.ts). */
async function cloudPqLibs(b: Bindings): Promise<void> {
  if (b.PURSER_CLOUD_CHECKPOINT_KEY) await loadCompositePq();
  if (b.PURSER_DEK_PQ_KEY) await loadXwing();
}

/**
 * Ask Purser's model: Claude through the fallback chain (Anthropic, then Bedrock where configured), then, only for this
 * chat and only where the owner set it, a Workers AI model, labelled. Sentinel Guard's triage never gets the latter.
 */
function askModelOf(b: Bindings, key: string, sql: Sql) {
  const w = workersAiFrom(b);
  return askWithFallback(claudeAskModel(key, aiFetch(b, { told: aiTeller(sql) }), anthropicBaseUrl(b)), w ? workersAiAskModel(w.ai, w.model) : null);
}

/** The operator's own topics. A reminder can go out with a request as well as on the clock, so the second one is in every env. */
export const topicsOf = (b: Bindings): Pick<CloudEnv, "operatorNtfy" | "operatorSecond"> => ({
  ...(b.OPERATOR_NTFY_URL ? { operatorNtfy: { url: b.OPERATOR_NTFY_URL, ...(b.OPERATOR_NTFY_TOKEN ? { token: b.OPERATOR_NTFY_TOKEN } : {}) } } : {}),
  ...(b.OPERATOR_SECOND_NTFY_URL ? { operatorSecond: { url: b.OPERATOR_SECOND_NTFY_URL } } : {}),
});

/**
 * A deployment's settings as every handler below takes them: opened, and with who reads and keeps the data settled
 * (./aiReader.ts). Where another AI than Claude reads, no key and no road to Claude is left in them, so no question to it,
 * Ask Purser's and the guard's included, can go to a company that the lists do not name.
 */
export async function opened(b: Bindings): Promise<Bindings> {
  b = await openedEnv(b);
  useDeployment(b);
  return otherReader() ? { ...b, ENGINE_CLAUDE: undefined, KIT11_ANTHROPIC_API_KEY: undefined, AI_BEDROCK_REGION: undefined, AI: undefined } as Bindings : b;
}

function envOf(b: Bindings): CloudEnv {
  if (!b.SESSION_SECRET || b.SESSION_SECRET.length < 32) throw new Error("SESSION_SECRET is not set (wrangler secret put SESSION_SECRET)");
  // Where Claude's second route is on, the agreement gate asks for Amazon's row of the register too (./pilotAgreement.ts).
  useBedrockSetting(Boolean(b.AI_BEDROCK_REGION && b.AI_BEDROCK_MODELS && b.AWS_BEARER_TOKEN_BEDROCK));
  // And for Resend's row only where Resend sends the mail (./mailOut.ts).
  useMailSetting(alertsOf(b).email?.name === "cloudflare");
  // Post-quantum (12 Dec 2026; docs/security/post-quantum.md): the composite (Ed25519 + ML-DSA-65) keys of its export manifests, security-event checkpoints and webhooks.
  useCloudPqSecret(b.PURSER_CLOUD_CHECKPOINT_KEY ?? null, b.PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS ?? null, b.PURSER_CLOUD_CHECKPOINT_PQ_KEY ?? null, b.PURSER_CLOUD_CHECKPOINT_PQ_KEY_PREVIOUS ?? null);
  const assets = b.ASSETS;
  useDemoCompanyFile(assets ? (path) => assets.fetch(new Request(new URL(path, b.ORIGIN))) : null);
  const sql = d1Sql(b.DB);
  // The keys that seal the webhook secret, alert targets and chat hooks (./sealedFields.ts) and every company's files
  // (./sealedFiles.ts) at rest: the tokens' key, its hybrid wrap, and which KMS a company's own key may be in.
  useSealingKeys(b, sql);
  const connect = connectOf(b);
  const oidc = oidcOf(b);
  const walletPass = passConfigFrom(b), decoys = decoysOf(b);
  return { ...(decoys ? { decoys } : {}), ...(walletPass ? { walletPass } : {}), sql, blobs: cloudBlobs(b, sql), sessionSecret: b.SESSION_SECRET, ...(b.SESSION_SECRET_PREVIOUS && b.SESSION_SECRET_PREVIOUS.length >= 32 ? { sessionSecretPrevious: b.SESSION_SECRET_PREVIOUS } : {}), adminTokenSha256: b.ADMIN_TOKEN_SHA256 ?? "", ...(b.ADMIN_KEYS ? { adminKeys: b.ADMIN_KEYS } : {}), ...(b.PURSER_CLOUD_CARD_KEY ? { agentCardKey: b.PURSER_CLOUD_CARD_KEY } : {}), rpId: b.RP_ID, origin: b.ORIGIN, mailDomain: b.MAIL_DOMAIN ?? "", ...(b.STORAGE_PLATFORM_MB ? { platformStorage: platformStorageOf(b.STORAGE_PLATFORM_MB) } : {}), ...(b.SECURITY_ALARMS ? { securityAlarms: b.SECURITY_ALARMS } : {}), ...(b.HONEYTOKEN_IDS ? { honeytokenIds: b.HONEYTOKEN_IDS } : {}), ...(b.EDGE_LIMIT ? { edgeLimit: b.EDGE_LIMIT } : {}), // Every deployed cloud, the try-it one too (25 Dec 2026): an admin key alone does nothing (ASVS V2.5.4, V4.3.1, V2.2.4).
    adminPasskeys: "required" as const, ...(b.ADMIN_MAIL ? { adminMail: b.ADMIN_MAIL } : {}), adminDoor: adminDoorOf(b), ...(b.DEPLOYMENT === "production" ? { noSamples: true } : {}),
    version: b.GIT_SHA ?? b.VERSION ?? "dev", build: { sha: b.GIT_SHA ?? null, built_at: b.BUILT_AT ?? null }, outbound: (url: string, init: RequestInit) => fetch(url, init), ...(b.MAIL_ROUTE_TOKEN && b.MAIL_ZONE_ID && b.MAIL_DOMAIN ? { mailRoute: { token: b.MAIL_ROUTE_TOKEN, zoneId: b.MAIL_ZONE_ID, domain: b.MAIL_DOMAIN, worker: "purser-cloud" } } : {}), ...(b.PLANTED_HONEYTOKENS ? { plantedTokens: b.PLANTED_HONEYTOKENS } : {}), ...topicsOf(b),
    ...(assets || b.SITE ? { asset: async (path: string) => {
      // The fonts (the console's and the full demo's Inter and Mona Sans) come from the site Worker (the same files it
      // serves); when it has none, and for everything else, from this Worker's assets.
      if (/^\/assets\/(inter|mona-sans)\.woff2$/.test(path) && b.SITE) {
        const r = await b.SITE.fetch(new Request(new URL(path, "https://kit11.site"))).catch(() => null);
        if (r?.ok || !assets) return r ?? new Response("not found", { status: 404 });
      }
      return assets ? assets.fetch(new Request(new URL(path, b.ORIGIN))) : new Response("not found", { status: 404 });
    } } : {}),
    ...(b.ENGINE && b.ENGINE_MODE === ENGINE_MODE ? { engine: engineStubs(b.ENGINE, placementLookup(sql)), engineJurisdiction: placementSetting(b.ENGINE_JURISDICTION), ...(b.HANDS_ON === "on" ? { tryIt: { claude: b.ENGINE_CLAUDE === "on" && !!b.KIT11_ANTHROPIC_API_KEY, ...(b.TRY_BOTCHECK_SECRET ? { botSecret: b.TRY_BOTCHECK_SECRET } : {}), ...(b.TURNSTILE_SECRET ? { turnstileSecret: b.TURNSTILE_SECRET, siteverify: (url: string, init: RequestInit) => fetch(url, init) } : {}), ...(b.PILOT_TICKET_KEY ? { pilotTicketKey: b.PILOT_TICKET_KEY } : {}), ...(b.PILOT_SHARE_KEY ? { pilotShareKey: b.PILOT_SHARE_KEY } : {}) } } : {}) } : {}),
    // 21 Dec 2026: every Claude call through the fallback chain (../../src/lib/aiChain.ts): bounded retries on 429/5xx/529,
    // a breaker a hop, and Claude on Bedrock next where the owner configured it. The negotiation keeps its own deterministic
    // fallback (the recorded negotiation, labelled); it gets no other model.
    ...(b.ENGINE && b.ENGINE_MODE === ENGINE_MODE && b.HANDS_ON === "on" ? { negotiateClaude: negotiateClaudeOf(sql, b.ENGINE_CLAUDE, b.KIT11_ANTHROPIC_API_KEY, aiFetch(b, { told: aiTeller(sql) }), anthropicBaseUrl(b)) } : {}),
    // Ask Purser (cloud/src/ask/): Claude with the demo's capped key where the engine may call Claude; its switches and
    // caps decide at run time. The secrets are handed over only so no answer can ever contain them.
    // With Claude unreachable, a Workers AI model may answer the chat, labelled (./ask/fallback.ts), where the owner set it.
    // Where a host names another model for it, that one alone: the pages there say whose it is.
    ...(elsewhere()?.ask ? { askModel: elsewhere()!.ask } : b.ENGINE_CLAUDE === "on" && b.KIT11_ANTHROPIC_API_KEY ? { askModel: askModelOf(b, b.KIT11_ANTHROPIC_API_KEY, sql) } : {}),
    ai: (refused) => aiStatus(b, { refused, claude: b.ENGINE_CLAUDE === "on" && !!b.KIT11_ANTHROPIC_API_KEY, workersAi: workersAiFrom(b, () => undefined) !== null }),
    // The pilot page says whether Claude reads here, and if not, which var and secret the operator sets (never a value).
    pilotClaude: { engine_claude: b.ENGINE_CLAUDE === "on" || !!otherReader(), key: !!b.KIT11_ANTHROPIC_API_KEY || !!otherReader() },
    askSecrets: [b.SESSION_SECRET, ...(b.KIT11_ANTHROPIC_API_KEY ? [b.KIT11_ANTHROPIC_API_KEY] : []), ...(b.AWS_BEARER_TOKEN_BEDROCK ? [b.AWS_BEARER_TOKEN_BEDROCK] : [])],
    guard: { ...(b.GUARD_MODEL ? { model: b.GUARD_MODEL } : {}), triage: !!b.KIT11_ANTHROPIC_API_KEY && b.GUARD_TRIAGE !== "off", hourly: b.GUARD_EVERY === "hourly" && b.DEPLOYMENT !== "production" },
    edge: { stats: b.STATS !== "off" }, production: true, integrity: integrityOf(b), ...(b.APPROVAL_KEY_COOLING_HOURS && /^\d{1,4}$/.test(b.APPROVAL_KEY_COOLING_HOURS) ? { approvalKeyCoolingHours: Number(b.APPROVAL_KEY_COOLING_HOURS) } : {}), ...(b.ALERT_TARGET_DELAY_HOURS && /^\d{1,3}$/.test(b.ALERT_TARGET_DELAY_HOURS) ? { targetActivationHours: Number(b.ALERT_TARGET_DELAY_HOURS) } : {}), ...(connect ? { connect } : {}), ...(oidc ? { oidc } : {}), alerts: alertsOf(b), ...(b.AWX_READ ? { awxRead: b.AWX_READ } : {}), ...(b.AWX_CARDS ? { awxCards: b.AWX_CARDS } : {}), ...(b.AWX_GATEWAY ? { awxGateway: b.AWX_GATEWAY } : {}), ...(b.PILOT_INBOX ? { pilotInbox: b.PILOT_INBOX } : {}) };
}

export default {
  async fetch(req: Request, b: Bindings, ctx?: Waits): Promise<Response> {
    // Plain http goes to https before anything else (v1.7.0; never a local host: ../../src/lib/httpsRedirect.ts).
    const toHttps = httpsRedirect(req);
    if (toHttps) return withBaseline(toHttps);
    // The passkeys' relying party and the same-origin check follow the request's host when it is allowed (./hostOrigin.ts).
    // Keys an outside KMS wrapped are opened first (./wrappedEnv.ts); one that does not open: nothing runs, and no plain fallback.
    try { b = await opened(b); } catch (e) {
      if (!(e instanceof SettingsRefused)) throw e;
      return withBaseline(new Response(JSON.stringify({ error: "Purser Cloud cannot open its keys now, so it does nothing. Try again in a few minutes.", code: "settings_closed" }), { status: 503, headers: { "content-type": "application/json; charset=utf-8", "retry-after": "120" } }));
    }
    const env = forRequest(envOf(b), req);
    await cloudPqLibs(b);
    // Work that may finish after the answer (approval alerts after a runner's push, final review S4).
    if (ctx) env.waitUntil = (p) => ctx.waitUntil(p);
    // A write is carried through also when the caller hangs up: one that starts a wait (the CFO's removal, a new approval key)
    // tells those who can stop it after it is written, and whoever asked could cut that off.
    const answer = handle(req, env);
    if (req.method !== "GET" && req.method !== "HEAD") ctx?.waitUntil(answer.catch(() => undefined));
    const res = await answer;
    // The day's counters, after the answer is sent (cloud/src/edge/stats.ts); a counter that fails never fails the request.
    if (env.edge?.stats && ctx) {
      const counted = countsOf(req, res).then((m) => countUp(env.sql, m, new Date(), b.DB))
        .catch((e: unknown) => logEvent("warn", "stats_not_counted", { error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }));
      ctx.waitUntil(counted);
    }
    return pageAsMade(req, res);
  },
  async email(msg: InboundEmail, b: Bindings): Promise<void> {
    b = await opened(b);
    const env = envOf(b);
    await cloudPqLibs(b);
    await ensureSchema(env.sql);
    const got = await receiveEmail(env.sql, env.blobs, msg, { domain: b.MAIL_DOMAIN ?? "", now: new Date(), tell: env, ...(env.platformStorage ? { storage: { platform: env.platformStorage } } : {}) });
    // Where the cloud runs the engine, the stored e-mail goes on the queue to be filed there (cloud/src/edge/inbox.ts).
    // A send that fails is logged; the daily job puts e-mail still waiting after an hour on the queue again.
    // During the platform freeze (./platformFreeze.ts) the mail is kept but not filed into the engine: the daily job puts
    // mail still waiting after an hour on the queue again once the freeze is lifted.
    if (got.queued && got.id && env.engine && b.INBOX_QUEUE && !(await freezeState(env.sql)).on) {
      try { await enqueueMail(env.sql, b.INBOX_QUEUE, { to: msg.to, domain: b.MAIL_DOMAIN ?? "", mailId: got.id }); } catch (e) {
        logEvent("warn", "inbox_not_queued", { error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
      }
    }
  },
  /** INBOX_QUEUE's consumer: each e-mail filed into the company's engine, retried later, or marked refused. */
  async queue(batch: { messages: readonly QueuedMessage[] }, b: Bindings): Promise<void> {
    b = await opened(b);
    const env = envOf(b);
    await cloudPqLibs(b);
    await ensureSchema(env.sql);
    // What became of Purser's own mails comes over the same queue (./mailEvents.ts), and is no e-mail to file.
    batch = { messages: await takeMailEvents(env.pilotInbox, batch.messages) };
    if (!batch.messages.length) return;
    // No engine here (switched off since): the e-mail stays queued in the database for the company's runner.
    if (!env.engine) { for (const m of batch.messages) m.ack(); return; }
    // During the platform freeze nothing is filed: each message comes back in five minutes.
    if ((await freezeState(env.sql)).on) { for (const m of batch.messages) m.retry({ delaySeconds: 300 }); return; }
    await consumeMail({ sql: env.sql, blobs: env.blobs, engine: env.engine }, batch.messages);
  },
  async scheduled(event: unknown, b: Bindings, ctx?: Waits): Promise<void> {
    b = await opened(b);
    const env = envOf(b);
    await cloudPqLibs(b);
    await ensureSchema(env.sql);
    // Sentinel Guard (./guard.ts, docs/security/sentinel-guard.md): every five minutes on its own cron, and in every
    // other run before its long jobs. It only tightens; one that fails is logged and keeps nothing else from running.
    const guard = async () => {
      try {
        const r = await guardCron({ sql: env.sql, outbound: env.outbound, alerts: env.alerts, retryDelayMs: env.retryDelayMs, origin: env.origin, engine: env.engine, askModel: env.guard?.triage && b.KIT11_ANTHROPIC_API_KEY ? claudeAskModel(b.KIT11_ANTHROPIC_API_KEY, aiFetch(b, { told: aiTeller(env.sql) }), anthropicBaseUrl(b)) : null, modelSetting: env.guard?.model }, new Date());
        logEvent(r.drift.length ? "error" : "info", "guard_pass", { tenants: r.tenants, acted: r.report.tenants.reduce((n, t) => n + t.done.length, 0), proposals: r.report.tenants.reduce((n, t) => n + t.proposals.length, 0), canary: r.canary ? r.canary.detected : null, drift: r.drift.length, note: r.report.note });
      } catch (e) { logEvent("error", "guard_failed", { error: e instanceof Error ? e.message.slice(0, 300) : "unknown" }); }
    };
    // The security log to the owner's sink (./logShip.ts), on every cron: the five-minute one where there is one.
    const ship = async () => {
      // Which networks the decoys kept busy in the hours that are over (./decoyBook.ts), so that they go along.
      if (b.PURSER_DECOY_KEY) try { await tellDecoys(env.sql, new Date()); } catch (e) { logEvent("error", "decoys_not_told", { error: e instanceof Error ? e.message.slice(0, 300) : "unknown" }); }
      try { await shipSecurityLog(env.sql, { LOG_SINK_URL: b.LOG_SINK_URL, LOG_SINK_TOKEN: b.LOG_SINK_TOKEN }, env.outbound ?? ((u, i) => fetch(u, i)), new Date()); } catch (e) { logEvent("error", "log_shipping_failed", { error: e instanceof Error ? e.message.slice(0, 300) : "unknown" }); }
      // And the owner's phone at a new alarm that no request could send, such as one from a company's engine (./alarmPush.ts).
      await sendAlarmPushes(env, new Date());
    };
    // P08-030: a recovered owner's approval keys the engine could not revoke at the recovery, retried until they are
    // (./recovery.ts). On every cron; one that fails is logged and keeps nothing else from running.
    const recoveryRevocations = async () => {
      try {
        const r = await retryRecoveryRevocations(env, new Date());
        if (r.tried) logEvent(r.revoked < r.tried ? "error" : "info", "recovery_revocations_retried", r);
      } catch (e) { logEvent("error", "recovery_revocations_failed", { error: e instanceof Error ? e.message.slice(0, 300) : "unknown" }); }
    };
    // Connections ended in Purser that their provider has not confirmed (./connectEnd.ts): asked again. Only ends access,
    // so also during the platform freeze.
    const leftConnections = async () => {
      try {
        const r = await endLeftConnections(env.sql, env.connect, new Date());
        if (r.asked || r.given_up) logEvent(r.given_up ? "warn" : "info", "oauth_ends_asked", r);
      } catch (e) { logEvent("error", "oauth_ends_failed", { error: e instanceof Error ? e.message.slice(0, 300) : "unknown" }); }
    };
    // The approval keys of companies that closed while their engine was away (./closing.ts): only removes, so also
    // during the platform freeze.
    const closedKeys = async () => {
      try {
        const r = await dropClosedKeys(env, new Date());
        if (r.tried) logEvent(r.done < r.tried ? "error" : "info", "closing_keys_retried", r);
      } catch (e) { logEvent("error", "closing_keys_failed", { error: e instanceof Error ? e.message.slice(0, 300) : "unknown" }); }
    };
    // The pilot programme's drip (./pilotProgram.ts): each pilot company's invoices that are due, into its inbox, on every
    // cron (the five-minute one paces 10x and "now"); one company that fails is logged and keeps no other from its turn.
    const drip = async () => {
      if (!env.engine) return;
      try {
        const r = await runPilotDrip({ sql: env.sql, engine: env.engine, ...(b.MAIL_DOMAIN ? { mailDomain: b.MAIL_DOMAIN } : {}) }, new Date(), (e, d) => logEvent("warn", e, d));
        if (r.companies) logEvent("info", "pilot_drip", r);
      } catch (e) { logEvent("error", "pilot_drip_failed", { error: e instanceof Error ? e.message.slice(0, 300) : "unknown" }); }
    };
    // What one owner made less strict and whose day is over (./looseningWait.ts); not while the platform freeze stands.
    const loosened = async () => {
      try {
        const r = await startDue(env, new Date());
        if (r.started || r.dropped) logEvent("info", "loosenings_started", r);
      } catch (e) { logEvent("error", "loosenings_failed", { error: e instanceof Error ? e.message.slice(0, 300) : "unknown" }); }
      // What the platform's admin asked for on a company, a day ago (./platformActs.ts).
      try {
        const acts = await startDueActs(env, new Date());
        if (acts.started || acts.refused) logEvent("info", "platform_acts_started", acts);
      } catch (e) { logEvent("error", "platform_acts_failed", { error: e instanceof Error ? e.message.slice(0, 300) : "unknown" }); }
    };
    // The removal of a CFO whose 72 hours are over and that nobody stopped (./eraseNow.ts); not while the freeze stands.
    const leaves = async () => {
      try { const r = await landLeaves(env, new Date()); if (r.erased || r.dropped) logEvent("info", "cfo_leaves", r); } catch (e) { logEvent("error", "cfo_leaves_failed", { error: e instanceof Error ? e.message.slice(0, 300) : "unknown" }); }
    };
    // Messages of a company that left, deleted at the message service a part at a time (./copiesElsewhere.ts).
    const atServices = async () => {
      try { const r = await deleteAtServices(env, new Date()); if (r.deleted || r.done || r.to_owner) logEvent("info", "copies_elsewhere_service", r); } catch (e) { logEvent("error", "copies_elsewhere_failed", { error: e instanceof Error ? e.message.slice(0, 300) : "unknown" }); }
    };
    // The end of a pilot (./pilotEnd.ts): its owners told five days before and at the end, the ones not extended closed
    // two weeks later (one whose request has no answer yet waits, and the owner is told so), and the receipts of those whose data is gone.
    const pilotEnds = async () => {
      try {
        const r = await runPilotEnds({ sql: env.sql, origin: env.origin, outbound: env.outbound, operatorNtfy: env.operatorNtfy, retryDelayMs: env.retryDelayMs, alerts: env.alerts, engine: env.engine, connect: env.connect }, new Date());
        if (r.told || r.closed || r.confirmed) logEvent("info", "pilot_ends", r);
      } catch (e) { logEvent("error", "pilot_ends_failed", { error: e instanceof Error ? e.message.slice(0, 300) : "unknown" }); }
    };
    // During the platform freeze (./platformFreeze.ts, review 1.6) only what reads or only tightens runs: the guard, the
    // retried key revocations, the log shipping and the /try sweep. The drip, the purge, the reseal and the rest wait.
    const frozen = (await freezeState(env.sql)).on;
    // Each job on its own: one that fails is logged and never keeps the others from running. The purge and the export sweep
    // too (24 Dec 2026: before, a purge that failed as a whole skipped every retention job after it, that day).
    const edge = async (event: string, run: () => Promise<unknown>) => {
      try { await run(); } catch (e) { logEvent("error", event, { error: e instanceof Error ? e.message.slice(0, 300) : "unknown" }); }
    };
    // A public list whose site gave no file is asked for again three hours later (./askAgain.ts), at the end of a five-minute
    // run and one list a run: 11.6 MB, or 32 MB in parts, beside the 128 MB and 30 s of CPU of such a run. Nothing due: one row read each.
    const listsAgain = async () => {
      if (!env.engine) return;
      let asked = false;
      await edge("key_models_error", async () => { asked = (await readKeyModels(env.sql, env.outbound!, new Date(), {}, "again")) !== null; });
      if (!asked) await edge("sanctions_list_renewal_error", () => renewSanctionsList(env.sql, env.outbound!, new Date(), { asset: env.asset }, "again"));
    };
    if ((event as { cron?: unknown } | null)?.cron === GUARD_CRON) { await guard(); await recoveryRevocations(); await closedKeys(); await leftConnections(); await ship(); if (!frozen) { await loosened(); await leaves(); await drip(); await atServices(); await listsAgain(); await edge("payday_failed", () => paydayClock(env, new Date())); } await edge("key_checks_failed", () => keyCheckClock(env.sql, new Date())); return; }
    // The daily run (Purser Cloud) or the hourly one, the only one of purser-try, whose guard passes here and nowhere else.
    // Cloudflare ends a run at 15 minutes, so the jobs that open every company's engine or read much come after the guard. Only
    // this goes before it: the wipe of the visitors' companies, due every hour whatever else happens, and what starts by itself
    // now (a loosened setting, a CFO's leave), which the guard must see. What the jobs after it find, the next pass reads: it
    // looks a day back. Only the autopilot brings rows as old as that, so the guard passes again after it. A job that takes
    // longer than its time here is not stopped: it goes on beside the next (ctx.waitUntil, to the end of the run).
    const atMost = async (job: string, ms: number, run: () => Promise<void>): Promise<boolean> => {
      const work = run();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<true>((ok) => { timer = setTimeout(() => ok(true), ms); });
      const goesOn = (await Promise.race([work, late])) === true;
      if (goesOn) { logEvent("warn", "job_goes_on_beside", { job, after_s: ms / 1000 }); ctx?.waitUntil(work); }
      clearTimeout(timer);
      return !goesOn;
    };
    // The hands-on deployment: visitors' companies past their 24 hours are wiped (cloud/src/try/sweep.ts), whatever
    // the other jobs do: it runs first and on its own, so neither of them failing can skip it.
    if (env.tryIt) await atMost("try_sweep", BEFORE_GUARD_MS, async () => {
      // Lane A's Claude reservations older than ten minutes are closed at their full amount (cloud/src/engine/spend.ts).
      try { await sweepTry({ sql: env.sql, blobs: env.blobs, ...(env.engine ? { engine: env.engine } : {}), settle: expireStale, now: new Date() }); } catch (e) {
        logEvent("error", "try_sweep_failed", { error: e instanceof Error ? e.message : String(e) });
      }
    });
    if (!frozen) { await atMost("loosened", BEFORE_GUARD_MS, loosened); await atMost("cfo_leaves", BEFORE_GUARD_MS, leaves); }
    const guarded = await atMost("guard", GUARD_MS, guard);
    if (!frozen) await drip();
    await recoveryRevocations();
    await closedKeys();
    await leftConnections();
    // An emergency act nobody looked back on within three days (./platformActs.ts): it only tells, so also while the freeze
    // it is about still stands, and before the alarms go out.
    await edge("look_backs_failed", () => alarmLookBacks(env.sql, new Date()));
    await ship();
    if (frozen) { logEvent("warn", "daily_jobs_frozen", { note: "the platform freeze stands: the purge, the export sweep and the platform jobs wait until it is lifted" }); return; }
    // A job that is a day's work and long (it opens every engine, or reads a store): once each UTC day, also where the cron is
    // hourly. Claimed before it starts, in the rate limits' table, so a run that Cloudflare ends in one of these leaves the
    // jobs after it to the next hour instead of ending there again. One that fails is tried the next day, as on the daily cron.
    const daily = (event: string, job: string, run: () => Promise<unknown>) => edge(event, async () => { if (await withinRate(env.sql, `daily:${job}`, new Date(), { windowSec: 86_400, max: 1 })) await run(); });
    // What this run deleted, as counts and nothing else: the one line that shows the deletion happened, and on which day.
    const deleted = { companies: null as number | null, exports: null as number | null, spent_states: null as number | null };
    await edge("purge_failed", async () => { deleted.companies = (await purgeExpired(env.sql, env.blobs, new Date(), env.engine)).length; });
    await pilotEnds();
    // Copies at other services after an erasure (./copiesElsewhere.ts): asked, closed on their day, the owner reminded.
    await edge("copies_elsewhere_failed", async () => { const r = await runCopiesElsewhere(env, new Date()); if (Object.values(r).some(Boolean)) logEvent(r.to_owner ? "warn" : "info", "copies_elsewhere_run", r); });
    // Staged exports past their day lose their parts (a request for the company does the same on its way).
    await edge("exports_sweep_failed", async () => { deleted.exports = await sweepExports(env.sql, env.blobs, new Date()); });
    // Sign-ins and connections nobody finished (./spentStates.ts).
    await edge("spent_states_prune_failed", async () => { deleted.spent_states = await pruneSpentStates(env.sql, new Date()); });
    logEvent(Object.values(deleted).includes(null) ? "error" : "info", "retention_run", deleted);
    // Cloudflare's platform (cloud/src/edge/), after the purge and the sweep.
    // What an API key proposed and no one can confirm any more: its body names people and goes (./pendingChanges.ts).
    await edge("changes_forget_failed", async () => { const n = await forgetChanges(env.sql, new Date()); if (n) logEvent("info", "changes_forgotten", { changes: n }); });
    // Webhook secrets, alert targets and chat hooks written before they were sealed (30 Nov): sealed now, one row at a
    // time and only if unchanged since read (./sealedFields.ts). Without the key nothing changes.
    // 30 Nov (security review item 3): and every sealed value, the OAuth tokens too, sealed again under the current key
    // (after a rotation, everything the previous key sealed); one that opens with no key is a security event of its
    // company and an error here. `left` 0 after a rotation: OAUTH_TOKEN_KEY_PREVIOUS may be deleted.
    // 10 Dec (P04-003): the key is the KEK of each company's data keys (./tenantDek.ts): after a rotation the data keys
    // are wrapped again (rewrapped), values under the single key before are sealed under the company's data key, a data
    // key past its age is rotated, and a retired one no value names any more is deleted.
    const moved = { OAUTH_TOKEN_KEY: 0, PURSER_DEK_PQ_KEY: 0 };
    await edge("fields_reseal_failed", async () => {
      const r = await resealAll(env.sql, new Date());
      moved.OAUTH_TOKEN_KEY = r.rewrapped;
      logEvent(r.unopenable ? "error" : "info", "sealed_values_resealed", { fields: Object.values(r.fields).reduce((a, b) => a + b, 0), tokens: r.tokens, unopenable: r.unopenable, left: r.left, rewrapped: r.rewrapped, rotated: r.rotated, destroyed: r.destroyed, previous_key: Boolean(b.OAUTH_TOKEN_KEY_PREVIOUS) });
    });
    // 12 Dec 2026: every company's data key wrapped hybrid (X-Wing inside the KEK's wrap; ./tenantDek.ts), and each
    // company marked hybrid once none is left classical only; nothing without PURSER_DEK_PQ_KEY.
    await edge("dek_hybrid_wrap_failed", async () => {
      const ring = await fieldKeyring();
      if (!ring) return;
      const r = await hybridWrapDeks(env.sql, ring, new Date());
      moved.PURSER_DEK_PQ_KEY = r.wrapped;
      logEvent(r.unopenable ? "error" : "info", "tenant_deks_hybrid_wrapped", r);
      // A company just marked had its data keys rotated: its values move under the new ones now (./sealedFields.ts).
      if (r.rotated) await resealAll(env.sql, new Date());
    });
    // 25 Dec 2026: how far a planned change of the sealing keys is, and from which day the old one may go (./sealingChange.ts).
    await edge("sealing_change_failed", async () => { await noteSealingChanges(env.sql, new Date(), moved); });
    // 22 Dec 2026: files stored before they were encrypted, a small batch a day, and every file's key under the key that is
    // current now (./sealedFiles.ts). The engines encrypt their own as they are opened (./engine/fileKey.ts).
    await daily("files_seal_failed", "files_seal", async () => {
      const r = await asSealedFiles(env.blobs)!.seal();
      logEvent(r.unopenable || r.blocked ? "error" : "info", "files_encrypted", { ...r });
    });
    // 24 Dec 2026: the fingerprints of accounts stored plain here before (./accountMarks.ts); nothing without PURSER_SEAL_ACCOUNTS.
    // Each company's own ledger is converted when its engine opens (./engine/hostWorker.ts).
    await edge("accounts_mark_failed", async () => {
      const r = await markOldAccounts(env.sql, new Date());
      if (r.companies) logEvent(r.failed ? "error" : "info", "accounts_marked", { ...r });
    });
    // 26 Dec 2026 (P15-007): for the other companies a plain fingerprint from before becomes their engine's own token.
    // It opens those engines, a share of the rows a day.
    await daily("accounts_token_failed", "accounts_token", async () => {
      const r = env.engine ? await tokenOldAccounts(env.sql, env.engine) : null;
      if (r?.companies) logEvent(r.failed ? "warn" : "info", "accounts_tokened", { ...r });
    });
    // 12 Dec 2026: a signed checkpoint (Ed25519 + ML-DSA-65) over each company's security events (./securityCheckpoints.ts).
    await edge("security_checkpoints_failed", async () => {
      const r = await runSecurityCheckpoints(env.sql, new Date());
      if (r.made || r.failed) logEvent(r.failed ? "warn" : "info", "security_checkpoints", r);
    });
    // 26 Dec 2026: the FIDO Alliance's list of unsafe kinds of approval key, once a day whatever the cron (./keyModels.ts),
    // and three hours after an attempt that got no file.
    // Before the next step, which opens every company's engine: each takes the list then, so its owners hear today.
    if (env.engine) await edge("key_models_error", () => readKeyModels(env.sql, env.outbound!, new Date()));
    // Signed audit checkpoints on a schedule (./engine/checkpoints.ts, controls L1): every company's engine opened, so a
    // quiet company's chain is signed and its anchor moved (signed) too; one without the key fails closed and is logged.
    if (env.engine) await daily("checkpoint_schedule_failed", "checkpoints", () => runScheduledCheckpoints(env.sql, env.engine!, { now: new Date() }));
    // The nightly autopilot (cloud/src/edge/autopilot.ts): each company's engine synced and its digest written, once a day.
    // What it brought here from an engine can be a day old, and past the guard's day an hour from now: read in this run too.
    if (env.engine && b.AUTOPILOT !== "off") await edge("autopilot_failed", async () => {
      const r = await runAutopilot(env.sql, env.engine!, { now: new Date() });
      if (guarded && r.done.length + r.failed.length) await atMost("guard", GUARD_MS, guard);
    });
    await edge("autopilot_prune_failed", () => pruneAutopilot(env.sql, new Date()));
    // P15-010: the newest rows of every log table swept for a key, a whole account or an address (./storeSweep.ts):
    // where and which kind go to the log, never the value; a finding is an error to look into.
    await daily("store_sweep_failed", "store_sweep", async () => {
      const r = await sweepCloudLogs(env.sql);
      logEvent(r.findings.length ? "error" : "info", "store_sweep", { tables: r.tables.length, rows: r.rows, capped: r.capped, findings: r.findings.length, first: r.findings.slice(0, 20) });
    });
    // P17-034: an admin key gone from ADMIN_KEYS is recorded as removed, for good (./adminKeys.ts observeAdminKeys), also on
    // a day no admin request came: a rollback to a version from before the removal does not bring it back.
    await edge("admin_keys_observe_failed", async () => { await observeAdminKeys(env.sql, { adminKeys: b.ADMIN_KEYS, adminTokenSha256: b.ADMIN_TOKEN_SHA256 ?? "" }, new Date(), true); });
    // The security log keeps a year (./securityLog.ts); its trigger refuses to delete anything younger.
    // A company made since every one got its place written down, and not in the EU (./engine/placed.ts).
    if (env.engine) await edge("placement_check_failed", () => alarmPlacements(env.sql, env.engineJurisdiction ?? "eu", new Date()));
    await edge("proofs_prune_failed", () => pruneProofs(env.sql, new Date()));
    await edge("places_prune_failed", async () => { await prunePlaces(env.sql, new Date()); await pruneApprovalBrowsers(env.sql, new Date()); });
    await edge("key_uses_prune_failed", () => pruneKeyUses(env.sql, new Date()));
    await edge("browser_reports_prune_failed", () => pruneBrowserReports(env.sql, new Date()));
    await edge("security_log_prune_failed", () => pruneSecurityLog(env.sql, new Date()));
    // How people and keys normally act, of companies where nothing happens any more (./guardBaselines.ts).
    await edge("guard_baselines_prune_failed", () => pruneBaselines(env.sql, new Date()));
    // Keys 14 and 3 days from expiry: their company's owners are told, once each (./keyExpiry.ts; ASVS V2.3.3).
    // Session rows a day past their expiry (./sessions.ts).
    await edge("sessions_prune_failed", () => pruneSessions(env.sql, new Date()));
    // Idempotency keys past their 24 hours (./idempotency.ts).
    await edge("idempotency_prune_failed", () => pruneIdempotency(env.sql, new Date()));
    // Ask Purser keys an address with the day's salt (./ask/limits.ts) on every deployment: where no /try sweep runs,
    // salts older than 48 hours are dropped here (./try/start.ts dropOldSalts), so an old key cannot be redone.
    if (!env.tryIt) await edge("salts_prune_failed", () => dropOldSalts(env.sql, new Date()));
    // Owner recovery requests: expired unapproved ones a day on, approved ones after a year (./recovery.ts;
    // docs/privacy/retention.md). Spent export links go with the export sweep above.
    await edge("recovery_prune_failed", () => pruneRecoveryRequests(env.sql, new Date()));
    // Pilot customers' business identity checks past 31 December of their seventh year (./pilotKyb.ts; docs/privacy/retention.md).
    await edge("kyb_prune_failed", () => pruneKyb(env.sql, new Date()));
    // Signed agreements past the same term, of companies that are closed or gone (./pilotAgreement.ts).
    await edge("agreement_prune_failed", () => pruneAgreements(env.sql, new Date()));
    // The deployment's own sanctions list, when none or an older one is stored (./sanctionsList.ts seedSanctionsList).
    await edge("sanctions_list_seed_refused", () => seedSanctionsList(env.sql, env.asset, new Date()));
    await edge("key_expiry_warn_failed", () => warnExpiringKeys(env.sql, new Date(), env.outbound, env.retryDelayMs));
    // The access review due (./accessReviewSign.ts): 90 days after the last sign-off, every owner told once.
    await edge("access_review_remind_failed", async () => { await remindDueReviews({ sql: env.sql, outbound: env.outbound, alerts: env.alerts, retryDelayMs: env.retryDelayMs }, new Date()); });
    // Last month's digest for every owner (./monthlyDigest.ts): kept in the portal, mailed where mail is set and on.
    await edge("monthly_digest_failed", async () => { await runMonthlyDigests({ sql: env.sql, origin: env.origin, outbound: env.outbound, alerts: env.alerts, retryDelayMs: env.retryDelayMs }, new Date()); });
    // An agent that runs another model than before (./agentModels.ts): every owner told once.
    await edge("model_change_notice_failed", async () => { await noticeModelChanges({ sql: env.sql, outbound: env.outbound, alerts: env.alerts, retryDelayMs: env.retryDelayMs }, new Date()); });
    // A change in who handles a company's data, or a new model, told before it starts (./announcedTold.ts): once per company.
    await edge("announced_tell_failed", async () => { await tellAnnounced({ sql: env.sql, outbound: env.outbound, alerts: env.alerts, retryDelayMs: env.retryDelayMs }, new Date()); });
    // E-mail a person called "not an invoice" deleted after 30 days; owners asked about what nobody looked at (./mailEnds.ts).
    await edge("mail_ends_failed", async () => {
      const r = await runMailEnds({ sql: env.sql, blobs: env.blobs, engine: env.engine, outbound: env.outbound, alerts: env.alerts, retryDelayMs: env.retryDelayMs }, new Date());
      if (r.deleted || r.failed || r.reminded) logEvent(r.failed ? "warn" : "info", "mail_ends", r);
    });
    // Each company's security events and engine checkpoints not yet with its outside copies (the signed webhook, the
    // evidence sink), and the sink's daily heartbeat (./evidenceSink.ts). After each request too, where it can wait.
    await edge("evidence_forward_failed", async () => {
      const r = await forwardAllEvidence({ sql: env.sql, out: env.outbound, now: new Date(), retryDelayMs: env.retryDelayMs });
      logEvent(r.failed ? "warn" : "info", "evidence_forwarded", r);
    });
    if (env.engine && b.INBOX_QUEUE) await edge("inbox_requeue_failed", () => requeueWaitingMail(env.sql, b.INBOX_QUEUE!, new Date()));
    if (env.edge?.stats) {
      await edge("stats_write_failed", () => writeCounts(env.sql, new Date(), b.DB));
      await edge("stats_prune_failed", () => pruneCounts(env.sql, new Date()));
    }
    // 24 Dec 2026: the sanctions list renewed from the EU's own file, once a day whatever the cron (./sanctionsRenewal.ts).
    // Late in the job: it reads 32 MB in parts (about 5 s of CPU), and one that died there would have skipped nothing else
    // but the sweep below. Only where engines screen against it.
    if (env.engine) await edge("sanctions_list_renewal_error", () => renewSanctionsList(env.sql, env.outbound!, new Date(), { asset: env.asset }));
    // P15-010: and the object store (./blobSweep.ts): a key in any object, any object outside a company's own places, of
    // a company gone or of an export past its day is a finding; accounts and addresses are counted per place. Last of
    // the daily jobs: it reads up to 500 objects, and if that runs the invocation into its CPU limit, the prunes, the
    // key-expiry warnings and the evidence forwarding above have already run.
    await daily("blob_sweep_failed", "blob_sweep", async () => {
      const r = await sweepCloudBlobs(env.sql, env.blobs, new Date());
      logEvent(r.findings.length ? "error" : "info", "blob_sweep", { objects: r.objects, read: r.read, partial: r.partial, window: r.window, holding: r.holding, findings: r.findings.length, first: r.findings.slice(0, 20) });
    });
  },
};
