// The guard (24 Dec 2026, docs/security/sealed-export.md): nothing new is stored or logged in the clear by accident.
// Every column that can hold personal or bank data, or says nothing about what it holds, is named for its own table in
// test/data/stored-columns.json: sealed (encrypted, and with what is in docs/security/data-classification.md), a
// fingerprint (a hash: it hides nothing that can be guessed, so it is never called encryption), deliberately plain with
// the reason, or technical. Every other column's name is judged once. Every field of a log line is named here too.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import { CREDENTIAL, PERSONAL_OR_FINANCIAL } from "./support/columnNames.js";
import { mustBeNamed, saysItself } from "./support/columnRules.js";
import { schemaTables, sourceFiles } from "./support/schemaTables.js";

type Named = Record<string, string[]>;
interface Registry { reasons: Record<string, string>; sealed: Named; fingerprint: Named; plain: Record<string, Named>; technical: Named; technical_names: string[] }
const REG = JSON.parse(readFileSync("test/data/stored-columns.json", "utf8")) as Registry;
const listed = (n: Named) => Object.entries(n).flatMap(([t, cs]) => cs.map((c) => `${t}.${c}`));

/** What is wrong with these tables, by the registry: a column nobody named, or one named that is not there. */
function problems(tables: ReadonlyMap<string, { columns: ReadonlySet<string> }>, reg: Registry): string[] {
  const named = new Set([...listed(reg.sealed), ...listed(reg.fingerprint), ...Object.values(reg.plain).flatMap(listed), ...listed(reg.technical)]), names = new Set(reg.technical_names), out: string[] = [];
  for (const [t, { columns }] of tables) for (const c of columns) {
    if (named.delete(`${t}.${c}`)) continue;
    if (mustBeNamed(c)) out.push(`${t}.${c} can hold personal or bank data: name it in test/data/stored-columns.json as sealed, fingerprint, or plain with a reason`);
    else if (!saysItself(c) && !names.has(c)) out.push(`${t}.${c}: a new name; judge it in test/data/stored-columns.json`);
  }
  return [...out, ...[...named].map((x) => `${x} is named but does not exist`)];
}

describe("every stored column is named", () => {
  const tables = schemaTables();
  it("sealed, a fingerprint, plain with a reason, or technical; none left over, none twice", () => {
    expect(tables.size).toBeGreaterThan(400);
    expect(problems(tables, REG)).toEqual([]);
    const all = [...listed(REG.sealed), ...listed(REG.fingerprint), ...Object.values(REG.plain).flatMap(listed), ...listed(REG.technical)];
    expect(all.filter((x, i) => all.indexOf(x) !== i)).toEqual([]);
  });

  it("every reason is a sentence and is used; a credential is never plain without being a hash, a public key or its own address", () => {
    expect(Object.keys(REG.plain).sort()).toEqual(Object.keys(REG.reasons).sort());
    for (const [k, why] of Object.entries(REG.reasons)) { expect(why.length, k).toBeGreaterThan(30); expect(Object.keys(REG.plain[k]!).length, k).toBeGreaterThan(0); }
    // The keys of a web push subscription and a day's salt: the only columns named like a credential that are stored as they are.
    expect(Object.values(REG.plain).flatMap(listed).concat(listed(REG.technical)).filter((x) => CREDENTIAL.test(x.split(".")[1]!)).sort()).toEqual(["headless_push_subs.auth", "headless_push_subs.p256dh", "push_subs.auth", "push_subs.p256dh", "try_salts.salt"]);
  });

  it("nothing named like a person, an amount or an account hides among the technical columns, except the ones judged here", () => {
    expect(listed(REG.technical).filter((x) => PERSONAL_OR_FINANCIAL.test(x.split(".")[1]!)).sort()).toEqual(JUDGED_TECHNICAL);
    expect(REG.technical_names.filter((c) => mustBeNamed(c) || saysItself(c))).toEqual([]);
  });

  it("fails on a new column, whatever it is called, and on a column that is gone", () => {
    const more = (t: string, c: string) => new Map<string, { columns: ReadonlySet<string> }>([...tables, [t, { columns: new Set([...(tables.get(t)?.columns ?? []), c]) }]]);
    for (const [t, c] of [["invoices", "iban"], ["vendors", "contact_email"], ["users", "phone"], ["payments", "extra_json"], ["a_new_table", "value"], ["invoices", "nota"], ["users", "geboortedatum"]] as const) expect(problems(more(t, c), REG), c).toHaveLength(1);
    expect(problems(more("invoices", "reminded_at"), REG)).toEqual([]);
    expect(problems(tables, { ...REG, sealed: { ...REG.sealed, webhooks: ["secret", "url_sealed"] } })).toEqual(["webhooks.url_sealed is named but does not exist"]);
  });
});

/** Columns whose name sounds personal or financial and whose content is neither. */
const JUDGED_TECHNICAL = ["agent_cards.card_id", "pilot_program.total"];

// ---- the fields of a log line --------------------------------------------------------------------------------------
/** Every field a log line may have (cloud/src/log.ts cleans the values: no account number, address, key or amount). */
const LOG_FIELDS = new Set((
  "acted action actor admin admin_key_id attempts broken bucket by caller canary capped channel claimed code "
  + "column created credential day dek destroyed disabled do domain_match done drift entries error failed "
  + "failures fields finding findings first from holding host http_status ignored invoice ip kek_id key_id keys "
  + "kind kref left lost mail method missing month ms n next note objects opened owner partial path payees "
  + "person place previous_key product proposal proposals provider purpose pushed read reason ref remaining "
  + "removed_at replaced request_id result retired revoked rewrapped rotated route row rows secret seen seq "
  + "serial setting sha256 signer since size skipped stage status stops stored table tables task tenant tenants "
  + "to tokens tries type unopenable unset version via voided what why window with wrap"
).split(" "));
/** The objects a call puts whole into its line, by file and event, each with what it brings; a new one is judged here. */
const LOG_SPREADS: Record<string, string> = {
  "cloud/src/ask/fallback.ts event: fields ?? {}": "provider, model, status and why an answer fell back",
  "cloud/src/pilotAgreement.ts \"transfer_check_old\": o": "a transfer check's name and its age in days",
  "cloud/src/securityLog.ts `security.${e.kind}`: detail": "a security event's detail, cleaned by cleanDetail first",
  "cloud/src/securityLog.ts \"security.alarm\": alarm": "the rule, its threshold and its window",
  "cloud/src/tenantDek.ts \"sealing_key_mismatch\": ids": "key ids",
  "cloud/src/worker.ts event: f": "the host and the reason of a failed TLS connection",
  "cloud/src/worker.ts \"recovery_revocations_retried\": r": "counts",
  "cloud/src/worker.ts \"closing_keys_retried\": r": "counts",
  "cloud/src/worker.ts e: d": "the pilot drip's own warnings: a company's id and why a mail was not sent",
  "cloud/src/worker.ts \"pilot_drip\": r": "counts",
  "cloud/src/worker.ts \"pilot_ends\": r": "counts",
  "cloud/src/worker.ts \"tenant_deks_hybrid_wrapped\": r": "counts",
  "cloud/src/worker.ts \"files_encrypted\": r": "counts",
  "cloud/src/worker.ts \"security_checkpoints\": r": "counts",
  "cloud/src/worker.ts \"evidence_forwarded\": r": "counts",
};

/** Each logEvent call in a file: the names of its fields, and the expressions it spreads or passes whole. */
function logCalls(file: string, text: string): { at: string; fields: string[]; whole: string[] }[] {
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true), out: { at: string; fields: string[]; whole: string[] }[] = [];
  const read = (e: ts.Expression, into: { fields: string[]; whole: string[] }): void => {
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e)) return read(e.expression, into);
    if (ts.isConditionalExpression(e)) { read(e.whenTrue, into); read(e.whenFalse, into); return; }
    if (!ts.isObjectLiteralExpression(e)) { into.whole.push(e.getText(src).replace(/\s+/g, " ")); return; }
    for (const p of e.properties) {
      if (ts.isSpreadAssignment(p)) read(p.expression, into);
      else if (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) into.fields.push(p.name.text);
      else into.whole.push(p.getText(src));
    }
  };
  const walk = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && /(^|\.)logEvent$/.test(n.expression.getText(src))) {
      const c = { at: `${file}:${src.getLineAndCharacterOfPosition(n.getStart(src)).line + 1}`, fields: [] as string[], whole: [] as string[] };
      if (n.arguments[2]) read(n.arguments[2], c);
      c.whole = c.whole.map((w) => `${file} ${n.arguments[1]!.getText(src)}: ${w}`);
      out.push(c);
    }
    ts.forEachChild(n, walk);
  };
  walk(src);
  return out;
}

describe("every field of a log line is named", () => {
  const calls = sourceFiles().filter((f) => f !== "cloud/src/log.ts").flatMap((f) => { const text = readFileSync(f, "utf8"); return text.includes("logEvent(") ? logCalls(f, text) : []; });
  it("no call logs a field, or spreads an object, that nobody judged; none is named that no call uses", () => {
    expect(calls.length).toBeGreaterThan(150);
    expect(calls.flatMap((c) => c.fields.filter((f) => !LOG_FIELDS.has(f)).map((f) => `${c.at} logs ${f}`))).toEqual([]);
    expect(calls.flatMap((c) => c.whole.filter((w) => !Object.hasOwn(LOG_SPREADS, w)).map((w) => `${c.at} spreads ${w}`))).toEqual([]);
    expect([...LOG_FIELDS].filter((f) => !calls.some((c) => c.fields.includes(f)))).toEqual([]);
    expect(Object.keys(LOG_SPREADS).filter((w) => !calls.some((c) => c.whole.includes(w)))).toEqual([]);
  });

  it("no field is named like an amount, a supplier, an invoice's text or an address", () => {
    expect([...LOG_FIELDS].filter((f) => /amount|cents|total|vendor|supplier|email|phone|address|iban|bic|memo|body|filename|subject|display/i.test(f))).toEqual([]);
  });

  it("sees a new field, one inside a condition, a computed name and a whole object", () => {
    expect(logCalls("x.ts", 'logEvent("info", "a", { tenant, amount: 1, ...(x ? { iban } : {}), [k]: 1, ...row }); m.logEvent("info", "b", row)')).toEqual([
      { at: "x.ts:1", fields: ["tenant", "amount", "iban"], whole: ['x.ts "a": [k]: 1', 'x.ts "a": row'] }, { at: "x.ts:1", fields: [], whole: ['x.ts "b": row'] }]);
  });
});
