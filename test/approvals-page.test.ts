import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { createProposal } from "../src/policy/approvals.js";
import { approvalsApp } from "../src/servers/approvals.js";
import { openEnrolment, recordPasskey } from "../src/passkey/ledger.js";

const TX = "0x" + "ab".repeat(32);
const farFuture = "2099-01-01T00:00:00Z";

function mkTerms(over: Record<string, unknown> = {}): Terms {
  return { schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: "P-0001", expires_at: farFuture, total: "0.60", ...over } as Terms;
}

const servers: { close: () => void }[] = [];
afterEach(() => { while (servers.length) servers.pop()!.close(); });

async function setup(terms: Terms = mkTerms(), explanation?: string) {
  const db = openDb(":memory:");
  createProposal(db, { terms, createdBy: "support", explanation });
  const server = approvalsApp(db, { approver: "max" }).listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", () => r()));
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  /** The form token of a fresh render of the page, as a browser would submit it. */
  const token = async () => /<meta name="csrf" content="([^"]+)">/.exec(await (await fetch(base + "/")).text())?.[1] ?? "";
  /** A raw POST (fetch cannot set Origin freely): our own origin and a fresh token unless the test says otherwise. */
  const raw = async (id: string, form: Record<string, string>, headers: Record<string, string | undefined> = { origin: base }) => {
    const { request } = await import("node:http");
    const body = new URLSearchParams(form).toString();
    return new Promise<{ status: number; text: () => Promise<string>; headers: { get: (k: string) => string | null } }>((resolve, reject) => {
      const h: Record<string, string> = { "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)) };
      for (const [k, v] of Object.entries(headers)) if (v !== undefined) h[k] = v;
      const req = request(`${base}/proposals/${id}/decision`, { method: "POST", headers: h }, (r) => {
        let text = "";
        r.setEncoding("utf8").on("data", (c: string) => (text += c)).on("end", () => resolve({
          status: r.statusCode ?? 0, text: async () => text, headers: { get: (k: string) => (r.headers[k.toLowerCase()] as string | undefined) ?? null },
        }));
      });
      req.on("error", reject);
      req.end(body);
    });
  };
  const post = async (id: string, form: Record<string, string>) => raw(id, { csrf: await token(), ...form });
  const status = () => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(terms.proposal_id) as { status: string }).status;
  return { db, base, post, raw, token, status, hash: termsHash(terms) };
}

describe("approvals page", () => {
  it("shows the full hash, every term, nested values, the advisory label and tx links", async () => {
    const terms = mkTerms({ payee: { name: "Acme", refs: ["r1", TX] }, items: [{ sku: "a", amount: "0.30" }] });
    const { base, hash } = await setup(terms, "Looks routine.");
    const html = await (await fetch(base + "/")).text();
    expect(html).toContain(hash.slice(0, 8));
    expect(html).toContain(hash.slice(8));
    for (const s of ["refund_batch", "0.60", "Acme", "r1", "sku", "0.30", "PENDING_APPROVAL"]) expect(html).toContain(s);
    expect(html).toContain("Advisory review by Claude (not used for any amount)");
    expect(html).toContain("Looks routine.");
    expect(html).toContain(`href="https://testnet.metalntwx.com/tx/${TX}"`);
    expect(html).not.toContain("Terms changed");
  });

  it("warns when the stored terms no longer match the recorded hash", async () => {
    const { db, base } = await setup();
    db.prepare("UPDATE proposals SET terms_json = ?").run(JSON.stringify(mkTerms({ total: "6.00" })));
    expect(await (await fetch(base + "/")).text()).toContain("Terms changed");
  });

  it("refuses a wrong prefix and leaves the proposal pending", async () => {
    const { base, post, status } = await setup();
    const res = await post("P-0001", { prefix: "00000000", decision: "reject" });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("typed prefix does not match");
    expect(status()).toBe("PENDING_APPROVAL");
    expect(await (await fetch(base + "/")).text()).toContain('name="prefix"');
  });

  it("never approves: the right prefix, with no passkey enrolled, decides nothing and points to the passkey", async () => {
    const { db, base, post, status, hash } = await setup();
    const res = await post("P-0001", { prefix: hash.slice(0, 8), decision: "approve" });
    expect(res.status).toBe(403);
    expect(await res.text()).toContain("This page only rejects; nothing was decided. Only a passkey approves (Face ID)");
    expect(status()).toBe("PENDING_APPROVAL");
    expect(db.prepare("SELECT COUNT(*) AS n FROM approvals").get()).toEqual({ n: 0 });
    const html = await (await fetch(base + "/")).text();
    expect(html).not.toContain('value="approve"');
    expect(html).toContain('value="reject"');
    expect(html).toContain("npm run passkey");
  });

  it("shows who is paid, how much and on which account right above the form that rejects", async () => {
    const { base } = await setup(mkTerms({ kind: "invoice_payment", beneficiary_name: "Acme <GmbH>", amount: "12.50", currency: "EUR", iban_last4: "3000" }));
    const html = await (await fetch(base + "/")).text();
    const row = "<tr><td>Acme &lt;GmbH&gt;</td><td>EUR 12.50</td><td>…3000</td></tr>";
    expect(html.indexOf(row)).toBeGreaterThan(0);
    expect(html.indexOf(row)).toBeLessThan(html.indexOf("<form"));
  });

  it("records a rejection, once", async () => {
    const { db, post, status, hash } = await setup();
    expect((await post("P-0001", { prefix: hash.slice(0, 8), decision: "reject" })).status).toBe(303);
    expect(status()).toBe("REJECTED");
    expect(db.prepare("SELECT decision, approver, method FROM approvals").get()).toEqual({ decision: "REJECTED", approver: "max", method: "web" });
    expect((await post("P-0001", { prefix: hash.slice(0, 8), decision: "reject" })).status).toBe(409);
  });

  it("answers 409 for an expired proposal and 404 for an unknown one", async () => {
    const { post, status, hash } = await setup(mkTerms({ expires_at: "2020-01-01T00:00:00Z" }));
    expect((await post("P-0001", { prefix: hash.slice(0, 8), decision: "reject" })).status).toBe(409);
    expect(status()).toBe("EXPIRED");
    expect((await post("P-9999", { prefix: hash.slice(0, 8), decision: "reject" })).status).toBe(404);
  });

  it("rejects a bad decision value", async () => {
    const { post, status, hash } = await setup();
    expect((await post("P-0001", { prefix: hash.slice(0, 8), decision: "maybe" })).status).toBe(400);
    expect(status()).toBe("PENDING_APPROVAL");
  });

  it("escapes HTML in term values and keys", async () => {
    const evil = `<script>alert(1)</script>`;
    const { base } = await setup(mkTerms({ memo: evil, [`<b>k</b>`]: "v" }), `<img src=x onerror=alert(1)>`);
    const html = await (await fetch(base + "/")).text();
    expect(html).not.toContain(evil);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;b&gt;k&lt;/b&gt;");
    expect(html).not.toContain("<img src=x");
  });

  it("refuses a post without our own Origin: missing, null (sandboxed frame, data: URL) or another site (H2)", async () => {
    const { raw, token, status, hash } = await setup();
    for (const origin of [undefined, "null", "https://evil.example", "http://127.0.0.1:1"]) {
      const res = await raw("P-0001", { csrf: await token(), prefix: hash.slice(0, 8), decision: "approve" }, { origin });
      expect(res.status).toBe(403);
      expect(await res.text()).toContain("forbidden origin");
    }
    expect(status()).toBe("PENDING_APPROVAL");
  });

  it("refuses a post without a fresh form token from this page, and uses each token once (H2)", async () => {
    const { base, raw, token, status, hash } = await setup();
    for (const csrf of [undefined, "", "0".repeat(64)]) {
      const res = await raw("P-0001", { ...(csrf === undefined ? {} : { csrf }), prefix: hash.slice(0, 8), decision: "reject" }, { origin: base });
      expect(res.status).toBe(403);
      expect(await res.text()).toContain("form expired");
    }
    const t = await token();
    expect((await raw("P-0001", { csrf: t, prefix: "00000000", decision: "reject" }, { origin: base })).status).toBe(400);
    expect((await raw("P-0001", { csrf: t, prefix: hash.slice(0, 8), decision: "reject" }, { origin: base })).status).toBe(403);
    expect(status()).toBe("PENDING_APPROVAL");
  });

  it("cannot approve once a passkey is enrolled, only reject (H1)", async () => {
    const { db, post, status, hash } = await setup();
    const { window } = openEnrolment(db, { rpId: "r.example", origin: "https://r.example" });
    recordPasskey(db, { window, credentialId: "cred-1", publicKey: "pk", counter: 0, transports: null, aaguid: null, registrationJson: "{}", label: "max" });
    const res = await post("P-0001", { prefix: hash.slice(0, 8), decision: "approve" });
    expect(res.status).toBe(403);
    expect(await res.text()).toContain("only rejects");
    expect((await post("P-0001", { prefix: hash.slice(0, 8), decision: "reject" })).status).toBe(303);
    expect(status()).toBe("REJECTED");
  });

  it("refuses a non-loopback Host header", async () => {
    const { base } = await setup();
    // fetch forbids overriding Host, so use the raw http client.
    const { request } = await import("node:http");
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(base + "/", { headers: { host: "evil.example" } }, (r) => { r.resume(); resolve(r.statusCode ?? 0); });
      req.on("error", reject);
      req.end();
    });
    expect(status).toBe(403);
  });
});
