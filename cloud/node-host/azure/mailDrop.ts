// The drop: a container in Blob Storage where whoever receives mail puts each message as a file, <company>/<name>.eml, and
// from where it goes to the Worker's own email() handler (cloud/src/worker.ts), as if Cloudflare Email Routing had brought it.
//
// Nothing in it is read before Microsoft Defender for Storage scanned that very version and found no threat. Two say so:
//   the result   Defender's own message for each scan (Event Grid, onto the queue mail-scans): the blob's address, the ETag of
//                the version scanned, and its SHA-256. A message only asks: "look at this one"
//   the tag      what stands on the blob itself, looked up here. Tags alone are not enough: Microsoft says of them that
//                whoever may write tags can change them
//   learn.microsoft.com/azure/defender-for-cloud/defender-for-storage-configure-malware-scan (read 29 Dec 2026)
// Then it is read with If-Match on that ETag. An ETag is new with each write and never comes back, and tags do not change it
// (Set Blob Tags), so what the tag was read of, what is read, and what was scanned are one version; where the message carries
// the SHA-256, the bytes are held to it too. The server's identity is refused everything else by Azure itself
// (the condition in infra/azure/services/mail.bicep).
//
// Infected, not scanned, changed since, or unclear: not read, said in the log as an error, and left where it is for a person.
//
// A message is given up after nine attempts, about eighteen minutes: a store that was away for longer would leave a clean
// invoice lying until Azure deletes it. So Defender's word on a version is written down before anything else is asked, and
// stays until it is known what became of that mail. Once an hour sweep() hands on again what still lies there with such a word
// on that very version and a clean tag, by the same way and the same looks. A tag alone does not do it. It counts and says
// the rest, so a file no message ever came for is seen too.
//
// Nobody vouches for who sent it. At Cloudflare the receiving server writes its SPF, DKIM and DMARC results on top of the
// mail, and the Worker trusts the topmost. Here a file can hold such lines in Cloudflare's name and no server stood above
// them, so one of our own goes on top that says "none": every such mail is of an unproven sender, and its invoice is held.
import { z } from "zod";
import type { QueuedMessage } from "../../src/edge/inbox.js";
import type { InboundEmail } from "../../src/mail.js";
import { logEvent } from "../../src/log.js";
import type { TokenSource } from "../managedIdentity.js";
import { sha256, type Call } from "./mailBus.js";

/** What a token for Blob Storage is asked for. */
export const STORAGE_RESOURCE = "https://storage.azure.com/";
/** As cloud/src/mail.ts MAX_MAIL_BYTES: a larger one would be refused there, so it is not even read. */
export const MAX_DROPPED_BYTES = 25 * 1024 * 1024;
/** Put on top of every mail from the drop; see above. The name is one that can belong to nobody (RFC 2606). */
export const NOBODY_CHECKED = "Authentication-Results: mail-drop.invalid; none\r\n";

/** Defender's word that this version is clean, by the SHA-256 of the file's name: the name may be a person's. */
export interface CleanVersion { file: string; etag: string; sha256: string | null }
/** Those words, for as long as it is not known what became of the mail. */
export interface CleanNotes { add(v: CleanVersion): Promise<void>; of(file: string, etag: string): Promise<CleanVersion | null>; remove(file: string, etag: string): Promise<void> }

export interface DropOptions {
  /** https://<account>.blob.core.windows.net/<container> */
  container: string;
  /** The domain of the companies' addresses: <company>@<domain>. */
  domain: string;
  token: TokenSource;
  /** The Worker's email(), with its bindings. */
  email: (m: InboundEmail) => Promise<void>;
  /** What became of this very mail, by the SHA-256 of what email() is given, when the company has it already; null: it is new. */
  known: (company: string, sha256: string) => Promise<string | null>;
  /** Where Defender's word on a file that waits is kept. */
  clean: CleanNotes;
  fetch?: Call;
  now?: () => number;
  timeoutMs?: number;
}

export interface MailDrop {
  /** One of Defender's results: the mail it is about is handed on, or not and said. */
  take(m: QueuedMessage): Promise<void>;
  /** What has lain there for an hour: handed on again where Defender said that it is clean and nobody knows what became of it; the rest is counted by its verdict and said. */
  sweep(stop?: AbortSignal): Promise<Record<string, number>>;
}

export const CONTAINER = /^https:\/\/[a-z0-9]{3,24}\.blob\.core\.windows\.net\/[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/;
/** The company as cloud/src/mail.ts slugOf reads one, and a name that is the same however it is written in an address. */
const NAME = /^([a-z0-9][a-z0-9-]{1,40})\/[A-Za-z0-9_-]{1,100}\.eml$/;
const CLEAN = "no threats found";
/** Microsoft writes the key with a small and with a capital S; it is compared without either. */
const VERDICT_TAG = "malware scanning scan result";
const VERSION = "2023-11-03";
/** The tag is written beside the message, not before it. */
const TAG_LATER_SECONDS = 60;
const LIES_LONG_MS = 3_600_000;
const MAX_XML = 8 * 1024 * 1024;
/** 5,000 files each. More than that in the drop is said as it is. */
const PAGES = 10;

const ScanResult = z.object({
  eventType: z.literal("Microsoft.Security.MalwareScanningResult"),
  data: z.object({
    blobUri: z.string().max(2_000),
    eTag: z.string().regex(/^"?0x[0-9A-F]{1,32}"?$/i),
    scanResultType: z.string().max(100),
    scanResultDetails: z.object({ sha256: z.string().max(200).nullish(), notScannedReason: z.string().max(2_000).nullish() }).nullish(),
  }),
});
/** For ./mailConsumer.ts: the body as Defender's result, or null. */
export const readScanResult = (body: unknown): unknown => { const r = ScanResult.safeParse(body); return r.success ? r.data : null; };

/** As Blob Storage writes one, 0x8DD..., without the quotes: it is compared letter by letter there. */
const plainTag = (etag: string | null): string => (etag ?? "").replace(/^"|"$/g, "").toUpperCase().replace(/^0X/, "0x");
/** The verdict among a blob's tags: null when there is none, "unclear" when it cannot be told. */
function verdictOf(xml: string): string | null {
  const all = [...xml.matchAll(/<Tag>\s*<Key>([^<]*)<\/Key>\s*<Value>([^<]*)<\/Value>\s*<\/Tag>/g)];
  if (all.length !== xml.split("<Tag>").length - 1) return "unclear";
  const mine = all.filter((t) => t[1]!.trim().toLowerCase() === VERDICT_TAG);
  return mine.length === 0 ? null : mine.length === 1 ? mine[0]![2]!.trim().toLowerCase() : "unclear";
}

/** The answer's bytes, or null when there are more than `most`: never held in memory past that. */
async function upTo(r: Response, most: number): Promise<Uint8Array | null> {
  if (Number(r.headers.get("content-length") ?? 0) > most) { await r.body?.cancel().catch(() => undefined); return null; }
  const parts: Uint8Array[] = [];
  let n = 0;
  for await (const part of (r.body ?? []) as AsyncIterable<Uint8Array>) {
    n += part.byteLength;
    if (n > most) return null;
    parts.push(part);
  }
  return Buffer.concat(parts);
}

export function mailDrop(o: DropOptions): MailDrop {
  if (!CONTAINER.test(o.container)) throw new Error("the drop's address is not one container of Azure's over https");
  const call = o.fetch ?? ((url: string, init: RequestInit) => fetch(url, init)), now = o.now ?? Date.now;

  /** Asks the store; null when the blob is not there any more. */
  const ask = async (what: string, method: string, path: string, headers: Record<string, string> = {}): Promise<Response | null> => {
    const authorization = `Bearer ${await o.token.get()}`;
    let r: Response;
    try {
      r = await call(o.container + path, { method, redirect: "error", signal: AbortSignal.timeout(o.timeoutMs ?? 60_000), headers: { authorization, "x-ms-version": VERSION, "x-ms-date": new Date(now()).toUTCString(), ...headers } });
    } catch (e) { throw new Error(`the drop could not be ${what}: no answer (${e instanceof Error ? e.name : "unknown"})`, { cause: e }); }
    if (r.ok || r.status === 412) return r;
    const code = r.headers.get("x-ms-error-code") ?? "";
    await r.body?.cancel().catch(() => undefined);
    if (r.status === 401) o.token.forget();
    if (r.status === 404 && code === "BlobNotFound") return null;
    throw new Error(`the drop could not be ${what}: it answered ${r.status}${/^\w{1,80}$/.test(code) ? ` ${code}` : ""}`);
  };

  /** A file by the start of its name's SHA-256: the name is whoever put it there's, and may be a person's. */
  const say = (level: "warn" | "error" | "info", event: string, name: string, more: Record<string, unknown> = {}): void => { logEvent(level, event, { file: sha256(name).slice(0, 12), ...more }); };

  /** One at a time: a message and the hourly look may be about the same file. */
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => { const r = last.then(run); last = r.catch(() => undefined); return r; };

  const take = async (m: QueuedMessage): Promise<void> => {
    const { data: scan } = ScanResult.parse(m.body);
    const name = scan.blobUri.startsWith(`${o.container}/`) ? scan.blobUri.slice(o.container.length + 1) : null;
    const company = name === null ? null : NAME.exec(name)?.[1];
    // Another container, or a name no company's address comes out of: not read, whatever its verdict.
    if (name === null || !company) { say("error", "mail_drop_no_company", name ?? scan.blobUri); m.ack(); return; }
    const verdict = scan.scanResultType.trim().toLowerCase();
    if (verdict !== CLEAN) {
      const code = /^SAM\d{6}/.exec(scan.scanResultDetails?.notScannedReason ?? "")?.[0];
      say("error", verdict === "malicious" ? "mail_drop_infected" : "mail_drop_not_scanned", name, { company, ...(code ? { code } : {}) });
      m.ack();
      return;
    }
    const scanned = scan.scanResultDetails?.sha256?.trim().toLowerCase() ?? "", v: CleanVersion = { file: sha256(name), etag: plainTag(scan.eTag), sha256: /^[0-9a-f]{64}$/.test(scanned) ? scanned : null };
    await o.clean.add(v);
    if (await inTurn(() => handOn(name, company, v, m.attempts)) === "no_tag") { m.retry({ delaySeconds: TAG_LATER_SECONDS }); return; }
    await o.clean.remove(v.file, v.etag);
    m.ack();
  };

  /** A version Defender's message called clean, to the Worker. "left": it stays in the drop and is not to be tried again. Throws when that is not known. */
  const handOn = async (name: string, company: string, v: CleanVersion, attempts?: number): Promise<"over" | "left" | "no_tag"> => {
    const gone = (): "over" => { say("info", "mail_drop_gone", name, { company }); return "over"; };
    // A new version has a scan and a message of its own.
    const changed = (): "left" => { say("error", "mail_drop_changed", name, { company }); return "left"; };

    const tags = await ask("asked for the verdict", "GET", `/${name}?comp=tags`);
    if (!tags) return gone();
    const xml = tags.ok ? await upTo(tags, 64 * 1024) : null, tagged = xml === null ? "unclear" : verdictOf(new TextDecoder().decode(xml));
    if (tagged === null) { say("warn", "mail_drop_no_tag_yet", name, { company, attempts }); return "no_tag"; }
    if (tagged !== CLEAN) { say("error", "mail_drop_verdicts_differ", name, { company }); return "left"; }

    const exactly = { "if-match": `"${v.etag}"` };
    const got = await ask("read", "GET", `/${name}`, exactly);
    if (!got) return gone();
    if (got.status !== 200 || plainTag(got.headers.get("etag")) !== v.etag) { await got.body?.cancel().catch(() => undefined); return changed(); }
    const bytes = await upTo(got, MAX_DROPPED_BYTES - NOBODY_CHECKED.length);
    if (!bytes) { say("error", "mail_drop_too_large", name, { company }); return "left"; }
    if (v.sha256 !== null && v.sha256 !== sha256(bytes)) return changed();

    // Twice the same mail is one: the Worker keeps it under the SHA-256 of these bytes, so nothing of this file's name or of
    // the time goes into them.
    const raw = Buffer.concat([Buffer.from(NOBODY_CHECKED, "latin1"), bytes]);
    // The Worker takes one it has without a word, whatever became of it. A mail that was given up is not filed by the same file
    // again, so that is said, and the file stays: it may be the only copy left.
    const before = await o.known(company, sha256(raw));
    if (before === "refused") { say("error", "mail_drop_refused_before", name, { company }); return "left"; }
    let refused: string | null = null;
    await o.email({ from: "", to: `${company}@${o.domain}`, raw, rawSize: raw.byteLength, setReject: (why) => { refused = why; } });
    if (refused !== null) { say("error", "mail_drop_refused", name, { company, why: refused }); return "left"; }
    // The Worker has it, encrypted. Only this version goes; without an answer the message comes again, and the Worker knows the mail.
    await (await ask("emptied", "DELETE", `/${name}`, exactly))?.body?.cancel().catch(() => undefined);
    say("info", before === null ? "mail_drop_taken" : "mail_drop_had_already", name, { company });
    return "over";
  };

  /** Whether the hourly look got a file out of the drop. Tried is only one with Defender's own word on this very version; that word is gone once it is known what became of the mail. */
  const again = async (name: string, etag: string): Promise<boolean> => {
    const company = NAME.exec(name)?.[1], v = company ? await o.clean.of(sha256(name), etag) : null;
    if (!company || !v) return false;
    const how = await inTurn(() => handOn(name, company, v));
    if (how !== "no_tag") await o.clean.remove(v.file, v.etag);
    return how === "over";
  };

  const sweep = async (stop?: AbortSignal): Promise<Record<string, number>> => {
    const found: Record<string, number> = {};
    let marker = "", more = false;
    for (let page = 0; page < PAGES; page++) {
      const r = await ask("listed", "GET", `?restype=container&comp=list&include=tags${marker && `&marker=${encodeURIComponent(marker)}`}`);
      const xml = r?.ok ? await upTo(r, MAX_XML) : null, text = xml ? new TextDecoder().decode(xml) : "";
      if (!text.includes("<EnumerationResults")) throw new Error("the drop could not be listed: its answer cannot be read");
      for (const blob of text.split("<Blob>").slice(1)) {
        if (stop?.aborted) return found;
        const written = Date.parse(/<Last-Modified>([^<]+)<\/Last-Modified>/.exec(blob)?.[1] ?? "");
        // One whose time cannot be read is counted: better one too many than one unseen.
        if (now() - written < LIES_LONG_MS) continue;
        const v = verdictOf(blob), name = /<Name>([^<]+)<\/Name>/.exec(blob)?.[1] ?? "";
        if (v === CLEAN) {
          try { if (await again(name, plainTag(/<Etag>([^<]+)<\/Etag>/.exec(blob)?.[1] ?? null))) continue; } catch (e) { say("warn", "mail_drop_not_handed_on", name, { error: e instanceof Error ? e.message.slice(0, 300) : "unknown" }); }
        }
        const as = v === null ? "no_verdict" : v === CLEAN ? "not_taken" : v === "malicious" ? "infected" : "not_scanned";
        found[as] = (found[as] ?? 0) + 1;
      }
      marker = /<NextMarker>([^<]+)<\/NextMarker>/.exec(text)?.[1]?.replaceAll("&amp;", "&") ?? "";
      more = marker !== "";
      if (!more) break;
    }
    // A line for each verdict: an infected file that nobody removed must not hide an invoice that was not taken (monitor/look.kql).
    for (const [verdict, files] of Object.entries(found)) logEvent("error", "mail_drop_waits", { verdict, files, ...(more ? { more: true } : {}) });
    return found;
  };

  return { take, sweep };
}
