// What became of a mail Purser sent (cloud/src/mailEvents.ts, 28 Dec 2026): Cloudflare's events on the queue, told to the
// website's desk, which sends a stopped confirmation once more as plain words. Refusals first.
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { takeMailEvents } from "../cloud/src/mailEvents.js";
import type { PilotInboxPort } from "../cloud/src/pilotAsks.js";
import { PILOT_REQUEST_PATH } from "../src/business/pilotRequest.js";
import { CONFIRM_TRIES, PilotDesk } from "../worker/src/pilotDesk.js";
import { pilotPassMail } from "../worker/src/pilotPassMail.js";
import { askDesk } from "../worker/src/pilotInbox.js";
import { sqlOver } from "./support/trySign.js";

const SITE = "https://kit11.example.workers.dev", KEY = "k".repeat(40);
let desk: PilotDesk, port: PilotInboxPort, sent: { to: string; pass: boolean }[], now: Date, ref: string;
beforeEach(async () => {
  sent = []; now = new Date("2026-12-28T08:00:00Z");
  desk = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "relay", inboxKey: KEY, log: () => {}, now: () => now, confirm: async (to, _r, _d, pass) => { sent.push({ to, pass: !!pass }); return { channel: "email", ok: true, status: 200, error: null }; } });
  port = { ask: (a) => askDesk((r) => desk.fetch(r), KEY, a) };
  const r = await desk.fetch(new Request(`${SITE}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: SITE, "cf-connecting-ip": "198.51.100.7" }, body: JSON.stringify({ name: "Ada Jansen", email: "ada@northwind.example" }) }));
  ref = ((await r.json()) as { reference: string }).reference;
});
const event = (status: string, x: object = {}, at = new Date(now.getTime() + 2_000)) => ({ type: `cf.email.sending.message.${status}`, source: { type: "email.sending", domain: "purseragent.com" }, payload: { messageId: "m1", sender: "pilot@purseragent.com", recipient: "ada@northwind.example", subject: `Your Purser pilot request ${ref}`, delivery: { status }, ...x }, metadata: { eventTimestamp: at.toISOString() } });
const message = (body: unknown, attempts = 1) => ({ body, attempts, ack: vi.fn(), retry: vi.fn() });
const give = async (body: unknown, p: PilotInboxPort | undefined = port, attempts = 1) => { const m = message(body, attempts); return { rest: await takeMailEvents(p, [m]), m }; };
const row = async () => ((await port.ask({ op: "list" })).body as { requests: { confirmation: Record<string, unknown> }[] }).requests[0]!.confirmation;

describe("events that tell nothing, or not to this desk", () => {
  it("an ordinary message on the queue goes on to the inbox, untouched", async () => {
    for (const b of [{ tenant_id: "t_1", mail_id: "m" }, null, "x", { type: "cf.r2.object" }]) { const { rest, m } = await give(b); expect(rest).toEqual([m]); expect(m.ack).not.toHaveBeenCalled(); }
  });
  it("one that cannot be read, of another sender, or without a reference changes nothing and is done with", async () => {
    const e = event("rejected", { rejection: { reason: "spam" } });
    for (const b of [{ type: e.type }, { ...e, payload: { ...e.payload, delivery: { status: "exploded" } } }, { ...e, metadata: { eventTimestamp: "soon" } }, { ...e, payload: { ...e.payload, sender: "notices@purseragent.com" } }, { ...e, payload: { ...e.payload, subject: "Hello" } }, { ...e, payload: { ...e.payload, subject: "PR-ABCDEFGHJK" } }]) {
      const { rest, m } = await give(b); expect(rest).toEqual([]); expect(m.ack).toHaveBeenCalledOnce(); expect(m.retry).not.toHaveBeenCalled();
    }
    expect(sent).toHaveLength(1); expect(await row()).not.toHaveProperty("outcome");
  });
  it("the owner's own notice names the same reference: what becomes of it says nothing about the visitor's mail", async () => {
    for (const [st, x] of [["delivered", {}], ["rejected", { rejection: { reason: "spam" } }]] as const) { const e = event(st, x); await give({ ...e, payload: { ...e.payload, subject: `New pilot request ${ref}` } }); }
    expect(sent).toHaveLength(1); expect(await row()).not.toHaveProperty("outcome");
  });
  it("an address on the block list is not tried again, and an older event does not undo a later one", async () => {
    const late = event("deferred", {}, new Date(now.getTime() + 1_000));
    await give(event("rejected", { rejection: { reason: "suppressed" }, failure: null })); expect(sent).toHaveLength(1);
    await give(late); expect(await row()).toMatchObject({ outcome: "rejected", why: "suppressed" });
  });
  it("one from before the last sending is about an older mail", async () => {
    await give(event("rejected", { rejection: { reason: "spam" } }, new Date(now.getTime() - 60_000)));
    expect(sent).toHaveLength(1); expect(await row()).not.toHaveProperty("outcome");
  });
  it("an address that does not exist is not written to again, and nobody is written to more than the limit", async () => {
    await give(event("bounced", { delivery: { status: "bounced", smtpStatusCode: "550", smtpEnhancedStatusCode: "5.1.1", smtpResponse: "550 5.1.1 ada@northwind.example unknown" } }));
    expect(sent).toHaveLength(1); expect(await row()).toMatchObject({ outcome: "bounced", why: "550 5.1.1" });
    for (let i = 0; i < 12; i++) { now = new Date(now.getTime() + 60_000); await give(event("rejected", { rejection: { reason: "spam" } })); }
    expect(sent.length).toBeLessThanOrEqual(CONFIRM_TRIES); expect(sent).toHaveLength(2);
  });
  it("the other server's sentence and the address are kept nowhere", async () => {
    await give(event("bounced", { delivery: { status: "bounced", smtpStatusCode: "550 go to evil.example", smtpEnhancedStatusCode: "5.1.1", smtpResponse: "550 5.1.1 <script>" } }));
    expect(await row()).toMatchObject({ why: "5.1.1" }); expect(JSON.stringify(await row())).not.toMatch(/evil|script|northwind/);
  });
});

describe("what it is for", () => {
  it("stopped as spam: once more by itself, as plain words, to the same address; then it arrives", async () => {
    await give(event("rejected", { rejection: { reason: "spam", party: "message", detail: "x" } }));
    expect(sent).toEqual([{ to: "ada@northwind.example", pass: true }, { to: "ada@northwind.example", pass: false }]);
    expect(await row()).toMatchObject({ sent: true, plain: true }); expect(await row()).not.toHaveProperty("outcome");
    await give(event("delivered", { delivery: { status: "delivered", smtpStatusCode: "250", smtpEnhancedStatusCode: "2.0.0" } }));
    expect(await row()).toMatchObject({ outcome: "delivered", why: "250 2.0.0" }); expect(sent).toHaveLength(2);
  });
  it("the owner's own second sending is plain words too", async () => {
    await port.ask({ op: "confirm", reference: ref }); expect(sent.at(-1)).toEqual({ to: "ada@northwind.example", pass: false });
  });
  it("the desk away: again later, a few times, then let go", async () => {
    const away: PilotInboxPort = { ask: async () => { throw new Error("away"); } }, e = event("delivered");
    const a = await give(e, away); expect(a.m.retry).toHaveBeenCalledOnce(); expect(a.m.ack).not.toHaveBeenCalled();
    const b = await give(e, away, 5); expect(b.m.ack).toHaveBeenCalledOnce();
    expect((await give(e, undefined)).m.ack).toHaveBeenCalledOnce();
  });
  it("the mail hides no words, which a spam filter counts against it", () => {
    expect(pilotPassMail({ reference: "PR-ABCDEFGHJK", at: now, days: 3, name: "Ada" })).not.toMatch(/display:\s*none|max-height:\s*0/);
  });
});
