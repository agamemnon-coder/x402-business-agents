// Invoices from one Outlook folder an owner chose, into Purser's inbox, each mail once (./m365.ts). Reading only: Purser moves,
// marks and deletes nothing there.
//   - what is new in the folder is asked of Microsoft as a list of changes (message: delta), so a mail that was moved into it
//     later is seen too. What lay there when the folder was chosen is not taken: only its place in the list is kept
//   - each mail gets a row before anything of it is fetched, under an id that stays when the mail is moved (ImmutableId). The
//     row says how far it is, so a stop in between takes nothing twice and skips nothing
//   - the mail itself goes the way of every mail to a company's address: ../../src/mail.ts receiveEmail (size, virus check, the
//     day's quota, storage, kept encrypted) and ../../src/edge/inbox.ts fileMail (the engine reads and checks it). Its PDFs are
//     known by their contents there, so one that came another way too is no second invoice
//   - who sent it: Purser trusts the results of Cloudflare's mail server only (../../src/mailAuth.ts), and these mails came
//     through Microsoft's. So the invoices in them are held until a person looked at the sender. Nothing here says otherwise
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
import { clean } from "../../../src/workplace/http.js";
import { GraphRefused, idIn, ours, type Graph } from "./m365Graph.js";
import { say } from "./m365Words.js";

export const MAIL_TABLES = [
  // `since`: when it was chosen, or from when the list has to be gone through again. `ready`: what was there before has been passed.
  "CREATE TABLE IF NOT EXISTS m365_folders (tenant_id TEXT PRIMARY KEY, folder_id TEXT NOT NULL, name TEXT NOT NULL, since TEXT NOT NULL, next_url TEXT, ready INTEGER NOT NULL, looked_at TEXT, chosen_by TEXT NOT NULL) WITHOUT ROWID",
  `CREATE TABLE IF NOT EXISTS m365_mail (tenant_id TEXT NOT NULL, message_id TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('found', 'inside', 'taken', 'filed', 'refused', 'gone', 'no_file')), mail_id TEXT, tries INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL DEFAULT 0, why TEXT, found_at TEXT NOT NULL, PRIMARY KEY (tenant_id, message_id)) WITHOUT ROWID`,
];

/** The address a company's mail is handed over under. It is none: `.invalid` is no domain anywhere, and no mail server is asked. */
const HERE = "m365.invalid";
const ID_THAT_STAYS = { prefer: 'IdType="ImmutableId", odata.maxpagesize=100' };
/** In one run of one company: pages of the list, and mails looked at. The rest is for the next run. */
const PAGES_A_RUN = 40, MAILS_A_RUN = 40;
const MINUTE = 60_000, MOST_TRIES = 12;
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
export interface MailView { folder: string | null; looked_at: string | null; filed: number; busy: number; refused: number; left_alone: number; /** Why some were not taken in, the most frequent first: Purser's own words. */ why: string[] }

export interface MailDeps {
  sql: Sql; blobs: Blobs; engine: (tenantId: string) => EngineApi; now: () => Date;
  /** How the owners hear that there is no room for a mail (../../src/mail.ts). */
  tell: OwnerNoticeEnv;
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
    const n = Object.fromEntries((await this.d.sql.all<{ state: string; n: number }>("SELECT state, COUNT(*) AS n FROM m365_mail WHERE tenant_id = ? GROUP BY state", [tenantId])).map((r) => [r.state, r.n]));
    const why = (await this.d.sql.all<{ why: string }>("SELECT why FROM m365_mail WHERE tenant_id = ? AND state = 'refused' AND why IS NOT NULL GROUP BY why ORDER BY COUNT(*) DESC, why LIMIT 3", [tenantId])).map((r) => r.why);
    return { why, folder: f?.name ?? null, looked_at: f?.looked_at ?? null, filed: n.filed ?? 0, busy: (n.found ?? 0) + (n.inside ?? 0) + (n.taken ?? 0), refused: n.refused ?? 0, left_alone: n.no_file ?? 0 };
  }

  /** Chosen by an owner; from now on. Only a folder of the list they chose from. Another folder begins anew, and mails taken in before stay known. */
  async choose(tenantId: string, g: Graph, folderId: string, by: string): Promise<MailFolder | null> {
    const f = (await mailFolders(g)).find((x) => x.id === folderId);
    if (!f) return null;
    await this.d.sql.run(`INSERT INTO m365_folders (tenant_id, folder_id, name, since, next_url, ready, looked_at, chosen_by) VALUES (?, ?, ?, ?, NULL, 0, NULL, ?)
      ON CONFLICT (tenant_id) DO UPDATE SET folder_id = excluded.folder_id, name = excluded.name, since = excluded.since, next_url = NULL, ready = 0, looked_at = NULL, chosen_by = excluded.chosen_by`,
      [tenantId, f.id, f.name, this.d.now().toISOString(), by]);
    return f;
  }
  /** Nothing is read any more. Which mails were taken in stays known, so choosing the folder again takes none twice. */
  async stop(tenantId: string): Promise<void> { await this.d.sql.run("DELETE FROM m365_folders WHERE tenant_id = ?", [tenantId]); }
  async forget(tenantId: string): Promise<void> { await this.stop(tenantId); await this.d.sql.run("DELETE FROM m365_mail WHERE tenant_id = ?", [tenantId]); }

  /** What came into the folder since the last look, as rows. */
  async look(tenantId: string, g: Graph): Promise<void> {
    const f = await this.folder(tenantId);
    if (!f) return;
    let url = f.next_url && ours(f.next_url) ? f.next_url : `/me/mailFolders/${idIn(f.folder_id)}/messages/delta?$select=receivedDateTime,hasAttachments,isDraft`, was = f.next_url;
    const ready = f.ready, since = Date.parse(f.since);
    for (let n = 0; n < PAGES_A_RUN; n++) {
      let page: z.infer<typeof Changes>;
      try { page = await g.json(url, Changes, { headers: ID_THAT_STAYS }); } catch (e) {
        if (!(e instanceof GraphRefused) || e.kind !== "gone" || was === null) throw e;
        // The place in the list is too old. From the start again, and what came since a day before the last look is taken; the rows know the rest.
        const from = new Date((f.looked_at ? Date.parse(f.looked_at) : since) - 1440 * MINUTE);
        await this.d.sql.run("UPDATE m365_folders SET next_url = NULL, ready = 0, since = ? WHERE tenant_id = ? AND folder_id = ? AND next_url IS ?", [(from.getTime() > since ? from : new Date(since)).toISOString(), tenantId, f.folder_id, was]);
        return;
      }
      const next = page["@odata.nextLink"] ?? page["@odata.deltaLink"], done = !page["@odata.nextLink"];
      if (!next || !ours(next)) throw new GraphRefused("invalid", 200, "no_next_page");
      const fresh = page.value.filter((m) => {
        if (m["@removed"] !== undefined || m.isDraft) return false;
        const at = Date.parse(m.receivedDateTime ?? "");
        // Of what lay there already only what came after the choice; without a time it cannot be told, so it is taken.
        return ready || !(at < since);
      });
      const iso = this.d.now().toISOString();
      // The rows and the place in the list together: neither without the other.
      const guard = "SELECT 1 FROM m365_folders WHERE tenant_id = ? AND folder_id = ? AND next_url IS ?";
      await this.d.sql.batch([
        ...fresh.map((m) => ({ sql: `INSERT INTO m365_mail (tenant_id, message_id, state, found_at) SELECT ?, ?, ?, ? WHERE EXISTS (${guard}) ON CONFLICT (tenant_id, message_id) DO NOTHING`, params: [tenantId, m.id, m.hasAttachments === false ? "inside" : "found", iso, tenantId, f.folder_id, was] })),
        { sql: "UPDATE m365_folders SET next_url = ?, ready = ?, looked_at = ? WHERE tenant_id = ? AND folder_id = ? AND next_url IS ?", params: [next, ready || done ? 1 : 0, done ? iso : f.looked_at, tenantId, f.folder_id, was] },
      ]);
      if (!(await this.d.sql.first("SELECT 1 AS x FROM m365_folders WHERE tenant_id = ? AND folder_id = ? AND next_url = ?", [tenantId, f.folder_id, next]))) return;
      if (done) return;
      url = was = next;
    }
  }

  /** The mails that wait, one after the other. `stands`: asked before each. */
  async take(tenantId: string, g: Graph, stands: () => Promise<boolean>): Promise<void> {
    const tenant = await this.d.sql.first<{ slug: string }>("SELECT slug FROM tenants WHERE id = ? AND closed_at IS NULL", [tenantId]);
    if (!tenant) return;
    const rows = await this.d.sql.all<{ message_id: string; state: "found" | "inside" | "taken"; mail_id: string | null; tries: number }>("SELECT message_id, state, mail_id, tries FROM m365_mail WHERE tenant_id = ? AND state IN ('found', 'inside', 'taken') AND next_at <= ? ORDER BY found_at, message_id LIMIT ?", [tenantId, this.d.now().getTime(), MAILS_A_RUN]);
    for (const r of rows) {
      if (!(await stands())) return;
      const mark = (state: string, more: { next_at?: number; why?: string | null } = {}) => this.d.sql.run("UPDATE m365_mail SET state = ?, next_at = ?, why = ?, tries = tries + 1 WHERE tenant_id = ? AND message_id = ?", [state, more.next_at ?? 0, more.why?.slice(0, 300) ?? null, tenantId, r.message_id]);
      const later = (why: string) => r.tries + 1 >= MOST_TRIES ? mark("refused", { why }) : mark(r.state, { next_at: this.d.now().getTime() + Math.min(2 ** r.tries, 60) * MINUTE, why });
      /** Not now, for a reason that passes and is not this mail's: asked again for as long as it takes. */
      const wait = (why: string) => this.d.sql.run("UPDATE m365_mail SET next_at = ?, why = ? WHERE tenant_id = ? AND message_id = ?", [this.d.now().getTime() + 60 * MINUTE, why.slice(0, 300), tenantId, r.message_id]);
      let mailId = r.state === "taken" ? r.mail_id : null;
      if (!mailId) {
        // Handed over in the moment this process was stopped: it is there, under the id its row was given before.
        if (r.mail_id && await this.d.sql.first("SELECT 1 AS x FROM inbound_mail WHERE tenant_id = ? AND id = ?", [tenantId, r.mail_id])) mailId = r.mail_id;
        else {
          let raw: Uint8Array;
          try {
            if (r.state === "inside" && !(await g.json(`/me/messages/${idIn(r.message_id)}/attachments?$select=name,contentType`, Inside)).value.some((x) => /\.(?:pdf|xml)$/i.test(x.name ?? "") || /^application\/pdf\b/i.test(x.contentType ?? ""))) { await mark("no_file"); continue; }
            raw = await g.bytes(`/me/messages/${idIn(r.message_id)}/$value`, MAX_MAIL_BYTES);
          } catch (e) {
            if (!(e instanceof GraphRefused)) throw e;
            if (e.kind === "not_found") { await mark("gone", { why: say("mail_deleted") }); continue; }
            if (e.kind === "too_large") { await mark("refused", { why: say("mail_large") }); continue; }
            // The account's trouble, not this mail's: the whole run stops. A server error may be this one mail's, so the others go on.
            if (e.kind === "signed_out" || e.kind === "forbidden" || e.status === 429) throw e;
            await later(say("mail_not_given"));
            if (e.status === 0) return;
            continue;
          }
          const id = `m_${(await sha256Hex(raw)).slice(0, 24)}`;
          await this.d.sql.run("UPDATE m365_mail SET mail_id = ? WHERE tenant_id = ? AND message_id = ?", [id, tenantId, r.message_id]);
          let refused = "";
          const got = await receiveEmail(this.d.sql, this.d.blobs, { from: "", to: `${tenant.slug}@${HERE}`, raw, rawSize: raw.length, setReject: (why) => { refused = why; } }, { domain: HERE, now: this.d.now(), tell: this.d.tell });
          if (!got.id) {
            // A virus, or something else that is so tomorrow too. The day's quota and a full store pass.
            if (/malware|too large/i.test(refused)) await mark("refused", { why: refused });
            else { await wait(refused || "it was not taken in"); return; }
            continue;
          }
          mailId = got.id;
        }
        await this.d.sql.run("UPDATE m365_mail SET state = 'taken', mail_id = ? WHERE tenant_id = ? AND message_id = ?", [mailId, tenantId, r.message_id]);
        r.state = "taken";
      }
      const out = await fileMail({ sql: this.d.sql, blobs: this.d.blobs, engine: this.d.engine }, { tenant_id: tenantId, mail_id: mailId }, r.tries + 1);
      if (out.outcome === "filed") await mark("filed");
      else if (out.outcome === "refused") await mark("refused", { why: out.note });
      // Waits by Purser's own rules: a place for a new sender, a pilot that stands still.
      else if (out.outcome === "waiting") await wait(out.note);
      else if (out.outcome === "retry") await later(out.note);
      else {
        // Not queued any more: it was filed, or refused, by another way or in the moment before a stop.
        const m = await this.d.sql.first<{ status: string; note: string | null }>("SELECT status, note FROM inbound_mail WHERE tenant_id = ? AND id = ?", [tenantId, mailId]);
        if (m?.status === "queued") await wait(out.note); else await mark(m?.status === "done" ? "filed" : "refused", { why: m?.note ?? out.note });
      }
    }
  }

  /** Why the company's own mail is not taken in at all (its agreement is not recorded), or null. Then nothing of the mailbox is read either. */
  async closed(tenantId: string): Promise<string | null> { return (await ownInvoicesRefusal(this.d.sql, tenantId, this.d.now()))?.message ?? null; }
}
