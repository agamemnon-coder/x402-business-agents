// How the owner's desk itself is set up (22 Dec 2026, from the review of its sealing): who can open it, whether names and
// invoices are sealed, and whether the seal key of before a rotation may be deleted. Read from which settings are set and
// from counts, never from a value; code answers, and the owner acts in a terminal.
import type { Words } from "./api.js";

/** `access`: Cloudflare Access can sign the owner in; `owners`: PILOT_OWNER_EMAILS names somebody; `key`: a usable PILOT_INBOX_KEY. */
export interface Doors { access: boolean; owners: boolean; key: boolean }
/** Whether the previous seal key can go: only when no stored row needs it any more. */
export interface OldKey { may_go: boolean; rows: number; says: Words }
export interface SetupRow { id: "owners" | "key" | "seal" | "old_key"; name: Words; says: Words; ok: boolean; command?: string }

export function oldKey(rows: number): OldKey {
  const one = rows === 1;
  return rows === 0
    ? { may_go: true, rows, says: { en: "The old key may go. Keep it offline for 30 days more: restoring an older copy of this desk needs it.", nl: "De oude sleutel mag weg. Bewaar hem nog 30 dagen offline: wie een oudere kopie van dit bureau terugzet, heeft hem nodig." } }
    : { may_go: false, rows, says: { en: `Not yet: ${rows} row${one ? "" : "s"} still need${one ? "s" : ""} it.`, nl: `Nog niet: ${rows} ${one ? "rij heeft" : "rijen hebben"} hem nog nodig.` } };
}

const put = (name: string) => `npx wrangler secret put ${name}`;
export function setupRows(d: Doors | null, seal: { on: boolean; previous_key: OldKey | null } | null): SetupRow[] {
  const rows: SetupRow[] = [];
  if (d) {
    const all = d.access && !d.owners;
    rows.push({
      id: "owners", name: { en: "Who may sign in", nl: "Wie mag inloggen" }, ok: !all, ...(all ? { command: put("PILOT_OWNER_EMAILS") } : {}),
      says: all ? { en: "Nobody can sign in through Access until you set this: PILOT_OWNER_EMAILS, your own address. The desk opens with its key.", nl: "Niemand kan via Access inloggen tot je dit zet: PILOT_OWNER_EMAILS, je eigen adres. Het bureau gaat open met zijn sleutel." }
        : d.access ? { en: "Only the addresses in PILOT_OWNER_EMAILS.", nl: "Alleen de adressen in PILOT_OWNER_EMAILS." }
        : { en: "Nobody: Cloudflare Access is not set. The desk opens with its key.", nl: "Niemand: Cloudflare Access is niet ingesteld. Het bureau gaat open met zijn sleutel." },
    }, {
      id: "key", name: { en: "The key of this desk", nl: "De sleutel van dit bureau" }, ok: d.key, ...(d.key ? {} : { command: put("PILOT_INBOX_KEY") }),
      says: d.key ? { en: "Its own: PILOT_INBOX_KEY.", nl: "Een eigen sleutel: PILOT_INBOX_KEY." }
        : { en: "It has none, so this part stays shut and the relay token opens the pilot requests. That token also sits on the computer that runs Purser. Set PILOT_INBOX_KEY, 32 characters or more.", nl: "Die is er niet. Dit deel blijft dus dicht en het relay-token opent de pilotaanvragen. Dat token staat ook op de computer waarop Purser draait. Zet PILOT_INBOX_KEY, 32 tekens of meer." },
    });
  }
  if (seal) {
    rows.push({ id: "seal", name: { en: "Names and invoices", nl: "Namen en facturen" }, ok: seal.on, ...(seal.on ? {} : { command: put("PILOT_SEAL_KEY") }), says: seal.on ? { en: "Sealed before they are stored.", nl: "Versleuteld voordat ze worden bewaard." } : { en: "Stored unsealed. Set PILOT_SEAL_KEY.", nl: "Onversleuteld bewaard. Zet PILOT_SEAL_KEY." } });
    if (seal.previous_key) rows.push({ id: "old_key", name: { en: "The seal key from before", nl: "De vorige sleutel" }, ok: true, says: seal.previous_key.says, ...(seal.previous_key.may_go ? { command: "npx wrangler secret delete PILOT_SEAL_KEY_PREVIOUS" } : {}) });
  }
  return rows;
}
