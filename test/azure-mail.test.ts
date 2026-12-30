// Invoices by mail on Azure (cloud/node-host/azure/mail*.ts): a file in the drop reaches the Worker's email() only when
// Defender found no threat in that very version, once, and as mail nobody vouches for; and a Service Bus queue gives the
// Worker's queue() its messages as Cloudflare does. Azure is a stand-in (./support/fakeAzureMail.ts); no network. What the
// real services answer is not shown here.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { serviceBusQueue, type Bus } from "../cloud/node-host/azure/mailBus.js";
import { consumer, LOCK_MS, MAX_RETRIES } from "../cloud/node-host/azure/mailConsumer.js";
import { MAX_DROPPED_BYTES, mailDrop, NOBODY_CHECKED, readScanResult, type CleanNotes, type CleanVersion } from "../cloud/node-host/azure/mailDrop.js";
import { azureMail, mailTokens, QUEUES, readMailSettings, type MailHandlers } from "../cloud/node-host/azure/mail.js";
import type { TokenSource } from "../cloud/node-host/managedIdentity.js";
import { SettingsRefusedHere } from "../cloud/node-host/settings.js";
import type { QueuedMessage } from "../cloud/src/edge/inbox.js";
import { MAX_MAIL_BYTES, type InboundEmail } from "../cloud/src/mail.js";
import { envelopeShown, senderAuthOf } from "../cloud/src/mailAuth.js";
import type { Bindings } from "../cloud/src/worker.js";
import { FakeAzureMail } from "./support/fakeAzureMail.js";
import { cloudWranglerConfig } from "./support/wranglerConfig.js";

const T0 = Date.parse("2026-12-29T20:00:00Z");
const DOMAIN = "mail.invalid";
const token = (what: "storage" | "bus"): TokenSource & { forgot: number } => ({ forgot: 0, get: async () => `token-for-${what}`, forget() { this.forgot++; } });
const EML = "From: Billing <billing@supplier.example>\r\nTo: northwind@mail.invalid\r\nSubject: Invoice 7\r\n\r\nhello\r\n";

let az: FakeAzureMail, said: { event: string; level: string }[] = [];
beforeEach(() => {
  az = new FakeAzureMail(T0);
  said = [];
  for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((line: string) => { said.push(JSON.parse(line) as (typeof said)[number]); });
});
afterEach(() => { vi.restoreAllMocks(); });
const events = () => said.map((s) => `${s.level} ${s.event}`);
const bus = (queue: string): Bus => serviceBusQueue({ host: az.host, queue, dead: "mail-dead", token: token("bus"), fetch: az.fetch, now: () => az.now });

/** Defender's words on the files that wait, as the server keeps them in its database. */
const notes = (kept = new Map<string, CleanVersion>()): CleanNotes & { kept: Map<string, CleanVersion> } => ({ kept, add: async (v) => { kept.set(`${v.file} ${v.etag}`, v); }, of: async (f, e) => kept.get(`${f} ${e}`) ?? null, remove: async (f, e) => { kept.delete(`${f} ${e}`); } });

/** The drop with a Worker's email() that keeps what it is given. */
function dropRig(email?: (m: InboundEmail) => Promise<void>, known: (company: string, sha256: string) => Promise<string | null> = async () => null) {
  const got: { from: string; to: string; text: string; size: number }[] = [];
  const clean = notes(), drop = mailDrop({ container: az.container, domain: DOMAIN, token: token("storage"), fetch: az.fetch, now: () => az.now, known, clean,
    email: email ?? (async (m) => { got.push({ from: m.from, to: m.to, text: Buffer.from(m.raw as Uint8Array).toString("latin1"), size: m.rawSize }); }) });
  const scans = consumer({ bus: bus("mail-scans"), read: readScanResult, handle: (m) => drop.take(m), steady: () => az.now });
  return { got, drop, scans, clean: clean.kept };
}

describe("a mail in the drop", () => {
  it("scanned and clean: handed to email() once, to its company, and then it is gone from the drop", async () => {
    const { got, scans } = dropRig();
    az.drop("northwind/a-1.eml", EML);
    expect(await scans.one()).toBe(true);
    expect(got).toEqual([{ from: "", to: "northwind@mail.invalid", text: NOBODY_CHECKED + EML, size: NOBODY_CHECKED.length + EML.length }]);
    expect([az.blobs.size, az.waiting("mail-scans"), events()]).toEqual([0, 0, ["info mail_drop_taken"]]);
    // The version that was scanned is what is read, and what is deleted.
    expect(az.asked.filter((a) => a.url.endsWith("a-1.eml")).map((a) => [a.method, a.headers["if-match"]])).toEqual([["GET", '"0x8DD000000000001"'], ["DELETE", '"0x8DD000000000001"']]);
    // Defender's message a second time (Event Grid gives each at least once): there is nothing left to hand on.
    const again = az.drop("northwind/b.eml", EML);
    az.scan("northwind/b.eml", "No threats found");
    expect(again.tags).not.toEqual({});
    while (await scans.one());
    expect(got).toHaveLength(2);
    expect(az.waiting("mail-dead")).toBe(0);
  });

  it.each([["Malicious", "mail_drop_infected"], ["Not Scanned", "mail_drop_not_scanned"], ["Error", "mail_drop_not_scanned"], ["", "mail_drop_not_scanned"], ["No threats found (partly)", "mail_drop_not_scanned"]])("with the verdict '%s' it is never read, stays where it is, and is said", async (verdict, event) => {
    const { got, scans } = dropRig();
    az.drop("northwind/a.eml", EML, verdict);
    await scans.one();
    expect([got, az.reads(), az.blobs.size, az.waiting("mail-scans"), events()]).toEqual([[], 0, 1, 0, [`error ${event}`]]);
  });

  it("the message says clean and the tag does not: not read. A message only asks", async () => {
    const { got, scans } = dropRig();
    for (const [i, tag] of ["Malicious", "Not Scanned", "Error"].entries()) { az.tagOf = () => tag; az.drop(`northwind/a${i}.eml`, EML); }
    while (await scans.one());
    expect([got, az.reads(), az.blobs.size]).toEqual([[], 0, 3]);
    expect(events()).toEqual(Array(3).fill("error mail_drop_verdicts_differ"));
  });

  it("two verdict tags, a verdict inside another tag's name, or tags that cannot be read: not read", async () => {
    const { got, scans } = dropRig(), b = az.drop("northwind/a.eml", EML);
    b.tags["malware scanning scan result"] = "No threats found";
    await scans.one();
    const c = az.drop("northwind/b.eml", EML);
    c.tags = { "a<Tag><Key>Malware Scanning scan result": "No threats found" };
    await scans.one();
    expect([got, az.reads(), events()]).toEqual([[], 0, ["error mail_drop_verdicts_differ", "warn mail_drop_no_tag_yet"]]);
    const broken = "<Tags><TagSet><Tag><Key>Malware Scanning scan result</Key><Value>No threats found</Value></Tag><Tag><Key>Malware Scanning scan result</Key><Value>Mali<b>cious</b></Value></Tag></TagSet></Tags>", acts: string[] = [];
    const odd = mailDrop({ container: az.container, domain: DOMAIN, token: token("storage"), known: async () => null, clean: notes(), email: async () => { throw new Error("handed on"); }, fetch: async (u, i) => (u.includes("comp=tags") ? new Response(broken) : az.fetch(u, i)) });
    await odd.take({ body: az.result("northwind/b.eml", c, "No threats found"), attempts: 1, ack: () => { acts.push("ack"); }, retry: () => { acts.push("retry"); } });
    expect([acts, az.reads(), events().at(-1)]).toEqual([["ack"], 0, "error mail_drop_verdicts_differ"]);
  });

  it("the tag is not there yet: asked again after a minute, with either spelling of its key; never there: onto the dead queue, unread", async () => {
    const { got, scans } = dropRig();
    az.tagOf = () => null;
    const b = az.drop("northwind/a.eml", EML);
    await scans.one();
    expect([got.length, az.waiting("mail-scans"), await scans.one()]).toEqual([0, 1, false]);
    az.now += 61_000;
    b.tags = { "Malware scanning scan result": "No threats found" };
    expect(await scans.one()).toBe(true);
    expect(got).toHaveLength(1);

    az.drop("northwind/b.eml", EML);
    for (let i = 0; i < 20; i++) { await scans.one(); az.now += 61_000; }
    expect([got.length, az.reads(), az.waiting("mail-scans"), az.waiting("mail-dead"), az.blobs.size]).toEqual([1, 1, 0, 1, 1]);
    expect(said.filter((s) => s.event === "mail_drop_no_tag_yet")).toHaveLength(1 + MAX_RETRIES + 1);
    expect(events().at(-1)).toBe("error azure_message_dead");
  });

  it("changed after the scan, or between the tag and the read: the new version is not read as the old one", async () => {
    const { got, scans } = dropRig();
    az.drop("northwind/a.eml", EML);
    // The attacker's second upload, before its own scan; and one that brings a clean verdict's tag along.
    az.drop("northwind/a.eml", "Subject: other\r\n\r\nharmful", null).tags = { "Malware Scanning scan result": "No threats found" };
    await scans.one();
    expect([got, az.blobs.size, events()]).toEqual([[], 1, ["error mail_drop_changed"]]);
    az.drop("northwind/b.eml", EML);
    az.before.push({ method: "GET", at: /b\.eml$/, run: () => { az.drop("northwind/b.eml", "Subject: x\r\n\r\nharmful", null); } });
    await scans.one();
    expect([got, events().at(-1)]).toEqual([[], "error mail_drop_changed"]);
    // An answer that names another version than the one asked for is not believed either.
    az.drop("northwind/c.eml", EML);
    const real = az.fetch;
    const odd = mailDrop({ container: az.container, domain: DOMAIN, token: token("storage"), known: async () => null, clean: notes(), email: async () => { throw new Error("handed on"); }, fetch: async (u, i) => { const r = await real(u, i); return u.endsWith("c.eml") ? new Response(r.body, { headers: { etag: '"0x9"' } }) : r; } });
    const acts: string[] = [], c = az.blobs.get("northwind/c.eml")!;
    await odd.take({ body: az.result("northwind/c.eml", c, "No threats found"), attempts: 1, ack: () => { acts.push("ack"); }, retry: () => { acts.push("retry"); } });
    expect([acts, events().at(-1)]).toEqual([["ack"], "error mail_drop_changed"]);
  });

  it("held to the SHA-256 Defender scanned, where it says one", async () => {
    const { got, scans } = dropRig();
    az.drop("northwind/a.eml", EML, "No threats found", { scanResultDetails: { sha256: "ab".repeat(32) } });
    await scans.one();
    expect([got, events()]).toEqual([[], ["error mail_drop_changed"]]);
    az.drop("northwind/b.eml", EML, "No threats found", { scanResultDetails: null });
    await scans.one();
    expect(got).toHaveLength(1);
  });

  it("a file outside the drop, or whose name is no company's address, is not even asked about", async () => {
    const { got, scans } = dropRig();
    for (const n of ["a.eml", "northwind/a.pdf", "northwind/x/a.eml", "Northwind/a.eml", "northwind+asks/a.eml", "north@wind/a.eml", "northwind/../beta/a.eml", "northwind/a%2e.eml", "northwind/a b.eml", "-x/a.eml"]) az.drop(n, EML);
    az.put("mail-scans", JSON.stringify(az.result("northwind/a.eml", { bytes: new Uint8Array(), etag: "0x1", written: 0, tags: {} }, "No threats found", { blobUri: "https://otheraccount.blob.core.windows.net/mail-drop/northwind/a.eml" })), {});
    while (await scans.one());
    expect([got, az.asked.filter((a) => a.url.startsWith(az.container)).length]).toEqual([[], 0]);
    expect(events()).toEqual(Array(11).fill("error mail_drop_no_company"));
    // A name can be a person's: the log has the start of its hash.
    expect(JSON.stringify(said)).not.toMatch(/north@wind|a\.eml/);
  });

  it("larger than the Worker takes: not held in memory, said", async () => {
    const { got, scans } = dropRig();
    expect(MAX_DROPPED_BYTES).toBe(MAX_MAIL_BYTES);
    az.drop("northwind/a.eml", new Uint8Array(MAX_DROPPED_BYTES - NOBODY_CHECKED.length + 1));
    az.drop("northwind/b.eml", new Uint8Array(MAX_DROPPED_BYTES - NOBODY_CHECKED.length));
    while (await scans.one());
    expect([got.map((g) => g.size), events()]).toEqual([[MAX_MAIL_BYTES], ["error mail_drop_too_large", "info mail_drop_taken"]]);
    // One that says its length is let go before a byte of it is read; one that does not is cut off just past the limit.
    for (const length of [String(MAX_DROPPED_BYTES + 1), null]) {
      const c = az.drop("northwind/c.eml", EML, null), part = new Uint8Array(1024 * 1024);
      c.tags = { "Malware Scanning scan result": "No threats found" };
      let parts = 0;
      const endless = () => new ReadableStream<Uint8Array>({ pull: (s) => { if (++parts > 100) s.error(new Error("read on")); else s.enqueue(part); } }, { highWaterMark: 0 });
      const odd = mailDrop({ container: az.container, domain: DOMAIN, token: token("storage"), known: async () => null, clean: notes(), email: async () => { throw new Error("handed on"); }, fetch: async (u, i) => (u.endsWith("c.eml") ? new Response(endless(), { headers: { etag: `"${c.etag}"`, ...(length ? { "content-length": length } : {}) } }) : az.fetch(u, i)) });
      await odd.take({ body: az.result("northwind/c.eml", c, "No threats found"), attempts: 1, ack: () => undefined, retry: () => { throw new Error("again"); } });
      expect([parts, events().at(-1)]).toEqual([length ? 0 : 25, "error mail_drop_too_large"]);
    }
  });

  it("a mail the company has already is not said to be new; one that was refused stays, and is said as an error", async () => {
    const asked: string[][] = [];
    let was: string | null = "queued";
    const { got, scans } = dropRig(undefined, async (...a) => { asked.push(a); if (was === "away") throw new Error("the database is away"); return was; });
    for (const s of ["queued", "done"]) { was = s; az.drop(`northwind/${s}.eml`, EML); await scans.one(); }
    expect([got.length, az.blobs.size, events()]).toEqual([2, 0, ["info mail_drop_had_already", "info mail_drop_had_already"]]);
    // Asked by what email() is given, which is what the Worker keeps it under.
    expect(asked[0]).toEqual(["northwind", createHash("sha256").update(NOBODY_CHECKED + EML).digest("hex")]);
    was = "refused";
    az.drop("northwind/again.eml", EML);
    await scans.one();
    expect([got.length, [...az.blobs.keys()], az.waiting("mail-scans"), events().at(-1)]).toEqual([2, ["northwind/again.eml"], 0, "error mail_drop_refused_before"]);
    // Not known: nothing is taken or deleted, and it comes again.
    was = "away";
    az.drop("northwind/b.eml", EML);
    await scans.one();
    expect([got.length, az.blobs.size, az.waiting("mail-scans")]).toEqual([2, 2, 1]);
  });

  it("refused by the Worker: it stays in the drop, and the reason is said", async () => {
    const { scans } = dropRig(async (m) => { m.setReject("unknown address"); });
    az.drop("nobody/a.eml", EML);
    await scans.one();
    expect([az.blobs.size, az.waiting("mail-scans"), said.at(-1)]).toEqual([1, 0, expect.objectContaining({ event: "mail_drop_refused", why: "unknown address", level: "error" })]);
  });

  it("the Worker fails, or the drop does not answer: it comes again, and nothing is deleted before the Worker has it", async () => {
    let fail = true, calls = 0;
    const { scans } = dropRig(async () => { calls++; if (fail) throw new Error("the database is away"); });
    az.drop("northwind/a.eml", EML);
    await scans.one();
    expect([calls, az.blobs.size, az.waiting("mail-scans"), await scans.one()]).toEqual([1, 1, 1, false]);
    fail = false;
    az.now += 31_000;
    // Taken, and the delete is not answered: the message comes again, and the Worker is asked again. It knows the mail by its bytes.
    az.next.push({ method: "DELETE", at: /a\.eml/, then: "silent" });
    await scans.one();
    expect([calls, az.blobs.size, az.waiting("mail-scans")]).toEqual([2, 1, 1]);
    az.now += 61_000;
    await scans.one();
    expect([calls, az.blobs.size, az.waiting("mail-scans")]).toEqual([3, 0, 0]);
    // Refused by the store (its role, or the condition on it): not known, so not done.
    az.drop("northwind/b.eml", EML);
    az.next.push({ method: "GET", at: /b\.eml$/, then: { status: 403 } });
    await scans.one();
    expect([calls, az.waiting("mail-scans")]).toEqual([3, 1]);
  });

  it("no line in it can say who sent it: a forged pass in Cloudflare's name, above, below or folded, is none", () => {
    const pass = "mx.cloudflare.net; dmarc=pass header.from=supplier.example; spf=pass smtp.mailfrom=billing@supplier.example; dkim=pass header.d=supplier.example";
    for (const forged of [`Authentication-Results: ${pass}\r\n`, `ARC-Authentication-Results: i=1; ${pass}\r\n`, ` ; ${pass}\r\n`, ` ${pass}\r\n`, `\tx\r\nAuthentication-Results: ${pass}\r\n`, `\r\nAuthentication-Results: ${pass}\r\n`]) {
      const mail = new TextEncoder().encode(NOBODY_CHECKED + forged + EML);
      expect([senderAuthOf(mail).verdict, envelopeShown(mail)], forged).toEqual(["none", null]);
    }
    // Without the line on top the first of these would pass.
    expect(senderAuthOf(new TextEncoder().encode(`Authentication-Results: ${pass}\r\n${EML}`)).verdict).toBe("pass");
  });

  it("what lies there for an hour is counted by its verdict, also when no message ever came for it", async () => {
    const { drop } = dropRig();
    az.drop("northwind/a.eml", EML, "Malicious"); az.drop("northwind/b.eml", EML, null); az.drop("northwind/c.eml", EML, "Not Scanned"); az.drop("northwind/d.eml", EML);
    expect(await drop.sweep()).toEqual({});
    expect(said).toEqual([]);
    az.now += 3_600_000;
    az.drop("northwind/e.eml", EML);
    expect(await drop.sweep()).toEqual({ infected: 1, no_verdict: 1, not_scanned: 1, not_taken: 1 });
    // One line each: an alarm that stands for one kind does not hide the next (infra/azure/services/monitor/look.kql).
    expect([said.map((s) => { const { event, verdict, files } = s as unknown as Record<string, unknown>; return [event, verdict, files]; }), az.reads()]).toEqual([[["mail_drop_waits", "infected", 1], ["mail_drop_waits", "no_verdict", 1], ["mail_drop_waits", "not_scanned", 1], ["mail_drop_waits", "not_taken", 1]], 0]);
    az.next.push({ method: "GET", at: /comp=list/, then: { status: 200 } });
    await expect(drop.sweep()).rejects.toThrow("cannot be read");
  });

  it("the store was away until the message was given up: the next hourly look takes the clean mail after all, once, by the same looks", async () => {
    const { got, drop, scans, clean } = dropRig();
    az.drop("northwind/a.eml", EML);
    for (let i = 0; i < 12; i++) { az.next.push({ method: "GET", at: /comp=tags/, then: { status: 503 } }); await scans.one(); az.now += 301_000; }
    az.next.length = 0;
    expect([got.length, az.waiting("mail-scans"), az.waiting("mail-dead"), clean.size]).toEqual([0, 0, 1, 1]);
    az.now += 3_600_000;
    expect(await drop.sweep()).toEqual({});
    expect([got.map((g) => g.to), az.blobs.size, clean.size, events().at(-1)]).toEqual([["northwind@mail.invalid"], 0, 0, "info mail_drop_taken"]);
    expect(az.asked.filter((a) => a.url.endsWith("/a.eml")).map((a) => [a.method, a.headers["if-match"]])).toEqual([["GET", '"0x8DD000000000001"'], ["DELETE", '"0x8DD000000000001"']]);
    expect(await drop.sweep()).toEqual({});
    expect(got).toHaveLength(1);
  });

  it("the hourly look hands on nothing that Defender's own message did not call clean in that very version, whatever the tag says; nor one that was refused", async () => {
    let refuse = false;
    const seen: string[] = [], { drop, scans, clean } = dropRig(async (m) => { seen.push(m.to); if (refuse) m.setReject("no such company"); });
    const waits = async (name: string) => { az.next.push({ method: "GET", at: /comp=tags/, then: { status: 503 } }); az.drop(name, EML); await scans.one(); };
    // A clean tag and no message; a version written after the one the message was about; a verdict that changed since; and one the store will not give.
    const b = az.drop("northwind/tag-only.eml", EML, null);
    b.tags = { "Malware Scanning scan result": "No threats found" };
    await waits("northwind/newer.eml");
    az.drop("northwind/newer.eml", `${EML}another`, null).tags = b.tags;
    await waits("northwind/bad-now.eml");
    az.blobs.get("northwind/bad-now.eml")!.tags = { "Malware Scanning scan result": "Malicious" };
    refuse = true;
    await scans.one();
    az.drop("nobody/refused.eml", EML);
    await scans.one();
    expect([seen, clean.size]).toEqual([["nobody@mail.invalid"], 2]);
    az.now += 3_600_000;
    expect(await drop.sweep()).toEqual({ not_taken: 3, infected: 1 });
    expect([seen.length, az.reads(), az.blobs.size]).toEqual([1, 1, 4]);
  });

  it("one that the hourly look cannot take keeps no other from its turn, stays counted, and is tried again; a stop begins no further one", async () => {
    const { got, drop, scans } = dropRig();
    for (const n of ["a", "b"]) { az.next.push({ method: "GET", at: /comp=tags/, then: { status: 503 } }); az.drop(`northwind/${n}.eml`, `${EML}${n}`); await scans.one(); }
    az.now += 3_600_000;
    az.next.push({ method: "GET", at: /a\.eml$/, then: { status: 503 } });
    expect(await drop.sweep(AbortSignal.abort())).toEqual({});
    expect(got).toHaveLength(0);
    expect(await drop.sweep()).toEqual({ not_taken: 1 });
    expect([got.length, [...az.blobs.keys()], events()]).toEqual([1, ["northwind/a.eml"], expect.arrayContaining(["warn mail_drop_not_handed_on", "error mail_drop_waits"])]);
    expect(await drop.sweep()).toEqual({});
    expect(got).toHaveLength(2);
  });

  it("asks only over https, with a token and no key, and drops a token that was refused", async () => {
    const t = token("storage"), drop = mailDrop({ container: az.container, domain: DOMAIN, token: { ...t, get: async () => "old", forget: () => { t.forgot++; } }, known: async () => null, clean: notes(), email: async () => undefined, fetch: az.fetch });
    await expect(drop.sweep()).rejects.toThrow("401");
    expect(t.forgot).toBe(1);
    for (const container of ["http://a1b.blob.core.windows.net/mail-drop", "https://evil.example/mail-drop", "https://a1b.blob.core.windows.net.evil.example/x", `${az.container}?sig=x`, `${az.container}/a`]) expect(() => mailDrop({ container, domain: DOMAIN, token: t, known: async () => null, clean: notes(), email: async () => undefined }), container).toThrow("not one container");
  });
});

describe("a Service Bus queue as the Worker's", () => {
  const JOB = { tenant_id: "t_acme01", mail_id: "m_1" };
  const queueRig = (handle: (m: QueuedMessage) => Promise<void> | void, more: { bus?: Bus; lockMs?: number; steady?: () => number } = {}) => {
    const seen: { body: unknown; attempts: number }[] = [];
    const c = consumer({ bus: bus("mail-inbox"), read: (b) => b, steady: () => az.now, ...more, handle: async (m) => { seen.push({ body: m.body, attempts: m.attempts }); await handle(m); } });
    return { c, seen };
  };
  const give = (body: unknown = JOB, id = "a") => bus("mail-inbox").send(JSON.stringify(body), { id });

  it("ack: gone. retry with a delay: again then, and counted. retry without: at once. Neither, or a throw: again", async () => {
    const say = ["later", "now", "nothing", "throw", "ack"];
    const { c, seen } = queueRig((m) => {
      const s = say.shift();
      if (s === "later") m.retry({ delaySeconds: 120 });
      if (s === "now") m.retry();
      if (s === "throw") throw new Error("away");
      // The first word counts.
      if (s === "ack") { m.ack(); m.retry(); }
    });
    await give();
    expect([await c.one(), await c.one(), az.waiting("mail-inbox")]).toEqual([true, false, 1]);
    az.now += 119_000;
    expect(await c.one()).toBe(false);
    az.now += 2_000;
    expect([await c.one(), await c.one(), await c.one()]).toEqual([true, true, false]);
    az.now += 601_000;
    expect([await c.one(), await c.one()]).toEqual([true, false]);
    az.now += 601_000;
    expect([await c.one(), await c.one()]).toEqual([true, false]);
    expect(seen).toEqual([1, 2, 3, 4, 5].map((attempts) => ({ body: JOB, attempts })));
    expect([az.waiting("mail-inbox"), az.waiting("mail-dead")]).toEqual([0, 0]);
  });

  it("tried as often as at Cloudflare, then onto the dead queue with why; that queue holds all of it", async () => {
    expect((cloudWranglerConfig() as unknown as { queues: { consumers: { max_retries: number }[] } }).queues.consumers[0]!.max_retries).toBe(MAX_RETRIES);
    const { c, seen } = queueRig((m) => { m.retry({ delaySeconds: 30 }); });
    await give();
    for (let i = 0; i < 20; i++) { await c.one(); az.now += 31_000; }
    expect(seen.map((s) => s.attempts)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(az.waiting("mail-inbox")).toBe(0);
    expect(az.queues["mail-dead"]).toEqual([expect.objectContaining({ body: JSON.stringify(JOB), headers: { "purser-why": '"not done after 9 attempts"', "purser-attempts": "9" } })]);
    expect(events().at(-1)).toBe("error azure_message_dead");
  });

  it("a message that ends the process each time is given up too, and not handed out for ever", async () => {
    const { c, seen } = queueRig((m) => { m.ack(); });
    await give();
    // Nine processes took it and died.
    for (let i = 0; i < 9; i++) { expect(await bus("mail-inbox").receive(1)).not.toBeNull(); az.now += LOCK_MS; }
    expect(await c.one()).toBe(true);
    expect([seen, az.waiting("mail-inbox"), az.waiting("mail-dead")]).toEqual([[], 0, 1]);
  });

  it("what is no message of the queue is not handed to anyone", async () => {
    const handled: unknown[] = [], worker: MailHandlers = { email: async () => undefined, queue: async (b) => { for (const m of b.messages) { handled.push(m.body); m.ack(); } } };
    for (const [i, b] of ["{", "7", "null", '{"tenant_id":"t_a"}', '{"tenant_id":"t_a","mail_id":"../x"}', '{"tenant_id":"t_a","mail_id":"m","approve":true}', '{"type":"cf.email.sending.delivered"}'].entries()) az.put("mail-inbox", b, { MessageId: `x${i}` });
    az.put("mail-scans", JSON.stringify({ eventType: "Microsoft.Storage.BlobCreated", data: {} }), {});
    await give();
    const running = mail().start(worker, { DB: {} } as Bindings);
    await vi.waitFor(() => { expect([az.waiting("mail-inbox"), az.waiting("mail-scans")]).toEqual([0, 0]); });
    await running.stop();
    expect([handled, az.waiting("mail-dead")]).toEqual([[JOB], 8]);
  });

  it("the same id within ten minutes is one message; a send without an answer is asked again and is still one", async () => {
    await give(JOB, "a"); await give(JOB, "a");
    expect(az.waiting("mail-inbox")).toBe(1);
    az.next.push({ method: "POST", at: /mail-inbox/, then: "acts" }, { method: "POST", at: /mail-inbox/, then: { status: 503 } });
    await give(JOB, "b");
    expect(az.waiting("mail-inbox")).toBe(2);
    // After the window it is a new one: the daily job may ask for the same mail again.
    az.now += 601_000;
    await give(JOB, "a");
    expect(az.waiting("mail-inbox")).toBe(3);
    // A no is a no, and is thrown: the Worker's mail stays waiting in its database.
    for (const status of [400, 403, 404, 410]) { az.next.push({ method: "POST", at: /mail-inbox/, then: { status } }); await expect(give(JOB, `n${status}`)).rejects.toThrow(String(status)); }
    for (let i = 0; i < 3; i++) az.next.push({ method: "POST", at: /mail-inbox/, then: "silent" });
    await expect(give(JOB, "c")).rejects.toThrow("no answer from the queue mail-inbox");
  });

  it("stopped between the later copy and the delete: the copy is there once, and nothing is lost", async () => {
    const { c, seen } = queueRig((m) => { m.retry({ delaySeconds: 300 }); });
    await give();
    az.next.push({ method: "DELETE", at: /mail-inbox/, then: "silent" });
    await expect(c.one()).rejects.toThrow("no answer");
    expect(az.waiting("mail-inbox")).toBe(2);
    // The first comes back, is tried again, and its copy is the one that is there.
    az.now += LOCK_MS;
    expect(await c.one()).toBe(true);
    expect([seen.length, az.waiting("mail-inbox")]).toEqual([2, 1]);
    // The copy is not taken: the message stays.
    az.now += 300_000;
    az.next.push(...Array.from({ length: 3 }, () => ({ method: "POST", at: /mail-inbox\/messages$/, then: { status: 500 } as const })));
    await expect(c.one()).rejects.toThrow("500");
    expect(az.waiting("mail-inbox")).toBe(1);
  });

  it("the lock is renewed while the handler works, and one that was lost settles nothing", async () => {
    let clock = 0;
    const real = az.queues["mail-inbox"]!;
    const { c } = queueRig(async (m) => { await vi.waitFor(() => { expect(az.asked.filter((a) => a.method === "POST" && /\/messages\/\d+\//.test(a.url)).length).toBeGreaterThan(1); }); m.ack(); }, { lockMs: 30, steady: () => clock });
    await give();
    await c.one();
    expect(real).toEqual([]);

    // Renewed, and the queue says it is another's; and no answer to any renewal until its time was over.
    for (const lose of [() => { az.next.push({ method: "POST", at: /\/messages\/\d+\//, then: { status: 404 } }); }, () => { for (let i = 0; i < 9; i++) az.next.push({ method: "POST", at: /\/messages\/\d+\//, then: "silent" }); clock += 1_000; }]) {
      const at = az.asked.length;
      await give(JOB, `l${at}`);
      const l = queueRig(async (m) => { lose(); await new Promise((ok) => { setTimeout(ok, 25); }); m.ack(); }, { lockMs: 30, steady: () => clock });
      await l.c.one();
      expect(az.asked.slice(at).filter((a) => a.method === "DELETE" || a.method === "PUT" || a.url.endsWith("/messages")).length).toBe(1);
      expect(events().at(-1)).toBe("warn azure_message_lock_lost");
      real.length = 0;
    }
  });

  it("a message whose address or count is not the queue's own is not touched", async () => {
    const answer = (h: Record<string, string>) => serviceBusQueue({ host: az.host, queue: "mail-inbox", dead: "mail-dead", token: token("bus"), fetch: async () => new Response("{}", { status: 201, headers: h }) }).receive(1);
    const lock = "7da9cfd5-40d5-4bb1-8d64-ec5a52e1c547", broker = JSON.stringify({ DeliveryCount: 1, LockToken: lock, SequenceNumber: 2 }), location = `https://${az.host}/mail-inbox/messages/2/${lock}`;
    expect(await answer({ location, brokerproperties: broker })).toEqual({ body: "{}", lock: location, sequence: 2, attempts: 1 });
    for (const l of [`https://evil.example/mail-inbox/messages/2/${lock}`, `http://${az.host}/mail-inbox/messages/2/${lock}`, `https://${az.host}/mail-dead/messages/2/${lock}`, `https://${az.host}/mail-inbox/messages/2/00000000-0000-0000-0000-000000000000`, `${location}?x=1`, `https://${az.host}@evil.example/mail-inbox/messages/2/${lock}`, ""]) await expect(answer({ location: l, brokerproperties: broker }), l).rejects.toThrow("not its own");
    for (const b of ["", "{}", "[]", JSON.stringify({ DeliveryCount: -1, LockToken: lock, SequenceNumber: 2 }), JSON.stringify({ DeliveryCount: 1, LockToken: "../x", SequenceNumber: 2 })]) await expect(answer({ location, brokerproperties: b }), b).rejects.toThrow("cannot be read");
    await expect(answer({ location, brokerproperties: broker, "purser-attempts": "many" })).rejects.toThrow("cannot be read");
    for (const host of ["evil.example", "x.servicebus.windows.net.evil.example", "purser-mail-test.servicebus.windows.net/x"]) expect(() => serviceBusQueue({ host, queue: "mail-inbox", dead: "mail-dead", token: token("bus") }), host).toThrow("not one of Azure Service Bus");
  });
});

const SETTINGS = () => ({ AZURE_MAIL_CONTAINER: az.container, AZURE_MAIL_BUS: az.host, AZURE_MAIL_DOMAIN: DOMAIN, AZURE_MAIL_IDENTITY: "11111111-2222-3333-4444-555555555555" });
const mail = () => azureMail({ settings: readMailSettings(SETTINGS())!, tokens: { storage: token("storage"), bus: token("bus") }, fetch: az.fetch, now: () => az.now });

describe("the part as the server starts it", () => {
  const refused = (env: Record<string, string | undefined>): string[] => { try { readMailSettings(env); return []; } catch (e) { if (!(e instanceof SettingsRefusedHere)) throw e; return e.problems; } };
  it("is off without its settings, and refuses the start half set, wrong or misspelled, by name and never by value", () => {
    expect([readMailSettings({}), readMailSettings({ AZURE_CLIENT_ID: "x", AZURE_MAIL_BUS: " " })]).toEqual([null, null]);
    expect(readMailSettings(SETTINGS())).toEqual({ container: az.container, bus: az.host, domain: DOMAIN, identity: SETTINGS().AZURE_MAIL_IDENTITY });
    for (const name of Object.keys(SETTINGS())) {
      expect(refused({ ...SETTINGS(), [name]: undefined })).toEqual([expect.stringMatching(new RegExp(`^${name} is not set`))]);
      const said = refused({ ...SETTINGS(), [name]: "https://not-this.example/secret" });
      expect(said).toEqual([expect.stringMatching(new RegExp(`^${name} is not `))]);
      expect(said.join()).not.toContain("secret");
    }
    expect(refused({ ...SETTINGS(), AZURE_MAIL_CONTAINR: "x" })).toEqual(["AZURE_MAIL_CONTAINR is no setting of this server"]);
    expect(refused({ AZURE_MAIL_BUS: az.host })).toHaveLength(3);
    // Mail for one of Purser's live domains is not this sandbox's to take.
    for (const d of ["purseragent.com", "in.purseragent.com", "kit11.site", "nodots", "-a.example"]) expect(refused({ ...SETTINGS(), AZURE_MAIL_DOMAIN: d }), d).toHaveLength(1);
  });

  it("asks for a token per service, and none where there is no managed identity", () => {
    const s = readMailSettings(SETTINGS())!;
    expect(() => mailTokens(s, {})).toThrow("no managed identity");
    expect(Object.keys(mailTokens(s, { IDENTITY_ENDPOINT: "http://127.0.0.1:1/token", IDENTITY_HEADER: "x" }))).toEqual(["storage", "bus"]);
  });

  it("the Worker's producer: the same job twice is one message, and only a job goes in", async () => {
    const q = mail().bindings.INBOX_QUEUE;
    await q.send({ tenant_id: "t_a", mail_id: "m_1" }); await q.send({ tenant_id: "t_a", mail_id: "m_1" }); await q.send({ tenant_id: "t_a", mail_id: "m_2" });
    expect(az.queues["mail-inbox"]!.map((m) => m.body)).toEqual(['{"tenant_id":"t_a","mail_id":"m_1"}', '{"tenant_id":"t_a","mail_id":"m_2"}']);
    await expect(q.send({ tenant_id: "t_a", mail_id: "m/../2" })).rejects.toThrow();
  });

  it("an empty or failing queue is waited for, and a stop finishes the message under way first", async () => {
    let release = (): void => undefined, begun = false;
    const worker: MailHandlers = { email: async () => undefined, queue: async (b) => { begun = true; await new Promise<void>((ok) => { release = ok; }); for (const m of b.messages) m.ack(); } };
    const m = mail(), running = m.start(worker, { DB: {} } as Bindings);
    await m.bindings.INBOX_QUEUE.send({ tenant_id: "t_a", mail_id: "m_1" });
    await vi.waitFor(() => { expect(begun).toBe(true); });
    let over = false;
    const stopped = running.stop().then(() => { over = true; });
    await new Promise((ok) => { setTimeout(ok, 20); });
    expect([over, az.waiting("mail-inbox")]).toEqual([false, 1]);
    release();
    await stopped;
    expect(az.waiting("mail-inbox")).toBe(0);
    // Stopped: nothing more is asked.
    const asked = az.asked.length;
    await new Promise((ok) => { setTimeout(ok, 20); });
    expect(az.asked).toHaveLength(asked);
    // And a queue that answers 500 does not end the loop, and is not asked in a frenzy.
    az.next.push({ method: "POST", at: /mail-inbox\/messages\/head/, then: { status: 500 } });
    const at = az.asked.length, again = m.start(worker, { DB: {} } as Bindings);
    await vi.waitFor(() => { expect(events()).toContain("error azure_queue_failed"); });
    await again.stop();
    expect(az.asked.slice(at).filter((a) => a.url.includes("mail-inbox/messages/head"))).toHaveLength(1);
  });

  it("counts what lies in the drop at the start and every hour until the stop; a count that fails is said and stops nothing", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const HOUR = 3_600_000, lists = () => az.asked.filter((a) => a.url.includes("comp=list")).length, waits = () => said.filter((s) => s.event === "mail_drop_waits");
      const hour = () => { az.now += HOUR; vi.advanceTimersByTime(HOUR); };
      // Clean, and Defender's message for it was lost.
      az.drop("northwind/a.eml", EML);
      az.queues["mail-scans"]!.length = 0;
      az.now += HOUR;
      const worker: MailHandlers = { email: async () => undefined, queue: async (b) => { for (const m of b.messages) m.ack(); } };
      const m = mail(), running = m.start(worker, { DB: {} } as Bindings);
      await vi.waitFor(() => { expect(waits()).toEqual([expect.objectContaining({ level: "error", verdict: "not_taken", files: 1 })]); });
      hour();
      await vi.waitFor(() => { expect(waits()).toHaveLength(2); });

      az.next.push({ method: "GET", at: /comp=list/, then: { status: 500 } });
      hour();
      await vi.waitFor(() => { expect(events()).toContain("error mail_drop_not_listed"); });
      await m.bindings.INBOX_QUEUE.send({ tenant_id: "t_a", mail_id: "m_1" });
      await vi.waitFor(() => { expect(az.waiting("mail-inbox")).toBe(0); });
      hour();
      await vi.waitFor(() => { expect(waits()).toHaveLength(3); });
      expect(lists()).toBe(4);

      await running.stop();
      hour();
      await new Promise((ok) => { setTimeout(ok, 20); });
      expect(lists()).toBe(4);
    } finally { vi.useRealTimers(); }
  });

  it("the template makes the queues with the names, the lock and the counts this code goes by, and gives no more than that", () => {
    const bicep = readFileSync("infra/azure/services/mail.bicep", "utf8");
    for (const name of Object.values(QUEUES)) expect(bicep).toContain(`name: '${name}'`);
    expect(LOCK_MS).toBe(60_000);
    for (const line of ["lockDuration: 'PT1M'", `maxDeliveryCount: ${MAX_RETRIES + 2}`, "requiresDuplicateDetection: true", "duplicateDetectionHistoryTimeWindow: 'PT10M'", "forwardDeadLetteredMessagesTo: dead.name", "allowSharedKeyAccess: false", "allowBlobPublicAccess: false", "defaultAction: 'Deny'", "scanResultsEventGridTopicResourceId: results.id"]) expect(bicep, line).toContain(line);
    expect(bicep.match(/disableLocalAuth: true/g)).toHaveLength(2);
    // The server reads what Defender found clean, and writes no verdict of its own.
    const taking = /resource serverTakesMail [\s\S]*?\n}/.exec(bicep)![0];
    expect(taking).toContain("conditionVersion: '2.0'");
    expect(taking).toContain("NOT SubOperationMatches{\\'Blob.List\\'})) OR (${clean}))");
    expect(taking).toContain("tags/write\\'})) OR (${nobody}))");
  });
});
