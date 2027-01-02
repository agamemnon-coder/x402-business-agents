// Invoices from one Outlook folder an owner chose, into Purser's inbox, each mail once (./m365.ts). Reading only: Purser moves,
// marks and deletes nothing there.
//   - what is new in the folder is asked of Microsoft as a list of changes (message: delta), so a mail that was moved into it
//     later is seen too, whatever its date. What lay there when the folder was chosen is not taken: the list is gone through
//     before the choice is answered, and each mail in it is noted by its id alone ('before'). So nothing hangs on a date later
//   - each mail gets a row before anything of it is fetched, under an id that stays when the mail is moved (ImmutableId). The
//     row says how far it is, so a stop in between takes nothing twice and skips nothing
//   - the mail itself goes the way of every mail to a company's address: ../../src/mail.ts receiveEmail (size, virus check, the
//     day's quota, storage, kept encrypted) and ../../src/edge/inbox.ts fileMail (the engine reads and checks it). Its PDFs are
//     known by their contents there, so one that came another way too is no second invoice
//   - who sent it: nobody says so in a way Purser can check. The rule for a mail to its own address is that the topmost result
//     is the receiving server's (../../../src/lib/mailAuth.ts); here a line that names that server can only be somebody
//     else's. So Purser, which receives the mail here, writes its own result on top before it is kept: nothing was checked
//     (`received`). It is in the kept mail itself, so whoever files it, now or a day later, holds its invoices for a person
// A mail without a file is left alone, and counted for the page. Its words are never read here. Outlook says "no attachment" also of a
// PDF that stands in the text, as Apple's Mail sends one, so of such a mail the names of what is in it are asked first (`inside`).
import { z } from "zod";
import { fileMail } from "../../src/edge/inbox.js";
import type { EngineApi } from "../../src/engine/api.js";
import { MAX_MAIL_BYTES, receiveEmail } from "../../src/mail.js";
import type { OwnerNoticeEnv } from "../../src/ownerNotice.js";
import { ownInvoicesRefusal } from "../../src/pilotAgreement.js";
import type { Blobs, Sql } from "../../src/store.js";
import { sha256Hex } from "../../src/crypto.js";
import { exchangeSays } from "../../../src/lib/exchangeSays.js";
import { clean } from "../../../src/workplace/http.js";
import { followed } from "./mail.js";
import { GraphRefused, idIn, ours, type Graph } from "./m365Graph.js";
import { HOURLY_TRIES, tellMissed, TO_TELL, type ToTell } from "./m365Told.js";
import type { Labels } from "./m365Labels.js";
import type { MailMore } from "./m365More.js";
import { say } from "./m365Words.js";

export const MAIL_TABLES = [
  // `since`: when it was chosen. `ready`: what was there before has been passed.
  "CREATE TABLE IF NOT EXISTS m365_folders (tenant_id TEXT PRIMARY KEY, folder_id TEXT NOT NULL, name TEXT NOT NULL, since TEXT NOT NULL, next_url TEXT, ready INTEGER NOT NULL, looked_at TEXT, chosen_by TEXT NOT NULL) WITHOUT ROWID",
  // `folder_id`: the folder it was seen in last. A mail that is not fetched yet waits with it.
  `CREATE TABLE IF NOT EXISTS m365_mail (tenant_id TEXT NOT NULL, message_id TEXT NOT NULL, folder_id TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('before', 'found', 'inside', 'taken', 'filed', 'refused', 'gone', 'no_file')), mail_id TEXT, tries INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL DEFAULT 0, why TEXT, ${TO_TELL}, found_at TEXT NOT NULL, PRIMARY KEY (tenant_id, message_id)) WITHOUT ROWID`,
];

/** The address a company's mail is handed over under. It is none: `.invalid` is no domain anywhere, and no mail server is asked. */
const HERE = "m365.invalid";
/** Purser's own result field (RFC 8601), above all the sender or another server wrote: "none", nothing was checked. */
const OWN_RESULT = new TextEncoder().encode(`Authentication-Results: ${HERE}; none\r\n`);
function received(mail: Uint8Array): Uint8Array {
  const out = new Uint8Array(OWN_RESULT.length + mail.length);
  out.set(OWN_RESULT);
  out.set(mail, OWN_RESULT.length);
  return out;
}
const ID_THAT_STAYS = { prefer: 'IdType="ImmutableId", odata.maxpagesize=100' };
/** In one run of one company: pages of the list, and mails looked at. The rest is for the next run. */
const PAGES_A_RUN = 40, MAILS_A_RUN = 40;
/** How long an owner who chooses a folder waits for what is in it to be gone through; a larger one is finished by the runs. */
const CHOICE_MS = 20_000;
const MINUTE = 60_000, MOST_TRIES = 12;
/**
 * How often one mail is asked for that Microsoft lists and does not give (31 Dec 2026): MOST_TRIES take some seven hours, and a disturbance
 * of theirs can last longer. Then every hour for two weeks more. The owners hear of it after the first of the two, and at the end.
 */
export const MOST_ASKED = MOST_TRIES + HOURLY_TRIES;
/** Folders nobody has suppliers' invoices in, or whose mail is not the supplier's own; by Outlook's fixed names, as people's are in their own language. */
const NOT_THESE = ["drafts", "sentitems", "deleteditems", "junkemail", "outbox"];
const MOST_FOLDERS = 300;

const Folders = z.object({ value: z.array(z.object({ id: z.string().max(1024), displayName: z.string().max(1024).nullish(), childFolderCount: z.number().int().nonnegative().nullish() })).max(1000), "@odata.nextLink": z.string().max(8192).optional() });
const OneFolder = z.object({ id: z.string().max(1024), displayName: z.string().max(1024).nullish() });
const Changes = z.object({
  value: z.array(z.object({ id: z.string().max(1024), "@removed": z.unknown().optional(), receivedDateTime: z.string().max(40).nullish(), hasAttachments: z.boolean().nullish(), isDraft: z.boolean().nullish() })).max(1000),
  "@odata.nextLink": z.string().max(8192).optional(), "@odata.deltaLink": z.string().max(8192).optional(),
});

const Inside = z.object({ value: z.array(z.object({ name: z.string().max(4096).nullish(), contentType: z.string().max(1024).nullish() })).max(1000) });

export interface MailFolder { id: string; name: string; depth: number }
interface FolderRow { tenant_id: string; folder_id: string; name: string; since: string; next_url: string | null; ready: number; looked_at: string | null }
type Change = z.infer<typeof Changes>["value"][number];
const listOf = (folderId: string): string => `/me/mailFolders/${idIn(folderId)}/messages/delta?$select=receivedDateTime,hasAttachments,isDraft`;
export interface MailView {
  folder: string | null; looked_at: string | null; filed: number; busy: number; refused: number; left_alone: number;
  /** Mails that lay in the folder when it was chosen, and whether Purser is still going through those. */
  was_there: number; passing: boolean;
  /** Why some were not taken in, the most frequent first: Purser's own words. */
  why: string[];
}

export interface MailDeps {
  sql: Sql; blobs: Blobs; engine: (tenantId: string) => EngineApi; now: () => Date;
  /** How the owners hear that there is no room for a mail (../../src/mail.ts). */
  tell: OwnerNoticeEnv;
  /** What is kept of each mail beside its way in, and the label on it. Neither decides or holds up anything here. */
  more: MailMore; labels: Labels;
}

/** The folders an owner may choose from, as they stand in Outlook, three deep. */
export async function mailFolders(g: Graph): Promise<MailFolder[]> {
  const not = new Set<string>();
  for (const n of NOT_THESE) {
    try { not.add((await g.json(`/me/mailFolders/${n}?$select=id`, OneFolder)).id); } catch (e) { if (!(e instanceof GraphRefused && e.kind === "not_found")) throw e; }
  }
  const out: MailFolder[] = [];
  const under = async (at: string, depth: number): Promise<void> => {
    let next: string | undefined = at;
    for (let n = 0; next && n < 10 && out.length < MOST_FOLDERS; n++) {
      const page: z.infer<typeof Folders> = await g.json(next, Folders);
      for (const f of page.value) {
        if (not.has(f.id) || out.length >= MOST_FOLDERS) continue;
        out.push({ id: f.id, name: clean(f.displayName, 120) || "?", depth });
        if (f.childFolderCount && depth < 2) await under(`/me/mailFolders/${idIn(f.id)}/childFolders?$select=id,displayName,childFolderCount&$top=100`, depth + 1);
      }
      next = page["@odata.nextLink"];
    }
  };
  await under("/me/mailFolders?$select=id,displayName,childFolderCount&$top=100", 0);
  return out;
}

export class MailIn {
  constructor(private readonly d: MailDeps) {}

  private folder(tenantId: string): Promise<FolderRow | null> { return this.d.sql.first<FolderRow>("SELECT * FROM m365_folders WHERE tenant_id = ?", [tenantId]); }

  async view(tenantId: string): Promise<MailView> {
    const f = await this.folder(tenantId);
    // What is not fetched yet counts for the folder that is read now, and for no other.
    const n = Object.fromEntries((await this.d.sql.all<{ state: string; n: number }>("SELECT state, COUNT(*) AS n FROM m365_mail WHERE tenant_id = ? AND (state NOT IN ('before', 'found', 'inside') OR folder_id = ?) GROUP BY state", [tenantId, f?.folder_id ?? ""])).map((r) => [r.state, r.n]));
    const why = (await this.d.sql.all<{ why: string }>("SELECT why FROM m365_mail WHERE tenant_id = ? AND why IS NOT NULL AND (state = 'refused' OR (state IN ('found', 'inside') AND tries >= ? AND folder_id = ?)) GROUP BY why ORDER BY COUNT(*) DESC, why LIMIT 3", [tenantId, MOST_TRIES, f?.folder_id ?? ""])).map((r) => r.why);
    return { why, folder: f?.name ?? null, looked_at: f?.looked_at ?? null, filed: n.filed ?? 0, busy: (n.found ?? 0) + (n.inside ?? 0) + (n.taken ?? 0), refused: n.refused ?? 0, left_alone: n.no_file ?? 0, was_there: n.before ?? 0, passing: !!f && !f.ready };
  }

  /**
   * Chosen by an owner; from now on. Only a folder of the list they chose from. What is in it is gone through first, so that a
   * mail moved into it the moment after is new, whatever its date. Another folder begins anew, and mails taken in before stay known.
   */
  async choose(tenantId: string, g: Graph, folderId: string, by: string): Promise<MailFolder | null> {
    const f = (await mailFolders(g)).find((x) => x.id === folderId);
    if (!f) return null;
    // One that Microsoft never gave is asked for once more: the notice about it says so (`tell`).
    const again = { sql: "UPDATE m365_mail SET state = 'found', tries = 0, next_at = 0, why = NULL, to_tell = NULL WHERE tenant_id = ? AND folder_id = ? AND state = 'refused' AND why = ?", params: [tenantId, f.id, say("mail_not_given")] };
    // Read already: nothing begins anew, or what was moved in since the last look would count as what was there.
    if ((await this.folder(tenantId))?.folder_id === f.id) { await this.d.sql.batch([again]); return f; }
    const since = this.d.now(), seen: Change[] = [];
    let next = listOf(f.id), done = false;
    for (let n = 0; !done && n < PAGES_A_RUN && this.d.now().getTime() - since.getTime() < CHOICE_MS; n++) {
      const page = await this.page(g, next);
      for (const m of page.items) seen.push(m);
      ({ next, done } = page);
    }
    const iso = since.toISOString();
    await this.d.sql.batch([
      { sql: "DELETE FROM m365_mail WHERE tenant_id = ? AND state = 'before'", params: [tenantId] },
      { sql: `INSERT INTO m365_folders (tenant_id, folder_id, name, since, next_url, ready, looked_at, chosen_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (tenant_id) DO UPDATE SET folder_id = excluded.folder_id, name = excluded.name, since = excluded.since, next_url = excluded.next_url, ready = excluded.ready, looked_at = excluded.looked_at, chosen_by = excluded.chosen_by`,
      params: [tenantId, f.id, f.name, iso, next, done ? 1 : 0, done ? iso : null, by] },
      ...this.rows({ tenant_id: tenantId, folder_id: f.id, next_url: next, since: iso, ready: 0 }, seen), again,
    ]);
    return f;
  }
  /** Nothing is read any more, not even what was found already. Which mails were taken in stays known, so choosing the folder again takes none twice. */
  async stop(tenantId: string): Promise<void> {
    await this.d.sql.batch([{ sql: "DELETE FROM m365_folders WHERE tenant_id = ?", params: [tenantId] }, { sql: "DELETE FROM m365_mail WHERE tenant_id = ? AND state = 'before'", params: [tenantId] }]);
  }
  /** Another mailbox: its mails are others. */
  async forget(tenantId: string): Promise<void> { await this.stop(tenantId); await this.d.labels.stop(tenantId); await this.d.more.forget(tenantId); await this.d.sql.run("DELETE FROM m365_mail WHERE tenant_id = ?", [tenantId]); }

  /** One page of the list of changes, and where the next one is; `done`: it was the last, and `next` is the place to ask from later. */
  private async page(g: Graph, url: string): Promise<{ items: Change[]; next: string; done: boolean }> {
    const page = await g.json(url, Changes, { headers: ID_THAT_STAYS }), next = page["@odata.nextLink"] ?? page["@odata.deltaLink"];
    if (!next || !ours(next)) throw new GraphRefused("invalid", 200, "no_next_page");
    return { items: page.value, next, done: !page["@odata.nextLink"] };
  }

  /** What a page of the list says, as rows, in its order; only while the folder stands where it stood when the page was asked for. */
  private rows(f: Pick<FolderRow, "tenant_id" | "folder_id" | "next_url" | "since" | "ready">, items: readonly Change[]): { sql: string; params: (string | number | null)[] }[] {
    const guard = "EXISTS (SELECT 1 FROM m365_folders WHERE tenant_id = ? AND folder_id = ? AND next_url IS ?)", at = [f.tenant_id, f.folder_id, f.next_url], iso = this.d.now().toISOString(), since = Date.parse(f.since);
    return items.flatMap((m) => {
      // Moved out: should it come in again, it came in.
      if (m["@removed"] !== undefined) return [{ sql: `DELETE FROM m365_mail WHERE tenant_id = ? AND message_id = ? AND state = 'before' AND ${guard}`, params: [f.tenant_id, m.id, ...at] }];
      if (m.isDraft) return [];
      // While the folder is gone through for the first time, what came before the choice lay there; without a time it cannot be told, so it is taken.
      const state = !f.ready && Date.parse(m.receivedDateTime ?? "") < since ? "before" : m.hasAttachments === false ? "inside" : "found";
      return [{ sql: `INSERT INTO m365_mail (tenant_id, message_id, folder_id, state, found_at) SELECT ?, ?, ?, ?, ? WHERE ${guard} ON CONFLICT (tenant_id, message_id) DO UPDATE SET folder_id = excluded.folder_id WHERE m365_mail.state IN ('found', 'inside')`, params: [f.tenant_id, m.id, f.folder_id, state, iso, ...at] }];
    });
  }

  /** What came into the folder since the last look, as rows. `stands`: asked before each page. */
  async look(tenantId: string, g: Graph, stands: () => Promise<boolean>): Promise<void> {
    const f = await this.folder(tenantId);
    if (!f) return;
    for (let n = 0; n < PAGES_A_RUN; n++) {
      if (!(await stands())) return;
      const was = f.next_url;
      let page: Awaited<ReturnType<MailIn["page"]>>;
      try { page = await this.page(g, was && ours(was) ? was : listOf(f.folder_id)); } catch (e) {
        if (!(e instanceof GraphRefused) || e.kind !== "gone" || was === null) throw e;
        // The place in the list is too old. From the start again: the rows know every mail that was there, so the others are new.
        await this.d.sql.run("UPDATE m365_folders SET next_url = NULL WHERE tenant_id = ? AND folder_id = ? AND next_url IS ?", [tenantId, f.folder_id, was]);
        return;
      }
      const { next, done } = page, ready = f.ready || done ? 1 : 0, looked = done ? this.d.now().toISOString() : f.looked_at;
      // The rows and the place in the list together: neither without the other.
      await this.d.sql.batch([
        ...this.rows(f, page.items),
        { sql: "UPDATE m365_folders SET next_url = ?, ready = ?, looked_at = ? WHERE tenant_id = ? AND folder_id = ? AND next_url IS ?", params: [next, ready, looked, tenantId, f.folder_id, was] },
      ]);
      if (done || !(await this.d.sql.first("SELECT 1 AS x FROM m365_folders WHERE tenant_id = ? AND folder_id = ? AND next_url = ?", [tenantId, f.folder_id, next]))) return;
      f.next_url = next;
    }
  }

  /** The mails that wait, one after the other. `stands`: asked before each, and again before each is kept and before it is filed: fetching one can take a while. */
  async take(tenantId: string, g: Graph, stands: () => Promise<boolean>, mayLabel: () => Promise<boolean> = async () => false): Promise<number> {
    const mails = (n: number): string => (n === 1 ? "a mail" : `${n} mails`), them = (n: number): string => (n === 1 ? "it" : "them");
    try { return await this.each(tenantId, g, stands, mayLabel); } finally {
      const why = say("mail_not_given"), reads = (await this.folder(tenantId))?.folder_id ?? "";
      await tellMissed(this.d, tenantId, "m365.mail_waits", { table: "m365_mail", where: "to_tell = 'waits' AND state IN ('found', 'inside') AND why = ? AND folder_id = ?", params: [why, reads] }, ({ waits: w }) => ({ say: `Microsoft lists ${mails(w)} in the Outlook folder that Purser reads, and has not given ${them(w)} for some seven hours. Purser goes on asking every hour, for two weeks.\n\nIs there an invoice in it that cannot wait? Open that folder in Outlook, save the PDF and upload it in Purser: the same file never comes in twice.`, detail: { mails: String(w) } }), this.d.now());
      await tellMissed(this.d, tenantId, "m365.mail_given_up", { table: "m365_mail", where: "to_tell = 'given_up' AND state = 'refused'", params: [] }, ({ given_up: u }) => ({ say: `Microsoft did not give ${mails(u)} in the Outlook folder that Purser reads, for two weeks. Purser asks for ${them(u)} no more.\n\nOpen that folder in Outlook, save the PDF of what is not in Purser and upload it there. Or choose the folder again in Purser (Connections, Microsoft 365), and it asks once more.`, detail: { mails: String(u) } }), this.d.now());
    }
  }
  private async each(tenantId: string, g: Graph, stands: () => Promise<boolean>, mayLabel: () => Promise<boolean>): Promise<number> {
    let n = 0;
    const tenant = await this.d.sql.first<{ slug: string }>("SELECT slug FROM tenants WHERE id = ? AND closed_at IS NULL", [tenantId]);
    if (!tenant) return n;
    // Fetched is only what was found in the folder that is read now; what Purser holds already is filed also after a stop.
    const reads = "EXISTS (SELECT 1 FROM m365_folders f WHERE f.tenant_id = m365_mail.tenant_id AND f.folder_id = m365_mail.folder_id)";
    const rows = await this.d.sql.all<{ message_id: string; state: "found" | "inside" | "taken"; mail_id: string | null; tries: number }>(`SELECT message_id, state, mail_id, tries FROM m365_mail WHERE tenant_id = ? AND (state = 'taken' OR (state IN ('found', 'inside') AND ${reads})) AND next_at <= ? ORDER BY found_at, message_id LIMIT ?`, [tenantId, this.d.now().getTime(), MAILS_A_RUN]);
    for (const r of rows) {
      if (!(await stands())) return n;
      if (r.state !== "taken" && !(await this.d.sql.first(`SELECT 1 AS x FROM m365_mail WHERE tenant_id = ? AND message_id = ? AND ${reads}`, [tenantId, r.message_id]))) continue;
      const mark = (state: string, more: { next_at?: number; why?: string | null; to_tell?: ToTell } = {}) => this.d.sql.run("UPDATE m365_mail SET state = ?, next_at = ?, why = ?, to_tell = COALESCE(?, to_tell), tries = tries + 1 WHERE tenant_id = ? AND message_id = ?", [state, more.next_at ?? 0, more.why?.slice(0, 300) ?? null, more.to_tell ?? null, tenantId, r.message_id]);
      const later = (why: string) => r.tries + 1 >= MOST_TRIES ? mark("refused", { why }) : mark(r.state, { next_at: this.d.now().getTime() + Math.min(2 ** r.tries, 60) * MINUTE, why });
      /** Listed, and not given: Microsoft's trouble, which passes, or this one mail's, which does not. */
      const notGiven = async (): Promise<void> => {
        const n = r.tries + 1, why = say("mail_not_given");
        if (n >= MOST_ASKED) { await mark("refused", { why, to_tell: "given_up" }); return; }
        await mark(r.state, { next_at: this.d.now().getTime() + Math.min(2 ** r.tries, 60) * MINUTE, why, ...(n === MOST_TRIES ? { to_tell: "waits" as const } : {}) });
      };
      /** Not now, for a reason that passes and is not this mail's: asked again for as long as it takes. */
      const wait = (why: string) => this.d.sql.run("UPDATE m365_mail SET next_at = ?, why = ? WHERE tenant_id = ? AND message_id = ?", [this.d.now().getTime() + 60 * MINUTE, why.slice(0, 300), tenantId, r.message_id]);
      // Taken in before a stop: what it brought may be filed already, and is its own all the same.
      const resumed = r.state === "taken";
      let mailId = r.state === "taken" ? r.mail_id : null;
      if (!mailId) {
        // Handed over in the moment this process was stopped: it is there, under the id its row was given before.
        if (r.mail_id && await this.d.sql.first("SELECT 1 AS x FROM inbound_mail WHERE tenant_id = ? AND id = ?", [tenantId, r.mail_id])) mailId = r.mail_id;
        else {
          let raw: Uint8Array;
          try {
            if (r.state === "inside" && !(await g.json(`/me/messages/${idIn(r.message_id)}/attachments?$select=name,contentType`, Inside)).value.some((x) => /\.(?:pdf|xml)$/i.test(x.name ?? "") || /^application\/pdf\b/i.test(x.contentType ?? ""))) { await mark("no_file"); continue; }
            if (r.state === "inside" && !(await stands())) return n;
            const theirs = await g.bytes(`/me/messages/${idIn(r.message_id)}/$value`, MAX_MAIL_BYTES - OWN_RESULT.length);
            // What Microsoft wrote of the sender, for the page: nothing goes by it, and the line on top says that nothing was checked.
            await this.d.more.fetched(tenantId, r.message_id, exchangeSays(theirs));
            raw = received(theirs);
          } catch (e) {
            if (!(e instanceof GraphRefused)) throw e;
            if (e.kind === "not_found") { await mark("gone", { why: say("mail_deleted") }); continue; }
            if (e.kind === "too_large") { await mark("refused", { why: say("mail_large") }); continue; }
            // "Later" is said to the whole account, and nothing more is asked. Any other no may be this one mail's, so the others go on: also a 401
            // or a 403, for the list of this very folder was given a moment ago. Where the account may not any more, the next look at that list says so.
            if (e.status === 429) throw e;
            await notGiven();
            if (e.status === 0) return n;
            continue;
          }
          if (!(await stands())) return n;
          const id = `m_${(await sha256Hex(raw)).slice(0, 24)}`;
          await this.d.sql.run("UPDATE m365_mail SET mail_id = ? WHERE tenant_id = ? AND message_id = ?", [id, tenantId, r.message_id]);
          let refused = "";
          const got = await receiveEmail(this.d.sql, this.d.blobs, { from: "", to: `${tenant.slug}@${HERE}`, raw, rawSize: raw.length, setReject: (why) => { refused = why; } }, { domain: HERE, now: this.d.now(), tell: this.d.tell });
          if (!got.id) {
            // A virus, or something else that is so tomorrow too. The day's quota and a full store pass.
            if (/malware|too large/i.test(refused)) await mark("refused", { why: refused });
            else { await wait(refused || "it was not taken in"); return n; }
            continue;
          }
          mailId = got.id;
        }
        // The attempts to get it are over; those to file it are counted from here (fileMail gives up after its own number).
        await this.d.sql.run("UPDATE m365_mail SET state = 'taken', mail_id = ?, tries = 0 WHERE tenant_id = ? AND message_id = ?", [mailId, tenantId, r.message_id]);
        r.state = "taken";
        r.tries = 0;
        await this.d.labels.say(tenantId, g, r.message_id, "reading", mayLabel);
      }
      if (!(await stands())) return n;
      const out = await fileMail({ sql: this.d.sql, blobs: this.d.blobs, engine: this.d.engine }, { tenant_id: tenantId, mail_id: mailId }, r.tries + 1);
      n++;
      if (out.outcome === "filed") { await this.d.more.filed(tenantId, r.message_id, { invoices: out.invoices ?? [], here: !!out.here && !resumed }); await mark("filed"); await followed(this.d, tenantId); }
      else if (out.outcome === "refused") { await mark("refused", { why: out.note }); await this.d.labels.say(tenantId, g, r.message_id, "stopped", mayLabel); }
      // Waits by Purser's own rules: a place for a new sender, a pilot that stands still.
      else if (out.outcome === "waiting") { await wait(out.note); await this.d.labels.say(tenantId, g, r.message_id, "waits", mayLabel); }
      else if (out.outcome === "retry") await later(out.note);
      else {
        // Not queued any more: it was filed, or refused, by another way or in the moment before a stop.
        const m = await this.d.sql.first<{ status: string; note: string | null }>("SELECT status, note FROM inbound_mail WHERE tenant_id = ? AND id = ?", [tenantId, mailId]);
        if (m?.status === "queued") { await wait(out.note); continue; }
        await this.d.more.filed(tenantId, r.message_id, { invoices: [], here: false });
        await mark(m?.status === "done" ? "filed" : "refused", { why: m?.note ?? out.note });
      }
    }
    return n;
  }

  /** Why the company's own mail is not taken in at all (its agreement is not recorded), or null. Then nothing of the mailbox is read either. */
  async closed(tenantId: string): Promise<string | null> { return (await ownInvoicesRefusal(this.d.sql, tenantId, this.d.now()))?.message ?? null; }
}
