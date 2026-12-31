// The people of one made-up company in the exercise (../../../scripts/azure-exercise.ts), who ask the server over HTTP only and keep
// a list of their own: each bill they handed in, and each set of terms their phone signed. ./check.ts holds the server's books and the
// bank's list to it. A mark that is this company's alone stands in its name and in the number of each bill, so any other company's in
// an answer is seen. No answer means: they do not know, and look before they do it again.
import { PRIVACY_NOTICE } from "../../../cloud/src/privacy.js";
import { pdfOf } from "../../../src/e2e/documents.js";
import { sha256Hex } from "../../../src/lib/terms.js";
import { softPasskey } from "../../../src/metal/softPasskey.js";
import { challengeFor } from "../../../src/passkey/webauthn.js";
import { FakeAuthenticator } from "../../../src/redteam/authenticator.js";
import { ORIGIN, RP, signInAssertion } from "../cloud.js";
import type { Answer, Ask } from "../nodeHttpHost.js";
import type { workerdPeople } from "../workerdPeople.js";
import type { Lane } from "./lane.js";

export interface Proposal { id: string; terms_sha256: string; challenge: string; status?: string }
export interface Bill {
  no: string; cents: number;
  /** What its people want: that it is paid, or that it stays unsigned. */
  sign: boolean;
  id: string | null; proposal: Proposal | null;
  /** The server said that the signature is in. */
  approved: boolean;
  /** The server's words for why it is not paid now, where it gave any. */
  why: string | null;
}
/** A larger payment waits some minutes after the signature, in which it can be taken back. */
export const CAN_BE_CANCELLED = "it can still be cancelled until";
/** The made-up account that stands on each of their bills. */
export const ACCOUNT = "DE89 3704 0044 0532 0130 00";
export interface Seen { route: string; ms: number; status: number }

const day = (days: number) => new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const money = (cents: number) => `${Math.floor(cents / 100).toLocaleString("en-US")}.${String(cents % 100).padStart(2, "0")}`;
/** Long enough that no key, hash or signature has it by chance. */
const MARK = /EXER\d{3}CISE/gi;
/** The first company's mark in a text that is not `mine`. */
export function foreign(text: string, mine: string): string | null {
  for (const m of text.matchAll(MARK)) if (m[0].toUpperCase() !== mine) return m[0].toUpperCase();
  return null;
}

export class Firm {
  readonly mark: string;
  readonly slug: string;
  id = "";
  readonly bills: Bill[] = [];
  /** The hash of each set of terms their phone signed, written down before the signature leaves the phone. */
  readonly signed = new Set<string>();
  /** Another company's mark that came in an answer to this one. */
  readonly crossed: string[] = [];
  /** Told of every request, for the figures. */
  heard: (s: Seen) => void = () => undefined;
  private session = "";
  private counter = 0;
  private readonly phone = new FakeAuthenticator();
  private readonly pass = { pk: softPasskey(), credential_id: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url") };

  constructor(private readonly lane: () => Lane, readonly n: number) { this.mark = `EXER${String(n).padStart(3, "0")}CISE`; this.slug = Firm.slugOf(n); }
  static slugOf(n: number): string { return `made-up-exer${String(n).padStart(3, "0")}cise`; }

  /** The proxy in front of the server says from which address each company comes. */
  private from(o: Ask): Ask { return { ...o, headers: { "x-forwarded-for": `198.51.100.${this.n}`, ...o.headers } }; }
  /** One request, timed, its answer read for another company's mark. */
  async ask(method: string, path: string, body?: unknown, as = this.session): Promise<Answer> {
    const t = performance.now(), r = await this.lane().ask(path, this.from({ method, ...(as ? { key: as } : {}), ...(body === undefined ? {} : { body }) }));
    const route = `${method} ${path.replace(/\/(?:AP|P)-\d+/, "/{id}")}`, x = foreign(r.text, this.mark);
    this.heard({ route, ms: performance.now() - t, status: r.status });
    if (x) this.crossed.push(`${this.mark} was shown something of ${x} by ${route}`);
    return r;
  }
  private async must(r: Promise<Answer>, status: number, what: string): Promise<Record<string, unknown>> { const a = await r; if (a.status !== status) throw new Error(`${this.slug}, ${what}: ${a.status} ${a.text.slice(0, 300)}`); return a.json; }

  /** Made by the platform's admin; its owner makes a passkey to sign in with, and one on the phone to approve with. */
  async found(people: ReturnType<typeof workerdPeople>): Promise<this> {
    const made = await this.must(this.lane().ask("/v1/admin/tenants", this.from({ method: "POST", ...(await people.admin()), body: { slug: this.slug, name: `Made-up ${this.mark} B.V.`, sandbox: true, language: this.n % 2 ? "en" : "nl", owner: { display_name: "Made-up Owner" } } })), 201, "made");
    this.id = (made.tenant as { id: string }).id;
    const xy = (h: string) => Buffer.from(h.slice(2), "hex").toString("base64url"), { pk, credential_id } = this.pass;
    const e = await this.must(this.ask("POST", `/v1/users/${(made.owner as { id: string }).id}/enrolment`, undefined, made.api_key as string), 201, "enrolment");
    await this.must(this.ask("POST", "/v1/auth/enrol", { privacy_notice: PRIVACY_NOTICE.version, tenant: this.slug, enrolment_id: e.enrolment_id, token: e.token, credential_id, x: xy(pk.key.qx), y: xy(pk.key.qy), assertion: signInAssertion(this.pass, e.token as string) }), 201, "passkey");
    await this.signIn();
    const s = await this.must(this.ask("POST", "/v1/engine/passkey/start", {}), 200, "phone");
    await this.must(this.ask("POST", "/v1/engine/passkey/finish", { code: s.code, credential: this.phone.register({ challenge: s.challenge as string, origin: ORIGIN, rpId: RP }) }), 200, "phone");
    return this;
  }
  async signIn(): Promise<void> {
    const ch = await this.must(this.ask("POST", "/v1/auth/challenge", { tenant: this.slug }, ""), 200, "sign-in");
    this.session = (await this.must(this.ask("POST", "/v1/auth/login", { tenant: this.slug, challenge_id: ch.challenge_id, credential_id: this.pass.credential_id, assertion: signInAssertion(this.pass, ch.challenge as string) }, ""), 200, "sign-in")).session as string;
  }

  /** A new bill of a supplier on file. Each is 1.3 percent above the one before: nearer to an earlier one it is held as a possible copy, as it should be. */
  bill(o: { sign?: boolean; from?: number } = {}): Bill {
    const k = this.bills.length, net = Math.round((o.from ?? 2_000) * 1.013 ** k), b: Bill = { no: `${this.mark}-${String(k + 1).padStart(5, "0")}`, cents: net + Math.round(net * 0.19), sign: o.sign ?? true, id: null, proposal: null, approved: false, why: null };
    this.bills.push(b);
    return b;
  }
  textOf(b: Bill): string {
    const net = Math.round(b.cents / 1.19);
    return ["Bergtex Textil GmbH", "Textilweg 4, 72760 Reutlingen", "VAT ID: DE123456789", `INVOICE ${b.no}`, `Invoice date: ${day(-3)}`, `Due date: ${day(20)}`, `Subtotal EUR ${money(net)}`, `VAT 19% EUR ${money(b.cents - net)}`, `Total due EUR ${money(b.cents)}`, `IBAN: ${ACCOUNT}`, "BIC: COBADEFFXXX", `Payment reference: ${b.no}`].join("\n");
  }
  async handIn(b: Bill, pdf?: Buffer): Promise<Answer> {
    const r = await this.ask("POST", "/v1/engine/documents", { filename: `${b.no}.pdf`, mime: "application/pdf", base64: (pdf ?? await pdfOf(this.textOf(b))).toString("base64") });
    if (r.status === 200) b.id = (r.json.invoice as { id: string } | null)?.id ?? b.id; else b.why = said(r);
    return r;
  }
  async propose(b: Bill): Promise<Answer> {
    const r = await this.ask("POST", `/v1/engine/invoices/${b.id}/pay`, {});
    if (r.status === 200) b.proposal = r.json.proposal as Proposal; else b.why = said(r);
    return r;
  }
  /** `other`: the phone signs something else, as a page that lies would have it. */
  async approve(b: Bill, o: { other?: boolean } = {}): Promise<Answer> {
    const p = b.proposal!;
    if (!o.other) this.signed.add(p.terms_sha256);
    const r = await this.ask("POST", `/v1/engine/proposals/${p.id}/approve`, { terms_sha256: p.terms_sha256, credential: this.phone.sign({ challenge: o.other ? challengeFor(sha256Hex("other terms")) : p.challenge, origin: ORIGIN, rpId: RP, counter: ++this.counter }) });
    if (r.status === 200 && r.json.status === "approved") b.approved = true;
    b.why = said(r);
    return r;
  }
  /** A bill from the file to the bank; stops where the server gives no answer, or says no. */
  async walk(b: Bill): Promise<void> {
    if ((await this.handIn(b)).status !== 200) return;
    if ((await this.propose(b)).status !== 200 || !b.sign) return;
    await this.approve(b);
  }
  /**
   * What its people do when the server is back: they look at each bill that is not over, and go on where it stands. A signature
   * the server has is not given again, and a file it has is handed in again only when it is not on the list.
   */
  async goOn(): Promise<void> {
    for (let look = 0; look < 4; look++) {
      const now = await this.list();
      if (!now) return;
      const left = this.bills.filter((b) => { const s = now.get(b.no); return !s || (s.status !== "paid" && s.status !== "blocked" && b.sign && !(b.approved && b.why)); });
      if (!left.length) return;
      for (const b of left) {
        const s = now.get(b.no);
        if (!s) { b.why = null; await this.handIn(b); if (b.id === null) continue; } else b.id = s.id;
        const p = s?.proposal?.status === "PENDING_APPROVAL" ? s.proposal : null;
        if (s?.proposal && (s.proposal.status === "APPROVED" || s.proposal.status === "EXECUTING")) continue;
        if (p) b.proposal = p; else if ((await this.propose(b)).status !== 200) continue;
        if (b.sign) await this.approve(b);
      }
    }
  }
  /** Every bill as the server's own list has it, by its number. */
  async list(): Promise<Map<string, { id: string; status: string; words: string; proposal: Proposal | null; n: number }> | null> {
    const r = await this.ask("GET", "/v1/engine/invoices");
    if (r.status !== 200) return null;
    const out = new Map<string, { id: string; status: string; words: string; proposal: Proposal | null; n: number }>();
    for (const i of r.json.items as { id: string; invoice_no: string; status: string; status_words: string; proposal: Proposal | null }[]) out.set(i.invoice_no, { id: i.id, status: i.status, words: i.status_words, proposal: i.proposal, n: (out.get(i.invoice_no)?.n ?? 0) + 1 });
    return out;
  }
}
/** Why it did not go out, in the server's own words; null when it did, or when there was no answer at all. "Internal error" is no reason. */
function said(r: Answer): string | null {
  const settled = r.json.settled as { error?: string | null } | null | undefined;
  if (r.status === 0 || (settled && !settled.error)) return null;
  const words = String(settled?.error ?? r.json.error ?? (r.json.cooldown_until ? `${CAN_BE_CANCELLED} ${String(r.json.cooldown_until)}` : r.json.message) ?? "").slice(0, 300);
  return words && !words.startsWith("internal error") ? words : null;
}
