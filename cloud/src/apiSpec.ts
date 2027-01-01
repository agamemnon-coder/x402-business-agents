// What the OpenAPI document says beyond the route table (19 Nov, integrations): a stable operationId for every route,
// a tag, the query parameters and the answers of the operations the SDKs call (sdk/typescript, sdk/python), and the
// document as YAML (openapi/purser.yaml). The route table (./app.ts ROUTES) stays the one source of which routes exist:
// test/openapi-spec.test.ts fails when a route is in the code and not in openapi/purser.yaml, or the other way round,
// and when the committed file differs from what `npm run openapi` writes.
//
// The safety boundary, said once here and in the document: a key reads (read) and files a payment for the CFO's
// approval (propose); no key approves. Approving takes a signed-in person's passkey over the exact terms.

/** A JSON Schema (2020-12, OpenAPI 3.1's dialect). */
export type Schema = Record<string, unknown>;

const S = { type: "string" } as const;
const nullable = (s: Schema): Schema => ({ anyOf: [s, { type: "null" }] });

/** The answers the SDKs read, as components of the document. Fields the cloud may add later are allowed. */
export const API_SCHEMAS: Record<string, Schema> = {
  Invoice: {
    type: "object", required: ["id", "version"], additionalProperties: true,
    description: "A supplier invoice as the company's records hold it (the runner's or the engine's copy, versioned).",
    properties: {
      id: { type: "string", description: "Like AP-0004" }, version: { type: "integer" },
      vendor: S, invoice_no: S, due_date: { type: "string", description: "YYYY-MM-DD" }, currency: S, total: { type: "string", description: "A decimal amount, like 1309.00" }, status: S,
      unsettled: { type: "array", description: "The payment requests of this invoice that may have paid it, or whose state is not known. Empty: none of them did. Not on a paid invoice.",
        items: { type: "object", required: ["proposal_id", "why"], properties: { proposal_id: S, why: { type: "string", enum: ["out", "sent", "another", "unread"] } } } },
      may_be_out: { type: "boolean", enum: [true], description: "Only on a ready invoice of which a payment may be out: by `unsettled`, or by a line on the company's bank statement that looks like it. Look at the bank first; a batch leaves it out." },
      asked: { type: "object", required: ["since", "turn", "next"], description: "Only while a question to its supplier about this invoice is open: since when, whose turn it is now, and what comes next.",
        properties: { since: S, turn: { type: "string", enum: ["supplier", "person"] }, next: { type: "string", enum: ["wait", "compare", "again", "call", "look"] } } },
      double: { type: "object", required: ["id", "asked", "state", "answered", "says"], description: "Only on an invoice that is ready or waits for a signature, and may be the same bill as another one of its supplier: a corrected one was asked for of one of the two, or both may be the corrected one of a third. id: the other one, and the state it is in. asked: the one that was asked about, whose question takes a person's answer. answered: what a person said: they are two bills, or no other corrected one is coming (also of one that came within 30 days after that); null: it is asked. none_coming: somebody said already that no other one is coming. says: the sentence a person reads.",
        properties: { id: S, asked: S, state: { type: "string", enum: ["ready", "waiting_cfo", "bank_file", "paid", "paid_elsewhere", "twice", "maybe"] }, answered: nullable({ type: "string", enum: ["other_bill", "no_other"] }), none_coming: { type: "boolean" }, says: { type: "object", required: ["en", "nl"], properties: { en: S, nl: S } } } },
    },
  },
  InvoiceDetail: {
    allOf: [{ $ref: "#/components/schemas/Invoice" }, { type: "object", properties: { earlier_versions: { type: "array", items: { type: "object", properties: { version: { type: "integer" }, replaced_at: S } } } } }],
  },
  InvoicePage: {
    type: "object", required: ["items", "next_cursor"],
    properties: { items: { type: "array", items: { $ref: "#/components/schemas/Invoice" } }, next_cursor: { ...nullable(S), description: "Send as cursor for the next page; null on the last page" } },
  },
  Proposal: {
    type: "object", required: ["id", "kind", "status", "terms_sha256"], additionalProperties: true,
    description: "A payment proposal: the exact terms the CFO's passkey signs. PENDING_APPROVAL waits for the CFO; only their passkey moves it on.",
    properties: {
      id: { type: "string", description: "Like P-0009" }, kind: S,
      status: { type: "string", description: "PENDING_APPROVAL, APPROVED, EXECUTED, FAILED, REJECTED or EXPIRED" },
      terms_sha256: { type: "string", pattern: "^[0-9a-f]{64}$" },
      expires_at: { type: "string", description: "While it waits: when its time is over (ISO 8601), as its terms say. Its invoices can be filed again after the first POST /v1/engine/sync past it; absent once decided" },
      challenge: { type: "string", description: "What the CFO's passkey signs over the terms" },
      payees: { type: "array", items: S, description: "Every payee name in the terms, as written there and on file; a batch's lines included" },
      payee_frozen: { type: "boolean", description: "True when Sentinel Guard froze one of these payees, by its name or its account: approving answers 423 until an owner undoes it with the passkey; absent otherwise" },
      facts: { type: "array", items: { type: "array", prefixItems: [S, S], minItems: 2, maxItems: 2 }, description: "[label, value] pairs a person reads" },
      warnings: { type: "array", items: S },
      batch_card: {
        type: "object", required: ["count", "totals", "lines"],
        description: "For a batch: the total of each currency and every payment in it, read from the signed terms, each with its own warnings. With `problem` the lines and the total disagree or one can't be read, and the batch can't be signed",
        properties: {
          problem: S, count: { type: "integer" }, totals: { type: "array", items: S },
          lines: { type: "array", items: { type: "object", required: ["id", "invoice_no", "payee", "account", "amount", "warnings"], properties: { id: S, invoice_no: S, payee: S, account: S, amount: S, fee: S, warnings: { type: "array", items: S } } } },
        },
      },
      other_language: {
        type: "object", required: ["lang", "facts", "warnings"], description: "The same facts and warnings in the other of the two languages (facts are in the company's); absent when they are the same",
        properties: { lang: { type: "string", enum: ["en", "nl"] }, facts: { type: "array", items: { type: "array", prefixItems: [S, S], minItems: 2, maxItems: 2 } }, warnings: { type: "array", items: S } },
      },
      spc: {
        type: "object", required: ["payeeName", "currency", "value", "displayName", "icon"],
        description: "While it waits, a payment the browser can confirm itself (W3C Secure Payment Confirmation): what its own dialog must show. The engine accepts a browser-confirmed signature (clientDataJSON type payment.get) only if the browser showed exactly this; required: the company refuses a plain passkey signature for it (approval.browser_confirmed_eur).",
        properties: { payeeName: S, currency: S, value: { type: "string", description: "The amount as integer cents written with two decimals, like 1850.00" }, displayName: S, icon: S, required: { type: "boolean" } },
      },
    },
  },
  ProposalAnswer: { type: "object", required: ["proposal"], properties: { proposal: { $ref: "#/components/schemas/Proposal" } } },
  ProposeAnswer: {
    type: "object", required: ["proposal"], additionalProperties: true,
    description: "The filed proposal. Nothing is paid until the CFO approves these exact terms with their passkey, except when a signed-in person files it within a pay-alone limit the CFO set (off unless set; never what a key files), which `alone` then names.",
    properties: { proposal: { $ref: "#/components/schemas/Proposal" }, alone: { type: "object" }, settled: nullable({ type: "object" }) },
  },
  EngineInvoice: {
    type: "object", required: ["id", "status", "payable", "vendor", "currency", "total"], additionalProperties: true,
    properties: {
      id: S, status: S, status_words: S, payable: { type: "boolean", description: "Whether a payment can be proposed now" }, vendor: S, invoice_no: S, currency: S, total: S, due_date: S,
      findings: { type: "array", items: { type: "object", properties: { level: S, code: S, message: S } } },
      proposal: nullable({ $ref: "#/components/schemas/Proposal" }),
    },
  },
  EngineInvoices: { type: "object", required: ["items"], properties: { items: { type: "array", items: { $ref: "#/components/schemas/EngineInvoice" } } } },
  Me: {
    type: "object", required: ["tenant", "kind", "scopes"], additionalProperties: true,
    properties: {
      tenant: { type: "object", properties: { id: S, slug: S, name: S, language: S } },
      kind: { type: "string", enum: ["key", "session"] },
      scopes: { type: "array", items: { type: "string", enum: ["read", "sync", "admin", "propose"] } },
      role: nullable(S),
      sandbox: nullable({ type: "object", properties: { on: { type: "boolean" }, pilot: { type: "boolean" } } }),
    },
  },
};

const ref = (name: string) => ({ "application/json": { schema: { $ref: `#/components/schemas/${name}` } } });
const query = (name: string, description: string, schema: Schema = S) => ({ name, in: "query", required: false, description, schema });
const PAGE = [query("limit", "1 to 200 (default 50)", { type: "integer", minimum: 1, maximum: 200 }), query("cursor", "next_cursor of the page before")];

export interface OperationExtra { operationId: string; parameters?: Schema[]; ok?: { status: number; description: string; content: Record<string, unknown> } }

/** The operations the SDKs call, by "METHOD /path": a fixed operationId, their query parameters and their answer. */
export const SDK_OPERATIONS: Record<string, OperationExtra> = {
  "GET /v1/me": { operationId: "getMe", ok: { status: 200, description: "Who is calling", content: ref("Me") } },
  "GET /v1/invoices": { operationId: "listInvoices", parameters: [query("status", "ready, paid, held, ..."), query("due_from", "YYYY-MM-DD"), query("due_to", "YYYY-MM-DD"), ...PAGE], ok: { status: 200, description: "A page of invoices", content: ref("InvoicePage") } },
  "GET /v1/invoices/{id}": { operationId: "getInvoice", ok: { status: 200, description: "One invoice", content: ref("InvoiceDetail") } },
  "GET /v1/engine/invoices": { operationId: "listPayableInvoices", ok: { status: 200, description: "The engine's invoices, with whether each can be proposed and its proposal", content: ref("EngineInvoices") } },
  "POST /v1/engine/invoices/{id}/pay": { operationId: "proposePayment", ok: { status: 200, description: "The proposal, filed for the CFO's approval", content: ref("ProposeAnswer") } },
  "GET /v1/engine/proposals/{id}": { operationId: "getProposal", ok: { status: 200, description: "The proposal and its status", content: ref("ProposalAnswer") } },
};

/**
 * Hand-picked operationIds for the public routes (30 Nov), by "METHOD /path". Before, they were made from the path
 * (getV1EngineProposalsById); none of those was depended on (the SDKs and the n8n node call the SDK operations above,
 * which keep their names). Internal routes (isInternal) keep the made-up ones. test/openapi-public.test.ts holds every
 * public route to a name here.
 */
export const OPERATION_IDS: Record<string, string> = {
  // Headless Purser (13 Dec 2026, docs/headless.md).
  "POST /v1/headless/asks": "proposeHeadlessAsk",
  "GET /v1/headless/asks": "listHeadlessAsks",
  "GET /v1/headless/asks/{id}": "getHeadlessAsk",
  "GET /v1/headless/asks/{id}/ap2": "getHeadlessAskAp2View",
  "POST /v1/headless/asks/{id}/file": "fileHeadlessAsk",
  "POST /v1/headless/asks/{id}/reject": "rejectHeadlessAsk",
  "POST /v1/talk": "talk",
  "POST /v1/headless/slack": "slackCommand",
  "POST /v1/headless/teams/{company}": "teamsMessage",
  "GET /v1/headless/channels": "listChatLinks",
  "POST /v1/headless/channels": "linkChat",
  "POST /v1/headless/channels/{id}/remove": "unlinkChat",
  "GET /v1/headless/email-senders": "listAskMailSenders",
  "POST /v1/headless/email-senders": "addAskMailSender",
  "POST /v1/headless/email-senders/{id}/remove": "removeAskMailSender",
  "GET /v1/headless/quarantine": "listQuarantinedAsks",
  "POST /v1/headless/acp/checkout-sessions": "proposeAcpCheckout",
  "GET /v1/headless/delegations": "listDelegations",
  "POST /v1/headless/delegations/draft": "draftDelegation",
  "POST /v1/headless/delegations": "signDelegation",
  "POST /v1/headless/delegations/{id}/revoke": "revokeDelegation",
  "GET /v1/headless/auditor-links": "listAuditorLinks",
  "POST /v1/headless/auditor-links": "createAuditorLink",
  "POST /v1/headless/auditor-links/{id}/revoke": "revokeAuditorLink",
  "GET /v1/headless/audit/{token}": "readAuditorView",
  "GET /v1/headless/stats": "getCfoStats",
  "GET /v1/headless/brief": "getDailyBrief",
  "GET /v1/headless/push": "getPushSettings",
  "POST /v1/headless/push/subscriptions": "subscribePush",
  "POST /v1/headless/push/subscriptions/{id}/remove": "unsubscribePush",
  "GET /v1/headless/accounting": "listAccountingAdapters",
  "GET /v1/headless/kyb": "getKyb",
  "POST /v1/headless/kyb": "saveKyb",
  "POST /mcp/headless": "mcpHeadless",
  "GET /v1/health": "getHealth",
  "POST /v1/browser-reports": "reportBrowserRefusal",
  "POST /v1/agents/passports/draft": "draftAgentPassport",
  "POST /v1/agents/passports": "issueAgentPassport",
  "GET /v1/agents/passports": "listAgentPassports",
  "POST /v1/agents/passports/{id}/revoke": "revokeAgentPassport",
  "GET /v1/agents/passports/{id}/activity": "getAgentPassportActivity",
  "GET /v1/agents/trust": "getAgentTrust",
  "GET /v1/kya/{company}/{sha256}": "getKyaCard",
  "POST /v1/agents/spend-check": "checkAgentSpend",
  "POST /v1/agents/delegations": "registerAgentDelegations",
  "GET /v1/agents/delegations": "listAgentDelegations",
  "POST /v1/agents/delegations/{sha256}/revoke": "revokeAgentDelegation",
  "POST /v1/agents/permission-check": "checkAgentPermission",
  "GET /v1/agents/vc": "getAgentPassportCredential",
  "GET /v1/agents/status-list": "getAgentStatusList",
  "GET /companies/{company}/did.json": "getCompanyDid",
  "GET /v1/agents/verify": "agentPassportVerifierPage",
  "POST /v1/agents/verify": "verifyAgentPassport",
  "GET /v1/agents/asks": "listAgentAsks",
  "POST /v1/agents/a2a": "agentToAgentMessage",
  // A2A for a company's counterparties (21 Dec 2026, cloud/src/a2aCounterparty.ts).
  "POST /v1/a2a": "counterpartyAgentMessage",
  "POST /v1/a2a/counterparties": "createSupplierAgentKey",
  "GET /v1/a2a/counterparties": "listSupplierAgentKeys",
  "GET /v1/agents/receipts": "getAgentReceipt",
  "POST /v1/agents/asks/{id}/approve": "approveAgentAsk",
  "POST /v1/agents/asks/{id}/reject": "rejectAgentAsk",
  "POST /v1/security/devices/lost/challenge": "lostDeviceChallenge",
  "POST /v1/security/devices/lost": "reportLostDevice",
  "GET /v1/security/devices/revocations": "listDeviceRevocations",
  "GET /v1/status": "getCompanyStatus",
  "POST /v1/health/report": "reportRunnerHealth",
  "POST /v1/runner/key": "renewRunnerKey",
  "POST /v1/runner/ended": "sendRunnerEnded",
  "GET /v1/runner/ended": "getRunnerEnded",
  "GET /v1/runner/taken-back": "getRunnerTakenBack",
  "GET /v1/integrations": "getIntegrations",
  "GET /v1/webhook": "getWebhook",
  "POST /v1/webhook": "setWebhook",
  "DELETE /v1/webhook": "removeWebhook",
  "POST /v1/webhook/secret": "changeWebhookSecret",
  // The evidence sink and the AP clerk's exceptions queue (30 Nov, named at the merge of their branches).
  "GET /v1/evidence-sink": "getEvidenceSink",
  "POST /v1/evidence-sink": "setEvidenceSink",
  "DELETE /v1/evidence-sink": "removeEvidenceSink",
  "GET /v1/engine/exceptions": "listExceptions",
  "POST /v1/engine/invoices/{id}/notes": "addInvoiceNote",
  "POST /v1/engine/invoices/{id}/correction": "correctInvoice",
  "POST /v1/engine/invoices/{id}/read-again": "readInvoiceAgain",
  "GET /v1/engine/stopped-files": "listStoppedFiles",
  "POST /v1/engine/stopped-files/{id}/let-in": "letStoppedFileIn",
  "POST /v1/engine/stopped-files/{id}/delete": "deleteStoppedFile",
  "POST /v1/engine/invoices/{id}/callback-request": "requestSupplierCallback",
  "POST /v1/engine/invoices/{id}/callback-confirmed": "confirmSupplierCallback",
  // The out-of-band call-back of a new or changed payee account, signed with the person's passkey (X-PLAN-062).
  "GET /v1/engine/own-account": "getOwnAccount",
  "POST /v1/engine/own-account": "setOwnAccount",
  "POST /v1/engine/proposals/{id}/own-bank-check": "clearOwnBankCheck",
  "POST /v1/engine/proposals/{id}/file-thrown-away": "throwAwayBankFile",
  "POST /v1/engine/supplier-contacts": "addSupplierContact",
  "POST /v1/engine/callbacks/accounts/{id}/phone": "addFoundSupplierPhone",
  "GET /v1/engine/supplier-contacts/{id}/export": "exportSupplierContactPerson",
  "POST /v1/engine/person-search": "searchInvoicesForPerson",
  "POST /v1/engine/supplier-contacts/{id}/erase": "eraseSupplierContactPerson",
  "GET /v1/engine/callbacks": "listCallbacks",
  "POST /v1/engine/callbacks/open": "openCallbackTask",
  "GET /v1/engine/callbacks/{id}/statement": "getCallbackStatement",
  "POST /v1/engine/callbacks/{id}/outcome": "recordCallbackOutcome",
  "GET /v1/engine/bill-calls": "listBillCalls",
  "GET /v1/engine/bill-calls/{id}": "getBillCall",
  "GET /v1/engine/bill-calls/{id}/withdrawal": "getBillCallWithdrawal",
  "POST /v1/engine/bill-calls/{id}/withdraw": "withdrawBillCall",
  "GET /v1/engine/bill-calls/{id}/statement": "getBillCallStatement",
  "POST /v1/engine/bill-calls/{id}/note": "noteBillCall",
  // A person ends a possible invoice clone's hold, or asks the payee's bank again (round 7).
  "POST /v1/engine/hold-actions/challenge": "startHoldActionConfirmation",
  "POST /v1/engine/invoices/{id}/rejection": "rejectInvoiceAsOwner",
  "POST /v1/engine/invoices/{id}/release-copy": "releaseCopyMatch",
  "POST /v1/engine/invoices/{id}/do-not-pay": "doNotPayInvoice",
  "POST /v1/engine/invoices/{id}/paid-elsewhere": "closePaidElsewhere",
  "POST /v1/engine/invoices/{id}/paid-elsewhere/reopen": "reopenPaidElsewhere",
  "POST /v1/engine/invoices/{id}/accept-credit": "acceptCreditNote",
  "GET /v1/engine/purchase-orders": "listPurchaseOrders", "POST /v1/engine/purchase-orders": "addPurchaseOrder", "POST /v1/engine/purchase-orders/receipt": "recordGoodsReceipt",
  "GET /v1/engine/reconciliation": "listBankDifferences", "POST /v1/engine/reconciliation/{id}/take": "takeBankDifference", "POST /v1/engine/reconciliation/{id}/sign-off": "closeBankDifference",
  "POST /v1/engine/purchase-orders/close": "closePurchaseOrder", "POST /v1/engine/purchase-orders/link": "linkInvoiceToOrder", "POST /v1/engine/purchase-orders/unlink": "unlinkInvoiceFromOrder", "POST /v1/engine/purchase-orders/import": "importPurchaseOrders",
  "POST /v1/engine/invoices/{id}/hold-cleared": "carryOnHeldInvoice",
  "POST /v1/engine/invoices/{id}/release-debit": "releaseDirectDebitHold", "POST /v1/engine/invoices/{id}/correction-set-aside": "setCorrectionAside",
  "GET /v1/engine/payees": "listPayees",
  "POST /v1/engine/payees/{id}/ask-bank": "askPayeeBankAgain",
  "GET /v1/security/settings": "getSecuritySettings",
  "GET /v1/security/encrypted": "getWhatIsEncrypted",
  "GET /v1/security/sync-pq": "getSyncPqSetting",
  "POST /v1/security/sync-pq": "setSyncPqSetting",
  "GET /v1/security/ip-allowlist": "getKeyIpAllowlist",
  "POST /v1/security/ip-allowlist": "setKeyIpAllowlist",
  "GET /v1/security/passkey-aaguids": "getPasskeyAaguids",
  "POST /v1/security/passkey-aaguids": "setPasskeyAaguids",
  "GET /v1/waiting": "listWaitingChanges",
  "POST /v1/waiting/{id}/confirm": "confirmWaitingChange",
  "POST /v1/waiting/{id}/stop": "stopWaitingChange",
  "GET /v1/changes": "listProposedChanges",
  "GET /v1/incident": "listDataIncidents",
  "GET /v1/incident/{id}/register.csv": "downloadDataIncidentRegister",
  "POST /v1/changes/{id}/challenge": "proposedChangeChallenge",
  "POST /v1/changes/{id}/confirm": "confirmProposedChange",
  "POST /v1/changes/{id}/reject": "rejectProposedChange",
  "POST /v1/security/settings": "setSecuritySettings",
  // The company's own key (cloud/src/tenantKeys.ts, 4 Dec).
  "GET /v1/security/customer-key": "getCustomerKey",
  "POST /v1/security/customer-key": "setCustomerKey",
  "POST /v1/security/customer-key/check": "checkCustomerKey",
  "GET /v1/alerts": "getAlertSettings",
  "POST /v1/alerts/targets": "addAlertTarget",
  "DELETE /v1/alerts/targets/{id}": "removeAlertTarget",
  "POST /v1/alerts/pending/{id}/confirm": "confirmPendingTarget",
  "GET /v1/chat-hooks": "listChatHooks",
  "POST /v1/chat-hooks/{product}": "setChatHook",
  "DELETE /v1/chat-hooks/{product}": "removeChatHook",
  "POST /v1/chat-hooks/{product}/test": "testChatHook",
  // The pilot sandbox (10 Dec 2026, cloud/src/pilot.ts).
  "GET /v1/sandbox": "getSandbox",
  "GET /v1/usage": "getInvoiceUsage",
  "POST /v1/sandbox/invoices": "submitSandboxInvoice",
  "POST /v1/ai/invoices": "submitInvoice",
  "GET /v1/ai/openapi.json": "getAiSubmitOpenApi",
  "POST /v1/sandbox/copies": "makePracticeCopy",
  "POST /v1/sandbox/generate": "generateSandboxInvoices",
  "GET /v1/sandbox/document": "getPracticeDocument",
  "POST /v1/sandbox/practice-limit": "setPracticeLimit",
  "POST /v1/auth/starter": "openStarterSession",
  "GET /v1/sandbox/time": "getTimeSaved",
  "POST /v1/sandbox/time": "tellTimeSpent",
  "GET /v1/sandbox/time.pdf": "getTimeSavedPdf",
  "GET /v1/sandbox/report.pdf": "getPilotReportPdf",
  "GET /v1/sandbox/accountant.pdf": "getAccountantPagePdf",
  "GET /v1/sandbox/claude": "getClaudeUse",
  "GET /v1/sandbox/end": "getSandboxEndReport",
  "GET /v1/sandbox/end.pdf": "getSandboxEndReportPdf",
  "POST /v1/sandbox/reset": "resetSandbox",
  "GET /v1/airwallex/account": "getAirwallexAccount",
  "POST /v1/airwallex/account": "openAirwallexAccount",
  "GET /v1/airwallex/binding": "getAirwallexBinding",
  "POST /v1/airwallex/onboarding-link": "createAirwallexOnboardingLink",
  "POST /v1/airwallex/webhook": "receiveAirwallexAccountEvent",
  "POST /v1/airwallex/account/refresh": "refreshAirwallexAccount",
  "GET /v1/connect": "listConnectedAccounts",
  "POST /v1/connect/{provider}/start": "startConnect",
  "GET /v1/connect/{provider}/callback": "connectCallback",
  "POST /v1/connect/{provider}/finish": "finishConnect",
  "GET /v1/connect/{provider}/token": "getConnectAccessToken",
  "DELETE /v1/connect/{provider}": "disconnectAccount",
  "POST /v1/connect/xero/bills": "pushBillsToXero",
  "POST /v1/connect/airwallex/webhook": "receiveAirwallexPartnerEvent",
  "GET /v1/openapi.json": "getOpenApi",
  "GET /v1/openapi.read.json": "getReadOpenApi",
  "GET /v1/export/csv/{format}/{kind}": "exportCsv",
  "GET /v1/connections/mine": "listMyConnections",
  "GET /v1/connections": "listConnections",
  "GET /v1/recovery": "listRecoveries",
  "POST /v1/recovery/{request}/cancel": "cancelRecovery",
  "POST /v1/auth/challenge": "startSignIn",
  "POST /v1/auth/login": "signIn",
  "POST /v1/auth/enrol": "enrolPasskey",
  "POST /v1/auth/invite": "readInvite",
  "POST /v1/auth/guest": "signInAsGuest",
  "GET /v1/auth/oidc": "listSignInProviders",
  "POST /v1/auth/oidc/{provider}/start": "startOidcSignIn",
  "GET /v1/auth/oidc/{provider}/callback": "oidcCallback",
  "POST /v1/auth/oidc/apple/callback": "appleOidcCallback",
  "POST /v1/auth/oidc/{provider}/finish": "finishOidcSignIn",
  "GET /v1/me/identities": "listMyIdentities",
  "GET /v1/me/data": "getMyData",
  "POST /v1/me/identities/{provider}/start": "startIdentityLink",
  "POST /v1/me/identities/{provider}/finish": "finishIdentityLink",
  "DELETE /v1/me/identities/{provider}": "unlinkIdentity",
  "POST /v1/auth/step-up/start": "startStepUp",
  "POST /v1/auth/step-up": "finishStepUp",
  "POST /v1/auth/logout": "signOut",
  "POST /v1/feedback": "sendFeedback",
  "GET /v1/feedback": "listFeedback",
  "GET /v1/pilot/progress": "pilotProgress",
  "GET /v1/pilot/summary": "getPilotSummary",
  "GET /v1/pilot/closing": "getPilotClosing",
  "POST /v1/pilot/next": "askAfterPilot",
  "POST /v1/pilot/answers": "answerAfterPilot",
  "GET /v1/pilot/deletion/{receipt}": "getPilotDeletionReceipt",
  "GET /v1/copies-elsewhere/{receipt}": "getCopiesElsewhere",
  "GET /v1/pilot/program": "getPilotProgram",
  "POST /v1/pilot/program/start": "startPilotProgram",
  "POST /v1/pilot/program/pace": "setPilotProgramPace",
  "POST /v1/pilot/program/assumption": "setPilotProgramAssumption",
  "POST /v1/pilot/program/claude": "setPilotProgramClaude",
  "GET /v1/sessions": "listSessions",
  "DELETE /v1/sessions/{id}": "endSession",
  "POST /v1/company": "updateCompany",
  "POST /v1/me/language": "setMyLanguage",
  "POST /v1/me/name": "setMyName",
  "GET /v1/invoices/{id}/document": "getInvoiceDocument",
  "GET /v1/vendors": "listVendors",
  "GET /v1/payments": "listPayments",
  "GET /v1/payments/{id}/evidence": "getDisputeEvidence",
  "POST /v1/payments/{id}/evidence/reveal": "revealDisputeIntent",
  "GET /v1/transactions": "listTransactions",
  "GET /v1/transactions/summary": "getTransactionSummary",
  "GET /v1/transactions/export.csv": "exportTransactionsCsv",
  "GET /v1/transactions/{id}": "getTransaction",
  "GET /v1/ledger/entries": "listLedgerEntries",
  "GET /v1/reports/{name}": "getReport",
  "GET /v1/agents": "listAgents",
  "GET /v1/authority-map": "getAuthorityMap",
  "GET /v1/treasury": "getTreasury",
  "GET /v1/receivables": "getReceivables",
  "GET /v1/compliance": "getCompliance",
  "GET /v1/cards": "listCards",
  "GET /v1/cards/scope": "getCardScope",
  "GET /v1/cards/edge/latest": "getLatestCardEdgeTest",
  "POST /v1/cards/actions": "requestCardAction",
  "POST /v1/cards/actions/{id}/sign": "signCardAction",
  "GET /v1/partner-rails": "getPartnerRails",
  "GET /v1/agents/{id}/wallet-pass": "getAgentWalletPass",
  "POST /v1/agents/{id}/wallet-pass/link": "createWalletPassLink",
  "GET /v1/wallet-pass/{link}": "getWalletPassByLink",
  "GET /v1/card-design": "getCardDesign",
  "POST /v1/card-design": "setCardDesign",
  "GET /v1/negotiation/recorded": "getRecordedNegotiation",
  "POST /v1/agents/{id}/phone-card/link": "createPhoneCardLink",
  "GET /v1/tokenisation": "getTokenisation",
  "GET /v1/airwallex-live/{view}": "getAirwallexLiveView",
  "GET /v1/books/bookings": "listBookings",
  "GET /v1/books/invoices/{id}/journal": "getInvoiceJournal",
  "GET /v1/dashboard": "getDashboard",
  "GET /v1/insights": "getInsights",
  "GET /v1/home": "getHome",
  "GET /v1/search": "searchRecords",
  "GET /v1/statements/{id}": "getStatement",
  "GET /v1/month-end": "getMonthEnd",
  "POST /v1/month-end/answers": "answerMonthEnd",
  "POST /v1/month-end/look": "lookAtMonthEnd",
  "GET /v1/month-end/{month}/package": "getMonthEndPackage",
  "GET /v1/night": "getLastNight",
  "GET /v1/finder": "getFindings",
  "POST /v1/finder/answers": "answerFinding",
  "GET /v1/questions": "listSupplierQuestions",
  "GET /v1/invoices/{id}/question": "getSupplierQuestion",
  "POST /v1/invoices/{id}/question": "recordSupplierQuestion",
  "GET /v1/payday": "getPayday",
  "POST /v1/payday": "setPayday",
  "GET /v1/its-me": "getKeyCheckPeople",
  "POST /v1/its-me": "askForKey",
  "GET /v1/its-me/{id}": "getKeyCheck",
  "POST /v1/its-me/{id}": "closeKeyCheck",
  "GET /v1/its-me/stage/{id}": "getKeyCheckStage",
  "GET /v1/its-me/answer/{id}": "getKeyCheckToAnswer",
  "POST /v1/its-me/answer/{id}": "answerKeyCheck",
  "GET /v1/invoices/{id}/who-said": "getWhoSaid",
  "GET /v1/shadow/decisions": "getShadowDecisions",
  "GET /v1/approvals/register": "listApprovalDecisions",
  "GET /v1/suppliers/summary": "listSupplierSummaries",
  "POST /v1/shadow/marks": "markShadowDecision",
  "POST /v1/shadow/import": "importShadowPayments",
  "POST /v1/suppliers/import": "importSupplierList",
  "GET /v1/invoices/{id}/ubl": "getInvoiceUbl",
  "GET /v1/books/files": "listBookFiles",
  "GET /v1/books/files/preview": "previewBookFile",
  "POST /v1/books/files": "makeBookFile",
  "GET /v1/books/files/codes": "getPackageCodes",
  "POST /v1/books/files/codes": "savePackageCodes",
  "GET /v1/books/files/{n}/file": "downloadBookFile",
  "GET /v1/books/codes": "getBookCodes",
  "POST /v1/books/codes": "saveBookCodes",
  "POST /v1/books/codes/import": "importBookCodes",
  "GET /v1/engine/invoices/{id}/booking": "getInvoiceBooking",
  "POST /v1/engine/invoices/{id}/booking": "changeInvoiceBooking",
  "GET /v1/company/pages": "getCompanyPages",
  "GET /v1/pq": "getPostQuantumStatus",
  "GET /v1/pq/keys": "getPostQuantumKeys",
  "POST /v1/company/pages": "setCompanyPages",
  "GET /v1/users/{id}/role-rights": "getRoleRights",
  "POST /v1/me/ai-told": "recordAiTold",
  "POST /v1/company/own-read": "giveOwnReadConsent",
  "POST /v1/company/own-read/withdraw": "withdrawOwnReadConsent",
  "POST /v1/records/proof": "startProofOfPeriod",
  "POST /v1/records/proof/{id}/next": "nextProofPart",
  "GET /v1/access-review.csv": "getAccessReviewCsv",
  "GET /v1/access-review": "getAccessReview",
  "POST /v1/access-review/challenge": "startAccessReviewSignOff",
  "POST /v1/access-review/sign-off": "signOffAccessReview",
  "GET /v1/records/data": "getYourData",
  // 24 Dec 2026: the company's own record of data breaches (./incidents.ts).
  "GET /v1/incidents": "listDataBreaches", "POST /v1/incidents": "recordDataBreach", "POST /v1/incidents/{id}/lines": "addDataBreachLine",
  "GET /v1/records/digests": "listMonthlyDigests",
  "GET /v1/agents/models": "listAgentModels",
  "GET /v1/records/digests/{month}": "getMonthlyDigest",
  "POST /v1/records/digest-mail": "setDigestMail",
  "POST /v1/users/{id}/deactivate": "deactivateUser",
  "POST /v1/auth/cfo-stop/challenge": "startCfoStop",
  "POST /v1/auth/cfo-stop": "stopAsCfo",
  "POST /v1/users/{id}/reactivate": "reactivateUser",
  "POST /v1/users/{id}/role": "setUserRole",
  "GET /v1/documents/{sha256}": "getDocument",
  "POST /v1/sync": "pushSync",
  "GET /v1/sync/state": "getSyncState",
  "GET /v1/mail/forwarding-confirmations": "listForwardingConfirmations",
  "GET /v1/mail/mailbox": "getMailboxConnection",
  "GET /v1/mail/mailbox/{id}": "saveMailboxMail",
  "GET /v1/mail/no-invoice": "listMailWithoutInvoice",
  "GET /v1/mail/{id}/summary": "readMailWithoutInvoice",
  "POST /v1/mail/{id}/settle": "settleMailWithoutInvoice",
  "GET /v1/mail": "listMail",
  "GET /v1/mail/{id}/raw": "getRawMail",
  "POST /v1/mail/{id}/done": "markMailDone",
  "GET /v1/audit/checkpoint-keys": "listCheckpointKeys",
  "GET /v1/security/events": "listSecurityEvents",
  "GET /v1/security/posture": "getSecurityPosture",
  "GET /v1/security/posture/device": "getDeviceSecurityPosture",
  "POST /v1/security/posture-keys": "createPostureKey",
  "POST /v1/security/auditor-keys": "createAuditorKey",
  "POST /v1/security/flow-keys": "createFlowKey",
  // What a flow in Power Automate calls (cloud/src/flow.ts, docs/integrations/power-automate.md).
  "GET /v1/flow/waiting": "listFlowWaiting",
  "GET /v1/flow/held": "listFlowHeld",
  "GET /v1/flow/open": "listFlowOpen",
  "POST /v1/flow/documents": "handInFlowDocument",
  "POST /v1/security/device-attest-keys": "createDeviceAttestKey",
  "POST /v1/security/device-read-keys": "createDeviceReadKey",
  "GET /v1/security/device-attestation": "getDeviceAttestation",
  "GET /v1/engine/slo": "getMoneySlo",
  "GET /v1/engine/notary/devices": "listNotaryDeviceAttestations",
  "POST /v1/engine/notary/devices": "registerNotaryDevice",
  "POST /v1/engine/notary/devices/reenrolments": "requestNotaryDeviceReenrolment",
  "GET /v1/engine/notary/devices/reenrolments": "listNotaryDeviceReenrolments",
  "POST /v1/engine/notary/devices/reenrolments/{id}/proof": "proveNotaryDeviceReenrolment",
  "POST /v1/engine/notary/devices/reenrolments/{id}/confirm": "confirmNotaryDeviceReenrolment",
  "POST /v1/engine/notary/devices/reenrolments/{id}/cancel": "cancelNotaryDeviceReenrolment",
  "GET /v1/engine/notary/devices/{device}/evidence": "getNotaryDeviceEvidence",
  "POST /v1/engine/notary/measurements/withdrawn": "withdrawNotaryMeasurement",
  "POST /v1/engine/notary/devices/{device}/nonce": "notaryDeviceAttestationNonce",
  "POST /v1/engine/notary/devices/{device}/attest": "attestNotaryDevice",
  "POST /v1/engine/passkey/pq/recovery": "requestPostQuantumLegRecovery",
  "POST /v1/engine/passkey/pq/recovery/{id}/confirm": "confirmPostQuantumLegRecovery",
  "POST /v1/engine/passkey/pq/recovery/{id}/cancel": "cancelPostQuantumLegRecovery",
  "GET /v1/security/key-use": "getSecurityKeyUse",
  "GET /v1/security/signals": "getSecuritySignals",
  "GET /v1/security/guard": "getSecurityGuard",
  "POST /v1/security/guard/{id}/undo": "undoSecurityGuardAction",
  "GET /v1/keys": "listApiKeys",
  "POST /v1/keys": "createApiKey",
  "POST /v1/keys/{id}/pq-channel": "pinRunnerChannelKey",
  "DELETE /v1/keys/{id}": "revokeApiKey",
  "GET /v1/users": "listUsers",
  "POST /v1/users/{id}/enrolment": "startPasskeyEnrolment",
  "GET /v1/users/{id}/passkeys": "listUserPasskeys",
  "DELETE /v1/users/{id}/passkeys/{credential}": "removeUserPasskey",
  "DELETE /v1/users/{id}/identities/{provider}": "removeUserIdentity",
  "POST /v1/users": "addUser",
  "POST /v1/users/{id}/erase": "eraseUser",
  "GET /v1/users/{id}/data": "exportUserData",
  "POST /v1/users/{id}/profile": "correctUser",
  "GET /v1/export": "exportCompany",
  "POST /v1/export/staged": "stageExport",
  "GET /v1/export/staged/{id}": "getStagedExport",
  "GET /v1/export/download/{id}/{part}": "downloadExportPart",
  "POST /v1/close": "closeCompany",
  "POST /v1/offboarding": "offboardCompany",
  "GET /v1/engine": "getEngineStatus",
  "POST /v1/engine/documents": "uploadDocument",
  "POST /v1/engine/passkey/start": "startApprovalPasskey",
  "POST /v1/engine/passkey/finish": "finishApprovalPasskey",
  "POST /v1/engine/passkeys/{credential}/revoke": "revokeApprovalKey",
  "POST /v1/engine/passkey/pq/start": "startPostQuantumLeg",
  "POST /v1/engine/passkey/pq/finish": "finishPostQuantumLeg",
  "GET /v1/engine/passkey/pq/wraps": "getPostQuantumLegWraps",
  "POST /v1/engine/passkey/pq/{credential}/revoke": "revokePostQuantumLeg",
  "POST /v1/engine/policy/second-key": "proposeSecondKeyRule",
  "POST /v1/engine/emergency-stop": "setEmergencyStop",
  "POST /v1/engine/payment-stop": "stopOrStartPayments",
  "POST /v1/engine/security-key/start": "startSecurityKey",
  "POST /v1/engine/security-key/finish": "finishSecurityKey",
  "POST /v1/engine/proposals/{id}/approve": "approveProposal",
  "POST /v1/engine/proposals/{id}/cancel": "cancelProposal",
  "POST /v1/engine/proposals/{id}/lines/{line}/remove": "removeBatchLine",
  "POST /v1/engine/proposals/{id}/release": "releaseProposal",
  "POST /v1/engine/policy/cooldown": "proposeCancelWindow",
  "GET /v1/engine/policy/security": "getSecuritySettingsArea",
  "POST /v1/engine/policy/security": "changeSecuritySettingsArea",
  "POST /v1/engine/proposals/{id}/retry": "retryProposal",
  "GET /v1/engine/airwallex": "getEngineBanks",
  "POST /v1/engine/invoices/{id}/supplier": "addSupplierFromInvoice", "POST /v1/engine/invoices/{id}/practice-supplier": "addPracticeSupplier",
  "POST /v1/engine/batch": "proposeBatch",
  "POST /v1/engine/deposit": "depositTestMoney",
  "POST /v1/engine/sync": "syncEngine",
  "GET /v1/engine/events": "listEngineEvents",
  "GET /v1/engine/vault": "listArchiveFiles",
  "GET /v1/engine/vault/file": "getArchiveFile",
  "GET /v1/autopilot": "getAutopilot",
  "GET /v1/stats": "getStats",
  "GET /v1/engine/samples": "listSampleInvoices",
  "POST /v1/engine/samples/{key}": "sendSampleInvoice",
  "POST /v1/engine/invoices/{id}/clear": "clearInvoiceHold",
  "POST /v1/engine/invoices/{id}/reject": "rejectInvoice",
  "GET /v1/engine/suppliers": "listSuppliersOnFile",
  "POST /v1/engine/compose": "composeInvoice",
  "GET /v1/engine/proposals/{id}/terms": "getProposalTerms",
  "POST /v1/engine/proposals/{id}/pay": "payProposal",
  "POST /v1/engine/proposals/{id}/payout/simulate": "simulatePayout",
  "GET /v1/engine/export": "exportEngine",
  "GET /v1/engine/export.pdf": "exportEnginePdf",
  "GET /v1/engine/proposals/{id}/bank-file": "getBankFile",
  "GET /v1/engine/proposals/{id}/dossier": "getPaymentDossier",
  "POST /v1/engine/shadow": "runShadowMode",
  "POST /v1/engine/bank-statements": "importBankStatement",
  "GET /v1/engine/keylog": "getKeyLog",
  "GET /v1/engine/approval-log": "getApprovalLog",
  "GET /v1/approval-logs/{log}": "readApprovalLog",
  "POST /v1/ask": "askPurser",
  "POST /v1/ask/company": "askPurserCompany",
  "GET /v1/ask/settings": "getAskSettings",
  "POST /v1/ask/company/check": "checkAskAnswer",
  "POST /v1/ask/settings": "setAskSettings",
  "GET /v1/claude/connectors": "listConnectorTokens",
  "POST /v1/claude/connectors": "createConnectorToken",
  "DELETE /v1/claude/connectors/{id}": "revokeConnectorToken",
  "POST /mcp": "mcp",
  "POST /mcp/airwallex": "mcpAirwallex",
  "GET /connect-ai": "getConnectAiPage",
  "GET /.well-known/oauth-protected-resource": "getProtectedResourceMetadata",
  "GET /.well-known/oauth-protected-resource/mcp": "getProtectedResourceMetadataForMcp",
  "GET /.well-known/oauth-authorization-server": "getAuthorizationServerMetadata",
  "POST /oauth/register": "registerOAuthClient",
  "GET /oauth/authorize": "getOAuthConsent",
  "POST /oauth/authorize": "answerOAuthConsent",
  "POST /oauth/token": "getOAuthToken",
  "GET /openapi.json": "getOpenApiDocument",
  "GET /api": "getApiReference",
  "GET /.well-known/agent.json": "getAgentCard",
  "GET /.well-known/agent-card.json": "getAgentCardAtNewName",
};


/**
 * A route's operationId: the SDK operations' own, else the hand-picked one (OPERATION_IDS), else (an internal route)
 * one made from its path: "GET /v1/try/state" → "getV1TryState".
 */
export function operationIdOf(method: string, path: string): string {
  const fixed = SDK_OPERATIONS[`${method} ${path}`]?.operationId ?? OPERATION_IDS[`${method} ${path}`];
  if (fixed) return fixed;
  const words = path.split("/").filter(Boolean).map((p) => (p.startsWith("{") ? `by ${p.slice(1, -1)}` : p))
    .join(" ").split(/[^A-Za-z0-9]+/).filter(Boolean);
  return method.toLowerCase() + words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join("");
}

/** The tags of the routes outside the public API: the hands-on demo's, the platform operator's and the site's icons. */
export const INTERNAL_TAGS: ReadonlySet<string> = new Set(["Platform", "Hands-on demo", "Site"]);
/** Whether a route is outside the public API (x-internal: true; left out of openapi/purser.public.yaml). */
export const isInternal = (path: string, need: string): boolean => INTERNAL_TAGS.has(tagOf(path, need));

/** The pilot in 5 minutes' own routes (cloud/src/try/pilotFive.ts): served by the hands-on demo's Worker only, for its own page. */
const PILOT_FIVE_PATH = /^\/v1\/pilot\/(?:start|state|reader|standin|share|delete)$/;
/** The group a route belongs to, for the document's tags and the reference page. */
export function tagOf(path: string, need: string): string {
  if (need === "platform" || path.startsWith("/v1/admin/")) return "Platform";
  if (path.startsWith("/v1/try") || PILOT_FIVE_PATH.test(path)) return "Hands-on demo";
  if (path.startsWith("/v1/engine")) return "Engine (payments)";
  if (path.startsWith("/v1/auth/") || path.startsWith("/v1/keys") || path.startsWith("/v1/users") || path.startsWith("/v1/security") || path.startsWith("/v1/recovery") || path === "/v1/me" || path.startsWith("/v1/me/")) return "Access";
  if (path === "/mcp" || path === "/mcp/airwallex" || path === "/mcp/headless" || path.startsWith("/oauth/") || path.startsWith("/.well-known/oauth") || path.startsWith("/v1/claude") || path === "/connect-ai") return "AI agents (MCP, OAuth)";
  // A company's did:web document (/companies/{company}/did.json), the issuer of its agents' credentials (20 Dec 2026).
  if (path.startsWith("/v1/agents/") || path.startsWith("/v1/kya/") || path.startsWith("/companies/") || path === "/v1/a2a" || path.startsWith("/v1/a2a/")) return "Agent passports (A2A)";
  if (path.startsWith("/.well-known/agent") || path === "/openapi.json" || path === "/api" || path.startsWith("/v1/openapi")) return "Discovery";
  if (!path.startsWith("/v1/")) return "Site";
  return "Company";
}

export const TAG_DESCRIPTIONS: Record<string, string> = {
  "Agent passports (A2A)": "An agent carries the CFO's signed spending limits (a passport); whoever it pays checks a spend against it, reserved on one counter. Above the passport the CFO signs the exact terms with a passkey. Public: the company's agent keys, Know Your Agent and the spend check.",
  Company: "The company's books, read-only for read keys: invoices, documents, suppliers, payments, the transactions register, the ledger and its reports; and the owner's settings.",
  "Engine (payments)": "The company's engine (test money): propose an invoice's payment (read + propose); approving is a signed-in person's passkey only, never a key.",
  Access: "Who may do what: passkey sign-in, sessions, API keys (read, sync, admin, propose) and people.",
  "AI agents (MCP, OAuth)": "Purser as a remote MCP server for AI clients, its connector tokens and its OAuth sign-in.",
  Discovery: "Machine-readable descriptions: this document, the A2A Agent Card and the API reference page.",
  Platform: "The platform operator's routes (the platform admin token).",
  "Hands-on demo": "The hands-on demo's own routes (/try): a visitor's test company, for a day, test money.",
  Site: "Icons and pages.",
};

// --- YAML ------------------------------------------------------------------------------------------------------------

/** A plain scalar YAML reads back as the same string; anything else is written JSON-quoted (valid YAML 1.2). */
function scalar(s: string): string {
  const plain = /^[A-Za-z_/][A-Za-z0-9 _./(){}-]*$/.test(s) && !/[ ]$/.test(s) && !/^(true|false|null|yes|no|on|off|~)$/i.test(s) && !/: | #/.test(s);
  return plain ? s : JSON.stringify(s);
}
const key = (k: string) => (/^[A-Za-z_$][A-Za-z0-9_$.-]*$/.test(k) ? k : JSON.stringify(k));

/** JSON-shaped data as block YAML: maps and lists indented by two, strings quoted where a plain one would change. */
export function toYaml(v: unknown, indent = 0): string {
  const pad = " ".repeat(indent);
  const inline = (x: unknown): string | null => {
    if (x === null) return "null";
    if (typeof x === "string") return scalar(x);
    if (typeof x === "number" || typeof x === "boolean") return String(x);
    if (Array.isArray(x) && x.length === 0) return "[]";
    if (typeof x === "object" && Object.keys(x as object).length === 0) return "{}";
    return null;
  };
  if (Array.isArray(v)) {
    return v.map((item) => {
      const one = inline(item);
      if (one !== null) return `${pad}- ${one}\n`;
      const body = toYaml(item, indent + 2);
      return `${pad}- ${body.slice(indent + 2)}`;
    }).join("");
  }
  if (typeof v === "object" && v !== null) {
    return Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined).map(([k, x]) => {
      const one = inline(x);
      return one !== null ? `${pad}${key(k)}: ${one}\n` : `${pad}${key(k)}:\n${toYaml(x, indent + 2)}`;
    }).join("");
  }
  return `${pad}${inline(v)}\n`;
}

/** The operations of a document, as "METHOD /path" (the test's view of openapi/purser.yaml, read back by its indentation). */
export function yamlOperations(yaml: string): string[] {
  const out: string[] = [];
  let inPaths = false, path = "";
  for (const line of yaml.split("\n")) {
    if (/^\S/.test(line)) { inPaths = line === "paths:"; continue; }
    if (!inPaths) continue;
    const p = /^ {2}("?)(\/[^"]*)\1:$/.exec(line);
    if (p) { path = p[2]!; continue; }
    const m = /^ {4}(get|post|put|patch|delete):$/.exec(line);
    if (m && path) out.push(`${m[1]!.toUpperCase()} ${path}`);
  }
  return out;
}
