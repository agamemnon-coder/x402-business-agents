// The key drill (24 Dec 2026; ISO/IEC 27001 A.8.24): the life of the key that seals what a company gives Purser Cloud to
// keep, played from start to end on keys made for this run alone: sealed with it, replaced, the old one removed, the new
// one split into shares, lost, and brought back from two of the three. Each step also tries what must fail. It uses the
// product's own code (cloud/src/sealedFields.ts, cloud/src/tenantDek.ts, src/crypto/shamir.ts) on a local copy with a
// made-up company. No real key is read, and none of the run's keys, shares or values is in the result.
//
// It does not show when a real key was set or last replaced: only the owner knows those days (docs/security/key-management.md).
import { randomBytes } from "node:crypto";
import { openFieldOrNull, resealAll, useFieldKey } from "../../cloud/src/sealedFields.js";
import { combineShares, splitSecret } from "../crypto/shamir.js";
import { stepUpHeaders, testCloud } from "../../test/support/cloud.js";

export interface KeyStep { id: string; what: string; pass: boolean }
export interface KeyDrillRecord { format: "purser-key-drill/v1"; date: string; commit: string | null; node: string; pass: boolean; steps: KeyStep[]; not_shown: string[] }

export const KEY_NOT_SHOWN = [
  "When any real key was set or last replaced: those days are not written down yet (docs/security/key-management.md, \"When each was last set\").",
  "A rotation on the hosted service.",
  "The other keys: each has its own rotation steps and tests (docs/security/key-rotation.md).",
];
const PLAIN = "cfo@company.example";

/** Runs the drill. `reseal` is the product's own; a test hands in one that does nothing to see the drill say so. */
export async function runKeyDrill(reseal: typeof resealAll = resealAll): Promise<Pick<KeyDrillRecord, "pass" | "steps">> {
  const steps: KeyStep[] = [];
  const step = (id: string, what: string, pass: boolean) => { steps.push({ id, what, pass }); };
  const made = () => new Uint8Array(randomBytes(32));
  const b64 = (k: Uint8Array) => Buffer.from(k).toString("base64");
  const [first, second, stranger] = [made(), made(), made()];
  useFieldKey(b64(first));
  const c = testCloud();
  try {
    const t = await c.tenant("key-drill");
    const r = await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { channel: "email", target: PLAIN } });
    if (r.status !== 201) throw new Error(`key drill: the target was not kept (${r.status})`);
    const row = async () => (await c.env.sql.first<{ id: string; target: string }>("SELECT id, target FROM alert_targets WHERE tenant_id = ?", [t.id]))!;
    const opens = async () => { const x = await row(); return (await openFieldOrNull("alert_targets", t.id, x.id, x.target)) === PLAIN; };
    step("sealed", "what the company gave is stored sealed, not readable in the table, and opens with the key", !(await row()).target.includes(PLAIN) && await opens());
    useFieldKey(b64(stranger));
    step("stranger", "with another key it does not open", !(await opens()));
    useFieldKey(b64(second), b64(first));
    step("overlap", "a new key is set, the old one kept beside it: everything still opens", await opens());
    await reseal(c.env.sql, c.clock.now);
    useFieldKey(b64(second));
    step("replaced", "after the daily job the old key is taken away: everything opens with the new one alone", await opens());
    useFieldKey(b64(first));
    step("retired", "the old key alone opens nothing any more", !(await opens()));
    const { shares } = splitSecret(second, { k: 2, n: 3 });
    let one = false;
    try { combineShares([shares[0]!]); one = true; } catch { /* refused, as it must be */ }
    step("one-share", "the new key is split in three shares: one share gives nothing back", !one);
    let altered = false;
    try { combineShares([shares[0]!, { ...shares[2]!, y: shares[1]!.y } as (typeof shares)[number]]); altered = true; } catch { /* refused */ }
    step("altered", "a damaged share is refused", !altered);
    useFieldKey(b64(stranger));
    const lost = !(await opens());
    useFieldKey(b64(combineShares([shares[0]!, shares[2]!])));
    step("recovered", "the key is lost and two of the three shares bring it back: everything opens again", lost && await opens());
    return { steps, pass: steps.every((s) => s.pass) };
  } finally { c.close(); useFieldKey(undefined); }
}

export const keyMarkdown = (r: KeyDrillRecord): string => `# The key drill

**${r.pass ? "Passed" : "FAILED"} on ${r.date}**, on keys made for the run and thrown away. Made by \`npm run drill:keys -- record\`
([src/ops/keyDrill.ts](../../src/ops/keyDrill.ts)); no key, share or value is in it. For a machine:
[key-drill.json](key-drill.json).

| Step | Result |
|---|---|
${r.steps.map((s) => `| ${s.what} | ${s.pass ? "pass" : "**FAIL**"} |`).join("\n")}

Not shown by this drill:

${r.not_shown.map((x) => `- ${x}`).join("\n")}
`;
