// The Purser Security mark and lockup (4 December 2026, owner: "put the security page on our site, where the Purser logo
// turns into a shield"): Purser's own tile and feather (src/ui/nav.ts's MARK, docs/assets/brand/purser-mark.svg) with the
// feather scaled into a shield. The animated version went with the pictures in the site's look (22 December 2026).
//
// The brand files are docs/assets/brand/purser-security-*.svg (scripts/page-heroes/security.ts). The four layers the
// security docs' picture names are read from the records here (securityLayers): a record that no longer says what a label
// states is an error, never a guess.

import { repoText } from "./productPage.js";
import { countOf } from "./ui.js";
import { FEATHER, GEOMETRY, GRADIENT, SHIELD, TILE, securityMarkSvg } from "../ui/brand/securityMark.js";

export { FEATHER, GEOMETRY, GRADIENT, SHIELD, TILE, securityMarkSvg };

/** The lockup, "Purser | SECURITY": the mark, the word, a rule, the department in spaced capitals. */
export function lockupSvg(theme: "light" | "dark"): string {
  const ink = theme === "dark" ? "#f5f7ff" : "#0b1020", dept = theme === "dark" ? "#3fd0bf" : "#007f78", rule = theme === "dark" ? "rgba(63, 208, 191,.35)" : "rgba(11,16,32,.22)";
  const mark = securityMarkSvg(theme, 56).replace(/^<svg [^>]*>/, "").replace(/<\/svg>\n$/, "");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 330 56" width="330" height="56" role="img" aria-label="Purser Security: the mark, Purser, a rule, SECURITY">` +
    `<g transform="scale(${(56 / 30).toFixed(7)})">${mark}</g>` +
    `<text x="72" y="38" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Helvetica,Arial,sans-serif" font-size="30" font-weight="700" letter-spacing="-.6" fill="${ink}">Purser</text>` +
    `<rect x="185" y="17" width="1.5" height="26" rx=".75" fill="${rule}"/>` +
    `<text x="201" y="37" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Helvetica,Arial,sans-serif" font-size="14" font-weight="700" letter-spacing="4.2" fill="${dept}">SECURITY</text>` +
    `</svg>\n`;
}

// ---------------------------------------------------------------------------------------------------------------------
// The four layers the picture names, each read from its record.

export const PQ_DOC = "docs/security/post-quantum.md";
export const CBOM = "docs/security/cbom.cdx.json";
/** A doc as running text: bold and code marks out, line breaks as spaces. */
const flat = (text: string) => text.replace(/\*\*|`/g, "").replace(/\s+/g, " ");

export interface PqFacts {
  /** The passkey algorithm every approval is signed with (classical). */
  passkey: string;
  /** The second signature of an approval where the passkey can hold its key (the hybrid approval's default leg). */
  leg: string;
  /** The hybrid signature scheme of the audit checkpoints and manifests, as the records write it. */
  scheme: string;
  /** The same, as people write it (each half capitalised, joined by " + "). */
  schemeWords: string;
  /** The TLS group measured, and on how many of the public hosts the doc's table measured. */
  tlsGroup: string; tlsHosts: number; tlsOf: number;
  /** The hosts that passed, by name: only these are claimed (purseragent.com is not measured yet, post-quantum.md). */
  tlsNames: string[];
  /** The CBOM's format and version, from the file itself. */
  cbom: string;
  /**
   * What signs a money row's intent, from post-quantum.md's summary table: "Ed25519 + ML-DSA-65" since 4 Dec 2026
   * (hybrid intents, both must verify); a single algorithm if the doc says it is classical again.
   */
  intent: string;
}

/** Whether a money row's intent is hybrid (two algorithms, both must verify), as post-quantum.md's table says. */
export const intentHybrid = (f: Pick<PqFacts, "intent">): boolean => f.intent.includes(" + ");

/** What docs/security/post-quantum.md and the CBOM say today; a record that no longer says it: an error. */
export function pqFacts(text: string = repoText(PQ_DOC), cbom: string = repoText(CBOM)): PqFacts {
  const f = flat(text);
  const passkey = /Every approval is a WebAuthn passkey signature over the hash of the exact terms\. Today that signature is (ES\d+) \(ECDSA P-256\)/.exec(f)?.[1];
  if (!passkey) throw new Error(`${PQ_DOC} no longer says which algorithm every approval's passkey signs with`);
  const leg = /^\| Hybrid post-quantum approval[^|\n]*\| The passkey's (?:ES\d+) \*\*and\*\* an (ML-DSA-\d+) leg \(FIPS 204/m.exec(text)?.[1];
  if (!leg) throw new Error(`${PQ_DOC} no longer says which key signs an approval beside the passkey`);
  const scheme = /sig_scheme: "([a-z0-9-]+\+[a-z0-9-]+)"/.exec(f)?.[1];
  if (!scheme) throw new Error(`${PQ_DOC} no longer names the hybrid sig_scheme`);
  if (!f.includes("A hybrid record verifies only when both do")) throw new Error(`${PQ_DOC} no longer says a hybrid record needs both signatures`);
  // As people write them: a curve's name capitalised, a FIPS scheme in capitals ("ml-dsa-65" becomes "ML-DSA-65").
  const word = (p: string) => (p.includes("-") ? p.toUpperCase() : `${p[0]!.toUpperCase()}${p.slice(1)}`);
  const rows = [...text.matchAll(/^\| \d{4}-\d\d-\d\d \| `([^`]+)` \| `([^`]+)` \| ([a-z-]+) \|/gm)];
  if (!rows.length) throw new Error(`${PQ_DOC} has no TLS measurement`);
  const groups = [...new Set(rows.map((r) => r[2]!))];
  if (groups.length !== 1) throw new Error(`${PQ_DOC}: more than one TLS group measured (${groups.join(", ")})`);
  const hosts = new Set(rows.map((r) => r[1]!)), ok = new Set(rows.filter((r) => r[3] === "pq-hybrid").map((r) => r[1]!));
  // The summary table's row: "Ed25519 **and** ML-DSA-65, both must verify" (hybrid, since 4 Dec 2026), or one algorithm.
  const im = /^\| A money row's intent[^|\n]*\| ([A-Za-z0-9-]+)(?: \*\*and\*\* ([A-Za-z0-9-]+), both must verify)? \|/m.exec(text);
  if (!im) throw new Error(`${PQ_DOC} no longer says what signs a money row's intent`);
  const intent = im[2] ? `${im[1]} + ${im[2]}` : im[1]!;
  const bom = JSON.parse(cbom) as { bomFormat?: string; specVersion?: string };
  if (bom.bomFormat !== "CycloneDX" || !bom.specVersion) throw new Error(`${CBOM} is not a CycloneDX file`);
  return { passkey, leg, scheme, schemeWords: scheme.split("+").map(word).join(" + "), tlsGroup: groups[0]!, tlsHosts: ok.size, tlsOf: hosts.size, tlsNames: [...ok].sort(), cbom: `${bom.bomFormat} ${bom.specVersion}`, intent };
}

/** Which hosts were measured, in words ("both workers.dev hosts"): never more than post-quantum.md's table names. */
export const tlsHostWords = (f: Pick<PqFacts, "tlsHosts" | "tlsOf" | "tlsNames">): string =>
  `${countOf(f.tlsHosts, f.tlsOf, true)} ${f.tlsNames.every((h) => h.endsWith(".workers.dev")) ? "workers.dev" : "measured"} hosts`;
/** What is not measured, for the sentence after it; "" once the table has a passing row for the site's own domain. */
export const tlsNotMeasured = (f: Pick<PqFacts, "tlsNames">): string => (f.tlsNames.some((h) => h === "purseragent.com") ? "" : "purseragent.com is not measured yet");

/** The four layers the picture names, top to bottom, each a short title and one line of what holds it. */
export interface Layer { key: string; title: string; line: string; tone: "classical" | "pq" | "record" }
export function securityLayers(f: PqFacts = pqFacts()): Layer[] {
  return [
    { key: "passkey", title: "Passkey over exact terms", line: `${f.passkey} (classical) · SHA-256 of the terms`, tone: "classical" },
    { key: "hybrid", title: "Hybrid ML-DSA signatures", line: `${f.schemeWords} · audit checkpoints`, tone: "pq" },
    { key: "tls", title: "ML-KEM TLS", line: `${f.tlsGroup} · ${tlsHostWords(f)}`, tone: "pq" },
    { key: "cbom", title: "Crypto inventory", line: `CBOM · ${f.cbom}`, tone: "record" },
  ];
}

