// The registry's own words (cloud/src/connections.ts, in Dutch in cloud/src/consoleNl.ts), for an owner or a bookkeeper
// of a small firm: what a connection does and who does what to use it, in a few plain sentences. The site shows them
// under "How to connect", the portal under "Details". What a developer needs stands in the guide each entry links to, and
// the table below holds every fact that moved there (22 Dec 2026) to that guide.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUSINESS_EVENTS, connectionsCatalogue, REPO_BLOB } from "../cloud/src/connections.js";
import { CONNECTIONS_NL } from "../cloud/src/consoleNl.js";
import { bankFile } from "../src/redesign/connectionsPage.js";

const cat = connectionsCatalogue("https://cloud.test");
const all = [...cat.money, ...cat.connections, ...cat.planned];
const count = (...s: string[]) => s.join(" ").split(/\s+/).filter(Boolean).length;
/** Machinery: names of settings, commands, sign-in protocols, headers, paths, formats, and Purser's own word "runner". */
const JARGON = /\bnpm\b|\bnpx\b|OAuth|PKCE|\brunner\b|\bconnector (?:token|posts)|Bearer|HMAC|x-purser|\bheaders?\b|\bGET\b|\bPOSTs?\b|\bJSON\b|\bCSV\b|\bUBL\b|\bREST\b|\bRPC\b|OpenAPI|Block Kit|Adaptive Card|\bSPF\b|\bDKIM\b|\bDMARC\b|pacs\.|pain\.|Resend|Twilio|\bmock\b|stand-ins?|nabootsing|[A-Z0-9]+_[A-Z0-9_]+|\b[a-z]+_[a-z_]+\b|\b[a-z]+\.[a-z]+\b|(?:^|\s)[~.]?\/[a-z.]|--[a-z]|\bsrc\b|https?:|the platform\b|het platform\b|\bscope\b|x402|on chain|op de chain/;
/** What only Purser can do first: until it has, the entry must say so before it asks anything of the company. */
const PURSER_FIRST = ["airwallex", "exact", "xero", "quickbooks", "inbox", "sign-in", "bills-dropbox", "bills-google-drive", "bills-microsoft", "bills-mailbox", "phone-notices"];

describe("the registry's words", () => {
  it("are plain sentences: no machinery, at most 40 words in English and 46 in Dutch, what it does and what it takes together", () => {
    for (const c of [...all, bankFile()!]) {
      expect({ id: c.id, what: JARGON.exec(c.what)?.[0], needs: JARGON.exec(c.needs)?.[0] }).toEqual({ id: c.id, what: undefined, needs: undefined });
      const n = count(c.what, c.needs); expect({ id: c.id, n, ok: n <= 40 }).toEqual({ id: c.id, n, ok: true });
      for (const s of [c.what, c.needs]) expect(s).toMatch(/^[A-Z][^]*\.$/);
    }
    for (const c of all) {
      const nl = CONNECTIONS_NL[c.id]!; expect({ id: c.id, what: JARGON.exec(nl.what)?.[0], needs: JARGON.exec(nl.needs)?.[0] }).toEqual({ id: c.id, what: undefined, needs: undefined });
      const n = count(nl.what, nl.needs); expect({ id: c.id, n, ok: n <= 46 }).toEqual({ id: c.id, n, ok: true });
    }
  });

  it("say who must act: you, or Purser, and Purser first where the company can do nothing yet", () => {
    for (const c of all) {
      const nl = CONNECTIONS_NL[c.id]!.needs, first = PURSER_FIRST.includes(c.id);
      expect({ id: c.id, en: (first ? /^Purser must first / : /^You /).test(c.needs), nl: (first ? /^Purser moet (?:zich )?eerst / : /^Je /).test(nl) }).toEqual({ id: c.id, en: true, nl: true });
      if (first) { expect(c.needs).toMatch(/\. Then (?:you|each person) /); expect(nl).toMatch(/\. Daarna /); }
    }
    // Partly Purser's: the entry says which part.
    for (const [id, en, nl] of [["alerts", /Purser must first set up its e-mail service/, /moet Purser eerst zijn dienst instellen/], ["moneybird", /once Purser registers its app/, /zodra Purser zijn app/], ["peppol-network", /Purser has not built the link yet/, /Purser heeft de koppeling nog niet gebouwd/]] as const) {
      expect(all.find((c) => c.id === id)!.needs).toMatch(en); expect(CONNECTIONS_NL[id]!.needs).toMatch(nl);
    }
  });

  it("promise nothing the label does not: the limits of each stay in its words, in both languages", () => {
    const says = (id: string, en: RegExp, nl: RegExp) => { const c = all.find((x) => x.id === id)!, d = CONNECTIONS_NL[id]!; expect(`${c.what} ${c.needs}`).toMatch(en); expect(`${d.what} ${d.needs}`).toMatch(nl); };
    says("airwallex", /its own test account, with test money/, /eigen testrekening, met testgeld/); says("alta", /Test money only/, /Alleen testgeld/); says("visa-airi", /test card/, /testkaart/);
    says("quickbooks", /Sending bills is planned/, /Facturen versturen staat gepland/); says("xero", /as drafts\. Purser never approves or pays/, /als concept.*keurt daar nooit een factuur goed en betaalt er nooit een/);
    says("peppol-ubl", /never received one over the Peppol network/, /nog nooit een ontvangen via het Peppol-netwerk/); says("iso20022", /No bank sent it/, /Geen bank heeft het verstuurd/); says("t0", /moves no money/, /niets betaald/);
    for (const id of ["mcp", "sdks", "zapier-make", "n8n", "slack-teams", "alerts"]) says(id, /never approve|cannot approve|Nobody can approve/, /[Gg]oedkeuren/);
    for (const c of all) expect(`${c.what} ${c.needs}`).not.toMatch(/\b(?:certified by|partner|guarantee|instantly|secure|encrypted|production)\b/i);
  });

  it("leave nothing behind: every technical fact that stood in the catalogue is in the guide the entry links to", () => {
    const FACTS: Record<string, string[]> = {
      airwallex: ["own Airwallex account (main run, 7 November), or OAuth: [real-customers.md]", "an FX quote", "metadata.approval_sha256", "checks the account and name before the CFO is asked", "Airwallex has its own lock"], alta: ["METAL_RPC_URL", "wallet per agent", "x402", "two passkeys", "anchored on chain"],
      "visa-airi": ["KIT11_AIRI_RAIL=on", "Airwallex sandbox keys", "Airi's test card", "Visa Intelligent Commerce"], "agent-api": ["npm run -s mcp", "KIT11_AGENT", "29 October", "request_limit_raise"],
      t0: ["T0_API_KEY", "npm run t0", "shared sandbox entity", "account by account"], mcp: ["read tools, resources and prompts", "OAuth 2.1", "connector token", "Windsurf", "Le Chat", "GitHub Copilot"],
      claude: ["Add custom connector", "/mcp", "13 Nov", "iOS app", "Claude Code"], chatgpt: ["Client ID", "OAuth", "OpenAI"], cursor: ["mcp.json", "Add to Cursor"], vscode: ["Add to VS Code", "MCP: Add Server", "agent mode"],
      gemini: ["gemini mcp add --transport http"], windsurf: ["serverUrl", "headers", "Devin"], "ms-copilot": ["Dynamic discovery", "Model Context Protocol", "OAuth 2.0"], "gh-copilot": ["COPILOT_MCP_PURSER_AUTH", "~/.copilot/mcp-config.json"], lechat: ["Custom MCP Connector", "dynamic client registration"],
      "awx-codemode": ["/mcp/airwallex", "`search`", "`execute`", "`GET` only", "stand-in gateway", "no live read is on record"], rest: ["read-scoped key", "/v1/openapi.read.json", "transactions register", "Settings, API"],
      webhook: ["x-purser-signature: t=", "HMAC-SHA256", "public https", "security events", "runner's alerts", ...BUSINESS_EVENTS], sdks: ["purser-client", "sdk/typescript", "no approve method", "PURSER_API_KEY"], a2a: ["/.well-known/agent.json", "Agent2Agent", "reads or proposes"],
      "zapier-make": ["read and propose", "HTTP", "webhook", "OpenAPI", "have not been run in Zapier, Make"], n8n: ["n8n-nodes-purser", "Community Nodes", "read and propose", "Not yet"],
      "xero-csv": ["*ContactName", "journals", "/v1/export/csv/"], "quickbooks-csv": ["Bill No", "RFC 4180"], "exact-csv": ["Inkoopboekingen", "Memoriaalboekingen"], "xero-runner": ["ERP_XERO_CLIENT_ID", "mock", "`DRAFT` by default", "ManualJournals"],
      exact: ["ERP_EXACT_OAUTH=on", "sealed per company", "REST API", "/v1/connect/exact/start", "not yet run against a live Exact administration"], xero: ["OAuth2 with PKCE", "sealed per company", "refreshed", "disconnects", "stand-in", "Demo Company", "DRAFT"],
      quickbooks: ["OAuth2", "sealed", "disconnects", "Intuit", "planned, not built", "not yet run against an Intuit"], moneybird: ["ERP_MONEYBIRD_TOKEN", "**`documents`** scope", "OAuth application", "no CSV import", "sandbox"],
      "bc-odoo": ["--dry-run", "Dynamics 365", "Odoo (17, 18)", "ERP_BC_CLIENT_ID", "ERP_ODOO_API_KEY", "not been tested against a live system"], "peppol-ubl": ["UBL", "BIS", "handcrafted", "official OpenPeppol examples", "no message received from the network"],
      iso20022: ["npm run iso20022", "pacs.008.001.08", "official schema", "not a message a bank sent"], "slack-teams": ["Block Kit", "Adaptive Card", "20 failed events in a row", "30 an hour", "Send a test", ...BUSINESS_EVENTS],
      inbox: ["SPF, DKIM, DMARC", "sender_unverified", "The mail domain is routed since 18 December 2026", "confirmation code", "Cloudflare Email", "Microsoft 365"], "sign-in": ["stand-in provider", "OIDC_GOOGLE_CLIENT_ID", "passkey"], alerts: ["Resend", "Twilio", "stand-in", "not yet sent live", "why it waits"],
      workplace: ["Sheets", "viewer", "mock", "PURSER_GOOGLE_CLIENT_ID", "OneDrive"], "bank-statements": ["CAMT.053", "MT940", "Rabobank", "not confirmed by the bank"], "calendar-link": ["shown once", "Face ID", "SHA-256"], "sheet-link": ["IMPORTDATA", "/v1/invoices.csv", "Power Query"], "power-automate": ["purser.connector.swagger.json", "OpenAPI 2.0", "Power Automate"], "bills-dropbox": ["App folder", "App folder"], "bills-google-drive": ["drive.readonly", "drive.file"], "bills-microsoft": ["Files.Read", "Sites.Selected"], "bills-mailbox": ["gmail.readonly", "Mail.Read"], "google-chat": ["Google Chat", "Apps & integrations"], "discord": ["Discord", "Integrations, Webhooks"], "telegram": ["@BotFather"], "phone-notices": ["Home Screen"], export: ["staged JSON parts with signed links", "/v1/export", "Settings, Your data"], "peppol-network": ["Access Point", "Nothing about Peppol is live"],
    };
    expect(Object.keys(FACTS).sort()).toEqual(all.map((c) => c.id).sort());
    const flat = (s: string) => s.replace(/\s+/g, " ");
    for (const c of all) {
      const guide = flat(readFileSync(new URL(`../${c.doc.slice(REPO_BLOB.length).split("#")[0]}`, import.meta.url), "utf8"));
      expect({ id: c.id, doc: c.doc.slice(REPO_BLOB.length), missing: FACTS[c.id]!.filter((f) => !guide.includes(f)) }).toEqual({ id: c.id, doc: c.doc.slice(REPO_BLOB.length), missing: [] });
    }
  });
});
