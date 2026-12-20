// A proposal demo, offline and with test money only: an AI agent of a team (such as a Turnstone agent) spends through
// Purser's agent passport. npm run demo:turnstone; test/turnstone-demo.test.ts checks each step's outcome.
//
// Every answer printed is the real one from Purser's code (src/agentpass/: the same passport, spend check, delegation,
// KYA and Verifiable Credential functions Purser Cloud runs). Nothing here touches the network, a bank or real money:
// the spend counter is the in-process one (memoryCounters), the company and agent keys are fresh throwaway keys, and
// the CFO's passkey is the test passkey fake (src/redteam/authenticator.ts FakeAuthenticator), said so where it signs.
// Turnstone is named as the kind of agent team that would call this; nothing here is Turnstone's code or a partnership.

import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { compositeSigner, type CompositeSigner } from "../src/crypto/compositeSig.js";
import { verifyStoredSignature, type PinnedKey } from "../src/passkey/storedSignature.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import {
  approvalChallengeOf, checkChainSpend, checkSpend, checkStandardProof, companyDid, issueReceipt, kyaCard, memoryCounters, passportChallenge,
  passportSha256, passportVc, revokedInList, sealPassport, signDelegation, signSpend, signStatusEntry, statusListCredential, subPassportSha256,
  verifyKya, verifyPassportVc, verifyReceipt, withStandardProof,
  type CfoApproved, type DelegationStatus, type PassportBody, type SpendRequest, type SubPassport, type SubPassportBody, type Trust,
} from "../src/agentpass/passport.js";

/** One step's outcome, as the test checks it: the code Purser's functions answered (ok, within, needs_cfo, revoked...). */
export interface DemoStep { step: string; outcome: string }
/** One part of the story (a to f): its title, what it printed (without the title) and the outcomes it recorded. */
export interface DemoSection { key: string; title: string; lines: string[]; outcomes: DemoStep[] }
export interface DemoRun { lines: string[]; steps: DemoStep[]; sections: DemoSection[] }

const ORIGIN = "https://cloud.purser.example", RP = "cloud.purser.example", SLUG = "launchco-test";
const eur = (cents: number) => `€${(cents / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");
const short = (h: string) => `${h.slice(0, 12)}…`;
const pub = (s: CompositeSigner) => ({ scheme: s.scheme, key_id: s.key_id, ed25519: s.ed25519, ml_dsa_65: s.ml_dsa_65 });
const cose = (a: FakeAuthenticator) => Buffer.from(isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(a.publicJwk.x, "base64url")], [-3, Buffer.from(a.publicJwk.y, "base64url")]]))).toString("base64url");

/** Runs the story with a fixed clock; returns what it printed and each step's outcome. */
export async function runTurnstoneDemo(now = new Date("2026-12-21T09:00:00.000Z")): Promise<DemoRun> {
  const lines: string[] = [], steps: DemoStep[] = [];
  const sections: DemoSection[] = [];
  const say = (s = "") => { lines.push(s); if (s && sections.length) sections[sections.length - 1]!.lines.push(s.trim()); };
  const section = (key: string, title: string) => { lines.push(`${key}) ${title}`); sections.push({ key, title, lines: [], outcomes: [] }); };
  const record = (step: string, outcome: string) => { steps.push({ step, outcome }); sections[sections.length - 1]?.outcomes.push({ step, outcome }); lines.push(`   → outcome: ${outcome}`); };
  let counter = 0;

  // The company (its composite key: Ed25519 + ML-DSA-65), its CFO's passkey (the test fake), and two agents' own keys.
  const company = compositeSigner(new Uint8Array(randomBytes(32)));
  const writerKey = compositeSigner(new Uint8Array(randomBytes(32)));
  const socialKey = compositeSigner(new Uint8Array(randomBytes(32)));
  const cfo = new FakeAuthenticator("platform");
  const cfoPinned: PinnedKey = { credential_id: cfo.credentialId, public_key: cose(cfo), rp_id: RP, origin: ORIGIN };
  const trust: Trust = { companyKeys: [pub(company)], cfoKeys: [cfoPinned] };
  const counters = memoryCounters();
  const revokedIds = new Set<string>();
  const registered = new Set<string>();
  const revoked = (id: string) => revokedIds.has(id);
  const delegationStatus = (sha: string): DelegationStatus => (revokedIds.size ? "revoked" : registered.has(sha) ? "live" : "unknown");

  const DESIGNER = "acct_freelance_designer", ADS = "acct_ad_network", ELSEWHERE = "acct_unknown_shop";

  say("Purser × an AI agent team: safe payments for agents (offline demo, test money only, nothing is paid)");
  say("Every answer below comes from Purser's own code (src/agentpass/), the functions Purser Cloud runs.");
  say("");

  // a) The CFO issues a passport for the Launch writer agent.
  section("a", "The CFO issues an agent passport for the \"Launch writer\" agent");
  const body: PassportBody = {
    schema: "purser.agent-passport/v1", passport_id: "ap_launchwriter01",
    company: { name: "LaunchCo B.V. (test company)", key: pub(company) },
    agent: { id: "launch-writer", name: "Launch writer", key: pub(writerKey) },
    mandate: {
      currency: "EUR", per_payment_cents: 20_000, per_day_cents: 50_000, per_month_cents: 200_000,
      payees_sha256: [sha256Hex(DESIGNER), sha256Hex(ADS)],
      valid_from: "2026-12-21T00:00:00.000Z", valid_until: "2027-01-21T00:00:00.000Z",
    },
    over_mandate: { ask: "cfo", url: `${ORIGIN}/approve` },
    cfo: { name: "CFO", credential_id: cfo.credentialId },
    issued_at: "2026-12-21T08:55:00.000Z",
  };
  const sha = passportSha256(body);
  say(`   limits: ${eur(body.mandate.per_payment_cents)} per payment, ${eur(body.mandate.per_day_cents)} per day, ${eur(body.mandate.per_month_cents)} per month, EUR, until ${body.mandate.valid_until.slice(0, 10)}`);
  say(`   allowed payees: ${DESIGNER}, ${ADS} (stored as SHA-256 only)`);
  say(`   passport SHA-256: ${short(sha)}; the CFO's passkey signs SHA-256("purser/agent-passport/v1" || it) = ${short(passportChallenge(sha))}`);
  say("   (the CFO's Face ID is simulated here with Purser's test passkey fake, FakeAuthenticator: no real passkey)");
  const passport = sealPassport(body, company, cfo.sign({ challenge: passportChallenge(sha), origin: ORIGIN, rpId: RP, counter: ++counter }));
  say("   sealed by the company: Ed25519 + ML-DSA-65 (post-quantum) composite signature");
  const kya = kyaCard(body, "active", { since: body.issued_at, payments: 0, within_passport: 0, cfo_approved: 0, refused: 0, disputes: 0 }, now.toISOString(), company);
  const kyaOk = verifyKya(kya, trust.companyKeys);
  say(`   KYA card (Know Your Agent): agent ${kya.body.agent.name} (key ${kya.body.agent.key_id}), owner ${kya.body.owner.company}, status ${kya.body.passport.status}, ${eur(kya.body.passport.per_payment_cents)} per payment`);
  say(`   "${kya.body.approvals}"`);
  record("a_passport_kya", kyaOk.ok ? "kya_verified" : `kya_refused:${kyaOk.code}`);
  say("");

  const ask = (r: Omit<SpendRequest, "schema" | "nonce" | "at" | "passport_sha256">, passSha = sha) =>
    ({ schema: "purser.agent-spend/v1" as const, passport_sha256: passSha, nonce: randomBytes(16).toString("base64url"), at: now.toISOString(), ...r });

  // b) A small payment within the limits.
  section("b", `The agent asks Purser's spend check: ${eur(4_500)} to ${DESIGNER} for launch visuals`);
  const small = signSpend(ask({ payee: DESIGNER, amount_cents: 4_500, currency: "EUR", memo: "launch visuals" }), writerKey);
  const within = await checkSpend(passport, small.request, small.signature, { now, trust, revoked, expect: { payee: DESIGNER, amount_cents: 4_500, currency: "EUR" }, reserve: counters.reserve });
  let receiptOk = false;
  if (within.ok) {
    say(`   Purser: ${within.decision}; left today ${eur(within.left_today_cents ?? 0)}, left this month ${eur(within.left_month_cents ?? 0)}`);
    const receipt = issueReceipt({ schema: "purser.agent-receipt/v1", payer_passport_sha256: sha, payer_agent: "launch-writer", payee: DESIGNER, amount_cents: 4_500, currency: "EUR", terms_sha256: within.charge.request_sha256, payout_id: "demo-no-money-moved-1", approved_by: "passport", at: now.toISOString() }, company);
    const rv = verifyReceipt(receipt, trust.companyKeys);
    receiptOk = rv.ok;
    say(`   signed receipt (company key ${receipt.key.key_id}): approved_by ${receipt.body.approved_by}, terms ${short(receipt.body.terms_sha256)}; checked: ${rv.ok ? "valid" : rv.code}`);
    say("   (no money moves in this demo; in Purser Cloud the payment goes out on the Airwallex sandbox or Alta testnet)");
  } else say(`   Purser: ${within.code}: ${within.reason}`);
  record("b_within", within.ok ? `${within.decision}${receiptOk ? "+receipt" : ""}` : within.code);
  const stray = signSpend(ask({ payee: ELSEWHERE, amount_cents: 2_000, currency: "EUR" }), writerKey);
  const strayAns = await checkSpend(passport, stray.request, stray.signature, { now, trust, revoked, expect: { payee: ELSEWHERE, amount_cents: 2_000, currency: "EUR" }, reserve: counters.reserve });
  say(`   ${eur(2_000)} to ${ELSEWHERE}, a payee the passport does not list: ${strayAns.ok ? strayAns.decision : strayAns.code}`);
  record("b_payee_not_listed", strayAns.ok ? strayAns.decision : strayAns.code);
  say("");

  // c) Over the limit: needs_cfo; the CFO signs the exact request.
  section("c", `The agent asks for ${eur(35_000)} to ${ADS} for a launch campaign (over its ${eur(body.mandate.per_payment_cents)} per payment)`);
  const approvals = new Set<string>(), usedNonces = new Set<string>();
  const cfoApproved: CfoApproved = {
    approved: (reqSha, passSha) => passSha === sha && approvals.has(reqSha),
    reserveNonce: (r) => { if (revokedIds.size) return "revoked"; const k = `${r.passport_sha256}|${r.nonce}`; if (usedNonces.has(k)) return "replayed"; usedNonces.add(k); return "reserved"; },
  };
  const big = signSpend(ask({ payee: ADS, amount_cents: 35_000, currency: "EUR", memo: "launch campaign" }), writerKey);
  const bigCtx = { now, trust, revoked, expect: { payee: ADS, amount_cents: 35_000, currency: "EUR" }, reserve: counters.reserve, cfoApproved };
  const over = await checkSpend(passport, big.request, big.signature, bigCtx);
  if (!over.ok) {
    say(`   Purser: ${over.code}: ${over.reason}`);
    if ("request_sha256" in over && over.request_sha256) {
      const challenge = approvalChallengeOf(over.request_sha256);
      say(`   the ask, sent to the CFO at ${over.ask}: request SHA-256 ${short(over.request_sha256)}`);
      say(`   the CFO's passkey must sign SHA-256("purser/approve/v1" || request SHA-256) = ${short(challenge)}`);
      record("c_over_limit", over.code);
      say("   (simulated: the CFO's Face ID is the test passkey fake; in Purser Cloud the CFO approves on the phone)");
      const assertion = cfo.sign({ challenge, origin: ORIGIN, rpId: RP, counter: counter + 1 });
      const checked = verifyStoredSignature(assertion, over.request_sha256, cfoPinned);
      say(`   Purser checks the CFO's signature over exactly these terms: ${checked.ok ? "valid" : checked.reason}`);
      if (checked.ok) approvals.add(over.request_sha256);
      const again = await checkSpend(passport, big.request, big.signature, bigCtx);
      say(`   the same request again: ${again.ok ? again.decision : again.code}`);
      record("c_after_cfo", again.ok ? again.decision : again.code);
      const cent = signSpend({ ...big.request, amount_cents: 35_001, nonce: randomBytes(16).toString("base64url") }, writerKey);
      const changed = await checkSpend(passport, cent.request, cent.signature, { ...bigCtx, expect: { ...bigCtx.expect, amount_cents: 35_001 } });
      say(`   one cent more (${eur(35_001)}) under the same approval: ${changed.ok ? changed.decision : changed.code}`);
      record("c_one_cent_changed", changed.ok ? changed.decision : changed.code);
    } else record("c_over_limit", over.code);
  } else record("c_over_limit", over.decision);
  say("");

  // d) A sub-agent with a narrower sub-passport; then one that tries to grant itself more than its parent.
  section("d", "The Launch writer hands a narrower sub-passport to a \"Social post writer\" sub-agent");
  const subBody = (over: Partial<SubPassportBody["mandate"]>, id: string): SubPassportBody => ({
    schema: "purser.agent-delegation/v1", delegation_id: id, root_sha256: sha, parent_sha256: sha, depth: 1,
    issuer: { agent_id: "launch-writer", key_id: writerKey.key_id },
    agent: { id: "social-writer", name: "Social post writer", key: pub(socialKey) },
    mandate: { currency: "EUR", per_payment_cents: 4_000, per_day_cents: 8_000, per_month_cents: 30_000, payees_sha256: [sha256Hex(ADS)], valid_from: "2026-12-21T00:00:00.000Z", valid_until: "2027-01-07T00:00:00.000Z", ...over },
    issued_at: "2026-12-21T08:58:00.000Z",
  });
  const narrow: SubPassport = signDelegation(subBody({}, "sp_socialwriter01"), writerKey);
  registered.add(subPassportSha256(narrow.body));
  say(`   sub-passport: ${eur(narrow.body.mandate.per_payment_cents)} per payment, ${eur(narrow.body.mandate.per_day_cents)} per day, payee ${ADS} only; signed by the Launch writer's own key`);
  const subAsk = signSpend(ask({ payee: ADS, amount_cents: 2_500, currency: "EUR", memo: "boosted post" }, subPassportSha256(narrow.body)), socialKey);
  const subOk = await checkChainSpend(passport, [narrow], subAsk.request, subAsk.signature, { now, trust, revoked, delegationStatus, expect: { payee: ADS, amount_cents: 2_500, currency: "EUR" }, reserveChain: counters.reserveChain });
  say(`   the sub-agent asks ${eur(2_500)} to ${ADS}: ${subOk.ok ? `${subOk.decision} (counted against its own limits and the parent passport's)` : subOk.code}`);
  record("d_sub_within", subOk.ok ? subOk.decision : subOk.code);
  const wide: SubPassport = signDelegation(subBody({ per_payment_cents: 50_000, per_day_cents: 50_000, per_month_cents: 200_000 }, "sp_socialwriter02"), writerKey);
  registered.add(subPassportSha256(wide.body));
  say(`   a sub-passport that grants ${eur(50_000)} per payment (more than the parent's ${eur(body.mandate.per_payment_cents)}), then asks ${eur(30_000)}:`);
  const wideAsk = signSpend(ask({ payee: ADS, amount_cents: 30_000, currency: "EUR" }, subPassportSha256(wide.body)), socialKey);
  const wideAns = await checkChainSpend(passport, [wide], wideAsk.request, wideAsk.signature, { now, trust, revoked, delegationStatus, expect: { payee: ADS, amount_cents: 30_000, currency: "EUR" }, reserveChain: counters.reserveChain });
  say(`   Purser: ${wideAns.ok ? wideAns.decision : `${wideAns.code}: ${wideAns.reason}`}`);
  record("d_sub_exceeds_parent", wideAns.ok ? wideAns.decision : wideAns.code);
  say("");

  // e) Revoked: one click by a signed-in owner or the CFO, no key needed; the next ask is refused.
  section("e", "The CFO revokes the Launch writer's passport (in Purser Cloud: one click by a signed-in owner or the CFO, no key needed)");
  revokedIds.add(body.passport_id);
  const late = signSpend(ask({ payee: DESIGNER, amount_cents: 1_000, currency: "EUR" }), writerKey);
  const afterRevoke = await checkSpend(passport, late.request, late.signature, { now, trust, revoked, expect: { payee: DESIGNER, amount_cents: 1_000, currency: "EUR" }, reserve: counters.reserve });
  say(`   the agent asks ${eur(1_000)}: ${afterRevoke.ok ? afterRevoke.decision : `${afterRevoke.code}: ${afterRevoke.reason}`}`);
  record("e_revoked", afterRevoke.ok ? afterRevoke.decision : afterRevoke.code);
  const subLate = signSpend(ask({ payee: ADS, amount_cents: 1_000, currency: "EUR" }, subPassportSha256(narrow.body)), socialKey);
  const subAfter = await checkChainSpend(passport, [narrow], subLate.request, subLate.signature, { now, trust, revoked, delegationStatus, expect: { payee: ADS, amount_cents: 1_000, currency: "EUR" }, reserveChain: counters.reserveChain });
  say(`   its sub-agent asks ${eur(1_000)}: ${subAfter.ok ? subAfter.decision : subAfter.code} (revoking a passport stops everything below it)`);
  record("e_sub_revoked", subAfter.ok ? subAfter.decision : subAfter.code);
  say("");

  // f) An outside verifier: the passport as a W3C Verifiable Credential and the company's Bitstring Status List.
  section("f", "An outside verifier checks the passport credential (W3C VC 2.0) and the status list, without trusting Purser");
  const did = companyDid(ORIGIN, SLUG), listUrl = `${ORIGIN}/v1/agents/status-list?company=${SLUG}`, index = 7;
  const entry = signStatusEntry(company, { sha256: sha, kind: "passport", list: listUrl, index });
  const vc = withStandardProof(passportVc(passport, { issuer: did, status: entry }), company, now);
  say(`   issuer ${did}; proofs: Purser's Ed25519 + ML-DSA-65 and the standard eddsa-jcs-2022`);
  say("   the verifier trusts only the company's published keys (its DID document) and its enrolled CFO passkey");
  const vcOk = verifyPassportVc(vc, { now, trust });
  const std = checkStandardProof(vc, trust.companyKeys);
  say(`   credential: ${vcOk.ok ? `valid (purser proof ${vcOk.proofs["purser-ed25519-mldsa65-2026"]}, eddsa-jcs-2022 ${vcOk.proofs["eddsa-jcs-2022"]})` : vcOk.code}; standard proof alone: ${std.result}`);
  record("f_vc", vcOk.ok ? "vc_verified" : vcOk.code);
  const tampered = structuredClone(vc) as typeof vc;
  tampered.credentialSubject.passport.mandate.per_payment_cents += 1;
  const tOk = verifyPassportVc(tampered, { now, trust });
  say(`   the same credential with one cent more per payment: ${tOk.ok ? "valid" : tOk.code}`);
  record("f_vc_tampered", tOk.ok ? "vc_verified" : tOk.code);
  const list = await statusListCredential({ url: listUrl, issuer: did, issuerName: body.company.name, revoked: [index], now, signer: company });
  const inList = await revokedInList(list, trust.companyKeys, entry, now, { sha256: sha, kind: "passport" });
  say(`   status list (${list.credentialSubject.type}, signed, valid ten minutes): bit ${index} ${inList.ok ? (inList.revoked ? "set: revoked" : "clear: active") : inList.code}`);
  record("f_status_list", inList.ok ? (inList.revoked ? "revoked" : "active") : inList.code);
  say("");
  lines.push("Test money only: Purser moves money on the Airwallex sandbox and the Alta testnet. This is a proposal demo, not a partnership.");
  return { lines, steps, sections };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void runTurnstoneDemo().then((run) => {
    const text = `${run.lines.join("\n")}\n`;
    process.stdout.write(text);
    const out = process.env.TURNSTONE_DEMO_OUT;
    if (out) writeFileSync(out, text);
  });
}
