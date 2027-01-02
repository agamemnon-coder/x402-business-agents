// Purser Cloud's HTTP API. One route table: it routes the requests, says what each route needs, and is the source of
// the OpenAPI document (/v1/openapi.json), so the two cannot disagree. Every tenant route works through the caller's
// TenantDb; a route never names a tenant itself.

import { dlpText } from "../../src/lib/dlp.js";
import { cappedText } from "../../src/lib/cappedBody.js";
import { addressMovedWords, askLeave, CFO_LEAVES, cfoAddressMoved, CfoGoneRefused, cfoSay, endLeave, leaveMail, newKeyMail, otherCfosSign, tellCfo } from "./cfoGone.js";
import { cfosBeside, keepOldPasskeyStmt, STOP_CHALLENGE, stopAsCfo } from "./cfoStop.js";
import { deploymentFor, eraseNow } from "./eraseNow.js";
import { edgeKey } from "./netKey.js";
import type { Decoys } from "../../src/decoys/door.js";
import { decoyBook, noteTried } from "./decoyBook.js";
import { elsewhere } from "./aiReader.js";
import { cardActionThroughFreeze, freezeState, frozenAnswer, passesFreeze, setFreeze } from "./platformFreeze.js";
import { oncePerDb } from "./oncePerDb.js";
import { BROWSER_REPORTS_PATH, withBaseline } from "./baseHeaders.js";
import { KEY_RENEWAL_HEADER, renewalNotice } from "./keyExpiry.js";
import { z } from "zod";
import { SECURITY_TXT } from "../../src/lib/securityTxt.js";
import { CODE_MANIFEST_PATH } from "../../src/codeTransparency/manifest.js";
import { aiOutages, type AiOutage } from "./aiOutage.js";
import { ALARM_PAUSE_EVENTS, ALARM_PAUSE_MS, armedStands } from "../../src/lib/alarmPauseCore.js";
import { approveRecovery, cancelRecovery, companyRecoveries, namedAdmin, RecoveryRefused, RECOVERY_CHECKS, requestRecovery } from "./recovery.js";
import { vetoRefusal } from "./continuity.js";
import { TRY_TENANT_ID, approvalsWait, AuthError, PasskeyRequired, requirePasskeySession, raisedSession, raisesTo, companyHasCfo, openInvite, ANY_COMPANY, companyOfPasskey, HoneytokenUsed, A2A_SUPPLIER_PREFIX, A2A_SUPPLIER_ROUTES, AUDITOR_KEY_MAX_DAYS, AUDITOR_KEY_PURPOSE, hasScope, FLOW_KEY_MAX_DAYS, FLOW_KEY_PURPOSE, FLOW_KEY_ROUTES, DEMO_API_PER_MINUTE, DEMO_API_PURPOSE, DEVICE_ATTEST_KEY_MAX_DAYS, DEVICE_ATTEST_PREFIX, DEVICE_ATTEST_ROUTES, DEVICE_NAME, DEVICE_READ_KEY_MAX_DAYS, DEVICE_READ_PREFIX, DEVICE_READ_ROUTES, deviceOfReadKey, isDeviceReadKey, deviceOfAttestKey, POSTURE_KEY_MAX_DAYS, POSTURE_KEY_PURPOSE, POSTURE_KEY_ROUTES, callerOf, oidcSession, isConnector, endSessions, enrolPasskey, failedAuthBlocked, KEY_MAX_DAYS, keyIdOf, need, newApiKey, newChallenge, noteFailedAuth, passkeyLogin, actingCaller, enrolledSession, mayAsStarter, starterSession, decoyChallenge, decoyEnrol, decoyLogin, SIGN_IN_FAILED, ROLES, SCOPES, scopesOf, startEnrolment, withinRate, type Caller, type Role, type Scope, firstApiKey, descendantKeys, inviteInfo, STARTER_KEY_DAYS, RECOVERY_KEY_DAYS } from "./auth.js";
import { randomToken, toB64u } from "./crypto.js";
import { fingerprintOf, IDEMPOTENCY_HOURS, idempotencyKeyOf, idempotent, IdempotencyRefused, IDEMPOTENT_ROUTES } from "./idempotency.js";
import { companyInMail, tellEveryOwner, untoldRefusal, type NoticeResult } from "./ownerNotice.js";
import { consolePages, setConsolePages } from "./consolePages.js";
import { changeRole, deactivatePerson, isDeactivated, lastCfo, PersonRefused, precheckPersonChange, reactivatePerson, withAccess } from "./people.js";
import { withUnsettled } from "./billState.js";
import { allTransactions, BadRequest, insights, invoiceDocument, ledgerEntries, listInvoices, listPayments, listTransactions, listVendors, oneInvoice, oneTransaction, paged, report, transactionSummary } from "./read.js";
import { registerCsv } from "../../src/money/registerShape.js";
import { SCHEMA } from "./schema.js";
import { splitScript, type Blobs, type Sql } from "./store.js";
import { engineWritesBooks, FED_TABLE, feedAlarms } from "./engine/feedMark.js";
import { applySync, hasBooks, invoiceRewritten, newDocument, SyncBatch, SyncRefused, syncState } from "./sync.js";
import { readAuthorityMap } from "./authorityMap.js";
import { readCompliance } from "./compliance.js";
import { receivablesOf, treasuryOf } from "./moneyLoop.js";
import { QuotaExceeded, reserveStorage, type PlatformStorage, type StorageQuota } from "./storageQuota.js";
import { endSession, listSessions } from "./sessions.js";
import { WriteConflict } from "./tenant.js";
import { signedByEnded, TenantDb, type Stmt } from "./tenant.js";
import { changeBehind } from "./signedChange.js";
import { repeatsEarlierChange, type PolicyRow } from "../../src/lib/policyRows.js";
import { ChangeRefused, changeChallenge, listChanges, MAX_BODY as MAX_CHANGE_BODY, noteResult, proposeChange, rejectChange, takeChange, viewOf, type ChangeRow } from "./pendingChanges.js";
import { AllowlistBody, keyAllowlist, NetworkRefused, normalRange, requireKeyNetwork, setKeyAllowlist } from "./keyNetwork.js";
import { AaguidBody, AaguidRefused, normalAaguid, passkeyAaguids, setPasskeyAaguids } from "./passkeyAaguid.js";
import { closeTenant, exportTenant, isTombstoneName, legalHold, offboardTenant, PrivacyRefused, PRIVACY_NOTICE, rectifyPerson } from "./privacy.js";
import { FieldKeyMissing, moveToCustomerKey } from "./sealedFields.js";
import { keyUseOf, notePasskeyUse, type PasskeyUse } from "./keyUse.js";
import { BROWSER_HEADER, noteApprovalBrowser } from "./sameBrowser.js";
import { placeOf, strangeSession } from "./newPlace.js";
import { sealingKeyReport } from "./sealingChange.js";
import { FileUnopenable, rekeyFiles } from "./sealedFiles.js";
import { encrypted } from "./encryptedView.js";
import { filesAtRest } from "./sealedFilesView.js";
import { SealFormatOff } from "./sealed.js";
import { DekUnavailable } from "./tenantDek.js";
import { checkCustomerKey, CustomerKeyDowngrade, CustomerKeyRefused, CustomerKeyUnavailable, customerKeyOf, SetCustomerKey, setCustomerKey, tenantKeySql, useTenantKeys } from "./tenantKeys.js";
import { download, EXPORT_LINK_HEADER, ExportRefused, exportStatus, signedLink, stageExport } from "./exports.js";
import { consoleResponse } from "./console.js";
import { qrSvg } from "./qr.js";
import { logEvent } from "./log.js";
import type { IntegrityKeys } from "./integrityKeys.js";
import { auditRequest, TRY_SESSION_NO_ALARM, type Audit } from "./securityAudit.js";
import { credentialOf, JKT, requireProof } from "./dpop.js";
import { QUOTA_DAYS_MAX, QUOTA_TIMES_MAX, quotaRefusal, setQuota } from "./companyQuota.js";
import { outsideEu } from "./engine/placed.js";
import { adminDoorRefusal, type AdminDoor } from "./adminDoor.js";
import { ActRefused, actOf, ASKED, askLookBack, dueActs, holdAct, listLookBacks, lookedBack, asksOf, sayAct, secondAdmin, startsAt, stopAct, takeAct, tellDropped, tellStarted, waitingActs, waitLines, type ActRow, type ActWhat } from "./platformActs.js";
import { accountsFor } from "./accountView.js";
import { browserReports, countReports, REPORT_MAX_BYTES, REPORT_TYPES } from "./browserReports.js";
import { liveAdminKeySha, platformAdmin } from "./adminKeys.js";
import { KeyRenewal, offerKeyRenewal, RenewalRefused } from "./keyRenewal.js";
import { keepRunnerEnded, RunnerEnded, runnerEnded } from "./runnerEnded.js";
import { acceptGatewayRecord, type GatewayRecordPort } from "./gatewayRecord.js";
import { askMailCode, codeMail, FACE_NEEDED, MAIL_CODE_TTL_MS, mailMayMake, mailSignIn, rememberNetwork } from "./adminMail.js";
import { ADMIN_STEP_UP_HEADER, ADMIN_STEP_UP_TTL_MS, AdminPasskeyRefused, adminChallenge, adminPasskeyGate, adminSignIn, adminSignInChallenge, adminStepUp, registerAdminPasskey } from "./adminPasskeys.js";
import { egressAllowed } from "./egress.js";
import { readSecurityLog, recordSecurityEvent, refusedAtEdge, securityAlarms, standingFindings } from "./securityLog.js";
import { agentModels } from "./agentModels.js";
import { personFile } from "./personData.js";
import type { Deployment } from "./whoGets.js";
import { comingWords, REGISTER_AS_OF, yourData } from "./yourData.js";
import { buildDigest, digestMailOn, DigestRefused, keptDigest, keptDigests, mailReady, monthOf, setDigestMail } from "./monthlyDigest.js";
import { accessList, dueAt, fingerprintOf as accessFingerprint, lastSignOff, REVIEW_EVERY_DAYS, ReviewRefused, reviewChallenge, signOff } from "./accessReviewSign.js";
import { accessReviewCsv } from "./accessWays.js";
import { alarmRules, truncatedIp } from "../../src/lib/securityEvents.js";
import { integrations } from "./integrations.js";
import { ASK_REFERENCE, AsksAway, PilotAskBody, pilotAskErase, pilotAskFile, pilotAskSet, pilotAsks, type PilotInboxPort } from "./pilotAsks.js";
import { platformCompanies } from "./platformView.js";
import { claudeBudget, keyProgress, keySteps } from "./pilotKeyProgress.js";
import { ANSWERS, pilotKpis } from "./pilotKpis.js";
import { accountOf, bindingOf, onboardingLink, openAccount, PlatformRefused, receiveAccountEvent, refreshAccount, type AwxPlatformEnv } from "./awxPlatform.js";
import { publicApprovalLog } from "./approvallog/public.js";
import { ConnectRefused, connections, disconnect, finishConnect, receivePartnerEvent, runnerToken, startConnect, type ConnectEnv } from "./connect.js";
import { isProvider, type OAuthProviderName } from "../../src/lib/oauth.js";
import { AWX_VISITOR_PER_MINUTE, awxEventsView, awxLiveView, isAwxLiveView, type AwxReadBinding } from "./awxLive.js";
import { NewSink, removeSink, replaceSinkCredentials, setSink, SinkRefused, sinkOf, sinkPlace, forwardEvidence } from "./evidenceSink.js";
import { AI_TOLD, recordTold, toldOf } from "./aiTold.js";
import { giveConsent, ownReadState, withdrawConsent } from "./ownReadConsent.js";
import { otherDeciders } from "./deciders.js";
import { nextPart, ProofBody, ProofRefused, startProof } from "./proofPeriod.js";
import { rolesFor, whoMay } from "./whoMay.js";
import { IDLE_CHOICES, MAIL_DAYS_CHOICES, securityChoices, setSecurityChoice } from "./securityChoices.js";
import { confirmWaiting, ConfirmWaitBody, loosensSetting, requireDecider, settingNow, stopWaiting, waitingList, waitOrNow, WaitRefused, type WaitSetting, type WaitValue } from "./looseningWait.js";
import { cloudHealth, companyStatus, guardSilentMs, HealthReport, MonitorRefused, notify, receiveReport, removeWebhook, setWebhook, changeWebhookSecret, webhookOf, type Outbound } from "./monitor.js";
import { runnerWord, type RunnerWord } from "./runnerStop.js";
import type { EngineApi } from "./engine/api.js";
import { probeWorkerTls } from "./tlsProbe.js";
import { ChannelPinRefused, checkSyncChannel, PinBody, pinRunnerKey, REQUEST_HEADER as PQ_SYNC_HEADER, setSyncPqRequired, syncPqRequired } from "./syncChannel.js";
import { ChannelRefusal } from "../../src/crypto/pqChannelAuth.js";
import { COOLING_OFF_HOURS, coolingOffMs, ENGINE_BODIES, engineRoutes } from "./engine/routes.js";
import { alsoApproves, firstKeyOf, offerFirstKey } from "./firstKey.js";
import { API_SCHEMAS, INTERNAL_TAGS, isInternal, operationIdOf, SDK_OPERATIONS, TAG_DESCRIPTIONS, tagOf } from "./apiSpec.js";
import { mcpPublicAnswer, SERVER_VERSION } from "./claude/mcp.js";
import { discoveryRoutes, isDiscoveryPath } from "./discovery.js";
import { isEngineWrite, moneyHealth, noteEngineCompany } from "./edge/autopilot.js";
import { edgeRoutes } from "./edge/routes.js";
import { signedTrySession, tryGate } from "./try/gate.js";
import { tryEngineRoutes } from "./try/engineRoutes.js";
import { tryExtraEngineRoutes } from "./try/extraEngineRoutes.js";
import { tryNegotiateRoutes, type NegotiateClaude } from "./try/negotiateRoutes.js";
import { pilotFiveRoutes } from "./try/pilotFive.js";
import { askRoutes } from "./ask/routes.js";
import { askLive } from "./ask/limits.js";
import { demoWaiting } from "./ask/tools.js";
import { ASK_BUTTON_PATH, ASK_PATH, askButtonResponse, askPageResponse } from "./ask/page.js";
import type { AiStatus } from "../../src/lib/aiChain.js";
import type { AskModel } from "./ask/model.js";
import { tryError, tryRoutes } from "./try/routes.js";
import { DEAD_SESSIONS_PER_MINUTE, isTryTenant, noteTryFail, TryRefused, type TryConfig } from "./try/start.js";
import { readSwitches, SwitchRefused } from "./try/switches.js";
import { noteRequest } from "./try/metrics.js";
import { stageApproved } from "./try/stage.js";
import { demoEnd, DEMO_SLUG, ensureDemoCompany, guestSession, isDemoTenant } from "./guest/guest.js";
import { dashboard } from "./dashboard.js";
import { claudeRoutes, ICON_PATHS, isClaudePath, isMcpPath, mcpChallenge } from "./claude/routes.js";
import { mcpHelpPage, wantsHtml } from "./claude/connectPage.js";
import type { AwxReadPort } from "./claude/awxCodemode.js";
import { agentsOf, bookingsOf, journalOf, tokenisation } from "./consoleData.js";
import { partnerRailsOf } from "./partnerRails.js";
import { walletPassFor, walletPassLink, walletPassByLink, type PassConfig } from "./walletPassRoutes.js";
import { designOf, negotiationPreview, phoneCardLink, phoneCardResponse, saveDesign } from "./agentPhoneCard.js";
import { cleanDesign } from "./agentCardArt.js";
import { CARD_ACTION_KINDS, CardRefused, cardActionExists, cardsScope, cardsView, latestEdgeRun, signCardAction, startCardAction, type CardsPort } from "./agentCards.js";
import { addTarget, AlertRefused, alertSettings, dispatchApprovalAlert, dispatchConfirmation, keepNumber, liveTargetsOf, maskTarget, NewTarget, NO_ALERT_TARGET, noChannelYet, removeTarget, sendPlain, targetsOfPerson, type AlertProviders, type ConfirmationMessage, type Delivery, type TargetChannel } from "./alerts.js";
import { ActivationRefused, confirmActivation, TARGET_ACTIVATION_HOURS } from "./activation.js";
import { DEFAULT_PLACEMENT, placeNewEngine, type Placement } from "./engine/placement.js";
import { ALWAYS_STEP_UP_ROUTES, ASSERTION_ROUTES, PROPOSE_EXEMPT_PURPOSES, PROPOSE_ONLY_ROUTES, freshPasskey, stepUpIssuedAt, stepUpPasskey, requireStepUp, setStepUp, stepUpOn, SESSION_ONLY_ROUTES, STEP_UP_HEADER, STEP_UP_ROUTES, STEP_UP_TTL_MS, StepUpRequired, stepUpAssertion, stepUpToken , sessionOnly } from "./stepUp.js";
import { finishLink, finishVisitor, identitiesOf, isIdp, offered as idpsOffered, OidcRefused, NO_SUCH_COMPANY, removeIdentity, startOidc, startSignIn, unlink, type IdpName, type OidcEnv } from "./oidc.js";
import { pushBillsToXero, XERO_AFTER_ALL_MAX } from "./books/xero.js";
import { yourConnections } from "./yourConnections.js";
import { forwardingConfirmations } from "./mail.js";
import { mailboxState } from "./mailboxState.js";
import { ChatHookRefused, chatHooks, isChatProduct, postEvent, removeChatHook, setChatHook, SetChatHook, testChatHook, type ChatProduct } from "./chatHooks.js";
import { mailsLeft, mailSummary, SETTLED_AS, settleMail } from "./mailLeft.js";
import { withOwn } from "./ownInvoice.js";
import { billsCsv, connectionsCatalogue, CSV_FORMATS, type CsvFormat, eventsOf, journalsCsv, leftOutHeader, statusesBefore } from "./connections.js";
import { centrePosture } from "./securityCentre.js";
import { DEVICE_REVOCATIONS, deviceRevocations, LostBody, LostChallengeBody, recordLostReport, startLostReport } from "./deviceLost.js";
import { guardGate, guardView, undoGuard } from "./guard.js";
import { integrityWhats, runtimeSignals, SIGNAL_HOURS_MAX } from "./securitySignals.js";
import { pilotProgress } from "./pilotProgress.js";
import { removeAccess, RemoveAccessRefused } from "./removeAccess.js";
import { newStarterLink, StarterLinkRefused } from "./starterLink.js";
import { companyMode, intakeUsage, PILOT_DEFAULTS, pilotMoney, type PilotCaps, PilotRefused, raisedLimits, refuseLiveForSandbox, SANDBOX_LIVE_ROUTES, setCompanyMode, TEST_IBANS } from "./pilot.js";
import { endReportRoutes, ENOUGH_ID, seenEnough } from "./endReport.js";
import { requireSandbox, sandboxRoutes } from "./sandboxRoutes.js";
import { deskAsk, pilotNextRoutes } from "./pilotNext.js";
import { pilotProgramRoutes } from "./pilotProgram.js";
import { dropClosedKeys } from "./closing.js";
import { closeCopy, copiesByReceipt, copiesOf, copiesPage, copiesToAsk, namesSomeone, OUTCOMES } from "./copiesElsewhere.js";
import { pilotEndRoutes, pilotsNotTold } from "./pilotEnd.js";
import { portalHomeRoutes } from "./portalHome.js";
import { ANSWER_MAX, answeredAt, answerNote, ANSWERS_PER_NOTE, NoteAnswer, NoteAnswerRefused, notesOf, type OwnerNote, withAnswers } from "./noteAnswers.js";
import { statementRoutes } from "./statement.js";
import { FINDER_BODIES, finderRoutes } from "./finder.js";
import { QUESTION_BODIES, questionRoutes, withAsked } from "./questions.js";
import { withDoubles } from "./sameBill.js";
import { KEY_CHECK_BODIES, keyRoutes } from "./askKey.js";
import { PAYDAY_BODIES, paydayRoutes } from "./payday.js";
import { MONTH_END_BODIES, monthEndRoutes } from "./monthEnd.js";
import { whoSaidRoutes } from "./whoSaid.js";
import { INCIDENT_BODIES, incidentRoutes, readsRecord } from "./incidents.js";
import { VALUE_BODIES, valueRoutes } from "./valueRoutes.js";
import { BREACH_BODIES, breachRoutes, hasIncident } from "./breach/desk.js";
import { BOOK_BODIES, bookRoutes } from "./bookRoutes.js";
import { AGENT_PASS_BODIES, agentPassRoutes, isCompanyDidPath } from "./agentPassRoutes.js";
import { CounterpartyBody, CounterpartyKeyBody, counterpartyRoutes } from "./a2aCounterparty.js";
import { FLOW_BODIES, flowRoutes } from "./flow.js";
import { TRY_AGENT_BODIES, tryAgentRoutes } from "./try/agentsDemo.js";
import { pqRoutes } from "./pqStatus.js";
import { sandboxTreasury } from "./pilotTreasury.js";
import { AI_SUBMIT_PATH } from "./claude/submit.js";
import { SUBMIT_PURPOSE } from "./claude/mcp.js";
import { HEADLESS_BODIES, headlessRoutes, type HeadlessConfig } from "./headless/routes.js";
import { extendPilotWindow, pilotOver, pilotWindow } from "./pilotWindow.js";
import { recordSubprocessorAgreement, SubprocessorAgreementBody, subprocessorAgreements, withdrawSubprocessorAgreement } from "./subprocessorAgreements.js";
import { AgreementBody, agreementOf, isGateRefusal, PILOT_TERMS, leakContacts, leakContactOf, ownInvoicesState, recordAgreement, requireOwnInvoicesOpen, RUNNER_GATE_CODE, switchedOnServices, withdrawAgreement } from "./pilotAgreement.js";
import { checkKyb, KybBody, kybOf, KybRefused, kybStorable, recordKyb } from "./pilotKyb.js";
import { keyModelsHealth } from "./keyModels.js";
import { cloudScreen, sanctionsHealth, seedSanctionsList, SanctionsUploadRefused, SANCTIONS_UPLOAD_MAX_BYTES, uploadSanctionsList, type CloudScreen } from "./sanctionsList.js";
import { routeMailFor, type MailRouteCfg } from "./mailRoute.js";
/** Anonymous discovery calls to /mcp (tools/list, ping, server/discover) per address per minute. */
const MCP_PUBLIC_PER_MINUTE = 60;

export interface CloudEnv {
  sql: Sql;
  blobs: Blobs;
  /**
   * A deployment without samples (the var DEPLOYMENT=production, cloud/wrangler.jsonc; ASVS V14.2.2). The demo
   * company, its guest sign-in and public read-only key, and the hands-on demo's test companies answer 404 there.
   */
  noSamples?: boolean;
  /** Cloudflare's rate limiting binding EDGE_LIMIT (./worker.ts): every request counted per address first (ASVS V11.1.4). */
  edgeLimit?: { limit(o: { key: string }): Promise<{ success: boolean }> };
  /** HMAC key for session tokens (a Worker secret). */
  sessionSecret: string;
  /** The session secret before a planned rotation (SESSION_SECRET_PREVIOUS): sessions it signed still verify until they end. Never after a leak (it keeps the leaked secret valid). */
  sessionSecretPrevious?: string;
  /**
   * The legacy platform admin token's SHA-256 (hex; the Worker secret ADMIN_TOKEN_SHA256): every scope, logged as
   * platform:legacy, until the secret is deleted. Empty: no legacy token.
   */
  adminTokenSha256: string;
  /** The platform admin keys (the Worker secret ADMIN_KEYS; ./adminKeys.ts): named, scoped, expiring; only their hashes. */
  adminKeys?: string;
  /**
   * Platform admins' passkeys (./adminPasskeys.ts): "required" (every deployed Worker): every platform action needs
   * the named admin's own passkey step-up, and the legacy token is refused; otherwise ("registered", the default) an
   * admin who registered a passkey always needs its step-up, and the legacy token works until the first one did.
   */
  adminPasskeys?: "required" | "registered";
  /** The one address a code to log in as the platform admin goes to (./adminMail.ts). Unset: that way in does not exist. */
  adminMail?: string;
  /** The login in front of the platform's routes (./adminDoor.ts): Cloudflare Access, none, or shut because its settings are wrong. Absent: none. */
  adminDoor?: AdminDoor;
  /** The Worker secret PURSER_CLOUD_CARD_KEY that signs the A2A Agent Card (./cardSignature.ts); absent: served unsigned. */
  agentCardKey?: string;
  /** The passkey relying party: the cloud's own host and origin. */
  rpId: string;
  origin: string;
  now?: () => Date;
  /** The domain the company's inbox lives at (<slug>@<mailDomain>), once Email Routing sends it here; empty: none yet. */
  mailDomain?: string;
  /**
   * The bundle's static files (Workers static assets, cloud/public): today only pdf.js, which draws an invoice in the
   * console. Absent (no assets bound): the console offers the download only.
   */
  asset?: (path: string) => Promise<Response | null>;
  /** The deployed version (a Worker var), shown by /v1/health; "dev" when unset. */
  version?: string;
  /** The commit and build time the deploy stamped in (GIT_SHA, BUILT_AT; scripts/deploy.ts), shown by /v1/health. */
  build?: { sha: string | null; built_at: string | null };
  /** How alert webhooks are sent (the Worker's fetch); absent: none are sent. Tests pass a fake. */
  outbound?: Outbound;
  /** The pause before a webhook's second and third attempt, times the attempt (default 500 ms). */
  retryDelayMs?: number;
  /**
   * What approval alerts are sent with (cloud/src/alerts.ts): Twilio for WhatsApp, an e-mail provider; Slack, Teams and
   * the signed webhook need nothing more than `outbound`. Absent: those two channels record no_provider.
   */
  alerts?: AlertProviders;
  /**
   * Work that may finish after the answer is sent (the Worker's ctx.waitUntil). Approval alerts after a runner's push go
   * here, so a slow provider never holds the push up (final review S4); absent (tests, local runs): they are awaited.
   */
  waitUntil?: (p: Promise<unknown>) => void;
  /** Requests per minute per key or session; per address on the sign-in routes; failed authentications per address. */
  rate?: { perMinute: number; signInPerMinute: number; failedAuthPerMinute?: number };
  /** Files uploaded through the API per company (./storageQuota.ts; default 2 GiB and 20,000 files). */
  storageQuota?: StorageQuota;
  /** The same for every company together (./storageQuota.ts; default 5 GiB, the Worker's var STORAGE_PLATFORM_MB). */
  platformStorage?: PlatformStorage;
  /** A staged export's rows per part (default 2000) and its size limit in bytes (default 512 MB). */
  exportPartRows?: number;
  exportMaxBytes?: number;
  /**
   * Purser as an Airwallex platform (cloud/src/awxPlatform.ts, docs/airwallex-platform.md): the platform rail, the
   * hosted onboarding template and the webhook secret. Absent (the default): the /v1/airwallex routes answer 404.
   */
  awxPlatform?: AwxPlatformEnv;
  /**
   * The agents' live Airwallex sandbox cards (cloud/src/agentCards.ts): the kit11 Worker's AwxCards entrypoint, a service
   * binding that holds the key. Absent: GET /v1/cards shows no live card and every card action is refused.
   */
  awxCards?: CardsPort;
  /**
   * A company's engine (cloud/src/engine/api.ts): in the Worker a stub of the company's Durable Object, in tests and
   * local runs an engine in this process. Test money only. Absent (the default): the /v1/engine routes answer 404.
   */
  engine?: (tenantId: string) => EngineApi;
  /**
   * How long a new or recovered approval key waits before it approves (review finding 2; cloud/src/engine/routes.ts
   * coolingOffMs): the Worker var APPROVAL_KEY_COOLING_HOURS, 72 by default. In production (the deployed Worker) never
   * under 24; a test company of /try waits 0, labelled.
   */
  approvalKeyCoolingHours?: number;
  /**
   * Hours a new or changed alert target, signed webhook or chat hook hears nothing (./activation.ts; security review
   * item 1), unless a second owner confirms it: the Worker var ALERT_TARGET_DELAY_HOURS, 24 when unset.
   */
  targetActivationHours?: number;
  /**
   * Where a company made now gets its engine (./engine/placement.ts; security review item 5): "eu" (the default), its
   * Durable Object created through ENGINE.jurisdiction("eu"), or "global" as before. The Worker var ENGINE_JURISDICTION.
   */
  engineJurisdiction?: Placement;
  /** The deployed Worker (cloud/src/worker.ts): the cooling-off's floor of 24 hours holds. Absent (tests, local runs): it does not. */
  production?: boolean;
  /** Which integrity keys are unset where the engine runs (./integrityKeys.ts; never a value). Absent (tests, local runs): not known. */
  integrity?: IntegrityKeys;
  /** Whether the daily counters behind GET /v1/stats are on (cloud/src/edge/stats.ts). Absent: /v1/stats answers 404. */
  edge?: { stats?: boolean };
  /**
   * The hands-on deployment (purser-try, HANDS_ON=on; cloud/src/try/): a visitor's test company of their own, for a day,
   * on the engine. Absent (the default): the /v1/try routes answer 404. Needs `engine`.
   */
  tryIt?: TryConfig;
  /**
   * The pilot programme (./pilotProgram.ts): whether this deployment has ENGINE_CLAUDE=on and the Anthropic key, so the
   * pilot page says whether Claude reads, and if not, what the operator sets (names only, never a value). Absent: off.
   */
  pilotClaude?: { engine_claude: boolean; key: boolean };
  /**
   * /try/negotiate's two Claude agents (cloud/src/try/negotiateRoutes.ts): Claude for a test company under /try's caps
   * and kill switch. Absent, or undefined for a company: the recorded negotiation, labelled.
   */
  negotiateClaude?: (tenantId: string) => NegotiateClaude | undefined;
  /**
   * Ask Purser's model (cloud/src/ask/): Claude with the demo's capped key, under the switches claude and ask and their
   * caps. Absent: the chat answers from the docs alone, labelled. askSecrets: values no answer may ever contain.
   */
  askModel?: AskModel;
  askSecrets?: readonly string[];
  /**
   * 21 Dec 2026 (src/lib/aiChain.ts): which AI hop answers now, per task, for GET /v1/health: anthropic (direct or through
   * the gateway), bedrock, workers_ai (Ask Purser only, labelled) or parser (Purser's code; an invoice is held for a
   * person). Never a key, a region or a model id. Absent (tests, local runs): not known. It is handed what refuses now
   * because of the key or the bill (./aiOutage.ts).
   */
  ai?: (refused: readonly AiOutage[]) => AiStatus;
  /**
   * Sentinel Guard (./guard.ts): the model the owner set for its triage (GUARD_MODEL; the pinned default otherwise) and
   * whether the triage may run (a key and GUARD_TRIAGE not "off"). The guard itself runs from the cron either way.
   */
  guard?: { model?: string; triage: boolean; /** Its passes come with an hourly job (./monitor.ts guardSilentMs). */ hourly?: boolean };
  /**
   * A company connects accounts it already has by OAuth (cloud/src/connect.ts, docs/real-customers.md): its Airwallex
   * account and its Moneybird administration. Absent (the default): the /v1/connect routes answer 404.
   */
  connect?: ConnectEnv;
  /**
   * The live Airwallex tab (cloud/src/awxLive.ts): the site Worker's read-only gateway to the Airwallex sandbox, through
   * a service binding (AWX_READ). Purser Cloud holds no Airwallex key. Absent: each view says the sandbox is unavailable.
   */
  awxRead?: AwxReadBinding;
  /**
   * The Airwallex gateway (kit11's AwxGateway entrypoint, the AWX_GATEWAY service binding), for /mcp/airwallex: GET reads
   * of the sandbox only (cloud/src/claude/awxCodemode.ts). Purser Cloud holds no Airwallex key. Absent: execute refuses.
   */
  awxGateway?: AwxReadPort & GatewayRecordPort;
  /** The pilot requests on the website's desk (kit11's PilotInbox entrypoint, the PILOT_INBOX service binding; ./pilotAsks.ts). Absent: 503. */
  pilotInbox?: PilotInboxPort;
  /**
   * The security log's alarm thresholds (src/lib/securityEvents.ts alarmRules), e.g. "auth_failures=20,window=300"; a
   * Worker var. Unset: the defaults.
   */
  securityAlarms?: string;
  /** The ids of the honeytokens the operator planted (the Worker secret HONEYTOKEN_IDS, separated by commas): each has its own rows and alarm in the security log. */
  honeytokenIds?: string;
  /**
   * The platform operator's own ntfy topic (Worker secrets OPERATOR_NTFY_URL and OPERATOR_NTFY_TOKEN, 18 Dec 2026): a
   * tester's feedback pings it with the company's address and the kind of note, never the text. Unset: no ping.
   */
  operatorNtfy?: { url: string; token?: string };
  /** A second topic, told only when a security alarm comes back unseen (Worker secret OPERATOR_SECOND_NTFY_URL; ./alarmPush.ts). */
  operatorSecond?: { url: string };
  /** The ids of the honeytokens the owner planted (Worker secret PLANTED_HONEYTOKENS, comma-separated). Only these send a push (./alarmPush.ts). */
  plantedTokens?: string;
  /** Decoys in place of the plain 404 for a program that probes (../../src/decoys/door.ts). Absent, the default: there are none. */
  decoys?: Decoys;
  /** 18 Dec 2026: a new company's mail address made on Cloudflare (./mailRoute.ts), from the Worker secret MAIL_ROUTE_TOKEN. */
  mailRoute?: MailRouteCfg;
  /**
   * Sign in with Google, Microsoft, GitHub or Apple (cloud/src/oidc.ts): the OpenID Connect clients the platform registered.
   * Absent, or a provider missing: its routes answer 404 and the console shows no button for it.
   */
  oidc?: OidcEnv;
  /**
   * Apple Wallet passes for the agents' cards (./walletPass.ts), only when the owner set every PASS_* secret and TEAM_ID.
   * Absent: GET /v1/partner-rails says the pass is not available, the console shows no button, the pass routes answer 404.
   */
  walletPass?: PassConfig;
  /** Headless Purser (cloud/src/headless/, docs/headless.md): Slack, Teams, Web Push and the talk model; all optional, off unset. */
  headless?: HeadlessConfig;
}

/** audit: what the request found out about its caller, for its security event (./securityAudit.ts); a route may add to it. */
interface Ctx { env: CloudEnv; req: Request; url: URL; now: Date; params: string[]; caller: Caller | null; db: TenantDb | null; audit: Audit; /** A confirmed change's proposing key (./pendingChanges.ts): a key it makes stays that key's child. */ proposedBy?: string; /** A platform act that waited runs now (./platformActs.ts): it does not wait again, and what it changes must be as it was then. */ waited?: { was: string } }
type Need = "public" | "platform" | Scope;
/** `was`: the scope the released API names here, still in the published file beside `need`: whoever the route lets in with it holds `need` too. */
interface Route { method: "GET" | "POST" | "DELETE"; path: string; summary: string; need: Need; was?: Scope; run: (c: Ctx) => Promise<Response> }

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "strict-transport-security": "max-age=31536000; includeSubDomains" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
/** Every error has one shape: a sentence for a person and a stable code for a program. */
/** The routes that exist for the demo's samples only (ASVS V14.2.2): 404 in a production deployment. */
export const SAMPLE_ROUTES: ReadonlySet<string> = new Set(["POST /v1/auth/guest"]);

/** The address a rate limit counts: an IPv4 address as is, an IPv6 address by its /64 (./netKey.ts; every D1 limit too). */
export { edgeKey };

const CODES: Record<number, string> = { 400: "bad_request", 401: "unauthorized", 403: "forbidden", 404: "not_found", 405: "method_not_allowed", 409: "conflict", 413: "too_large", 415: "unsupported_media_type", 422: "unprocessable", 429: "rate_limited", 500: "internal", 502: "upstream" };
// A 429 says when to come back (security scan, 14 Nov).
export const err = (status: number, error: string) => {
  const r = json(status, { error, code: CODES[status] ?? "error" });
  if (status === 429) r.headers.set("retry-after", "60");
  return r;
};
/** The website's desk refused or did not answer (./pilotAsks.ts); anything else is a fault of ours and goes on. */
const asksAway = (e: unknown): Response => { if (e instanceof AsksAway) return json(e.status, { error: e.message, code: e.code }); throw e; };
const notFound = (what: string) => err(404, `no ${what}`);
/** Only a person of the platform signed in with their own passkey (an admin session): no key, and so no script or agent that holds one. */
function requireAdminPerson(c: Ctx): void {
  if (!/^Bearer pas\./.test(c.req.headers.get("authorization") ?? "")) throw new PilotRefused(403, "agreement_person", "only a person of the platform, signed in with their own passkey, does this; nothing was changed");
}
/** The company of the route, when it is a real one that is open; null for a closed one, the demo and the trials. */
async function openCompany(c: Ctx): Promise<string | null> {
  const id = c.params[0]!;
  if (!/^t_[A-Za-z0-9_-]{6,64}$/.test(id) || isTryTenant(id) || isDemoTenant(id)) return null;
  const t = await c.env.sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [id]);
  return t && !t.closed_at ? id : null;
}
/** One person, invite or key too many today (./companyQuota.ts): when it opens again. */
function overQuota(why: string, now: Date): Response {
  const r = json(429, { error: why, code: "company_quota" });
  r.headers.set("retry-after", String(Math.ceil((Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`) + 86_400_000 - now.getTime()) / 1000)));
  return r;
}
/** A platform act on this company that loosens (./platformActs.ts): the answer that it waits, or null to go on. Asked after every other check. */
async function actWaits(c: Ctx, tenantId: string, route: string, what: ActWhat, sent: unknown, reason: string | null, now: Readonly<Record<string, string | number | null>>, to: Readonly<Record<string, string | number | null>> = {}): Promise<Response | null> {
  const was = JSON.stringify(now);
  if (c.waited) return c.waited.was === was ? null : json(409, { error: "what this changes was changed since it was asked for, so it is not made", code: "changed_since" });
  const w = await holdAct(c.env, { tenantId, route, params: c.params, what, body: sent, reason, was, asks: asksOf(now, to), by: c.audit.admin ?? "legacy", now: c.now });
  if (!w) return null;
  c.audit.detail = { ...(c.audit.detail ?? {}), company: tenantId, act_waits: w.id, what };
  return json(202, { waiting: { id: w.id, what, starts_at: w.starts_at, say: ASKED }, note: "nothing changed yet: a second named admin starts it at once (POST /v1/admin/acts/{id}/confirm), or it starts at that time; every owner and CFO of the company was told and can stop it" });
}
/** The acts that wait, for the platform's page, each with why this admin cannot be its second person, or null. */
async function actsFor(c: Ctx) {
  const items = [];
  for (const r of await waitingActs(c.env.sql, null, c.now)) items.push({ id: r.id, say: sayAct(actOf(r).what, { name: (await c.env.sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [r.tenant_id]))?.name ?? r.tenant_id, by: r.proposed_by.replace("platform:", ""), why: actOf(r).reason ?? "" }, actOf(r).asks), tenant: r.tenant_id, route: r.route, what: actOf(r).what, asks: actOf(r).asks, reason: actOf(r).reason, asked_by: r.proposed_by, asked_at: r.proposed_at, starts_at: startsAt(r), second_admin: await secondAdmin(c.env.sql, r, c.audit.admin ?? "legacy") });
  return items;
}
/** Runs an act that waited through its own route, as the admin who asked for it, with every check of that route made again. */
async function runAct(env: CloudEnv, r: ActRow, by: string, now: Date): Promise<{ status: number; answer: unknown }> {
  const a = await takeAct(env, r, by, now), [method, path] = r.route.split(" ") as [string, string], hit = ROUTES.find((x) => x.method === method && x.path === path)!;
  const url = new URL(path.replace("{id}", r.tenant_id), env.origin), audit: Audit = { platform: true, admin: r.proposed_by.replace(/^platform:/, "") };
  // Who asked must still be an admin here: a key taken out of ADMIN_KEYS takes along what it asked for.
  if (!(await liveAdminKeySha(env, audit.admin!, now))) {
    await tellDropped(env, r, "admin_gone", now);
    return { status: 409, answer: { error: "the admin who asked for this has no working key any more, so it is not made", code: "admin_gone" } };
  }
  const res = await hit.run({ env, req: new Request(url, { method, headers: { "content-type": "application/json" }, ...(a.body === null ? {} : { body: JSON.stringify(a.body) }) }), url, now, params: a.params, caller: null, db: null, audit, waited: { was: a.was } })
    .catch((e: unknown) => { if (e instanceof PilotRefused) return json(e.status, { error: e.message, code: e.code }); throw e; });
  const answer = await res.json().catch(() => null) as { code?: unknown } | null;
  if (res.status < 400) await tellStarted(env, r, a.what, by, now); else await tellDropped(env, r, answer?.code === "changed_since" ? "changed_since" : "refused_now", now);
  logEvent(res.status < 400 ? "info" : "warn", "platform.act_ran", { tenant: r.tenant_id, act: r.id, what: a.what, by, status: res.status }, now);
  return { status: res.status, answer };
}
/** The five-minute job: platform acts whose day is over and that nobody stopped (./platformActs.ts). One that fails keeps no other from its turn. */
export async function startDueActs(env: CloudEnv, now: Date): Promise<{ started: number; refused: number }> {
  const out = { started: 0, refused: 0 };
  for (const r of await dueActs(env, now)) {
    try { if ((await runAct(env, r, "purser:wait_over", now)).status < 400) out.started++; else out.refused++; } catch (e) {
      out.refused++;
      logEvent("error", "platform.act_failed", { tenant: r.tenant_id, act: r.id, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now);
    }
  }
  return out;
}

/** The caller's company as a sandbox (./pilot.ts), for GET /v1/me: { on, pilot, max_cents (the most one payment may be, in euro cents; null: no such cap) }, or null for an ordinary company. */
async function sandboxOf(c: { env: CloudEnv; caller: Caller | null }): Promise<{ on: true; pilot: boolean; max_cents: number | null } | null> {
  const m = c.caller ? await companyMode(c.env.sql, c.caller.tenantId) : null;
  return m?.sandbox ? { on: true, pilot: m.pilot, max_cents: m.caps?.invoice_max_cents ?? null } : null;
}
/** A platform admin passkey refusal (./adminPasskeys.ts) as its answer: status, words and code; anything else is thrown on. */
const adminRefusal = (e: unknown): Response => { if (e instanceof AdminPasskeyRefused) return json(e.status, { error: e.message, code: e.code }); throw e; };

/**
 * The request's body as text, read with a running byte count and stopped past `maxBytes` (red team round 4: without a
 * content-length the whole body was read before its size was checked; 200 MB on a public route).
 */
async function readCapped(req: Request, maxBytes: number): Promise<string> {
  const text = await cappedText(req, maxBytes);
  if (text === null) throw new BadRequest(`the body is larger than ${maxBytes} bytes`);
  return text;
}

/** A body that does not say it is JSON (ASVS V13.1.5, V13.2.5): refused with 415 before a byte of it is read. */
export class UnsupportedMediaType extends Error {}
/** A body of one of `types` (text/csv for shadow mode), read capped; any other type is refused with 415 before it is read. */
async function textBody(c: Ctx, types: readonly string[], maxBytes: number): Promise<string> {
  const type = (c.req.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (!types.includes(type)) throw new UnsupportedMediaType(`send the body with Content-Type: ${types.join(" or ")}`);
  if (Number(c.req.headers.get("content-length") ?? 0) > maxBytes) throw new BadRequest(`the body is larger than ${maxBytes} bytes`);
  return readCapped(c.req, maxBytes);
}
/** application/json, with any parameters (a charset), in any case; nothing else (not text/json, not application/jsonp). */
export const isJsonType = (v: string | null): boolean => /^application\/json\s*(?:;|$)/i.test((v ?? "").trim());

/** The JSON body's text, as sent (a sync proof signs these bytes), after the type and size checks. */
async function rawJson(c: Ctx, maxBytes: number): Promise<string> {
  if (!isJsonType(c.req.headers.get("content-type"))) throw new UnsupportedMediaType("send the body as JSON with Content-Type: application/json");
  const len = Number(c.req.headers.get("content-length") ?? 0);
  if (len > maxBytes) throw new BadRequest(`the body is larger than ${maxBytes} bytes`);
  return readCapped(c.req, maxBytes);
}

async function body<T>(c: Ctx, schema: z.ZodType<T>, maxBytes = 1_000_000, text?: string): Promise<T> {
  text ??= await rawJson(c, maxBytes);
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new BadRequest("the body is not JSON"); }
  const r = schema.safeParse(parsed);
  if (!r.success) throw new BadRequest(`the body does not fit: ${r.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ")}`);
  return r.data;
}

/**
 * A body a route can do without: null when none was sent. Whatever was sent is read: JSON that fits, or a 400, whatever
 * its Content-Type says. A choice in it (which bank pays) is never dropped for the route's default.
 */
async function optionalBody<T>(c: Ctx, schema: z.ZodType<T>, maxBytes: number): Promise<T | null> {
  if (Number(c.req.headers.get("content-length") ?? 0) > maxBytes) throw new BadRequest(`the body is larger than ${maxBytes} bytes`);
  const text = c.req.body ? await readCapped(c.req, maxBytes) : "";
  if (!text) return null;
  if (!isJsonType(c.req.headers.get("content-type"))) throw new BadRequest("send the body as JSON with Content-Type: application/json, or send none");
  return body(c, schema, maxBytes, text);
}

/** The runner's post-quantum proof on a sync route (./syncChannel.ts): null when it passes, else the refusal. */
async function pqSyncGate(c: Ctx, text: string | null): Promise<Response | null> {
  try {
    // The path signed is the path and the query as sent (a mail page's limit and cursor are signed too).
    await checkSyncChannel({ sql: c.env.sql, tenantId: c.caller!.tenantId, caller: c.caller!, method: c.req.method, path: c.url.pathname + c.url.search, header: c.req.headers.get(PQ_SYNC_HEADER), body: text, now: wallClock(c) });
    return null;
  } catch (e) {
    if (e instanceof ChannelRefusal) return json(401, { error: `post-quantum sync proof refused (${e.code}): ${e.message}`, code: "unauthorized" });
    throw e;
  }
}

const db = (c: Ctx) => c.db!;
/** The header a page's own background poll sends (./console.ts workPoll): it does not count as the person acting. */
const BACKGROUND_HEADER = "x-purser-background";
/**
 * A session's answer says how many seconds it has left if the person does nothing more (its idle end, ./auth.ts), so the
 * console warns before the right moment. A response whose headers cannot change (a stream passed on) goes as it is.
 */
function withSessionLeft(res: Response, caller: Caller | null, now: Date): Response {
  if (!caller || caller.kind !== "session" || caller.sessionEndsAt === undefined) return res;
  try { res.headers.set("x-purser-session-left", String(Math.max(0, Math.floor((caller.sessionEndsAt - now.getTime()) / 1000)))); } catch { /* immutable headers */ }
  return res;
}
/** The clock itself, not the demo company's month end (c.now): a link's five minutes are real minutes for everyone. */
const wallClock = (c: Ctx) => (c.env.now ?? (() => new Date()))();
/** A new person's request: their name, e-mail and role. */
/** The console menu's pages outside accounts payable: shown or not (./consolePages.ts). */
const PagesBody = z.object({ non_ap: z.boolean() }).strict();
/** A person's new role. */
const RoleBody = z.object({ role: z.enum(ROLES as [Role, ...Role[]]) }).strict();
const UserBody = z.object({ display_name: z.string().min(1).max(120), email: z.string().email().max(200).optional(), role: z.enum(ROLES as [Role, ...Role[]]) }).strict();
/**
 * What an API key may only propose (./stepUp.ts PROPOSE_ONLY_ROUTES; ./pendingChanges.ts), with the schema its body is
 * checked against when it is proposed (null: the route takes no body). The route checks it again when it runs.
 */
const PROPOSAL_BODIES: Record<string, z.ZodType<unknown> | null> = {
  "POST /v1/keys": z.lazy(() => KeyBody), "POST /v1/users": UserBody,
  "POST /v1/users/{id}/enrolment": null, "POST /v1/users/{id}/erase": null,
};
/** A new API key's request: its name, its scopes (read, sync, admin, propose) and its life in days. */
const KeyBody = z.object({ name: z.string().min(1).max(80), scopes: z.array(z.enum(SCOPES as [Scope, ...Scope[]])).min(1), expires_in_days: z.number().int().min(1).max(KEY_MAX_DAYS).optional(), /** The RFC 7638 thumbprint of the program's P-256 public key: the key then works only with a DPoP proof (./dpop.ts). */ dpop_jkt: z.string().regex(JKT, "the thumbprint of a P-256 public key (RFC 7638): 43 letters and digits").optional() }).strict();
/** The request bodies the OpenAPI document shows, from the zod schemas the routes parse them with. */
/** An offboarding's request: the company's address typed again, and the staged export the owner downloaded. */
// archive_years (30 Nov, compliance review item 4): the company's instruction to keep its books archived seven years after it leaves; without it they go after a 30-day grace period.
const OffboardBody = z.object({ confirm: z.string().min(1).max(80), export_id: z.string().min(1).max(80), archive_years: z.literal(7).optional() }).strict();
/** Routes that answer without a body too (cloud/src/engine/routes.ts): the API description says so, so no program that sends none is told it is wrong. */
const OPTIONAL_BODY = new Set(["POST /v1/engine/proposals/{id}/retry", "POST /v1/engine/invoices/{id}/pay"]);
const BODIES: Record<string, z.ZodType> = { "POST /v1/keys": KeyBody, "POST /v1/company/pages": PagesBody, "POST /v1/users/{id}/role": RoleBody, "POST /v1/offboarding": OffboardBody, ...ENGINE_BODIES, ...VALUE_BODIES, ...INCIDENT_BODIES, ...FINDER_BODIES, ...QUESTION_BODIES, ...PAYDAY_BODIES, ...MONTH_END_BODIES, ...KEY_CHECK_BODIES, ...BOOK_BODIES, ...AGENT_PASS_BODIES, "POST /v1/a2a": CounterpartyBody, "POST /v1/a2a/counterparties": CounterpartyKeyBody, ...FLOW_BODIES, ...TRY_AGENT_BODIES, ...HEADLESS_BODIES, ...BREACH_BODIES };
/** A key's row without the hash of its secret: secrets never leave, not even hashed. */
export function withoutSecret(r: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...r };
  delete copy.secret_sha256;
  return copy;
}
/** The sanctions list Purser Cloud holds, for the KYB check's own screening (./sanctionsList.ts); null: none uploaded. */
async function kybScreen(env: Pick<CloudEnv, "sql" | "asset">): Promise<CloudScreen | null> {
  try {
    await seedSanctionsList(env.sql, env.asset, new Date());
  } catch (e) {
    // The deployment's own file was refused or not stored: the list already here, if any, is still the one to screen by.
    logEvent("error", "sanctions_list_seed_refused", { error: (e instanceof Error ? e.message : String(e)).slice(0, 200) });
  }
  try {
    return await cloudScreen(env.sql);
  } catch (e) {
    throw new KybRefused("kyb_screening", `the sanctions list Purser Cloud holds could not be read (${(e instanceof Error ? e.message : String(e)).slice(0, 200)}); nothing was recorded`);
  }
}

/** The platform's configuration, or 404: the cloud does not offer Airwallex accounts through Purser. */
function platformOf(c: Ctx): AwxPlatformEnv {
  if (!c.env.awxPlatform) throw new PlatformRefused(404, "opening an Airwallex account through Purser is not switched on");
  return c.env.awxPlatform;
}
/** The OAuth connection configuration, or 404: the cloud does not offer connecting accounts by OAuth. */
function connectOf(c: Ctx): ConnectEnv {
  if (!c.env.connect) throw new ConnectRefused(404, "connecting accounts by OAuth is not switched on");
  return c.env.connect;
}
/** Keys the platform gave a person, which whoever had their passkey cannot have made: a passkey's removal leaves them (a recovery under way goes on). */
const PLATFORM_KEYS = ["recovery", "first-owner"];
const NOT_THE_PLATFORMS = "(purpose IS NULL OR purpose NOT IN ('recovery', 'first-owner'))";
/** The live API keys behind a person: the ones they made and the ones those made (they carry the same person). */
async function keysBehindPerson(t: TenantDb, person: string, iso: string): Promise<{ id: string; name: string; scopes: string; parent_key: string | null }[]> {
  type K = { id: string; name: string; scopes: string; parent_key: string | null; expires_at: string | null; purpose: string | null };
  const both = await Promise.all([t.select<K>("api_keys", { created_by_user: person, revoked_at: null }, { order: ["id"] }), t.select<K>("api_keys", { created_by: person, revoked_at: null }, { order: ["id"] })]);
  return [...new Map(both.flat().filter((k) => k.expires_at && k.expires_at > iso && !PLATFORM_KEYS.includes(k.purpose ?? "")).map((k) => [k.id, { id: k.id, name: k.name, scopes: k.scopes, parent_key: k.parent_key }])).values()];
}
/** Key names for a notice: one line each, cut short. */
const keyNames = (ks: { id: string; name: string; scopes: string }[]): string => (ks.slice(0, 20).map((k) => `${k.name.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").slice(0, 80)} (${k.scopes}, ${k.id})`).join("; ") || "none") + (ks.length > 20 ? ` and ${ks.length - 20} more` : "");
/** The engine of an open company the platform names, for its books' check and repair; 404 where there is none. */
async function booksEngine(c: Ctx) {
  const id = c.params[0]!;
  const t = /^t_[A-Za-z0-9_-]{6,64}$/.test(id) ? await c.env.sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [id]) : null;
  const used = t && !t.closed_at && c.env.engine ? (await feedAlarms(c.env.sql)).has(id) || await c.env.sql.first("SELECT 1 AS x FROM engine_companies WHERE tenant_id = ?", [id]).catch(() => null) : null;
  if (!used) throw new RecoveryRefused(404, "no open company of this id has an engine here");
  // In a box: an engine's stub answers to any name, `then` too, so a promise may not hold it bare.
  return { engine: c.env.engine!(id) };
}
function chatProductOf(c: Ctx): ChatProduct {
  const p = c.params[0]!;
  if (!isChatProduct(p)) throw new ChatHookRefused(404, "no such chat product (slack or teams)");
  return p;
}
/** The OpenID Connect provider in the path (google, microsoft or apple), or 404. */
function idpOf(c: Ctx, fixed?: IdpName): IdpName {
  const p = fixed ?? c.params[0]!;
  if (!isIdp(p)) throw new OidcRefused(404, "no such sign-in provider (google, microsoft, github or apple)");
  return p;
}
/**
 * A provider's code, as the providers write them (21 Dec 2026): any visible ASCII. Google's hold a slash ("4/0A…") and a
 * personal Microsoft account's a dollar sign; the narrower rule before refused both. It is only ever sent back to the
 * provider's token endpoint, form-encoded, and carried in an address's fragment, URL-encoded.
 */
const PROVIDER_CODE = /^[\x21-\x7e]{1,2048}$/;
const OidcFinish = z.object({ code: z.string().regex(PROVIDER_CODE), state: z.string().min(16).max(200).regex(/^[A-Za-z0-9_-]+$/), browser_secret: z.string().min(16).max(200).regex(/^[A-Za-z0-9_-]+$/) }).strict();
/** The provider's answer, forwarded to the console's fragment (no server sees it there): the code and state, or an error. */
function oidcBack(c: Ctx, provider: IdpName, q: URLSearchParams, status = 302): Response {
  const keep = (v: string | null, shape = /^[A-Za-z0-9._~-]{1,200}$/) => (v && shape.test(v) ? v : "");
  const out = new URLSearchParams({ provider });
  const code = keep(q.get("code"), PROVIDER_CODE), state = keep(q.get("state")), error = keep(q.get("error"));
  if (code && state) { out.set("code", code); out.set("state", state); } else out.set("error", error || "invalid_request");
  return new Response(null, { status, headers: { location: `${c.env.origin}/#/oidc?${out.toString()}`, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
/** Who reads and closes the mails that became no invoice: a signed-in person of a company whose own invoices are open. */
async function mailPerson(c: Ctx): Promise<string> {
  if (c.caller!.kind !== "session" || !c.caller!.user || c.caller!.via || isDemoTenant(c.caller!.tenantId)) throw new AuthError(403, "only a signed-in person reads the company's e-mail; a key, an agent or a model cannot");
  await requireOwnInvoicesOpen(c.env.sql, c.caller!.tenantId, c.now);
  return c.caller!.user;
}
/** The role a person has before this request changes it, for the security log: an owner who leaves is more than a person who leaves. */
async function roleBefore(c: Ctx, id: string): Promise<{ was?: string }> {
  const r = await c.env.sql.first<{ role: string }>("SELECT role FROM users WHERE tenant_id = ? AND id = ?", [c.caller!.tenantId, id]);
  return r ? { was: r.role } : {};
}
/** A signed-in person (not a key): their own sign-in identities. */
function personOnly(c: Ctx): void {
  if (c.caller!.kind !== "session" || !c.caller!.user || isDemoTenant(c.caller!.tenantId)) throw new AuthError(403, "only a signed-in person links their own sign-in accounts");
}
function providerOf(c: Ctx): OAuthProviderName {
  const p = c.params[0]!;
  if (!isProvider(p)) throw new ConnectRefused(404, "no such provider (airwallex, moneybird, xero, quickbooks or exact)");
  return p;
}
/** A signed-in owner, for connecting or disconnecting an account (never a key: a key cannot consent for the company). */
function ownerSession(c: Ctx): void {
  if (c.caller!.via && c.caller!.role === "owner") throw new PasskeyRequired("connect an account");
  if (c.caller!.kind !== "session" || c.caller!.role !== "owner" || c.caller!.via) throw new AuthError(403, "only a signed-in owner connects or disconnects the company's accounts");
}
/** Purser Security's command centre and its signals (./securityCentre.ts): a signed-in owner of this company only. */
function securityOwner(c: Ctx): void {
  if (c.caller!.via && c.caller!.role === "owner") throw new PasskeyRequired("open the security centre");
  if (c.caller!.kind !== "session" || c.caller!.role !== "owner" || c.caller!.via) throw new AuthError(403, "only a signed-in owner opens Purser Security's command centre");
}
/**
 * What Sentinel Guard stopped: an owner's, and the CFO's to read (24 Dec), who may let go what a takeover stopped when the
 * owner who should lost their access (./guard.ts mayLift says when). With a passkey session, never a key.
 */
function guardReader(c: Ctx): void {
  if (c.caller!.kind === "session" && c.caller!.role === "cfo" && !c.caller!.via) return;
  securityOwner(c);
}
/** The signals' window in hours (?hours=, 1 to a week; 24 by default). */
/** The company's posture, as its owner's page and its workstation's app both read it: its own signals, and what its integrity alarms were. */
const postureOf = async (c: Ctx) => ({ ...centrePosture(await runtimeSignals(c.env.sql, db(c), c.caller!.tenantId, c.now, signalHours(c))), integrity: await integrityWhats(c.env.sql, c.caller!.tenantId, c.now, signalHours(c)) });
function signalHours(c: Ctx): number {
  const v = c.url.searchParams.get("hours");
  if (v === null) return 24;
  if (!/^\d{1,3}$/.test(v) || Number(v) < 1 || Number(v) > SIGNAL_HOURS_MAX) throw new BadRequest(`hours must be a whole number from 1 to ${SIGNAL_HOURS_MAX}`);
  return Number(v);
}
/** A signed-in owner only: not a key, not another role. */
function ownerOnly(c: Ctx): void {
  if (c.caller!.via && c.caller!.role === "owner") throw new PasskeyRequired("open the Airwallex account");
  if (c.caller!.kind !== "session" || c.caller!.role !== "owner" || c.caller!.via) throw new AuthError(403, "only a signed-in owner opens or verifies the company's Airwallex account");
}

const SLUG = z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/, "a slug is lowercase letters, digits and dashes");
/**
 * Addresses no company may have (red team round 5): a company's address is also its inbox (slug@domain), and these are
 * the mailboxes certificate authorities and mail systems write to (RFC 2142, CA/Browser Forum domain validation).
 */
export const RESERVED_SLUGS = new Set([DEMO_SLUG, "postmaster", "hostmaster", "webmaster", "admin", "administrator", "abuse", "root", "noreply", "no-reply",
  "mailer-daemon", "security", "ssl-admin", "info", "support", "www", "mail", "dmarc", "dmarc-reports", "bounce", "bounces", "purser", "api", "console"]);
const NEW_SLUG = SLUG.refine((v) => !RESERVED_SLUGS.has(v), "this address is reserved");

/**
 * A change to the company's approval keys, or a refusal of one (review finding 2), told to every owner: a security event
 * in the console (GET /v1/security/events) and an event to the company's alert webhook. Telling never fails the request.
 */
/**
 * 30 Nov (layer 4): what a person just signed with the passkey, as the engine holds it, to every alert target of the
 * company (./alerts.ts dispatchConfirmation): a channel the approval page's script does not control. After the answer
 * where the Worker allows it.
 *
 * It fails closed (security review item 2): with the CFO's cancel window set (`cooldownUntil`), the engine holds the
 * payment until it hears here that the confirmation reached at least one target; reaching none (every delivery failed
 * or capped, no target, or this never finishing) leaves it held past its window, and a person cancels or releases it.
 * A confirmation that reached no one, or any that failed or was capped, is an alarm: an integrity.alarm in the
 * platform's security log and a notice to every owner.
 */
async function confirmApproval(c: Ctx, confirmation: ConfirmationMessage, cooldownUntil?: string | null): Promise<void> {
  const tenantId = c.caller!.tenantId;
  const work = (async () => {
    let deliveries: Delivery[] = [];
    let error: string | null = null;
    try {
      deliveries = await dispatchConfirmation({ sql: c.env.sql, tenantId, now: c.now, out: c.env.outbound, providers: c.env.alerts, retryDelayMs: c.env.retryDelayMs ?? 500, origin: c.env.origin }, confirmation);
    } catch (x) {
      error = x instanceof Error ? x.message.slice(0, 200) : "unknown";
      logEvent("warn", "alert.confirm_failed", { tenant: tenantId, error });
    }
    const verdict = confirmationVerdict(deliveries, error);
    const held = Boolean(cooldownUntil) && !verdict.delivered;
    if (cooldownUntil && c.env.engine) {
      try { await c.env.engine(tenantId).confirmation({ proposal_id: confirmation.proposal_id, delivered: verdict.delivered, reason: verdict.reason }); } catch (x) {
        // The engine keeps it awaiting: held all the same (fail closed); the alarm below still goes.
        logEvent("error", "confirmation_outcome_not_recorded", { tenant: tenantId, proposal: confirmation.proposal_id, error: x instanceof Error ? x.message.slice(0, 200) : "unknown" });
      }
    }
    if (verdict.delivered && !verdict.failed && !verdict.capped) return;
    const alarm = confirmationRaisesAlarm(tenantId, verdict, error);
    const detail = { what: "confirmation_undelivered", proposal: confirmation.proposal_id, sent: String(verdict.sent), failed: String(verdict.failed), capped: String(verdict.capped), held: held ? "yes" : "no", reason: verdict.reason, ...(!error && !deliveries.length && await noChannelYet(c.env.sql, tenantId, c.now) ? { no_channel_yet: "yes" } : {}), ...(alarm ? {} : { alarm: "no: a /try company has no alert target" }) };
    await recordSecurityEvent(c.env.sql, { kind: "integrity.alarm", tenant: tenantId, actor: "purser", route: null, status: null, ip: null, detail }, c.now, alarm ? alarmRules(c.env.securityAlarms) : []);
    await tellEveryOwner(c.env, tenantId, { kind: verdict.delivered ? "confirmation.partly_undelivered" : "confirmation.undelivered", actor: "purser", detail: { proposal: confirmation.proposal_id, sent: detail.sent, failed: detail.failed, capped: detail.capped, held: detail.held }, hook: "security.confirmation_undelivered" }, c.now);
  })();
  // Nobody to tell: nothing leaves, so the answer waits for the hold and the page that asked says it is held.
  if (c.env.waitUntil && (await liveTargetsOf(c.env.sql, tenantId, c.now)).length) c.env.waitUntil(work);
  else await work;
}

/**
 * Whether an undelivered confirmation raises an alarm: always, except on a /try visitor's test company that has no
 * alert target at all, where it is what every approval does (v1.7.0: it filled the live demo's alarm count). A delivery
 * that failed or was capped, or an error, is an alarm on any company.
 */
export function confirmationRaisesAlarm(tenantId: string, verdict: { sent: number; failed: number; capped: number }, error: string | null): boolean {
  const noTarget = !error && verdict.sent === 0 && verdict.failed === 0 && verdict.capped === 0;
  return !(noTarget && isTryTenant(tenantId));
}

/** What a confirmation's deliveries add up to: delivered when at least one target got it. */
export function confirmationVerdict(deliveries: readonly Delivery[], error: string | null = null): { delivered: boolean; sent: number; failed: number; capped: number; reason: string } {
  const sent = deliveries.filter((d) => d.status === "sent").length;
  const failed = deliveries.filter((d) => d.status === "failed" || d.status === "no_provider").length;
  const capped = deliveries.filter((d) => d.status === "capped").length;
  const reason = error ? `the confirmation could not be sent (${error})` : deliveries.length === 0 ? NO_ALERT_TARGET : `${sent} sent, ${failed} failed, ${capped} capped`;
  return { delivered: sent > 0, sent, failed, capped, reason };
}

/** The wait of a new or changed target (./activation.ts): the deployment's ALERT_TARGET_DELAY_HOURS, 24 by default. */
const activationHours = (env: CloudEnv): number => env.targetActivationHours ?? TARGET_ACTIVATION_HOURS;

/**
 * A change to who hears about payments, told to every owner (security review item 1): an e-mail to each, the webhook
 * event security.<kind>, and the security event unless the change wrote its own (`event` false).
 */
async function tellWhoHears(c: Ctx, kind: string, detail: Record<string, string | null>, event: boolean): Promise<void> {
  await tellEveryOwner(c.env, c.caller!.tenantId, { kind, actor: c.caller!.principal, detail, hook: `security.${kind.replace(/\./g, "_")}`, event }, c.now);
}

/** POST /v1/security/settings: one setting a request, so that each waits, or starts, on its own. */
const SecuritySettingsBody = z.union([z.object({ step_up: z.boolean() }).strict(), z.object({ idle_minutes: z.union(IDLE_CHOICES.map((x) => z.literal(x))) }).strict(), z.object({ mail_days: z.union(MAIL_DAYS_CHOICES.map((x) => z.literal(x))) }).strict()]);

/** A setting an owner writes: null to write it now, or the row that waits a day or for a second person (./looseningWait.ts). */
const waits = (c: Ctx, setting: WaitSetting, to: WaitValue) => waitOrNow(c.env, { tenantId: c.caller!.tenantId, setting, to, by: c.caller!.principal, now: c.now });

/** A removed or replaced target, told on its own channel that it no longer hears; never fails the request. */
async function tellRemoved(c: Ctx, channel: TargetChannel, target: string, key: string): Promise<void> {
  const company = await companyInMail(c.env.sql, c.caller!.tenantId);
  const at = c.now.toISOString().slice(0, 16).replace("T", " ");
  const r = await sendPlain({ out: c.env.outbound, providers: c.env.alerts, tenantId: c.caller!.tenantId }, channel, target, {
    subject: `[Purser] Removed from ${company}'s payment alerts`,
    text: `An owner of ${company} removed this ${channel === "email" ? "address" : channel === "whatsapp" ? "number" : "channel"} from Purser's payment alerts at ${at} UTC. It no longer hears when a payment waits for the CFO, or what was approved. If you did not expect this, tell the company's other owners now. This message approves nothing and carries no link.`,
  }, `removed:${c.caller!.tenantId}:${key}`);
  await keepNumber(c.env.sql, c.caller!.tenantId, channel, target, r, c.now);
  logEvent(r?.ok ? "info" : "warn", "alert.removed_told", { tenant: c.caller!.tenantId, channel, to: maskTarget(channel, target), status: r ? r.status : "no_provider" });
}

/** Who may see and stop the company's recoveries (GET /v1/recovery, POST /v1/recovery/{request}/cancel); throws when not. */
async function mayStopRecovery(c: Ctx): Promise<void> {
  const caller = c.caller!;
  const keys = caller.role !== "owner" && caller.kind === "session" && caller.scopes.has("approve") && c.env.engine ? (await c.env.engine(caller.tenantId).status()).passkeys ?? [] : [];
  const no = vetoRefusal(caller, keys);
  if (no) throw new AuthError(403, no);
}

/**
 * A person's notice address was replaced or removed (24 Dec 2026): the OLD address is told, once, that it hears no more.
 * Without it, whoever takes over one owner's session could turn every later notice away from the others unseen. It names
 * no new address and carries no link. Never fails the request.
 */
async function tellOldAddress(c: Ctx, old: string, person: string): Promise<void> {
  const company = await companyInMail(c.env.sql, c.caller!.tenantId);
  const at = c.now.toISOString();
  const email = c.env.alerts?.email;
  let ok: boolean;
  try {
    ok = !!email && (await email.send({ to: old, tenant: c.caller!.tenantId, idempotencyKey: `old-address:${c.caller!.tenantId}:${person}:${at}`,
      subject: `[Purser] This address no longer gets ${company}'s security notices`,
      text: `An owner of ${company} changed the e-mail address Purser Cloud has for you at ${at.slice(0, 16).replace("T", " ")} UTC. Notices about passkeys, approval keys and payments no longer come to this address. If you did not ask for this, tell the company's other owners now, and look at Settings, Security: every owner reads who changed it there. This message approves nothing and carries no link.` })).ok;
  } catch { ok = false; }
  logEvent(ok ? "info" : "warn", "person.old_address_told", { tenant: c.caller!.tenantId, person, to: maskTarget("email", old), status: ok ? "sent" : email ? "failed" : "no_provider" });
}

/** A person change (./people.ts): its security event was written with the change; every owner is told the rest, and a deactivated person of their own deactivation. */
async function tellPersonChange(c: Ctx, kind: string, detail: Record<string, string | null>): Promise<void> {
  await tellEveryOwner(c.env, c.caller!.tenantId, { kind, actor: c.caller!.principal, detail, hook: `security.${kind.replace(/\./g, "_")}`, event: false, ...(kind === "person.deactivated" ? { person: detail.person ?? null } : {}) }, c.now);
}

/** The person's file in the reader's language, with the services this deployment sends with (./personData.ts, ./whoGets.ts). */
const deploymentOf = (c: Ctx): Promise<Deployment> => deploymentFor(c.env, c.caller!.tenantId);
const personOptions = async (c: Ctx) => ({ nl: c.url.searchParams.get("lang") === "nl", deployment: await deploymentOf(c) });

/** Only a signed-in owner (a passkey session, never a key): a person's deactivation, reactivation, role and the access review. */
const proofAnswer = async (run: () => Promise<Response>): Promise<Response> => {
  try { return await run(); } catch (e) { if (e instanceof ProofRefused) return json(e.status, { error: e.message, code: e.code }); throw e; }
};
function ownerPersonOnly(c: Ctx, what: string): void {
  if (!(c.caller!.kind === "session" && c.caller!.role === "owner" && !c.caller!.via)) throw new AuthError(403, `only a signed-in owner ${what}`);
}

/**
 * A person who no longer approves (deactivated, or given a role that does not): the engine revokes their approval keys
 * and sends what they signed that has not run back for a new signature (src/engine/host.ts forgetPasskey,
 * "deactivation"); every owner is told. "failed": the engine could not be reached, nothing of it changed.
 */
async function revokeApprovalKeys(c: Ctx, id: string, reason: string): Promise<{ revoked: number; voided: string[] } | "failed"> {
  if (!c.env.engine) return { revoked: 0, voided: [] };
  try {
    const gone = await c.env.engine(c.caller!.tenantId).forgetPasskey(id, { why: "deactivation" });
    if (gone.revoked || gone.security_keys) await tellOwners(c, "approval_key.removed", { person: id, reason, revoked: String(gone.revoked), security_keys: gone.security_keys ? String(gone.security_keys) : null });
    if (gone.voided?.length) await tellOwners(c, "approval.voided", { person: id, reason, proposals: gone.voided.join(" ") });
    return { revoked: gone.revoked, voided: gone.voided ?? [] };
  } catch (e) {
    logEvent("error", "person_engine_failed", { error: e instanceof Error ? e.message : String(e) }, c.now);
    return "failed";
  }
}

/**
 * A person whose approval keys were revoked may add one again when the database says so: they have access and a role that
 * approves (src/engine/host.ts admitPasskey). False: the engine could not be reached, and they still get none.
 */
async function admitIfApprover(c: Ctx, id: string): Promise<boolean> {
  try {
    const person = await db(c).one<{ role: Role; erased_at: string | null }>("users", { id });
    if (!c.env.engine || !person || person.erased_at || !scopesOf(person.role, { companyHasCfo: false }).has("approve") || (await isDeactivated(c.env.sql, c.caller!.tenantId, id))) return true;
    await c.env.engine(c.caller!.tenantId).admitPasskey(id);
    return true;
  } catch (e) {
    logEvent("error", "person_engine_failed", { error: e instanceof Error ? e.message : String(e) }, c.now);
    return false;
  }
}
const NOT_ADMITTED = { note: "the engine could not be reached, so this person cannot add an approval key yet: deactivate and reactivate them to try again" };

/**
 * The database's step after the engine's. Refused: the person keeps their place, so they may add a key again. Written:
 * the engine is asked once more, for a key that came in between.
 */
async function afterRevoking<T extends object>(c: Ctx, id: string, reason: string, write: () => Promise<T>): Promise<T & { note?: string }> {
  let out: T;
  try { out = await write(); } catch (e) { await admitIfApprover(c, id); throw e; }
  await revokeApprovalKeys(c, id, reason);
  return (await admitIfApprover(c, id)) ? out : { ...out, ...NOT_ADMITTED };
}

async function tellOwners(c: Ctx, kind: string, detail: Record<string, string | null>, approvers?: string[]): Promise<void> {
  await toldOwners(c, kind, detail, approvers);
}

/** A person's name or e-mail address was corrected: its event (`event`) was written with the correction; every owner is told of it. */
async function tellCorrected(c: Ctx, event: string | null, person: string, changed: string[]): Promise<void> {
  if (event) await tellEveryOwner(c.env, c.caller!.tenantId, { kind: "person.contact_corrected", actor: c.caller!.principal, detail: { person, fields: changed.join(",") }, hook: "security.person_contact_corrected", event: false, mail: { key: event }, ...(person === c.caller!.user ? {} : { person }) }, c.now);
}


/** Every owner hears that the company's export was made, by whom, with a session or a key, and how many documents it lists (24 Dec 2026). */
const tellExport = (c: Ctx, documents: string, exportId?: string): Promise<void> =>
  tellOwners(c, "company.exported", { with: c.caller!.kind === "key" ? "an API key" : "a signed-in session", documents, ...(exportId ? { export: exportId } : {}) });

/** A person's passkey signed something that was taken (./keyUse.ts): counted, and every owner told when it is unusual. Never throws. */
const passkeyUsed = (c: Ctx, kind: PasskeyUse, u: { keyId: string; person: string; ref: string }): Promise<void> =>
  c.caller!.tenantId.startsWith("t_try_") ? Promise.resolve() : notePasskeyUse(c.env.sql, c.caller!.tenantId, kind, u, c.now, (what, detail) => tellOwners(c, what, detail));

/** Tells every owner, as tellOwners; true only when the security event every owner reads was written, for a route that must fail closed untold. */
async function toldOwners(c: Ctx, kind: string, detail: Record<string, string | null>, approvers?: string[]): Promise<boolean> {
  const r = await ownersNotice(c, kind, detail, approvers);
  return r.recorded === true && r.owners.length > 0;
}
const ownersNotice = (c: Ctx, kind: string, detail: Record<string, string | null>, approvers?: string[]): Promise<NoticeResult> =>
  // Every owner, not only whoever made the change (outside audit, finding 1.3): ./ownerNotice.ts.
  // The person whose approval key or security key it was (detail.person) is told too (ASVS V2.5.5).
  tellEveryOwner(c.env, c.caller!.tenantId, { kind, actor: c.caller!.principal, detail, hook: `security.${kind.replace(/\./g, "_")}`, person: detail.person ?? null, ...(approvers?.length ? { approvers } : {}) }, c.now);

/** Tells every owner and CFO; true only when it was written down and everyone of them with an address was mailed. */
async function toldEach(c: Ctx, kind: string, detail: Record<string, string | null>): Promise<boolean> {
  const r = await tellEveryOwner(c.env, c.caller!.tenantId, { kind, actor: c.caller!.principal, detail, hook: `security.${kind.replace(/\./g, "_")}`, deciders: true }, c.now);
  return r.recorded === true && r.emails.length > 0 && r.emails.every((m) => m.status === "sent");
}

/**
 * An API key's call to a PROPOSE_ONLY route (A4f, ./pendingChanges.ts): its body is checked against the route's schema
 * (400 when it does not fit, as the route would answer), stored as sent with the path's parameters, and every owner is
 * told. Answers 202 with the change; nothing else changes until a signed-in owner confirms it with their passkey.
 */
async function proposeAsKey(c: Ctx, routeKey: string): Promise<Response> {
  const schema = PROPOSAL_BODIES[routeKey];
  let text = "";
  if (schema) {
    text = await rawJson(c, MAX_CHANGE_BODY);
    const parsed = await body(c, schema, MAX_CHANGE_BODY, text);
    // A key proposes no key with more scope than its own (the confirmed key is also capped to its expiry: ./auth.ts).
    if (routeKey === "POST /v1/keys") {
      const more = (parsed as { scopes: Scope[] }).scopes.filter((x) => !hasScope(c.caller!.scopes, x));
      if (more.length) throw new AuthError(403, `a key cannot propose a key with more scope than its own (${more.join(", ")})`);
    }
  }
  // A person the company does not have (or erased): refused now, as the route would, not stored for an owner to find.
  if (routeKey.includes("/v1/users/{id}/")) {
    const u = await db(c).one<{ erased_at: string | null }>("users", { id: c.params[0]! });
    if (!u || u.erased_at) return notFound("such person in this company");
  }
  const change = await proposeChange(c.env.sql, { tenantId: c.caller!.tenantId, route: routeKey, params: c.params, body: text, by: c.caller!.principal, byUser: c.caller!.user, now: c.now, macKey: c.env.sessionSecret });
  c.audit.detail = { ...(c.audit.detail ?? {}), pending_change: change.id, proposed: routeKey };
  await tellOwners(c, "change.proposed", { change: change.id, route: routeKey, key_id: c.caller!.principal, expires_at: change.expires_at });
  return json(202, { change, code: "confirmation_required", message: "an API key only proposes this change: it waits for a signed-in owner to confirm it with their passkey (POST /v1/changes/{id}/confirm). Nothing has changed yet." });
}

/**
 * A change a key proposed, now confirmed by a signed-in owner: the route it names runs once, as that owner, with the
 * body as proposed. Its own security event is recorded as if the owner had called it, with the change's id.
 */
async function runConfirmedChange(c: Ctx, change: ChangeRow): Promise<Response> {
  const [method, pattern] = change.route.split(" ") as [string, string];
  const r = ROUTES.find((x) => x.method === method && x.path === pattern);
  if (!r || !PROPOSE_ONLY_ROUTES.has(change.route)) { await noteResult(c.env.sql, c.caller!.tenantId, change.id, 409); return err(409, "this change names a route that is no longer one a key proposes; it is not run"); }
  const params = viewOf(change, c.now).params;
  let i = 0;
  const url = new URL(pattern.replace(/\{[^}]+\}/g, () => encodeURIComponent(params[i++] ?? "")), c.url);
  const headers = new Headers(c.req.headers);
  headers.delete("content-length");
  if (change.body) headers.set("content-type", "application/json"); else headers.delete("content-type");
  const req = new Request(url, { method, headers, ...(change.body ? { body: change.body } : {}) });
  need(c.caller!, r.need as Scope);
  const audit: Audit = { tenant: c.caller!.tenantId, actor: c.caller!.principal, detail: { pending_change: change.id, proposed_by: change.proposed_by } };
  const inner: Ctx = { ...c, req, url, params, audit, proposedBy: change.proposed_by };
  let res: Response;
  try {
    res = await r.run(inner);
  } catch (e) {
    await noteResult(c.env.sql, c.caller!.tenantId, change.id, e instanceof AuthError ? e.status : e instanceof BadRequest ? e.status : 500);
    throw e;
  }
  await noteResult(c.env.sql, c.caller!.tenantId, change.id, res.status);
  await auditRequest(c.env, req, res.clone(), pattern, audit, c.now);
  await tellOwners(c, "change.confirmed", { change: change.id, route: change.route, proposed_by: change.proposed_by, status: String(res.status) });
  const out = new Response(res.body, res);
  out.headers.set("x-purser-change", change.id);
  return out;
}

/** The card actions that let an agent's card spend, or spend on it: refused while the company's emergency stop is on. */
const CARD_SPEND_KINDS: ReadonlySet<string> = new Set(["issue", "unfreeze", "limits", "test", "edge"]);
const STOP_UNREAD = "the company's emergency stop could not be read, so no card action that can spend runs now; try again";
const STOP_UNSIGNED = "the company's emergency stop could not be read: the last record that lifts it stands on no signed change, so no card action that can spend runs until the CFO turns the stop on and lifts it again with the passkey";
const STOP_ON = "the CFO's emergency stop is on: no card is issued, unfrozen, raised or tested until the CFO lifts it with the passkey";
/** A person's stop (src/policy/personStop.ts), without their name: an agent passport's check answers outside the company. */
const PERSON_ON = "a person of the company stopped every payment: nothing is spent, and no card is issued, unfrozen, raised or tested, until payments are started again with an approval passkey";

/**
 * The company's emergency stop (src/policy/emergencyStop.ts) asked before a card action that could spend, as the
 * runner's stop holds every card: why not, or null. A freeze, and a tidy of older cards, always go. With an engine in
 * the cloud it is the engine's; with none (a company whose runner keeps the books) it is the runner's, as its audit log
 * synced here says: the newest policy.changed row for the stop ("freeze", the runner's stopState). An "on" holds, signed
 * or not; an "off" lifts it only as a change signed with the passkey, at its own row (./signedChange.ts,
 * src/lib/policyRows.ts; 24 Dec: the row of an old "off" written into the runner's log again lifted it). Either way a stop
 * that cannot be read refuses (fails closed); a company whose synced log never pulled the stop is not stopped. The
 * alarm pause holds the same actions (src/policy/alarmPause.ts): the engine's, or the runner's synced one (runnerPauseRefusal).
 */
async function stopRefusesCard(c: Ctx, kind: string | undefined): Promise<string | null> {
  if (!kind || !CARD_SPEND_KINDS.has(kind)) return null;
  return companyStop(c, c.caller!.tenantId);
}

/**
 * The company's emergency stop or alarm pause, as stopRefusesCard reads it, for any company (an agent passport's spend
 * check is public and names the company by its address): why not, or null. Fails closed.
 */
async function companyStop(c: Ctx, tenantId: string): Promise<string | null> {
  // The company's own runner first (./runnerStop.ts): with an engine here too, its stop was never read.
  let own: RunnerWord | null;
  try { own = await runnerWord(c.env.sql, tenantId, c.now); } catch { return STOP_UNREAD; }
  if (own?.stop) return own.stop === "emergency_stop" ? STOP_ON : own.stop === "person_stop" ? PERSON_ON : PAUSE_ON;
  if (c.env.engine) {
    const st = await c.env.engine(tenantId).status().catch(() => null);
    if (!st) return STOP_UNREAD;
    // The CFO's stop first, then a person's stop, then the alarm pause a critical alarm armed (src/policy/rules.ts halt, the same order).
    const why = st.emergency_stop?.on ? STOP_ON : st.person_stop ? PERSON_ON : st.alarm_pause ? PAUSE_ON : null;
    // No runner of its own: the synced rows below are this engine's, which has just answered.
    if (why || !own) return why;
  }
  try {
    const db = new TenantDb(c.env.sql, tenantId);
    const rows = await db.select<PolicyRow>("audit_rows", { event: "policy.changed", subject: "freeze" }, { order: ["seq"] }), row = rows.at(-1);
    if (row) {
      const to = (JSON.parse(row.payload_json) as { to?: unknown }).to;
      if (to === "on") return STOP_ON;
      if (!(to === "off" || to === "")) return STOP_UNREAD;
      if (repeatsEarlierChange(rows, row) || !(await changeBehind(db, row))) return STOP_UNSIGNED;
    }
  } catch { return STOP_UNREAD; }
  return runnerPauseRefusal(c, tenantId);
}

const PAUSE_ON = "a critical alarm paused every payment automatically (at most an hour): no card is issued, unfrozen, raised or tested until it ends or an owner lifts it with the passkey";

/**
 * The runner's alarm pause (src/policy/alarmPause.ts) as its synced audit log says it: an alarm_pause.armed row of the
 * last hour (or one dated after now: fail closed, armedStands) that no alarm_pause.lifted row names. A row that cannot
 * be read refuses, as the stop's does.
 */
async function runnerPauseRefusal(c: Ctx, tenantId: string = c.caller!.tenantId): Promise<string | null> {
  let armed: { ts: string; subject: string | null }[], lifted: { subject: string | null }[];
  try {
    armed = await c.env.sql.all<{ ts: string; subject: string | null }>("SELECT ts, subject FROM audit_rows WHERE tenant_id = ? AND event = ? AND ts > ? ORDER BY seq DESC LIMIT 20",
      [tenantId, ALARM_PAUSE_EVENTS.armed, new Date(c.now.getTime() - ALARM_PAUSE_MS).toISOString()]);
    lifted = armed.length ? await c.env.sql.all<{ subject: string | null }>("SELECT subject FROM audit_rows WHERE tenant_id = ? AND event = ? ORDER BY seq DESC LIMIT 200", [tenantId, ALARM_PAUSE_EVENTS.lifted]) : [];
  } catch { return STOP_UNREAD; }
  const gone = new Set(lifted.map((l) => l.subject));
  for (const a of armed) {
    if (!a.subject || !Number.isFinite(Date.parse(a.ts))) return STOP_UNREAD;
    if (armedStands(a.ts, c.now.getTime()) && !gone.has(a.subject)) return PAUSE_ON;
  }
  return null;
}

export const ROUTES: Route[] = [
  { method: "GET", path: "/v1/health", summary: "For an uptime monitor: whether the database and the document store answer, the version, the mail waiting in all, and whether any security alarm was raised in the last 24 hours (security.ok: false when one was, while a standing integrity finding is still found again, or when the database does not answer; how many and which rule only in the platform operator's security log), and whether every integrity key is set where the engine runs (integrity.ok; which one is unset only in GET /v1/status); 503 when something is down.", need: "public", run: async (c) => {
    const h = await cloudHealth(c.env.sql, c.env.blobs, c.env.version ?? "dev", new Date(), guardSilentMs(c.env.guard));
    // The security log's alarms of the last 24 hours (./securityLog.ts), as one boolean (v1.7.0): counts per rule told
    // anyone how near a threshold their own attempts were. The rows stay behind the platform admin's key.
    let security = { ok: false };
    // 22 Dec 2026: a standing finding (./securityLog.ts recordFinding) is raised once a day, and keeps this false while it is found again.
    try { security = { ok: (await securityAlarms(c.env.sql, c.now)).last_24h === 0 && (await standingFindings(c.env.sql, c.now)).length === 0 }; } catch { /* the database is down: d1 says so */ }
    // Which commit runs here and when it was built (scripts/deploy.ts stamps them; ASVS V1.14.4).
    // Posture review (4 Dec): whether every integrity key is set where the engine runs, as one boolean (null: not known
    // here); which one is unset only in GET /v1/status, for the company's owners.
    // 21 Dec 2026: which AI hop answers now (src/lib/aiChain.ts aiStatus): names and states only, never a value. A hop
    // that is down does not make the health 503: Purser keeps working on the next hop, or on its parser with a hold.
    // 21 Dec 2026: the official sanctions list the engines screen against (./sanctionsList.ts): ok: false while it is
    // missing (never uploaded) or stale; then payments above the limit to pay alone are held. A warning, not a 503.
    const sanctions = await sanctionsHealth(c.env.sql, c.now);
    // 26 Dec 2026: money, whether every company's money SLIs were measured these two nights and met (./edge/autopilot.ts):
    // a yes or a no. A database that does not answer is said by d1.
    const money = await moneyHealth(c.env.sql, c.now).catch(() => ({ ok: false, measured: false }));
    // 26 Dec 2026: key_models, how the daily reading of the FIDO Alliance's list of unsafe kinds of approval key stands
    // (./keyModels.ts): ok: false since when it fails, and why. No key stops for a list that is late.
    return json(h.status, { ...h.body, build: { sha: c.env.build?.sha ?? null, built_at: c.env.build?.built_at ?? null }, security, integrity: { ok: c.env.integrity?.ok ?? null }, mail: { ok: mailReady(c.env) }, ai: c.env.ai?.(await aiOutages(c.env.sql)) ?? null, sanctions, admin_door: c.env.adminDoor?.state ?? "none", key_models: await keyModelsHealth(c.env.sql, c.now), money });
  } },
  { method: "GET", path: "/v1/status", summary: "Where the company stands, for its owners: the last push from the runner, the mail queue, today's mail quota, the runner's alert codes, the webhook (never its secret), and which integrity keys (the audit checkpoint secret, the passkey enrolment seal key) are unset where the engine runs and what is off for each (never a value).", need: "admin", run: async (c) => json(200, { ...(await companyStatus(c.env.sql, c.caller!.tenantId, c.now)), integrity: c.env.integrity ?? null }) },
  { method: "POST", path: "/v1/health/report", summary: "The runner reports its health: alert codes and severities (their words are dropped). Alerts raised or cleared since the last report go to the company's webhook.", need: "sync", run: async (c) => {
    const text = await rawJson(c, 64_000);
    const refused = await pqSyncGate(c, text);
    if (refused) return refused;
    const r = await body(c, HealthReport, 64_000, text);
    const out = await receiveReport(c.env.sql, c.caller!.tenantId, r, c.now, c.env.outbound, c.env.retryDelayMs);
    // The runner newly reports tampered terms or a broken chain: a tamper alarm in the security log (once, when raised).
    const tampered = out.raised.filter((code) => /tamper|chain_broken|chain_invalid/.test(code));
    if (tampered.length) { c.audit.tamper = true; c.audit.detail = { codes: tampered.join(" ") }; }
    return json(200, out);
  } },
  { method: "GET", path: "/v1/integrations", summary: "Where the company's accounting links stand (Moneybird): not_connected, connected or attention, the last sync, what was sent, what failed and what waits for a person; from the runner's ERP sync results in the audit log, never a credential.", need: "admin", run: async (c) => json(200, await integrations(c.env.sql, c.caller!.tenantId)) },
  { method: "GET", path: "/v1/webhook", summary: "The company's alert webhook (its URL and delivery state; never its secret).", need: "admin", run: async (c) => json(200, (await webhookOf(c.env.sql, c.caller!.tenantId)) ?? { url: null }) },
  { method: "POST", path: "/v1/webhook", summary: "Set the alert webhook (https, a public host name); returns the signing secret once. Events are signed: x-purser-signature t=<seconds>,v1=<HMAC-SHA256 hex of t.body>. A session needs a fresh passkey assertion (x-purser-step-up); every owner is told; a webhook it replaces gets webhook.replaced first; the new one hears nothing before active_from (24 hours by default) unless a second owner confirms it (POST /v1/alerts/pending/{id}/confirm).", need: "admin", run: async (c) => {
    const b = await body(c, z.object({ url: z.string().min(8).max(500) }).strict());
    const set = await setWebhook(c.env.sql, c.caller!.tenantId, b.url, c.caller!.principal, c.now, { delayHours: activationHours(c.env), out: c.env.outbound, retryDelayMs: c.env.retryDelayMs });
    await tellWhoHears(c, "webhook.set", { active_from: set.active_from }, true);
    return json(200, { ...set, note: "the secret is shown once" });
  } },
  { method: "POST", path: "/v1/webhook/secret", summary: "A new signing secret for the same webhook, returned once: { end_old_now?: boolean }. For seven days every event carries both signatures in x-purser-signature (t=…,v1=<present>,v1=<new>): accept an event when one of them holds, put the new secret in, and nothing is missed; afterwards only the new one signs. end_old_now: true (the old one leaked): the old one signs nothing from now on. A session needs a fresh passkey assertion; every owner is told.", need: "admin", run: async (c) => {
    const b = await body(c, z.object({ end_old_now: z.boolean().optional() }).strict(), 1_000);
    const r = await changeWebhookSecret(c.env.sql, c.caller!.tenantId, c.caller!.principal, c.now, b.end_old_now === true);
    if (!r) return notFound("webhook");
    await tellWhoHears(c, "webhook.secret_changed", { both_until: r.both_until }, true);
    return json(200, { ...r, note: "the secret is shown once" });
  } },
  { method: "DELETE", path: "/v1/webhook", summary: "Remove the alert webhook; it gets webhook.removed first, and every owner is told. A session needs a fresh passkey assertion.", need: "admin", run: async (c) => {
    const removed = await removeWebhook(c.env.sql, c.caller!.tenantId, { by: c.caller!.principal, now: c.now, out: c.env.outbound, retryDelayMs: c.env.retryDelayMs });
    if (removed) await tellWhoHears(c, "webhook.removed", {}, true);
    return json(200, { removed });
  } },
  { method: "GET", path: "/v1/evidence-sink", summary: "The company's evidence sink (Settings, Security): the S3-compatible bucket outside Purser's account that receives every new audit checkpoint and every security event, one signed JSON object each under a content-addressed key, never overwritten. Where it writes, how many objects, the last status; never a secret. { sink: null } when none is set.", need: "admin", run: async (c) =>
    json(200, { sink: await sinkOf(c.env.sql, c.caller!.tenantId, c.now) }) },
  { method: "POST", path: "/v1/evidence-sink", summary: "Set the company's evidence sink: { endpoint (https origin), bucket, region, prefix, access_key_id, secret_access_key }, credentials that may only PUT under the prefix, ideally to an Object Lock bucket in an account Purser has no part in. Answers the objects' signing secret once (HMAC-SHA256 over each object; the bucket's secret is never answered). A signed-in owner after a fresh passkey assertion, never a key; every owner is told; it writes nothing before active_from (24 hours by default) unless a second owner confirms it (POST /v1/alerts/pending/evidence.main/confirm). Other credentials for the same bucket and prefix first write one test object: 409 when the bucket refuses it, and the old ones go on; signing_secret is then null (it stays the same). Another bucket while one receives: 409 remove_first in a company where someone else decides too.", need: "admin", run: async (c) => {
    const b = await body(c, NewSink, 4_000);
    // Another place while one receives is that one's removal: it waits its day first (./looseningWait.ts).
    const at = await settingNow(c.env.sql, c.caller!.tenantId, "evidence_sink");
    if (at === sinkPlace(b)) {
      // Other credentials for the same place could stop the copy at once: they first show that they write.
      const same = await replaceSinkCredentials({ sql: c.env.sql, out: c.env.outbound, now: c.now }, c.caller!.tenantId, b, c.caller!.principal);
      await tellWhoHears(c, "evidence_sink.set", { host: new URL(same.endpoint).host, bucket: same.bucket, prefix: same.prefix, active_from: same.active_from, changed: "credentials" }, true);
      return json(200, { ...same, note: same.signing_secret ? "the signing secret is shown once" : "the new credentials wrote a test object and are in use; the signing secret stays the one you have" });
    }
    if (loosensSetting(at, sinkPlace(b)) && (await otherDeciders(c.env.sql, c.caller!.tenantId, c.caller!.user, c.now)).length) return json(409, { error: "the evidence already goes to another place: remove that one first (it waits a day, or for a second person), then set the new one", code: "remove_first" });
    const set = await setSink(c.env.sql, c.caller!.tenantId, b, c.caller!.principal, c.now, activationHours(c.env));
    await tellWhoHears(c, "evidence_sink.set", { host: new URL(set.endpoint).host, bucket: set.bucket, prefix: set.prefix, active_from: set.active_from }, true);
    return json(200, { ...set, note: "the signing secret is shown once" });
  } },
  { method: "DELETE", path: "/v1/evidence-sink", summary: "Remove the company's evidence sink (what it holds stays in the bucket). A signed-in owner after a fresh passkey assertion; every owner is told.", need: "admin", run: async (c) => {
    const wait = await waits(c, "evidence_sink", "");
    if (wait) return json(202, { removed: false, waiting: wait });
    const removed = await removeSink(c.env.sql, c.caller!.tenantId);
    if (removed) await tellWhoHears(c, "evidence_sink.removed", {}, true);
    return json(200, { removed });
  } },
  { method: "GET", path: "/v1/security/settings", summary: "The company's security settings: step_up, whether sensitive settings ask for the passkey again after five minutes (\"Ask again before sensitive changes\"; on by default since 5 Dec 2026, for new and existing companies; a key, person, payee, policy or limit change asks always); idle_minutes, after how many minutes a session nobody uses ends (0: as the role says, 15 or 30; it never lasts longer than that); mail_days, how many days an e-mail stays that brought no invoice (30, 14 or 7); and files, how the company's invoice files are kept: state (encrypted: all of them, under the company's own key; partly; none; unopenable; key_missing: the key is away, so they do not open and new ones are refused; off), how many wait to be encrypted (null: not counted yet) and how many did not open. Encryption at rest: Purser opens them to do its work.", need: "admin", run: async (c) =>
    json(200, { step_up: await stepUpOn(c.env.sql, c.caller!.tenantId), ...(await securityChoices(c.env.sql, c.caller!.tenantId)), files: await filesAtRest(c.env.sql, c.env.blobs, c.caller!.tenantId, { engine: !!c.env.engine, now: c.now }) }) },
  { method: "GET", path: "/v1/security/encrypted", summary: "What is encrypted of this company's, counted from the database now (./encryptedView.ts): key { whose (purser or company), state (here, away, none) }, and per kind (files, texts in the engine's records, the text of scans, the keys of the models' words, papers, asks, secrets, check) how much is encrypted, how much still stands readable and what it waits for (daily: the daily job; switch: Purser converts the company's records; engine: its engine encrypts them as it works; never: their record cannot be rewritten; key: this cloud has no key), and how much does not open (the newest of each kind are tried). Null: not counted now. accounts: fingerprints of account numbers under a key, and as a plain SHA-256. stays_readable: what Purser does not encrypt itself. Numbers only, never a value. A signed-in owner.", need: "admin", run: async (c) => {
    if (c.caller!.kind !== "session" || c.caller!.role !== "owner" || c.caller!.via) throw new AuthError(403, "only a signed-in owner sees what is encrypted");
    const engine = c.env.engine, tenantId = c.caller!.tenantId;
    return json(200, await encrypted(c.env.sql, c.env.blobs, tenantId, { now: c.now, ...(engine ? { ledger: () => engine(tenantId).sealedCount() } : {}) }));
  } },
  { method: "POST", path: "/v1/security/settings", summary: "Change one of the company's security settings: { step_up: boolean } (\"Ask again before sensitive changes\"), { idle_minutes: 0 | 15 | 10 | 5 } (after how long a session nobody uses ends; 0 leaves it to the role, and it never lasts longer than the role allows) or { mail_days: 30 | 14 | 7 } (how long an e-mail stays that brought no invoice). Stricter starts at once, shorter sessions for everyone signed in now too; less strict (step-up off, longer sessions, e-mail gone sooner) answers 202 with waiting, a day or until a second person confirms it, where someone else decides too. A signed-in owner, after a fresh passkey assertion (x-purser-step-up; the sign-in alone does not count), whatever the setting; never a key. Recorded in the security events and told to every owner.", need: "admin", run: async (c) => {
    const b = await body(c, SecuritySettingsBody, 1_000);
    if (!("step_up" in b)) {
      const minutes = "idle_minutes" in b, was = await securityChoices(c.env.sql, c.caller!.tenantId);
      const [setting, from, to]: [WaitSetting, string, string] = minutes ? ["session_idle", was.idle_minutes ? String(was.idle_minutes) : "", b.idle_minutes ? String(b.idle_minutes) : ""] : ["mail_days", String(was.mail_days), String(b.mail_days)];
      const wait = await waits(c, setting, to);
      if (wait) return json(202, { ...was, waiting: wait });
      if (from !== to) {
        await setSecurityChoice(c.env.sql, c.caller!.tenantId, b, c.caller!.principal, c.now);
        const less = loosensSetting(from, to, setting);
        await tellWhoHears(c, minutes ? less ? "security.session_longer" : "security.session_shorter" : less ? "security.mail_days_fewer" : "security.mail_days_more", { from: from || "as the role says", to: to || "as the role says" }, true);
      }
      return json(200, await securityChoices(c.env.sql, c.caller!.tenantId));
    }
    const wait = await waits(c, "step_up", b.step_up);
    if (wait) return json(202, { step_up: true, waiting: wait });
    const out = await setStepUp(c.env.sql, c.caller!.tenantId, b.step_up, c.caller!.principal, c.now);
    await tellWhoHears(c, b.step_up ? "security.step_up_on" : "security.step_up_off", { setting: "Ask again before sensitive changes" }, false);
    return json(200, out);
  } },
  // A lost or stolen Purser OS laptop (./deviceLost.ts, docs/security/purser-os-hardening.md 10): the owner's
  // device-bound passkey over the exact report, on a one-time challenge, revokes the notary and vault keys it names, for
  // this company only, and the company's engine stops counting the revoked notary keys' co-signatures.
  { method: "POST", path: "/v1/security/devices/lost/challenge", summary: "Start a lost-laptop report (purser/device-lost/v1: company, device, reported_at within the last 24 hours, revoke { notary_key_ids, vault_key_ids }, wipe) for this company: a one-time challenge for the signed-in owner and this exact report, valid five minutes: { challenge_id, report_sha256, nonce }. The page derives what the passkey signs (the report's own domain, src/notary/revocation.ts lostChallengeOf); nothing is recorded.", need: "admin", run: async (c) => {
    const who = c.caller!;
    if (who.kind !== "session" || !who.user) return err(403, "only a signed-in owner reports a lost laptop, with their own passkey; a key cannot");
    const b = await body(c, LostChallengeBody, 8_000);
    const r = await startLostReport(c.env.sql, { tenantId: who.tenantId, user: who.user, report: b.report, now: c.now });
    return r.ok ? json(200, { challenge_id: r.challenge_id, report_sha256: r.report_sha256, nonce: r.nonce }) : err(r.status, r.reason);
  } },
  { method: "POST", path: "/v1/security/devices/lost", summary: "Report a lost or stolen Purser OS laptop: { challenge_id, report, credential_id, assertion }, the signed-in owner's own device-bound passkey over the report's one-time challenge. Records the revocation of the notary and vault keys the report names, for this company only (a revoked key stays revoked; the challenge is used once), and the company's engine revokes the device itself, whatever keys the report names: it no longer counts the revoked notary keys' co-signatures nor those of any notary key on that device, and the device's attestation feed is refused; the device's device-attest keys are revoked with the report. Answers { report_sha256, revocations }. 403 for a used or expired challenge, another company's or a stale report, another person's passkey or a signature that does not verify; 403 with code device_bound_passkey_required for a synced (backup-eligible) passkey, saying how to add a device-bound one.", need: "admin", run: async (c) => {
    const who = c.caller!;
    if (who.kind !== "session" || !who.user) return err(403, "only a signed-in owner reports a lost laptop, with their own passkey; a key cannot");
    const b = await body(c, LostBody, 16_000);
    const cred = await c.db!.one<{ user_id: string; x: string; y: string; counter: number }>("credentials", { credential_id: b.credential_id });
    const person = cred ? await c.db!.one<{ role: string; erased_at: string | null }>("users", { id: cred.user_id }) : null;
    const out = await recordLostReport(c.env.sql, {
      tenantId: who.tenantId, user: who.user, challengeId: b.challenge_id, report: b.report, assertion: b.assertion, origin: c.env.origin, rpId: c.env.rpId, now: c.now,
      credential: cred && person ? { ...cred, role: person.role, erased_at: person.erased_at } : null,
      bump: (counter) => c.db!.takeCounter(b.credential_id, counter),
    });
    if (!out.ok) return out.code ? json(out.status, { error: out.reason, code: out.code }) : err(out.status, out.reason);
    // The engine's guard reads its own copy (src/notary/guard.ts countedQuorum); the D1 rows stay the record. The device
    // itself is revoked there for every report, whatever keys it names (a report of vault keys only still stops N2).
    if (c.env.engine) await c.env.engine(who.tenantId).notaryRevoke(out.revocations, { device: out.device, revoked_at: out.revoked_at, report_sha256: out.report_sha256 });
    // Nothing else writes this event (25 Dec 2026: until then it went out by webhook and e-mail only, and no owner could read it here).
    await tellWhoHears(c, "security.device_lost", { device: out.device, keys: String(out.revocations.length) }, true);
    return json(200, { report_sha256: out.report_sha256, revocations: out.revocations, engine: c.env.engine ? "revoked" : "no engine" });
  } },
  { method: "GET", path: "/v1/security/devices/revocations", summary: "The company's revoked device keys from lost-laptop reports: { revocations: [{ key_id, kind (notary, vault, or device: the reported device itself, key_id device:<device>, one for every report whatever keys it names), device, company, revoked_at, report_sha256 }] }, oldest first. This company's only.", need: "admin", run: async (c) =>
    json(200, { revocations: await deviceRevocations(c.env.sql, c.caller!.tenantId) }) },
  // The company's own key (./tenantKeys.ts, docs/security/byok.md, 4 Dec): which key in the company's KMS seals every
  // secret Purser keeps for it. Owners set it with a fresh passkey; nobody sets it back to Purser's key.
  { method: "GET", path: "/v1/security/customer-key", summary: "The company's own key (Settings, Security, \"Your own key\"): mode (platform, byok or hyok), provider (aws-kms or gcp-kms), the key's ARN or resource name and its 8-character id, state (platform, migrating, enforced), when it was checked and since when it refuses Purser, if it does; which KMS this cloud reaches. Never key material: Purser holds none.", need: "admin", run: async (c) =>
    json(200, await customerKeyOf(c.caller!.tenantId)) },
  { method: "POST", path: "/v1/security/customer-key", summary: "Seal the company's secrets under its own key: { mode: byok | hyok, provider: aws-kms | gcp-kms, key: the key's ARN or Cloud KMS CryptoKey name }. Purser first makes and unwraps a data key under it (bound to the company), then seals every secret it keeps for the company under it, and from then on refuses any value under its own key. State migrating: some are not under it yet, and the daily job goes on (moved and left are null where the move was cut off). A signed-in owner after a fresh passkey assertion, never a key; every owner is told. { mode: platform } once set is refused (byok_downgrade_refused): revoking the key in the KMS is how it ends.", need: "admin", run: async (c) => {
    if (c.caller!.kind !== "session" || c.caller!.role !== "owner" || c.caller!.via) throw new AuthError(403, "only a signed-in owner sets the company's own key, with their passkey");
    const b = await body(c, SetCustomerKey, 2_000);
    const out = await setCustomerKey(c.env.sql, c.caller!.tenantId, b, c.caller!.principal, c.now, (id, at) => moveToCustomerKey(c.env.sql, id, at));
    // Its files' keys too (./sealedFiles.ts), as many as fit in this request; the daily job wraps the rest again.
    try { await rekeyFiles(c.env.sql, c.caller!.tenantId, 100, c.now); } catch (e) { logEvent("warn", "file_keys_wait", { tenant: c.caller!.tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }
    await tellWhoHears(c, "customer_key.set", { mode: out.mode, provider: out.provider, key: out.key_id, state: out.state }, true);
    return json(200, out);
  } },
  { method: "POST", path: "/v1/security/customer-key/check", summary: "Check the company's own key now: Purser makes and unwraps a data key under it. After access was restored in the KMS, this clears \"refuses Purser since\". The answer is the setting, as GET.", need: "admin", run: async (c) =>
    json(200, await checkCustomerKey(c.env.sql, c.caller!.tenantId, c.now)) },
  { method: "GET", path: "/v1/alerts", summary: "Approval alerts (Settings, Alerts): who hears that a payment waits for the CFO's Face ID and on which channel (e-mail, Slack, Teams, the signed webhook), targets masked, and the latest deliveries with their status. An alert only tells; nothing in it approves.", need: "admin", run: async (c) => json(200, await alertSettings(c.env.sql, c.caller!.tenantId, c.env.alerts, c.now)) },
  { method: "POST", path: "/v1/alerts/targets", summary: "Add an alert target: { channel: email | slack | teams | ntfy, target } (an address, a Slack or Teams webhook URL, or an ntfy topic's https URL). A signed-in owner after a fresh passkey assertion (x-purser-step-up; the sign-in alone does not count); never a key. Every owner is told; the target hears nothing before active_from (24 hours by default) unless a second owner confirms it (POST /v1/alerts/pending/{id}/confirm). Answers the target masked.", need: "admin", run: async (c) => {
    const b = await body(c, NewTarget, 4_000);
    const added = await addTarget(c.env.sql, c.caller!.tenantId, b, c.caller!.principal, c.now, activationHours(c.env));
    await tellWhoHears(c, "alert.target_added", { target: added.id, channel: added.channel, to: added.target, active_from: added.active_from }, false);
    return json(201, added);
  } },
  { method: "DELETE", path: "/v1/alerts/targets/{id}", summary: "Remove an alert target (a signed-in owner after a fresh passkey assertion). The removed target is told on its own channel, and every owner is told.", need: "admin", run: async (c) => {
    const out = await removeTarget(c.env.sql, c.caller!.tenantId, c.params[0]!, c.caller!.principal, c.now);
    if (out.was.target !== null) await tellRemoved(c, out.was.channel, out.was.target, `target:${c.params[0]!}`);
    await tellWhoHears(c, "alert.target_removed", { target: c.params[0]!, channel: out.was.channel, to: out.was.to }, false);
    return json(200, { removed: true });
  } },
  { method: "POST", path: "/v1/alerts/pending/{id}/confirm", summary: "A second owner confirms a new or changed alert target (alert.<id>), chat hook (chat.slack, chat.teams), the signed webhook (webhook.main) or the evidence sink (evidence.main) before its wait ends: it hears from now on. A signed-in owner after a fresh passkey assertion, never the owner who made the change (409 own_change) and never a key. Only an owner who already decided here, with that same passkey and name, a day before the change (409 too_new); 409 asker_renamed when whoever made it was just given another name, 409 asker_new when they, or a passkey of theirs, were here for less than a day. Then the target waits its time. Every owner is told. GET /v1/alerts lists what waits (pending).", need: "admin", run: async (c) => {
    if (c.caller!.kind !== "session" || c.caller!.role !== "owner") throw new AuthError(403, "only a signed-in owner confirms who hears about payments, with their own passkey");
    // Which passkey made the fresh assertion counts too: one put into a colleague's account an hour ago is no second person.
    const passkey = await stepUpPasskey(c.env.sessionSecret, c.req, c.caller!, c.now);
    if (!passkey) throw new StepUpRequired();
    const out = await confirmActivation(c.env.sql, c.caller!.tenantId, c.params[0]!, { person: c.caller!.principal, passkey }, c.now);
    await tellWhoHears(c, "alert.target_confirmed", { pending: c.params[0]! }, true);
    return json(200, out);
  } },
  { method: "GET", path: "/v1/chat-hooks", summary: "Slack and Teams (Settings): whether the company's Slack and Teams incoming webhooks are set (their host only, never the URL), and each one's delivery state. Purser posts approval.needed, payment.paid and books.closed there; a message only tells and links to Purser Cloud, it never approves.", need: "admin", run: async (c) => json(200, await chatHooks(c.env.sql, c.caller!.tenantId)) },
  { method: "POST", path: "/v1/chat-hooks/{product}", summary: "Set the company's Slack (product slack: https://hooks.slack.com/services/...) or Teams (product teams: a Teams Workflow's webhook URL) incoming webhook: { url }. A signed-in owner after a fresh passkey assertion; never a key. Every owner is told, a hook it replaces is told, and the new one hears nothing before active_from (24 hours by default) unless a second owner confirms it. Answers the host only.", need: "admin", run: async (c) => {
    const b = await body(c, SetChatHook, 2_000);
    const product = chatProductOf(c);
    const { was, ...set } = await setChatHook(c.env.sql, c.caller!.tenantId, product, b.url, c.caller!.principal, c.now, activationHours(c.env));
    if (was) await tellRemoved(c, product, was, `chat:${product}:${c.now.toISOString()}`);
    await tellWhoHears(c, "chat_hook.set", { product, host: String(set.host), active_from: (set.active_from as string | null) ?? null }, false);
    return json(200, set);
  } },
  { method: "DELETE", path: "/v1/chat-hooks/{product}", summary: "Remove the company's Slack or Teams webhook (a signed-in owner after a fresh passkey assertion); the hook is told first, and every owner is told.", need: "admin", run: async (c) => {
    const product = chatProductOf(c);
    const { was, removed } = await removeChatHook(c.env.sql, c.caller!.tenantId, product, c.caller!.principal, c.now);
    if (was) await tellRemoved(c, product, was, `chat:${product}:${c.now.toISOString()}`);
    if (removed) await tellWhoHears(c, "chat_hook.removed", { product }, false);
    return json(200, { removed });
  } },
  { method: "POST", path: "/v1/chat-hooks/{product}/test", summary: "Post one test message to the company's Slack or Teams webhook now, so the owner sees it arrive: { delivered, status } (the status Slack or Teams answered; 0 when nothing answered). A working test switches a hook that was off back on.", need: "admin", run: async (c) =>
    json(200, await testChatHook({ sql: c.env.sql, tenantId: c.caller!.tenantId, now: c.now, out: c.env.outbound, retryDelayMs: c.env.retryDelayMs ?? 500, origin: c.env.origin }, chatProductOf(c))) },
  { method: "GET", path: "/v1/airwallex/account", summary: "The company's Airwallex account opened through Purser as a platform: its id and onboarding status (created, pending, action_required, active, refused, dormant, closed); whether the cloud offers it at all.", need: "admin", run: async (c) =>
    json(200, { switched_on: Boolean(c.env.awxPlatform), account: c.env.awxPlatform ? await accountOf(c.env.sql, c.caller!.tenantId) : null }) },
  { method: "POST", path: "/v1/airwallex/account", summary: "Open the company's Airwallex account through Purser (a signed-in owner, who agreed to Airwallex's terms first). One per company.", need: "admin", run: async (c) => {
    const p = platformOf(c);
    ownerOnly(c);
    const b = await body(c, z.object({ business_name: z.string().trim().min(1).max(200), country_code: z.string().regex(/^[A-Z]{2}$/, "a two-letter country code (NL, DE, ...)"),
      email: z.string().trim().email().max(200), agreed: z.literal(true, { message: "agree to Airwallex's terms first" }) }).strict(), 8_000);
    return json(201, { account: await openAccount(c.env.sql, c.caller!.tenantId, p, b, c.caller!.principal, c.now) });
  } },
  { method: "GET", path: "/v1/airwallex/binding", summary: "The company's binding to its own Airwallex account, signed by Purser's platform key for an hour: the runner pays only from the account in it, only while it is active. 404 while there is none.", need: "sync", run: async (c) => {
    const refused = await pqSyncGate(c, null);
    if (refused) return refused;
    const b = await bindingOf(c.env.sql, c.caller!.tenantId, platformOf(c), c.now);
    return b ? json(200, b) : notFound("Airwallex account through Purser for this company yet");
  } },
  { method: "POST", path: "/v1/airwallex/onboarding-link", summary: "Airwallex's hosted onboarding link for the company's checks, made for the signed-in owner and short-lived; never stored.", need: "admin", run: async (c) => {
    const p = platformOf(c);
    ownerOnly(c);
    return json(200, { url: await onboardingLink(c.env.sql, c.caller!.tenantId, p, c.caller!.principal, `${c.env.origin}/#/connections`) });
  } },
  { method: "POST", path: "/v1/airwallex/webhook", summary: "Airwallex's account.* webhooks (signed: x-timestamp, x-signature): the onboarding status of an account opened through Purser.", need: "public", run: async (c) => {
    const p = platformOf(c);
    const ip = c.req.headers.get("cf-connecting-ip") ?? "unknown";
    if (await failedAuthBlocked(c.env.sql, ip, c.now, c.env.rate?.failedAuthPerMinute ?? 20)) return err(429, "too many failed signatures from this address; wait a minute");
    const text = await readCapped(c.req, 64_000);
    try {
      return json(200, await receiveAccountEvent(c.env.sql, p, c.req.headers, text, c.now));
    } catch (e) {
      if (e instanceof PlatformRefused && e.status === 401) await noteFailedAuth(c.env.sql, ip, null, c.now);
      throw e;
    }
  } },
  { method: "POST", path: "/v1/airwallex/account/refresh", summary: "Read the onboarding status of the company's Airwallex account from Airwallex now (for a late or missed webhook); only its id and status are kept.", need: "admin", run: async (c) => {
    const p = platformOf(c);
    ownerOnly(c);
    return json(200, { account: await refreshAccount(c.env.sql, c.caller!.tenantId, p, c.now) });
  } },
  { method: "GET", path: "/v1/connect", summary: "The accounts the company connected by OAuth: status, the account's id at the provider, scopes and when, and after a disconnect what the provider has not confirmed yet (at_provider: trying, given_up or by_hand); never a token.", need: "admin", run: async (c) =>
    json(200, await connections(c.env.sql, c.caller!.tenantId, c.env.connect, c.now)) },
  { method: "POST", path: "/v1/connect/{provider}/start", summary: "Start connecting the company's own account (airwallex or moneybird) for the signed-in owner: returns the provider's sign-in and consent URL (state, and PKCE where the provider takes it).", need: "admin", run: async (c) => {
    const env = connectOf(c);
    ownerSession(c);
    // A connected system brings the company's own records in: not before its agreement is recorded (./pilotAgreement.ts).
    await requireOwnInvoicesOpen(c.env.sql, c.caller!.tenantId, c.now);
    return json(200, await startConnect(c.env.sql, c.caller!.tenantId, c.caller!.principal, providerOf(c), env, c.now));
  } },
  { method: "GET", path: "/v1/connect/{provider}/callback", summary: "Where the provider sends the owner's browser back: forwards the code and state to the console (in the address's fragment), where the signed-in owner finishes the connection. Stores nothing.", need: "public", run: async (c) => {
    connectOf(c);
    const provider = providerOf(c);
    const q = c.url.searchParams;
    const keep = (v: string | null) => (v && /^[A-Za-z0-9._~-]{1,512}$/.test(v) ? v : "");
    const out = new URLSearchParams({ provider });
    const code = keep(q.get("code")), state = keep(q.get("state")), error = keep(q.get("error"));
    if (code && state) { out.set("code", code); out.set("state", state); } else out.set("error", error || "invalid_request");
    // QuickBooks names the company the owner connected on the redirect (realmId).
    const realm = q.get("realmId");
    if (code && realm && /^\d{1,20}$/.test(realm)) out.set("realm_id", realm);
    return new Response(null, { status: 302, headers: { location: `${c.env.origin}/#/connect?${out.toString()}`, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  } },
  { method: "POST", path: "/v1/connect/{provider}/finish", summary: "Finish connecting: the signed-in owner who started it sends the code and state back; Purser exchanges the code with the provider and keeps the tokens sealed for this company only.", need: "admin", run: async (c) => {
    const env = connectOf(c);
    ownerSession(c);
    await requireOwnInvoicesOpen(c.env.sql, c.caller!.tenantId, c.now);
    const b = await body(c, z.object({ code: z.string().min(1).max(512).regex(/^[A-Za-z0-9._~-]+$/), state: z.string().min(16).max(512).regex(/^[A-Za-z0-9._~-]+$/), realm_id: z.string().regex(/^\d{1,20}$/).optional() }).strict(), 4_000);
    return json(201, { connection: await finishConnect(c.env.sql, c.caller!.tenantId, c.caller!.principal, providerOf(c), env, { code: b.code, state: b.state, ...(b.realm_id ? { realmId: b.realm_id } : {}) }, c.now) });
  } },
  { method: "GET", path: "/v1/connect/{provider}/token", summary: "For the company's own runner (a sync key): a short-lived access token for the company's connected Airwallex, Moneybird or Exact Online account, refreshed when needed; for any other provider 403. Every call for this company then uses it; it is never for another company.", need: "sync", run: async (c) => {
    const refused = await pqSyncGate(c, null);
    if (refused) return refused;
    const env = connectOf(c);
    return json(200, await runnerToken(c.env.sql, c.caller!.tenantId, providerOf(c), env, c.now));
  } },
  { method: "DELETE", path: "/v1/connect/{provider}", summary: "Disconnect: the connection ends in Purser at once and its tokens go. Moneybird, Xero and QuickBooks are asked to end it too; one that does not confirm is asked again by itself for 7 days (GET /v1/connect, at_provider). Airwallex and Exact Online document no revocation for apps: the owner also removes Purser there.", need: "admin", run: async (c) => {
    const env = connectOf(c);
    ownerSession(c);
    return json(200, await disconnect(c.env.sql, c.caller!.tenantId, providerOf(c), env, c.now));
  } },
  { method: "POST", path: "/v1/connect/xero/bills", summary: "Send the company's supplier invoices that its connected Xero organisation does not hold yet to Xero as DRAFT bills (a signed-in owner): { from?, to?, after_all? } (issue days; ids). What was sent is kept per organisation and not sent there again; after a lost answer Purser first looks at Xero for the bill (its number, supplier, amount and currency); one with another amount is not sent and named in other_amount. A bill that was in an earlier file for Xero (/v1/books/files) is looked up too: there, it counts as arrived; not there, it is not sent but named in in_file with the file and its day, until a call names it in after_all: then only the bills named are sent, each looked up first. Accepted credit notes are named in credits: they go in the file for Xero. At most 25 a push. The PDF does not go with it. Purser never authorises, pays or marks a bill paid in Xero: a person approves each draft there. Answers { pushed, already, failed, other_amount, in_file, credits, held, remaining }.", need: "admin", run: async (c) => {
    const env = connectOf(c);
    ownerSession(c);
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional();
    const b = await body(c, z.object({ from: day, to: day, after_all: z.array(z.string().min(1).max(80)).min(1).max(XERO_AFTER_ALL_MAX).optional() }).strict(), 20_000);
    return json(200, await pushBillsToXero(c.env.sql, env, { tenantId: c.caller!.tenantId, by: c.caller!.principal, from: b.from ?? null, to: b.to ?? null, ...(b.after_all ? { afterAll: b.after_all } : {}), now: c.now }));
  } },
  { method: "POST", path: "/v1/connect/airwallex/webhook", summary: "Airwallex's partner_connection.disconnected webhook (signed: x-timestamp, x-signature): the connections of the accounts it names end.", need: "public", run: async (c) => {
    const env = connectOf(c);
    const ip = c.req.headers.get("cf-connecting-ip") ?? "unknown";
    if (await failedAuthBlocked(c.env.sql, ip, c.now, c.env.rate?.failedAuthPerMinute ?? 20)) return err(429, "too many failed signatures from this address; wait a minute");
    const text = await readCapped(c.req, 64_000);
    try {
      return json(200, await receivePartnerEvent(c.env.sql, env, c.req.headers, text, c.now));
    } catch (e) {
      if (e instanceof ConnectRefused && e.status === 401) await noteFailedAuth(c.env.sql, ip, null, c.now);
      throw e;
    }
  } },
  // 2 Dec (speed): the same document for every caller, nothing personal in it: kept five minutes.
  { method: "GET", path: "/v1/openapi.json", summary: "This API, as OpenAPI 3.1.", need: "public", run: async (c) => { const r = json(200, openApi(c.env.origin)); r.headers.set("cache-control", "public, max-age=300"); return r; } },
  { method: "GET", path: "/v1/openapi.read.json", summary: "The read API alone (every GET a read-scoped key may call), as OpenAPI 3.1.", need: "public", run: async (c) => json(200, openApi(c.env.origin, { readOnly: true })) },
  { method: "GET", path: "/v1/export/csv/{format}/{kind}", summary: "Supplier invoices as booked (kind bills: xero, quickbooks, exact, or lines, plain columns), one row per booked line, credit notes a person accepted with a minus (not in QuickBooks' file, which takes none), or ledger journals (xero, exact: kind journals leaves out the entries that book those bills and credit notes, so the two files stand side by side; kind all is the whole ledger, only for a package without a purchase journal and never beside bills) as a CSV file in that product's import columns, with the company's own accounts and VAT codes where it keeps a list (GET /v1/books/codes); from and to (days) narrow it. A VAT rate is the VAT code's own, never worked out; a bill or an entry with a line that has no code is left out as a whole, and the header x-purser-left-out says how many (x-purser-needs-code: the codes that are missing). x-purser-not-in-file (JSON) names everything that is not in the file, per reason { n, ids (the first 20) }: held, unaccepted (credit notes nobody accepted), code, sum (lines that are not the total), currency, format (credit notes this file cannot carry) and bills (purchases, in the journals). It keeps no record: a file made in Purser Cloud (POST /v1/books/files) knows what an earlier one held. A format export, not a live integration: the file is imported by a person.", need: "read", run: async (c) => {
    const [format, kind] = c.params as [string, string];
    // Own keys only: "__proto__" or "constructor" is a path segment the route table lets through.
    const allowed = Object.hasOwn(CSV_FORMATS, format) ? (CSV_FORMATS as Record<string, readonly string[]>)[format] : undefined;
    if (!allowed) return err(404, `no CSV format ${format}: xero, quickbooks, exact or lines`);
    if (!allowed.includes(kind)) return err(404, `${format} exports ${allowed.join(" and ")}`);
    const day = (k: string) => { const v = c.url.searchParams.get(k); if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new BadRequest(`${k} must be a day like 2026-11-30`); return v || null; };
    const from = day("from"), to = day("to");
    const f = kind === "bills" ? await billsCsv(db(c), format as CsvFormat, from, to) : await journalsCsv(db(c), format as "xero" | "exact", from, to, kind === "all" ? "in" : "left_out");
    const named = leftOutHeader(f.named);
    return new Response(f.text, { status: 200, headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="purser-${kind}-${format}.csv"`, "x-purser-left-out": String(f.left_out), "x-purser-needs-code": f.missing.join(","), ...(named ? { "x-purser-not-in-file": named } : {}), "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  } },
  { method: "GET", path: "/v1/connections/mine", summary: "Your connections: every way this company is connected (API keys, MCP, the signed webhook, Slack, Teams, approval alerts, the e-mail inbox, Airwallex, Moneybird, Xero, QuickBooks Online, Exact Online, and the signed-in person's Google, Microsoft, GitHub and Apple sign-in), each connected, not_connected (the company switches it on itself in Settings) or not_available (the platform has not configured it). Never a secret.", need: "admin", run: async (c) =>
    json(200, await yourConnections(c.env.sql, { tenantId: c.caller!.tenantId, userId: c.caller!.user, now: c.now, connect: c.env.connect, oidc: c.env.oidc, mailDomain: c.env.mailDomain })) },
  { method: "GET", path: "/v1/approval-logs/{log}", summary: "One company's approval log as anybody reads it who was given its id (docs/security/approval-log.md): { log, public_keys, head (signed with Ed25519 + ML-DSA-65), from, leaves, next }. A leaf is a keyed hash: it names no company, person, payee or amount. ?from= the first leaf, at most 1,000 at a time. Keep the head, and check that the next one extends it.", need: "public", run: async (c) => {
    if (!/^[0-9a-f]{32}$/.test(c.params[0]!)) return err(404, "no such log");
    const from = Number(c.url.searchParams.get("from") ?? "0");
    if (!Number.isSafeInteger(from) || from < 0) return err(400, "from is a whole number, 0 or more");
    const log = await publicApprovalLog(c.env.sql, c.params[0]!, from);
    return log ? json(200, log) : err(404, "no such log");
  } },
  { method: "GET", path: "/v1/connections", summary: "Every connection Purser has to other systems, what each does, its label (live, sandbox, testnet, format export, built and not tested live) and its guide; the payment rails, which move money only under the CFO's limits or Face ID, listed apart.", need: "public", run: async (c) => json(200, connectionsCatalogue(c.env.origin)) },

  // Platform admins by name, each with a passkey (./adminPasskeys.ts, X-PLAN-002): registered once per admin id, then
  // the step-up every platform action of that admin carries.
  { method: "POST", path: "/v1/admin/passkey/challenge", summary: "A named platform admin's passkey ceremony (any of the key's scopes): { purpose: register | step-up } answers { challenge_id, challenge, expires_at }; the passkey signs SHA-256(\"purser/signin/v1\" || challenge). register: 409 when this admin already has a passkey (a new one comes with a new admin key). The legacy admin token has no name and gets none.", need: "platform", run: async (c) => {
    const b = await body(c, z.object({ purpose: z.enum(["register", "step-up"]) }).strict());
    try { return json(200, await adminChallenge(c.env.sql, c.audit.admin!, b.purpose, c.now)); } catch (e) { return adminRefusal(e); }
  } },
  { method: "POST", path: "/v1/admin/passkey", summary: "Register the named admin's one passkey: { challenge_id, credential_id, x, y, assertion } (a P-256 public key and its assertion over a register challenge, proof it is held). Once per admin id; from then on every platform action of this admin needs this passkey's step-up (x-purser-admin-step-up). A security event, admin.passkey_registered.", need: "platform", run: async (c) => {
    const b = await body(c, z.object({ challenge_id: z.string().max(80), credential_id: z.string().min(16).max(400).regex(/^[A-Za-z0-9_-]+$/), x: z.string().length(43).regex(/^[A-Za-z0-9_-]+$/), y: z.string().length(43).regex(/^[A-Za-z0-9_-]+$/),
      assertion: z.object({ authenticatorData: z.string().max(4000), clientDataJSON: z.string().max(8000), signature: z.string().max(400) }).strict() }).strict());
    try {
      const pk = await registerAdminPasskey(c.env.sql, { adminId: c.audit.admin!, challengeId: b.challenge_id, credentialId: b.credential_id, x: b.x, y: b.y, assertion: b.assertion, rpId: c.env.rpId, origin: c.env.origin, now: c.now });
      logEvent("warn", "admin.passkey_registered", { admin: pk.admin_id, credential: pk.credential_id.slice(0, 12) }, c.now);
      return json(201, { admin: pk.admin_id, credential_id: pk.credential_id, created_at: pk.created_at, step_up: { challenge: "POST /v1/admin/passkey/challenge { purpose: step-up }", finish: "POST /v1/admin/step-up", header: ADMIN_STEP_UP_HEADER } });
    } catch (e) { return adminRefusal(e); }
  } },
  { method: "POST", path: "/v1/admin/step-up", summary: "The named admin's passkey check: { challenge_id, credential_id, assertion } over a step-up challenge, with this admin's own passkey. Answers { step_up, expires_at, header }: five minutes, this admin and this very admin key only; send it as x-purser-admin-step-up on every platform route.", need: "platform", run: async (c) => {
    const b = await body(c, z.object({ challenge_id: z.string().max(80), credential_id: z.string().max(400),
      assertion: z.object({ authenticatorData: z.string().max(4000), clientDataJSON: z.string().max(8000), signature: z.string().max(400) }).strict() }).strict());
    try {
      const up = await adminStepUp(c.env.sql, c.env.sessionSecret, { adminId: c.audit.admin!, authorization: c.req.headers.get("authorization"), challengeId: b.challenge_id, credentialId: b.credential_id, assertion: b.assertion, rpId: c.env.rpId, origin: c.env.origin, now: c.now });
      return json(200, { step_up: up.token, expires_at: up.expires_at, expires_in: ADMIN_STEP_UP_TTL_MS / 1000, header: ADMIN_STEP_UP_HEADER });
    } catch (e) { return adminRefusal(e); }
  } },
  { method: "GET", path: "/v1/admin/freeze", summary: "The platform freeze (21 Dec 2026): { on, since, by, reason }. While it stands every write of Purser Cloud answers 503 platform_frozen (reads, the sign-in and the admin's routes excepted) and the bank gateways send nothing.", need: "platform", run: async (c) => json(200, await freezeState(c.env.sql)) },
  { method: "POST", path: "/v1/admin/freeze", summary: "Set or lift the platform freeze: { on: true|false, reason }. A named admin with a fresh passkey step-up (x-purser-admin-step-up), in every deployment. It only stops: it approves, releases and pays nothing; lifting it lets each request meet its own checks again. A security event, admin.action.", need: "platform", run: async (c) => {
    const b = await body(c, z.object({ on: z.boolean(), reason: z.string().min(3).max(300) }).strict());
    // At once, whoever is alone; and somebody looks back on it within three days (./platformActs.ts).
    if (b.on && !(await freezeState(c.env.sql)).on) await askLookBack(c.env.sql, { what: "platform_freeze", reason: b.reason, by: c.audit.admin ?? "admin", now: c.now });
    const st = await setFreeze(c.env.sql, { on: b.on, by: c.audit.admin ?? "admin", reason: b.reason, now: c.now });
    logEvent("warn", b.on ? "platform.frozen" : "platform.unfrozen", { admin: c.audit.admin ?? null }, c.now);
    return json(200, st);
  } },
  { method: "GET", path: "/v1/admin/acts", summary: "For the platform operator: the acts on a company that wait, because they loosen or open something (./platformActs.ts): { items: [{ id, tenant, route, what, asks (what exactly changes, { en, nl }, or null), reason, asked_by, asked_at, starts_at, second_admin (why you cannot start it now, or null) }] }.", need: "platform", run: async (c) => json(200, { items: await actsFor(c) }) },
  { method: "POST", path: "/v1/admin/acts/{act}/confirm", summary: "The second named platform admin starts an act that waits, now: another person than who asked (403 not_second: the same admin, another key of theirs, or a passkey registered in the day before it was asked for), with their own fresh passkey step-up. It runs through its own route with every check made again; answers { act, status, answer }. 404 when it no longer waits.", need: "platform", run: async (c) => {
    const by = c.audit.admin ?? "legacy", r = (await waitingActs(c.env.sql, null, c.now)).find((x) => x.id === c.params[0]);
    if (!r) return json(404, { error: "this no longer waits: it started, or someone stopped it", code: "not_waiting" });
    const why = await secondAdmin(c.env.sql, r, by);
    if (why) return json(403, { error: why, code: "not_second" });
    c.audit.detail = { act: r.id, company: r.tenant_id, asked_by: r.proposed_by };
    const out = await runAct(c.env, r, `platform:${by}`, c.now);
    return json(out.status < 400 ? 200 : 409, { act: r.id, ...out });
  } },
  { method: "POST", path: "/v1/admin/acts/{act}/stop", summary: "A platform admin stops an act that waits: it never starts, and the company is told. Its owners and CFO can too (POST /v1/waiting/{id}/stop).", need: "platform", run: async (c) => json(200, await stopAct(c.env, { tenantId: null, id: c.params[0]!, by: `platform:${c.audit.admin ?? "legacy"}`, now: c.now })) },
  { method: "GET", path: "/v1/admin/look-backs", summary: "For the platform operator: each emergency act that started at once (the platform freeze), and whether somebody looked back on it: { items: [{ id, what, reason, by_admin, at, due_at, done_at, done_by, note, overdue }] }. Within three days; one that is late raises an alarm every day.", need: "platform", run: async (c) => json(200, { items: await listLookBacks(c.env.sql, c.now) }) },
  { method: "POST", path: "/v1/admin/look-backs/{lookback}", summary: "Looks back on one emergency act: { note } (10 to 1000 characters: what happened, whether it was right, what changes), written once.", need: "platform", run: async (c) => {
    const b = await body(c, z.object({ note: z.string().trim().min(10).max(1000) }).strict(), 4_000);
    await lookedBack(c.env.sql, { id: c.params[0]!, note: b.note, by: c.audit.admin ?? "legacy", now: c.now });
    return json(200, { done: true });
  } },
  { method: "POST", path: "/v1/admin/signin/challenge", summary: "A platform admin signs in with their passkey alone (18 Dec 2026): a challenge no admin owns yet, five minutes, used once. The admin key is needed once, to register the passkey; never here.", need: "public", run: async (c) => {
    try { return json(200, await adminSignInChallenge(c.env.sql, c.now, c.env.sessionSecret)); } catch (e) { return adminRefusal(e); }
  } },
  { method: "POST", path: "/v1/admin/signin", summary: "The passkey's answer to a sign-in challenge: { challenge_id, credential_id, assertion }. The passkey names its admin, whose admin key must still be live in ADMIN_KEYS. Answers { admin, session (send it as the bearer, eight hours, ended at once if that key is removed, replaced or expires), step_up (five minutes, as x-purser-admin-step-up), header }.", need: "public", run: async (c) => {
    const b = await body(c, z.object({ challenge_id: z.string().max(80), credential_id: z.string().max(400),
      assertion: z.object({ authenticatorData: z.string().max(4000), clientDataJSON: z.string().max(8000), signature: z.string().max(400) }).strict() }).strict());
    try {
      const r = await adminSignIn(c.env.sql, c.env.sessionSecret, { challengeId: b.challenge_id, credentialId: b.credential_id, assertion: b.assertion, rpId: c.env.rpId, origin: c.env.origin, now: c.now,
        entry: (id) => liveAdminKeySha(c.env, id, c.now) });
      logEvent("info", "admin.signed_in", { admin: r.admin, with: "passkey" }, c.now);
      await rememberNetwork(c.env.sql, c.env.sessionSecret, edgeKey(c.req.headers.get("cf-connecting-ip") ?? "unknown"), c.now);
      const ping = adminSignInPing(c, r.admin);
      if (ping) { if (c.env.waitUntil) c.env.waitUntil(ping); else await ping; }
      return json(200, { admin: r.admin, session: r.session, session_expires_at: r.session_expires_at, step_up: r.step_up, expires_at: r.step_up_expires_at, expires_in: ADMIN_STEP_UP_TTL_MS / 1000, header: ADMIN_STEP_UP_HEADER });
    } catch (e) {
      if (e instanceof AdminPasskeyRefused) logEvent("warn", "admin.sign_in_refused", { code: e.code }, c.now);
      return adminRefusal(e);
    }
  } },
  { method: "POST", path: "/v1/admin/signin/mail", summary: "The platform owner's second way in (27 Dec 2026): mails a one-time code to the one address in this deployment's configuration, never to one from the request, at most four an hour from one network (an IPv6 /64 counts as one), and twenty an hour and sixty a day from all networks no admin logged in from before. Answers { challenge_id, expires_at }, the same whether a mail went out or not; ten minutes.", need: "public", run: async (c) => {
    await body(c, z.object({}).strict());
    const mail = c.env.alerts?.email, to = c.env.adminMail;
    const r = await askMailCode(c.env.sql, c.env.sessionSecret, { now: c.now, from: edgeKey(c.req.headers.get("cf-connecting-ip") ?? "unknown"), entry: (id) => liveAdminKeySha(c.env, id, c.now),
      send: mail && to ? async (code, id) => (await mail.send({ to, ...codeMail(code), idempotencyKey: `admin-code:${id}`, tenant: "platform", waits: true })).ok : null });
    logEvent(r.sent ? "info" : "warn", "admin.code_asked", { sent: r.sent }, c.now);
    return json(200, { challenge_id: r.challenge_id, expires_at: r.expires_at, expires_in: MAIL_CODE_TTL_MS / 1000 });
  } },
  { method: "POST", path: "/v1/admin/signin/code", summary: "The code from that mail, in the browser that asked for it: { challenge_id, code }; five tries, once. Answers { admin, session, session_expires_at }: an hour to look (companies, progress, alarms, notes) and to make a test company's pilot key. Everything else answers 403 admin_face_needed and takes the passkey.", need: "public", run: async (c) => {
    const b = await body(c, z.object({ challenge_id: z.string().max(80), code: z.string().max(20) }).strict());
    try {
      const r = await mailSignIn(c.env.sql, c.env.sessionSecret, { challengeId: b.challenge_id, code: b.code, now: c.now, entry: (id) => liveAdminKeySha(c.env, id, c.now) });
      logEvent("warn", "admin.signed_in", { admin: r.admin, with: "mail" }, c.now);
      await rememberNetwork(c.env.sql, c.env.sessionSecret, edgeKey(c.req.headers.get("cf-connecting-ip") ?? "unknown"), c.now);
      const ping = adminSignInPing(c, r.admin, "a code by e-mail");
      if (ping) { if (c.env.waitUntil) c.env.waitUntil(ping); else await ping; }
      return json(200, r);
    } catch (e) {
      if (e instanceof AdminPasskeyRefused) logEvent("warn", "admin.sign_in_refused", { code: e.code }, c.now);
      return adminRefusal(e);
    }
  } },
  { method: "GET", path: "/v1/admin/companies", summary: "The companies on this cloud for the platform operator: each one's Airwallex account and status, the supplier payouts that moved and those waiting, and Purser's fees taken, from what the runners pushed (never a key or an account number); and pilots_not_told, the ended pilots that stay open because no notice of the end has reached anyone; acts, those on a company that wait (GET /v1/admin/acts); look_backs, the emergency acts nobody looked back on yet; waits, the same three as lines for the platform's page; and engines_outside_eu, the open companies whose engine is not in the EU (since_rule: made after every company got its place written down, which is an alarm).", need: "platform", run: async (c) => {
    const pilots_not_told = await pilotsNotTold(c.env.sql), acts = await actsFor(c), look_backs = (await listLookBacks(c.env.sql, c.now)).filter((x) => !x.done_at).map((x) => ({ ...x, say: sayAct(x.what, { name: x.what, by: x.by_admin, why: x.reason }) }));
    return json(200, { ...(await platformCompanies(c.env.sql, c.now)), pilots_not_told, acts, look_backs, engines_outside_eu: await outsideEu(c.env.sql), waits: waitLines(acts, look_backs, pilots_not_told) });
  } },
  // 23 Dec 2026 (./pilotKeyProgress.ts): how far each test company got. Steps, counts and times; never what is in an invoice.
  { method: "GET", path: "/v1/admin/progress", summary: "For the platform operator: how far each sandbox company got: { companies: [{ id, slug, name, made_at, key_until, started_at, invoices, held, signed, paid, last_seen, claude_micros }], claude: { today, today_cap, all, all_cap, each_cap } or null, kpis: { kpis: [{ k, value, goal, unit, met, n, of }], rows: [{ id, minutes, days, traps, let_through, answer }] } or null }. kpis: seven figures of all pilots together beside their goals, each with of how many it is counted. key_until: until when its start key still works (null once used or run out). started_at: when it became active, by using its key. claude_micros: what Claude cost Purser for its invoices, in millionths of a dollar at list price. Counts and times, and that cost: never an invoice, a supplier, an amount of theirs or a person. A company that is not a sandbox is not listed.", need: "platform", run: async (c) => { const companies = await keyProgress(c.env.sql, c.now); return json(200, { companies, kpis: await pilotKpis(c.env.sql, companies.map((x) => x.id)).catch(() => null), claude: await readSwitches(c.env.sql).then((sw) => claudeBudget(c.env.sql, c.now, sw), () => null) }); } },
  { method: "GET", path: "/v1/admin/progress/{id}", summary: "For the platform operator: what was done at one sandbox company, newest first: { steps: [{ at, what, n }] }, each a word from a fixed list (key_used, login, made, asked, signed, code_paid, paid, refused, sign_key, api_key, reset, note) with its time and how often in a row. Never what is in an invoice, an amount or a name. 404 for a company that is not a sandbox.", need: "platform", run: async (c) => {
    const id = c.params[0]!, steps = /^t_[A-Za-z0-9_-]{6,64}$/.test(id) ? await keySteps(c.env.sql, id) : null;
    return steps ? json(200, { steps }) : notFound("company");
  } },
  // 28 Dec 2026 (./pilotAsks.ts): who asked for a pilot, read from the website's own desk and stored nowhere here.
  { method: "GET", path: "/v1/admin/pilot-requests", summary: "For the platform operator: everybody who asked for a pilot with the form on the website, newest first: { requests: [{ reference, name, email, received_at, status, confirmation: { sent, at, error } and what else they filled in }], unread, told_by, problems }. confirmation.sent: whether the mail service took the confirmation, not whether it arrived. unread: requests that could not be shown. told_by: the ways the operator is told of a new one. Read from the website's desk each time; Purser Cloud stores none of it. 503 while that desk cannot be reached.", need: "platform", run: async (c) => {
    try { return json(200, await pilotAsks(c.env.pilotInbox)); } catch (e) { return asksAway(e); }
  } },
  { method: "POST", path: "/v1/admin/pilot-requests/{reference}", summary: "For the platform operator: one pilot request's status ({ status: new | replied | done | spam }), or its confirmation e-mail once more, to the address it came with and no other ({ confirm: true }, five times at most in all). Answers what now stands: { status } or { confirmation }.", need: "platform", run: async (c) => {
    const b = await body(c, PilotAskBody, 1_000), reference = c.params[0]!;
    if (!ASK_REFERENCE.test(reference)) return notFound("pilot request");
    try { return json(200, await pilotAskSet(c.env.pilotInbox, reference, b)); } catch (e) { return asksAway(e); }
  } },
  { method: "GET", path: "/v1/admin/pilot-requests/{reference}/invoice", summary: "For the platform operator in person: the sample invoice somebody added to their pilot request: { pdf_base64url }. A file from a stranger: to download, never shown on a page. 404 without one.", need: "platform", run: async (c) => {
    if (!ASK_REFERENCE.test(c.params[0]!)) return notFound("pilot request");
    try { return json(200, { pdf_base64url: toB64u(new Uint8Array(await pilotAskFile(c.env.pilotInbox, c.params[0]!))) }); } catch (e) { return asksAway(e); }
  } },
  { method: "POST", path: "/v1/admin/pilot-requests/{reference}/erase", summary: "For the platform operator in person: deletes one pilot request with everything that came with it, at once and for good ({ confirmed: true }), before its 12 months are over.", need: "platform", run: async (c) => {
    await body(c, z.object({ confirmed: z.literal(true) }).strict(), 1_000);
    if (!ASK_REFERENCE.test(c.params[0]!)) return notFound("pilot request");
    try { await pilotAskErase(c.env.pilotInbox, c.params[0]!); } catch (e) { return asksAway(e); }
    logEvent("info", "pilot_request_erased", { reference: c.params[0]!, by: `platform:${c.audit.admin ?? "legacy"}` }, c.now);
    return json(200, { reference: c.params[0]!, erased: true });
  } },
  { method: "GET", path: "/v1/admin/security-log", summary: "The cloud's security event log for the platform operator, newest first (kind, since, limit up to 500): sign-ins and their failures, refusals, rate-limit hits, the admin's actions, key, passkey and policy changes, webhook signature failures, tamper alarms and the alarms they raised. A standing finding's daily repeat is marked standing, and the findings found again in the last week are listed apart (standing), so a new one shows at once. Ids and networks only; never a secret.", need: "platform", run: async (c) => {
    const since = c.url.searchParams.get("since");
    if (since && Number.isNaN(Date.parse(since))) throw new BadRequest("since must be a time like 2026-11-19T00:00:00Z");
    return json(200, await readSecurityLog(c.env.sql, { kind: c.url.searchParams.get("kind"), since, limit: Number(c.url.searchParams.get("limit") ?? 100) || 100 }, c.now));
  } },
  { method: "GET", path: "/v1/admin/browser-reports", summary: "For the platform operator: how often a browser refused something on a page of Purser Cloud, per day and per rule of the page's content security policy, over the last 90 days: { items: [{ day, rule, n }] }. Counts only: never a page's address, what was blocked or who.", need: "platform", run: async (c) => json(200, { items: await browserReports(c.env.sql, c.now) }) },
  { method: "POST", path: BROWSER_REPORTS_PATH, summary: "Where a page's content security policy reports to: a browser posts what it refused (application/reports+json or application/csp-report). Counted per day and rule; nothing else of a report is kept. Limited per address and per day (429).", need: "public", run: async (c) => {
    let sent: unknown = null;
    try { sent = JSON.parse(await textBody(c, REPORT_TYPES, REPORT_MAX_BYTES)); } catch (e) { if (!(e instanceof SyntaxError)) throw e; }
    return (await countReports(c.env.sql, edgeKey(c.req.headers.get("cf-connecting-ip") ?? "unknown"), sent, c.now)) ? new Response(null, { status: 204 }) : err(429, "too many reports; they are counted, not kept, and this one is not");
  } },
  { method: "GET", path: "/v1/admin/sealing-keys", summary: "For the platform operator: a planned change of this cloud's sealing keys (OAUTH_TOKEN_KEY, PURSER_DEK_PQ_KEY): { items: [{ setting, state (none, waiting, stopped, moving, free), why, now, old (the keys' public ids), data_keys, values (what still opens only with the old key), began_at, moved, old_key_may_go (from which day, or null), may_go_now }] }. Counted from what is stored now; never a key.", need: "platform", run: async (c) => json(200, { items: await sealingKeyReport(c.env.sql, c.now) }) },
  { method: "GET", path: "/v1/admin/tls-probe", summary: "For the platform operator: the key exchange this Worker's fetch() negotiates with each partner host, as each Cloudflare-fronted host's /cdn-cgi/trace reports it (kex=). A fixed list of hosts, a GET without credentials; never an address from the request.", need: "platform", run: async (c) => {
    if (!c.env.outbound) return json(502, { error: "no outbound fetch in this deployment", code: "upstream" });
    return json(200, await probeWorkerTls(c.env.outbound));
  } },
  { method: "POST", path: "/v1/admin/tenants", summary: "Create a company and its first owner; returns the owner's API key once. sandbox: true makes it a sandbox company (test IBANs only, no live account or key bound, test money only; docs/pilot/sandbox.md), pilot: true a pilot company (a sandbox with the pilot's invoice quota and test-money caps), only with kyb: its completed business identity check (docs/pilot/kyb.md), checked before anything is made. A sandbox company stays one.", need: "platform", run: async (c) => {
    const b = await body(c, z.object({ slug: NEW_SLUG, name: z.string().min(1).max(200), owner: z.object({ display_name: z.string().min(1).max(120), email: z.string().email().max(200).optional() }).strict(),
      sandbox: z.boolean().optional(), pilot: z.boolean().optional(), kyb: KybBody.optional(), /** The pages' language for everyone, and the invite's; without it Dutch, as before. */ language: z.enum(["nl", "en"]).optional() }).strict(), 16_000);
    if (c.audit.adminByMail && !mailMayMake(b)) return json(403, { error: FACE_NEEDED, code: "admin_face_needed" });
    // 21 Dec 2026: a pilot only with its business identity check, checked here before the company exists (./pilotKyb.ts).
    if (b.pilot && !b.kyb) throw new PilotRefused(409, "pilot_kyb", "a pilot company is made only with its completed business identity check (kyb; docs/pilot/kyb.md): nothing was made");
    const kyb = b.kyb ? checkKyb(b.kyb, `platform:${c.audit.admin ?? "legacy"}`, c.now, undefined, await kybScreen(c.env)) : null;
    if (isTombstoneName(b.name)) return err(400, "that name is the one Purser gives a company whose data is gone: choose another");
    if (await c.env.sql.first("SELECT 1 FROM tenants WHERE slug = ?", [b.slug])) return err(409, `the address ${b.slug} is taken`);
    const id = `t_${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}`;
    if (kyb) await kybStorable(c.env.sql, id);
    const iso = c.now.toISOString();
    // Two requests for one address can both pass the check above; the unique slug lets one in, the other gets a 409.
    try {
      await c.env.sql.run("INSERT INTO tenants (id, slug, name, created_at, language) VALUES (?, ?, ?, ?, ?)", [id, b.slug, b.name, iso, b.language ?? "nl"]);
    } catch (e) {
      if (/UNIQUE constraint failed/i.test(String((e as Error).message ?? e))) return err(409, `the address ${b.slug} is taken`);
      throw e;
    }
    // Where its engine will live, recorded before it has one: the EU unless the deployment says otherwise (./engine/placement.ts).
    await placeNewEngine(c.env.sql, id, c.env.engineJurisdiction ?? DEFAULT_PLACEMENT, c.now);
    if (kyb) await recordKyb(c.env.sql, id, kyb);
    // The pilot sandbox (./pilot.ts): set here, before the company has a key, and never by the company itself.
    const mode = b.sandbox || b.pilot ? await setCompanyMode(c.env.sql, id, { sandbox: true, pilot: !!b.pilot }, `platform:${c.audit.admin ?? "legacy"}`, c.now) : null;
    const t = new TenantDb(c.env.sql, id);
    const ownerId = `u_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`;
    await t.apply([t.insert("users", { id: ownerId, display_name: b.owner.display_name, email: b.owner.email ?? null, role: "owner", created_at: iso })]);
    // The starter key (red team round 5): good only to make the first owner's passkey, for a week; that passkey revokes it.
    // Every new company requires the runner's post-quantum sync proof (./syncChannel.ts, 4 Dec 2026).
    await setSyncPqRequired(c.env.sql, id, true, "platform", c.now, `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`);
    const key = await firstApiKey(t, { name: "starter (first owner's passkey only)", scopes: ["read", "admin"], createdBy: ownerId, createdByUser: ownerId, expiresInDays: STARTER_KEY_DAYS, purpose: "first-owner", now: c.now });
    // 18 Dec 2026: its mail address, <slug>@<MAIL_DOMAIN>, routed to this Worker (./mailRoute.ts); a failure is said, not fatal.
    const mail = c.env.mailDomain && c.env.outbound ? await routeMailFor(c.env.outbound, c.env.mailRoute, b.slug) : null;
    if (mail && !mail.routed) logEvent("warn", "mail_route_not_made", { tenant: id, why: mail.why }, c.now);
    return json(201, { tenant: { id, slug: b.slug, name: b.name, language: b.language ?? "nl", ...(mode ? { sandbox: mode.sandbox, pilot: mode.pilot } : {}) }, ...(mail ? { mail } : {}), owner: { id: ownerId }, api_key: key.key, expires_at: key.expires_at, note: "the starter key is shown once and makes the first owner's passkey only; it stops working once that passkey exists" });
  } },
  // 22 Dec 2026 (./starterLink.ts): the first start link lasts seven days; a company nobody started gets a new one here.
  { method: "POST", path: "/v1/admin/tenants/{id}/starter-link", summary: "For the platform operator: a new start link for a company whose first owner has no passkey yet (a start link lasts 7 days). Answers { tenant, owner, api_key, expires_at, ended, unlinked } once, as making the company does; the older starter key, any invite it started, every session of that owner and every account linked with it (unlinked: google, github, ...) stop in the same write. 409 already_started once anyone at the company has, or had, a passkey: then it is an owner recovery, with two platform admins. The company's log and its owner's e-mail are told, never with the link.", need: "platform", run: async (c) => {
    const tenantId = c.params[0]!;
    if (!/^t_[A-Za-z0-9_-]{6,64}$/.test(tenantId) || isTryTenant(tenantId) || isDemoTenant(tenantId)) return notFound("company");
    const r = await newStarterLink(c.env.sql, tenantId, c.now);
    const by = `platform:${c.audit.admin ?? "legacy"}`;
    c.audit.detail = { ...(c.audit.detail ?? {}), company: tenantId, starter_key_id: r.key_id, ended: r.ended, ...(r.unlinked.length ? { accounts_unlinked: r.unlinked.join(" ") } : {}) };
    await tellEveryOwner(c.env, tenantId, { kind: "starter_link.renewed", actor: by, hook: "security.starter_link_renewed", detail: { owner: r.owner_id, starter_key: r.key_id, expires_at: r.expires_at, older_links_ended: String(r.ended), ...(r.unlinked.length ? { accounts_unlinked: r.unlinked.join(" ") } : {}) } }, c.now);
    return json(201, { tenant: { id: tenantId, slug: r.slug }, owner: { id: r.owner_id }, api_key: r.key, expires_at: r.expires_at, ended: r.ended, unlinked: r.unlinked, note: "shown once; it makes the first owner's passkey only, and stops working once that passkey exists; every older start link of this company has stopped" });
  } },
  { method: "POST", path: "/v1/admin/tenants/{id}/remove-access", summary: "For the platform owner in person: takes a pilot key back, with every passkey made through it ({ confirmed: true }; ./removeAccess.ts). Only a test company (a sandbox that is no pilot): its start key, API keys, invites, sign-ins, passkeys and approval keys end, the account closes and what it holds is deleted after 30 days. Nothing opens it again, a new start link neither. Answers { closed_at, purge_after, keys_ended, passkeys_removed, approval_keys }; 409 not_a_test_company or legal_hold, and nothing changed.", need: "platform", run: async (c) => {
    await body(c, z.object({ confirmed: z.literal(true) }).strict(), 1_000);
    const tenantId = c.params[0]!, by = `platform:${c.audit.admin ?? "legacy"}`;
    if (!/^t_[A-Za-z0-9_-]{6,64}$/.test(tenantId)) return notFound("company");
    const out = await removeAccess(c.env.sql, tenantId, c.now, Boolean(c.env.engine), await deploymentFor(c.env, tenantId));
    const keys = c.env.engine ? await dropClosedKeys(c.env, c.now, tenantId) : null;
    c.audit.detail = { ...(c.audit.detail ?? {}), company: tenantId, keys_ended: out.keys_ended, passkeys_removed: out.passkeys_removed };
    await tellEveryOwner(c.env, tenantId, { kind: "company.closed", actor: by, hook: "security.company_closed", detail: { purge_after: out.purge_after },
      say: `Purser closed your test company on Purser Cloud at ${out.closed_at.slice(0, 16).replace("T", " ")} UTC. Nobody can sign in any more and no key works. What it holds is kept until ${out.purge_after} and is deleted after that day.\n\nThis notice carries no link.` }, c.now);
    return json(200, { ...out, ...(keys ? { approval_keys: keys.done === 1 ? "removed" : "pending" } : {}) });
  } },
  { method: "POST", path: "/v1/admin/tenants/{id}/legal-hold", summary: "For the platform operator: put a company's records on legal hold (P15-017): { reason } (the order or request, never personal data). While it holds, the retention purge passes the company by and no person's data is erased.", need: "platform", run: async (c) => {
    const b = await body(c, z.object({ reason: z.string().trim().min(3).max(500) }).strict(), 2_000);
    const tenantId = c.params[0]!;
    if (!/^t_[A-Za-z0-9_-]{6,64}$/.test(tenantId) || !(await c.env.sql.first("SELECT id FROM tenants WHERE id = ? AND name <> '[purged]'", [tenantId]))) return notFound("company");
    const by = `platform:${c.audit.admin ?? "legacy"}`;
    const at = c.now.toISOString();
    await c.env.sql.run("INSERT INTO legal_holds (tenant_id, reason, set_by, set_at) VALUES (?, ?, ?, ?) ON CONFLICT(tenant_id) DO UPDATE SET reason = excluded.reason, set_by = excluded.set_by, set_at = excluded.set_at", [tenantId, b.reason, by, at]);
    logEvent("info", "legal_hold_set", { tenant: tenantId, by }, c.now);
    return json(201, { tenant: tenantId, reason: b.reason, set_by: by, set_at: at });
  } },
  { method: "DELETE", path: "/v1/admin/tenants/{id}/legal-hold", summary: "For the platform operator: release a company's legal hold; the retention purge and erasures go on as before.", need: "platform", run: async (c) => {
    const tenantId = c.params[0]!;
    const hold = await c.env.sql.first<{ set_at: string; reason: string }>("SELECT set_at, reason FROM legal_holds WHERE tenant_id = ?", [tenantId]);
    if (!hold) return notFound("legal hold");
    const waits = await actWaits(c, tenantId, "DELETE /v1/admin/tenants/{id}/legal-hold", "hold_released", null, null, { set_at: hold.set_at, reason: hold.reason });
    if (waits) return waits;
    const r = await c.env.sql.run("DELETE FROM legal_holds WHERE tenant_id = ?", [tenantId]);
    if (!r.changes) return notFound("legal hold");
    logEvent("info", "legal_hold_released", { tenant: tenantId, by: `platform:${c.audit.admin ?? "legacy"}` }, c.now);
    return json(200, { tenant: tenantId, released: true });
  } },
  { method: "GET", path: "/v1/admin/legal-holds", summary: "For the platform operator: the companies whose records are on legal hold, with the reason, who set it and when.", need: "platform", run: async (c) => {
    const items = await c.env.sql.all<{ tenant_id: string; reason: string; set_by: string; set_at: string }>("SELECT tenant_id, reason, set_by, set_at FROM legal_holds ORDER BY set_at LIMIT 200");
    return json(200, { items: items.map((h) => ({ tenant: h.tenant_id, reason: h.reason, set_by: h.set_by, set_at: h.set_at })) });
  } },
  { method: "POST", path: "/v1/admin/tenants/{id}/pilot", summary: "For the platform owner: a company's pilot sandbox settings: { sandbox?: true, pilot?, invoice_quota? (invoices a month; null: none), invoice_max_eur?, day_eur?, month_eur?, budget_eur? (the pilot's test-money caps at the shared Airwallex sandbox, whole euros), reason? }. A limit that goes up and pilot: false (a pilot's last day then stops nothing) need a reason (400 reason_required), kept in the company's log and the platform's; lowering one does not. Only for a company made as a sandbox (POST /v1/admin/tenants): an existing company is never turned into one here (409 not_sandbox), and a sandbox is never taken out of it. Answers { mode }.", need: "platform", run: async (c) => {
    const eur = z.number().int().min(0).max(10_000_000).optional();
    const b = await body(c, z.object({ sandbox: z.literal(true).optional(), pilot: z.boolean().optional(), invoice_quota: z.number().int().min(0).max(100_000).nullable().optional(),
      invoice_max_eur: eur, day_eur: eur, month_eur: eur, budget_eur: eur, reason: z.string().trim().min(3).max(300).optional() }).strict(), 2_000);
    const tenantId = c.params[0]!;
    if (!/^t_[A-Za-z0-9_-]{6,64}$/.test(tenantId) || isTryTenant(tenantId) || isDemoTenant(tenantId)) return notFound("company");
    const tenant = await c.env.sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [tenantId]);
    if (!tenant || tenant.closed_at) return notFound("company");
    const was = await companyMode(c.env.sql, tenantId);
    // The sandbox is set when the company is made, and only then (money-path review): never turned on for an existing company.
    if (!was?.sandbox) throw new PilotRefused(409, "not_sandbox", "this company was not made as a sandbox: the sandbox is set only when a company is made (POST /v1/admin/tenants with sandbox or pilot), never later");
    const cents = (v: number | undefined) => (v === undefined ? {} : { v: v * 100 });
    const caps = Object.fromEntries(([["invoice_max_cents", b.invoice_max_eur], ["day_cents", b.day_eur], ["month_cents", b.month_eur], ["budget_cents", b.budget_eur]] as const)
      .flatMap(([k, v]) => { const x = cents(v); return "v" in x ? [[k, x.v]] : []; }));
    // 22 Dec 2026: what lets more money move, or more invoices in, says why; the reason goes in both logs. Lowering never waits for one.
    const raised = raisedLimits(was, { ...caps, ...(b.invoice_quota !== undefined ? { invoice_quota: b.invoice_quota } : {}) });
    // So does taking a company out of the pilot: its last day no longer stops anything.
    const leaves = b.pilot === false && was.pilot;
    if (leaves && !b.reason) throw new PilotRefused(400, "reason_required", "taking a company out of the pilot needs a reason (3 letters or more); nothing was changed");
    if (raised.length && !b.reason) throw new PilotRefused(400, "reason_required", `raising a pilot's limits needs a reason (3 letters or more): ${raised.join(", ")} would go up; nothing was changed`);
    // What is asked, field by field: for whoever decides, and to see at its time that nobody changed one of them since.
    const asked = (["invoice_max_eur", "day_eur", "month_eur", "budget_eur", "invoice_quota"] as const).filter((k) => b[k] !== undefined), limits = was.caps ?? PILOT_DEFAULTS;
    const stands = Object.fromEntries(asked.map((k) => [k, k === "invoice_quota" ? was.invoice_quota : limits[k.replace("_eur", "_cents") as keyof PilotCaps] / 100]));
    const waits = leaves || raised.length || c.waited ? await actWaits(c, tenantId, "POST /v1/admin/tenants/{id}/pilot", leaves ? "pilot_end_off" : "pilot_limits", b, b.reason ?? null, { ...stands, pilot: String(was.pilot) }, Object.fromEntries(asked.map((k) => [k, b[k]!]))) : null;
    if (waits) return waits;
    const mode = await setCompanyMode(c.env.sql, tenantId, { sandbox: true, pilot: b.pilot ?? was?.pilot ?? false, ...(b.invoice_quota !== undefined ? { invoice_quota: b.invoice_quota } : {}), caps },
      `platform:${c.audit.admin ?? "legacy"}`, c.now);
    c.audit.detail = { ...(c.audit.detail ?? {}), company: tenantId, ...(raised.length ? { raised: raised.join(" ") } : {}), ...(leaves ? { pilot: "no" } : {}), ...(b.reason ? { change_reason: b.reason } : {}) };
    await tellEveryOwner(c.env, tenantId, { kind: "pilot.settings_changed", actor: `platform:${c.audit.admin ?? "legacy"}`, hook: "pilot.settings_changed",
      detail: { sandbox: "yes", ...(b.reason ? { reason: b.reason } : {}), pilot: mode.pilot ? "yes" : "no", invoice_quota: mode.invoice_quota === null ? "none" : String(mode.invoice_quota), ...Object.fromEntries(Object.entries(mode.caps ?? {}).map(([k, v]) => [k, String(v)])) } }, c.now);
    return json(200, { mode });
  } },

  { method: "POST", path: "/v1/admin/tenants/{id}/quota", summary: "For the platform operator: one company may make more people, invites and keys than usual for some days (./companyQuota.ts): { times (2 to 10: that many times each number), days (1 to 30), reason }. Every owner is told. Answers { times, until }. 404 for a company that is not there.", need: "platform", run: async (c) => {
    const b = await body(c, z.object({ times: z.number().int().min(2).max(QUOTA_TIMES_MAX), days: z.number().int().min(1).max(QUOTA_DAYS_MAX), reason: z.string().trim().min(3).max(300) }).strict(), 2_000), id = await openCompany(c);
    if (!id) return notFound("company");
    const by = `platform:${c.audit.admin ?? "legacy"}`, out = await setQuota(c.env.sql, { tenantId: id, times: b.times, days: b.days, reason: b.reason, by, now: c.now });
    c.audit.detail = { ...(c.audit.detail ?? {}), company: id, quota_times: b.times, until: out.until };
    await tellEveryOwner(c.env, id, { kind: "company.quota_raised", actor: by, hook: "company.quota_raised", detail: { times: String(b.times), until: out.until, reason: b.reason } }, c.now);
    return json(200, out);
  } },
  { method: "POST", path: "/v1/admin/sanctions", summary: "For the platform owner, when a deployment did not take its own list by itself (GET /v1/health says so): the official sanctions list the engines screen every payee against (docs/security/sanctions-screening.md). The body is docs/evidence/sanctions/sanctions-list.json exactly as committed with the deployed code (Content-Type: application/json, at most 8,000,000 bytes); its SHA-256 must be the dataset hash in docs/evidence/sanctions/record.json, so a tampered, older or other list is refused (409 sanctions_list_mismatch) and nothing is written; it must pass the schema (400 sanctions_list_invalid); a newer list that is whole, such as one renewed by itself, stays (409 sanctions_list_older). Owner only: an admin key with every scope. Answers { sanctions: { sha256, version, built_at, entries, parts, uploaded_at } }; every company's engine uses it within minutes. One list for the deployment, not per company: it is public and holds no company's data.", need: "platform", run: async (c) => {
    const text = await rawJson(c, SANCTIONS_UPLOAD_MAX_BYTES);
    const by = `platform:${c.audit.admin ?? "legacy"}`;
    const stored = await uploadSanctionsList(c.env.sql, text, by, c.now);
    c.audit.detail = { sanctions_sha256: stored.sha256.slice(0, 16), entries: stored.entries };
    logEvent("info", "sanctions_list_uploaded", { version: stored.version, sha256: stored.sha256.slice(0, 16), entries: stored.entries, by }, c.now);
    return json(200, { sanctions: { sha256: stored.sha256, version: stored.version, built_at: stored.built_at, entries: stored.entries, parts: stored.parts, uploaded_at: stored.uploaded_at } });
  } },
  { method: "POST", path: "/v1/admin/tenants/{id}/kyb", summary: "For the platform owner, before a company becomes a pilot: its business identity check (docs/pilot/kyb.md): { company_name, registration_number (KvK or its country's register, as given), country (ISO alpha-2), signatory_name, signatory_email (only its domain is kept), company_domain, screening (npm run sanctions:screen: the company and the signatory against the official sanctions list), potential_hit_review?, domain_mismatch_reason?, confirmed: true }. Refused for a company in RU or BY, an exact sanctions hit, a potential hit without the review, a screening of other names, another list or older than 24 hours, or a signatory off the company's domain without a reason. Answers { kyb }.", need: "platform", run: async (c) => {
    const b = await body(c, KybBody, 12_000);
    const tenantId = c.params[0]!;
    if (!/^t_[A-Za-z0-9_-]{6,64}$/.test(tenantId) || isTryTenant(tenantId) || isDemoTenant(tenantId)) return notFound("company");
    const tenant = await c.env.sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [tenantId]);
    if (!tenant || tenant.closed_at) return notFound("company");
    const row = checkKyb(b, `platform:${c.audit.admin ?? "legacy"}`, c.now, undefined, await kybScreen(c.env));
    await recordKyb(c.env.sql, tenantId, row);
    logEvent("info", "pilot_kyb_recorded", { tenant: tenantId, result: row.screening.result, domain_match: row.domain_match }, c.now);
    return json(201, { kyb: row });
  } },
  { method: "GET", path: "/v1/admin/tenants/{id}/kyb", summary: "For the platform owner: a company's business identity check as recorded (docs/pilot/kyb.md), or 404.", need: "platform", run: async (c) => {
    const tenantId = c.params[0]!;
    if (!/^t_[A-Za-z0-9_-]{6,64}$/.test(tenantId)) return notFound("company");
    const row = await kybOf(c.env.sql, tenantId);
    return row ? json(200, { kyb: row }) : notFound("business identity check");
  } },
  { method: "POST", path: "/v1/admin/tenants/{id}/agreement", summary: "For the platform owner in person: records the pilot agreement a company signed (docs/pilot/agreement-gate.md): { version (as printed on the signed text, e.g. 0.2; one whose text is not committed is refused, 400 agreement_version), language (en or nl), signed_on (YYYY-MM-DD, not in the future), signatory_name, signatory_role, leak_contact: { name, email, phone } (whom Purser calls when the company's data may have leaked), confirmed: true }. Until it is recorded the company's own invoices, e-mails, files and connected systems are refused (403 agreement_missing); practice invoices work. It takes an admin session (POST /v1/admin/signin) and that admin's fresh passkey check (x-purser-admin-step-up); an admin key or the legacy token alone is refused (403 agreement_person). Recording again replaces the row; the company's owners are told each time. With it goes the SHA-256 of each text accepted with that version, from docs/compliance/binding-texts.json; a hash in the request is refused. Answers { agreement, leak_contact, replaced (the version before, or null) }.", need: "platform", run: async (c) => {
    requireAdminPerson(c);
    const b = await body(c, AgreementBody, 4_000);
    const tenantId = await openCompany(c);
    if (!tenantId) return notFound("company");
    const by = `platform:${c.audit.admin ?? "legacy"}`;
    const { agreement, leak_contact, replaced } = await recordAgreement(c.env.sql, tenantId, b, by, c.now);
    logEvent("info", "pilot_agreement_recorded", { tenant: tenantId, version: agreement.version, replaced: replaced ?? "none", by }, c.now);
    c.audit.detail = { agreement_version: agreement.version, replaced: replaced ?? "none" };
    // The event every owner reads was written with the row (recordAgreement); this sends the webhook and the e-mails. The
    // signer's name stays in the record: the event and the notice say the version and the day.
    await tellEveryOwner(c.env, tenantId, { kind: "pilot.agreement_recorded", actor: by, hook: "pilot.agreement_recorded", detail: { version: agreement.version, signed_on: agreement.signed_on, replaced: replaced ?? "none" }, event: false }, c.now);
    return json(201, { agreement, leak_contact, replaced });
  } },
  { method: "POST", path: "/v1/admin/tenants/{id}/agreement/withdraw", summary: "For the platform owner in person: withdraws a company's recorded pilot agreement ({ confirmed: true }). From then on its own new invoices are refused (403 agreement_withdrawn); nothing is deleted, no payment is stopped, practice invoices work, and only a new record opens it again. An admin session and that admin's fresh passkey check, as for recording; a key is refused (403 agreement_person). The company's owners are told, and its security events say so. Answers { agreement, already (true: it was withdrawn before and nothing changed) }, or 404 with no agreement on record, or 409 agreement_replaced when a new record was made at the same moment (nothing withdrawn).", need: "platform", run: async (c) => {
    requireAdminPerson(c);
    await body(c, z.object({ confirmed: z.literal(true) }).strict(), 1_000);
    const tenantId = await openCompany(c);
    if (!tenantId) return notFound("company");
    const by = `platform:${c.audit.admin ?? "legacy"}`;
    const r = await withdrawAgreement(c.env.sql, tenantId, by, c.now);
    if (!r) return notFound("pilot agreement");
    c.audit.detail = { agreement_version: r.agreement.version, already_withdrawn: r.already };
    if (!r.already) {
      logEvent("warn", "pilot_agreement_withdrawn", { tenant: tenantId, version: r.agreement.version, by }, c.now);
      await tellEveryOwner(c.env, tenantId, { kind: "pilot.agreement_withdrawn", actor: by, hook: "pilot.agreement_withdrawn", detail: { version: r.agreement.version, signed_on: r.agreement.signed_on }, event: false }, c.now);
    }
    return json(200, r);
  } },
  { method: "GET", path: "/v1/admin/tenants/{id}/agreement", summary: "For the platform owner: a company's pilot agreement as recorded (docs/pilot/agreement-gate.md), or 404.", need: "platform", run: async (c) => {
    const tenantId = c.params[0]!;
    if (!/^t_[A-Za-z0-9_-]{6,64}$/.test(tenantId)) return notFound("company");
    const row = await agreementOf(c.env.sql, tenantId);
    return row ? json(200, { agreement: row, leak_contact: await leakContactOf(c.env.sql, tenantId) }) : notFound("pilot agreement");
  } },
  { method: "GET", path: "/v1/admin/subprocessor-agreements", summary: "For the platform owner: Purser's own agreement with each subprocessor the data processing agreement names (Annex III), as recorded: { items: [{ id, name, in_annex, needed (an invoice can reach it), why, missing (in words what is not on record, or null), agreement or null }], missing (how many of the needed ones) }. While a needed one is missing no company's own invoices are taken in (403 subprocessor_agreement_missing; docs/pilot/agreement-gate.md).", need: "platform", run: async (c) => json(200, await subprocessorAgreements(c.env.sql, switchedOnServices())) },
  { method: "POST", path: "/v1/admin/subprocessor-agreements/{id}", summary: "For the platform owner in person: records Purser's agreement with one subprocessor, by its id in the third-party register: { counterparty, document (its title and version, or a link), agreed_on (YYYY-MM-DD, not in the future), read_by (who read it for Purser), confirmed: true }. An admin session and that admin's fresh passkey check; a key is refused (403 agreement_person). Recording again replaces the row. Answers 201 { agreement, missing (how many are still to do) }, or 404 for a provider the agreement does not name.", need: "platform", run: async (c) => {
    requireAdminPerson(c);
    const b = await body(c, SubprocessorAgreementBody, 4_000), id = c.params[0]!, by = `platform:${c.audit.admin ?? "legacy"}`;
    const agreement = await recordSubprocessorAgreement(c.env.sql, id, b, by, c.now);
    if (!agreement) return notFound("such subprocessor");
    logEvent("info", "subprocessor_agreement_recorded", { provider: id, agreed_on: agreement.agreed_on, by }, c.now);
    c.audit.detail = { subprocessor: id, agreed_on: agreement.agreed_on };
    return json(201, { agreement, missing: (await subprocessorAgreements(c.env.sql, switchedOnServices())).missing });
  } },
  { method: "POST", path: "/v1/admin/subprocessor-agreements/{id}/withdraw", summary: "For the platform owner in person: an agreement with a subprocessor that ended ({ confirmed: true }). Its row stays, marked withdrawn; where an invoice can reach that subprocessor, no company's own new invoices are taken in until a new one is recorded. The same session and passkey check as recording. Answers { agreement, missing }, or 404 with none on record.", need: "platform", run: async (c) => {
    requireAdminPerson(c);
    await body(c, z.object({ confirmed: z.literal(true) }).strict(), 1_000);
    const id = c.params[0]!, by = `platform:${c.audit.admin ?? "legacy"}`;
    const agreement = await withdrawSubprocessorAgreement(c.env.sql, id, by, c.now);
    if (!agreement) return notFound("agreement with that subprocessor");
    logEvent("warn", "subprocessor_agreement_withdrawn", { provider: id, by }, c.now);
    c.audit.detail = { subprocessor: id, withdrawn: true };
    return json(200, { agreement, missing: (await subprocessorAgreements(c.env.sql, switchedOnServices())).missing });
  } },
  { method: "GET", path: "/v1/admin/copies-elsewhere", summary: "For the platform owner: what still has to be asked of other services after a person or a company was erased (docs/privacy/data-subject-requests.md), the first due first: { items: [{ id, company (its address), person (an id) or null, place, what, due_on, late, since }] }; ?lang=nl for the words in Dutch. An admin session and that admin's fresh passkey check.", need: "platform", run: async (c) => json(200, { items: await copiesToAsk(c.env.sql, c.now, c.url.searchParams.get("lang") === "nl") }) },
  { method: "POST", path: "/v1/admin/copies-elsewhere/{id}", summary: "For the platform owner in person: closes one of those with { outcome: erased, none_found or kept_by_law, proof (where the answer is: a reference, a day, a document; shown to the person or the company), confirmed: true }. Refused with a name's trace in the proof (400 proof_names_someone: an e-mail address, an account or phone number). 404 when it is not open, or waits for the company's deletion.", need: "platform", run: async (c) => {
    requireAdminPerson(c);
    const b = await body(c, z.object({ outcome: z.enum(OUTCOMES), proof: z.string().trim().min(5).max(300).regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u, "plain text on one line"), confirmed: z.literal(true) }).strict(), 2_000);
    if (namesSomeone(b.proof)) return json(400, { error: "the proof is read by others: say where the answer is, without an e-mail address, an account or a phone number", code: "proof_names_someone" });
    const by = `platform:${c.audit.admin ?? "legacy"}`, line = await closeCopy(c.env.sql, c.params[0]!, b, by, c.now);
    if (!line) return notFound("open request at another service");
    logEvent("info", "copy_elsewhere_closed", { id: c.params[0]!, outcome: b.outcome, by }, c.now);
    c.audit.detail = { copy: c.params[0]!, outcome: b.outcome };
    return json(200, { item: line });
  } },
  { method: "GET", path: "/v1/admin/leak-contacts", summary: "For the platform admin during an incident (docs/compliance/incident-response.md): whom to call at each company when its data may have leaked: { items: [{ id, slug, name, closed, contact: { name, email, phone, recorded_at } or null }] }, closed companies too until they are purged, never the demo or a trial. A named admin with a fresh passkey check; works under the platform freeze.", need: "platform", run: async (c) => json(200, { items: await leakContacts(c.env.sql) }) },
  { method: "POST", path: "/v1/admin/tenants/{id}/mail-route", summary: "For the platform owner: makes (or confirms) a company's mail address, <slug>@<MAIL_DOMAIN> routed to this Worker by a literal Cloudflare Email Routing rule; it is made when the company is made, and this asks again. Answers { mail: { address, routed, created } or { address, routed: false, why } }. It only adds a rule for this address; it never changes or deletes one.", need: "platform", run: async (c) => {
    const tenantId = c.params[0]!;
    if (!/^t_[A-Za-z0-9_-]{6,64}$/.test(tenantId) || isTryTenant(tenantId) || isDemoTenant(tenantId)) return notFound("company");
    const tenant = await c.env.sql.first<{ slug: string; closed_at: string | null }>("SELECT slug, closed_at FROM tenants WHERE id = ?", [tenantId]);
    if (!tenant || tenant.closed_at) return notFound("company");
    if (!c.env.mailDomain || !c.env.outbound) return err(409, "this cloud takes no mail (MAIL_DOMAIN)");
    const mail = await routeMailFor(c.env.outbound, c.env.mailRoute, tenant.slug);
    logEvent(mail.routed ? "info" : "warn", mail.routed ? "mail_route_made" : "mail_route_not_made", { tenant: tenantId, ...(mail.routed ? { created: mail.created } : { why: mail.why }) }, c.now);
    return json(200, { mail });
  } },
  { method: "POST", path: "/v1/admin/tenants/{id}/pilot/window", summary: "For the platform owner, after a pilot company asked to go on: extends its window (a pilot runs 30 days and 100 of its own invoices, then stays readable with nothing new taken in, released or paid): { days (0 to 365: added from now, or from its end if that is later), invoices (0 to 10,000: added to its limit; the invoices a month go up to that limit too, also when they were set lower on purpose), reason (3 letters or more, kept in the company's log and the platform's; 400 reason_required without one) }. Answers { window, invoice_quota }; every owner of the company is told. 404 for a company that is not a pilot.", need: "platform", run: async (c) => {
    const b = await body(c, z.object({ days: z.number().int().min(0).max(365), invoices: z.number().int().min(0).max(10_000), reason: z.string().trim().min(3).max(300).optional() }).strict(), 2_000);
    const tenantId = c.params[0]!;
    if (!/^t_[A-Za-z0-9_-]{6,64}$/.test(tenantId) || isTryTenant(tenantId) || isDemoTenant(tenantId)) return notFound("company");
    const tenant = await c.env.sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [tenantId]);
    const mode = await companyMode(c.env.sql, tenantId);
    if (!tenant || tenant.closed_at || !mode?.pilot) return notFound("company");
    if (!b.reason) throw new PilotRefused(400, "reason_required", "more days or invoices for a pilot need a reason (3 letters or more); nothing was changed");
    // Two sides want it already when the company itself asked to go on and nobody answered yet (./pilotNext.ts).
    const asked = await new TenantDb(c.env.sql, tenantId).count("pilot_next", { kind: "go_on", handled_at: null }) > 0;
    // Only looked at (open: false): asking for more time never starts a pilot's days.
    const last = (await pilotWindow(c.env.sql, tenantId, c.now, { open: false }))?.extended_at ?? null;
    const waits = asked && !c.waited ? null : await actWaits(c, tenantId, "POST /v1/admin/tenants/{id}/pilot/window", "pilot_longer", b, b.reason, { extended_at: last }, { more_days: b.days, more_invoices: b.invoices });
    if (waits) return waits;
    const by = `platform:${c.audit.admin ?? "legacy"}`;
    // 24 Dec 2026: more invoices need room in the month too, or the 101st is still refused. Raised first: if the extension
    // then fails, the window's own limit still stops every extra one. Only this number goes up; the money caps stay.
    let quota = mode.invoice_quota;
    if (b.invoices > 0 && quota !== null) {
      quota = Math.max(quota, (await pilotWindow(c.env.sql, tenantId, c.now))!.invoice_limit + b.invoices);
      if (quota !== mode.invoice_quota) await setCompanyMode(c.env.sql, tenantId, { sandbox: mode.sandbox, pilot: mode.pilot, invoice_quota: quota }, by, c.now);
    }
    const window = await extendPilotWindow(c.env.sql, tenantId, b, by, c.now);
    c.audit.detail = { ...(c.audit.detail ?? {}), company: tenantId, days_added: b.days, invoices_added: b.invoices, invoice_quota: quota, change_reason: b.reason };
    await tellEveryOwner(c.env, tenantId, { kind: "pilot.settings_changed", actor: by, hook: "pilot.settings_changed",
      detail: { pilot_ends: window.ends_at.slice(0, 10), invoice_limit: String(window.invoice_limit), invoice_quota: quota === null ? "none" : String(quota), days_added: String(b.days), invoices_added: String(b.invoices), reason: b.reason } }, c.now);
    return json(200, { window, invoice_quota: quota });
  } },

  { method: "POST", path: "/v1/admin/tenants/{id}/recovery", summary: "An owner lost their passkey. The first of two platform admins, after checking out of band who asks: { owner_id, check } (check: video_call, in_person or phone_callback). Answers 202 with the request (a day long, one open per owner); no key is issued until a second, different named admin key approves it. The legacy admin token takes no part. The company's webhook and security events record it.", need: "platform", run: async (c) => {
    const b = await body(c, z.object({ owner_id: z.string().min(1).max(80), check: z.enum(RECOVERY_CHECKS) }).strict());
    const by = namedAdmin(c.audit.admin);
    const tenantId = c.params[0]!;
    if (!/^t_[A-Za-z0-9_-]{6,64}$/.test(tenantId)) return notFound("company");
    const tenant = await c.env.sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [tenantId]);
    if (!tenant || tenant.closed_at) return notFound("company");
    const t = new TenantDb(c.env.sql, tenantId);
    const owner = await t.one<{ role: Role; erased_at: string | null }>("users", { id: b.owner_id });
    if (!owner || owner.erased_at || owner.role !== "owner") return err(409, "a recovery is for an existing owner of this company");
    const r = await requestRecovery(c.env.sql, { tenantId, ownerId: b.owner_id, check: b.check, by, now: c.now });
    // Every owner hears of it, the owner being recovered and the others (./ownerNotice.ts).
    await tellEveryOwner(c.env, tenantId, { kind: "recovery.requested", actor: `platform:${by}`, hook: "security.recovery_requested",
      detail: { owner: b.owner_id, request: r.id, check: b.check, requested_by: by, expires_at: r.expires_at } }, c.now);
    return json(202, { request_id: r.id, status: "awaiting_second_admin", owner_id: b.owner_id, check: b.check, requested_by: by, expires_at: r.expires_at, note: "no recovery key yet: a second, different platform admin approves with POST /v1/admin/tenants/{id}/recovery/{request}/approve" });
  } },
  { method: "GET", path: "/v1/admin/tenants/{id}/books", summary: "A company's books in the read model beside its engine's own ledger: { plan } says how many rows the engine did not write, on the chains and among the suppliers, invoices, payments and transactions, which rows of its own differ, and plan_sha256, what a repair is asked with (null: nothing to repair). 409 with a code when no repair may be made (runner_books, engine_behind, no_key_pushed). engine_head unknown: it was never noted how far the engine had come, so a repair also needs engine_not_restored. Reads only.", need: "platform", run: async (c) => {
    const { engine } = await booksEngine(c);
    const r = await engine.booksPlan();
    return r.ok ? json(200, { plan: r.plan }) : json(409, { error: r.reason, code: r.code });
  } },
  { method: "POST", path: "/v1/admin/tenants/{id}/books/repair", summary: "Put a company's books in the read model back to its engine's ledger, after a sync key wrote into them: { reason, plan_sha256, engine_not_restored? } from GET /v1/admin/tenants/{id}/books. A named platform admin with a fresh passkey step-up (x-purser-admin-step-up), in every deployment; never an owner, a sync key or an agent. Rows the engine did not write are set aside, never deleted; its own stay; a runner's books are refused; an engine restored to an older copy is refused, and one of which that cannot be known needs engine_not_restored: true (409 origin_unknown); the same plan a second time is refused (409); at most 200 rows a call, `left` says how many remain. It pays, signs and approves nothing. Every owner is told, with the reason.", need: "platform", run: async (c) => {
    const b = await body(c, z.object({ reason: z.string().trim().min(3).max(300), plan_sha256: z.string().regex(/^[0-9a-f]{64}$/), engine_not_restored: z.literal(true).optional() }).strict(), 2_000);
    const by = `platform:${c.audit.admin ?? "admin"}`, tenantId = c.params[0]!;
    const { engine } = await booksEngine(c);
    const r = await engine.booksRepair({ by, reason: b.reason, plan_sha256: b.plan_sha256, engine_not_restored: b.engine_not_restored });
    if (!r.ok) return json(409, { error: r.reason, code: r.code });
    c.audit.detail = { ...(c.audit.detail ?? {}), company: tenantId, repair: r.repair_id, taken_out: r.taken_out, put_right: r.put_right, left: r.left, engine_head: r.plan.engine_head, change_reason: b.reason };
    await tellEveryOwner(c.env, tenantId, { kind: "books.repaired", actor: by, hook: "books.repaired",
      detail: { repair: r.repair_id, reason: b.reason, rows_taken_out: String(r.taken_out), rows_put_right: String(r.put_right), books_up_to_date: r.fed && r.left === 0 ? "yes" : "not yet", ...(r.plan.engine_head === "unknown" ? { stated_by_purser: "the engine was not restored to an older copy" } : {}) } }, c.now);
    return json(200, { repair_id: r.repair_id, plan: r.plan, taken_out: r.taken_out, put_right: r.put_right, left: r.left, fed: r.fed, error: r.error });
  } },
  { method: "GET", path: "/v1/admin/tenants/{id}/gateway-record", summary: "The newest checkpoint of this company's signed record that the bank gateway has seen: { kept }, its number, or null. A payment that shows an older record, or another one, is refused there.", need: "platform", run: async (c) => {
    if (!(await c.env.sql.first("SELECT 1 FROM tenants WHERE id = ?", [c.params[0]!]))) return json(404, { error: "no such company" });
    let kept: number | null | undefined;
    try { kept = await c.env.awxGateway?.record?.(c.params[0]!); } catch { kept = undefined; }
    return kept === undefined ? json(503, { error: "the bank gateway did not answer", code: "gateway_unreachable" }) : json(200, { kept });
  } },
  { method: "POST", path: "/v1/admin/tenants/{id}/gateway-record", summary: "After a real restore of a company's data: accept its record as it stands now at the bank gateway, so payments go on from there: { kept, reason }, kept as GET answers it. A named platform admin with a fresh passkey step-up (x-purser-admin-step-up), in every deployment. The gateway writes it down, every owner is told with the reason; it pays, signs and approves nothing. 409 when the gateway keeps another number by now. Where admins are named it waits (202): a second named admin starts it at once, or it starts after a day; every owner and CFO is told and can stop it.", need: "platform", run: async (c) => {
    const b = await body(c, z.object({ kept: z.number().int().min(1), reason: z.string().trim().min(10).max(300) }).strict(), 2_000);
    if (!(await c.env.sql.first("SELECT 1 FROM tenants WHERE id = ?", [c.params[0]!]))) return json(404, { error: "no such company" });
    // It loosens: the gateway takes an older record than the one it saw. So no admin does it alone (./platformActs.ts).
    const seen = await c.env.awxGateway?.record?.(c.params[0]!).catch(() => undefined);
    if (seen === undefined) return json(503, { error: "the bank gateway did not answer: nothing was accepted", code: "gateway_unreachable" });
    if (seen !== b.kept) return json(409, { error: seen === null ? "the gateway has seen no record of this company: there is nothing to accept" : `the gateway has seen checkpoint ${seen} of this company, not ${b.kept}: look again before you accept`, code: "gateway_record" });
    const waits = await actWaits(c, c.params[0]!, "POST /v1/admin/tenants/{id}/gateway-record", "payments_go_on", b, b.reason, { kept: seen });
    if (waits) return waits;
    const r = await acceptGatewayRecord(c.env, { tenantId: c.params[0]!, by: `platform:${c.audit.admin ?? "admin"}`, reason: b.reason, kept: b.kept }, c.now);
    if (!r.ok) return json(r.status, { error: r.error, code: r.code });
    c.audit.detail = { ...(c.audit.detail ?? {}), company: c.params[0]!, gateway_record_accepted_at: b.kept, change_reason: b.reason };
    return json(200, { accepted: true, kept: r.kept });
  } },
  { method: "POST", path: "/v1/admin/tenants/{id}/recovery/{request}/approve", summary: "The second platform admin approves an owner's recovery request: a named admin key other than the one that asked, while the request is open. Only then is the one-time recovery key issued for that owner, good for one day and one passkey enrolment of that owner; redeemed, the owner's old passkeys, sessions and approval keys end (what those approval keys approved that has not run goes back for a new signature), and a new approval key they enrol cools off before it approves. One open recovery per company; the company's webhook and security events record both admins.", need: "platform", run: async (c) => {
    const by = namedAdmin(c.audit.admin);
    const tenantId = c.params[0]!;
    if (!/^t_[A-Za-z0-9_-]{6,64}$/.test(tenantId)) return notFound("company");
    const tenant = await c.env.sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [tenantId]);
    if (!tenant || tenant.closed_at) return notFound("company");
    const req = await approveRecovery(c.env.sql, { tenantId, id: c.params[1]!, by, now: c.now });
    const t = new TenantDb(c.env.sql, tenantId);
    const owner = await t.one<{ role: Role; erased_at: string | null }>("users", { id: req.owner_id });
    if (!owner || owner.erased_at || owner.role !== "owner") { await req.release(); return err(409, "a recovery is for an existing owner of this company"); }
    const iso = c.now.toISOString();
    let key: { id: string; key: string; expires_at: string };
    try {
      // Checked when it commits: no other recovery key of the company is open (two at once could not be told apart).
      key = await firstApiKey(t, { name: "owner recovery (one passkey enrolment)", scopes: ["read", "admin"], createdBy: "platform", createdByUser: req.owner_id,
        expiresInDays: RECOVERY_KEY_DAYS, purpose: "recovery", before: [t.noOpenRecoveryGuard(iso)], now: c.now });
    } catch (e) {
      await req.release();
      if (e instanceof WriteConflict) return err(409, "a recovery is already open for this company; let it expire or revoke it first");
      throw e;
    }
    await req.issued(key.id);
    await tellEveryOwner(c.env, tenantId, { kind: "recovery.issued", actor: `platform:${by}`, hook: "security.recovery_issued",
      detail: { owner: req.owner_id, recovery_key: key.id, request: c.params[1]!, check: req.check, requested_by: req.requested_by, approved_by: by, expires_at: key.expires_at } }, c.now);
    return json(201, { recovery_key: key.key, key_id: key.id, owner_id: req.owner_id, requested_by: req.requested_by, approved_by: by, expires_at: key.expires_at, note: "shown once; good for one day and one passkey enrolment of this owner; give it to the owner over the channel that was checked" });
  } },

  // 2 Dec (approver continuity, docs/security/approver-continuity.md): a recovery is stopped from inside the company, by an
  // owner (the owner being recovered too: they are best placed to see a recovery they did not ask for) or an approver whose
  // own key is past its cooling-off (./continuity.ts vetoRefusal), with a fresh passkey assertion.
  { method: "GET", path: "/v1/recovery", summary: "The company's owner recoveries that can still be stopped: each request waiting for its second platform admin (awaiting_second_admin) or approved with its one-day recovery key not redeemed yet (issued_not_redeemed); who asked, how the owner was checked, until when. An owner, or an approver whose own approval key is past its cooling-off; never a key.", need: "read", run: async (c) => {
    await mayStopRecovery(c);
    return json(200, { items: await companyRecoveries(c.env.sql, c.caller!.tenantId, c.now) });
  } },
  { method: "POST", path: "/v1/recovery/{request}/cancel", summary: "Cancel an owner recovery from inside the company, after a fresh passkey assertion (x-purser-step-up): a request still waiting for its second admin can no longer be approved; an issued recovery key not redeemed yet is revoked, with any invite it started. An owner, or an approver whose own approval key is past its cooling-off; never a key. Every owner and the webhook are told. Answers { cancelled, owner_id, was, recovery_key_revoked }; 409 when it can no longer be stopped here (expired, cancelled or redeemed: a recovered approval key cools off, and POST /v1/engine/passkeys/{credential}/revoke stops it).", need: "read", run: async (c) => {
    await mayStopRecovery(c);
    if (!(await freshPasskey(c.env.sessionSecret, c.req, c.caller!, c.now, { signIn: false }))) throw new StepUpRequired();
    const r = await cancelRecovery(c.env.sql, { tenantId: c.caller!.tenantId, id: c.params[0]!, by: c.caller!.user!, now: c.now });
    await tellOwners(c, "recovery.cancelled", { request: c.params[0]!, owner: r.owner_id, was: r.was, recovery_key_revoked: r.recovery_key_revoked ? "yes" : "no" });
    return json(200, { cancelled: c.params[0]!, owner_id: r.owner_id, was: r.was, recovery_key_revoked: r.recovery_key_revoked });
  } },

  { method: "POST", path: "/v1/auth/challenge", summary: "Start a passkey sign-in: a one-time challenge for the company { tenant }, or {} to let the passkey itself say which company it is for.", need: "public", run: async (c) => {
    const b = await body(c, z.object({ tenant: SLUG.optional() }).strict());
    if (b.tenant === undefined) return json(200, await newChallenge(c.env.sql, ANY_COMPANY, c.now, "sign-in", c.env.sessionSecret));
    const t = await c.env.sql.first<{ id: string; closed_at: string | null }>("SELECT id, closed_at FROM tenants WHERE slug = ?", [b.tenant]);
    // No such company, or a closed one: the same answer as a company's, a challenge stored nowhere that no sign-in can
    // take (./auth.ts decoyChallenge), so a request or a few cannot tell which companies exist. Both are stateless since
    // 21 Dec (no row, no cap: a flood can neither lock a CFO out nor tell the two apart); a small timing difference stays.
    if (!t || t.closed_at) return json(200, await decoyChallenge(c.env.sql, c.now, c.env.sessionSecret));
    return json(200, await newChallenge(c.env.sql, t.id, c.now, "sign-in", c.env.sessionSecret));
  } },
  { method: "POST", path: "/v1/auth/login", summary: "Finish a passkey sign-in; returns a session token that lasts 15 minutes idle for an owner or CFO and 30 for an accountant, viewer or clerk (expires_in), each request moving its end on, and 8 hours at most (absolute_expires_in). Every answer to a request with it says the seconds left in x-purser-session-left.", need: "public", run: async (c) => {
    const b = await body(c, z.object({ tenant: SLUG.optional(), challenge_id: z.string().max(80), credential_id: z.string().max(400),
      assertion: z.object({ authenticatorData: z.string().max(4000), clientDataJSON: z.string().max(8000), signature: z.string().max(400) }).strict() }).strict());
    // No company named: the one the passkey was made for, if it is one (./auth.ts companyOfPasskey).
    const mine = b.tenant === undefined ? await companyOfPasskey(c.env.sql, b.credential_id) : null;
    const t = await c.env.sql.first<{ id: string; slug: string; closed_at: string | null }>(`SELECT id, slug, closed_at FROM tenants WHERE ${b.tenant === undefined ? "id" : "slug"} = ?`, [b.tenant ?? mine ?? ""]);
    c.audit.detail = { credential_id: b.credential_id.slice(0, 12) };
    // Every failed sign-in answers the same 401 and words (./auth.ts SIGN_IN_FAILED), a company that does not exist too;
    // why it failed is kept for the security log (its detail's cause), never told to the caller.
    if (!t || t.closed_at) {
      c.audit.detail = { ...c.audit.detail, cause: "no such company" };
      return await decoyLogin(c.env.sql, b.challenge_id, c.now);
    }
    c.audit.tenant = t.id;
    let s: Awaited<ReturnType<typeof passkeyLogin>>;
    try {
      s = await passkeyLogin(c.env.sql, { tenantId: t.id, ...(b.tenant === undefined ? { challengeOf: ANY_COMPANY } : {}), challengeId: b.challenge_id, credentialId: b.credential_id, assertion: b.assertion, rpId: c.env.rpId, origin: c.env.origin, secret: c.env.sessionSecret, now: c.now,
        client: { userAgent: c.req.headers.get("user-agent"), ip: c.req.headers.get("cf-connecting-ip") } });
    } catch (e) {
      if (e instanceof AuthError && e.status === 401) {
        c.audit.detail = { ...c.audit.detail, cause: e.message };
        throw new AuthError(401, SIGN_IN_FAILED);
      }
      throw e;
    }
    c.audit.actor = s.user_id;
    // expires_in: how long the session lasts idle (by role: ./auth.ts SESSION_IDLE_MS); each request moves it on, up to
    // absolute_expires_in after this sign-in. The answer of every later request says what is left (x-purser-session-left).
    return json(200, { session: s.token, role: s.role, user_id: s.user_id, tenant: t.slug, expires_in: s.idle_ms / 1000, absolute_expires_in: s.absolute_ms / 1000 });
  } },
  { method: "POST", path: "/v1/auth/enrol", summary: "Enrol a person's passkey with the single-use enrolment an owner started: the new passkey signs the enrolment's secret.", need: "public", run: async (c) => {
    const b = await body(c, z.object({ tenant: SLUG, enrolment_id: z.string().max(80), token: z.string().min(40).max(80), credential_id: z.string().min(8).max(400),
      /** The new key, as the browser reads it out. Left out with `first`: the registration holds it, and Safari reads none out of one with extension data. */
      x: z.string().min(40).max(50).optional(), y: z.string().min(40).max(50).optional(),
      assertion: z.object({ authenticatorData: z.string().max(4000), clientDataJSON: z.string().max(8000), signature: z.string().max(400) }).strict().optional(),
      /** Instead of the assertion, a sandbox company's first owner only (./firstKey.ts): the registration, made for the challenge the invite gave. */
      first: z.object({ challenge: z.string().min(20).max(200), code: z.string().min(4).max(80), proof: z.string().length(64), registration: z.record(z.string(), z.unknown()) }).strict().optional(),
      // ASVS V8.3.3: the person's own opt-in to the privacy notice, by its version (./privacy.ts PRIVACY_NOTICE).
      privacy_notice: z.string().max(40).optional(),
      /** Sign the person in with this same proof (./auth.ts enrolledSession); never for an owner's recovery. */ session: z.literal(true).optional() }).strict());
    if (b.privacy_notice !== PRIVACY_NOTICE.version) return err(400, `accept the privacy notice first (${PRIVACY_NOTICE.path}, version ${PRIVACY_NOTICE.version}): send privacy_notice "${PRIVACY_NOTICE.version}" with the enrolment`);
    // Before the company is looked up, so the answer says nothing of whether there is one.
    if (!b.first === !b.assertion) return err(400, "send the new passkey's assertion, or its first registration: one of the two");
    if (b.assertion && (!b.x || !b.y)) return err(400, "send the new passkey's x and y with its assertion");
    const t = await c.env.sql.first<{ id: string; closed_at: string | null }>("SELECT id, closed_at FROM tenants WHERE slug = ?", [b.tenant]);
    c.audit.detail = { enrolment_id: b.enrolment_id.slice(0, 20), credential_id: b.credential_id.slice(0, 12) };
    // No such company, or a closed one: the answer of an unknown enrolment (./auth.ts decoyEnrol), never "no company".
    if (!t || t.closed_at) {
      c.audit.detail = { ...c.audit.detail, cause: "no such company" };
      return await decoyEnrol(c.env.sql, b.enrolment_id);
    }
    c.audit.tenant = t.id;
    const first = b.first ? await firstKeyOf(c.env, { tenantId: t.id, enrolmentId: b.enrolment_id, challenge: b.first.challenge, proof: b.first.proof, registration: b.first.registration }) : null;
    // The key is the one in the bytes the device made: what the body says beside them, if anything, has to be the same.
    if (first && (!first.ok || first.id !== b.credential_id || (b.x ?? first.x) !== first.x || (b.y ?? first.y) !== first.y)) {
      // Why is for the company's log; the answer is the one an unknown company gets, so it tells no stranger which companies there are, or of what kind.
      c.audit.detail = { ...c.audit.detail, cause: `first passkey: ${first.ok ? "another key than its registration" : first.why}`.slice(0, 160) };
      return await decoyEnrol(c.env.sql, b.enrolment_id);
    }
    const r = await enrolPasskey(c.env.sql, { tenantId: t.id, enrolmentId: b.enrolment_id, token: b.token, credentialId: b.credential_id, ...(first?.ok ? { x: first.x, y: first.y } : { x: b.x!, y: b.y! }), ...(first?.ok ? { registered: { counter: first.counter } } : { assertion: b.assertion! }), rpId: c.env.rpId, origin: c.env.origin, now: c.now });
    c.audit.actor = r.user_id;
    // The same key approves payments too: the engine checks the registration itself, against its own window. Without it the person is in all the same.
    if (b.first) {
      const name = (await new TenantDb(c.env.sql, t.id).one<{ display_name: string }>("users", { id: r.user_id }))?.display_name ?? "Owner";
      const key = await alsoApproves(c.env, { tenantId: t.id, userId: r.user_id, name, code: b.first.code, registration: b.first.registration, coolingOffMs: coolingOffMs(c.env, t.id), now: c.now });
      if (key) await tellEveryOwner(c.env, t.id, { kind: "approval_key.added", actor: r.user_id, hook: "security.approval_key_added", detail: { person: r.user_id, how: key.how, cooling_until: key.cooling_until, credential: key.credential_id.slice(0, 12), also: "signs in" } }, c.now);
    }
    // The person's acceptance of the privacy notice, kept with the company's security events (ASVS V8.3.3).
    const td = new TenantDb(c.env.sql, t.id);
    await td.apply([td.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: c.now.toISOString(), kind: "privacy.accepted", actor: r.user_id, detail_json: JSON.stringify({ notice: PRIVACY_NOTICE.path, version: PRIVACY_NOTICE.version }) })]);
    // The recovery.completed event is written with the enrolment itself (./auth.ts); every owner is told of it here.
    if (!r.recovery) {
      if (!b.session) return json(201, r);
      const s = await enrolledSession(c.env.sql, c.env.sessionSecret, { tenantId: t.id, userId: r.user_id, now: c.now, client: { userAgent: c.req.headers.get("user-agent"), ip: c.req.headers.get("cf-connecting-ip") } });
      return json(201, { ...r, session: s.token, role: s.role, tenant: b.tenant, expires_in: s.idle_ms / 1000, absolute_expires_in: s.absolute_ms / 1000 });
    }
    await tellEveryOwner(c.env, t.id, { kind: "recovery.completed", actor: r.user_id, hook: "security.recovery_completed", detail: { owner: r.user_id, ...(r.accounts_unlinked ? { sign_in_accounts_unlinked: r.accounts_unlinked.join(" ") } : {}) }, event: false }, c.now);
    // P08-030: the lost owner's approval keys live in the engine, not with the sign-in passkeys this enrolment ended: the
    // lost phone could still sign a payment. Every approval key of the owner from before the recovery is revoked (the
    // recovered owner has none yet: one is enrolled after sign-in, and cools off), and what they approved that has not run
    // goes back for a new signature, recorded in the engine as a recovery's revocation. If the engine cannot be reached
    // the recovery still stands; approval_key.revoke_pending is recorded with the recovery's time, every owner is told,
    // and the cloud's cron retries it until it lands (./recovery.ts retryRecoveryRevocations), revoking only keys from
    // before the recovery.
    if (!c.env.engine) return json(201, r);
    const recoveredAt = c.now.toISOString();
    try {
      const gone = await c.env.engine(t.id).forgetPasskey(r.user_id, { why: "recovery", enrolledBefore: recoveredAt });
      await tellEveryOwner(c.env, t.id, { kind: "approval_key.removed", actor: r.user_id, hook: "security.approval_key_removed", detail: { person: r.user_id, reason: "owner recovery", revoked: String(gone.revoked), ...(gone.security_keys ? { security_keys: String(gone.security_keys) } : {}), recovered_at: recoveredAt } }, c.now);
      if (gone.voided?.length) await tellEveryOwner(c.env, t.id, { kind: "approval.voided", actor: r.user_id, hook: "security.approval_voided", detail: { person: r.user_id, reason: "owner recovery", proposals: gone.voided.join(" ") } }, c.now);
      return json(201, { ...r, approval_keys_revoked: gone.revoked });
    } catch (e) {
      logEvent("error", "recovery_engine_failed", { error: e instanceof Error ? e.message : String(e) }, c.now);
      await tellEveryOwner(c.env, t.id, { kind: "approval_key.revoke_pending", actor: r.user_id, hook: "security.approval_key_revoke_pending", detail: { person: r.user_id, reason: "owner recovery", recovered_at: recoveredAt, note: "the engine could not be reached; Purser tries again every five minutes" } }, c.now);
      return json(201, { ...r, approval_keys_revoked: null, note: "the owner's old approval keys could not be revoked yet: Purser tries again every five minutes and tells every owner once they are" });
    }
  } },
  { method: "POST", path: "/v1/auth/starter", summary: "Look around a sandbox company with its starter key (a pilot key), before any passkey is made: a session that reads and makes practice invoices (POST /v1/sandbox/generate), and nothing else; anything more answers 403 passkey_required. opened_before: when this company was last opened this way (null: never), so a person is told that somebody else has the link too. It ends when the first passkey is made or the key stops. 403 not_sandbox for any other company.", need: "read", run: async (c) => {
    if (c.caller!.kind !== "key" || c.caller!.purpose !== "first-owner") return err(403, "only a new company's starter key opens a look around");
    await requireSandbox(c.env.sql, c.caller!.tenantId);
    // 27 Dec 2026: nobody is in before they accepted the terms and saw the privacy statement (Art. 6:234 BW; GDPR Art. 13).
    const b = await body(c, z.object({ terms: z.string().max(20).optional(), privacy_notice: z.string().max(40).optional() }).strict(), 500);
    if (b.terms !== PILOT_TERMS.version || b.privacy_notice !== PRIVACY_NOTICE.version) return json(400, { error: `accept the terms (version ${PILOT_TERMS.version}) and the privacy statement (version ${PRIVACY_NOTICE.version}) first: send { "terms": "${PILOT_TERMS.version}", "privacy_notice": "${PRIVACY_NOTICE.version}" }`, code: "terms_required" });
    // Each opening leaves a session and what was accepted on record: enough for a person who loses their page, not for a loop.
    if (!(await withinRate(c.env.sql, `starter:${c.caller!.principal}`, c.now, { windowSec: 3600, max: STARTER_OPENS_PER_HOUR }))) return err(429, `this link was opened ${STARTER_OPENS_PER_HOUR} times within an hour: try again in an hour`);
    // The link is one person's: whoever comes after it was opened is told so, and can say that it was not them.
    const before = (await c.env.sql.first<{ at: string | null }>("SELECT MAX(at) AS at FROM security_events WHERE tenant_id = ? AND kind = 'starter_key.opened'", [c.caller!.tenantId]))?.at ?? null;
    const s = await starterSession(c.env.sql, c.env.sessionSecret, c.caller!, c.now, { userAgent: c.req.headers.get("user-agent"), ip: c.req.headers.get("cf-connecting-ip") });
    const td = db(c), slug = (await c.env.sql.first<{ slug: string }>("SELECT slug FROM tenants WHERE id = ?", [c.caller!.tenantId]))?.slug ?? "";
    const said = (kind: string, detail: object) => td.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: c.now.toISOString(), kind, actor: s.user_id, detail_json: JSON.stringify(detail) });
    await td.apply([said("starter_key.opened", { key: c.caller!.principal }), said("terms.accepted", PILOT_TERMS), said("privacy.accepted", { notice: PRIVACY_NOTICE.path, version: PRIVACY_NOTICE.version })]);
    return json(201, { session: s.token, role: s.role, tenant: slug, expires_in: s.idle_ms / 1000, absolute_expires_in: s.absolute_ms / 1000, opened_before: before });
  } },
  { method: "POST", path: "/v1/auth/invite", summary: "What an invite is for, from its secret: the company's address and name and the person; nothing is used up.", need: "public", run: async (c) => {
    const b = await body(c, z.object({ enrolment_id: z.string().max(80), token: z.string().min(40).max(80) }).strict());
    return json(200, await inviteInfo(c.env.sql, { enrolmentId: b.enrolment_id, token: b.token, now: c.now }));
  } },
  { method: "POST", path: "/v1/auth/guest", summary: "Try as guest: a read-only session (viewer, 15 minutes) for the demo company, made from demo data (no real money, no real company); no passkey, no e-mail.", need: "public", run: async (c) => {
    return json(200, await guestSession(c.env.sql, c.env.blobs, c.env.sessionSecret, c.now));
  } },
  { method: "GET", path: "/v1/auth/oidc", summary: "Which sign-in providers this cloud offers besides the passkey (google, microsoft, github, apple), for the sign-in page. A person links one to their own membership first, with an owner's invite or in Settings while signed in with the passkey; a sign-in with it reads only, and their passkey raises it (POST /v1/auth/step-up).", need: "public", run: async (c) =>
    json(200, { providers: idpsOffered(c.env.oidc), read_only: true, note: "Signing in with Google, Microsoft, GitHub or Apple reads only. Settings and approving money need your passkey." }) },
  { method: "POST", path: "/v1/auth/oidc/{provider}/start", summary: "Start signing in with a linked account: { tenant }, or {} to let the account say which company. Or accept an invite with an account: { invite: { enrolment_id, token }, privacy_notice, replace }, which links it to the person the invite is for. Answers the provider's URL (state, nonce, PKCE where documented) and a browser secret the page keeps until it finishes.", need: "public", run: async (c) => {
    const b = await body(c, z.union([z.object({ tenant: SLUG.optional() }).strict(), z.object({ invite: z.object({ enrolment_id: z.string().max(80), token: z.string().min(40).max(80) }).strict(), privacy_notice: z.string().max(40).optional(), replace: z.literal(true).optional() }).strict()]), 1_000);
    const start = { provider: idpOf(c), origin: c.env.origin, now: c.now };
    if ("invite" in b) {
      if (b.privacy_notice !== PRIVACY_NOTICE.version) return err(400, `accept the privacy notice first (${PRIVACY_NOTICE.path}, version ${PRIVACY_NOTICE.version}): send privacy_notice "${PRIVACY_NOTICE.version}" with the invite`);
      const i = await openInvite(c.env.sql, { enrolmentId: b.invite.enrolment_id, token: b.invite.token, now: c.now });
      if (i.recovery) throw new AuthError(403, "this link restores an owner's passkey: make the passkey with it, no other sign-in can take its place");
      c.audit.tenant = i.tenantId;
      // A person who linked an account of this provider before: the new one takes its place only when they say so.
      if (!b.replace && (await new TenantDb(c.env.sql, i.tenantId).one("identity_links", { user_id: i.userId, provider: start.provider }))) return json(409, { error: `you already linked a ${start.provider} account; accepting with one again replaces it, and the old one stops signing you in. Confirm with replace: true`, code: "replaces_link" });
      return json(200, await startOidc(c.env.sql, c.env.oidc, { ...start, purpose: "invite", replaces: b.replace === true, tenantId: i.tenantId, userId: i.userId, enrolmentId: b.invite.enrolment_id }));
    }
    if (b.tenant === undefined) return json(200, await startSignIn(c.env.oidc, { ...start, secret: c.env.sessionSecret, tenantId: "" }));
    const t = await c.env.sql.first<{ id: string; closed_at: string | null }>("SELECT id, closed_at FROM tenants WHERE slug = ?", [b.tenant]);
    // No such company, a closed one or the demo: the same answer as a company's, a state that can never finish
    // (./oidc.ts NO_SUCH_COMPANY).
    const tenantId = !t || t.closed_at || isDemoTenant(t.id) ? NO_SUCH_COMPANY : t.id;
    return json(200, await startSignIn(c.env.oidc, { ...start, secret: c.env.sessionSecret, tenantId }));
  } },
  { method: "GET", path: "/v1/auth/oidc/{provider}/callback", summary: "Where Google, Microsoft or GitHub sends the browser back: forwards the code and state to the console (in the address's fragment, which no server sees), where the page that started it finishes. Stores nothing.", need: "public", run: async (c) =>
    oidcBack(c, idpOf(c), c.url.searchParams) },
  { method: "POST", path: "/v1/auth/oidc/apple/callback", summary: "Where Apple posts the browser back (response_mode form_post): forwards the code and state to the console's fragment, as the GET callback does. Stores nothing; the ID token Apple posts along is not used (the code is exchanged and its token checked).", need: "public", run: async (c) => {
    idpOf(c, "apple");
    const text = await readCapped(c.req, 16_000);
    return oidcBack(c, "apple", new URLSearchParams(text), 303);
  } },
  { method: "POST", path: "/v1/auth/oidc/{provider}/finish", summary: "Finish signing in with a linked account, or accepting an invite with one: { code, state, browser_secret }. Answers a read-only session (read_only: true) for the person the account is linked to; after an invite also passkey: a one-time enrolment for the person's own passkey (POST /v1/auth/enrol). 401 not_linked when it is linked to no one; 409 choose_company, with the person's own companies, when it is linked in several and the start named none. Each refusal carries a code.", need: "public", run: async (c) => {
    const b = await body(c, OidcFinish, 4_000);
    const r = await finishVisitor(c.env.sql, c.env.oidc, { provider: idpOf(c), code: b.code, state: b.state, browserSecret: b.browser_secret, secret: c.env.sessionSecret, origin: c.env.origin, privacyVersion: PRIVACY_NOTICE.version, now: c.now });
    c.audit.tenant = r.tenantId;
    c.audit.actor = r.userId;
    const s = await oidcSession(c.env.sql, c.env.sessionSecret, r.tenantId, r.userId, c.now, { userAgent: c.req.headers.get("user-agent"), ip: c.req.headers.get("cf-connecting-ip") });
    // Asked again now that the session exists: an account an owner took away, or a new invite, in between opens nothing.
    if (!(await new TenantDb(c.env.sql, r.tenantId).count("identity_links", { user_id: r.userId, provider: idpOf(c) }))) {
      await endSession(c.env.sql, r.tenantId, r.userId, s.session_id, c.now);
      throw new OidcRefused(401, "this account was unlinked meanwhile: sign in with your passkey, or ask an owner for a new invite", "not_linked");
    }
    if (r.passkey) await tellEveryOwner(c.env, r.tenantId, { kind: "identity.linked", actor: r.userId, hook: "security.identity_linked", detail: { person: r.userId, provider: idpOf(c), with: "an invite" }, event: false, person: r.userId }, c.now);
    const slug = await c.env.sql.first<{ slug: string }>("SELECT slug FROM tenants WHERE id = ?", [r.tenantId]);
    return json(200, { session: s.token, role: s.role, user_id: s.user_id, tenant: slug?.slug ?? null, expires_in: s.idle_ms / 1000, absolute_expires_in: s.absolute_ms / 1000, read_only: true, ...(r.passkey ? { passkey: r.passkey } : {}) });
  } },
  { method: "GET", path: "/v1/me/identities", summary: "The signed-in person's own linked sign-in accounts (Google, Microsoft, GitHub, Apple: provider, the verified e-mail or the account's name if the provider gave one, when linked) and which providers this cloud offers.", need: "read", run: async (c) => {
    personOnly(c);
    return json(200, await identitiesOf(c.env.sql, c.env.oidc, c.caller!.tenantId, c.caller!.user!));
  } },
  { method: "POST", path: "/v1/me/identities/{provider}/start", summary: "Link your own Google, Microsoft, GitHub or Apple account to your membership: signed in with your passkey, checked again in the last five minutes (step-up). Answers the provider's URL and a browser secret. The link then signs you in to read only.", need: "read", run: async (c) => {
    personOnly(c);
    if (c.caller!.via) throw new AuthError(403, "link an account while signed in with your passkey");
    if (!(await freshPasskey(c.env.sessionSecret, c.req, c.caller!, c.now))) throw new StepUpRequired();
    return json(200, await startOidc(c.env.sql, c.env.oidc, { provider: idpOf(c), purpose: "link", tenantId: c.caller!.tenantId, userId: c.caller!.user!, origin: c.env.origin, now: c.now }));
  } },
  { method: "POST", path: "/v1/me/identities/{provider}/finish", summary: "Finish linking: { code, state, browser_secret } from the page that started it, for the signed-in person who started it.", need: "read", run: async (c) => {
    personOnly(c);
    if (c.caller!.via) throw new AuthError(403, "link an account while signed in with your passkey");
    const b = await body(c, OidcFinish, 4_000);
    const linked = await finishLink(c.env.sql, c.env.oidc, { provider: idpOf(c), code: b.code, state: b.state, browserSecret: b.browser_secret, secret: c.env.sessionSecret, origin: c.env.origin, tenantId: c.caller!.tenantId, userId: c.caller!.user!, session: c.caller!.sessionId ?? null, now: c.now });
    // A new way to sign in is told as a passkey is: every owner, and the person themselves (ASVS V2.5.5).
    await tellEveryOwner(c.env, c.caller!.tenantId, { kind: "identity.linked", actor: c.caller!.user!, hook: "security.identity_linked", detail: { person: c.caller!.user!, provider: linked.provider }, event: false, person: c.caller!.user! }, c.now);
    return json(201, linked);
  } },
  { method: "DELETE", path: "/v1/me/identities/{provider}", summary: "Unlink your own Google, Microsoft, GitHub or Apple account: it signs you in no more, your other sessions end (the one asking goes on), and your open invites stop.", need: "read", run: async (c) => {
    personOnly(c);
    const p = c.params[0]!;
    if (!isIdp(p)) return notFound("such provider");
    return json(200, await unlink(c.env.sql, { tenantId: c.caller!.tenantId, userId: c.caller!.user!, provider: p, by: c.caller!, session: c.caller!.sessionId ?? null, now: c.now }));
  } },

  { method: "POST", path: "/v1/auth/step-up/start", summary: "Start a fresh passkey check for sensitive settings (a signed-in person only): a one-time challenge for five minutes.", need: "read", run: async (c) => {
    if (c.caller!.kind !== "session") return err(403, "a step-up is a signed-in person's passkey check; a key has none");
    // Someone who accepted their invite with a provider's account and has made no passkey yet: said at once, not after a
    // prompt no device can answer.
    if (c.caller!.via && !(await db(c).count("credentials", { user_id: c.caller!.user! }))) return json(409, { error: "you have no passkey here yet: make one with your invite, or ask an owner of your company for a new invite", code: "no_passkey" });
    return json(200, await newChallenge(c.env.sql, c.caller!.tenantId, c.now, "step-up", undefined, c.caller!.user!));
  } },
  { method: "POST", path: "/v1/auth/step-up", summary: "Finish the passkey check: { challenge_id, credential_id, assertion } signed with the signed-in person's own passkey. Answers a step-up token for five minutes, bound to this session; send it as x-purser-step-up on sensitive settings. Signed in with a linked Google, Microsoft, GitHub or Apple account, it also answers session: a passkey session in place of the read-only one, which ends; the step-up token is then bound to the new session.", need: "read", run: async (c) => {
    const b = await body(c, z.object({ challenge_id: z.string().max(80), credential_id: z.string().max(400),
      assertion: z.object({ authenticatorData: z.string().max(4000), clientDataJSON: z.string().max(8000), signature: z.string().max(400) }).strict() }).strict());
    await stepUpAssertion(c.env.sql, { caller: c.caller!, challengeId: b.challenge_id, credentialId: b.credential_id, assertion: b.assertion, rpId: c.env.rpId, origin: c.env.origin, now: c.now });
    const raised = c.caller!.via ? await raisedSession(c.env.sql, c.env.sessionSecret, c.caller!, c.now, { userAgent: c.req.headers.get("user-agent"), ip: c.req.headers.get("cf-connecting-ip") }) : null;
    const session = raised?.token ?? /^Bearer (\S+)$/.exec(c.req.headers.get("authorization") ?? "")?.[1] ?? "";
    const up = await stepUpToken(c.env.sessionSecret, session, c.caller!, c.now, b.credential_id);
    return json(200, { step_up: up.token, expires_at: up.expires_at, expires_in: STEP_UP_TTL_MS / 1000, header: STEP_UP_HEADER,
      ...(raised ? { session: raised.token, role: raised.role, session_expires_in: raised.idle_ms / 1000, absolute_expires_in: raised.absolute_ms / 1000 } : {}) });
  } },
  { method: "POST", path: "/v1/auth/logout", summary: "Sign out: every session of the signed-in person ends.", need: "read", run: async (c) => {
    if (c.caller!.kind !== "session") return err(400, "only a signed-in person signs out; revoke a key with DELETE /v1/keys/{id}");
    // The demo company's guests share one viewer: one guest signing out must not end the others' sessions.
    if (!isDemoTenant(c.caller!.tenantId)) await endSessions(c.env.sql, c.caller!.tenantId, c.caller!.principal);
    // The browser drops what it cached of this origin too (ASVS 5.0 V14.3.1); its storage the page empties itself.
    const out = json(200, { signed_out: true });
    out.headers.set("clear-site-data", '"cache"');
    return out;
  } },

  // The signed-in person's active sessions, to see and end one by one (./sessions.ts; ASVS V3.3.4).
  { method: "POST", path: "/v1/feedback", summary: "A pilot user's feedback (X-591-074): { text } of at most 2,000 characters, for this company; any signed-in person or key. Only the platform operator reads it; no other company. A question, and any note of a pilot company in its last week, after its end or once its invoices are used, also waits for an answer: the company is not closed before one (GET /v1/pilot/closing). At most 20 a day per person or key (429). { kind: enough, text: seen } is a sandbox company's own word that it has seen enough: kept once, and it stops nothing.", need: "read", run: async (c) => {
    // 18 Dec 2026 (the tester portal): what kind of note, and the console page it was sent from, filed in front of the text.
    const b = await body(c, z.object({ text: z.string().trim().min(1).max(2000), kind: z.enum([...FEEDBACK_KINDS, "answer", "count", "enough"]).optional(), page: z.string().regex(/^#\/[a-z0-9/_-]{0,60}$/i).optional() }).strict().refine((x) => x.kind !== "answer" || (ANSWERS as readonly string[]).includes(x.text), { message: "an answer is yes, maybe or no", path: ["text"] }).refine((x) => x.kind !== "count" || x.text === "on" || x.text === "off", { message: "count is on or off", path: ["text"] }).refine((x) => x.kind !== "enough" || x.text === "seen", { message: "enough is seen", path: ["text"] }), 4_000);
    const actor = c.caller!.principal;
    // "I have seen enough" (./endReport.ts): one note a company, ever, so it takes none of the day's notes and rings once.
    if (b.kind === "enough") {
      const first = await seenEnough(c.env.sql, c.caller!.tenantId, actor, c.now), tell = first ? operatorPing(c, "word that they have seen enough") : null;
      if (tell) { if (c.env.waitUntil) c.env.waitUntil(tell); else await tell; }
      return json(first ? 201 : 200, { received: true, id: ENOUGH_ID });
    }
    const since = new Date(c.now.getTime() - 86_400_000).toISOString();
    const n = await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM pilot_feedback WHERE tenant_id = ? AND by_actor = ? AND at > ?", [c.caller!.tenantId, actor, since]);
    if ((n?.n ?? 0) >= 20) return err(429, "at most 20 notes a day from one person or key; thank you, the next is welcome tomorrow");
    if (!(await withinRate(c.env.sql, `feedback:${c.caller!.tenantId}`, c.now, { windowSec: 86_400, max: FEEDBACK_PER_COMPANY_DAY }))) return err(429, `at most ${FEEDBACK_PER_COMPANY_DAY} notes a day from one company; thank you, the next is welcome tomorrow`);
    const id = `fb_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`;
    const tag = b.kind ? `[${b.kind}${b.page ? ` · ${b.page}` : ""}] ` : "";
    // Around its end, or as a question, a pilot company's note is a request too: it waits for an answer (./pilotNext.ts deskAsk).
    // A yes, maybe or no asks for nothing: it never holds a closing open.
    const waits = b.kind === "answer" || b.kind === "count" ? null : await deskAsk(c.env.sql, c.caller!.tenantId, { id, user: c.caller!.kind === "session" ? c.caller!.user ?? null : null, actor, text: tag + b.text, question: b.kind === "question" }, c.now);
    await db(c).apply([db(c).insert("pilot_feedback", { id, by_actor: actor, text: tag + b.text, at: c.now.toISOString() }), ...(waits ? [waits] : [])]);
    const ping = operatorPing(c, b.kind ?? "note");
    if (ping) { if (c.env.waitUntil) c.env.waitUntil(ping); else await ping; }
    return json(201, { received: true, id });
  } },
  { method: "GET", path: "/v1/pilot/progress", summary: "A pilot company's onboarding progress (docs/pilot/onboarding-checklist.md), from its own records: each step (n, id, step) done, open (with the records it lacks) or outside (no record here can show it), with href, the console page where it is done; next, the first open step and its href (null when every step shown here is done); kinds and counts only, never who. Any signed-in person or key of the company.", need: "read", run: async (c) =>
    json(200, await pilotProgress(c.env.sql, c.caller!.tenantId)) },
  { method: "GET", path: "/v1/admin/tenants/{id}/pilot/progress", summary: "For the platform operator: one pilot company's onboarding progress, as GET /v1/pilot/progress gives it to the company (kinds and counts, never who).", need: "platform", run: async (c) =>
    json(200, await pilotProgress(c.env.sql, c.params[0]!)) },
  { method: "GET", path: "/v1/feedback", summary: "The notes this company sent (the pilot desk's My reports): newest first, at most 50 and every one that was answered: id, the text (its kind and page in front), when, and answers (what Purser's owner answered, each with when; ./noteAnswers.ts). answered_at: when a note of the person who asks was last answered, or null. This company's only.", need: "read", run: async (c) => {
    // The demo company's guests are strangers to each other: none reads another's note.
    const { tenantId, kind, user } = c.caller!, demo = isDemoTenant(tenantId);
    return json(200, { items: demo ? [] : await notesOf(c.env.sql, tenantId), answered_at: demo ? null : await answeredAt(c.env.sql, tenantId, kind === "session" ? user : null) });
  } },
  { method: "GET", path: "/v1/admin/feedback", summary: "For the platform operator: the pilot users' feedback, newest first (at most 200): company (its id and name), who sent it (an id), the text, when, whether somebody there can still read an answer (open), and the answers: the words, by whom, when and what became of the mail that said so (sent: the mail service took it; no_address, no_access, no_provider, not_sent; null: not known).", need: "platform", run: async (c) =>
    json(200, { items: await withAnswers(c.env.sql, await c.env.sql.all<OwnerNote>("SELECT f.tenant_id, t.name AS company, t.closed_at IS NOT NULL AS closed, f.id, f.by_actor, f.text, f.at FROM pilot_feedback f LEFT JOIN tenants t ON t.id = f.tenant_id ORDER BY f.at DESC LIMIT 200")) }) },
  { method: "POST", path: "/v1/admin/tenants/{id}/feedback/{note}/answer", summary: `For the platform operator: an answer under one note of a pilot company: { text }, at most ${ANSWER_MAX} characters, shown as text. The company reads it under its own note (GET /v1/feedback); whoever sent the note gets one e-mail where an address is on record and they still have access: that there is an answer and where, never a word of it. A note that waited for an answer (GET /v1/admin/pilot/ends) no longer waits. At most ${ANSWERS_PER_NOTE} under one note (409 answers_full); 409 same_answer, not_a_note, company_closed or demo_company; 404 when this company has no such note. Answers { n, at, by, text, mail }.`, need: "platform", run: async (c) => {
    const [tenantId, noteId] = c.params as [string, string], b = await body(c, NoteAnswer, 20_000);
    try {
      const r = await answerNote({ sql: c.env.sql, origin: c.env.origin, alerts: c.env.alerts }, { tenantId, noteId, text: b.text, admin: c.audit.admin ?? "legacy" }, c.now);
      c.audit.detail = { company: tenantId, note: noteId, n: r.n, mail: r.mail };
      return json(201, r);
    } catch (e) { if (e instanceof NoteAnswerRefused) return json(e.status, { error: e.message, code: e.code }); throw e; }
  } },
  { method: "GET", path: "/v1/sessions", summary: "The signed-in person's active sessions: when each began, until when, the browser and the network it signed in from; the current one marked. Never a token.", need: "read", run: async (c) => {
    if (c.caller!.kind !== "session") return err(403, "sessions are a signed-in person's; a key has none");
    return json(200, { items: await listSessions(c.env.sql, c.caller!.tenantId, c.caller!.principal, c.now, c.caller!.sessionId ?? null) });
  } },
  { method: "DELETE", path: "/v1/sessions/{id}", summary: "End one of the signed-in person's sessions: its token stops at once; the others keep working.", need: "read", run: async (c) => {
    if (c.caller!.kind !== "session") return err(403, "sessions are a signed-in person's; a key has none");
    if (!(await endSession(c.env.sql, c.caller!.tenantId, c.caller!.principal, c.params[0]!, c.now))) return notFound("session");
    c.audit.detail = { session_id: c.params[0]!.slice(0, 40) };
    return json(200, { ended: true });
  } },
  { method: "GET", path: "/v1/sandbox", summary: "Whether this company is a sandbox (test money only, test IBANs only, no live account or key bound) or a pilot company: { sandbox, pilot, test_money, test_ibans (the published example IBANs it may use), live_routes_refused, invoices (this month's count against the quota), money (the pilot's test-money caps at the shared Airwallex sandbox, what moved, its balance), defaults, admin_key (true: the page also offers a key that may read and manage everything, which an owner could always make here; only in the sandbox outside Cloudflare, for a company that is no pilot: the nightly fraud lab hands in its made-up invoices with one) }. An ordinary company answers sandbox false and nothing else changes for it. Reads only.", need: "read", run: async (c) => {
    const mode = await companyMode(c.env.sql, c.caller!.tenantId);
    if (!mode?.sandbox) return json(200, { sandbox: false, pilot: false });
    return json(200, { sandbox: true, pilot: mode.pilot, test_money: true, test_ibans: TEST_IBANS, live_routes_refused: [...SANDBOX_LIVE_ROUTES],
      invoices: await intakeUsage(c.env.sql, c.caller!.tenantId, c.now), money: await pilotMoney(c.env.sql, c.caller!.tenantId, c.now), defaults: PILOT_DEFAULTS, set_at: mode.set_at, admin_key: elsewhere() !== null && !mode.pilot });
  } },
  { method: "GET", path: "/v1/usage", summary: "This month's invoices taken in, for the pilot's meter: { month, used, quota (null: no quota), remaining, percent, by_channel (mail, upload, generated, manual, ai), milestones_reached (of 25, 50, 75 and 100 percent), resets_on (the first of the next month, when the count starts again), mail_refused_at_quota (e-mails the inbox refused this month at the quota or because the pilot stood still; nothing of them was filed; once the pilot stands still, all since it began), mail_waiting_new_senders (e-mails that wait now because the day's places for senders the company does not know yet were used; filed on a later day by themselves, or once a pilot that stands still is extended), mail_waiting_from (their senders, at most 40: { sender, checked, emails }; checked false: the name is only what the From line says), intake_ended (days or invoices when the pilot takes in none of the company's own any more, else null) }. used counts the company's own invoices; practice ({ used, quota }) the ones Purser generated, apart. A refused or duplicate document is given back. Reads only.", need: "read", run: async (c) =>
    json(200, await intakeUsage(c.env.sql, c.caller!.tenantId, c.now)) },
  { method: "GET", path: "/v1/me", summary: "Who is calling: the company, and the key's scopes or the person's role; approves says why a person may approve (cfo, or owner_without_cfo: an owner of a company with no CFO), null when they may not; frozen says since when the platform freeze stands ({ since }), null when it does not, never who set it or why; own_invoices says whether the company's own invoices are taken in: open, or the code of what is missing, such as agreement_missing (docs/pilot/agreement-gate.md); own_read, for a signed-in person of a sandbox company (else null), whether an owner ticked that Purser and Claude may read an invoice uploaded in the portal: { state (ask, given, or closed: a tick cannot open it now), may (this person may tick it), version (of the text), given_at, mine }.", need: "read", run: async (c) => {
    const t = await c.env.sql.first<{ slug: string; name: string; language: string }>("SELECT slug, name, language FROM tenants WHERE id = ?", [c.caller!.tenantId]);
    // For the console: the person behind the call, whether an owner has a passkey yet (a new company's first run), and
    // the company's inbox address once mail is routed here.
    const owners = (await db(c).select<{ id: string }>("users", { role: "owner", erased_at: null })).map((u) => u.id);
    const ownerPasskey = owners.length > 0 && (await db(c).count("credentials", { user_id: { in: owners } })) > 0;
    const person = c.caller!.user ? await db(c).one<{ display_name: string; role: Role; language: string | null }>("users", { id: c.caller!.user }) : null;
    // The pages' language: the person's own choice, else the company's (codes and the API stay English).
    const companyLanguage = t?.language === "en" ? "en" : "nl";
    // The company's Airwallex account opened through Purser, for the pages' header (its id is no secret; never a key).
    const awx = await c.env.sql.first<{ account_id: string | null; status: string }>("SELECT account_id, status FROM awx_accounts WHERE tenant_id = ? AND id = 'main'", [c.caller!.tenantId]);
    const cfoWait = c.caller!.kind === "session" && (c.caller!.role === "owner" || (c.caller!.role === "cfo" && c.caller!.via)) ? await approvalsWait(c.env.sql, c.caller!.tenantId, c.now) : null;
    return json(200, { tenant: { id: c.caller!.tenantId, ...t, language: companyLanguage }, kind: c.caller!.kind, principal: c.caller!.principal, scopes: [...c.caller!.scopes], role: c.caller!.role ?? null,
      // How a session signed in: the passkey, or a linked Google, Microsoft, GitHub or Apple account (read only until the
      // person's passkey raises it: has_passkey says whether they made one yet).
      ...(c.caller!.kind === "session" ? { signed_in_with: c.caller!.via ?? "passkey" } : {}),
      // raises_to: what this person's role may do once their passkey confirms it is them, so a page can offer it.
      ...(c.caller!.via && c.caller!.role ? { raises_to: raisesTo(c.caller!.role, await companyHasCfo(c.env.sql, c.caller!.tenantId), !!cfoWait) } : {}),
      ...(c.caller!.via && c.caller!.user ? { has_passkey: (await db(c).count("credentials", { user_id: c.caller!.user })) > 0 } : {}),
      // Why this person may approve (docs/security/roles.md): "cfo", or "owner_without_cfo" (the console's note); null: they may not.
      approves: c.caller!.approves ?? null,
      // The last CFO was erased: from when an owner's or a new CFO's approval counts (./cfoGone.ts).
      ...(c.caller!.approvesFrom ? { approves_from: c.caller!.approvesFrom } : {}),
      // The same for every owner, also while a new CFO waits, and for both signed in with a linked account (who approve nothing
      // yet, so approves_from is not set).
      ...(cfoWait ? { cfo_wait: { until: cfoWait.until } } : {}),
      // What the AI gets wrong (./aiTold.ts): the text's version while this person has not read it, else null. It blocks nothing.
      ai_told_due: c.caller!.kind === "session" && c.caller!.user && !isDemoTenant(c.caller!.tenantId) && (await toldOf(c.env.sql, c.caller!.tenantId, c.caller!.user)).get(c.caller!.user)?.version !== AI_TOLD.version ? AI_TOLD.version : null,
      user: c.caller!.user ? { id: c.caller!.user, display_name: person?.display_name ?? null, role: person?.role ?? null, language: isDemoTenant(c.caller!.tenantId) ? null : person?.language ?? null } : null,
      // The demo's shared guest has no language of its own: the page keeps the choice in the browser (POST /v1/me/language).
      language: !isDemoTenant(c.caller!.tenantId) && (person?.language === "en" || person?.language === "nl") ? person.language : companyLanguage,
      owner_has_passkey: ownerPasskey, airwallex: awx ? { account_id: awx.account_id, status: awx.status } : null, inbox: c.env.mailDomain && t && !isDemoTenant(c.caller!.tenantId) ? `${t.slug}@${c.env.mailDomain}` : null,
      // Whether the company's own invoices are taken in yet, or why not (./pilotAgreement.ts): said beside its address.
      own_invoices: await ownInvoicesState(c.env.sql, c.caller!.tenantId, c.now),
      // The second door for an upload in the portal (./ownReadConsent.ts): whether an owner ticked it, and whether this person may.
      own_read: await ownReadState(c.env.sql, c.caller!.tenantId, c.caller!, c.now),
      // The guest's demo company (Try as guest): demo data, read only; the console labels every page with it.
      demo: isDemoTenant(c.caller!.tenantId) ? { as_of: demoEnd(wallClock(c)) } : null,
      // The platform freeze (./platformFreeze.ts), for the console's line at the top: that it stands and since when, never who
      // set it or why.
      frozen: await freezeState(c.env.sql).then((f) => (f.on ? { since: f.since } : null)),
      // A data leak that touched this company, once Purser showed it (./breach/desk.ts): the console's line to that page.
      incident: await hasIncident(c.env.sql, db(c), c.caller!),
      // A sandbox or pilot company (./pilot.ts): the console's SANDBOX banner on every page; null for every other company.
      sandbox: await sandboxOf(c),
      // The console menu's pages outside accounts payable (./consolePages.ts): hidden by default for a pilot company.
      pages: await consolePages(c.env.sql, c.caller!.tenantId) });
  } },
  { method: "POST", path: "/v1/me/ai-told", summary: "The signed-in person read what the AI gets wrong: { version } as GET /v1/me ai_told_due said it. Kept once per version as their own security event (ai.told) and shown with its date in the access review. Only for oneself, never a key; another version than today's is refused (409). Not having read it blocks nothing.", need: "read", run: async (c) => {
    const b = await body(c, z.object({ version: z.string().max(40) }).strict(), 1_000);
    if (c.caller!.kind !== "session" || !c.caller!.user || isDemoTenant(c.caller!.tenantId)) return err(403, "only a signed-in person records this, for themselves");
    const told = await recordTold(c.env.sql, { tenantId: c.caller!.tenantId, userId: c.caller!.user, version: b.version, now: c.now });
    return told ? json(200, { told }) : json(409, { error: "this text has changed since: read it again", code: "old_version", version: AI_TOLD.version });
  } },
  { method: "POST", path: "/v1/company/own-read", summary: "An owner of a sandbox company ticks that Purser and Claude may read its invoices, uploaded in the portal: { version, language (en or nl) } of the text the page showed (docs/pilot/agreement-gate.md, the second door). Keeps who, when, the language and the committed SHA-256 of that text, and a security event. Opens POST /v1/engine/documents for signed-in people of the company and nothing else. Only in person, signed in with a passkey, never a key (403 own_read_person); 409 own_read_text when the text has changed; 403 agreement_withdrawn or transfer_record_missing where a tick cannot open it. Answers { own_read } as GET /v1/me.", need: "admin", run: async (c) => {
    const b = await body(c, z.object({ version: z.string().max(20), language: z.enum(["en", "nl"]) }).strict(), 500);
    await giveConsent(c.env.sql, c.caller!.tenantId, c.caller!, b, c.now);
    return json(200, { own_read: await ownReadState(c.env.sql, c.caller!.tenantId, c.caller!, c.now) });
  } },
  { method: "POST", path: "/v1/company/own-read/withdraw", summary: "An owner takes that permission back, for the whole company, whoever gave it. From then on no invoice comes in this way until an owner ticks it again; what is already here stays. Only in person, never a key. Twice is once. Answers { own_read } as GET /v1/me.", need: "admin", run: async (c) => {
    await withdrawConsent(c.env.sql, c.caller!.tenantId, c.caller!, c.now);
    return json(200, { own_read: await ownReadState(c.env.sql, c.caller!.tenantId, c.caller!, c.now) });
  } },
  { method: "GET", path: "/v1/company/pages", summary: "Which pages the console's menu shows: { non_ap, chosen, pages }. non_ap: the pages outside accounts payable (Receivables, Tokenisation); hidden by default for a pilot company, shown for every other; chosen: an owner set it. Only the menu: every route stays.", need: "read", run: async (c) =>
    json(200, await consolePages(c.env.sql, c.caller!.tenantId)) },
  { method: "POST", path: "/v1/company/pages", summary: "Show or hide the pages outside accounts payable in the console's menu (an owner, or a key with admin): { non_ap: boolean }. Only the menu changes: their routes stay, and a link to one still opens it. A security event.", need: "admin", run: async (c) => {
    const b = await body(c, PagesBody, 200);
    c.audit.detail = { ...(c.audit.detail ?? {}), non_ap: b.non_ap };
    return json(200, await setConsolePages(c.env.sql, c.caller!.tenantId, b.non_ap, c.caller!.principal, c.now));
  } },
  { method: "POST", path: "/v1/company", summary: "Change the company's display name (its address, the slug, stays) or the pages' language for everyone (nl or en).", need: "admin", run: async (c) => {
    const b = await body(c, z.object({ name: z.string().trim().min(1).max(200).optional(), language: z.enum(["nl", "en"]).optional() }).strict().refine((x) => x.name !== undefined || x.language !== undefined, "send a name or a language"));
    if (b.name !== undefined && isTombstoneName(b.name)) return err(400, "that name is the one Purser gives a company whose data is gone: choose another");
    if (b.name !== undefined) await c.env.sql.run("UPDATE tenants SET name = ? WHERE id = ?", [b.name, c.caller!.tenantId]);
    if (b.language !== undefined) await c.env.sql.run("UPDATE tenants SET language = ? WHERE id = ?", [b.language, c.caller!.tenantId]);
    const t = await c.env.sql.first<{ name: string; language: string }>("SELECT name, language FROM tenants WHERE id = ?", [c.caller!.tenantId]);
    return json(200, { name: t?.name ?? null, language: t?.language ?? "nl" });
  } },
  { method: "POST", path: "/v1/me/language", summary: "The signed-in person's own language for the pages (nl or en), or null to follow the company's.", need: "read", run: async (c) => {
    if (c.caller!.kind !== "session" || !c.caller!.user) return err(400, "only a signed-in person has a language of their own");
    const b = await body(c, z.object({ language: z.enum(["nl", "en"]).nullable() }).strict());
    // The demo company's shared guest keeps no choice of its own (the page keeps it in the browser).
    if (isDemoTenant(c.caller!.tenantId)) return json(200, { language: b.language });
    await c.env.sql.run("UPDATE users SET language = ? WHERE tenant_id = ? AND id = ?", [b.language, c.caller!.tenantId, c.caller!.user]);
    return json(200, { language: b.language });
  } },
  // 21 Dec 2026 (GDPR Arts. 15, 16 and 20; docs/privacy/data-subject-requests.md): a person's own copy of what the cloud
  // holds about them, and the correction of their own name, without asking an owner. This company's rows only.
  { method: "GET", path: "/v1/me/data", summary: "The signed-in person's own data (GDPR Arts. 15 and 20), as JSON: their account (name, e-mail, role, language), access (deactivated, last sign-in), linked sign-in accounts, passkeys (ids and dates, never a key), sessions (when, the network cut short, the browser) and the security events their own actions wrote (the newest 500). A colleague's whole name, address or id is taken out of every text in it; own_words says what may still stand there. The company's books are the company's: an owner exports them (GET /v1/export). Sessions only; this company's rows only.", need: "read", run: async (c) => {
    if (c.caller!.kind !== "session" || !c.caller!.user || isDemoTenant(c.caller!.tenantId)) throw new AuthError(403, "only a signed-in person reads their own data");
    const res = json(200, await personFile(c.env.sql, c.caller!.tenantId, c.caller!.user, c.now, await personOptions(c)));
    res.headers.set("content-disposition", 'attachment; filename="purser-my-data.json"');
    res.headers.set("cache-control", "no-store");
    return res;
  } },
  { method: "POST", path: "/v1/me/name", summary: "Correct the signed-in person's own display name (GDPR Art. 16): { display_name }. Every owner is told; whoever just got another name is no second person for a day (POST /v1/waiting/{id}/confirm). Never an erased person, never under a legal hold. Sessions only.", need: "read", run: async (c) => {
    if (c.caller!.kind !== "session" || !c.caller!.user || isDemoTenant(c.caller!.tenantId)) throw new AuthError(403, "only a signed-in person corrects their own name");
    const b = await body(c, z.object({ display_name: z.string().trim().min(1).max(120) }).strict());
    if (!(await withinRate(c.env.sql, `my-name:${c.caller!.tenantId}:${c.caller!.user}`, c.now, { windowSec: 86_400, max: 5 }))) return err(429, "you changed your name often today; try again tomorrow, or ask an owner");
    const { event, ...out } = await rectifyPerson(c.env.sql, c.caller!.tenantId, c.caller!.user, { display_name: b.display_name }, c.caller!.principal, c.now);
    c.audit.detail = { ...(c.audit.detail ?? {}), rectified: out.changed.join(",") || "nothing" };
    await tellCorrected(c, event, c.caller!.user, out.changed);
    return json(200, out);
  } },

  { method: "GET", path: "/v1/invoices", summary: "Supplier invoices; filter by status, due_from, due_to; paginated (limit, cursor).", need: "read", run: async (c) => { const p = await listInvoices(db(c), c.url.searchParams); return json(200, { ...p, items: await withDoubles(db(c), await withAsked(db(c), await withOwn(db(c), await withUnsettled(db(c), p.items as { id: string }[])), c.now), c.now) }); } },
  { method: "GET", path: "/v1/invoices/{id}", summary: "One invoice, with its earlier versions.", need: "read", run: async (c) => { const r = await oneInvoice(db(c), c.params[0]!); return r ? json(200, (await withDoubles(db(c), await withAsked(db(c), await withOwn(db(c), await withUnsettled(db(c), [r as { id: string }])), c.now), c.now))[0]) : notFound("invoice"); } },
  { method: "GET", path: "/v1/invoices/{id}/document", summary: "The invoice's document, as received.", need: "read", run: async (c) => {
    const d = await invoiceDocument(db(c), c.params[0]!);
    const bytes = d && (await c.env.blobs.get(d.blob_key));
    if (!d || !bytes) return notFound("invoice");
    return new Response(new Uint8Array(bytes), { status: 200, headers: { "content-type": d.mime === "application/pdf" ? "application/pdf" : "application/octet-stream", "content-disposition": `attachment; filename="${d.filename.replace(/[^\w.-]+/g, "_")}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  } },
  { method: "GET", path: "/v1/vendors", summary: "Suppliers; paginated.", need: "read", run: async (c) => json(200, await listVendors(db(c), c.url.searchParams)) },
  { method: "GET", path: "/v1/payments", summary: "Payments; paginated.", need: "read", run: async (c) => json(200, await listPayments(db(c), c.url.searchParams)) },
  { method: "GET", path: "/v1/transactions", summary: "The transactions register: every money movement on every rail, newest first; filter by rail, currency, from, to, reconciliation, moved; paginated (limit, cursor).", need: "read", run: async (c) => json(200, await listTransactions(db(c), c.url.searchParams)) },
  { method: "GET", path: "/v1/transactions/summary", summary: "Totals per currency (money that moved only) and the checks: unreconciled, without approval, without booking or proof; the same filters.", need: "read", run: async (c) => json(200, await transactionSummary(db(c), c.url.searchParams)) },
  { method: "GET", path: "/v1/transactions/export.csv", summary: "The register as CSV, the same filters; one line per movement.", need: "read", run: async (c) => new Response(registerCsv(await allTransactions(db(c), c.url.searchParams)), { status: 200, headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="transactions.csv"', "cache-control": "no-store", "x-content-type-options": "nosniff" } }) },
  { method: "GET", path: "/v1/transactions/{id}", summary: "One movement, with its earlier versions.", need: "read", run: async (c) => { const r = await oneTransaction(db(c), c.params[0]!); return r ? json(200, r) : notFound("transaction"); } },
  { method: "GET", path: "/v1/ledger/entries", summary: "Ledger entries with their lines; filter by from, to; paginated.", need: "read", run: async (c) => json(200, await ledgerEntries(db(c), c.url.searchParams)) },
  { method: "GET", path: "/v1/reports/{name}", summary: "trial, pnl, balance, vat (?quarter=2026Q4), payables, receivables: computed from the ledger.", need: "read", run: async (c) => json(200, await report(db(c), c.params[0]!, c.url.searchParams, c.now)) },
  { method: "GET", path: "/v1/agents/models", summary: "Which model each of the company's agents ran and when that changed, from its own audit rows (agent.run, claude.read): per agent the model now, since when, and each earlier model with its first and last run; and a new model announced before it starts (coming). Read only.", need: "read", run: async (c) => json(200, { ...await agentModels(c.env.sql, c.caller!.tenantId), coming: comingWords(c.now, c.url.searchParams.get("lang") === "nl").filter((a) => a.what === "model") }) },
  { method: "GET", path: "/v1/agents", summary: "The company's agents from its own records: job, Claude model, what each may and may not do, card limits as issued, rails, status and newest decisions with who decided; `team`: who works for this company, from its own log: what each did in the last 30 days (`did`), where a person decided otherwise (`overruled`) and where Purser's own rules did (`by_code`). Read only.", need: "read", run: async (c) => json(200, await agentsOf(db(c), isDemoTenant(c.caller!.tenantId) ? new Date(demoEnd(wallClock(c))) : c.now)) },
  { method: "GET", path: "/v1/authority-map", summary: "Who may pay what, per agent, as the runner last pushed it (null before the first push). Read only.", need: "read", run: async (c) => json(200, await readAuthorityMap(db(c))) },
  { method: "GET", path: "/v1/treasury", summary: "Cash & FX as the runner last pushed it (null before the first push): cash per currency against the CFO's floors, the 13-week forecast (a forecast, not a promise of cash), the FX exposure with the advisor's decision and the conversions it filed for the CFO's passkey. Test money. Read only: nothing here approves or converts.", need: "read", run: async (c) => {
    const out = await treasuryOf(db(c), isDemoTenant(c.caller!.tenantId));
    // A sandbox company has no runner to push its cash: built from the cloud's own records (./pilotTreasury.ts).
    if (out.treasury === null && c.env.engine && (await companyMode(c.env.sql, c.caller!.tenantId))?.sandbox) {
      const e = c.env.engine(c.caller!.tenantId);
      const built = sandboxTreasury((await e.status()).balances, await e.invoices(), c.now);
      if (built) return json(200, { ...out, source: "engine", treasury: built });
    }
    return json(200, out);
  } },
  { method: "GET", path: "/v1/receivables", summary: "Receivables as the runner last pushed them (null before the first push): invoices by number and amount, the payments matched to them, the payments waiting for a person, aged debtors and the reminder steps (drafts a person sends). No customer or payer name. Test money. Read only.", need: "read", run: async (c) => json(200, await receivablesOf(db(c), isDemoTenant(c.caller!.tenantId))) },
  { method: "GET", path: "/v1/compliance", summary: "The runner's compliance evidence in short, as it last pushed it (null before the first push): per framework how many requirements have evidence in the last 30 days, no records, documentation only or gaps; per control its records; the gaps. Counts only. Read only.", need: "read", run: async (c) => json(200, await readCompliance(db(c))) },
  { method: "GET", path: "/v1/cards", summary: "The agents' live Airwallex sandbox cards (test money): for each agent its card's last four digits (never the full number or the CVV), live status, limits against the CFO policy, and its newest authorizations with their ids; whether card actions are on (admin switch awx_cards) and today's caps.", need: "read", run: async (c) => json(200, await cardsView({ sql: c.env.sql, caller: c.caller!, ...(c.env.awxCards ? { gateway: c.env.awxCards } : {}), now: c.now })) },
  { method: "GET", path: "/v1/cards/scope", summary: "Whether the Airwallex sandbox key may use Issuing: { issuing: ok | forbidden | no_key | no_gateway | unavailable }. One read of Airwallex a minute at most, for everyone; no card data.", need: "public", run: async (c) => json(200, await cardsScope(c.env.sql, c.env.awxCards, c.now)) },
  { method: "GET", path: "/v1/cards/edge/latest", summary: "Purser's own recorded one-cent-over test at the Airwallex sandbox (never a company's): an agent's card at its limit L, then L + 0.01, with Airwallex's own answers (approved or declined with its reason code), their ids and times. The run record docs/runs keeps; sandbox, test money, the card's last four digits only. 404 when none has run.", need: "public", run: async (c) => { const r = await latestEdgeRun(c.env.sql); return r ? json(200, r) : err(404, "no one-cent-over test has run yet"); } },
  { method: "POST", path: "/v1/cards/actions", summary: "Ask for a card action (a signed-in owner): { kind: issue | freeze | unfreeze | limits | test, agent }. Answers the exact action as signed text, its SHA-256 and the passkey challenge (that hash). Nothing reaches Airwallex before POST /v1/cards/actions/{id}/sign.", need: "admin", run: async (c) => {
    const b = await body(c, z.object({ kind: z.enum(CARD_ACTION_KINDS as [string, ...string[]]), agent: z.string().min(1).max(40) }).strict(), 2_000);
    const stopped = await stopRefusesCard(c, b.kind);
    if (stopped) return err(409, stopped);
    if (!cardActionThroughFreeze(b.kind)) { const fz = await freezeState(c.env.sql); if (fz.on) return json(503, frozenAnswer(fz)); }
    try { return json(201, await startCardAction({ sql: c.env.sql, caller: c.caller!, ...(c.env.awxCards ? { gateway: c.env.awxCards } : {}), kind: b.kind as never, agent: b.agent, now: c.now })); }
    catch (e) { if (e instanceof CardRefused) return err(e.status, e.message); throw e; }
  } },
  { method: "POST", path: "/v1/cards/actions/{id}/sign", summary: "Sign a card action with your own passkey (a signed-in owner): { credential_id, assertion } over the action's challenge. The action then runs once at the Airwallex sandbox (test money); the same signed action again answers what it did. Answers { status: done | failed, card or tx, reason }.", need: "admin", run: async (c) => {
    if (!(await cardActionExists(c.env.sql, c.caller!.tenantId, c.params[0]!))) return err(404, "no such card action");
    const b = await body(c, z.object({ credential_id: z.string().max(400),
      assertion: z.object({ authenticatorData: z.string().max(4000), clientDataJSON: z.string().max(8000), signature: z.string().max(400) }).strict() }).strict());
    // Asked again at the signature, immediately before the action reaches Airwallex: the stop may have come since it was asked for.
    const kind = (await c.env.sql.first<{ kind: string }>("SELECT kind FROM card_actions WHERE tenant_id = ? AND id = ?", [c.caller!.tenantId, c.params[0]!]))?.kind;
    const stopped = await stopRefusesCard(c, kind);
    if (stopped) return err(409, stopped);
    if (!cardActionThroughFreeze(kind)) { const fz = await freezeState(c.env.sql); if (fz.on) return json(503, frozenAnswer(fz)); }
    try {
      const done = await signCardAction({ sql: c.env.sql, caller: c.caller!, ...(c.env.awxCards ? { gateway: c.env.awxCards } : {}), id: c.params[0]!, credentialId: b.credential_id, assertion: b.assertion, rpId: c.env.rpId, origin: c.env.origin, now: c.now });
      if (!("repeated" in done)) await passkeyUsed(c, "card", { keyId: b.credential_id, person: c.caller!.principal, ref: c.params[0]! });
      return json(200, done);
    } catch (e) { if (e instanceof CardRefused) return err(e.status, e.message); throw e; }
  } },
  { method: "GET", path: "/v1/partner-rails", summary: "T:0 at every payment and the agents' payment tokens: each settled payment's T:0 entry (its T:0 id, GL account, cost centre, agent and terms hash), the reconcile check of T:0 against the rails, and each agent's token (its id and last four, never the token) with its mandate, status, uses and refusals. From the company's own records when it has them, else the recorded live sandbox run, labelled. Also whether Apple Wallet passes are configured.", need: "read", run: async (c) => json(200, await partnerRailsOf(db(c), { walletPass: !!c.env.walletPass })) },
  { method: "GET", path: "/v1/agents/{id}/wallet-pass", summary: "The agent card as an Apple Wallet pass (application/vnd.apple.pkpass): the agent's name, its card's limits and last four, its status. Only when the owner configured passes (PASS_TYPE_ID, TEAM_ID and the signing certificate); 404 otherwise or for an agent without a card.", need: "read", run: async (c) => (await walletPassFor(c.env.walletPass, c.env.sql, c.caller!.tenantId, c.params[0]!, c.env.origin, wallClock(c))) ?? err(404, "no wallet pass for this agent") },
  { method: "POST", path: "/v1/agents/{id}/wallet-pass/link", summary: "A link to the agent card's Apple Wallet pass that works for 5 minutes without a header (for Safari's Add to Apple Wallet). 404 when passes are not configured or the agent has no card.", need: "read", run: async (c) => { const r = await walletPassLink(c.env.walletPass, c.env.sql, c.env.sessionSecret, c.caller!.tenantId, c.params[0]!, c.env.origin, wallClock(c)); return r ? json(201, r) : err(404, "no wallet pass for this agent"); } },
  { method: "GET", path: "/v1/wallet-pass/{link}", summary: "An agent card's Apple Wallet pass by the 5-minute link POST /v1/agents/{id}/wallet-pass/link made (signed; nothing else is needed). 404 when the link is wrong or past its time, or passes are not configured.", need: "public", run: async (c) => (await walletPassByLink(c.env.walletPass, c.env.sql, c.env.sessionSecret, c.params[0]!, c.env.origin, wallClock(c))) ?? err(404, "no such wallet pass link") },
  // The agents' cards on a phone and the company's card design (./agentPhoneCard.ts): cosmetic, read only regarding money.
  { method: "GET", path: "/v1/card-design", summary: "The company's card design for the Agents page: its colour, initials or a small logo, and a designed preset per agent; cosmetic only. Also whether this caller may save it (an owner or admin, never the demo company's guest).", need: "read", run: async (c) => {
    let canSave = !isDemoTenant(c.caller!.tenantId);
    try { need(c.caller!, "admin"); } catch { canSave = false; }
    const d = isDemoTenant(c.caller!.tenantId) ? { design: cleanDesign(null), updated_at: null } : await designOf(c.env.sql, c.caller!.tenantId);
    return json(200, { ...d, can_save: canSave });
  } },
  { method: "POST", path: "/v1/card-design", summary: "Save the company's card design: { color (#rrggbb or null), initials (1 to 3 of A-Z, 0-9, or null), logo (a PNG, JPEG or WebP data URL of at most 48 KB, or null), styles ({agent: preset}) }. Cosmetic only: it changes no limit, card or payment. Anything not valid is dropped. Not for the demo company.", need: "admin", run: async (c) => {
    if (isDemoTenant(c.caller!.tenantId)) return err(403, "the demo company's card design stays in each guest's browser");
    const b = await body(c, z.record(z.string(), z.unknown()), 80_000);
    return json(200, { design: await saveDesign(c.env.sql, c.caller!.tenantId, c.caller!.principal, b, c.now) });
  } },
  { method: "GET", path: "/v1/negotiation/recorded", summary: "The Sourcing agent's recorded negotiation for the Agents page: an early-payment discount with a simulated supplier's agent, four turns written in advance (not a live model call), each checked by the CFO's rails in code now; the turn the rails refuse says why.", need: "read", run: async (c) => json(200, await negotiationPreview(c.now.toISOString().slice(0, 10))) },
  { method: "POST", path: "/v1/agents/{id}/phone-card/link", summary: "A link to a read-only view of the agent's card for a phone (its name, last four, limits, spent and status; no way to act), working for 7 days, and its QR code as SVG. The body may carry the design the console shows ({ styles, color, initials }; cosmetic). 404 for an agent the company's records do not name.", need: "read", run: async (c) => {
    const b = c.req.headers.get("content-type")?.startsWith("application/json") ? await body(c, z.record(z.string(), z.unknown()), 8_000) : {};
    const r = await phoneCardLink(c.env.sql, c.env.sessionSecret, c.caller!.tenantId, c.params[0]!, c.env.origin, wallClock(c), b.design ?? null);
    return r ? json(201, r) : err(404, "no such agent in this company's records");
  } },
  { method: "GET", path: "/v1/tokenisation", summary: "Tokenisation as the records hold it: the invoice token on Alta testnet (mint, finance, settle), the agents' Airwallex cards and the Visa credential via Airi, each labelled as its record labels it.", need: "read", run: async () => json(200, tokenisation()) },
  { method: "GET", path: "/v1/airwallex-live/{view}", summary: "The live Airwallex tab, read-only, from the Airwallex sandbox (test money) through the site Worker's gateway. The account is shared by every test company: only rows of Purser's own recorded runs are given, the others are a count, and balances give no amount. Views: balances, accounts, financial, rates, transfers, beneficiaries, issuing, calls, events (the webhooks Airwallex sent the site, signature verified: type, object id and time only), or reconcile (Purser's ledger of the recorded awx-1 run against Airwallex's financial transactions). Each answer says when it was read, or why the sandbox is unavailable.", need: "read", run: async (c) => {
    const view = c.params[0]!;
    if (!isAwxLiveView(view) && view !== "events") return notFound("such Airwallex view");
    // Its own cap per visitor (one network, or one key), under the route's own: the gateway also caps all visitors together.
    const who = isDemoTenant(c.caller!.tenantId) ? `ip:${edgeKey(c.req.headers.get("cf-connecting-ip") ?? "unknown")}` : `${c.caller!.kind}:${c.caller!.principal}`;
    if (!(await withinRate(c.env.sql, `awx-live:${who}`, c.now, { windowSec: 60, max: AWX_VISITOR_PER_MINUTE }))) return err(429, "too many Airwallex reads; wait a minute");
    // The demo company reads its pages as of the month's end; the sandbox is read now, and says when.
    // "events": what Airwallex sent the site's webhook, signature verified, four fields each (worker/src/awxEvents.ts).
    if (view === "events") return json(200, await awxEventsView(c.env.awxRead, new Date()));
    return json(200, await awxLiveView(c.env.awxRead, view as Parameters<typeof awxLiveView>[1], new Date()));
  } },
  { method: "GET", path: "/v1/books/bookings", summary: "For each supplier invoice, the ledger entries that book it (its accrual and its payment).", need: "read", run: async (c) => json(200, { bookings: await bookingsOf(db(c)) }) },
  { method: "GET", path: "/v1/books/invoices/{id}/journal", summary: "The ledger entries that book one supplier invoice, with their lines.", need: "read", run: async (c) => { const items = await journalOf(db(c), c.params[0]!); return items ? json(200, { items }) : err(404, "no such invoice"); } },
  { method: "GET", path: "/v1/dashboard", summary: "The start screen in one answer, every figure counted from the company's own rows: cash in and out by day, spend by who started it, approvals per week, invoices by state, and the newest decisions in words.", need: "read", run: async (c) => json(200, await dashboard(db(c), isDemoTenant(c.caller!.tenantId) ? { asOf: c.now.toISOString() } : {})) },
  { method: "GET", path: "/v1/insights", summary: "Payables at a glance: open, due, overdue, waiting, blocked, spend per supplier.", need: "read", run: async (c) => json(200, await insights(db(c), c.now)) },

  { method: "GET", path: "/v1/documents/{sha256}", summary: "A document the company holds, by its SHA-256 (the export lists them).", need: "read", run: async (c) => {
    const d = await db(c).one<{ blob_key: string; filename: string; mime: string }>("documents", { sha256: c.params[0]! });
    const bytes = d && (await c.env.blobs.get(d.blob_key));
    if (!d || !bytes) return notFound("document");
    return new Response(new Uint8Array(bytes), { status: 200, headers: { "content-type": d.mime === "application/pdf" ? "application/pdf" : "application/octet-stream", "content-disposition": `attachment; filename="${d.filename.replace(/[^\w.-]+/g, "_")}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  } },

  { method: "POST", path: "/v1/sync", summary: "The runner's push: vendors, invoices, documents, payments, the transactions register, ledger entries, audit rows. Idempotent. Never passkeys. 409 `engine_writes_books` for a company whose books its engine here writes.", need: "sync", run: async (c) => {
    const text = await rawJson(c, 50_000_000);
    const refused = await pqSyncGate(c, text);
    if (refused) return refused;
    const b = await body(c, SyncBatch, 50_000_000, text);
    // 24 Dec 2026: where the company's engine writes the books, no key does. A pushed row changed what the CFO reads above
    // a payment, and a pushed audit row ended the engine's feed (src/engine/feed.ts refuses a chain it did not write).
    const engines = async () => hasBooks(b) && await engineWritesBooks(c.env.sql, c.caller!.tenantId) ? json(409, { error: "this company's books are written by its engine in Purser Cloud: a sync key pushes nothing into them", code: "engine_writes_books" }) : null;
    const no = await engines();
    if (no) return no;
    // What the push changes is compared before and after it: the company's webhook hears payment.paid, approval.needed
    // and books.closed (cloud/src/connections.ts), once, for a change this push made.
    const before = await statusesBefore(db(c), b);
    // 22 Dec 2026: an invoice or a file the cloud does not hold yet is a way in like any other (./pilotAgreement.ts): the
    // whole push is refused before anything of it is stored, and so is one that writes another invoice over one already
    // here. A push about what is already here goes on.
    if (b.invoices.length || b.documents.length) {
      try { await requireOwnInvoicesOpen(c.env.sql, c.caller!.tenantId, c.now); } catch (e) {
        if (!isGateRefusal(e) || b.invoices.some((i) => !before.has(i.id)) || await newDocument(db(c), b.documents.map((d) => d.sha256)) || await invoiceRewritten(db(c), b.invoices)) {
          if (isGateRefusal(e) && e.code !== "transfer_record_missing") return json(403, { error: e.message, code: RUNNER_GATE_CODE, gate_code: e.code });
          throw e;
        }
      }
    }
    const head = (await syncState(db(c))).ledger.entry_id;
    await c.env.sql.run(FED_TABLE); // read by the push's own transaction (./sync.ts), so it stands before it
    // The new files count toward the company's storage quota (./storageQuota.ts; ASVS V12.1.3).
    const applied = await applySync(db(c), c.env.blobs, b, c.now, { kind: c.caller!.kind, principal: c.caller!.principal },
      (bytes, files) => reserveStorage(c.env.sql, c.caller!.tenantId, bytes, files, c.now, c.env.storageQuota, c.env.platformStorage))
      // The engine may claim the books while this push runs: then nothing of it is written (./sync.ts), and it says why.
      .catch(async (e: unknown) => { const late = e instanceof SyncRefused ? await engines() : null; if (late) return late; throw e; });
    if (applied instanceof Response) return applied;
    // approval.needed also tells the people the company chose (Settings, Alerts) that a payment waits for the CFO's Face
    // ID; its webhook delivery is one of those channels (cloud/src/alerts.ts). An alert never approves anything.
    // The alerts go out after the answer where the Worker allows it: each delivery's row makes it idempotent either way.
    const alerts: Promise<unknown>[] = [];
    const hasChat = (await db(c).count("chat_hooks", { disabled_at: null })) > 0;
    const chat = { sql: c.env.sql, tenantId: c.caller!.tenantId, now: c.now, out: c.env.outbound, retryDelayMs: c.env.retryDelayMs ?? 500, origin: c.env.origin };
    for (const e of await eventsOf(db(c), b, before, head, c.env.origin)) {
      // The company's Slack and Teams channels hear every business event (cloud/src/chatHooks.ts), after the answer too.
      if (hasChat) alerts.push(postEvent(chat, e).catch((x: unknown) => logEvent("warn", "chat_hook.dispatch_failed", { tenant: c.caller!.tenantId, error: x instanceof Error ? x.message.slice(0, 200) : "unknown" })));
      if (e.type === "approval.needed") alerts.push(dispatchApprovalAlert({ sql: c.env.sql, tenantId: c.caller!.tenantId, now: c.now, out: c.env.outbound, providers: c.env.alerts, retryDelayMs: c.env.retryDelayMs ?? 500, origin: c.env.origin }, e.data)
        .catch((x: unknown) => logEvent("warn", "alert.dispatch_failed", { tenant: c.caller!.tenantId, error: x instanceof Error ? x.message.slice(0, 200) : "unknown" })));
      else await notify(c.env.sql, c.caller!.tenantId, e.type, e.data, c.now, c.env.outbound, c.env.retryDelayMs);
    }
    if (c.env.waitUntil) for (const p of alerts) c.env.waitUntil(p);
    else await Promise.all(alerts);
    return json(200, { applied });
  } },
  { method: "GET", path: "/v1/sync/state", summary: "Where the cloud's copy stands: the heads of the audit and ledger chains, and the documents it holds.", need: "sync", run: async (c) => (await pqSyncGate(c, null)) ?? json(200, await syncState(db(c))) },
  // X-PLAN-003 (./keyRenewal.ts): the runner's own key to this cloud renews itself.
  { method: "POST", path: "/v1/runner/key", summary: "The runner renews the key it calls with: { next_secret_sha256 }, the SHA-256 of the 43 characters it made itself. Only a key with the sync scope (and at most read beside it) whose runner key is pinned, and signed by that key. Nothing changes until the first request with the next secret; that one takes the place of the present secret and the key lives 90 days more.", need: "sync", run: async (c) => {
    const text = await rawJson(c, 1_000), refused = await pqSyncGate(c, text);
    if (refused) return refused;
    const b = await body(c, KeyRenewal, 1_000, text), who = c.caller!;
    if (who.kind !== "key") return err(403, "a key renews itself: a person makes a new one under Settings");
    const pinned = !!(await db(c).one("sync_channel_keys", { key_id: who.principal }));
    try { await offerKeyRenewal(c.env.sql, { tenantId: who.tenantId, keyId: who.principal, scopes: who.scopes, purpose: who.purpose ?? null, signed: pinned, next: b.next_secret_sha256, now: c.now }); } catch (e) {
      if (e instanceof RenewalRefused) return err(e.status, e.message);
      throw e;
    }
    return json(200, { key_id: who.principal, offered: true, expires_at: who.expiresAt });
  } },
  // P07-023 (./runnerEnded.ts): what was ended on the company's own runner outlives its machine.
  { method: "POST", path: "/v1/runner/ended", summary: "The runner's list of what was ended on it (a removed passkey, a revoked agent, a replaced agent key, a payment that was taken back): { ledger, lines: [{ n, kind, ref, at, prev, hash }] }, ids, hashes and times only. Only ever added to: a line that is here already comes back unchanged, one that differs or leaves a gap is refused (409). Answers { n, hash }, the last line kept.", need: "sync", run: async (c) => {
    const text = await rawJson(c, 2_000_000), refused = await pqSyncGate(c, text);
    if (refused) return refused;
    const r = await keepRunnerEnded(c.env.sql, c.caller!.tenantId, await body(c, RunnerEnded, 2_000_000, text), c.now);
    return "error" in r ? json(409, { error: r.error, code: "ended_list" }) : json(200, r);
  } },
  { method: "GET", path: "/v1/runner/ended", summary: "That list as kept, for a runner that starts on a new machine: ?ledger= and ?after= (the number of the last line it has), at most 1,000 lines an answer: { items, n, hash }.", need: "sync", run: async (c) => {
    const refused = await pqSyncGate(c, null);
    if (refused) return refused;
    const ledger = c.url.searchParams.get("ledger") ?? "", after = c.url.searchParams.get("after") ?? "0";
    if (!/^[0-9a-f]{64}$/.test(ledger) || !/^\d{1,9}$/.test(after)) return err(400, "ledger is a SHA-256 in hex, after a whole number");
    return json(200, await runnerEnded(c.env.sql, c.caller!.tenantId, ledger, Number(after)));
  } },
  // P05-033 (../../src/notary/trustList.ts): laptops are enrolled and reported lost here; the runner signs that for the notaries.
  { method: "GET", path: "/v1/runner/taken-back", summary: "What an owner took back in Purser Cloud, for the list the runner signs and sends to the approval notaries: { enrolled (how many laptops are pinned here), revocations: [{ key_id, kind (device or notary), device, revoked_at, report_sha256 }], withdrawn (SHA-256 of a release, a firmware value or a boot application) }. Reads only; this company's own.", need: "sync", run: async (c) => {
    const refused = await pqSyncGate(c, null);
    if (refused) return refused;
    const engine = c.env.engine?.(c.caller!.tenantId);
    return engine ? json(200, await engine.notaryTakenBack()) : err(404, "the engine is not switched on for this cloud");
  } },
  { method: "GET", path: "/v1/mail/forwarding-confirmations", summary: "Gmail's forwarding confirmation codes that reached the company's Purser address in the last seven days (code and Gmail address only), for the owner who is setting up forwarding from Gmail.", need: "admin", run: async (c) => json(200, { items: await forwardingConfirmations(db(c), c.now) }) },
  // 1 Jan 2027 (./mailboxState.ts): the card "Connect your mailbox", which turns by itself when the first mail comes in.
  { method: "GET", path: "/v1/mail/mailbox", summary: "Whether the company's own mailbox hands its invoices on yet: the company's address, when the first mail came in, and of the last one how far it is, whether its sender could be shown, and, where a Microsoft mailbox handed it on, what Microsoft had written of the sender (told, never gone by). No sender, no subject.", need: "admin", run: async (c) => {
    const t = await c.env.sql.first<{ slug: string }>("SELECT slug FROM tenants WHERE id = ? AND closed_at IS NULL", [c.caller!.tenantId]);
    if (!t || !c.env.mailDomain || isDemoTenant(c.caller!.tenantId)) return err(404, "this company has no invoice address");
    return json(200, await mailboxState(c.env.sql, c.env.blobs, c.caller!.tenantId, `${t.slug}@${c.env.mailDomain}`, c.now));
  } },
  { method: "GET", path: "/v1/mail/mailbox/{id}", summary: "The e-mail that the card \"Connect your mailbox\" shows, as the mail server handed it over (RFC 822), for a signed-in owner who wants to see what a mailbox did to it; never for a key.", need: "admin", run: async (c) => {
    if (c.caller!.kind !== "session" || !c.caller!.user) return err(403, "only a signed-in owner saves an e-mail");
    await requireOwnInvoicesOpen(c.env.sql, c.caller!.tenantId, c.now);
    const m = await db(c).one<{ blob_key: string }>("inbound_mail", { id: c.params[0]! }), bytes = m && await c.env.blobs.get(m.blob_key);
    return bytes ? new Response(new Uint8Array(bytes), { status: 200, headers: { "content-type": "message/rfc822", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-disposition": 'attachment; filename="mail-as-it-came-in.eml"' } }) : notFound("mail");
  } },
  // 24 Dec 2026 (./mailLeft.ts): e-mails that became no invoice, for the people who handle invoices; never for a key or an agent.
  { method: "GET", path: "/v1/mail/no-invoice", summary: "E-mails sent to the company's address that brought no invoice, or left a file out, until a person says what they were (a signed-in owner or AP clerk; never a key): the state, a code for the reason and how many files were left. What a mail says is not here.", need: "ap", run: async (c) => {
    await mailPerson(c);
    return json(200, { items: await mailsLeft(c.env.sql, c.caller!.tenantId, c.now) });
  } },
  { method: "GET", path: "/v1/mail/{id}/summary", summary: "One of those e-mails, read from the stored (encrypted) message when asked: who sent it, its subject, its files with the reason each was left out, and its web links as text.", need: "ap", run: async (c) => {
    await mailPerson(c);
    const m = await mailSummary(c.env.sql, c.env.blobs, c.caller!.tenantId, c.params[0]!, c.now);
    return m === "none" ? notFound("mail") : m === "gone" ? err(410, "the stored e-mail is not there any more: ask the sender to send it again") : json(200, m);
  } },
  { method: "POST", path: "/v1/mail/{id}/settle", summary: "Say what such an e-mail was: { as: uploaded or not_invoice }. It leaves the list; who said so and when is kept. The first answer stands.", need: "ap", run: async (c) => {
    const by = await mailPerson(c);
    const b = await body(c, z.object({ as: z.enum(SETTLED_AS) }).strict(), 1_000);
    const out = await settleMail(c.env.sql, c.caller!.tenantId, c.params[0]!, { as: b.as, by, now: c.now });
    return out === "none" ? notFound("mail") : out === "open" ? err(409, "this e-mail is still on its way in") : json(200, { id: c.params[0], as: out.as });
  } },
  { method: "GET", path: "/v1/mail", summary: "Inbound e-mail waiting for the runner; paginated (limit, cursor).", need: "sync", run: async (c) => {
    const refused = await pqSyncGate(c, null);
    if (refused) return refused;
    // Mail that came in before the agreement gate (./pilotAgreement.ts) stays where it is, and is not handed out to be filed.
    await requireOwnInvoicesOpen(c.env.sql, c.caller!.tenantId, c.now);
    return json(200, await paged<Record<string, unknown>>(db(c), "inbound_mail", "id", { status: "queued" }, c.url.searchParams, (r) => r));
  } },
  { method: "GET", path: "/v1/mail/{id}/raw", summary: "One inbound e-mail, raw (RFC 822).", need: "sync", run: async (c) => {
    const refused = await pqSyncGate(c, null);
    if (refused) return refused;
    await requireOwnInvoicesOpen(c.env.sql, c.caller!.tenantId, c.now);
    const m = await db(c).one<{ blob_key: string }>("inbound_mail", { id: c.params[0]! });
    const bytes = m && (await c.env.blobs.get(m.blob_key));
    return m && bytes ? new Response(new Uint8Array(bytes), { status: 200, headers: { "content-type": "message/rfc822", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-disposition": `attachment; filename="${c.params[0]!.replace(/[^A-Za-z0-9_-]/g, "")}.eml"` } }) : notFound("mail");
  } },
  { method: "POST", path: "/v1/mail/{id}/done", summary: "The runner filed (done) or refused an inbound e-mail.", need: "sync", run: async (c) => {
    const text = await rawJson(c, 1_000_000);
    const refused = await pqSyncGate(c, text);
    if (refused) return refused;
    const b = await body(c, z.object({ status: z.enum(["done", "refused"]), note: z.string().max(500).optional() }).strict(), 1_000_000, text);
    const t = db(c);
    const m = await t.one<{ status: string }>("inbound_mail", { id: c.params[0]! });
    if (!m) return notFound("mail");
    // Only a queued message is marked, and only once (two runs filing it at once): the update takes it from queued,
    // so of two at once one changes it. The same answer again is fine; a different one is a conflict.
    const changed = await t.change(t.update("inbound_mail", { id: c.params[0]!, status: "queued" }, { status: b.status, note: b.note ?? null }));
    if (!changed) {
      const now = await t.one<{ status: string }>("inbound_mail", { id: c.params[0]! });
      if (now?.status !== b.status) return err(409, `this e-mail is already ${now?.status ?? "gone"}`);
    }
    return json(200, { id: c.params[0], status: b.status });
  } },

  { method: "GET", path: "/v1/audit/checkpoint-keys", summary: "The public keys that sign the company's audit checkpoints in Purser Cloud's engine (raw, base64url): since 30 Nov each checkpoint is hybrid, signed with Ed25519 and ML-DSA-65 (FIPS 204), and both keys are listed, each with its algorithm, key id and when it was first seen: with the audit.checkpoint events the company's signed webhook receives, enough to check its ledger outside Purser (npm run verify-audit -- --trust <Ed25519 key>,<ML-DSA-65 key>). Public by nature; empty while checkpoints are off.", need: "read", run: async (c) => {
    let rows: { key_id: string; public_key: string; first_seen: string }[];
    try { rows = await c.env.sql.all("SELECT key_id, public_key, first_seen FROM engine_checkpoint_keys WHERE tenant_id = ? ORDER BY first_seen, key_id", [c.caller!.tenantId]); } catch { rows = []; }
    // An Ed25519 key is 32 bytes (43 base64url characters); an ML-DSA-65 key 1952 (2603); since 4 Dec an ML-DSA-87 key 2592 (3456).
    const keys = rows.map((k) => ({ ...k, algorithm: k.public_key.length === 43 ? "Ed25519" : k.public_key.length === 3456 ? "ML-DSA-87" : "ML-DSA-65" }));
    const pqNow = [...keys].reverse().find((k) => k.algorithm !== "Ed25519")?.algorithm ?? "ML-DSA-65";
    const anchor = await c.env.sql.first<{ key_id: string; n: number }>("SELECT key_id, n FROM engine_checkpoint_anchors WHERE tenant_id = ?", [c.caller!.tenantId]).catch(() => null);
    return json(200, { algorithm: `Ed25519 + ${pqNow}`, sig_scheme: `ed25519+${pqNow.toLowerCase()}`, keys, current: anchor?.key_id ?? null, latest_n: anchor?.n ?? null });
  } },
  { method: "GET", path: "/v1/security/events", summary: "What happened to the company's access: owner recoveries, staged exports and their downloads; the newest 200 at most (limit, up to 200), newest last; more: true when older ones were left out, read them with before (the at of the oldest one held).", need: "admin", run: async (c) => {
    // A hard cap (P11-036, test/cloud-list-caps.test.ts): the newest ones, whatever limit is asked.
    const limit = Math.max(1, Math.min(200, Number(c.url.searchParams.get("limit") ?? 200) || 200));
    const before = c.url.searchParams.get("before");
    if (before !== null && !/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(before)) return err(400, "before is a time like 2026-12-11T09:00:00.000Z (the at of the oldest event you hold)");
    const rows = await db(c).select<{ id: string; at: string; kind: string; actor: string; detail_json: string }>("security_events", before ? { at: { op: "<", v: before } } : {}, { order: ["at", "id"], desc: true, limit: limit + 1 });
    const page = rows.slice(0, limit).reverse();
    return json(200, { items: page.map((r) => ({ id: r.id, at: r.at, kind: r.kind, actor: r.actor, detail: JSON.parse(r.detail_json) as unknown })), more: rows.length > limit });
  } },
  { method: "GET", path: "/v1/security/posture", summary: "Purser Security's command centre: Purser Sentinel's design score (built and tested) and operation score (switched on and verified live), each security layer's status as its evidence gives it, the drift alarms and the advisor's advice (security/record/sentinel.json, advice only); each defence layer's score and status under one rule (src/sentinel/layers.ts), the open findings with their evidence and the person who approves each proposal, the post-quantum coverage of the CBOM and Purser Sentinel's latest briefing, as recorded in the repository (security/record/), with this company's runtime layer scored now from its own signals (?hours=, 24 by default, at most 168). A signed-in owner only; never another company's signals; it changes nothing.", need: "admin", run: async (c) => {
    securityOwner(c);
    return json(200, await postureOf(c));
  } },
  { method: "GET", path: "/v1/security/posture/device", summary: "Purser Sentinel's posture for the workstation's Purser Cloud app: what GET /v1/security/posture answers, read with a Sentinel posture key (POST /v1/security/posture-keys), which reads this and nothing else, for its own company only; or by a signed-in owner. It changes nothing.", need: "read", run: async (c) => {
    if (c.caller!.purpose !== POSTURE_KEY_PURPOSE) securityOwner(c);
    return json(200, await postureOf(c));
  } },
  { method: "POST", path: "/v1/security/posture-keys", summary: "Make a Sentinel posture key for the workstation's Purser Cloud app: { name, expires_in_days? (at most 90) }. The key has the read scope and reads GET /v1/security/posture/device only, for this company only; it never writes, pays, approves or reads anything else. A signed-in owner after a fresh passkey assertion (x-purser-step-up), never a key; every owner is told. Returned once; revoked with DELETE /v1/keys/{id}.", need: "admin", run: async (c) => {
    securityOwner(c);
    const b = await body(c, z.object({ name: z.string().min(1).max(80), expires_in_days: z.number().int().min(1).max(POSTURE_KEY_MAX_DAYS).optional() }).strict(), 2_000);
    const k = await newApiKey(db(c), { name: b.name, scopes: ["read"], caller: c.caller!, expiresInDays: b.expires_in_days ?? POSTURE_KEY_MAX_DAYS, purpose: POSTURE_KEY_PURPOSE, now: c.now });
    // In the security events and told to every owner (the event's detail: the key's id, name and end; never its secret).
    await tellWhoHears(c, "security.posture_key_made", { key_id: k.id, name: b.name.slice(0, 80), expires_at: k.expires_at }, true);
    return json(201, { id: k.id, api_key: k.key, scopes: ["read"], purpose: POSTURE_KEY_PURPOSE, expires_at: k.expires_at, note: "shown once" });
  } },
  { method: "POST", path: "/v1/security/auditor-keys", summary: "Make an external auditor key (P14-023): { name, expires_in_days? (at most 30, the default) }. The key has the read scope and reads the company's /v1 read API (GETs) only: it never writes, proposes, pays, exports everything or makes a key, and it ends by itself. A signed-in owner's, with a fresh passkey assertion; every owner told. The key is shown once.", need: "admin", run: async (c) => {
    securityOwner(c);
    const b = await body(c, z.object({ name: z.string().min(1).max(80), expires_in_days: z.number().int().min(1).max(AUDITOR_KEY_MAX_DAYS).optional() }).strict(), 2_000);
    const k = await newApiKey(db(c), { name: b.name, scopes: ["read"], caller: c.caller!, expiresInDays: b.expires_in_days ?? AUDITOR_KEY_MAX_DAYS, purpose: AUDITOR_KEY_PURPOSE, now: c.now });
    // In the security events and told to every owner (the key's id, name and end; never its secret).
    await tellWhoHears(c, "security.auditor_key_made", { key_id: k.id, name: b.name.slice(0, 80), expires_at: k.expires_at }, true);
    return json(201, { id: k.id, api_key: k.key, scopes: ["read"], purpose: AUDITOR_KEY_PURPOSE, expires_at: k.expires_at, note: "shown once" });
  } },
  { method: "POST", path: "/v1/security/flow-keys", summary: `Make a flow key, for the company's flows in Microsoft Power Automate or another no-code tool (docs/integrations/power-automate.md): { name, expires_in_days? (90 unless said, at most ${FLOW_KEY_MAX_DAYS}) }. It calls GET /v1/flow/waiting, /v1/flow/held and /v1/flow/open and POST /v1/flow/documents and nothing else, for this company only: it never approves, signs, pays, proposes, releases an invoice or reads or changes a setting. A signed-in owner's, with a fresh passkey assertion; every owner told. The key is shown once; revoked with DELETE /v1/keys/{id}.`, need: "admin", run: async (c) => {
    securityOwner(c);
    const b = await body(c, FLOW_BODIES["POST /v1/security/flow-keys"], 2_000);
    const k = await newApiKey(db(c), { name: b.name, scopes: ["read"], caller: c.caller!, ...(b.expires_in_days ? { expiresInDays: b.expires_in_days } : {}), purpose: FLOW_KEY_PURPOSE, now: c.now });
    // In the security events and told to every owner (the key's id, name and end; never its secret).
    await tellWhoHears(c, "security.flow_key_made", { key_id: k.id, name: b.name.slice(0, 80), expires_at: k.expires_at }, true);
    return json(201, { id: k.id, api_key: k.key, scopes: ["read"], purpose: FLOW_KEY_PURPOSE, expires_at: k.expires_at, note: "shown once" });
  } },
  { method: "POST", path: "/v1/security/device-attest-keys", summary: "Make a device-attest key for one Purser OS laptop's attestation timer: { device, name, expires_in_days? (at most 90) }. The key is bound to that device: it calls POST /v1/engine/notary/devices/{device}/nonce and .../attest for that device only, and those two routes take no other caller (not an admin key, not a session); it never writes, pays, approves or reads anything else, for this company only. A signed-in owner after a fresh passkey assertion (x-purser-step-up), never a key; refused (409) for a device a lost-laptop report named; every owner is told. A lost-laptop report for the device revokes it. Returned once; revoked with DELETE /v1/keys/{id}.", need: "admin", run: async (c) => {
    if (c.caller!.kind !== "session" || c.caller!.role !== "owner" || c.caller!.via) throw new AuthError(403, "only a signed-in owner makes a device-attest key, with their passkey; a key cannot");
    const b = await body(c, z.object({ device: z.string().regex(DEVICE_NAME), name: z.string().min(1).max(80), expires_in_days: z.number().int().min(1).max(DEVICE_ATTEST_KEY_MAX_DAYS).optional() }).strict(), 2_000);
    await c.env.sql.exec(DEVICE_REVOCATIONS);
    const lost = await c.env.sql.first<{ device: string }>("SELECT device FROM device_revocations WHERE tenant_id = ? AND device = ? LIMIT 1", [c.caller!.tenantId, b.device]);
    if (lost) return err(409, `${b.device} was reported lost: it gets no device-attest key`);
    const purpose = `${DEVICE_ATTEST_PREFIX}${b.device}` as const;
    const k = await newApiKey(db(c), { name: b.name, scopes: ["read"], caller: c.caller!, expiresInDays: b.expires_in_days ?? DEVICE_ATTEST_KEY_MAX_DAYS, purpose, now: c.now });
    await tellWhoHears(c, "security.device_attest_key_made", { key_id: k.id, device: b.device, name: b.name.slice(0, 80), expires_at: k.expires_at }, true);
    return json(201, { id: k.id, api_key: k.key, scopes: ["read"], purpose, device: b.device, expires_at: k.expires_at, note: "shown once" });
  } },
  { method: "POST", path: "/v1/security/device-read-keys", summary: "Make a reading key for one Purser OS laptop: { device, name, expires_in_days? (at most 90) }. The laptop's desk reads the money agents' decisions, the payments that wait and the books with it: the reading tools at POST /mcp, GET /v1/engine/proposals/{id}/terms, GET /v1/security/device-attestation and GET /v1/pilot/progress, and nothing else, for this company only. It never approves, pays, proposes or changes anything. A signed-in owner after a fresh passkey assertion (x-purser-step-up), never a key; refused (409) for a device a lost-laptop report named; every owner is told. A lost-laptop report for the device revokes it. Returned once; revoked with DELETE /v1/keys/{id}.", need: "admin", run: async (c) => {
    if (c.caller!.kind !== "session" || c.caller!.role !== "owner" || c.caller!.via) throw new AuthError(403, "only a signed-in owner makes a laptop's reading key, with their passkey; a key cannot");
    const b = await body(c, z.object({ device: z.string().regex(DEVICE_NAME), name: z.string().min(1).max(80), expires_in_days: z.number().int().min(1).max(DEVICE_READ_KEY_MAX_DAYS).optional() }).strict(), 2_000);
    await c.env.sql.exec(DEVICE_REVOCATIONS);
    const lost = await c.env.sql.first<{ device: string }>("SELECT device FROM device_revocations WHERE tenant_id = ? AND device = ? LIMIT 1", [c.caller!.tenantId, b.device]);
    if (lost) return err(409, `${b.device} was reported lost: it gets no reading key`);
    const purpose = `${DEVICE_READ_PREFIX}${b.device}` as const;
    const k = await newApiKey(db(c), { name: b.name, scopes: ["read"], caller: c.caller!, expiresInDays: b.expires_in_days ?? DEVICE_READ_KEY_MAX_DAYS, purpose, now: c.now });
    // A lost report recorded while the key was made revoked the laptop's keys before this one was there: it ends here.
    const late = await c.env.sql.run("UPDATE api_keys SET revoked_at = ? WHERE tenant_id = ? AND id = ? AND EXISTS (SELECT 1 FROM device_revocations WHERE tenant_id = ? AND device = ?)", [c.now.toISOString(), c.caller!.tenantId, k.id, c.caller!.tenantId, b.device]);
    if (late.changes) return err(409, `${b.device} was reported lost: it gets no reading key`);
    await tellWhoHears(c, "security.device_read_key_made", { key_id: k.id, device: b.device, name: b.name.slice(0, 80), expires_at: k.expires_at }, true);
    return json(201, { id: k.id, api_key: k.key, scopes: ["read"], purpose, device: b.device, expires_at: k.expires_at, note: "shown once" });
  } },
  { method: "GET", path: "/v1/security/device-attestation", summary: "The last attestation of the laptop that asks (X-591-053), for its own desk: { device, as_of, pinned, latest: { ok, at, max_age_seconds, reason } or null, counts_now, reported_lost }, the engine's own verdict on its TPM quote, never the laptop's word; pinned false when no policy of it is registered. That laptop's own reading key only (POST /v1/security/device-read-keys); an owner reads every laptop at GET /v1/engine/notary/devices.", need: "read", run: async (c) => {
    const device = deviceOfReadKey(c.caller!.purpose);
    if (!device) return err(403, "only a laptop's own reading key asks for its attestation; an owner reads every laptop at GET /v1/engine/notary/devices");
    const engine = c.env.engine?.(c.caller!.tenantId);
    if (!engine) return err(404, "no engine for this company");
    const v = (await engine.notaryDeviceView()).find((x) => x.device === device);
    await c.env.sql.exec(DEVICE_REVOCATIONS);
    const lost = v?.reported_lost || !!(await c.env.sql.first<{ device: string }>("SELECT device FROM device_revocations WHERE tenant_id = ? AND device = ? LIMIT 1", [c.caller!.tenantId, device]));
    return json(200, { device, as_of: c.now.toISOString(), pinned: !!v, latest: v?.latest ?? null, counts_now: !!v && v.counts_now && !lost, reported_lost: lost });
  } },
  { method: "GET", path: "/v1/security/guard", summary: "Sentinel Guard for this company (docs/security/sentinel-guard.md): its open incidents, the actions it took (hold a payment, pause an agent, freeze a payee, require a step-up, alert the owners, open an incident; each with the detector finding behind it and whether it still stands), the proposals waiting for an owner (an emergency stop is only ever proposed: an owner pulls it with the passkey), its daily canary and drift alarm, and whether its log chains. A signed-in owner or the CFO; read only.", need: "read", was: "admin", run: async (c) => {
    guardReader(c);
    return json(200, await guardView(c.env.sql, c.caller!.tenantId, c.now, { triage: c.env.guard?.triage ?? false, modelSetting: c.env.guard?.model }));
  } },
  { method: "POST", path: "/v1/security/guard/{id}/undo", summary: "Undo one of Sentinel Guard's actions (a hold, a pause, a frozen payee, a step-up) or dismiss one of its proposals: a signed-in owner, after a fresh passkey assertion (x-purser-step-up; the sign-in alone does not count), never a key and never the guard. The CFO may, the same way, only what a possible takeover stopped while the owner who should look lost their access, and an agent's unusual payment that was held. Answers { undone }; it is in the guard's log and the security events, and every owner is told. 409 when it no longer stands, or when it is not this person's to let go.", need: "read", was: "admin", run: async (c) => {
    guardReader(c);
    // The router let this through only with a fresh passkey assertion of this signed-in person (./stepUp.ts ASSERTION_ROUTES).
    // Its verified_at is when the step-up token was issued (signed in it), not now: the engine judges its freshness again.
    const issued = c.caller!.kind === "session" ? await stepUpIssuedAt(c.env.sessionSecret, c.req, c.caller!) : null;
    const proof = issued ? { kind: "passkey" as const, tenant: c.caller!.tenantId, person: c.caller!.principal, verified_at: issued.toISOString(), role: c.caller!.role } : null;
    const out = await undoGuard({ sql: c.env.sql, outbound: c.env.outbound, alerts: c.env.alerts, retryDelayMs: c.env.retryDelayMs, engine: c.env.engine }, c.caller!.tenantId, c.params[0]!, proof, c.now);
    if (!out.ok) return err(out.code === "not_found" ? 404 : out.code === "passkey_required" ? 403 : 409, out.why);
    await tellWhoHears(c, "guard.undone", { id: out.id }, false);
    return json(200, { undone: out.id });
  } },
  { method: "GET", path: "/v1/security/key-use", summary: "How often the company's approval keys signed, and how often its data keys were opened with this cloud's sealing key, per key and day in the last 90 days: { items: [{ kind (approval, sealing), key_id (the public credential id, or the sealing key's public id), day, uses, last_at, unusual (asleep, burst or null) }] }. Counts only: no person, amount or key. A signed-in owner only.", need: "admin", run: async (c) => {
    securityOwner(c);
    return json(200, { items: await keyUseOf(c.env.sql, c.caller!.tenantId, c.now) });
  } },
  { method: "GET", path: "/v1/security/signals", summary: "This company's runtime signals for Purser Security, as purser.runtime-signals/v1 (src/sentinel/runtime.ts): failed passkey attempts, canary trips, structuring holds, webhook signatures that failed, rate-limit hits and integrity alarms in the window (?hours=, 24 by default, at most 168): counts, the busiest hour, the last time, the newest events by kind and time. An aggregate: no address, person or detail. A signed-in owner only; npm run purser-security -- --signals <file> reads it.", need: "admin", run: async (c) => {
    securityOwner(c);
    return json(200, await runtimeSignals(c.env.sql, db(c), c.caller!.tenantId, c.now, signalHours(c)));
  } },
  { method: "GET", path: "/v1/waiting", summary: "What one person made less strict and that waits a day, or for a second person: settings (Ask again before sensitive changes off, the networks for API keys or the passkey models cleared or widened, the runner's post-quantum proof off, the evidence bucket removed) and signed payment rules. { items: [{ id, kind, what, changes: [{ key, label, from, to }], asked_by, asked_by_name, asked_at, starts_at, statement, mine, can_confirm, why_not }], others: [{ id, name }] }: too_new, you can stop it but not start it, because you decide here (or have your passkey) for less than a day before it was asked for; asker_new, nobody can, because who asked was; others are the owners and CFOs with a passkey besides you, now or within the last day; none, and a change starts at once. A signed-in owner or CFO only; never a key.", need: "read", run: async (c) =>
    json(200, await waitingList(c.env, c.caller!, c.now)) },
  { method: "POST", path: "/v1/waiting/{id}/confirm", summary: "Start a waiting change now, as the second person: { credential_id, assertion }, your own passkey's signature over the item's statement (challenge SHA-256 of \"purser/second-person/v1\" and the statement's SHA-256; no sign-in or approval passes as it). An owner or the CFO who already decided here, with that same passkey, a day before the change was asked for (409 too_new), never who asked for it or an account with their name (409 own_change), not while who asked was just given another name (409 asker_renamed) or was here, or had a passkey, for less than a day (409 asker_new), and never a key. The signature is kept with the change; every owner and CFO is told.", need: "read", run: async (c) => {
    requireDecider(c.caller!);
    const b = await body(c, ConfirmWaitBody, 20_000);
    return json(200, await confirmWaiting(c.env, c.caller!, c.params[0]!, b, { rpId: c.env.rpId, origin: c.env.origin, now: c.now }));
  } },
  { method: "POST", path: "/v1/waiting/{id}/stop", summary: "Stop a waiting change: it never starts and the stricter setting stays. Any signed-in owner or CFO, also who asked for it; never a key. Every owner and CFO is told.", need: "read", run: async (c) => json(200, await stopWaiting(c.env, c.caller!, c.params[0]!, c.now)) },
  { method: "GET", path: "/v1/changes", summary: "Changes an API key proposed (a key, a person, a passkey enrolment, an erasure): each waits for a signed-in owner's fresh passkey assertion, a day at most. { items: [{ id, route, params, body, proposed_by, proposed_at, expires_at, status, decided_by, decided_at, result_status }] }, newest first. body is null once the change is confirmed, refused or expired and forgotten: what was asked names people.", need: "admin", run: async (c) =>
    json(200, { items: await listChanges(c.env.sql, c.caller!.tenantId, c.now) }) },
  { method: "POST", path: "/v1/changes/{id}/challenge", summary: "The passkey challenge that confirms this change and no other (a signed-in owner; never a key): derived from the change's id and its MAC, one use, five minutes. Answers { challenge_id, challenge, expires_at }; the passkey signs it as a sign-in challenge.", need: "admin", run: async (c) => {
    if (c.caller!.kind !== "session" || c.caller!.role !== "owner" || c.caller!.via) throw new AuthError(403, "only a signed-in owner confirms a change a key proposed, with their passkey");
    return json(200, await changeChallenge(c.env.sql, { tenantId: c.caller!.tenantId, id: c.params[0]!, macKey: c.env.sessionSecret, now: c.now }));
  } },
  { method: "POST", path: "/v1/changes/{id}/confirm", summary: "Confirm a change an API key proposed: a signed-in owner (never a key), with { challenge_id, credential_id, assertion }: their own passkey's assertion over this change's own challenge (POST /v1/changes/{id}/challenge), so one assertion confirms one change. It runs once, as the owner who confirms it, with the body that was proposed; the route's own answer is returned (a new key's secret, an invite link: to this owner, never to the key that asked). 409 for one already confirmed, refused, expired, tampered, or signed for another change.", need: "admin", run: async (c) => {
    if (c.caller!.kind !== "session" || c.caller!.role !== "owner" || c.caller!.via) throw new AuthError(403, "only a signed-in owner confirms a change a key proposed, with their passkey");
    const b = await body(c, z.object({ challenge_id: z.string().min(1).max(64), credential_id: z.string().min(1).max(256), assertion: z.object({ authenticatorData: z.string().max(4096), clientDataJSON: z.string().max(4096), signature: z.string().max(4096) }).strict() }).strict(), 20_000);
    const row = await db(c).one<{ confirm_challenge: string | null }>("pending_changes", { id: c.params[0]! });
    if (!row) return notFound("change");
    if (row.confirm_challenge !== b.challenge_id) throw new ChangeRefused(409, "change_challenge_mismatch", "this confirmation was signed for another change, or no challenge was issued for this one (POST /v1/changes/{id}/challenge)");
    // What it makes counts as if the owner asked for it now (./companyQuota.ts); refused, it goes on waiting.
    const asked = await db(c).one<ChangeRow>("pending_changes", { id: c.params[0]! }), tooMany = asked && await quotaRefusal(c.env.sql, c.caller!, asked.route, viewOf(asked, c.now).params, c.now);
    if (tooMany) return overQuota(tooMany, c.now);
    await stepUpAssertion(c.env.sql, { purpose: "change", caller: c.caller!, challengeId: b.challenge_id, credentialId: b.credential_id, assertion: b.assertion, rpId: c.env.rpId, origin: c.env.origin, now: c.now });
    const change = await takeChange(c.env.sql, c.caller!.tenantId, c.params[0]!, c.caller!.principal, c.now, { macKey: c.env.sessionSecret, challengeId: b.challenge_id });
    return runConfirmedChange(c, change);
  } },
  { method: "POST", path: "/v1/changes/{id}/reject", summary: "Refuse a change an API key proposed: any owner, or the key that proposed it. It runs never. Answers { change }.", need: "admin", run: async (c) => {
    const caller = c.caller!;
    const row = await db(c).one<{ proposed_by: string }>("pending_changes", { id: c.params[0]! });
    if (!row) return notFound("change");
    if (caller.kind === "key" ? row.proposed_by !== caller.principal : caller.role !== "owner") return err(403, "a change is refused by an owner, or withdrawn by the key that proposed it");
    const out = await rejectChange(c.env.sql, caller.tenantId, c.params[0]!, caller.principal, c.now);
    await tellOwners(c, "change.rejected", { change: out.id, route: out.route, proposed_by: out.proposed_by });
    return json(200, { change: out });
  } },
  { method: "GET", path: "/v1/security/ip-allowlist", summary: "The networks the company's API keys may call from: { cidrs } (CIDR ranges; [] when none is set, and keys work from anywhere). Sessions are not held to it.", need: "admin", run: async (c) => {
    const l = await keyAllowlist(c.env.sql, c.caller!.tenantId);
    return json(200, { cidrs: l.cidrs, updated_at: l.updated_at, updated_by: l.updated_by, enforced: l.cidrs.length > 0 });
  } },
  { method: "POST", path: "/v1/security/ip-allowlist", summary: "Set the networks the company's API keys may call from: { cidrs } of at most 50 IPv4 or IPv6 addresses or CIDR ranges (none wider than /8, or /32 for IPv6); [] clears it. Set, a key call from any other address, or with none, is refused (403 ip_not_allowed). A signed-in owner, after a fresh passkey assertion (x-purser-step-up); never a key. Every owner is told.", need: "admin", run: async (c) => {
    if (c.caller!.kind !== "session" || c.caller!.role !== "owner" || c.caller!.via) throw new AuthError(403, "only a signed-in owner sets the network the company's keys may call from, with their passkey");
    const b = await body(c, AllowlistBody, 4_000);
    const wait = await waits(c, "ip_allowlist", [...new Set(b.cidrs.map(normalRange))]);
    if (wait) return json(202, { cidrs: (await keyAllowlist(c.env.sql, c.caller!.tenantId)).cidrs, enforced: true, waiting: wait });
    const out = await setKeyAllowlist(c.env.sql, c.caller!.tenantId, b.cidrs, c.caller!.principal, c.now);
    await tellOwners(c, out.cidrs.length ? "security.ip_allowlist_set" : "security.ip_allowlist_cleared", { ranges: out.cidrs.join(" ") || null });
    return json(200, { cidrs: out.cidrs, enforced: out.cidrs.length > 0 });
  } },
  { method: "GET", path: "/v1/security/passkey-aaguids", summary: "The models of authenticator the company enrols approval keys from (P08-006): { aaguids, enforced } ([] when none is set, and any passkey may be enrolled). The AAGUID is the authenticator's own claim (attestation none): the list keeps honest devices of the wrong kind out, and proves nothing against a forged claim.", need: "admin", run: async (c) => {
    const l = await passkeyAaguids(c.env.sql, c.caller!.tenantId);
    return json(200, { aaguids: l.aaguids, updated_at: l.updated_at, updated_by: l.updated_by, enforced: l.aaguids.length > 0 });
  } },
  { method: "POST", path: "/v1/security/passkey-aaguids", summary: "Set the models of authenticator approval keys may be enrolled from: { aaguids } of at most 32 AAGUIDs (never the all-zero one, which names no model); [] clears it. Set, a new approval passkey (POST /v1/engine/passkey/finish) or security key (POST /v1/engine/security-key/finish) stating any other AAGUID, or none readable, is refused (403 aaguid_not_allowed) and every owner is told; keys already active stay. A signed-in owner, after a fresh passkey assertion (x-purser-step-up); never a key. Every owner is told.", need: "admin", run: async (c) => {
    if (c.caller!.kind !== "session" || c.caller!.role !== "owner" || c.caller!.via) throw new AuthError(403, "only a signed-in owner sets the models of authenticator the company's approval keys come from, with their passkey");
    const b = await body(c, AaguidBody, 4_000);
    const wait = await waits(c, "passkey_aaguids", [...new Set(b.aaguids.map(normalAaguid))]);
    if (wait) return json(202, { aaguids: (await passkeyAaguids(c.env.sql, c.caller!.tenantId)).aaguids, enforced: true, waiting: wait });
    const out = await setPasskeyAaguids(c.env.sql, c.caller!.tenantId, b.aaguids, c.caller!.principal, c.now);
    await tellOwners(c, out.aaguids.length ? "security.passkey_aaguids_set" : "security.passkey_aaguids_cleared", { aaguids: out.aaguids.join(" ") || null });
    return json(200, { aaguids: out.aaguids, enforced: out.aaguids.length > 0 });
  } },
  { method: "GET", path: "/v1/keys", summary: "The company's API keys (never their secrets); paginated (limit, cursor).", need: "admin", run: async (c) => json(200, await paged<Record<string, unknown>>(db(c), "api_keys", "id", {}, c.url.searchParams, withoutSecret)) },
  { method: "POST", path: "/v1/keys", summary: "A new API key; returned once. With dpop_jkt it is bound to a program's own key pair (RFC 9449): each request then sends Authorization: DPoP and a proof signed with the private half, and the key alone opens nothing.", need: "admin", run: async (c) => {
    const b = await body(c, KeyBody);
    // The person behind the new key is the person behind the caller (a key made by a key inherits it), so erasing that
    // person revokes the whole chain.
    // A key an API key proposed and an owner confirmed (A4f): still that key's child, bounded by its scope and expiry.
    let onBehalfOf: { keyId: string; scopes: Set<Scope> } | undefined;
    if (c.proposedBy) {
      const p = await db(c).one<{ scopes: string }>("api_keys", { id: c.proposedBy });
      if (!p) return err(409, "the key that proposed this key no longer exists; no key was made");
      onBehalfOf = { keyId: c.proposedBy, scopes: new Set(p.scopes.split(" ").filter((x): x is Scope => (SCOPES as string[]).includes(x))) };
    }
    const k = await newApiKey(db(c), { name: b.name, scopes: b.scopes, caller: c.caller!, ...(b.expires_in_days ? { expiresInDays: b.expires_in_days } : {}), now: c.now, ...(onBehalfOf ? { onBehalfOf } : {}), ...(b.dpop_jkt ? { jkt: b.dpop_jkt } : {}) });
    return json(201, { id: k.id, api_key: k.key, expires_at: k.expires_at, note: "shown once", ...(b.dpop_jkt ? { dpop_jkt: b.dpop_jkt } : {}) });
  } },
  { method: "POST", path: "/v1/keys/{id}/pq-channel", summary: "Pin a runner's hybrid public key (Ed25519 and ML-DSA-65, base64url: { ed25519, ml_dsa_65 }) to one of the company's sync keys, once. From then on every sync request with that key must carry the runner's proof (x-purser-pq-channel). A new runner key means a new API key.", need: "admin", run: async (c) => {
    // The key first (404 for one this company does not hold), then the body.
    if (!(await db(c).one("api_keys", { id: c.params[0]! }))) return notFound("API key");
    const b = await body(c, PinBody, 4_000);
    try {
      return json(201, await pinRunnerKey(c.env.sql, c.caller!.tenantId, c.params[0]!, b, c.caller!.principal, c.now));
    } catch (e) {
      if (e instanceof ChannelPinRefused) return err(e.status, e.message);
      throw e;
    }
  } },
  { method: "GET", path: "/v1/security/sync-pq", summary: "Whether the company requires the runner's post-quantum proof on every sync request (required: true for every company made from 4 Dec 2026).", need: "admin", run: async (c) =>
    json(200, { required: await syncPqRequired(c.env.sql, c.caller!.tenantId) }) },
  { method: "POST", path: "/v1/security/sync-pq", summary: "Require the runner's post-quantum sync proof, or stop requiring it: { required: boolean }. Requiring it is a tightening any admin may make; stopping is a loosening only a signed-in owner makes, with a fresh passkey check (x-purser-step-up).", need: "admin", run: async (c) => {
    const b = await body(c, z.object({ required: z.boolean() }).strict(), 1_000);
    if (!b.required) {
      if (c.caller!.kind !== "session" || c.caller!.role !== "owner" || c.caller!.via) throw new AuthError(403, "only a signed-in owner stops requiring the post-quantum sync proof, with their passkey (a loosening)");
      if (!(await freshPasskey(c.env.sessionSecret, c.req, c.caller!, c.now, { signIn: false }))) throw new StepUpRequired();
    }
    const wait = await waits(c, "sync_pq", b.required);
    if (wait) return json(202, { required: true, waiting: wait });
    const out = await setSyncPqRequired(c.env.sql, c.caller!.tenantId, b.required, c.caller!.principal, c.now, `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`);
    await tellWhoHears(c, b.required ? "security.sync_pq_required" : "security.sync_pq_optional", { setting: "Post-quantum proof on the runner's sync" }, false);
    return json(200, out);
  } },
  { method: "DELETE", path: "/v1/keys/{id}", summary: "Revoke an API key.", need: "admin", run: async (c) => {
    const t = db(c);
    const k = await t.one<{ revoked_at: string | null }>("api_keys", { id: c.params[0]! });
    if (!k) return notFound("key");
    // The keys it made go with it (red team round 4: they kept working after their maker's revoke).
    const children = await descendantKeys(t, c.params[0]!);
    const some = (ids: string[]) => Array.from({ length: Math.ceil(ids.length / 90) }, (_, i) => ids.slice(i * 90, i * 90 + 90)); // D1 takes 100 values a statement
    const iso = c.now.toISOString();
    // So do the invites they started (red team round 5: an invite outlived the key that made it).
    await t.apply([...(k.revoked_at ? [] : [t.update("api_keys", { id: c.params[0]! }, { revoked_at: iso })]),
      ...some(children).map((ids) => t.update("api_keys", { id: { in: ids }, revoked_at: null }, { revoked_at: iso })),
      ...some([c.params[0]!, ...children]).map((ids) => t.update("enrolments", { created_by: { in: ids }, used_at: null, cancelled_at: null }, { cancelled_at: iso }))]);
    return json(200, { id: c.params[0], revoked: true, also_revoked: children });
  } },
  { method: "GET", path: "/v1/users", summary: "The company's people and their roles, each with their last sign-in, their passkeys (a count), their linked accounts (linked_accounts: the providers) and deactivated_at (null: active); paginated (limit, cursor).", need: "admin", run: async (c) => {
    const page = await paged<Record<string, unknown>>(db(c), "users", "id", {}, c.url.searchParams, (r) => r);
    return json(200, { ...page, items: await withAccess(c.env.sql, c.caller!.tenantId, page.items as Record<string, unknown>[]) });
  } },
  { method: "GET", path: "/v1/users/{id}/role-rights", summary: "What this person would be able to do in each role, with everyone else as they are now (a signed-in owner): { roles: { owner, cfo, accountant, clerk, viewer } }, each a list of sentence names made from the same rights the API checks. For the line under the role before it is changed; changes nothing.", need: "admin", run: async (c) => {
    ownerPersonOnly(c, "reads who may do what");
    const rights = await rolesFor(c.env.sql, c.caller!.tenantId, c.params[0]!, c.now);
    return rights ? json(200, rights) : notFound("person");
  } },
  { method: "GET", path: "/v1/access-review.csv", summary: "The access review as CSV (a signed-in owner, with a fresh passkey assertion), the same list as GET /v1/access-review: one line per person, live API key, outside agent, link that works without a sign-in and place the company's data goes to (what it set, masked, never a secret, and the services of Purser's register that get company data), and a last line with the last sign-off and whether it was over this very list.", need: "admin", run: async (c) => {
    ownerPersonOnly(c, "exports the access review");
    const list = await accessList(c.env.sql, c.caller!.tenantId, c.now), told = await toldOf(c.env.sql, c.caller!.tenantId);
    c.audit.detail = { ...(c.audit.detail ?? {}), people: list.people.length };
    return new Response(accessReviewCsv(list, await lastSignOff(c.env.sql, c.caller!.tenantId), await accessFingerprint(list), (id) => told.get(id)?.at ?? null), { status: 200, headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="purser-access-review-${c.now.toISOString().slice(0, 10)}.csv"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  } },
  { method: "GET", path: "/v1/access-review", summary: "The access review (a signed-in owner, with a fresh passkey assertion, as the CSV): everyone who can reach the company now (people with their role, status, passkey ids, linked sign-in accounts and last sign-in; every live API key with its purpose and last use; outside agents: AI connector tokens, supplier agents' keys and agent passports with their end; the links that work without a sign-in: open invites, auditors' links, linked chats, ask-mail senders, and the CFO's signed mandates for agents), where someone here sends its data (outlets: webhook, Slack, Teams, alert addresses, phones, the evidence bucket, connected accounts; masked, never a secret), and the services of Purser's register that get company data (receivers: what each gets and where, whether it has to be switched on, and for Claude whether the company turned it off or can), the SHA-256 fingerprint of who has access and how, the last sign-off and when the next is due (90 days after it).", need: "admin", run: async (c) => {
    // Who has access is itself sensitive (as the CSV is): a signed-in owner, with a fresh passkey assertion.
    ownerPersonOnly(c, "reads the access review");
    const tenantId = c.caller!.tenantId;
    const list = await accessList(c.env.sql, tenantId, c.now);
    const last = await lastSignOff(c.env.sql, tenantId);
    // What each may do and when they were told of the AI's mistakes: beside the list, outside its fingerprint (./whoMay.ts, ./aiTold.ts).
    const told = await toldOf(c.env.sql, tenantId);
    return json(200, { ...list, may: await whoMay(c.env.sql, c.env.engine?.(tenantId) ?? null, tenantId, list.people, c.now), ai_told: Object.fromEntries(told), ai_told_version: AI_TOLD.version, register_as_of: REGISTER_AS_OF, fingerprint: await accessFingerprint(list), last_sign_off: last, due_at: await dueAt(c.env.sql, tenantId, last), every_days: REVIEW_EVERY_DAYS });
  } },
  { method: "POST", path: "/v1/access-review/challenge", summary: "Start an owner's sign-off of the access review (a signed-in owner): { fingerprint } as GET /v1/access-review showed it. Answers a one-time challenge for five minutes and the statement it stands for (the company, the owner, the fingerprint, the time, a nonce); the owner's passkey signs SHA-256(\"purser/access-review/v1\" ‖ SHA-256(statement)). 409 when the list changed since.", need: "admin", run: async (c) => {
    ownerPersonOnly(c, "signs the access review off");
    const sent = await body(c, z.object({ fingerprint: z.string().max(80) }).strict(), 1_000);
    try { return json(200, await reviewChallenge(c.env.sql, { tenantId: c.caller!.tenantId, userId: c.caller!.principal, fingerprint: sent.fingerprint, now: c.now })); }
    catch (e) { if (e instanceof ReviewRefused) return json(e.status, { error: e.message, code: e.code }); throw e; }
  } },
  { method: "POST", path: "/v1/access-review/sign-off", summary: "An owner signs the access review off: { challenge_id, credential_id, assertion }, their own passkey's signature over the statement POST /v1/access-review/challenge gave them. Verified here, recorded with the statement and the signature as a row of the company's audit trail (access_review.signed). A challenge serves once, for its company and owner; 409 when the list changed since; its tag is its own, so it is never a payment approval or a step-up. Changes nobody's access.", need: "admin", run: async (c) => {
    ownerPersonOnly(c, "signs the access review off");
    const sent = await body(c, z.object({ challenge_id: z.string().max(80), credential_id: z.string().max(400),
      assertion: z.object({ authenticatorData: z.string().max(4000), clientDataJSON: z.string().max(8000), signature: z.string().max(400) }).strict() }).strict(), 16_000);
    const me = await c.env.sql.first<{ display_name: string }>("SELECT display_name FROM users WHERE tenant_id = ? AND id = ?", [c.caller!.tenantId, c.caller!.principal]);
    try {
      const s = await signOff({ sql: c.env.sql, outbound: c.env.outbound, alerts: c.env.alerts, retryDelayMs: c.env.retryDelayMs }, { tenantId: c.caller!.tenantId, userId: c.caller!.principal, name: me?.display_name ?? "", challengeId: sent.challenge_id, credentialId: sent.credential_id, assertion: sent.assertion, rpId: c.env.rpId, origin: c.env.origin, now: c.now });
      c.audit.detail = { ...(c.audit.detail ?? {}), fingerprint: s.fingerprint };
      return json(200, { signed: s, due_at: new Date(Date.parse(s.at) + REVIEW_EVERY_DAYS * 86_400_000).toISOString() });
    } catch (e) {
      if (e instanceof ReviewRefused) return json(e.status, { error: e.message, code: e.code });
      throw e;
    }
  } },
  { method: "GET", path: "/v1/records/data", summary: "Your data, as the code keeps it: who gets it (each service of the register the compliance documents use, sorted for this company: always, on and theirs to switch off, or off; place: where it keeps the data, as far as the register records it), which changes are announced before they start, how long each kind stays (the constants the purge and the prunes use), what an erasure never touches (?lang=nl in Dutch), and for a signed-in owner (never a key) whether a legal hold is set. Reads only.", need: "read", run: async (c) => json(200, await yourData(c.env.sql, c.caller!.tenantId, c.caller!.kind === "session" && c.caller!.role === "owner", c.url.searchParams.get("lang") === "nl", await deploymentOf(c), c.now)) },
  { method: "POST", path: "/v1/records/proof", summary: "Start one file with all proof of a period (a signed-in owner, with a fresh passkey assertion): { period: 2026-11, 2026-Q4 or 2026, lang? }. Answers { id, period, done, of }; POST /v1/records/proof/{id}/next then makes it part by part. 409 chain_broken, with the row, when the audit log does not verify: then no file is made. Purser says what its records say; it is no audit opinion.", need: "admin", run: async (c) => {
    ownerPersonOnly(c, "takes the proof of a period");
    const b = await body(c, ProofBody, 1_000);
    c.audit.detail = { ...(c.audit.detail ?? {}), period: b.period };
    return proofAnswer(async () => json(201, await startProof(c.env.sql, c.env.blobs, c.env.engine?.(c.caller!.tenantId) ?? null, { tenantId: c.caller!.tenantId, by: c.caller!.principal, period: b.period, lang: b.lang ?? "en", now: c.now })));
  } },
  { method: "POST", path: "/v1/records/proof/{id}/next", summary: "Make the next part of a proof of a period, for the owner who started it (nobody else: 404): { status: building, done, of } until { status: ready, url, files, bytes, signed }; the url is good once, for 15 minutes. That it was made is in the company's security events before the url is given (503 not_told when it could not be written: ask again), and every owner is told.", need: "admin", run: async (c) => {
    ownerPersonOnly(c, "takes the proof of a period");
    return proofAnswer(async () => json(200, await nextPart(c.env, c.env.engine?.(c.caller!.tenantId) ?? null, { tenantId: c.caller!.tenantId, by: c.caller!.principal, id: c.params[0]!, now: c.now })));
  } },
  { method: "GET", path: "/v1/records/digests", summary: "The monthly reports kept for the company (an owner), newest first: month, when made, SHA-256; whether this cloud can send e-mail (mail_ready) and whether the report's e-mail is on; and this month so far, read now from the company's records (not kept).", need: "admin", run: async (c) => {
    const tenantId = c.caller!.tenantId;
    return json(200, { items: await keptDigests(c.env.sql, tenantId), mail_ready: mailReady(c.env), mail_on: mailReady(c.env) && await digestMailOn(c.env.sql, tenantId), this_month: await buildDigest(c.env.sql, tenantId, monthOf(c.now)) });
  } },
  { method: "GET", path: "/v1/records/digests/{month}", summary: "One kept monthly digest (YYYY-MM): what was paid and who signed it, what was held and why, the limits and suppliers that changed, the exports of the company's data; with its SHA-256.", need: "admin", run: async (c) => {
    const month = c.params[0]!;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new BadRequest("month is YYYY-MM");
    const d = await keptDigest(c.env.sql, c.caller!.tenantId, month);
    return d ? json(200, d) : err(404, "no digest kept for that month");
  } },
  { method: "POST", path: "/v1/records/digest-mail", summary: "Switch the monthly report's e-mail on or off (a signed-in owner, with a fresh passkey assertion): { on }. Written to every owner's security events and mailed where mail is set, whichever way; the report stays in the portal either way. 409 when this cloud sends no e-mail.", need: "admin", run: async (c) => {
    ownerPersonOnly(c, "switches the digest's e-mail");
    const b = await body(c, z.object({ on: z.boolean() }).strict(), 200);
    try {
      const r = await setDigestMail({ sql: c.env.sql, outbound: c.env.outbound, alerts: c.env.alerts, retryDelayMs: c.env.retryDelayMs }, { tenantId: c.caller!.tenantId, userId: c.caller!.principal, on: b.on, now: c.now });
      c.audit.detail = { ...(c.audit.detail ?? {}), mail_on: b.on };
      return json(200, r);
    } catch (e) { if (e instanceof DigestRefused) return json(e.status, { error: e.message, code: e.code }); throw e; }
  } },
  { method: "POST", path: "/v1/users/{id}/deactivate", summary: "Deactivate a person (a signed-in owner, with a fresh passkey assertion). First their approval keys are revoked and what they signed that has not run goes back for a new signature (502 and nothing changed when the engine cannot be reached); then their sessions end, every API key behind them is revoked, their open invites are cancelled and their own e-mail address leaves the alert targets (alert_targets_left: who else hears, masked, for the owner to look at); they cannot sign in until an owner reactivates them. A deactivated CFO still counts as the company's CFO: no owner gains the approval. Never the company's last owner who can sign in, the caller included.", need: "admin", run: async (c) => {
    ownerPersonOnly(c, "deactivates a person");
    const id = c.params[0]!;
    c.audit.detail = { ...(c.audit.detail ?? {}), person: id, ...(await roleBefore(c, id)) };
    // Checked first, then the engine revokes the person's approval keys (and sends back what they signed that has not
    // run), and only then is the deactivation written (money-path review, 12 Dec 2026, as offboarding does): an engine
    // that cannot be reached leaves nothing changed, never a deactivated person whose approval keys still sign.
    await precheckPersonChange(c.env.sql, { tenantId: c.caller!.tenantId, userId: id, change: "deactivate" });
    const engine = await revokeApprovalKeys(c, id, "deactivated");
    if (engine === "failed") return err(502, `the engine could not revoke ${id}'s approval keys; nothing was changed: send it again`);
    // Their own address stops hearing of payments with their access; what else hears is for the owner to look at.
    const hears = await targetsOfPerson(c.env.sql, c.caller!.tenantId, id, c.now);
    const out = await afterRevoking(c, id, "deactivated", () => deactivatePerson(c.env.sql, { tenantId: c.caller!.tenantId, userId: id, by: c.caller!.principal, caller: c.caller!, now: c.now, alerts: hears.own }));
    for (const t of hears.own) await tellRemoved(c, t.channel, t.target, `target:${t.id}`);
    await tellPersonChange(c, "person.deactivated", { person: id, keys_revoked: String(out.keys_revoked), alert_targets_removed: String(out.alert_targets_removed) });
    return json(200, { ...out, approval_keys_revoked: engine.revoked, approvals_voided: engine.voided, alert_targets_left: hears.left,
      ...(hears.own.length && !hears.left.length ? { alerts_note: "nobody is told any more when a payment waits: add an alert target (Settings, Alerts)" } : {}) });
  } },
  { method: "POST", path: "/v1/users/{id}/reactivate", summary: "Reactivate a deactivated person (a signed-in owner, with a fresh passkey assertion): they sign in again with their passkeys. Keys revoked at the deactivation stay revoked; an approver enrols a new approval key.", need: "admin", run: async (c) => {
    ownerPersonOnly(c, "reactivates a person");
    const id = c.params[0]!;
    c.audit.detail = { ...(c.audit.detail ?? {}), person: id };
    const out = await reactivatePerson(c.env.sql, { tenantId: c.caller!.tenantId, userId: id, by: c.caller!.principal, caller: c.caller!, now: c.now });
    await tellPersonChange(c, "person.reactivated", { person: id });
    return json(200, (await admitIfApprover(c, id)) ? out : { ...out, ...NOT_ADMITTED });
  } },
  { method: "POST", path: "/v1/users/{id}/role", summary: "Change a person's role: { role } (a signed-in owner, with a fresh passkey assertion). First their approval keys are revoked and what they signed that has not run goes back for a new signature (also into the CFO role: they enrol a new key, endorsed and cooling off; 502 and nothing changed when the engine cannot be reached); then their sessions end and the API keys behind them are revoked. Never takes the owner role from the company's last owner who can sign in, the caller included.", need: "admin", run: async (c) => {
    ownerPersonOnly(c, "changes a person's role");
    const b = await body(c, RoleBody, 200);
    const id = c.params[0]!;
    c.audit.detail = { ...(c.audit.detail ?? {}), person: id, role: b.role, ...(await roleBefore(c, id)) };
    await precheckPersonChange(c.env.sql, { tenantId: c.caller!.tenantId, userId: id, change: { role: b.role } });
    // A CFO leaves the role this way only while another CFO signs: one an owner just added is not enough (./cfoGone.ts).
    const say = b.role === "cfo" ? null : await cfoSay(c.env.sql, c.env.engine, c.caller!.tenantId, id);
    if (say?.ends) throw lastCfo();
    // Every role change revokes the person's approval keys first, and sends back what they signed that has not run
    // (money-path review, 12 Dec 2026): into the CFO role too, so a key enrolled as an owner (before the company had a
    // CFO, without cooling-off) never approves as the CFO's; the person enrols a new key, endorsed and cooling off.
    // An engine that cannot be reached leaves nothing changed.
    const engine = await revokeApprovalKeys(c, id, "role changed");
    if (engine === "failed") return err(502, `the engine could not revoke ${id}'s approval keys; nothing was changed: send it again`);
    const out = await afterRevoking(c, id, "role changed", () => changeRole(c.env.sql, { tenantId: c.caller!.tenantId, userId: id, role: b.role, by: c.caller!.principal, caller: c.caller!, now: c.now, signers: say?.signers ?? null }));
    await tellPersonChange(c, "person.role_changed", { person: id, from: out.from, to: out.to, keys_revoked: String(out.keys_revoked) });
    return json(200, { ...out, approval_keys_revoked: engine.revoked, approvals_voided: engine.voided });
  } },
  { method: "POST", path: "/v1/users/{id}/enrolment", summary: "Start a person's passkey enrolment: a single-use secret for 30 minutes (an owner's passkey: a signed-in owner only, once any owner has one). Also returns the invite link (the secret after the #, so opening it sends the secret to no server) and its QR code as SVG. A person without a passkey starts over: accounts linked with an earlier invite stop signing in and their sessions end (accounts_unlinked names them).", need: "admin", run: async (c) => {
    const e = await startEnrolment(db(c), c.caller!, c.params[0]!, c.now);
    // The security event is written with the unlinking itself (./auth.ts); the person and every owner hear of it too.
    if (e.accounts_unlinked) await tellEveryOwner(c.env, c.caller!.tenantId, { kind: "identity.unlinked", actor: c.caller!.principal, hook: "security.identity_unlinked", detail: { person: c.params[0]!, provider: e.accounts_unlinked.join(" "), why: "a new invite" }, event: false, person: c.params[0]! }, c.now);
    // The link names no company or person (red team round 5): the page asks the server what the secret is for. Only the
    // language it opens in: the person's own, else the company's (the page can still switch).
    const lang = (await db(c).one<{ language: string | null }>("users", { id: c.params[0]! }))?.language ?? (await c.env.sql.first<{ language: string }>("SELECT language FROM tenants WHERE id = ?", [c.caller!.tenantId]))?.language;
    const link = `${c.env.origin}/#/enrol?${new URLSearchParams({ e: e.enrolment_id, k: e.token, l: lang === "en" ? "en" : "nl" }).toString()}`;
    // A sandbox company's first owner makes one passkey that signs in and signs payments (./firstKey.ts): the engine's challenge for it.
    const first = c.caller!.kind === "key" && c.caller!.purpose === "first-owner" && c.caller!.user === c.params[0] ? await offerFirstKey(c.env, { tenantId: c.caller!.tenantId, userId: c.params[0]!, enrolmentId: e.enrolment_id, now: c.now }) : null;
    return json(201, { ...e, link, qr_svg: qrSvg(link), ...(first ? { first } : {}) });
  } },
  { method: "GET", path: "/v1/users/{id}/passkeys", summary: "A person's passkeys (their ids and when each was enrolled).", need: "admin", run: async (c) => {
    if (!(await db(c).one("users", { id: c.params[0]! }))) return notFound("person");
    const items = await db(c).select<{ credential_id: string; created_at: string }>("credentials", { user_id: c.params[0]! }, { order: ["created_at"] });
    return json(200, { items: items.map((r) => ({ credential_id: r.credential_id, created_at: r.created_at })) });
  } },
  { method: "DELETE", path: "/v1/users/{id}/passkeys/{credential}", summary: "Remove a passkey (a signed-in owner only): it signs in no more, and the person's sessions and open invites (the ones they started too) end: invite them again after it, not before. Their auditor's links end, and what they signed for an agent's ask goes back to the CFO. The API keys behind the person end too, except those named in ?keep_keys= (ids, comma separated; 409 keep_keys_unknown or keep_keys_parent): { removed, keys_ended, keys_kept }, and every owner is told by name. Never the last owner passkey, and never the last passkey of the company's last CFO (409 last_cfo, until another CFO's approval key is past its cooling-off).", need: "admin", run: async (c) => {
    if (!(c.caller!.kind === "session" && c.caller!.role === "owner")) return err(403, "only a signed-in owner removes a passkey");
    const t = db(c);
    const cred = await t.one<{ user_id: string }>("credentials", { credential_id: c.params[1]!, user_id: c.params[0]! });
    if (!cred) return notFound("passkey");
    // Whose passkey it was: told too, not only the owners (ASVS V2.5.5, ./securityAudit.ts tellOwners).
    c.audit.detail = { ...(c.audit.detail ?? {}), credential_id: c.params[1]!.slice(0, 12), person: c.params[0]! };
    const person = await t.one<{ role: Role; erased_at: string | null }>("users", { id: c.params[0]! });
    // The company's last CFO keeps a passkey (money-path review, 12 Dec 2026): removing it would turn companyHasCfo
    // false and let an owner approve at once on a key enrolled before the company had a CFO. Refused here, and again at
    // commit (cfoRemainsGuard), so two removals at once leave a CFO. Erasing the CFO stays the way out.
    const cfo = person?.role === "cfo" && !person.erased_at;
    const signers = cfo && (await t.count("credentials", { user_id: c.params[0]! })) <= 1 ? await otherCfosSign(c.env.sql, c.env.engine, t.tenantId, c.params[0]!) : null;
    if (signers && !signers.length) throw lastCfo();
    const iso = c.now.toISOString();
    // The API keys behind the person end with the passkey (24 Dec 2026): whoever had it could have made one, and a key
    // outlives the sessions. The owner removing it may name the ones to keep, in this same call with its fresh passkey
    // check; every other one ends, one made meanwhile too, and every owner is told which ended and which go on.
    const keep = [...new Set((c.url.searchParams.get("keep_keys") ?? "").split(",").filter(Boolean))];
    const theirs = await keysBehindPerson(t, c.params[0]!, iso);
    const unknown = keep.filter((k) => !theirs.some((x) => x.id === k));
    if (keep.length > 90 || unknown.length) return json(409, { error: "keep_keys names a key that is not a live key of this person, or whose own maker key ends: look at the list again", code: "keep_keys_unknown" });
    // A key made by a key dies with it (./auth.ts liveKey), so it goes on only when its whole chain does.
    // The chain may run through another person's key: a raised one carries the person who confirmed it.
    // Read once, however many keys there are: whoever had the passkey can have made any number of them.
    const all = await t.select<{ id: string; name: string; scopes: string; parent_key: string | null; expires_at: string | null; revoked_at: string | null }>("api_keys", {});
    const dies = new Set(await descendantKeys(t, theirs.filter((k) => !keep.includes(k.id)).map((k) => k.id), all));
    const orphan = theirs.find((k) => keep.includes(k.id) && dies.has(k.id));
    if (orphan) return json(409, { error: `the key ${orphan.name} was made by a key that would end, and ends with it: keep both or neither`, code: "keep_keys_parent" });
    const endKeys = (by: "created_by_user" | "created_by"): Stmt => ({ sql: `UPDATE api_keys SET revoked_at = ? WHERE tenant_id = ? AND ${by} = ? AND revoked_at IS NULL AND ${NOT_THE_PLATFORMS}${keep.length ? ` AND id NOT IN (${keep.map(() => "?").join(", ")})` : ""}`, params: [iso, t.tenantId, c.params[0]!, ...keep] });
    try {
      // Removed, the person's sessions ended (one made with that passkey ends with it), and checked at commit that some
      // owner still has a passkey (the company is never left without one), and a CFO's that the company still has a CFO.
      await t.apply([t.callerGuard(c.caller!, iso), ...(signers ? [t.oneOfCfosGuard(iso, signers)] : []), ...(cfo ? [keepOldPasskeyStmt(t.tenantId, c.params[1]!, iso)] : []), t.delete("credentials", { credential_id: c.params[1]!, user_id: c.params[0]! }),
        // Incremented in SQL at commit, as enrolPasskey's recovery does (code review 13 Nov: a sign-out and sign-in between
        // a read and a set left a session at the new generation, alive after the removal).
        { sql: "UPDATE users SET session_gen = session_gen + 1 WHERE tenant_id = ? AND id = ?", params: [t.tenantId, c.params[0]!] },
        // Their open invites, and the ones they started for others, end with it (24 Dec 2026): else whoever had the
        // passkey signs in again with one made before. Invite the person again after the removal, not before.
        t.update("enrolments", { user_id: c.params[0]!, used_at: null, cancelled_at: null }, { cancelled_at: iso }),
        // An invite they started that is being redeemed at this moment ends as well (./tenant.ts cancelInvitesOf).
        ...t.cancelInvitesOf(c.params[0]!, iso),
        // What they signed for an agent and the auditor's links they made go too: whoever had the passkey could have made them.
        ...signedByEnded(t, c.params[0]!, iso),
        endKeys("created_by_user"), endKeys("created_by"),
        ...(person?.role === "owner" ? [t.ownerPasskeyRemainsGuard(iso)] : []), ...(cfo ? [t.cfoRemainsGuard(iso)] : [])]);
    } catch (e) {
      if (e instanceof WriteConflict && cfo) throw lastCfo();
      if (e instanceof WriteConflict) return err(409, "this is the last owner passkey of the company: enrol another owner passkey first");
      throw e;
    }
    const named = (kept: boolean) => theirs.filter((k) => keep.includes(k.id) === kept).map((k) => ({ id: k.id, name: k.name, scopes: k.scopes }));
    const theirIds = new Set(theirs.map((k) => k.id)), others = all.filter((k) => dies.has(k.id) && !theirIds.has(k.id) && k.revoked_at === null);
    const [ended, kept] = [[...named(false), ...others.filter((k) => k.expires_at && k.expires_at > iso).map((k) => ({ id: k.id, name: k.name, scopes: k.scopes }))], named(true)];
    // Never a silently dead import: its own notice, by name, besides the passkey's (./securityAudit.ts tellOwners).
    if (ended.length || kept.length) await tellOwners(c, "key.ended_with_passkey", { person: c.params[0]!, stopped: keyNames(ended), ...(kept.length ? { go_on: keyNames(kept) } : {}) });
    return json(200, { removed: c.params[1], sessions_ended: c.params[0], keys_ended: ended, keys_kept: kept });
  } },
  { method: "DELETE", path: "/v1/users/{id}/identities/{provider}", summary: "Remove a person's linked Google, Microsoft, GitHub or Apple account (a signed-in owner only, with a fresh passkey check): it signs in no more, all of the person's sessions end, and their open invites stop, the passkey an accepted invite still had to make included: invite them again if they need one. For an invite somebody else used first, or an account that is no longer the person's. The person and every owner are told.", need: "admin", run: async (c) => {
    ownerPersonOnly(c, "removes a person's linked account");
    const [id, p] = [c.params[0]!, c.params[1]!];
    if (!isIdp(p)) return notFound("such provider");
    if (!(await removeIdentity(c.env.sql, { tenantId: c.caller!.tenantId, userId: id, provider: p, by: c.caller!, now: c.now })).unlinked) return notFound("linked account");
    await tellEveryOwner(c.env, c.caller!.tenantId, { kind: "identity.unlinked", actor: c.caller!.principal, hook: "security.identity_unlinked", detail: { person: id, provider: p }, event: false, person: id }, c.now);
    return json(200, { removed: p, sessions_ended: id });
  } },
  { method: "POST", path: "/v1/users", summary: "Add a person (owner, cfo, accountant, viewer); they then enrol a passkey with an enrolment an owner starts.", need: "admin", run: async (c) => {
    const b = await body(c, UserBody);
    const id = `u_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`;
    const t = db(c);
    await t.apply([t.insert("users", { id, display_name: b.display_name, email: b.email ?? null, role: b.role, created_at: c.now.toISOString() }),
      // Who added them (24 Dec 2026): that owner does not also confirm their approval key while another could (./keyVouch.ts).
      t.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: c.now.toISOString(), kind: "person.added", actor: c.caller!.principal, detail_json: JSON.stringify({ person: id, role: b.role, by_user: c.caller!.user }) })]);
    return json(201, { id, role: b.role });
  } },
  { method: "POST", path: "/v1/users/{id}/profile", summary: "Correct a person's display name or e-mail address (GDPR Art. 16): a signed-in owner with a fresh passkey assertion for this change (a sign-in just now is not enough), never a key (the e-mail address is where security notices go; every owner is told, and so is the old address): { display_name?, email? (null clears it) }. Never an erased person, never under a legal hold; says which fields changed. A supplier's bank details are never corrected here (the payee-change procedure).", need: "admin", run: async (c) => {
    const b = await body(c, z.object({ display_name: z.string().trim().min(1).max(120).optional(), email: z.string().trim().email().max(200).nullable().optional() }).strict().refine((x) => x.display_name !== undefined || x.email !== undefined, "send a display_name or an email"));
    const old = b.email !== undefined ? (await db(c).one<{ email: string | null }>("users", { id: c.params[0]! }))?.email ?? null : null;
    const { event, ...out } = await rectifyPerson(c.env.sql, c.caller!.tenantId, c.params[0]!, { ...(b.display_name !== undefined ? { display_name: b.display_name } : {}), ...(b.email !== undefined ? { email: b.email } : {}) }, c.caller!.principal, c.now);
    c.audit.detail = { ...(c.audit.detail ?? {}), person: c.params[0]!, rectified: out.changed.join(",") || "nothing" };
    // The e-mail address is where security notices go (./ownerNotice.ts): every owner is told of a correction.
    await tellCorrected(c, event, c.params[0]!, out.changed);
    if (old && out.changed.includes("email")) await tellOldAddress(c, old, c.params[0]!);
    return json(200, out);
  } },
  { method: "GET", path: "/v1/users/{id}/data", summary: "One person's data for an owner who answers their question (GDPR Arts. 15 and 20), as JSON: the same file as GET /v1/me/data, also of someone who left or was erased (what is left of them). A signed-in owner with a fresh passkey assertion, never a key. A colleague's whole name, address or id is taken out of every text in it; words the person typed may still name someone in another way (a first or last name alone, another spelling, a person outside the company), so it is read before it is passed on (own_words says so). Every owner is told a copy was made, by whom and of whom. 404 for a person of another company.", need: "admin", run: async (c) => {
    ownerPersonOnly(c, "takes a copy of a person's data");
    const id = c.params[0]!;
    if (!(await db(c).one<{ id: string }>("users", { id }))) return notFound("person");
    const file = await personFile(c.env.sql, c.caller!.tenantId, id, c.now, await personOptions(c));
    c.audit.detail = { ...(c.audit.detail ?? {}), person: id };
    // Told before it is given: a copy nobody was told of is one nobody can ask about.
    const told = await tellEveryOwner(c.env, c.caller!.tenantId, { kind: "person.data_copied", actor: c.caller!.principal, detail: { person: id }, hook: "security.person_data_copied" }, c.now);
    if (!told.recorded) return err(503, "the copy could not be written down, so it was not made: try again");
    const res = json(200, file);
    res.headers.set("content-disposition", `attachment; filename="purser-person-${id.replace(/[^A-Za-z0-9_-]/g, "")}.json"`);
    res.headers.set("cache-control", "no-store");
    return res;
  } },
  { method: "POST", path: "/v1/users/{id}/erase", summary: "Erase a person's personal data (the books stay while the company uses Purser, then 30 days after it leaves, or seven years only if it asks for an archive). The company's CFO is not erased at once, however many owners want it, unless another CFO signs already (active, an approval key past its cooling-off): 202 { waits_until, cfo_told }, 72 hours in which nothing changes for the CFO, who is told at every e-mail address on record and stops it with their own passkey (POST /v1/auth/cfo-stop, or POST /v1/waiting/{id}/stop signed in); after them it is carried out by itself. 409 while one waits, and for 72 hours after an owner changed or removed the CFO's e-mail address (cfo_address_changed); 503 cfo_not_told, and nothing waits, when the CFO has an address and no mail went.", need: "admin", run: async (c) => {
    const id = c.params[0]!, tenantId = c.caller!.tenantId;
    // A repeat erase finishes what an earlier one could not (the engine's part); the cloud's part is done only once.
    const say = TRY_TENANT_ID.test(tenantId) ? null : await cfoSay(c.env.sql, c.env.engine, tenantId, id);
    if (say?.ends) {
      if (await legalHold(c.env.sql, tenantId)) throw new PrivacyRefused("the company's records are under a legal hold: no one's data is erased until the platform releases it");
      const moved = await cfoAddressMoved(c.env.sql, tenantId, [id], c.now);
      if (moved) return json(409, { error: addressMovedWords(moved), code: "cfo_address_changed", from: moved });
      const l = await askLeave(c.env.sql, { tenantId, person: id, by: c.caller!.principal, byUser: c.caller!.user, caller: c.caller!, now: c.now });
      const cfo_told = await tellCfo(c.env.sql, c.env.alerts, { tenantId, person: id, ...leaveMail(l), key: l.id, now: c.now });
      // They have an address and no mail went: nothing waits unheard (a mail service kept busy on purpose would do it).
      if (cfo_told === "failed") {
        await endLeave(db(c), l.id, "cfo.leaves_stopped", { by: "purser", at: c.now.toISOString(), detail: { person: id, why: "cfo_not_told" } });
        return json(503, { error: "The CFO could not be told by e-mail, so nothing was started. Ask again in a moment. If it goes on, correct their e-mail address in Settings, People.", code: "cfo_not_told" });
      }
      // The CFO has their own letter; everyone else who may stop it, the notice.
      await tellEveryOwner(c.env, tenantId, { kind: CFO_LEAVES, actor: c.caller!.principal, detail: { person: id, happens_at: l.until, cfo_told }, hook: "security.cfo_leaves", event: false, mail: { key: l.id, have: [id] } }, c.now);
      return json(202, { waits: l.id, waits_until: l.until, person: id, cfo_told });
    }
    const { out, engineFailed } = await eraseNow(c.env, { tenantId, person: id, by: c.caller!.principal, byUser: c.caller!.user, now: c.now, signers: say?.signers ?? null });
    if (engineFailed) return err(502, `${id} is erased, but the engine could not revoke the person's approval passkey yet: erase again to finish`);
    return out ? json(200, { ...out, alert_targets_left: (await targetsOfPerson(c.env.sql, tenantId, id, c.now)).left, copies_elsewhere: await copiesOf(c.env.sql, tenantId, { person: id }) }) : err(409, `${id} was already erased`);
  } },
  { method: "POST", path: "/v1/auth/cfo-stop/challenge", summary: "Start the CFO's own no (the page /cfo-stop): a one-time challenge for five minutes. It is no sign-in's: the passkey signs SHA-256(\"purser/cfo-stop/v1\" || challenge).", need: "public", run: async (c) => json(200, await newChallenge(c.env.sql, STOP_CHALLENGE, c.now, "sign-in", c.env.sessionSecret)) },
  { method: "POST", path: "/v1/auth/cfo-stop", summary: "The CFO stops what takes their place, with their own passkey and no sign-in: { challenge_id, credential_id, assertion }. It ends their own removal that waits, and an approval key somebody else got since, while it cools off (never one another CFO's own key confirmed). A passkey of a CFO who is not erased, also one an owner removed and also of a CFO an owner deactivated (new keys: for 30 days after it). It opens no session and approves nothing. Every owner and the CFO are told. Answers { removal, keys }; every refusal is the same 401.", need: "public", run: async (c) => {
    const b = await body(c, z.object({ challenge_id: z.string().max(80), credential_id: z.string().max(400),
      assertion: z.object({ authenticatorData: z.string().max(4000), clientDataJSON: z.string().max(8000), signature: z.string().max(400) }).strict() }).strict());
    c.audit.detail = { credential_id: b.credential_id.slice(0, 12) };
    const all = await stopAsCfo(c.env.sql, { challengeId: b.challenge_id, credentialId: b.credential_id, assertion: b.assertion, rpId: c.env.rpId, origin: c.env.origin, secret: c.env.sessionSecret, now: c.now, engine: c.env.engine });
    const first = all.find((s) => s.removal || s.keys.length) ?? all[0]!;
    c.audit.tenant = first.tenantId;
    c.audit.detail = { ...c.audit.detail, person: first.person, removal: first.removal ?? "none", keys: String(first.keys.length) };
    for (const s of all) {
      const tell = (kind: string, detail: Record<string, string | null>, event: boolean) => tellEveryOwner(c.env, s.tenantId, { kind, actor: s.person, detail, hook: `security.${kind.replace(/\./g, "_")}`, deciders: true, ...(event ? {} : { event: false }) }, c.now);
      if (s.removal) await tell("cfo.leaves_stopped", { person: s.person, change: s.removal }, false);
      for (const k of s.keys) await tell("approval_key.vetoed", { person: k.person, credential: k.credential_id.slice(0, 12), reason: "stopped in its cooling-off by the CFO", voided: k.voided.join(" ") || null }, true);
      if (s.removal || s.keys.length) await tellCfo(c.env.sql, c.env.alerts, { tenantId: s.tenantId, person: s.person, subject: "[Purser] Stopped with your passkey", text: `With your passkey this was stopped on Purser Cloud, at ${c.now.toISOString().slice(0, 16).replace("T", " ")} UTC: ${[s.removal ? "your removal as CFO" : "", s.keys.length ? "a new approval key" : ""].filter(Boolean).join(", and ")}. An owner can ask for it again; then you get an e-mail again.\n\nThis notice approves nothing and carries no link.`, key: `cfo-stop:${b.challenge_id}:${s.tenantId}`, now: c.now });
    }
    if (all.some((s) => s.engineFailed)) return err(503, "the new approval keys could not be looked at: try again in a moment");
    return json(200, { removal: all.some((s) => s.removal !== null), keys: all.reduce((n, s) => n + s.keys.length, 0) });
  } },
  { method: "GET", path: "/v1/copies-elsewhere/{receipt}", summary: "The answer about copies at other services after an erasure, by the address the person or company was given: { about (person or company), asked_on, receipt, open, items: [{ place, way, who, what, by, done_on, came_of_it, proof }] }; ?lang=nl for Dutch. Never whose. A browser (Accept: text/html) gets it as a page to read, without a script. 404 for an unknown one.", need: "public", run: async (c) => {
    // The page opens in the browser's language when its address names none; the switch on it changes it.
    const page = wantsHtml(c.req.headers.get("accept")), lang = c.url.searchParams.get("lang"), nl = lang === "nl" || (page && lang === null && /^nl\b/i.test(c.req.headers.get("accept-language") ?? "")), a = await copiesByReceipt(c.env.sql, c.params[0]!, nl);
    if (!a) return notFound("answer at this address");
    if (page) return copiesPage(a, nl);
    const res = json(200, a);
    res.headers.set("vary", "accept");
    return res;
  } },
  { method: "GET", path: "/v1/export", summary: "Everything the cloud holds for the company; documents listed, each fetched from /v1/documents/{sha256}. does_not_open counts the papers that do not open and names their columns (null in their rows), and data_loss_check the columns that still hold a card number or a credential as recorded, with in how many rows and never the value. 409 while only the key to them is away; ?incomplete=accept then answers with what opens now. Needs admin and read; with a key, the record of data breaches comes without its words.", need: "admin", run: async (c) => {
    need(c.caller!, "read");
    const all = await exportTenant(c.env.sql, c.caller!.tenantId, { incidentWords: readsRecord(c.caller!), incomplete: c.url.searchParams.get("incomplete") === "accept" });
    await tellExport(c, String((all.documents_to_fetch as unknown[]).length));
    return json(200, all);
  } },
  { method: "POST", path: "/v1/export/staged", summary: "Build the company's export into the store in parts (one at a time, kept a day); returns a 15-minute, single-use signed link to its manifest, which needs no key: manifest_link (a bare URL and the x-purser-export-link header to send, for a program) or manifest_url (the same signature in the query, for a browser). does_not_open, in the answer and the manifest, counts the papers that do not open and names their columns; while only the key to them is away the export is refused (409) and marked failed. Needs admin and read.", need: "admin", run: async (c) => {
    need(c.caller!, "read");
    const x = await stageExport(c.env.sql, c.env.blobs, c.caller!.tenantId, c.caller!.principal, c.now, { incidentWords: readsRecord(c.caller!), ...(c.env.exportPartRows ? { partRows: c.env.exportPartRows } : {}), ...(c.env.exportMaxBytes !== undefined ? { maxBytes: c.env.exportMaxBytes } : {}) });
    await tellExport(c, String(await db(c).count("documents")), x.id);
    const l = await signedLink(c.env.origin, c.env.sessionSecret, c.caller!.tenantId, x.id, "manifest", c.now);
    return json(201, { id: x.id, status: "ready", parts: x.parts.length, bytes: x.bytes, expires_at: x.expires_at, sig_scheme: x.sig_scheme, does_not_open: x.does_not_open, manifest_url: l.url, manifest_link: l.link, link_expires_at: l.expires_at });
  } },
  { method: "GET", path: "/v1/export/staged/{id}", summary: "A staged export's state, with a fresh 15-minute link to its manifest while it is ready. Needs admin and read; a key gets no link to an export a person made (403).", need: "admin", run: async (c) => {
    need(c.caller!, "read");
    return json(200, await exportStatus(c.env.sql, c.env.blobs, c.env.origin, c.env.sessionSecret, c.caller!.tenantId, c.params[0]!, c.now, c.caller!.kind !== "session"));
  } },
  { method: "GET", path: "/v1/export/download/{id}/{part}", summary: "One part (or the manifest) of a staged export, by its signed link (no key): the signature in the x-purser-export-link header, or in the query; each link is good once, for 15 minutes. The manifest carries a signed link per part.", need: "public", run: async (c) => {
    const r = await download(c.env.sql, c.env.blobs, c.env.origin, c.env.sessionSecret, c.params[0]!, c.params[1]!, c.url.searchParams, c.now, c.req.headers.get(EXPORT_LINK_HEADER));
    if (r.zip) return new Response(r.body as ReadableStream<Uint8Array>, { status: 200, headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${r.zip}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    return new Response(typeof r.body === "string" ? r.body : new Uint8Array(r.body as Uint8Array), { status: r.status, headers: { ...JSON_HEADERS, ...(r.status === 200 ? { "content-disposition": `attachment; filename="${c.params[0]!}-${c.params[1]!}.json"` } : {}) } });
  } },
  { method: "POST", path: "/v1/close", summary: "Close the company's account: access ends; records are kept for a 30-day grace period, then purged (to archive the books seven years, offboard with archive_years: 7). The approval keys in its engine go right after: approval_keys says removed, or pending while they wait for the engine or a legal hold. Every owner is told.", need: "admin", run: async (c) => {
    const id = c.caller!.tenantId, out = await closeTenant(c.env.sql, id, c.now, Boolean(c.env.engine), await deploymentOf(c));
    const keys = c.env.engine ? await dropClosedKeys(c.env, c.now, id) : null;
    // Closing takes an admin key too, so an owner may not know of it (24 Dec 2026): every owner is told; their addresses stay until the purge.
    await tellEveryOwner(c.env, id, { kind: "company.closed", actor: c.caller!.principal, hook: "security.company_closed", detail: { purge_after: out.purge_after },
      say: `Your company's account on Purser Cloud was closed at ${out.closed_at.slice(0, 16).replace("T", " ")} UTC, by ${c.caller!.principal}. Nobody can sign in any more and no key works. The company's records are kept until ${out.purge_after} and are deleted after that day.\n\nEvery owner of the company gets this notice. If you did not expect it, tell Purser before that day.\nThis notice carries no link.` }, c.now);
    return json(200, { ...out, ...(keys ? { approval_keys: keys.done === 1 ? "removed" : "pending" } : {}), copies_elsewhere: await copiesOf(c.env.sql, id, "company") });
  } },
  { method: "POST", path: "/v1/offboarding", summary: "Offboard the company after its export (docs/privacy/retention.md): a signed-in owner, passkey checked in the last five minutes, names the staged export they downloaded and types the company's address. The account closes; names become pseudonyms, e-mails, passkeys, sessions, keys and message targets go; the approval keys in its engine go right after (approval_keys: removed, or pending when the engine is away: Purser tries again, and no one can sign in or sign meanwhile); the bookkeeping is kept for a 30-day grace period, or archived seven years when the body says archive_years: 7 (the company's instruction, recorded), then purged.", need: "admin", run: async (c) => {
    const caller = c.caller!;
    if (caller.kind !== "session" || caller.role !== "owner" || caller.via) throw new AuthError(403, "only a signed-in owner offboards the company, with their passkey");
    const b = await body(c, OffboardBody);
    const out = await offboardTenant(c.env.sql, { tenantId: caller.tenantId, by: caller.principal, confirm: b.confirm, exportId: b.export_id, now: c.now, engine: Boolean(c.env.engine), deployment: await deploymentOf(c), ...(b.archive_years ? { archiveYears: b.archive_years } : {}) });
    // The company's engine holds each person's approval passkey: dropped now that the company is closed, never before (a
    // legal hold or a refusal above leaves them as they are). An engine that fails is asked again by the job (./closing.ts).
    const keys = c.env.engine ? await dropClosedKeys(c.env, c.now, caller.tenantId) : null;
    // The platform's security log (./securityAudit.ts) records the offboarding with these counts; never a name.
    c.audit.detail = { offboarding: true, export_id: out.export_id, purge_after: out.purge_after, archive_years: out.archive?.years ?? null, people_pseudonymised: out.people_pseudonymised, keys_revoked: out.keys_revoked };
    return json(200, { ...out, ...(keys ? { approval_keys: keys.done === 1 ? "removed" : "pending" } : {}) });
  } },

  // The company's engine (cloud/src/engine/routes.ts): one block, the caller's own company only, 404 while no engine is wired.
  ...engineRoutes<Ctx>({ json, err, body, optionalBody, text: textBody, approved: (c, out) => stageApproved(c.env.sql, c.caller!.tenantId, out, c.now), tellOwners: async (c, kind, detail, approvers) => (await ownersNotice(c, kind, detail, approvers)).approvers_mailed ?? [], toldOwners, toldEach, cfosBeside: async (c, person) => {
      const cfos = await cfosBeside(c.env.sql, c.caller!.tenantId, person, c.now), moved = await cfoAddressMoved(c.env.sql, c.caller!.tenantId, cfos.filter((p) => p.hears).map((p) => p.id), c.now);
      return { some: cfos.some((p) => p.passkey), moved: moved ? { from: moved, words: addressMovedWords(moved) } : null };
    }, cfosHear: async (c, person, until, mailed) => {
      let ok = true;
      for (const { id: p, hears, passkey } of await cfosBeside(c.env.sql, c.caller!.tenantId, person, c.now)) if (hears && !mailed.includes(p) && await tellCfo(c.env.sql, c.env.alerts, { tenantId: c.caller!.tenantId, person: p, ...newKeyMail(until), key: `new-key:${c.caller!.tenantId}:${person}:${c.now.toISOString()}:${p}`, now: c.now }) === "failed" && passkey) ok = false;
      return ok;
    }, untold: (c) => untoldRefusal(c.env, c.caller!.tenantId, c.now, COOLING_OFF_HOURS * 3_600_000), approvalKeyUsed: async (c, u) => {
      await passkeyUsed(c, u.kind, { keyId: u.keyId, person: u.person, ref: u.proposal });
      // Two names on one browser (./sameBrowser.ts): told, never held up.
      await noteApprovalBrowser(c.env.sql, c.env.sessionSecret, { tenantId: c.caller!.tenantId, proposal: u.proposal, person: u.person, mark: c.req.headers.get(BROWSER_HEADER), now: c.now }, (detail) => tellOwners(c, "approval.one_browser", detail));
    }, passkeyUsed, confirmed: confirmApproval,
    legalHold: (c) => legalHold(c.env.sql, c.caller!.tenantId),
    // Sentinel Guard's restrictions (./guard.ts): refuses, never allows; a policy change that only tightens is never gated, one that loosens meets the step-up.
    guard: async (c, route, proposal) => {
      // The platform freeze (./platformFreeze.ts): an approval passes only of a policy change that only tightens.
      const fz = await freezeState(c.env.sql);
      if (fz.on && !(route === "approve" && proposal?.kind === "policy_change" && proposal.loosens === false)) return { status: 503, ...frozenAnswer(fz) };
      // A pilot past its last day (./pilotWindow.ts): no payment is approved or let go any more. A policy change (the emergency stop) still is.
      if ((route === "approve" || route === "release") && proposal && !["policy_change", "payee_add"].includes(proposal.kind)) {
        const over = await pilotOver(c.env.sql, c.caller!.tenantId, c.now);
        if (over) return { status: 403, code: "pilot_ended", error: over };
      }
      return guardGate(c.env.sql, c.caller!.tenantId, { route, proposal: proposal ?? null, fresh: () => freshPasskey(c.env.sessionSecret, c.req, c.caller!, c.now, { signIn: false }) });
    },
    frozen: async (c) => (await freezeState(c.env.sql)).on }),
  ...edgeRoutes<Ctx>({ json, err }),

  // The hands-on demo's engine routes (cloud/src/try/engineRoutes.ts): one block, the caller's own company only.
  ...tryEngineRoutes<Ctx>({ json, err, body }),
  ...tryExtraEngineRoutes<Ctx>({ json, err, body }),
  ...tryNegotiateRoutes<Ctx>({ json, err, body }),
  // The pilot in 5 minutes (cloud/src/try/pilotFive.ts): a trial company's own routes (the gate lets no other company in).
  ...pilotFiveRoutes<Ctx>({ json, err, body }),

  // The hands-on deployment (cloud/src/try/routes.ts): one block, 404 unless the deployment runs the hands-on demo.
  ...tryRoutes<Ctx>({ json, err, body }),

  // Ask Purser (cloud/src/ask/routes.ts): the public chat, answered from the repository's public docs only; read-only.
  ...askRoutes<Ctx>({ json, err, body }),

  // The pilot sandbox (cloud/src/sandboxRoutes.ts): generated invoices into a sandbox company's inbox, and its reset.
  ...sandboxRoutes<Ctx>({ json, err, body }),
  ...endReportRoutes<Ctx>({ json }),
  // The pilot programme (cloud/src/pilotProgram.ts): 100 invoices over 30 days, the pace, Claude's 100 reads, time saved.
  ...pilotProgramRoutes<Ctx>({ json, body, switchOff: async (c) => { try { return (await readSwitches(c.env.sql)).claude === "off"; } catch { return false; } } }),

  // Where a pilot stands, and the receipt of its deletion (cloud/src/pilotEnd.ts).
  ...pilotEndRoutes<Ctx>({ json }),
  // After the pilot: its closing page, a request to go on or to talk, the three questions (cloud/src/pilotNext.ts).
  ...pilotNextRoutes<Ctx>({ json, body, ping: async (c, kind) => { const p = operatorPing(c, kind); if (p) { if (c.env.waitUntil) c.env.waitUntil(p); else await p; } } }),
  // The console's first screen and its search (cloud/src/portalHome.ts): reads of the company's own rows.
  ...portalHomeRoutes<Ctx>({ json, asOf: (c) => (isDemoTenant(c.caller!.tenantId) ? new Date(demoEnd(wallClock(c))) : c.now) }),

  // The Finder (cloud/src/finder.ts): money and missing paper in the company's own invoices, and what a person answered.
  ...finderRoutes<Ctx>({ json, body }),
  // The month-end clerk (./monthEnd.ts): what is missing, odd or open in the month before, and the package for the accountant.
  ...monthEndRoutes<Ctx>({ json, err, body }),
  // A question to a supplier about a stopped invoice (./questions.ts), the payment day (./payday.ts), and what each agent said of
  // an invoice (./whoSaid.ts). None of them files, approves, releases or pays.
  ...questionRoutes<Ctx>({ json, body }), ...paydayRoutes<Ctx>({ json, body }), ...keyRoutes<Ctx>({ json, body }), ...whoSaidRoutes<Ctx>({ json }),
  // A supplier's statement of account beside the company's own invoices (cloud/src/statement.ts): a read, and nothing else.
  ...statementRoutes<Ctx>({ json }),
  // Shadow mode, the approvals register and the suppliers (cloud/src/valueRoutes.ts): reads of the company's own records,
  // and what it brings to them (what it did in its own process, its payments file, its supplier list).
  ...valueRoutes<Ctx>({ json, body }),
  // The breach desk (./breach/desk.ts): the owner's first hours of a possible data leak, and what a touched company reads.
  ...breachRoutes<Ctx>({ json, body }),
  // The company's own accounts and VAT codes, and "Change booking" (cloud/src/bookRoutes.ts): the `books` scope only.
  ...bookRoutes<Ctx>({ json, err, body }),
  // The company's own record of data breaches with the 72-hour clock, and Purser's notice to a company (cloud/src/incidents.ts).
  ...incidentRoutes<Ctx>({ json, body, madeUp: (id) => isTryTenant(id) || isDemoTenant(id) }),

  // Agent passports (cloud/src/agentPassRoutes.ts): the CFO issues one with a passkey, an owner or the CFO revokes it; the
  // company's published trust, Know Your Agent and the spend check a receiving agent calls (public, reserved on one counter).
  ...agentPassRoutes<Ctx>({ json, body, passkeyUsed, stopped: (c, tenantId) => companyStop(c, tenantId) }),
  // A2A for a company's counterparties (cloud/src/a2aCounterparty.ts, 21 Dec 2026): a supplier's agent, with the key an
  // owner made for that one supplier, files its own invoices and reads how they stand; nothing approves.
  ...counterpartyRoutes<Ctx>({ json, body, stopped: (c, tenantId) => companyStop(c, tenantId) }),
  // A flow in Power Automate or another no-code tool (cloud/src/flow.ts, 31 Dec 2026): a flow key hears what waits, what was
  // held and what is open, and hands in a file; a file goes in through the upload's own route. Nothing approves or pays.
  ...flowRoutes<Ctx>({ json, body, handIn: (c) => ROUTES.find((r) => r.method === "POST" && r.path === "/v1/engine/documents")!.run(c) }),
  // The hands-on demo's agent to agent (cloud/src/try/agentsDemo.ts): the same passport functions, in a visitor's own
  // test company only, with the demo's agent and shop run on the server and the visitor's own passkeys.
  ...tryAgentRoutes<Ctx>({ json, body, stopped: (c, tenantId) => companyStop(c, tenantId) }),
  // Headless Purser (cloud/src/headless/routes.ts, docs/headless.md): asks from an AI, a chat, an e-mail or an ACP checkout,
  // the CFO's filing of one into the engine (approved with the passkey on /approve/{id}), the CFO's signed records of who may prepare, auditors' links,
  // the CFO app's stats and push. Nothing here approves a payment.
  ...headlessRoutes<Ctx>({ json, body, passkeyUsed, raw: (c, types, max) => textBody(c, types, max), stopped: (c, tenantId) => companyStop(c, tenantId),
    freshPasskey: (c) => freshPasskey(c.env.sessionSecret, c.req, c.caller!, c.now),
    displayName: async (c, user) => (await c.db!.one<{ display_name: string }>("users", { id: user }))?.display_name ?? "the CFO",
    tellOwners: (c, kind, detail) => tellOwners(c, kind, detail) }),

  // Post-quantum (cloud/src/pqStatus.ts): what is post-quantum for the company, from its records, and its public keys.
  ...pqRoutes<Ctx>({ json }),

  // Connect Claude (cloud/src/claude/routes.ts): connector tokens, the MCP server at /mcp and its OAuth sign-in.
  ...claudeRoutes<Ctx>({ json, err, body, text: (c, max) => readCapped(c.req, max) }),

  // Discovery (cloud/src/discovery.ts): the OpenAPI document at /openapi.json, the API reference page and the A2A Agent Card.
  ...discoveryRoutes<Ctx>({ json, openApi: (origin) => openApi(origin) }),
];

function match(path: string, pattern: string): string[] | null {
  const a = path.split("/"), b = pattern.split("/");
  if (a.length !== b.length) return null;
  const params: string[] = [];
  for (let i = 0; i < a.length; i++) {
    if (b[i]!.startsWith("{")) {
      let v: string;
      try { v = decodeURIComponent(a[i]!); } catch { throw new BadRequest("the path is not valid percent-encoding"); }
      if (!/^[A-Za-z0-9_.:-]{1,120}$/.test(v)) return null;
      params.push(v);
    } else if (a[i] !== b[i]) return null;
  }
  return params;
}

/** The schema, applied once per database per isolate (CREATE ... IF NOT EXISTS; production also runs the D1 migration). */
export const ensureSchema = oncePerDb(splitScript(SCHEMA));

/** The API and the console, with one structured log line per request (the route's pattern, never a token or a body). */
export async function handle(req: Request, env: CloudEnv): Promise<Response> {
  const started = Date.now();
  // The companies' data keys live in this cloud's database (./tenantDek.ts). The Worker sets it on start (./worker.ts);
  // a Node server or a browser check that did not (it handed only env.sql) gets the same database here, not a refusal.
  if (!tenantKeySql()) useTenantKeys(env.sql);
  const audit: Audit = {};
  // One id per request (HTTP basics, 30 Nov): Cloudflare's cf-ray when the edge sent one, else a random id. On every
  // answer (X-Request-Id), in every JSON error body (request_id) and in the request's log lines.
  const requestId = requestIdOf(req);
  // The baseline security headers each answer lacks (./baseHeaders.ts): one place for the API, redirects and files.
  const res = await withRequestId(withBaseline(await route(req, env, audit, requestId), new URL(req.url).hostname), requestId, new URL(req.url).pathname);
  // A key in its last 14 days says so on each answer, with what to do (./keyExpiry.ts; ASVS V2.3.3).
  const renewal = renewalNotice(audit.keyExpiresAt, (env.now ?? (() => new Date()))());
  if (renewal) res.headers.set(KEY_RENEWAL_HEADER, renewal);
  const path = new URL(req.url).pathname;
  const pattern = path.startsWith("/v1/") || isClaudePath(path) || isDiscoveryPath(path) || isCompanyDidPath(path) ? (ROUTES.find((r) => { try { return match(path, r.path) !== null; } catch { return false; } })?.path ?? "unknown") : "console";
  // The hands-on deployment's own figures for the owner's page (cloud/src/try/metrics.ts): counts and buckets only.
  const times = audit.atEdge ? refusedAtEdge(env.sql, (env.now ?? (() => new Date()))()) : 1;
  if (env.tryIt && times && path.startsWith("/v1/")) await noteRequest(env.sql, pattern, res.status, Date.now() - started, new Date(), times);
  // Who and from where (ASVS V7.1.4): the key or person's id, the platform admin key's id, the address cut to its network.
  logEvent(res.status >= 500 ? "error" : res.status === 401 || res.status === 403 || res.status === 429 ? "warn" : "info", "request", {
    request_id: requestId, method: req.method, route: pattern, status: res.status, ms: Date.now() - started, tenant: audit.tenant ?? null,
    caller: audit.admin ? `platform:${audit.admin}` : audit.actor ?? null, ip: truncatedIp(req.headers.get("cf-connecting-ip")) });
  // Sign-ins, refusals, limits, the admin's actions and access changes (./securityAudit.ts); the console's pages are not.
  // A login phrase from a decoy, tried here: a row of its own beside the request's. The answer is what it was.
  if (env.decoys && !audit.atEdge) await noteTried(env.sql, env.decoys, req, pattern, res.status, (env.now ?? (() => new Date()))());
  if (times && (audit.atEdge || pattern !== "console")) await auditRequest(env, req, res, pattern, audit, (env.now ?? (() => new Date()))(), times);
  // What the request added to the company's history (security events, checkpoints its engine signed) to its outside
  // copies, after the answer (./evidenceSink.ts): the signed webhook and the evidence sink. Where the Worker cannot wait
  // after the answer, the daily job sends it.
  if (audit.tenant && env.waitUntil) {
    const tenant = audit.tenant;
    env.waitUntil(forwardEvidence({ sql: env.sql, out: env.outbound, now: (env.now ?? (() => new Date()))(), retryDelayMs: env.retryDelayMs }, tenant).then(() => undefined));
  }
  return res;
}

/** The request's id: Cloudflare's cf-ray when it looks like one (the edge sets it; a client cannot), else 16 random characters. */
export function requestIdOf(req: Request): string {
  const ray = req.headers.get("cf-ray") ?? "";
  return /^[A-Za-z0-9-]{8,64}$/.test(ray) ? ray : randomToken(12);
}

/** The bearer scheme a 401 on the API names (RFC 6750 section 3); /mcp names its own, with the resource metadata. */
export const API_CHALLENGE = 'Bearer realm="purser"';

/**
 * The answer with its request id: the X-Request-Id header on every answer, request_id in a JSON error's body, and a
 * 401 on /v1/* that names no scheme yet says Bearer realm="purser". The status and every other header are kept.
 */
async function withRequestId(res: Response, requestId: string, path: string): Promise<Response> {
  if (res.status === 101) return res;
  const headers = new Headers(res.headers);
  headers.set("x-request-id", requestId);
  if (res.status === 401 && path.startsWith("/v1/") && !headers.has("www-authenticate")) headers.set("www-authenticate", API_CHALLENGE);
  let body: BodyInit | null = res.body;
  if (res.status >= 400 && /^application\/(?:[\w.+-]+\+)?json\b/i.test(headers.get("content-type") ?? "")) {
    const text = await res.text();
    body = text;
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && "error" in parsed && !("request_id" in parsed)) {
        body = JSON.stringify({ ...(parsed as Record<string, unknown>), request_id: requestId });
        headers.delete("content-length");
      }
    } catch { /* not JSON after all: kept as it was */ }
  }
  return new Response(body, { status: res.status, statusText: res.statusText, headers });
}

/** Claude's web origins, which may call /mcp from a browser (cloud/src/claude/routes.ts). */
const CLAUDE_ORIGINS = new Set(["https://claude.ai", "https://claude.com"]);

async function route(req: Request, env: CloudEnv, audit: Audit, requestId = ""): Promise<Response> {
  const now = (env.now ?? (() => new Date()))();
  const url = new URL(req.url);
  try {
    // The caller's address: Cloudflare's edge sets cf-connecting-ip and overwrites any value a client sends; behind any
    // other proxy this header must not be trusted (docs/cloud.md).
    const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
    // ASVS V11.1.4: Cloudflare's own rate limit per address (an IPv6 address by its /64), before any page is made, any
    // database read or any route's work (24 Dec 2026: the pages too, which were answered before it was asked); then the
    // per-route limits below, kept in D1. A binding that errors is logged and the D1 limits still hold (a counter's
    // failure must not take the API down).
    if (env.edgeLimit) {
      const under = await env.edgeLimit.limit({ key: `ip:${edgeKey(ip)}` }).then((o) => o.success, (e: unknown) => { logEvent("warn", "edge_limit_error", { error: e instanceof Error ? e.message.slice(0, 120) : "unknown" }, now); return true; });
      if (!under) { audit.atEdge = true; return err(429, "too many requests from this address; wait a minute"); }
    }
    // How to report a vulnerability (RFC 9116; src/lib/securityTxt.ts).
    if (url.pathname === "/.well-known/security.txt" && (req.method === "GET" || req.method === "HEAD")) {
      return new Response(SECURITY_TXT, { status: 200, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "max-age=3600", "x-content-type-options": "nosniff", "strict-transport-security": "max-age=31536000; includeSubDomains" } });
    }
    // The deploy's signed code manifest (docs/security/code-transparency.md): the file the deploy put beside the static
    // assets (scripts/deploy.ts stageServed), as it is. Public, read by the PQ Authenticator and the key host before they sign.
    if (url.pathname === CODE_MANIFEST_PATH && (req.method === "GET" || req.method === "HEAD")) {
      const r = env.asset ? await env.asset(CODE_MANIFEST_PATH) : null;
      const headers = { "cache-control": "no-cache", "x-content-type-options": "nosniff", "strict-transport-security": "max-age=31536000; includeSubDomains", "access-control-allow-origin": "*" };
      if (r && r.ok) return new Response(req.method === "HEAD" ? null : r.body, { status: 200, headers: { ...headers, "content-type": "application/json; charset=utf-8" } });
      return new Response("no code manifest is deployed here", { status: 404, headers: { ...headers, "content-type": "text/plain; charset=utf-8" } });
    }
    // Ask Purser's page and its button module (cloud/src/ask/page.ts), on every deployment.
    // The page says plainly whether Claude answers here now (its model set, the switches claude and ask on).
    if ((req.method === "GET" || req.method === "HEAD") && (url.pathname === ASK_PATH || url.pathname === ASK_BUTTON_PATH)) return url.pathname === ASK_PATH ? askPageResponse(url, await askLive(env), url.searchParams.get("embed") === "1" ? null : await demoWaiting({ sql: env.sql, ...(env.blobs ? { blobs: env.blobs } : {}), origin: env.origin ?? "" }), env.origin) : askButtonResponse();
    // An agent's card on a phone, by its signed link (./agentPhoneCard.ts): read only, no script.
    // Awaited here (as every answer below is), so a failure inside lands in this function's catch, never escapes it.
    if ((req.method === "GET" || req.method === "HEAD") && url.pathname.startsWith("/card/")) return await phoneCardResponse(url, env, now);
    // The console (cloud/src/console.ts): the browser pages, everything outside /v1.
    // A company's did:web document (./agentPassRoutes.ts) is a route too, outside /v1 where did:web resolves it.
    if (!url.pathname.startsWith("/v1/") && !isClaudePath(url.pathname) && !isDiscoveryPath(url.pathname) && !isCompanyDidPath(url.pathname)) {
      const page = await consoleResponse(req, url, env);
      if (!env.decoys || page.status !== 404) return page;
      return (await env.decoys.answer(req, { ip: req.headers.get("cf-connecting-ip"), countAs: edgeKey(ip), now, book: decoyBook(env.sql, ensureSchema), later: env.waitUntil })) ?? page;
    }
    // A browser request that changes something must come from the console's own origin: a page elsewhere cannot make a
    // signed-in browser post here (the console keeps its session in the tab and sends it as a bearer token, so there is
    // no cookie to ride on either). The runner and other programs send no Origin.
    if (req.method !== "GET" && req.method !== "HEAD") {
      const from = req.headers.get("origin");
      // OAuth's registration and token requests hold no session and no key (a code is bound to its PKCE verifier), and a
      // client may make them from its own page: any origin may send them.
      // /mcp takes a bearer token only (no cookie rides along), so Claude's own web origins may call it too.
      // The consent page's answer arrives through the client's redirects (often Origin: null, in an app's own browser):
      // its form's own signed, single-use token holds it instead (cloud/src/claude/oauth.ts consentToken).
      const anyOrigin = url.pathname === "/v1/auth/oidc/apple/callback" || url.pathname === "/oauth/token" || url.pathname === "/oauth/register" || url.pathname === "/oauth/authorize" || (isMcpPath(url.pathname) && CLAUDE_ORIGINS.has(from ?? ""));
      if (from !== null && from !== env.origin && !anyOrigin) return err(403, "this request came from another site");
      // The hands-on demo's start and renewal are a browser's only: they must say they come from this site (the admin's
      // controls are a program's, with the platform token, and are not held to it).
      if (from === null && (url.pathname === "/v1/try/start" || url.pathname === "/v1/try/session")) return tryError(json, 403, "forbidden", "this request must come from the hands-on demo's own page");
    }
    await ensureSchema(env.sql);
    const candidates = ROUTES.map((r) => ({ r, p: match(url.pathname, r.path) })).filter((x) => x.p);
    if (!candidates.length) return err(404, "no such route");
    const hit = candidates.find((x) => x.r.method === req.method);
    if (!hit) {
      // A browser opening /mcp gets a short help page (./claude/connectPage.ts mcpHelpPage), not a JSON download; an MCP
      // client's GET (it accepts text/event-stream or JSON, never text/html) keeps the 405 below.
      if (req.method === "GET" && isMcpPath(url.pathname) && wantsHtml(req.headers.get("accept"))) return mcpHelpPage(env.origin, url.pathname);
      // HEAD on Purser's icons (a browser's or a checker's favicon probe, site audit 2 Dec): the GET's headers, no body.
      const icon = req.method === "HEAD" && ICON_PATHS.includes(url.pathname) ? candidates.find((x) => x.r.method === "GET" && x.r.need === "public") : undefined;
      if (icon) {
        const got = await icon.r.run({ env, req, url, now, params: icon.p!, caller: null, db: null, audit } as Ctx);
        return new Response(null, { status: got.status, headers: got.headers });
      }
      // Allow (RFC 9110 section 15.5.6): the methods this path takes.
      const methods = [...new Set(candidates.map((x) => x.r.method))];
      const refused = err(405, `use ${methods.join(" or ")}`);
      refused.headers.set("allow", methods.join(", "));
      return refused;
    }
    // ASVS V14.2.2: a production deployment carries no samples; the guest sign-in to the demo company is not there.
    if (env.noSamples && SAMPLE_ROUTES.has(`${hit.r.method} ${hit.r.path}`)) return err(404, "no such route");
    const ctx: Ctx = { env, req, url, now, params: hit.p!, caller: null, db: null, audit };
    // The platform freeze (./platformFreeze.ts): while it stands, nothing but a read, the sign-in and the admin's own routes.
    if (!passesFreeze(req.method, hit.r.path)) { const fz = await freezeState(env.sql); if (fz.on) return json(503, frozenAnswer(fz, hit.r.path)); }
    audit.platform = hit.r.need === "platform";
    // The platform's door (./adminDoor.ts), where one is set: before the admin key or a sign-in is even read.
    if (audit.platform || hit.r.path.startsWith("/v1/admin/")) {
      const shut = await adminDoorRefusal(env.adminDoor, req, now);
      if (shut) { audit.platform = true; audit.detail = { door: env.adminDoor?.state ?? "none" }; return json(401, { error: shut, code: "admin_door" }); }
    }
    const rate = env.rate ?? { perMinute: 600, signInPerMinute: 30 };
    if (hit.r.need === "public") {
      // The consent page, where a person pastes a token, is held to the sign-in limit per address; so is the token request
      // (24 Dec 2026), because it can make Purser fetch a document from an address the caller names (./claude/oauth.ts).
      // Registration comes from a client's servers (claude.ai's share addresses), fetches nothing and carries nothing guessable.
      // A read counts apart from a sign-in (28 Dec 2026): any page somebody opens can make their browser ask for a picture
      // at these addresses, and would use up the sign-ins of the whole office.
      if ((hit.r.path.startsWith("/v1/auth/") || hit.r.path.startsWith("/v1/admin/signin") || hit.r.path === "/oauth/authorize" || hit.r.path === "/oauth/token") && !(await withinRate(env.sql, `${req.method === "GET" || req.method === "HEAD" ? "ip-read" : "ip"}:${edgeKey(ip)}`, now, { windowSec: 60, max: rate.signInPerMinute }))) return err(429, "too many sign-in attempts; wait a minute");
    } else if (hit.r.need === "platform") {
      // Named, scoped, expiring admin keys (./adminKeys.ts), or the legacy token while it is set. No lockout: a flood of
      // wrong tokens from an address must never lock the right one out (test/try-redteam.test.ts; a key is 256 random
      // bits); each refusal is an admin.auth_failure in the security log, and a burst raises its alarm.
      const d = await platformAdmin(env, req.headers.get("authorization"), `${req.method} ${hit.r.path}`, now);
      if (!d.ok) {
        if (d.status === 401) audit.detail = { admin_key_id: d.id };
        else audit.admin = d.id;
        return d.why === FACE_NEEDED ? json(403, { error: d.why, code: "admin_face_needed" }) : err(d.status, d.why);
      }
      audit.admin = d.id;
      audit.adminByMail = d.via === "mail";
      // Each named admin's own passkey (./adminPasskeys.ts, X-PLAN-002): a fresh step-up made with this very key.
      const gate = d.via === "mail" ? null : await adminPasskeyGate(env, req, d.id, `${req.method} ${hit.r.path}`, now);
      if (gate) return json(gate.status, { error: gate.message, code: gate.code });
    } else {
      // Failed keys and sessions are counted per address; past the limit the request is turned away before any lookup.
      if (await failedAuthBlocked(env.sql, ip, now, rate.failedAuthPerMinute ?? 20)) return err(429, "too many failed sign-ins from this address; wait a minute");
      // /mcp without a token: tools/list, ping and server/discover answer for MCP directories (./claude/mcp.ts
      // mcpPublicAnswer); anything else falls through to the 401 that starts a client's OAuth.
      if (hit.r.path === "/mcp" && req.method === "POST" && !req.headers.get("authorization")) {
        const text = await readCapped(req, 100_000);
        const pub = await mcpPublicAnswer(env.origin, text, req.headers, now);
        if (pub) {
          if (!(await withinRate(env.sql, `mcp-public:${edgeKey(ip)}`, now, { windowSec: 60, max: MCP_PUBLIC_PER_MINUTE }))) return err(429, "too many requests; wait a minute");
          return pub.status === 202 ? new Response(null, { status: 202 }) : json(pub.status, pub.body);
        }
      }
      let caller: Caller;
      try {
        // A page's own poll in the background (x-purser-background: 1) leaves a session's idle end where it was (./auth.ts).
        const cred = credentialOf(req.headers.get("authorization"));
        caller = await callerOf(env.sql, env.sessionSecret, cred.bearer, now, { slide: req.headers.get(BACKGROUND_HEADER) !== "1", previous: env.sessionSecretPrevious ?? null });
        // A key bound to a key pair works only with its proof (./dpop.ts); a failed one counts as a failed sign-in below.
        await requireProof(env.sql, caller.jkt ?? null, { cred, proof: req.headers.get("dpop"), method: req.method, url: req.url, now });
      } catch (e) {
        // A planted honeytoken (./auth.ts HoneytokenUsed): answered as an unknown key; its event names it, with the address.
        if (e instanceof HoneytokenUsed) audit.honeytoken = e.tokenId;
        if (e instanceof AuthError) {
          // Nothing was given, so nothing was guessed (28 Dec 2026): a picture on a stranger's page asks like this from the
          // address of whoever looks at it, and twenty of them shut out the office, its emergency stop too.
          // A try company's own session that no longer works (expired, or the company was swept) counts against that
          // company, never against the address (cloud/src/try/gate.ts); anything else counts per address, as ever.
          const tryTenant = await signedTrySession(env.sessionSecret, req.headers.get("authorization"));
          if (tryTenant) {
            // The page's own poller outliving its session (it renews once): logged, counted toward no alarm (2 Dec).
            audit.noAlarm = TRY_SESSION_NO_ALARM;
            if ((await noteTryFail(env.sql, tryTenant, now)) > DEAD_SESSIONS_PER_MINUTE) return tryError(json, 429, "limit", "This test company's old session was sent too often; renew the session, or wait a minute.");
          } else if (req.headers.get("authorization")) await noteFailedAuth(env.sql, ip, keyIdOf(credentialOf(req.headers.get("authorization")).token), now);
        }
        throw e;
      }
      // ASVS V14.2.2: in production the demo company, its public key and any test company are no one's to call.
      if (env.noSamples && (isDemoTenant(caller.tenantId) || caller.purpose === DEMO_API_PURPOSE || isTryTenant(caller.tenantId))) return err(404, "this deployment holds no demo or test company");
      audit.tenant = caller.tenantId;
      audit.actor = caller.principal;
      // A person's own live session (./securityAudit.ts autoRevoke counts only such failures).
      if (caller.kind === "session" && caller.user) audit.sessionUser = caller.user;
      if (caller.kind === "key") audit.keyExpiresAt = caller.expiresAt ?? null;
      // The company's IP allowlist for its API keys (./keyNetwork.ts, A8): set, a key call from anywhere else (or from
      // an address nobody can read) is refused here, before any route runs. Fail closed.
      if (caller.kind === "key") await requireKeyNetwork(env.sql, caller.tenantId, req.headers.get("cf-connecting-ip"));
      // A visitor's test company calls only the hands-on demo's routes, while it lives (cloud/src/try/gate.ts).
      const tryCaller = isTryTenant(caller.tenantId);
      if (tryCaller) {
        await tryGate(env.sql, caller.tenantId, req.method, hit.r.path, now);
        // A test company's writes come from the demo's page only, which always says where it is.
        if (req.method !== "GET" && req.headers.get("origin") === null) return tryError(json, 403, "forbidden", "this request must come from the hands-on demo's own page");
      }
      // The demo company's public read-only key (./auth.ts DEMO_API_KEY): the read API's GETs only, under its own limit
      // per address, on the demo company as seeded. Refused before anything else of the route is asked.
      if (caller.purpose === DEMO_API_PURPOSE) {
        if (req.method !== "GET" || !isReadRoute(hit.r)) return err(403, "the demo company's public, read-only key reads the /v1 read API only (GET): it never writes, proposes or pays; make your own key in Purser Cloud");
        if (!(await withinRate(env.sql, `demo-api:${edgeKey(ip)}`, now, { windowSec: 60, max: DEMO_API_PER_MINUTE }))) return err(429, "the demo company's public key: too many requests from this address; wait a minute");
      }
      // A Sentinel posture key (./auth.ts POSTURE_KEY_PURPOSE) reads Sentinel's posture and nothing else: refused every
      // other route before the route's own scope check.
      if (caller.purpose === POSTURE_KEY_PURPOSE && !POSTURE_KEY_ROUTES.has(`${req.method} ${hit.r.path}`)) return err(403, "a Sentinel posture key reads Purser Sentinel's posture only (GET /v1/security/posture/device): it never writes or reads anything else");
      // An external auditor key (./auth.ts AUDITOR_KEY_PURPOSE) reads the /v1 read API and nothing else: refused every
      // write and every route beyond it before the route's own check.
      if (caller.purpose === AUDITOR_KEY_PURPOSE && (req.method !== "GET" || !isReadRoute(hit.r))) return err(403, "an auditor key reads the company's /v1 read API only (GET): it never writes, proposes, pays or makes a key");
      // A device-attest key (./auth.ts DEVICE_ATTEST_PREFIX) fetches its own laptop's attestation nonces and posts its
      // quotes, nothing else: refused every other route, and the same routes for any other device, before the route's own check.
      const attestDevice = deviceOfAttestKey(caller.purpose);
      if ((attestDevice !== null || caller.purpose?.startsWith(DEVICE_ATTEST_PREFIX)) && !(DEVICE_ATTEST_ROUTES.has(`${req.method} ${hit.r.path}`) && hit.p?.[0] === attestDevice)) return err(403, "a device-attest key fetches its own laptop's attestation nonce and posts its quote only (POST /v1/engine/notary/devices/{its device}/nonce and .../attest): it never writes or reads anything else");
      // A laptop's reading key (./auth.ts DEVICE_READ_PREFIX) reads through the MCP server's reading tools and nothing
      // else: refused every other route, /mcp/headless and /mcp/airwallex too, before the route's own check.
      const deviceRead = isDeviceReadKey(caller.purpose);
      if (deviceRead && !DEVICE_READ_ROUTES.has(`${req.method} ${hit.r.path}`)) return err(403, "a laptop's reading key reads at POST /mcp, a payment request's exact terms, its own laptop's last attestation and the pilot's progress only: it never approves, pays, proposes or changes anything");
      // A flow key (./auth.ts FLOW_KEY_PURPOSE, ./flow.ts) calls its four routes and nothing else: refused here, before the
      // route's own check. Those four take no other caller: refused below, once a session has shown its passkey as everywhere.
      const flowKey = caller.kind === "key" && caller.purpose === FLOW_KEY_PURPOSE, flowRoute = FLOW_KEY_ROUTES.has(`${req.method} ${hit.r.path}`);
      if (flowKey && !flowRoute) return err(403, "a flow key tells what waits, what was held and what is open, and hands in a file (/v1/flow/...): it never approves, signs, pays, releases or proposes, and it reads or changes no setting");
      // A look around with a pilot key names the company and starts its owner's passkey as that key, under the key's own rules below.
      caller = await actingCaller(env.sql, caller, `${req.method} ${hit.r.path}`, now);
      requirePasskeySession(caller, req.method, `${req.method} ${hit.r.path}`);
      if (flowRoute && !flowKey) return err(403, "this route takes a flow key only (an owner makes one in Purser Cloud: Settings, API keys, for Power Automate)");
      // A supplier's agent key (./auth.ts A2A_SUPPLIER_PREFIX, ./a2aCounterparty.ts) speaks A2A at POST /v1/a2a and nothing
      // else, and that route takes no other caller: refused here, before the route's own check.
      const supplierKey = caller.purpose?.startsWith(A2A_SUPPLIER_PREFIX) === true;
      if (supplierKey && !A2A_SUPPLIER_ROUTES.has(`${req.method} ${hit.r.path}`)) return err(403, "a supplier's agent key speaks A2A at POST /v1/a2a only: it files its own invoices and reads how they stand; it never reads the books, proposes, approves or pays");
      if (!supplierKey && A2A_SUPPLIER_ROUTES.has(`${req.method} ${hit.r.path}`)) return err(403, "POST /v1/a2a takes a supplier's agent key only (made in Purser Cloud by an owner); the public A2A skills are at POST /v1/agents/a2a");
      // An owner or a new CFO whose approval waits (./cfoGone.ts) may already make the approval key they will sign with: it cools off as
      // any key does, and every approval stays refused until the wait ends.
      const makesKey = !!caller.approvesFrom && (hit.r.path === "/v1/engine/passkey/start" || hit.r.path === "/v1/engine/passkey/finish");
      if (!makesKey && !mayAsStarter(caller, `${req.method} ${hit.r.path}`)) need(caller, hit.r.need);
      // A sandbox company (./pilot.ts) never binds a live account or key, nor takes a runner's own payments: refused here.
      await refuseLiveForSandbox(env.sql, caller.tenantId, `${req.method} ${hit.r.path}`);
      // The starter key makes the first owner's passkey and nothing else (red team round 5): who it is, the company's
      // name, and an enrolment for its own owner. For a sandbox company it also opens a look around (POST /v1/auth/starter),
      // which reads and makes practice invoices only (./auth.ts starterSession).
      // A recovery key (the platform issued it for one owner who lost their passkey): who it is for, and that owner's
      // passkey enrolment; nothing else.
      if (caller.purpose === "recovery") {
        const ok = (req.method === "GET" && hit.r.path === "/v1/me") || (req.method === "POST" && hit.r.path === "/v1/users/{id}/enrolment" && hit.p![0] === caller.user);
        if (!ok) return err(403, "a recovery key only enrols the owner it was issued for; sign in with the new passkey to do the rest");
      }
      // A Claude connector token works at /mcp (and /mcp/airwallex) only, and those take only connector tokens (cloud/src/claude/routes.ts).
      // A submit-only token (the pilot sandbox) also posts its one OpenAPI action, and that route takes nothing else.
      const aiSubmit = req.method === "POST" && hit.r.path === AI_SUBMIT_PATH;
      if (aiSubmit && caller.purpose !== SUBMIT_PURPOSE) return err(403, "POST /v1/ai/invoices takes a submit-only connector token of a sandbox company (made in Purser Cloud: Connect your AI)");
      if (!aiSubmit && !deviceRead && isConnector(caller.purpose) !== isMcpPath(hit.r.path)) {
        return err(403, isConnector(caller.purpose) ? "a Claude connector token works at /mcp only" : "/mcp takes a Claude connector token (made in Purser Cloud: Connections, Connect your AI)");
      }
      if (caller.purpose === "first-owner") {
        const ok = (req.method === "GET" && hit.r.path === "/v1/me") || (req.method === "POST" && (hit.r.path === "/v1/company" || hit.r.path === "/v1/auth/starter"))
          || (req.method === "POST" && hit.r.path === "/v1/users/{id}/enrolment" && hit.p![0] === caller.user);
        if (!ok) return err(403, "the starter key only makes the first owner's passkey; sign in with that passkey to do the rest");
      }
      // A browser or a country new to this person, or another one than where they signed in (./newPlace.ts): told once, and
      // then every sensitive route needs the passkey again, in this session. Not a visitor's test company, nor the demo.
      if (caller.kind === "session" && !tryCaller && !isDemoTenant(caller.tenantId)) {
        const who = caller;
        caller = { ...caller, strange: await strangeSession(env.sql, who, placeOf(req.headers), now, async (p) => {
          await tellEveryOwner(env, who.tenantId, { kind: "session.new_place", actor: who.principal, person: who.user, hook: "security.session_new_place", detail: { person: who.user, browser: p.browser, country: p.country || "not known" } }, now);
        }) };
      }
      // How many people, invites and keys a company makes in a day (./companyQuota.ts).
      const tooMany = await quotaRefusal(env.sql, caller, `${req.method} ${hit.r.path}`, hit.p!, now);
      if (tooMany) return overQuota(tooMany, now);
      // Sensitive settings need a fresh passkey check of the signed-in person (cloud/src/stepUp.ts).
      await requireStepUp(env.sql, env.sessionSecret, `${req.method} ${hit.r.path}`, req, caller, now);
      // A try session's event polls write no rate bucket: the company's engine limits those reads itself.
      const tryPoll = tryCaller && req.method === "GET" && hit.r.path === "/v1/engine/events";
      // The demo company's guests share one viewer: each network gets its own bucket, so one busy room never locks out the rest.
      const demo = isDemoTenant(caller.tenantId);
      if (demo && hit.r.path.startsWith("/v1/engine")) return err(404, "no such route");
      const bucket = demo ? `guest:${req.headers.get("cf-connecting-ip") ?? "unknown"}` : `${caller.kind}:${caller.principal}`;
      if (!tryPoll && !(await withinRate(env.sql, bucket, now, { windowSec: 60, max: rate.perMinute }))) return err(429, "too many requests; wait a minute");
      ctx.caller = caller;
      ctx.db = new TenantDb(env.sql, caller.tenantId);
      // An API key only PROPOSES a key, a person, an enrolment or an erasure (A4f, ./pendingChanges.ts): what it asked
      // is stored and waits for a signed-in owner's fresh passkey assertion. Nothing changes here. After the rate limit,
      // so a key cannot flood the owners with proposals (and ./pendingChanges.ts caps how many wait at once).
      const routeKey = `${req.method} ${hit.r.path}`;
      if (caller.kind === "key" && PROPOSE_ONLY_ROUTES.has(routeKey) && !PROPOSE_EXEMPT_PURPOSES.has(caller.purpose ?? "")) return await proposeAsKey(ctx, routeKey);
      // The demo company is a month that ended on DEMO_END: every page and the connector read it as of that day
      // (jury, 13 Nov: the overview, the decisions and what needs attention gave three different days).
      // Its dates follow today (./guest/guest.ts): made again on a new day before it is read.
      if (demo) { await ensureDemoCompany(env.sql, env.blobs, now); ctx.now = new Date(demoEnd(now)); }
    }
    // A company that writes to its engine is in tonight's autopilot (cloud/src/edge/autopilot.ts).
    if (env.engine && ctx.caller && isEngineWrite(req.method, hit.r.path)) await noteEngineCompany(env.sql, ctx.caller.tenantId, now);
    // Idempotency-Key on the engine's money routes (./idempotency.ts): the same key and body answers as the first time.
    const op = `${req.method} ${hit.r.path}`;
    const idemKey = ctx.caller && IDEMPOTENT_ROUTES.has(op) ? idempotencyKeyOf(req) : null;
    if (idemKey !== null) {
      const text = await readCapped(req, 1_000_000);
      ctx.req = new Request(req.url, { method: req.method, headers: req.headers, ...(text ? { body: text } : {}) });
      return withSessionLeft(await accountsFor(await idempotent(env.sql, { tenantId: ctx.caller!.tenantId, key: idemKey, route: op, fingerprint: await fingerprintOf(req.method, url.pathname, text), now }, () => hit.r.run(ctx)), ctx.caller), ctx.caller, now);
    }
    // A viewer and a key that only reads get an account's last four, whichever route answers (./accountView.ts).
    return withSessionLeft(await accountsFor(await hit.r.run(ctx), ctx.caller), ctx.caller, now);
  } catch (e) {
    if (e instanceof PasskeyRequired) return json(403, { error: e.message, code: e.code });
    if (e instanceof AuthError) {
      const r = err(e.status, e.message);
      if (e.status === 401 && isMcpPath(url.pathname)) r.headers.set("www-authenticate", mcpChallenge(env.origin));
      return r;
    }
    if (e instanceof StepUpRequired) return json(403, { error: e.message, code: e.code });
    if (e instanceof NetworkRefused) return json(e.status, { error: e.message, code: e.code });
    if (e instanceof AaguidRefused) return json(e.status, { error: e.message, code: e.code });
    if (e instanceof ChangeRefused) return json(e.status, { error: e.message, code: e.code });
    if (e instanceof AlertRefused) return err(e.status, e.message);
    if (e instanceof ActivationRefused) return e.code ? json(e.status, { error: e.message, code: e.code }) : err(e.status, e.message);
    if (e instanceof WaitRefused || e instanceof ActRefused) return json(e.status, { error: e.message, code: e.code });
    if (e instanceof SinkRefused) return err(e.status, e.message);
    if (e instanceof ChatHookRefused) return err(e.status, e.message);
    if (e instanceof OidcRefused) return json(e.status, { error: e.message, code: e.code, ...(e.companies ? { companies: e.companies } : {}) });
    if (e instanceof SyncRefused) {
      if (e.tamper) audit.tamper = true;
      return err(e.status, e.message);
    }
    if (e instanceof BadRequest) return err(e.status, e.message);
    // An address that is not valid percent-encoding, wherever it was decoded (21 Dec 2026: scanners' paths): the
    // caller's mistake, 400, never a 500. URIError comes only from decodeURI/decodeURIComponent on what was sent.
    if (e instanceof URIError) return err(400, "the address is not valid percent-encoding");
    if (e instanceof UnsupportedMediaType) return err(415, e.message);
    if (e instanceof QuotaExceeded) return json(e.status, { error: e.message, code: "storage_full" }); // the code a runner knows (src/cloudsync/client.ts)
    if (e instanceof SanctionsUploadRefused) return json(e.code === "sanctions_list_mismatch" || e.code === "sanctions_list_older" ? 409 : e.code === "sanctions_list_too_large" ? 413 : 400, { error: e.message, code: e.code });
    if (e instanceof KybRefused) return json(e.code === "kyb_sanctions_hit" || e.code === "kyb_country" ? 403 : 409, { error: e.message, code: e.code });
    if (e instanceof StarterLinkRefused || e instanceof RemoveAccessRefused) return json(e.status, { error: e.message, code: e.code });
    if (e instanceof PilotRefused) { const r = json(e.status, { error: e.message, code: e.code }); if (e.status === 429) r.headers.set("retry-after", "3600"); return r; }
    if (e instanceof CfoGoneRefused) return err(e.status, e.message);
    if (e instanceof PrivacyRefused) return err(409, e.message);
    if (e instanceof PersonRefused) return e.code ? json(e.status, { error: e.message, code: e.code }) : err(e.status, e.message);
    if (e instanceof ExportRefused) return err(e.status, e.message);
    if (e instanceof MonitorRefused) return err(400, e.message);
    // A secret the cloud would keep, refused because it has no sealing key (./sealedFields.ts): nothing was stored.
    if (e instanceof FieldKeyMissing) return err(409, e.message);
    // A file kept encrypted that does not open, or stands plain where only an encrypted one may (./sealedFiles.ts): never shown.
    if (e instanceof FileUnopenable) return json(409, { error: e.message, code: e.code });
    // This cloud's sealing key is not the one its data knows, or a data key does not open (./tenantDek.ts): nothing was stored.
    if (e instanceof DekUnavailable || e instanceof SealFormatOff) return json(409, { error: e.message, code: "sealing_key_unavailable" });
    // The company's own key (./tenantKeys.ts): a setting refused, or the key refusing Purser (revoked, access removed).
    if (e instanceof CustomerKeyRefused) return json(e.status, { error: e.message, code: e.code });
    if (e instanceof CustomerKeyUnavailable || e instanceof CustomerKeyDowngrade) return json(409, { error: e.message, code: e instanceof CustomerKeyUnavailable ? "customer_key_unavailable" : "customer_key_downgrade" });
    if (e instanceof PlatformRefused) return err(e.status, e.message);
    if (e instanceof RecoveryRefused) return err(e.status, e.message);
    if (e instanceof TryRefused) return tryError(json, e.status, e.code, e.message);
    if (e instanceof SwitchRefused) return tryError(json, 400, "bad_request", e.message);
    if (e instanceof ConnectRefused) return err(e.status, e.message);
    if (e instanceof IdempotencyRefused) return err(e.status, e.message);
    // A write that lost a race with another request for the same company: nothing of it was written.
    if (e instanceof WriteConflict) return err(409, "another change for this company landed at the same time; nothing of this request was written: send it again");
    // Nothing internal leaks: the caller gets a reference, the log gets the error.
    const ref = randomToken(6);
    logEvent("error", "internal_error", { ref, request_id: requestId, error:e instanceof Error ? e.message : String(e) }, now);
    return err(500, `internal error (reference ${ref})`);
  }
}

/** A zod schema as the document's JSON Schema (2020-12, OpenAPI 3.1's dialect), without its own $schema. */
function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const out = z.toJSONSchema(schema, { unrepresentable: "any" }) as Record<string, unknown>;
  delete out.$schema;
  return out;
}

const ERROR = (description: string) => ({ description, content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } });
/** The errors every route may answer, once in the document's components and referred to by each operation. */
const ERRORS: Record<string, [number, string]> = { BadRequest: [400, "A request that does not fit"], Unauthorized: [401, "Not signed in"], Forbidden: [403, "Not allowed"], NotFound: [404, "Not found (also: another company's object)"], RateLimited: [429, "Rate limited"] };
const STANDARD_ERRORS = Object.fromEntries(Object.entries(ERRORS).map(([name, [status]]) => [status, { $ref: `#/components/responses/${name}` }]));

/** The Idempotency-Key header of the engine's money routes (./idempotency.ts). */
const IDEMPOTENCY_PARAMETER = { name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", minLength: 1, maxLength: 255, pattern: "^[\\x21-\\x7e]+$" },
  description: `Optional; any unique value, such as a UUID (the SDKs send one on every POST). Per company and key, for ${IDEMPOTENCY_HOURS} hours: the same key with the same method, path and body answers the first answer's status and body again (header Idempotent-Replayed: true) and nothing runs twice; with another body or route, 422; while the first request still runs, 409. A 5xx or 429 is not kept: send the same key again.` };
const IDEMPOTENCY_ERRORS = { 409: ERROR("Refused by the engine (the sentence says why), or a request with this Idempotency-Key still running"), 422: ERROR("This Idempotency-Key was used for another request in the last 24 hours") };

/** OpenAPI 3.1, generated from the route table. */
/** The read API alone: every GET a read-scoped key may call (no admin, sync, platform or hands-on demo route,
 * nor what Sentinel Guard stopped, which only an owner's or the CFO's session reads: guardReader; nor a flow's lists, a flow key's only: ./flow.ts). */
const isReadRoute = (r: { method: string; path: string; need: string }) => r.method === "GET" && r.need === "read" && r.path.startsWith("/v1/") && !r.path.startsWith("/v1/try") && !r.path.startsWith("/v1/engine") && !r.path.startsWith("/v1/edge") && !r.path.startsWith("/v1/flow/") && r.path !== "/v1/security/guard";

/**
 * The document. readOnly: the read API alone (/v1/openapi.read.json). publicOnly: without the internal routes (the
 * hands-on demo's, the platform's, the site's icons), as openapi/purser.public.yaml; the full document marks them
 * x-internal: true. info.version is the package's (package.json; the MCP server's SERVER_VERSION).
 */
export function openApi(origin: string, o: { readOnly?: boolean; publicOnly?: boolean } = {}): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  const routes = o.readOnly ? ROUTES.filter(isReadRoute) : o.publicOnly ? ROUTES.filter((r) => !isInternal(r.path, r.need)) : ROUTES;
  for (const r of routes) {
    const op = `${r.method} ${r.path}`, extra = SDK_OPERATIONS[op], reqBody = BODIES[op];
    const idem = IDEMPOTENT_ROUTES.has(op);
    const params = [...[...r.path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: { type: "string" } })), ...(extra?.parameters ?? []), ...(idem ? [IDEMPOTENCY_PARAMETER] : [])];
    (paths[r.path] ??= {})[r.method.toLowerCase()] = {
      operationId: operationIdOf(r.method, r.path),
      tags: [tagOf(r.path, r.need)],
      summary: r.summary,
      ...(params.length ? { parameters: params } : {}),
      ...(reqBody ? { requestBody: { required: !OPTIONAL_BODY.has(op), content: { "application/json": { schema: jsonSchemaOf(reqBody) } } } } : {}),
      // A session-only route (./stepUp.ts SESSION_ONLY_ROUTES, SESSION_WRITE_ROUTES): a signed-in person's passkey session;
      // a key is refused. Who may call it is the role's scopes (x-purser-needs), never "an owner" by default.
      security: r.need === "public" ? [] : r.need === "platform" ? [{ platformAdmin: [] }] : [...(r.was ? [r.was] : []), r.need].map((x) => (sessionOnly(`${r.method} ${r.path}`) ? { session: [x] } : { bearer: [x] })),
      "x-purser-needs": r.need,
      ...(sessionOnly(`${r.method} ${r.path}`) ? { "x-purser-session-only": true } : {}),
      ...(isInternal(r.path, r.need) ? { "x-internal": true } : {}),
      ...(ASSERTION_ROUTES.has(`${r.method} ${r.path}`) ? { "x-purser-step-up": SESSION_ONLY_ROUTES.has(`${r.method} ${r.path}`) ? "always: a signed-in person's session only (no key), whose role holds x-purser-needs, with a fresh passkey assertion (x-purser-step-up); the sign-in alone does not count" : "always for a session: a fresh passkey assertion (x-purser-step-up); the sign-in alone does not count" }
        : ALWAYS_STEP_UP_ROUTES.has(`${r.method} ${r.path}`) ? { "x-purser-step-up": "always for a session: passkey checked in the last five minutes (whose role holds x-purser-needs)" }
        : STEP_UP_ROUTES.has(`${r.method} ${r.path}`) ? { "x-purser-step-up": SESSION_ONLY_ROUTES.has(`${r.method} ${r.path}`) ? "a signed-in person's session only (no key), whose role holds x-purser-needs; when the company asks again before sensitive changes, passkey checked in the last five minutes" : "when the company asks again before sensitive changes: a session's passkey checked in the last five minutes" } : {}),
      responses: { ...(extra?.ok ? { [extra.ok.status]: { description: extra.ok.description, content: extra.ok.content } } : { 200: { description: "OK" } }), ...STANDARD_ERRORS, ...(idem ? IDEMPOTENCY_ERRORS : {}) },
    };
  }
  return {
    openapi: "3.1.0",
    info: o.readOnly
      ? { title: "Purser Cloud read API", version: SERVER_VERSION, description: "The read-only part of Purser Cloud's API: invoices, documents, suppliers, payments, the transactions register, the ledger, its reports and the accounting exports. Every route is a GET a read-scoped key may call; none moves money, approves or writes." }
      : { title: "Purser Cloud API", version: SERVER_VERSION, description: "Everything a company's finance runs on, in one place: invoices, documents, suppliers, payments, the ledger and its reports. Test money only until a company goes live." },
    servers: [{ url: origin }],
    ...(o.readOnly ? {} : { tags: Object.entries(TAG_DESCRIPTIONS).filter(([name]) => !o.publicOnly || !INTERNAL_TAGS.has(name)).map(([name, description]) => ({ name, description })) }),
    "x-purser-safety": "A key reads (read) and files an invoice's payment for the CFO's approval (propose). No key approves: approving needs the approve scope, a signed-in CFO's (an owner's only in a company with no CFO), and their passkey over the exact terms (POST /v1/engine/proposals/{id}/approve refuses every key).",
    components: { responses: Object.fromEntries(Object.entries(ERRORS).map(([name, [, description]]) => [name, ERROR(description)])), schemas: { ...API_SCHEMAS, Error: { type: "object", required: ["error", "code"], properties: { error: { type: "string", description: "What went wrong, for a person" }, code: { type: "string", enum: [...Object.values(CODES), "step_up_required"], description: "Stable, for a program" } } } }, securitySchemes: { bearer: { type: "http", scheme: "bearer", description: "An API key (pck_...; scopes read, sync, admin, propose; never approve) or a passkey session (pcs....; its role's scopes: a CFO's carry approve, docs/security/roles.md)" }, platformAdmin: { type: "http", scheme: "bearer" }, session: { type: "http", scheme: "bearer", description: "A passkey session only (pcs....), with its role's scopes; an API key is refused with 403 whatever its scopes (x-purser-session-only)" } } },
    paths,
  };
}

/** How often one pilot link may open the company within an hour, and how many notes one company may send a day. */
const STARTER_OPENS_PER_HOUR = 30, FEEDBACK_PER_COMPANY_DAY = 60;
/** The kinds of note a tester sends from the feedback button (POST /v1/feedback). */
export const FEEDBACK_KINDS = ["bug", "idea", "question"] as const;

/**
 * The operator's ping for a tester's note (18 Dec 2026): the company's address and the kind only, so no tester's words
 * leave for ntfy; a topic that is not a public https address is never called. Failing quietly: the note is stored.
 */
/**
 * 18 Dec 2026 (security review): every platform admin sign-in with a passkey pings the operator's topic, so a sign-in
 * nobody expected is seen at once. The admin's id and the time only; never a token, an address or a device.
 */
function adminSignInPing(c: Ctx, admin: string, how = "a passkey"): Promise<void> | null {
  const topic = c.env.operatorNtfy, out = c.env.outbound;
  if (!topic?.url || !out || !egressAllowed(topic.url)) return null;
  const headers: Record<string, string> = { "content-type": "text/plain; charset=utf-8", title: "Purser: admin sign-in", tags: "key", priority: "high" };
  if (topic.token) headers.authorization = `Bearer ${topic.token}`;
  return out(topic.url, { method: "POST", redirect: "manual", headers, body: dlpText("message", `Admin ${admin.slice(0, 60)} signed in to Purser Cloud with ${how} at ${c.now.toISOString().slice(0, 16).replace("T", " ")} UTC. Not you? Remove that key from ADMIN_KEYS at once.`) })
    .then(() => undefined, () => undefined);
}

function operatorPing(c: Ctx, kind: string): Promise<void> | null {
  const topic = c.env.operatorNtfy, out = c.env.outbound;
  if (!topic?.url || !out || !egressAllowed(topic.url)) return null;
  return (async () => {
    const t = await c.env.sql.first<{ slug: string }>("SELECT slug FROM tenants WHERE id = ?", [c.caller!.tenantId]).catch(() => null);
    const who = t?.slug ?? "a company";
    const headers: Record<string, string> = { "content-type": "text/plain; charset=utf-8", title: "Purser: tester feedback", tags: "speech_balloon" };
    if (topic.token) headers.authorization = `Bearer ${topic.token}`;
    try { await out(topic.url, { method: "POST", redirect: "manual", headers, body: dlpText("message", `${who}: a new ${kind} in Purser Cloud. Read it on the Companies page (#/platform).`) }); } catch { /* the note is stored all the same */ }
  })();
}

