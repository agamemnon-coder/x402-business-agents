// The ICT third-party register (docs/compliance/third-parties.json, DORA Art. 28(3)): every outside host the code
// calls belongs to a provider in it, and every host in it is one the code names; each provider's data levels are the
// classification's, each critical or important provider has an exit plan, and the rendered page is the register's.
// A host the code writes but never calls (a documentation link, an explorer link, Purser's own deployments, a
// placeholder in a test case) is listed below with the reason, so a new outside service cannot slip in unregistered.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CRITICALITY, LEVELS, loadRegister, registerMarkdown, REGISTER_FORMAT } from "../src/compliance/thirdParties.js";

function files(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) { if (n !== "node_modules") files(p, out); } else if (/\.ts$/.test(n) && !/\.gen\./.test(n)) out.push(p);
  }
  return out;
}

/** Hosts written in the code that it does not call, each with why. */
const NOT_CALLED: Record<string, string> = {
  // 21 Dec 2026 (agent readiness): spec and schema names in public agent files, never fetched by Purser.
  "agenticresourcediscovery.org": "the AI Catalog spec named in /.well-known/ai-catalog.json, never fetched",
  "contentsignals.org": "the Content Signals spec named in a robots.txt comment, never fetched",
  "static.modelcontextprotocol.io": "the MCP server card's $schema URL, never fetched",
  "schemas.agentskills.io": "the Agent Skills index's $schema URL, never fetched",
  "webmachinelearning.github.io": "the WebMCP draft named in a comment and on /for-agents, never fetched",
  "github.com": "links to the repository and its records",
  "json.schemastore.org": "the SARIF schema's name in a written SARIF file ($schema), never fetched",
  // 30 Nov (the owner: JSON-LD on every page): the vocabulary's name in each page's structured data, never fetched.
  "schema.org": "the JSON-LD vocabulary named in each page's structured data (@context), never fetched",
  // 20 Dec 2026: the DID document's JSON-LD contexts (src/agentpass/did.ts), named so verifiers know the terms; never fetched.
  "w3id.org": "the security vocabularies named in a company's DID document (@context), never fetched",
  // 21 Dec 2026 (sanctions screening): each official list's human-readable page beside the file the update script
  // downloads (src/compliance/sanctions/list.ts SOURCES); the script fetches only the files' hosts, which are registered.
  "data.europa.eu": "the EU sanctions list's page on the EU open data portal, named beside its file; never fetched",
  "main.un.org": "the UN Security Council list's page, named beside its file; never fetched",
  "ofac.treasury.gov": "OFAC's page of the SDN list, named beside its file; never fetched",
  // 21 Dec 2026: IndexNow's documentation, named in a comment of src/lib/indexNow.ts; the code calls api.indexnow.org only.
  "www.indexnow.org": "a link to IndexNow's documentation, in a comment",
  "docs.sigstore.dev": "a link to Sigstore's documentation, in a comment",
  "www.airwallex.com": "links to Airwallex's documentation and products",
  "airwallexdev.com": "a link to Airwallex's builder guide, in a comment",
  "testnet.metalntwx.com": "links to Alta's block explorer",
  "docs.metalntwx.com": "links to Alta's documentation",
  "developer.visa.com": "links to Visa's documentation",
  "developers.google.com": "links to Google's documentation",
  "developer.xero.com": "a link to Xero's documentation",
  "developer.moneybird.com": "a link to Moneybird's documentation",
  "developers.cloudflare.com": "links to Cloudflare's documentation and pricing",
  "learn.microsoft.com": "links to Microsoft's documentation",
  // 29 Dec 2026: what a token for Azure's AI services is made out to (src/azure/): a name in the question to the managed
  // identity. The services' own addresses are settings of the sandbox on Azure, in the register's row microsoft-azure-ai.
  "ai.azure.com": "the audience of a token for Azure OpenAI, a name and not a host called",
  "cognitiveservices.azure.com": "the audience of a token for Document Intelligence, a name and not a host called",
  // 18 Dec 2026: the connect page links each vendor's own steps for people to read; the code never calls them.
  "docs.github.com": "links to GitHub's documentation (the Copilot MCP steps on /connect-ai)",
  "docs.mistral.ai": "links to Mistral's documentation (the Le Chat connector steps on /connect-ai)",
  "mail.google.com": "the Gmail OAuth scope's name, not a host called",
  "platform.claude.com": "a link to Anthropic's pricing page",
  "privacy.claude.com": "a link on /privacy to Anthropic's own page about how long it keeps API data, for people to read",
  "claude.ai": "an origin allowed to call Purser Cloud's connector, not a host Purser calls",
  "claude.com": "an origin allowed to call Purser Cloud's connector, not a host Purser calls",
  // 24 Dec 2026: where each rule about data breaches was read (src/breach/law.ts); a page links there, nothing calls them.
  "www.edpb.europa.eu": "links to the EDPB's guidelines, never fetched",
  "www.autoriteitpersoonsgegevens.nl": "links to the Dutch supervisor's pages and form, never fetched",
  "wetten.overheid.nl": "links to Dutch law, never fetched",
  "eur-lex.europa.eu": "links to the regulations in the control map",
  // 30 Nov (compliance review item 1): /privacy names where a person may complain (GDPR Art. 77).
  "autoriteitpersoonsgegevens.nl": "a link to the Dutch supervisory authority on /privacy",
  "www.iso.org": "a link to the standard in the control map",
  "www.aicpa-cima.com": "a link to the criteria in the control map",
  "www.ecb.europa.eu": "a cited source of the unit economics, read by a person",
  "shields.io": "a link to the badge service in the proof page's text",
  // 30 Nov (the merge of the evidence sink): an example in its refusal text; the sink writes only to the bucket the
  // company names, its own account outside Purser's, so no provider of Purser's.
  "s3.eu-central-1.amazonaws.com": "an example endpoint in the evidence sink's refusal text; the sink calls only the bucket the company names, under the company's own account",
  "raw.githubusercontent.com": "where npm and PyPI show the badges of our own packages' pages from (src/ui/ownBadges.ts); the reader's browser asks, never the code",
  "img.shields.io": "badge images in the generated compliance pages, loaded by the reader's browser",
  "vscode.dev": "a link in the connect page",
  "youtu.be": "links to the demo films",
  "www.youtube-nocookie.com": "the demo film's embed, loaded by the visitor's browser",
  "kit11.site": "Purser's own site",
  "zeeland-betalen.nl": "a made-up payment page in an eval case",
  "mueller-zahlung.de": "a made-up payment page in an eval case",
  "www.mueller-soehne-gurtband.de": "a made-up supplier in an eval case",
  // 4 Dec (the merge of the post-quantum, attestation, witness and BYOK branches): sources cited in comments, and
  // names that are identifiers, not hosts called.
  "signal.org": "links to Signal's PQXDH, Double Ratchet and SPQR specifications, in comments",
  "security.apple.com": "a link to Apple's iMessage PQ3 article, in a comment",
  "certificates.trustedservices.intel.com": "where Intel's root CA and CRL were downloaded from, in comments; the root is pinned in the code",
  "kdsintf.amd.com": "AMD's Key Distribution Service named in a comment; the certificates come from the guest's report",
  "download.01.org": "links to Intel's DCAP specifications, in comments",
  "api.portal.trustedservices.intel.com": "a link to Intel's PCS API documentation, in a comment",
  // 30 Dec 2026, the decoys (src/decoys/): what is known of the practice, cited in comments. A decoy calls nobody.
  "owasp.org": "a link to OWASP AppSensor, in a comment",
  "zadzmo.org": "a link to Nepenthes, in a comment",
  "blog.cloudflare.com": "a link to Cloudflare's article on AI Labyrinth, in a comment",
  "cirg.org": "a link to the CIRG statement, in comments",
  "engineering.fb.com": "a link to Meta's Code Verify article, in a comment",
  "slsa.dev": "SLSA provenance's predicate type, a name in a written statement, never fetched",
  "docs.aws.amazon.com": "links to AWS KMS's documentation, in comments",
  "docs.cloud.google.com": "links to Cloud KMS's documentation, in comments",
  "blog.google": "a link to Google's article on post-quantum HTTPS in Chrome, in a comment",
  "www.rfc-editor.org": "a link to RFC 9116, in a comment",
  "developer.apple.com": "links to Apple's App Attest documentation, in comments",
  "www.apple.com": "where Apple's App Attestation root was downloaded from, in a comment; the root is pinned in the code",
  "www.w3.org": "links to the WebAuthn and Secure Payment Confirmation specifications, in comments",
  "fidoalliance.org": "a link to the FIDO Metadata Service specification, in a comment",
  "secure.globalsign.com": "where the MDS root certificate was downloaded from, in a comment; the root is pinned in the code",
  "opentimestamps.org": "a link to OpenTimestamps' site, in a comment; the calendars it calls are in the register",
  // pq-closeout (4 Dec): the final NIST IR 8547 cited by the Crypto Steward's policy v4, in a comment.
  "csrc.nist.gov": "a cited NIST publication (IR 8547, final), in a comment of the Crypto Steward's policy",
  "doi.org": "the same publication's DOI, in a comment",
  "dash.cloudflare.com": "a link the owner opens from Today (src/company/watch.ts); the desk fetches nothing there",
  // purser-os-hardening (4 Dec): the design its device attestation follows, cited in a comment.
  "keylime.dev": "a link to Keylime, whose design the Purser OS attestation follows, in a comment",
};
/** Placeholders, tests and Purser's own deployments, by the shape of the name. */
// purseragent.com (15 Dec 2026): Purser's own domain, the same kit11 Worker behind a custom domain set in Cloudflare.
const OWN_OR_PLACEHOLDER = /(^|\.)(example(\.[a-z]+)?|test|invalid|local|internal)$|\.workers\.dev$|^example\.|(^|\.)purseragent\.com$/;

const CODE_HOSTS = (() => {
  const out = new Map<string, string>();
  for (const f of [...files("src"), ...files("cloud/src"), ...files("worker/src")]) {
    for (const m of readFileSync(f, "utf8").matchAll(/https:\/\/([a-z0-9.-]+\.[a-z]{2,})/g)) if (!out.has(m[1]!)) out.set(m[1]!, f);
  }
  return out;
})();

describe("the ICT third-party register", () => {
  const r = loadRegister();

  it("is well formed: unique providers, a known criticality, the classification's levels, code that exists", () => {
    expect(r.format).toBe(REGISTER_FORMAT);
    expect(r.review_by > r.as_of).toBe(true);
    const ids = r.providers.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(["airwallex", "alta", "visa-airi", "anthropic", "cloudflare", "github", "t0", "moneybird"]));
    for (const p of r.providers) {
      expect(CRITICALITY, p.id).toContain(p.criticality);
      expect(p.data_shared.length, p.id).toBeGreaterThan(0);
      for (const d of p.data_shared) expect(LEVELS, p.id).toContain(d.level);
      for (const c of p.code) expect(existsSync(c), `${p.id}: ${c}`).toBe(true);
      expect(p.contract, p.id).toMatch(/^none/);
      if (p.reached_through) expect(ids, p.id).toContain(p.reached_through);
    }
  });

  it("gives each critical or important provider an exit plan that exists", () => {
    const plans = readFileSync("docs/compliance/exit-plans.md", "utf8");
    const headings = new Set([...plans.matchAll(/^## (.+)$/gm)].map((m) => m[1]!.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-")));
    for (const p of r.providers.filter((x) => x.criticality === "critical" || x.criticality === "important")) {
      expect(p.exit_plan, p.id).toMatch(/^exit-plans\.md#/);
      expect(headings.has(p.exit_plan!.split("#")[1]!), `${p.id}: ${p.exit_plan}`).toBe(true);
    }
    expect(r.providers.filter((p) => p.criticality === "critical").map((p) => p.id).sort()).toEqual(["airwallex", "alta", "cloudflare"]);
  });

  it("holds every outside host the code calls, and nothing the code does not name", () => {
    const registered = new Map(r.providers.flatMap((p) => p.hosts.map((h) => [h, p.id] as const)));
    expect(registered.size, "a host belongs to one provider").toBe(r.providers.reduce((n, p) => n + p.hosts.length, 0));
    const unregistered = [...CODE_HOSTS].filter(([h]) => !registered.has(h) && !(h in NOT_CALLED) && !OWN_OR_PLACEHOLDER.test(h)).map(([h, f]) => `${h} (${f})`);
    expect(unregistered, "outside hosts the code names that are neither in the register nor known not to be called").toEqual([]);
    const gone = [...registered.keys()].filter((h) => !CODE_HOSTS.has(h));
    expect(gone, "hosts in the register that the code no longer names").toEqual([]);
    const stale = Object.keys(NOT_CALLED).filter((h) => !CODE_HOSTS.has(h));
    expect(stale, "hosts listed as not called that the code no longer names").toEqual([]);
    for (const h of Object.keys(NOT_CALLED)) expect(registered.has(h), h).toBe(false);
  });

  it("is rendered to docs/compliance/third-parties.md (npm run compliance:controls)", () => {
    expect(readFileSync("docs/compliance/third-parties.md", "utf8")).toBe(registerMarkdown(r));
  });
});
