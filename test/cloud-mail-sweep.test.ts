// Refused e-mail is deleted 30 days after it came in (cloud/src/mailSweep.ts), and nothing else is. No network.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { receiveEmail } from "../cloud/src/mail.js";
import { sweepRefusedMail } from "../cloud/src/mailSweep.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

describe("refused e-mail", () => {
  let c: TestCloud;
  beforeEach(() => { c = testCloud(); });
  afterEach(() => c.close());

  const at = new Date("2026-11-02T09:00:00.000Z"), later = (days: number, ms = 0) => new Date(at.getTime() + days * 86_400_000 + ms);
  const bytes = (n: string) => new TextEncoder().encode(`From: a@supplier.example\r\nSubject: ${n}\r\n\r\nhello ${n}`);
  /** One message to a company, then marked. */
  async function mail(t: { id: string; slug: string }, n: string, status: "queued" | "done" | "refused"): Promise<string> {
    const r = await receiveEmail(c.env.sql, c.env.blobs, { to: `${t.slug}@in.purser.example`, from: "a@supplier.example", raw: bytes(n), rawSize: bytes(n).length, setReject: () => undefined }, { domain: "in.purser.example", now: at });
    expect(r).toMatchObject({ queued: true });
    const id = (r as { id: string }).id;
    await c.env.sql.run("UPDATE inbound_mail SET status = ? WHERE tenant_id = ? AND id = ?", [status, t.id, id]);
    return id;
  }
  const company = async (slug: string) => ({ slug, id: (await c.tenant(slug)).id });
  const kept = async (t: { id: string }) => [(await c.env.sql.all("SELECT id FROM inbound_mail WHERE tenant_id = ?", [t.id])).length, (await c.env.blobs.list(`t/${t.id}/mail/`)).length];

  it("goes after 30 days, message and row; what waits or brought an invoice stays, however old", async () => {
    const t = await company("northwind"), gone = await mail(t, "junk", "refused");
    await mail(t, "waits", "queued"); await mail(t, "filed", "done");
    expect(await sweepRefusedMail(c.env.sql, c.env.blobs, later(30))).toEqual({ deleted: 0, more: false });
    expect(await kept(t)).toEqual([3, 3]);
    expect(await sweepRefusedMail(c.env.sql, c.env.blobs, later(30, 1))).toEqual({ deleted: 1, more: false });
    expect(await kept(t)).toEqual([2, 2]);
    expect(await c.env.sql.first("SELECT 1 FROM inbound_mail WHERE id = ?", [gone])).toBeNull();
    expect(await sweepRefusedMail(c.env.sql, c.env.blobs, later(900))).toEqual({ deleted: 0, more: false });
  });

  it("stays while its company is under a legal hold, or has left and waits for its purge day", async () => {
    const held = await company("northwind"), left = await company("southwind"), open = await company("eastwind");
    for (const t of [held, left, open]) await mail(t, "junk", "refused");
    await c.env.sql.run("INSERT INTO legal_holds (tenant_id, reason, set_by, set_at) VALUES (?, 'a dispute', 'platform:x', ?)", [held.id, at.toISOString()]);
    await c.env.sql.run("UPDATE tenants SET closed_at = ? WHERE id = ?", [at.toISOString(), left.id]);
    expect(await sweepRefusedMail(c.env.sql, c.env.blobs, later(60))).toEqual({ deleted: 1, more: false });
    expect([await kept(held), await kept(left), await kept(open)]).toEqual([[1, 1], [1, 1], [0, 0]]);
  });

  it("a run that stopped between the message and its row is taken up again, and a full run says there is more", async () => {
    const t = await company("northwind");
    for (const n of ["a", "b", "c"]) await mail(t, n, "refused");
    const broken = { ...c.env.sql, all: c.env.sql.all.bind(c.env.sql), first: c.env.sql.first.bind(c.env.sql), run: async () => { throw new Error("stopped"); } } as typeof c.env.sql;
    await expect(sweepRefusedMail(broken, c.env.blobs, later(31))).rejects.toThrow("stopped");
    expect(await kept(t)).toEqual([3, 2]);
    expect(await sweepRefusedMail(c.env.sql, c.env.blobs, later(31), 2)).toEqual({ deleted: 2, more: true });
    expect(await sweepRefusedMail(c.env.sql, c.env.blobs, later(31), 2)).toEqual({ deleted: 1, more: false });
    expect(await kept(t)).toEqual([0, 0]);
  });
});
