// The cloud Worker's bundle with the engine's Durable Object in it (cloud/src/entry.ts), built with the alias, define
// and module rules of cloud/wrangler.jsonc. The Worker's own start must not pay for the engine: nothing of the engine
// is reached by a static import from the entry point; it arrives only through the object's import() of
// cloud/src/engine/hostWorker.ts, on a company's first engine call. And the whole script stays under a size a deploy
// can carry.
import { build, type Metafile } from "esbuild";
import { builtinModules } from "node:module";
import { relative, sep } from "node:path";
import { gzipSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";
import { aliasOf, cloudWranglerConfig, fromConfig, loadersOf, minifyOf } from "./support/wranglerConfig.js";

const config = cloudWranglerConfig();
const ENTRY = "cloud/src/entry.ts";
const HOST = "cloud/src/engine/hostWorker.ts";
/**
 * The engine: its own directories, and the packages only it needs. viem is not on the list: the cloud's own sync
 * (cloud/src/sync.ts, through @metalntwx/metal-pay's mandates) already loaded it before there was an engine here.
 */
const ENGINE = /^src\/(ap|executors|vault|passkey|engine|db|agents|claude|cloudsync|audit|policy|redteam)\/|^node_modules\/(pdfkit|unpdf|fontkit|better-sqlite3|playwright|@anthropic-ai|@simplewebauthn)\//;
/**
 * The policy's vocabulary, pure rules without a store (about 40 KB of source): Sentinel reads there whether a change of a
 * setting loosens it (src/guard/events.ts, 24 Dec 2026), in the engine's own words.
 */
const CLOUD_POLICY = ["cardHours", "cooldownRule", "corridorRule", "deviceBoundWords", "fraudDefenseRule", "loosens", "measuredEngineRule", "payeeCheckRule", "paymentControlsRule", "pqPolicyRule", "selfPayRule", "structuringRule"].map((f) => `src/policy/${f}.ts`);
/** 28 Dec 2026: two small modules without imports of their own: how text can be hidden in a PDF (the device's scan of one's own invoice is served from it), and Claude's list prices for the end report. 29 Dec: and how a paper writes its fields, for the same device. 31 Dec: and the
 * one list of what an audit row may show (pure; it imports two small modules of src/lib), so "who said what" lets nothing else out (cloud/src/whoSaid.ts); and the question to a supplier (cloud/src/questions.ts), which imports from src/lib/ alone. */
const CLOUD_SMALL = ["src/ap/labels.ts", "src/ap/pdfHidden.ts", "src/ap/supplierQuestion.ts", "src/claude/pricing.ts", "src/engine/events.ts"];
/** The engine's ledger. The cloud's own reports already use the ledger's pure modules (accounts, vat, reports). */
const CLOUD_LEDGER = ["src/ledger/accounts.ts", "src/ledger/reports.ts", "src/ledger/vat.ts"];

let meta: Metafile;
let bytes = 0;
let gzipped = 0;

/** Every module reached from a start; with lazy: false only through static imports. */
function reach(from: string, lazy: boolean): Set<string> {
  const seen = new Set<string>([from]);
  const todo = [from];
  while (todo.length) {
    for (const edge of meta.inputs[todo.pop()!]?.imports ?? []) {
      if (edge.external || (!lazy && edge.kind === "dynamic-import") || seen.has(edge.path)) continue;
      seen.add(edge.path);
      todo.push(edge.path);
    }
  }
  return seen;
}

beforeAll(async () => {
  const out = await build({
    entryPoints: [fromConfig(config.main)], bundle: true, write: false, metafile: true, format: "esm", target: "es2024", platform: "neutral",
    mainFields: ["browser", "module", "main"], conditions: ["workerd", "worker", "browser"],
    // What the runtime gives (nodejs_compat) stays outside, as in a deploy.
    external: ["cloudflare:*", "node:*", ...builtinModules],
    alias: aliasOf(config), define: config.define, loader: loadersOf(config) as Record<string, "text" | "binary">, logLevel: "silent",
    ...minifyOf(config),
  });
  meta = out.metafile;
  bytes = out.outputFiles.reduce((n, f) => n + f.contents.byteLength, 0);
  gzipped = out.outputFiles.reduce((n, f) => n + gzipSync(f.contents).byteLength, 0);
}, 120_000);

describe("the cloud Worker's bundle with the engine's Durable Object", () => {
  it("is built from the entry point cloud/wrangler.jsonc names, which exports the Worker and the object's class", () => {
    expect(relative(process.cwd(), fromConfig(config.main)).split(sep).join("/")).toBe(ENTRY);
    expect(config.durable_objects.bindings).toEqual([{ name: "ENGINE", class_name: "CompanyEngine" }]);
    expect(config.migrations).toEqual([{ tag: "v1", new_sqlite_classes: ["CompanyEngine"] }]);
    expect(Object.keys(meta.inputs)).toEqual(expect.arrayContaining([ENTRY, "cloud/src/worker.ts", "cloud/src/engine/object.ts", HOST]));
  });

  it("reaches nothing of the engine by a static import: the Worker starts without it", () => {
    const eager = [...reach(ENTRY, false)];
    expect(eager).toEqual(expect.arrayContaining(["cloud/src/worker.ts", "cloud/src/engine/object.ts", "cloud/src/engine/routes.ts"]));
    expect(eager.filter((p) => ENGINE.test(p)).sort()).toEqual([...CLOUD_POLICY, ...CLOUD_SMALL].sort());
    expect(eager.filter((p) => p.startsWith("src/ledger/")).sort()).toEqual(CLOUD_LEDGER);
    expect(eager).not.toContain(HOST);
    expect(eager).not.toContain("cloud/src/engine/node.ts");
  });

  it("loads the engine in one place only: the object's import() of the host", () => {
    // Of the repository's own files, to the repository's own files (a package's own lazy parts are its business, and so is
    // the lazy load of a package: since 4 Dec, src/crypto/agentIdentitySuite.ts imports @noble/post-quantum's ML-DSA only
    // when a hybrid agent key is used). A package's path is matched anywhere, so a checkout whose node_modules resolves
    // through a symbolic link (../<main checkout>/node_modules) reads the same.
    const eager = reach(ENTRY, false);
    const pkg = (p: string) => p.includes("node_modules/");
    const lazyEdges = Object.entries(meta.inputs).flatMap(([from, input]) => input.imports.filter((e) => e.kind === "dynamic-import" && !e.external && eager.has(from) && !pkg(from) && !pkg(e.path)).map((e) => `${from} -> ${e.path}`));
    expect(lazyEdges.sort()).toEqual([`cloud/src/engine/object.ts -> ${HOST}`, "cloud/src/engine/object.ts -> cloud/src/engine/nightlyCopy.ts",
      // The daily renewal of the sanctions list (24 Dec): its XML parser is loaded only when the job runs.
      "cloud/src/sanctionsRenewal.ts -> cloud/src/sanctionsFetch.ts",
      // The daily reading of the FIDO Alliance's list of unsafe kinds of key (26 Dec): its certificate reader, only then.
      "cloud/src/keyModels.ts -> cloud/src/keyModelsFetch.ts",
      // Whether two names are one supplier's (31 Dec): the policy's own rule, pure, loaded on a company's first question to a supplier.
      // And whether two colleagues have names that a reader takes for one (1 Jan): the same rule, loaded when somebody asks for a key.
      "cloud/src/askKey.ts -> src/policy/fraudCore.ts", "cloud/src/sameBill.ts -> src/policy/fraudCore.ts", "cloud/src/endReport.ts -> cloud/src/endReportPdf.ts", "cloud/src/sandboxRoutes.ts -> cloud/src/keepsFile.ts", "cloud/src/sandboxRoutes.ts -> cloud/src/savingsPdf.ts"].sort());
    const engine = [...reach(HOST, true)];
    for (const part of ["src/engine/host.ts", "src/ap/inbox.ts", "src/executors/index.ts", "src/ledger/core.ts", "src/ledger/feed.ts", "src/vault/build.ts", "src/passkey/process.ts", "src/db/doSql.ts", "src/db/migrate.ts", "src/db/ledgerSchema.ts"]) expect(engine, part).toContain(part);
    // A package by its node_modules path wherever node_modules is (a symbolic link to another checkout's included).
    for (const pkg of ["pdfkit", "unpdf"]) expect(engine.some((p) => p.startsWith(`node_modules/${pkg}/`) || p.includes(`/node_modules/${pkg}/`)), pkg).toBe(true);
    // The Node engine and what only Node can carry never come along: the alias swaps them for a file that throws when used.
    expect(engine).not.toContain("cloud/src/engine/node.ts");
    expect(engine).toContain("cloud/src/engine/stub.ts");
    expect(engine.filter((p) => /(^|\/)node_modules\/(better-sqlite3|playwright)\//.test(p))).toEqual([]);
  });

  // 12 November 2026: 9 MB, then 10.5 MB once Claude came into the object (the Anthropic SDK, task A5) and main grew
  // the engine's graph: this esbuild build measured 10,055,310 bytes after both (main at c26a0b8 merged in).
  // 13 November 2026: 11 MB. Connect Claude (cloud/src/claude/: the MCP server, its OAuth sign-in, the console's card)
  // added 46,909 bytes to main's 10,967,092 (11,014,001; gzipped 2,270,989). Cloudflare's limit is on the compressed
  // Worker (3 MB free, 10 MB paid), which the second check holds well under.
  // 14 November 2026: 11.5 MB. The live Airwallex tab (cloud/src/awxLive.ts, awxUi.ts, its words in two languages and the
  // pure reconciliation, src/finance/awxReconcile.ts) added 35,928 bytes to main's 11,499,047 (fcb63fd): 11,534,975,
  // gzipped 2,428,999. The compressed limit is unchanged.
  // Then /try's sandbox payout (cloud/src/engine/livePayout.ts, step 2) on main at 4ae6d29: 11,577,033 bytes, gzipped
  // 2,441,268; inside the same budget.
  // Then the agents learning from the CFO's past decisions (src/learning, cloud/src/learning.ts, the Agents tab's block in
  // two languages), with main at ba9cf4d merged: 11,678,343 bytes, gzipped 2,493,591; inside the same budget.
  // Then Purser Cloud's Airwallex actions (the gateway client, the routed rail, the engine's Airwallex adapters in the
  // object): 11,635,948 bytes with #333 and #330, gzipped 2,456,708 (Cloudflare limits the compressed size: 3 MiB free, 10 MiB paid).
  // Then /try's app shell and "How Purser works" (15 Nov, Max): the README's system map and the partners' logos as data
  // URLs, about 35 KB over 11.5 MB; the budget moves to 11.75 MB, the compressed size far inside Cloudflare's limit.
  // Then 19 Nov: scoped Airwallex keys per role, Turnstile's server check and the request-id fix: 12,325,635 bytes in CI,
  // about 5 KB over 11.75 MB; the budget moves to 11.8 MB, the compressed size still far inside Cloudflare's limit.
  // Then 19 Nov, later: the closed findings (bundle verifier checks, invoice reader round trip), eval v3/v4 rules
  // (Unicode folding, hex/ROT13 screens, line items, period), about 50 to 100 KB; the budget moves to 12 MB, gzipped
  // still far inside Cloudflare's 3 MiB free limit (checked below).
  // Then 19 Nov, night: the ASVS L2 fixes (security event log and alarms, scoped admin keys, single-use export links),
  // the multilingual payables checks (scripts, numerals, other-script vocabularies) and the PWA: 12,598,172 bytes in CI,
  // about 15 KB over 12 MB; the budget moves to 12.5 MB. The compressed size, which is what Cloudflare limits, stays under 3 MiB.
  // Then 20 Nov: Ask Purser, the public chat (cloud/src/ask/: its knowledge pack of the public docs, about 116 KB, its
  // page, button and checks), about 170 KB on main at c184c474c (13,015,000): 13,183,189 bytes; the budget moves to
  // 12.75 MB. The compressed size, which is what Cloudflare limits, stays under 3 MiB (checked below).
  // Then 20 Nov, later: the partner view (Airwallex, Visa via Airi, Alta), Apple Wallet passes for agent cards, T:0
  // booking at payment, agent tokens, the console's charts and the partners' logos: 13,414,626 bytes, about 45 KB over
  // 12.75 MB; the budget moves to 13 MB. The compressed size, which is what Cloudflare limits, stays under 3 MiB.
  // Then 21 Nov: Ask Purser as an agent (read-only tools, files), the console's company page and charts, the agents' cards
  // on a phone and tokenisation: 13,653,607 bytes, about 22 KB over 13 MB; the budget moves to 13.25 MB. The compressed
  // size, which is what Cloudflare limits, stays under 3 MiB (checked below).
  // Then 21 Nov, later (Max): Purser Cloud opening on Overview with one stack strip, the sign-in globe behind the words,
  // the restyled Ask Purser and the /business redesign: about 7 KB over 13.25 MB in this build; the budget moves to
  // 13.5 MB. The compressed size is what Cloudflare limits: wrangler's own dry run (npx wrangler deploy --dry-run in
  // cloud/) put this upload at 3,069.19 KiB gzipped, under 3 MiB, while this esbuild build, with gzip at its default level,
  // measures about 3 KB more than wrangler's upload. The check below keeps that difference, 4 KiB, and no more.
  // Then 29 Dec: practice invoices in eight house styles, and two small pictures of one in the welcome (about 100 KB): 13.75 MB, and 4.5 MiB compressed (it was 4.4).
  // Then 26 Nov (governance round): wrangler's dry run put the upload at 3,078.20 KiB gzipped, over 3 MiB; the console's font
  // moved out of the bundle into the Worker's static assets (cloud/scripts/pdfjs.ts copies it), 3,030.74 KiB after.
  // Then the same day, after the Obsidian agent cards (wrangler's dry run 3,048.95 KiB): the console's emergency-stop card
  // and banner (3,050.83 KiB) and the full task-mandate gate in the engine (src/policy/taskMandates.ts and taskTokens.ts,
  // 3,056.04 KiB: 5.21 KiB for the gate). This build measured 3,131,950 bytes gzipped, 17,874 under this check's limit.
  // Then 26 Nov, at 3,064.88 KiB: fontkit swapped for the stub (the alias): pdfkit reaches it only to embed a font file,
  // and the engine's PDFs use pdfkit's standard fonts. Wrangler's dry run: 2,882.11 KiB, 182.77 KiB less.
  // Then 2 Dec (v1.7.0, the bank file, DATEV, KSeF, shadow mode and the dossier): 3,159,131 bytes gzipped, over this
  // check's limit. The Worker is now uploaded minified (cloud/wrangler.jsonc "minify": true, names kept), as this build
  // now is too: about 2,664,000 bytes gzipped.
  // Then 12 Dec (Max): the Worker runs on Cloudflare's paid plan (10 MiB compressed). Purser Cloud's post-quantum round
  // (hybrid data-key wraps, signed exports, webhooks and security checkpoints, the Post-quantum page) puts it about 12 KB
  // over 3 MiB; the gzipped budget moves to 4 MiB, a budget to notice growth by, well inside the plan's limit.
  // Then 25 Dec 2026: the finished branches joined (the feed's alarm and way back, Sentinel's hour scan, the breach desk,
  // corrections between agents): 4,279,712 bytes gzipped, about 85 KB over; the gzipped budget moves to 4.25 MiB.
  // Then 26 Dec: four rounds of the checklist joined: 4,480,577 bytes gzipped, 24,129 over this check's limit. zod's error
  // messages in some fifty languages, which nothing read, left the Worker (cloud/src/zodAll.ts, an alias): 4,435,345.
  // 27 December 2026: 4.35 MiB. The pilot's own pages in two languages (the tour, the page to say what is wrong, more to try in
  // the Sandbox, the figures for the platform's owner): 4,484,059 bytes gzipped, about 27 KB over; all of it in late files.
  // 28 December 2026: 4.4 MiB. Purser at work, one's own invoice, the end report and the answers under notes, in two languages: 4,565,465
  // bytes gzipped, about 4 KB over; the pages are in late files, and the report's PDF is loaded only when it is asked for.
  // 29 December 2026, later: 4.57 MiB, 3 KB more: a pilot's one passkey, and its test supplier without a signature of its own.
  // 29 December 2026: 14 MB and 4.55 MiB. The engine's own rules for words that steer the reader and for letters of another alphabet, built once more
  // for a person's own device (cloud/src/ownScreen.gen.ts: 95 KB, 39 KB of it compressed), and what the walk for hidden text learned.
  // 29 December 2026, evening: 14.05 MB and 4.58 MiB, were 14 and 4.57. The lines of honest bills that are no order to an AI (src/policy/honestLines.ts), which stand in the
  // engine, in /rob's checks and in what a person's own device runs: 14,701,781 bytes, 4,793,195 gzipped: about 21 KB and 1 KB over.
  // Then 30 December 2026: 4.59 MiB. The same with the plain words of a first visit to the pilot: 4,803,662 bytes gzipped, about 1 KB over 4.58.
  // And the same day: 14.06 MB. The hook for a second check of an invoice's text (src/ap/textOpinion.ts), which no Worker names anybody for, and the
  // words of its hold in two languages: 14,737,850 bytes, about 5 KB over 14.05. The compressed limit stays.
  // 30 December 2026: 14.07 MB. A batch whose draft was left at Airwallex is finished by the hourly look (src/executors/batchDrafts.ts): 14,746,155 bytes.
  // The same day: 14.13 MB and 4.62 MiB, were 14.07 and 4.59. The files for the bookkeeping, where nothing goes in twice, and what a package needs for them; a credit note
  // that a person accepts; a booked bill as a UBL file (cloud/src/bookFiles.ts, bookUbl.ts, two screens in two languages): 14,805,136 bytes, 4,831,701 gzipped, 59 KB and 23 KB more.
  // The same day, joined with the connections (a disconnect that is asked again, Xero looked up before a bill goes there, e-invoices by mail, the page in a
  // bookkeeper's words) and the hold that only an owner ends: 14.2 MB and 4.65 MiB.
  // The same day: 14.26 MB. A supplier's statement of account beside the books (src/statement/, a screen in two languages) and the decoys (src/decoys/): 14,898,010 bytes, 4,864,129 gzipped.
  // 31 December 2026: 4.66 MiB. A payment that was sent and got no answer has words of its own in every list, paper and answer (cloud/src/stands.ts): 4,876,711 bytes
  // gzipped, under 1 KB over 4.65. The limit in MB stays.
  // 1 January 2027: 14.27 MB. What a payout goes up to the cloud as has one rule (src/payouts/goesUpAs.ts), and one passkey made on an open invoice signs at
  // once: 14,952,982 bytes, 288 over 14.26. The gzipped limit stays.
  // The same day: 14.42 MB and 4.72 MiB. The question to a supplier, who said what of an invoice, the payment day, and that two invoices may be one
  // bill, each with its page and its words in two languages: 15,096,761 bytes, 4,934,591 gzipped.
  // And with the payment repairs of that day joined (a batch at the bank is over only by its own word, a bill it may have paid has a way out): 15,123,179 bytes, 3 KB over 14.42. 14.5 MB; the gzipped limit stays.
  // 1 January 2027: 14.55 MB and 4.75 MiB, were 14.5 and 4.72. The month-end clerk, its page in two languages and the Controller agent, which was in no build before: 15,212,379 bytes, 8 KB over, and 4,970,985 gzipped, 21 KB over.
  // The same day: 4.73 MiB. An invoice that comes by mail is paid by a rule the CFO signed, with its refusals, its row and its sentences in two
  // languages (src/engine/selfPay.ts, cloud/src/selfPayRun.ts, selfPayView.ts): 4,956,265 bytes gzipped, 7 KB over 4.72. The limit in MB stays.
  // And 4.74 MiB: the card "Connect your mailbox" with the steps for three mailboxes, and what Microsoft wrote of a sender (cloud/src/mailboxCard.ts,
  // mailboxState.ts, src/lib/exchangeSays.ts): 4,963,205 bytes gzipped, 3.4 KB over 4.73.
  // And 4.73 MiB: a batch at the bank that could not be read in full says which, why and what then, in two languages (src/payouts/openBatches.ts, cloud/src/afterSign.ts):
  // 4,949,660 bytes gzipped, 382 over 4.72.
  // And 4.75 MiB: whose proof a passed check is, the words by which a bill takes another's place in seven languages, and a text's length as it is
  // written out (src/lib/mailAuth.ts, replacesWords.ts, marks.ts): 4,971,955 bytes gzipped, 1.7 KB over 4.74.
  // The same day, 4.77 MiB (was 4.75): what an earlier ledger counted twice in a month is found, named and put right, and a VAT correction follows
  // its bill: 4,985,560 gzipped, 5 KB over. The other limit stays.
  // With all of it joined, the question for a key, the Caseworker and the readers on Azure too: 14.8 MB and 4.85 MiB (15,430,823 bytes, 5,051,480 gzipped).
  // And 14.64 MB: the Caseworker, its sentences and mails in two languages and its place on the invoice's page (src/ap/caseCore.ts, caseWords.ts,
  // src/engine/casework.ts, cloud/src/consoleCase.ts): 15,333,216 bytes, 24 KB over 14.6. The gzipped limit stays.
  // And what a supplier's earlier bills say of this one (src/ap/patternChecks.ts, vatExpected.ts), two more layouts read and more ways to say "already paid", within both limits.
  it("stays under 14.8 MB, and under 4.85 MiB gzipped (as wrangler uploads it; the paid plan allows 10 MiB)", () => {
    expect(bytes).toBeGreaterThan(1_000_000);
    expect(bytes).toBeLessThan(14.8 * 1024 * 1024);
    expect(gzipped).toBeLessThan(4.85 * 1024 * 1024);
  });
});
