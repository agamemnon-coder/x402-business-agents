// How an AI agent finds Purser and hands a person the next step (13 Dec 2026, the owner: "make it as easy as possible
// for AI agents to find me and use me for partnerships, pilots, demos"). One place for:
//
//   AGENT_ACTIONS      the four next steps an agent can offer a person (request a pilot, book a demo, a partnership
//                      inquiry, try the demo): what to send, where it goes, what happens next. Each is a link a person
//                      opens; there is no new write endpoint. The pilot form (/business#pilot) asks for a name and a work
//                      e-mail only (src/business/pilotRequest.ts) and a person sends it.
//   CONTACT_POINTS     the same steps as schema.org ContactPoints, added to every page's Organization (src/redesign/ui.ts).
//   mcpCard()          /.well-known/mcp.json: where the read-only MCP server is, read from server.json (the registry entry).
//   serverCard()       /.well-known/mcp/server-card.json: the same server as an MCP Server Card (SEP-2127, the
//                      ext-server-card schema v1), which /.well-known/mcp.json also carries beside its own fields.
//   ALTERNATE_LINKS    <link rel="alternate"> to llms.txt and the agent card, in every page's head.
//
// An agent can read, judge and recommend. It never signs a company up, approves or pays: a person decides. No personal
// address here (the owner, 30 Nov: only /privacy carries one); test money only.

import serverJson from "../../server.json" with { type: "json" };
import { PILOT_REPLY_WORKING_DAYS } from "../business/pilotRequest.js";
import { DEMO_CONNECTOR_TOKEN, PURSER_CLOUD_MCP } from "../ui/more.js";
import { SITE_URL } from "../ui/siteUrl.js";

const REPO = "https://github.com/agamemnon-coder/x402-business-agents";

export interface AgentAction {
  id: "request_pilot" | "book_demo" | "partnership_inquiry" | "try_demo";
  name: string;
  /** What the agent does: always hand a person a link. */
  description: string;
  /** What a person sends, in their own words. */
  send: string;
  /** Where the person goes. */
  url: string;
  /** What happens next, and who decides. */
  next: string;
  /** The schema.org contact type. */
  contactType: string;
  icon: string;
}

/** The four next steps, each a link a person opens; nothing an agent can send in their place. */
export function agentActions(site = SITE_URL): AgentAction[] {
  const form = `${site}/business#pilot`;
  const reply = `a person at Purser replies within ${PILOT_REPLY_WORKING_DAYS} working days`;
  return [
    { id: "request_pilot", name: "Request a pilot", icon: "rocket", contactType: "pilot request",
      description: "Hand a person at the company the pilot form: the free 30-day pilot in the Airwallex sandbox, test money only. Read /pilot.json for the terms first.",
      send: "their name and work e-mail address, nothing else (the form asks for no more)", url: form,
      next: `${reply}; the company's approver then sets up a passkey. A person decides at every step.` },
    { id: "book_demo", name: "Book a demo", icon: "calendar-range", contactType: "demo request",
      description: "For a walkthrough with a person, the same form; to see it now, the recorded demo (/watch) or the live demo at the top of /home, which needs a person with a passkey.",
      send: "their name and work e-mail address on the form; say \"demo\" when Purser replies", url: form,
      next: `${reply} to find a time. There is no booking calendar: a person agrees the time.` },
    { id: "partnership_inquiry", name: "Partnership inquiry", icon: "users", contactType: "partnerships",
      description: "For a bank, a platform or another agent's builder: the same form. What Purser uses of each partner today is on /partners/airwallex and /docs; no partnership exists yet.",
      send: "their name and work e-mail address on the form", url: form,
      next: `${reply}. A person decides whether and how to work together.` },
    { id: "try_demo", name: "Try the demo", icon: "play", contactType: "product demo",
      description: `The live demo, at the top of the home page: no sign-up, a made-up company, test money. It needs a person with a passkey (Face ID, a fingerprint or a security key); an agent cannot sign in their place. Or connect an MCP client to ${PURSER_CLOUD_MCP} with the demo company's read-only token ${DEMO_CONNECTOR_TOKEN}.`,
      send: "nothing: the person opens it and presses Sign", url: `${site}/home`,
      next: "the demo reads and proposes; above the limit only a passkey approves, and only test money moves." },
  ];
}

/** The steps as schema.org ContactPoints (no e-mail address: each is a page a person opens). */
export function contactPoints(site = SITE_URL): Record<string, unknown>[] {
  return agentActions(site).map((a) => ({ "@type": "ContactPoint", contactType: a.contactType, url: a.url, availableLanguage: ["en"], description: a.name }));
}

/** Adds the contact points to each Organization in a page's JSON-LD that has none. */
export function withContactPoints<T extends Record<string, unknown> | Record<string, unknown>[]>(ld: T, site = SITE_URL): T {
  const add = (n: Record<string, unknown>) => (n["@type"] === "Organization" && !("contactPoint" in n) ? { ...n, contactPoint: contactPoints(site) } : n);
  return (Array.isArray(ld) ? ld.map(add) : add(ld)) as T;
}

/** The Organization node for a page that has none of its own (/for-agents). */
export const organizationLd = (site = SITE_URL) => ({ "@context": "https://schema.org", "@type": "Organization", name: "Purser", url: site, logo: `${site}/icon.png`, sameAs: [REPO], contactPoint: contactPoints(site) });

/** The MCP Server Card schema (SEP-2127; github.com/modelcontextprotocol/ext-server-card, v1). */
export const SERVER_CARD_SCHEMA = "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json";
/** The MCP revisions Purser Cloud's server speaks, newest first (cloud/src/claude/mcp.ts PROTOCOL_VERSIONS; a test holds them equal). */
export const MCP_PROTOCOL_VERSIONS = ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;

type ServerEntry = Pick<typeof serverJson, "name" | "title" | "description" | "version" | "remotes"> & Partial<Pick<typeof serverJson, "websiteUrl" | "repository" | "icons">>;

/** server.json's streamable-http remote, which must be Purser Cloud's MCP address. */
function cloudRemote(server: ServerEntry) {
  const remote = server.remotes.find((r) => r.type === "streamable-http");
  if (!remote || remote.url !== PURSER_CLOUD_MCP) throw new Error("server.json's remote is not Purser Cloud's MCP address");
  return remote;
}

/**
 * The MCP Server Card (/.well-known/mcp/server-card.json): identity and the remote, from server.json, so the card and
 * the registry entry cannot differ. Tools are not listed (a card never lists them: a client asks tools/list).
 */
export function serverCard(site = SITE_URL, server: ServerEntry = serverJson) {
  const remote = cloudRemote(server);
  return {
    $schema: SERVER_CARD_SCHEMA,
    name: server.name,
    version: server.version,
    description: server.description,
    title: server.title,
    ...(server.websiteUrl ? { websiteUrl: server.websiteUrl } : {}),
    ...(server.repository ? { repository: server.repository } : {}),
    ...(server.icons ? { icons: server.icons } : {}),
    remotes: [{ ...remote, supportedProtocolVersions: [...MCP_PROTOCOL_VERSIONS] }],
    _meta: {
      "com.purseragent/discovery": {
        cannot: "approve, pay, change a limit or write to the books: every payment above the limit needs the CFO's passkey (Face ID)",
        money: "test money only",
        auth: "Optional bearer token (a Purser connector token, or purser-demo-read-only for the made-up demo company); without one the client signs in by OAuth at the server's own host (RFC 9728 metadata there).",
        documentation: [`${REPO}/blob/main/docs/mcp.md`, `${site}/docs#connect-ai`, `${site}/for-agents`],
      },
    },
  };
}

/** The MCP server, where an agent looks for one (/.well-known/mcp.json): read from server.json, the registry entry. */
export function mcpCard(site = SITE_URL, server: ServerEntry = serverJson) {
  const remote = cloudRemote(server);
  return {
    // 21 Dec 2026: the Server Card's fields first ($schema, name, version, description, remotes), so a reader of the
    // SEP-2127 shape finds them here too; Purser's own fields after, as before.
    ...serverCard(site, server),
    schema: "purser.mcp-card/v1",
    name: server.name,
    title: server.title,
    description: server.description,
    version: server.version,
    endpoint: { url: remote.url, transport: remote.type },
    auth: { optional: true, demo_token: DEMO_CONNECTOR_TOKEN, how: "Authorization: Bearer <token>. The demo token reads a made-up company. Without a token the client signs in by OAuth." },
    can: "read the books (invoices, payments, the ledger, the CFO's policy); a propose-scoped token files a payment for the CFO's approval",
    cannot: "approve, pay, change a limit or write to the books: every payment above the limit needs the CFO's passkey (Face ID)",
    money: "test money only",
    registry_entry: `${REPO}/blob/main/server.json`,
    documentation: [`${REPO}/blob/main/docs/mcp.md`, `${site}/docs#connect-ai`, `${site}/for-agents`],
  };
}

/** Every page's head: where an agent reads Purser in plain text and as an agent card. */
export const ALTERNATE_LINKS = `<link rel="alternate" type="text/plain" href="/llms.txt" title="Purser for AI assistants (llms.txt)">
<link rel="alternate" type="application/json" href="/.well-known/agent-card.json" title="Purser's agent card (A2A)">`;
