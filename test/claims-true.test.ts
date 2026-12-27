// What Purser says about itself in public, held to the code it is about (review of 22 Dec 2026, the claims): one fact,
// one wording, and a test that fails when either side moves. Offline: files and pure functions only.
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { ADMIN_KEY_MAX_DAYS } from "../cloud/src/adminKeys.js";
import { ensureSchema } from "../cloud/src/app.js";
import { sealedData } from "../cloud/src/yourData.js";
import { sqliteSql } from "../cloud/src/node.js";
import { ANSWERED_DAYS, CLOSE_DAYS, WAIT_DAYS } from "../cloud/src/pilotEnd.js";
import { companyClaudeOff, pilotSwitches } from "../cloud/src/pilotReads.js";
import { PILOT_WINDOW } from "../cloud/src/pilotWindow.js";
import { placementSetting } from "../cloud/src/engine/placement.js";
import { OFFBOARD_GRACE_DAYS } from "../cloud/src/privacy.js";
import { PILOT_FIVE_DAYS, PILOT_FIVE_DOCUMENTS } from "../cloud/src/try/pilotFiveCompany.js";
import { fitFromQuery } from "../src/lib/agentFit.js";
import { MTA_STS_MX } from "../src/lib/mtaSts.js";
import { statusFile } from "../src/redesign/agentFiles.js";
import { faqs } from "../src/redesign/business.js";
import { CLOUD_PREVIEW_LINE } from "../src/redesign/docs.js";
import { agentCard, QA } from "../src/redesign/forAgents.js";
import { NL_FAQ } from "../src/redesign/nl.js";
import { DUTCH_SUMMARY, HELD_LINE, TRIAL_DAYS, TRIAL_INVOICES, TRIAL_PRIVACY_LINES, privacyPage, residency } from "../src/redesign/privacy.js";
import { NEW_SECURITY_DAY, securityPage } from "../src/redesign/security.js";
import { pqFacts } from "../src/redesign/securityHero.js";
import { TRUST_ANSWERS } from "../src/redesign/trust.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { CLOUD_RUNS_LINE, LOGIN_URL } from "../src/ui/more.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const flat = (s: string) => s.replace(/\*\*/g, "").replace(/\s+/g, " ");
const text = (html: string) => flat(html.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script[^>]*>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&(?:#39|amp|quot);/g, (e) => ({ "&#39;": "'", "&amp;": "&" })[e] ?? '"'));
/** The files a visitor, a buyer or an agent reads, dated records and the archive left out: what they say is of their day. */
const PUBLIC = execFileSync("git", ["ls-files", "docs", "src/redesign", "src/lib", "src/ui/i18n.ts", "src/compliance", "src/cli/readmeDraft.ts", "llms.txt", "README.md", "cloud/src", "openapi"], { encoding: "utf8", cwd: new URL("..", import.meta.url) })
  .split("\n").filter((f) => /\.(md|ts|txt|json|ya?ml)$/.test(f) && existsSync(new URL(`../${f}`, import.meta.url)) && !/^docs\/(archive|runs|evidence|releases|decisions\.md)/.test(f));
const saying = (re: RegExp) => PUBLIC.filter((f) => re.test(flat(read(f))));

const privacy = text(privacyPage());

describe("Claude in the United States (finding 2)", () => {
  it("reads a pilot's invoices unless the company says no, in the code and in the words", async () => {
    const sql = sqliteSql();
    await ensureSchema(sql);
    expect(await companyClaudeOff(sql, "t_new")).toBe(false);
    expect(pilotSwitches({}).claude).toBe("on");
    expect(read("cloud/wrangler.jsonc")).toMatch(/"ENGINE_CLAUDE": "on"/);
    expect(read("cloud/src/try/pilotFivePage.ts")).toMatch(/opt\('claude',C\.readerClaude,C\.readerClaudeLine,true\)/);
    const ai = residency().find((r) => r.id === "ai")!;
    expect(ai).toMatchObject({ what: "Claude", zone: "out" });
    expect(ai.where).toMatch(/^United States: reads the invoices of a pilot and the trial, unless switched off/);
    expect(faqs().find((f) => f.id === "data")!.a).toContain("Claude (Anthropic, United States) reads the invoices of a pilot and the trial, unless the company switches it off.");
    expect(DUTCH_SUMMARY.join(" ")).toContain("Claude (Anthropic, Verenigde Staten) leest de facturen van een pilot en van de proef, tenzij je dat uitzet");
    expect(flat(read("docs/compliance/dpia-purser-cloud.md"))).toContain("Claude reads the invoices of a pilot and the trial unless the company switches it off");
    expect(saying(/Claude[^.|]{0,80}only when switched on|Claude is off for a company unless|read by Claude only if the visitor chose it|yours only if switched on|only when the company switches Claude on/)).toEqual([]);
    expect(privacy).not.toMatch(/opt-in/i);
  });
});

describe("the end of a pilot, as it is signed (finding 9)", () => {
  const docs = [["pilot-agreement.md", "terms-of-service.md"], ["pilotovereenkomst.md", "algemene-voorwaarden.md"]] as const;
  it("at the last own invoice only new own invoices stop; payments stop after the days, as requireOpenPilot has it", () => {
    expect(read("cloud/src/pilotWindow.ts")).toContain('if (w.ended === "invoices" && what !== "intake") return;');
    for (const f of docs[0]) {
      const t = flat(read(`docs/compliance/templates/${f}`));
      expect(t, f).not.toMatch(/or once the 100 invoices are used/);
      expect(t, f).toContain(`Once the ${PILOT_WINDOW.invoices} invoices are used, no new invoice of`);
      expect(t, f).toMatch(new RegExp(`until the ${PILOT_WINDOW.days} days end`));
      expect(t, f).toContain(`${CLOSE_DAYS} days after the ${PILOT_WINDOW.days} days end`);
      expect(t, f).toContain(`${OFFBOARD_GRACE_DAYS} days after the closing`);
      expect(t, f).toMatch(new RegExp(`asked to go on or to talk and ha(s|ve) no answer (from us )?yet, later still, at most ${WAIT_DAYS} days`));
      expect(t, f).toMatch(new RegExp(`after (an|our) answer it stays open for at least ${ANSWERED_DAYS} days more, within those ${WAIT_DAYS} days`));
    }
    for (const f of docs[1]) {
      const t = flat(read(`docs/compliance/templates/${f}`));
      expect(t, f).not.toMatch(/of zodra de 100 facturen zijn gebruikt/);
      expect(t, f).toContain(`Zijn de ${PILOT_WINDOW.invoices} facturen gebruikt, dan`);
      expect(t, f).toMatch(new RegExp(`tot het einde van de ${PILOT_WINDOW.days} dagen`));
      expect(t, f).toContain(`${CLOSE_DAYS} dagen na het einde van de ${PILOT_WINDOW.days} dagen`);
      expect(t, f).toContain(`${OFFBOARD_GRACE_DAYS} dagen na de sluiting`);
      expect(t, f).toContain(`dan nog later, hoogstens ${WAIT_DAYS} dagen`);
      expect(t, f).toMatch(new RegExp(`na (een|ons) antwoord blijft zij nog minstens ${ANSWERED_DAYS} dagen open, binnen die ${WAIT_DAYS} dagen`));
    }
  });
});

describe("where the data is (findings 10 and 38)", () => {
  const cloud = read("cloud/wrangler.jsonc"), demo = read("cloud/wrangler.try.jsonc");
  it("promises the EU jurisdiction only for the database that was made in it", () => {
    expect(cloud).toContain("--jurisdiction eu");
    expect(demo).toContain("--location weur");
    expect(demo).not.toContain("--jurisdiction eu");
    const z = Object.fromEntries(residency().map((r) => [r.id, r]));
    expect(z.db).toMatchObject({ zone: "eu", where: "EU jurisdiction" });
    expect(z.db!.what).toBe("A company's database");
    expect(z.try).toMatchObject({ zone: "open", where: "Western Europe asked for, not guaranteed" });
    expect(privacy).toContain("the demo and the trial are asked to be in western Europe, which is no guarantee");
    // A demo database made in the jurisdiction makes the page's caution untrue: the build says so.
    expect(() => residency(cloud, demo.replace("--location weur", "--location weur --jurisdiction eu"))).toThrow(/jurisdiction/);
  });
  it("tells whoever makes the databases again the same: the product's in the jurisdiction, the demo's with a hint only", () => {
    const doc = read("docs/cloud.md");
    expect(doc).toMatch(/wrangler d1 create purser-cloud --jurisdiction eu/);
    expect(doc).not.toMatch(/d1 create purser-cloud --location/);
    expect(doc).toMatch(/d1 create purser-try --location weur/);
    expect(doc).not.toMatch(/\*\*The database\*\* \(EU\)/);
    // The DPIA's drawing: the trial's invoices are not in the product's database.
    const drawing = /```mermaid([\s\S]*?)```/.exec(read("docs/compliance/dpia-purser-cloud.md"))![1]!;
    expect(drawing).toContain("the demo's and the trial's<br/>rows and invoices; western<br/>Europe asked for, no guarantee");
  });
  it("a company's engine: in the EU when made since 30 November, older ones and the logs not pinned, the same in every place", () => {
    expect(cloud).not.toMatch(/"ENGINE_JURISDICTION"/);
    const z = Object.fromEntries(residency().map((r) => [r.id, r]));
    expect(z.engine_eu).toMatchObject({ zone: "eu", what: "Its engine, since 30 November", where: "EU jurisdiction" });
    expect(z.engine).toMatchObject({ zone: "open", what: "Older engines, and logs" });
    for (const s of [TRUST_ANSWERS.find((a) => a.id === "where")!.a, faqs().find((f) => f.id === "data")!.a]) {
      expect(s).toContain("since 30 November"); expect(s).toContain("older engines and the logs are not pinned to a region yet");
    }
    // The Dutch processing agreement is signed too, and says what the English one says.
    expect(flat(read("docs/compliance/templates/verwerkersovereenkomst.md"))).toContain("de database, met de documenten erin, in de EU-jurisdictie; engines van vóór 30 november 2026 en de logs staan niet vast in een regio");
    expect(flat(read("docs/compliance/templates/dpa.md"))).toContain("Durable Objects made before 30 November 2026, and logs, not pinned");
    expect(() => residency(cloud.replace('"ENGINE_CLAUDE"', '"ENGINE_JURISDICTION": "global", "ENGINE_CLAUDE"'))).toThrow(/engine/);
    expect(saying(/each company's engine and its logs are not pinned|Durable Objects and Cloudflare's logs are not pinned/)).toEqual([]);
  });
  it("names no R2 bucket as a place documents are in, while none is bound", () => {
    for (const c of [cloud, demo]) expect(c).not.toMatch(/"r2_buckets"/);
    expect(TRUST_ANSWERS.find((a) => a.id === "where")!.a).toContain("keeps a company's books and documents in one database under EU jurisdiction (Cloudflare D1)");
    expect(saying(/R2 \(EU\)|builds? (the same|the) export into R2|R2 has no second copy|R2 bucket in the EU jurisdiction|documents in R2 in the EU jurisdiction|D1 and R2\)\. Durable|R2 in the EU jurisdiction\)/)).toEqual([]);
  });
});

describe("whose data is held (finding 11)", () => {
  it("says the trial keeps a visitor's own invoices, for as long as the code does", () => {
    expect([TRIAL_DAYS, TRIAL_INVOICES]).toEqual([PILOT_FIVE_DAYS, PILOT_FIVE_DOCUMENTS]);
    expect(HELD_LINE).toBe(`No customer's books are held yet. The trial keeps the invoices a visitor uploads for ${PILOT_FIVE_DAYS} days.`);
    expect(privacy).toContain(HELD_LINE);
    expect(read("src/redesign/legal.ts")).toContain("HELD_LINE");
    expect(TRIAL_PRIVACY_LINES.join(" ")).toContain(`${PILOT_FIVE_DAYS} days`);
    for (const l of TRIAL_PRIVACY_LINES) expect(privacy).toContain(l);
    // Two stores: the demo's database, and the trial's own engine, made in the EU unless a Worker var says otherwise.
    expect(TRIAL_PRIVACY_LINES.join(" ")).toContain("the trial's own engine, a separate store made in the EU");
    expect(DUTCH_SUMMARY.join(" ")).toContain("de eigen engine van de proef, een aparte opslag, staat in de EU");
    expect(placementSetting(undefined)).toBe("eu");
    expect(read("cloud/wrangler.try.jsonc")).not.toContain("ENGINE_JURISDICTION");
    expect(DUTCH_SUMMARY.join(" ")).toContain(`${PILOT_FIVE_DAYS} dagen`);
    expect(saying(/no real company's data (is held|yet)|holds no real company's data/)).toEqual([]);
    expect(saying(/holds test data only|notified: test data only|Test data only: none has arrived/)).toEqual([]);
  });
});

describe("where Purser Cloud runs (finding 12)", () => {
  it("is said once, the same everywhere, and nowhere as private or not live", () => {
    expect(read("cloud/wrangler.jsonc")).toContain("app.purseragent.com");
    expect(CLOUD_PREVIEW_LINE).toMatch(/^Purser Cloud runs at app\.purseragent\.com for pilots, on test money, with no real-money rail\./);
    for (const f of ["docs/cloud.md", "docs/go-live.md", "docs/runbook.md", "docs/after-the-kit.md", "docs/claims.md", "llms.txt"]) {
      expect(flat(read(f)), f).toMatch(/runs at app\.purseragent\.com for pilots, on test money, with no real-money rail/);
    }
    expect(privacy).toContain(CLOUD_RUNS_LINE);
    expect(CLOUD_PREVIEW_LINE.startsWith(CLOUD_RUNS_LINE)).toBe(true);
    expect(statusFile().live.map((l) => l.url)).toContain(LOGIN_URL);
    expect(statusFile().built_not_live).toEqual(["a live bank rail with real money"]);
    for (const f of ["vendor-questionnaire.md", "ai-technical-documentation.md", "templates/dpa.md"]) expect(flat(read(`docs/compliance/${f}`)), f).toMatch(/runs at app\.purseragent\.com for pilots, on test money, with no real-money rail/);
    // The demo is a public test preview; Purser Cloud is not only that.
    expect(saying(/Purser Cloud is a (public )?test preview|runs only as a test preview|audit log; a public test preview/)).toEqual([]);
    // docs/claims.md keeps what the console said until 12 November, as a quotation.
    expect(saying(/private console preview|(?<!the console read "a )private preview|configured, not live|private \(behind an access key\)|hosted preview behind an access key|product console is a private preview/)).toEqual([]);
  });
});

describe("the passkey's private key (finding 13)", () => {
  it("is never said to stay on one device: a synced passkey is accepted unless the company says otherwise", () => {
    expect(MESSAGES.en["cs.eng.why_3"]).toMatch(/Purser never gets your passkey's private key.*may copy it to your other devices/);
    expect(MESSAGES.nl["cs.eng.why_3"]).toMatch(/Purser krijgt nooit de privésleutel van je passkey.*naar je andere apparaten/);
    expect(saying(/passkey never leaves (your|the|this)|passkey is made on this device and never leaves it|private key (never leaves|stays on) the phone|private key, which never leaves their device|passkey stays on your phone|passkey verlaat je telefoon|private key stays in the phone/i)).toEqual([]);
  });
});

describe("post-quantum, as far as it is true (findings 36, 37, 39)", () => {
  it("an approval's second signature: from the company's first such key on, on devices that can hold one", () => {
    const fit = fitFromQuery(new URLSearchParams("post_quantum=yes"), "https://x.example");
    const said = [QA.find(([q]) => q.startsWith("How is it different"))![1], fit.status === 200 ? fit.body.reasons.join(" ") : ""];
    for (const s of said) {
      expect(s).toMatch(/on devices that support it/i);
      expect(s).toMatch(/from (a|the) company's first such key on/);
      expect(s).toContain(pqFacts().leg);
    }
    expect(said[1]).toContain("where that key is set");
  });
  it("says the same on the agent card, the Visa one-pager and the README's long form", () => {
    const para = (f: string, start: RegExp) => { const p = read(f).split(/\n(?=- |\n)/).find((x) => start.test(x)); expect(p, f).toBeDefined(); return flat(p!); };
    for (const [where, s] of [["agent card", agentCard().description], ["trust", TRUST_ANSWERS.find((x) => x.id === "security")!.a],
      ["visa-one-pager", para("docs/visa-one-pager.md", /Post-quantum/)], ["readme-in-full", para("docs/readme-in-full.md", /Since 10 December an approval/)]] as const) {
      expect(s, where).toMatch(/on devices that support it/i);
      expect(s, where).toContain(`second, post-quantum signature (${pqFacts().leg})`);
      expect(s, where).toMatch(/from a company's first such key on/);
    }
    expect(saying(/Post-quantum signatures beside|required by default for (new companies|Purser Cloud companies)|key beside every passkey|An ML-DSA leg beside the passkey, hybrid/)).toEqual([]);
  });
  it("the Dutch answer says what the English pages say", () => {
    const nl = NL_FAQ.find(([q]) => /post-quantum/.test(q))![1], en = TRUST_ANSWERS.find((x) => x.id === "security")!.a;
    expect(en).toMatch(/requires both from a company's first such key on/); expect(nl).toMatch(/eist beide vanaf de eerste sleutel van dat type/);
    expect(nl).toMatch(/^Deels\./);
    for (const s of [en, nl]) expect(s).toContain(pqFacts().leg);
    expect(nl).toContain("nog een klassieke");
  });
  it("TLS is claimed for the hosts that were measured, by name", () => {
    const f = pqFacts();
    expect(f.tlsNames).toEqual(["kit11.max-31b.workers.dev", "purser-try.max-31b.workers.dev"]);
    expect(f.tlsNames).not.toContain("purseragent.com");
    const page = text(securityPage());
    expect(page).toContain("workers.dev hosts");
    expect(page).toContain("purseragent.com is not measured yet");
    expect(page).not.toMatch(/(both|2 of 2) public hosts/i);
    // The proof index is made from /proof (npm run proof:index): it says what that page says.
    expect(read("docs/evidence/proof-index.md")).toContain("workers.dev hosts negotiated post-quantum hybrid TLS (X25519MLKEM768): purseragent.com is not measured yet");
    expect(read("docs/evidence/proof-index.md")).not.toMatch(/public hosts negotiated/);
    expect(read("llms.txt")).toMatch(/Both workers\.dev hosts negotiated post-quantum hybrid TLS[^\n]*purseragent\.com is not measured yet/);
  });
});

describe("figures and dates that go stale (findings 40, 41)", () => {
  it("llms.txt gives the ASVS result its record gives", () => {
    const [, pass, fail] = /^\| \*\*Total\*\* \| \*\*(\d+)\*\* \| \*\*(\d+)\*\* \|/m.exec(read("docs/security/asvs-l2.md"))!;
    expect(read("llms.txt")).toContain(`self-assessment (${pass} pass, ${fail} fail of the ${Number(pass) + Number(fail)} requirements that apply, re-assessed 5 Dec`);
  });
  it("/security dates its list of changes, and never calls it this week's", () => {
    expect(NEW_SECURITY_DAY).toBe("11 December 2026");
    const page = text(securityPage());
    expect(page).toContain(`What changed on ${NEW_SECURITY_DAY}`);
    expect(page).not.toMatch(/changed this week|this week's/i); // "an invoice you got this week" is the reader's own
  });
});

describe("signing in (finding 42)", () => {
  it("a passkey for every approval; a sign-in with a provider reads only", () => {
    const a = TRUST_ANSWERS.find((x) => x.id === "security")!.a;
    expect(a).not.toMatch(/every sign-in/);
    expect(a).toMatch(/^A passkey for every approval\. You sign in with a passkey, or with Google, Microsoft, GitHub or Apple to read only\./);
    expect(saying(/people sign in with a passkey \(WebAuthn\), programs|sign(s)? people in with passkeys \(WebAuthn\) only|company people sign in and approve with passkeys only|Passkeys only \(WebAuthn/)).toEqual([]);
    // Whoever lists the providers lists all four, and that they read only.
    expect(flat(read("docs/compliance/vendor-questionnaire.md"))).toContain("optional sign-in with Google, Microsoft, GitHub or Apple, to read only");
    for (const f of ["docs/cloud.md", "docs/security/person-stop.md", "docs/compliance/dpia-purser-cloud.md", "src/ui/i18n.ts"]) expect(flat(read(f)), f).not.toMatch(/Google(, |\/)Microsoft(,| or|\/) ?Apple/);
    expect(read("cloud/src/oidc.ts")).toMatch(/google[\s\S]{0,400}microsoft[\s\S]{0,400}github[\s\S]{0,400}apple/);
  });
});

describe("what stays, and for how long (findings 46, 47)", () => {
  it("promises no end for the off-site copy that no code keeps", () => {
    // The destination takes PUT and GET only. Code that deletes there (or refuses a store without an expiry) may say more.
    expect(read("src/ops/offsiteBackup.ts")).not.toMatch(/method: "DELETE"/);
    expect(saying(/offsite copy 30 days|After the window, nothing of the erased data remains/)).toEqual([]);
    for (const f of ["docs/compliance/retention.md", "docs/privacy/retention.md", "docs/privacy/data-subject-requests.md", "docs/ops/backup-and-restore.md"]) {
      expect(flat(read(f)), f).toMatch(/off-site copy[^.]*\. Purser's code never deletes it/);
    }
    expect(flat(read("docs/privacy/owner-checklist.md"))).toMatch(/30-day expiry rule on the off-site backup store/);
    expect(TRIAL_PRIVACY_LINES.join(" ")).toContain("off-site");
    expect(DUTCH_SUMMARY.join(" ")).toMatch(/nachtelijke kopie op een tweede plek aan, dan blijft die versleuteld bewaard; daarvoor is nog geen einddatum/);
  });
  it("does not say a copy never opens again: the off-site copy of the database holds the wrapped keys too", () => {
    expect(read(".github/workflows/offsite-backup.yml")).toMatch(/d1 export "\$DATABASE"/); // the whole database, tenant_deks and sealed_files in it
    expect(sealedData()[0]!.purge).toMatch(/30 days are over; the nightly sealed copy at a second place, once switched on, holds those keys too and has no end date yet$/);
    expect(sealedData(true)[0]!.purge).toMatch(/voorbij zijn; de nachtelijke versleutelde kopie op een tweede plek, zodra die aan staat, bevat die sleutels ook en heeft nog geen einddatum$/);
    expect(flat(read("docs/privacy/data-inventory.md"))).toMatch(/backups' 30 days are over; the nightly off-site copy, once switched on, holds those keys too and has no end date yet/);
  });
  it("the books after an erasure: the retention rule's own words, never a flat seven years", () => {
    const rule = "while the company uses Purser, then 30 days after it leaves, or seven years only if it asks for an archive";
    expect(OFFBOARD_GRACE_DAYS).toBe(30);
    for (const f of ["docs/privacy/data-subject-requests.md", "cloud/src/app.ts", "cloud/src/privacy.ts", "openapi/purser.yaml", "openapi/purser.public.yaml", "docs/cloud.md"]) expect(flat(read(f)), f).toContain(rule);
    expect(MESSAGES.en["cs.erase_prompt"]).toContain("30 days after it leaves");
    expect(MESSAGES.nl["cs.erase_prompt"]).toContain("30 dagen na het vertrek");
    expect(saying(/kept for 7 years|stays for 7 years|blijft 7 jaar bewaard|kept seven years under Article|law keeps them seven years|(seven|7) years?[^.;|]{0,40}then purged|purged seven years after|7-year retention/)).toEqual([]);
    expect(saying(/Seven years while the company uses Purser/)).toEqual([]);
    for (const f of ["docs/controls.md", "docs/security/data-classification.md", "docs/security/asvs-l2.md"]) expect(flat(read(f)), f).toMatch(/30 days after it leaves, or seven years only if it asks for an archive/);
    for (const f of ["cloud/wrangler.jsonc", "cloud/wrangler.try.jsonc"]) expect(read(f), f).not.toMatch(/7-year/);
  });
});

describe("the papers a bank asks for (24 Dec 2026)", () => {
  const vendor = flat(read("docs/compliance/vendor-questionnaire.md"));
  // The legal form and the register number are read from /privacy, never written here: see the rule below.
  const FORM = "eenmans" + "zaak", KVK = /kvk: "(\d{8})"/.exec(read("src/redesign/privacy.ts"))![1]!;
  it("the company is registered, and no paper says it is not", () => {
    expect(vendor).toContain(`${FORM} (sole proprietorship) registered with the KvK, ${KVK}`);
    expect(saying(/No company is registered(?! yet; its name)|controller is a private person|private person with no entity/)).toEqual([]);
    expect(saying(/no company,? so|no company yet|no company to sign|no company behind it|once a company is registered|No legal entity\. Nothing can be signed/i)).toEqual([]);
    // What is true of it: the undertaking exists and has no legal personality of its own; what is missing is a signed contract.
    for (const f of ["docs/compliance/dora.md", "docs/compliance/controls.json"]) {
      const t = flat(read(f));
      expect(t, f).toContain(`An ${FORM} (KvK ${KVK}) of one person: no management body beside the owner`);
      expect(t, f).toContain(`Purser is an ${FORM} (KvK ${KVK}), whose owner can sign; nothing is signed yet`);
    }
    expect(flat(read("docs/compliance/instructions-for-use.md"))).toContain(`${FORM} (KvK ${KVK}) with no legal personality of its own`);
    expect(read("docs/compliance/templates/ict-contract-clauses.md")).toContain(`an ${FORM}, KvK ${KVK}`);
  });
  it("the legal form and the register number stand on /privacy, in docs/compliance and in the site's own setting only: no other file gains them", () => {
    // The owner's rule (24 Dec 2026). These held them before it (main at 5cf63e64); a list may get shorter, never longer.
    // 27 Dec 2026, the owner: they show on the terms and in every page's footer too. One setting feeds those, so one file joins.
    const SETTING = "worker/wrangler.jsonc";
    const entity = JSON.parse(JSON.parse(/"PURSER_LEGAL_ENTITY": ("(?:[^"\\]|\\.)*")/.exec(read(SETTING))![1]!) as string) as Record<string, string>;
    expect(entity).toMatchObject({ legal_form: FORM, kvk: KVK });
    expect(Object.keys(entity).filter((k) => !["legal_name", "legal_form", "kvk", "email", "vat_id"].includes(k)), "no address, no person's name").toEqual([]);
    const privacyDocs = ["docs/privacy/data-subject-requests.md", "docs/privacy/document-status.md", "docs/privacy/owner-checklist.md"];
    const both = ["docs/evidence/company-answers.json", ...privacyDocs, "scripts/innovationhub.ts", "src/compliance/controls.ts", "src/compliance/gdpr.ts", "test/growth-desk.test.ts", "test/growth-rules.test.ts", "test/privacy-page.test.ts"];
    const form = [...both, "docs/growth/growth-desk.md", "src/company/crm.ts", "src/growth/rules.ts", "src/ops/inboxCompanies.ts", "src/ops/inboxGrowth.ts", "test/fixtures/faq-proof.ts", "test/home-demo.test.ts", "test/legal-contracts.test.ts", "test/legal-pages.test.ts", "worker/README.md"];
    const number = [...both, "worker/src/growthDesk.ts"];
    const holding = (what: string) => execFileSync("git", ["grep", "-l", "-i", "-F", "-e", what], { encoding: "utf8", cwd: new URL("..", import.meta.url), maxBuffer: 1 << 24 })
      .split("\n").filter((f) => f && !f.startsWith("docs/assets/badges/") /* a page's own badge: the page is what is checked */ && !f.startsWith("docs/compliance/") && f !== "src/redesign/privacy.ts" && f !== SETTING);
    expect(holding(FORM).filter((f) => !form.includes(f))).toEqual([]);
    expect(holding(KVK).filter((f) => !number.includes(f))).toEqual([]);
    for (const f of ["docs/go-live.md", "docs/security/future.md", "docs/security/master-checklist/TRACKER.md"]) expect(read(f), f).toMatch(/\]\((\.\.\/)*compliance\/README\.md\)/);
  });
  it("the open list before real money says what the domain and its mail have, and what is still open", () => {
    const row = /^\| Domain, Email Routing.*$/m.exec(read("docs/go-live.md"))![0];
    // The code and the domain's own page it speaks for: the mail policy, the mail subdomain, the records.
    expect(MTA_STS_MX).toContain("route1.mx.cloudflare.net");
    expect(read("cloud/wrangler.jsonc")).toContain('"MAIL_DOMAIN": "in.purseragent.com"');
    expect(read("docs/security/domain.md")).toMatch(/`_dmarc` \| TXT \| `v=DMARC1; p=reject/);
    expect(row).toMatch(/\| Partly \| In place: purseragent\.com, with Cloudflare Email Routing, SPF, DKIM, DMARC `p=reject`.*in\.purseragent\.com.*Still open: SPF ends in `~all`.*header fixtures only/);
    expect(saying(/no domain, so no (Email Routing|MTA-STS)|DNS is still set to no mail|Placeholder D1 id; never deployed|No production deployment exists yet/)).toEqual([]);
    expect(saying(/no (mail )?domain (is )?(yet )?(routed|set\b)|no domain yet|no own(ed)? domain|no domain of Purser's own|for the day Purser has a domain|(once|if) (a|the) (mail )?domain (exists|routes)|once the mail domain is set up|when Purser has a domain/i)).toEqual([]);
  });
  it("the edge rules: the two the domain has are named wherever the open ones are listed", () => {
    const domain = read("docs/security/domain.md"), row = /^\| WAF and edge rate limits.*$/m.exec(read("docs/go-live.md"))![0];
    expect(domain).toMatch(/^\| WAF custom rule \| block `\/wp-\*`/m);
    expect(domain).toMatch(/^\| Rate limiting rule \| `POST \/api\/pilot-request`: 10 per 10 s per address/m);
    expect(row).toMatch(/\| Partly \|.*blocks `\/wp-\*`.*`POST \/api\/pilot-request`.*Still open:.*rules.*app\.purseragent\.com/);
    expect(saying(/WAF[^.|]{0,60} (is|are) not set|No Cloudflare WAF (or bot )?rules set|WAF rules absent/i)).toEqual([]);
  });
  it("the checklist's tracker says what is in use, and its page is its record", () => {
    const { items } = JSON.parse(read("docs/security/master-checklist/tracker.json")) as { items: { id: string; title: string; status: string; owner: string; priority: string; effort: string; gap?: string }[] };
    const page = read("docs/security/master-checklist/TRACKER.md"), gap = (id: string) => items.find((i) => i.id === id)!.gap ?? "";
    // cloud/wrangler.jsonc names the address and the database Purser Cloud runs with; no row may say there is neither.
    expect(read("cloud/wrangler.jsonc")).toContain('"pattern": "app.purseragent.com", "custom_domain": true');
    const old = /no own(ed)? domain|own domain and production secrets|nothing (is|can be verified) (published|deployed|live)|never created or deployed|Cloud (is )?not deployed|No production (deployment|environment|exists)|no production deployment|production (deployment )?configuration, which does not exist|No CAA record|custom domain is not wired|no purseragent\.com route|no legal entity is named|no scheduled watch|runs only by hand/i;
    expect(items.filter((i) => old.test(i.gap ?? "")).map((i) => i.id)).toEqual([]);
    for (const id of ["P25-019", "P26-014", "X-PLAN-083", "X-PLAN-086", "X-591-071"]) expect(gap(id), id).toContain("app.purseragent.com");
    // The page's counts and its P1 rows are the record's, word for word.
    const open = items.filter((i) => ["partial", "open_code", "open_owner", "open_partner"].includes(i.status)), n = (o: string, p?: string) => open.filter((i) => i.owner === o && (!p || i.priority === p)).length;
    for (const s of new Set(items.map((i) => i.status))) expect(page, s).toContain(`| ${s} | ${items.filter((i) => i.status === s).length} |`);
    expect(flat(page)).toContain(`code (a pull request here) ${n("code")}, of which P1 ${n("code", "P1")}, P2 ${n("code", "P2")}, P3 ${n("code", "P3")}; the owner ${n("owner")}, of which P1 ${n("owner", "P1")}; outside parties ${n("partner")}; later (not before a pilot) ${n("later")}.`);
    const rows = (o: string) => open.filter((i) => i.priority === "P1" && i.owner === o).map((i) => `| ${i.id} | ${i.title} | ${i.status} | ${i.effort} | ${i.gap} |`);
    expect(page.split("\n").filter((l) => /^\| [PX]\S*-\d+ \|/.test(l))).toEqual([...rows("code"), ...rows("owner")]);
  });
  it("a company's own key: built, not switched on, never tried with a real key", () => {
    expect(read("docs/security/byok.md")).toMatch(/fakes in the tests \(no\s+network, no real key, no real credential\)/);
    for (const f of ["cloud/wrangler.jsonc", "cloud/wrangler.try.jsonc"]) expect(read(f), f).not.toContain("BYOK_AWS");
    expect(vendor).toContain("Built, not switched on, never tried with a real key");
    expect(vendor).not.toMatch(/Customer-managed keys \| No/);
  });
  it("the uptime probe runs: on a schedule in both places, and said so, with what is not measured yet", () => {
    expect(read("worker/wrangler.jsonc")).toContain('"*/5 * * * *"');
    expect(read(".github/workflows/uptime-probe.yml")).toMatch(/schedule:\n\s*- cron:/);
    const slo = flat(read("docs/ops/slo.md")), UPTIME = /export const UPTIME_PATH = "([^"]+)"/.exec(read("worker/src/index.ts"))![1]!;
    expect(UPTIME).toBe("/status/uptime.json");
    for (const [f, t] of [["vendor", vendor], ["slo", slo]] as const) {
      // /status is another set of checks, once an hour (src/ops/syntheticChecks.ts): the probe's results are its own address.
      expect(t, f).toContain(`purseragent.com${UPTIME}`);
      expect(t, f).toMatch(/hour/);
      expect(t, f).toMatch(/no full month has been written up|No full month has been written up/);
    }
    expect(saying(/no monitor set up yet|No monitor runs|configuration only, no account made|Built and tested, not deployed yet\. The kit11 Worker/)).toEqual([]);
    expect(saying(/monitor[^.|]{0,90}not (yet )?deployed|monitoring, alerting, backups and logs[^|]{0,60}Built and tested, not deployed/i)).toEqual([]);
    for (const f of ["docs/controls.md", "docs/security/README.md"]) expect(flat(read(f)), f).toContain(`purseragent.com${UPTIME}`);
    for (const f of ["docs/compliance/dora.md", "docs/compliance/controls.json"]) expect(flat(read(f)), f).toContain(`A probe runs every five minutes, its results public as data at purseragent.com${UPTIME}`);
    expect(saying(/(results( are)? public|public at)[^.|]{0,40}purseragent\.com\/status(?!\/uptime)/)).toEqual([]);
  });
  it("platform admin keys are named, scoped and expire; the product cloud refuses the old shared token", () => {
    expect(ADMIN_KEY_MAX_DAYS).toBe(90);
    expect(read("cloud/src/adminPasskeys.ts")).toContain("the legacy admin token no longer works here");
    expect(read("cloud/wrangler.jsonc")).toMatch(/"DEPLOYMENT": "production"/);
    for (const f of ["docs/compliance/vendor-questionnaire.md", "docs/compliance/templates/dpa.md"]) {
      expect(flat(read(f)), f).toContain(`named platform admin key that stops after at most ${ADMIN_KEY_MAX_DAYS} days`);
    }
    expect(flat(read("docs/compliance/templates/verwerkersovereenkomst.md"))).toContain(`beheersleutel op naam die na hoogstens ${ADMIN_KEY_MAX_DAYS} dagen stopt`);
    expect(saying(/(holds the|One) platform admin token/)).toEqual([]);
  });
  it("a stolen runner can pay around Purser with the bank key it holds, and the blast radius says so", () => {
    const b = flat(read("docs/security/blast-radius.md"));
    expect(b).toContain("The runner's machine");
    expect(b).toMatch(/ask Airwallex to pay without Purser's checks and without the CFO/);
    expect(b).toContain("once a real Airwallex account is connected, real money");
    expect(b).toContain("The caps are Purser's own code: they do not bind someone who holds the bank's key");
    expect(b).not.toContain("Other nodes; the bank key without the notary quorum");
  });
});

describe("the AI review of a pull request (24 Dec 2026)", () => {
  it("is said to be a red run when it did not review a change", () => {
    for (const f of ["docs/ai-engineering.md", "docs/security/ai-security-review.md"]) expect(flat(read(f)), f).toMatch(/\bred\b.{0,120}(says so|not reviewed by the AI)/);
    expect(saying(/was \*{0,2}not\*{0,2} reviewed by the AI, and posts no comment/)).toEqual([]);
  });
});
