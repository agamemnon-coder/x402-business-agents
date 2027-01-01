// Nothing is kept that nothing uses (1 January 2027): a module that only its own tests reach, or a picture no text names,
// fails here on the day it is added, unless it stands on a short list with its reason. knip sees a module that a test
// imports as used, and nobody sees a picture. One step deep: who names it may itself be unused, and then fails first.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { describe, expect, it } from "vitest";

/** Modules that only tests use, kept on purpose. */
const MODULES: Readonly<Record<string, string>> = {
  // A measurement: its run is its test, and the record it made is on a page.
  "cloud/src/ask/eval.ts": "the questions kept apart for Ask Purser (docs/evals/ask-heldout.json)",
  "src/evals/nlInvoiceForms2.ts": "the second set of Dutch bills, kept apart from the first",
  "src/redteam/doorTricks.ts": "what another company's agent tries (docs/redteam/coverage.md)",
  "src/compliance/publicChain.ts": "what may stand on a public chain: a rule the tests hold all code to (docs/privacy/retention.md)",
  "src/redesign/pricing.ts": "reads the fee's facts from the runs, for the test that holds docs/claims.md to them",
  "cloud/src/try/claims.ts": "the one sentence on what Purser does with money, held against every document by test",
  // Built and described on a page that says so, and not connected.
  "src/accounting/t0Records.ts": "docs/t0.md",
  "src/agentpass/interop.ts": "docs/integrations/agent-passports.md",
  "src/workplace/wallet.ts": "docs/integrations/workplace.md, Apple Wallet",
  "src/approve/pqchannel/client.ts": "the reference for the app's side of the post-quantum channel, which the server is tested against",
  "src/passkey/pqKeyHost.ts": "the protocol of node-linux/pq-key-host, tested against the program itself (docs/security/pq-key-host.md)",
  "src/passkey/purserKeyPair.ts": "the host's side of the Purser Key, whose firmware is in hardware/purser-key",
  "src/attest/notary.ts": "docs/security/confidential-notary.md",
  "src/crypto/frost/dkg.ts": "docs/security/key-custody.md",
  "src/crypto/signer/local.ts": "docs/security/key-custody.md",
  "src/crypto/rotation/adapters.ts": "the key classes for the rotation drill, which is a test",
  "src/proof/starkPolicy.ts": "docs/security/stark-proofs.md",
  // Waiting for somebody.
  "src/ap/agentWords.ts": "the line beside each decision, waiting for its page",
  "cloud/src/financeFlow.ts": "\"Finance this invoice\": the owner decides whether it is connected or taken out",
  "src/cli/apEvalsRerunMd.ts": "writes the log of a repeated evaluation; the log of 20 November names the command",
};
/** Folders whose pictures no text names one by one, and what names the folder or makes the names. */
const PICTURES: Readonly<Record<string, string>> = {
  "docs/assets/brand/app/app-splash-": "the phone app's first screen, one for each size (scripts/app-icons.ts makes the names)",
  "docs/assets/brand/built-on-airwallex-": "the README beside them lists them by the end of their names",
  "docs/assets/press/": "the press page's small pictures (src/redesign/press.ts makes the names)",
  "docs/assets/security/web/card-": "the security page's cards (src/redesign/securityVisuals.ts makes the names)",
  "docs/assets/rail-refusals-tall-": "the same drawing for a narrow page (src/visuals/files.ts makes the names)",
  "docs/assets/cloud/cloud-agents-card-": "test/browser/agent-cards.check.ts makes them; docs/cloud.md shows the first",
  "docs/assets/cloud/console-airwallex-": "docs/cloud.md speaks of them as a group",
  "docs/evidence/airwallex-mobile/": "evidence of a checked item (docs/security/master-checklist/tracker.json)",
  "docs/evidence/trysign-mobile/": "evidence of a checked item (docs/security/master-checklist/tracker.json)",
  "docs/evidence/deck/": "the slides as src/cli/submission.ts wrote them",
  "docs/evidence/partner-pages-1112/": "its own README, linked from docs/README.md",
  "docs/evidence/try-fixes/": "its own README, linked from docs/README.md",
  "docs/submission/screens/": "what was handed in for the hackathon (src/cli/submission.ts)",
  "docs/video/stills-v10/": "stills of the film (docs/video/README.md)",
  "docs/film/under-the-hood/": "the film itself; the owner decides whether it moves to a release",
};
/** Being taken out by another change (wip/clean). When that is in, delete this file; the test holds without it. */
const LEAVING = "test/fixtures/nothing-unused-leaving.json";

const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 1 << 28 }).split("\0").filter((f) => f && f !== LEAVING && existsSync(f));
const leaving = new Set(existsSync(LEAVING) ? (JSON.parse(readFileSync(LEAVING, "utf8")) as string[]) : []);
const isTest = (f: string) => /(?:^|\/)test\//.test(f) || f.endsWith(".test.ts");
const PICTURE = /\.(?:png|jpe?g|webp|gif|svg|avif|mp4|webm)$/i, SCRIPT = /\.[cm]?[jt]sx?$/;
const TEXT = /\.(?:[cm]?[jt]sx?|jsonc?|ya?ml|md|txt|sh|py|toml|html?|css|svg|xml|xhtml|webmanifest|srt|vtt|cff|conf|service|bicep|ps1)$|(?:^|\/)(?:[^./]+|\.[^/]+)$/;
const read = (f: string) => readFileSync(f, "utf8");

/** Every name with one of these endings in a text: found by its end, then read backwards, so that a long packed line costs nothing. */
function* names(text: string, ends: RegExp, name: RegExp): Generator<{ name: string; at: number }> {
  for (const m of text.matchAll(ends)) { const from = Math.max(0, m.index - 200), n = name.exec(text.slice(from, m.index))?.[0]; if (n) yield { name: n + m[0], at: m.index - n.length }; }
}

/** The pictures no text names, by their file name. */
export function unnamed(pictures: readonly string[], texts: Iterable<string>): string[] {
  const named = new Set<string>();
  for (const t of texts) for (const { name } of names(t, /\.(?:png|jpe?g|webp|gif|svg|avif|mp4|webm)\b/gi, /[^\s/\\"'`()<>|,;=]+$/)) { named.add(name); if (name.includes("%")) try { named.add(decodeURIComponent(name)); } catch { /* not an address */ } }
  return pictures.filter((p) => !named.has(p.split("/").at(-1)!));
}

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|\bnew URL\(\s*)["'`](\.{1,2}\/[^"'`]+)["'`]/g;
/** What a file uses: what it imports, and every path of ours it writes out (a command, an entry, a list). */
export function uses(f: string, text: string, known: ReadonlySet<string>): string[] {
  const out: string[] = [], add = (p: string) => { for (const q of [p, p.replace(/\.[cm]?js$/, ".ts"), `${p}.ts`, `${p}/index.ts`]) if (q !== f && known.has(q)) { out.push(q); return; } };
  if (SCRIPT.test(f)) for (const m of text.matchAll(IMPORT)) add(normalize(join(dirname(f), m[1]!.split(/[?#]/)[0]!)));
  // A page or a record names a module to speak of it; only a command in it is a use.
  const page = f.endsWith(".md") || (f.startsWith("docs/") && f.endsWith(".json")) || f.startsWith("security/record/");
  for (const { name, at } of names(text, /\.[cm]?[jt]s\b/g, /[\w./-]+$/)) if (!page || /\b(?:tsx|node)\s+$/.test(text.slice(Math.max(0, at - 8), at))) { add(normalize(name.replace(/^\/+/, ""))); add(normalize(join(dirname(f), name))); }
  return out;
}

describe("a module", () => {
  it("is used by something that is not its test, or stands on the list with its reason", () => {
    const modules = files.filter((f) => /^(?:src|cloud\/src|worker\/src)\/.*\.ts$/.test(f) && !f.endsWith(".d.ts") && !isTest(f)), known = new Set(modules), used = new Set<string>();
    for (const f of files) if (!isTest(f) && f !== "knip.jsonc" && TEXT.test(f) && !f.endsWith(".svg") && !/^(?:CHANGELOG\.md|docs\/(?:archive|runs)\/)/.test(f)) for (const u of uses(f, read(f), known)) used.add(u);
    expect(modules.length).toBeGreaterThan(1000);
    expect(modules.filter((m) => !used.has(m) && !Object.hasOwn(MODULES, m) && !leaving.has(m))).toEqual([]);
    expect(Object.keys(MODULES).filter((m) => !known.has(m) || used.has(m)), "no longer needs its place on the list").toEqual([]);
  }, 60_000);
});

describe("a picture", () => {
  it("under docs is named by a text, or its folder stands on the list with its reason", () => {
    const pictures = files.filter((f) => f.startsWith("docs/") && PICTURE.test(f)), lost = unnamed(pictures, (function* () { for (const f of files) if (TEXT.test(f)) yield read(f); })());
    expect(pictures.length).toBeGreaterThan(500);
    expect(lost.filter((p) => !Object.keys(PICTURES).some((d) => p.startsWith(d)) && !leaving.has(p))).toEqual([]);
    expect(Object.keys(PICTURES).filter((d) => !lost.some((p) => p.startsWith(d))), "no longer needs its place on the list").toEqual([]);
  }, 60_000);
});
