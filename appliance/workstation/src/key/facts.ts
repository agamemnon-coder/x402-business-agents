// "Your key" (Settings): what the security key opens on this laptop, in plain words, and what may be switched on.
//
// Three rules, each held by test/purser-os-your-key.test.ts:
//   1. The page shows only what the laptop read itself just now. What could not be read is null here and "Could not
//      read this." on the page; it is never guessed, and an old answer is not shown as a new one.
//   2. Nothing that can lock the owner out is switched on with one key and no recovery key on paper (loginGuard,
//      paperGuard). A claim in a file is not enough: the second key is touched, or the paper key typed, in that sitting.
//   3. A key does here only what its own getInfo says it can (canDo). A key with Purser's own firmware is not a
//      standard FIDO2 key, so every step but approvals refuses it with the reason.
// The laptop never approves a payment, and no word or button here says it does.
import { z } from "zod";
import type { KeyInfo } from "../purserKey.js";

/** The steps the owner can start (purser-key-setup@<flow>.service). A fixed list: the unit's instance is checked against it. */
export const FLOWS = ["pin", "paper", "login", "keep", "disk", "disk-off", "vault", "sign", "try", "drop", "lost"] as const;
export type Flow = (typeof FLOWS)[number];
export const FlowId = z.enum(FLOWS);

export const NOT_READ = "Could not read this.";
/** The way back for a lost key, in the same words everywhere: some laptops want Fn for F5, some do not. */
export const LOST_HOW = "At the sign-in screen, hold Ctrl and Alt and press F5. If nothing happens, hold Fn too.";
/** May a key be given a way into the disk? Not in this version. systemd asks for a key at start only through the token
 *  plugins, and with those a forgotten start PIN is asked again for ever and the paper key never (systemd 262, seen in a
 *  virtual machine); its own option for keys stops the start of every disk that has no key. The paper key comes first. */
export const KEY_AT_START = false;
export const NOT_AT_START = "Not in this version. At start, a key and your paper key do not go together yet, and the paper key comes first.";
/** Where the paper key goes at start (rootfs/usr/lib/bootc/kargs.d/20-purser-disk-ways-in.toml makes this true). */
export const PAPER_AT_START = "Start PIN forgotten? When the laptop asks for it, press Enter with nothing typed. Then it asks for a recovery key: type your paper key there, in small letters and with the dashes.";
export const NEVER_PAYS = "This laptop never approves a payment. That is always done on your phone or on the approval screen, never here.";

/** What one key can do on this laptop, from its own getInfo; `why` is the plain reason when it can not. */
export interface Can { standard: boolean; pinSet: boolean; login: boolean; disk: boolean; vault: boolean; sign: boolean; why: string | null }
export function canDo(i: Pick<KeyInfo, "purserFirmware" | "versions" | "extensions" | "options" | "algorithms">): Can {
  const no = (why: string): Can => ({ standard: false, pinSet: i.options.clientPin === true, login: false, disk: false, vault: false, sign: false, why });
  if (i.purserFirmware) return no("This key carries Purser's own test firmware. It can sign approvals, but it can not sign you in, open the disk or open your passwords. Use a normal FIDO2 key for those.");
  if (!i.versions.some((v) => /^FIDO_2_\d/.test(v))) return no("This is an older key without FIDO2. It can not be used here.");
  const pinSet = i.options.clientPin === true, secret = i.extensions.includes("hmac-secret"), es256 = !i.algorithms.length || i.algorithms.some((a) => a.alg === -7);
  // CTAP 2.0 keys do not list their algorithms: then ssh-keygen finds out, and says so.
  const ed = !i.algorithms.length || i.algorithms.some((a) => a.alg === -8);
  // A CTAP 2.0 key gives the same secret with and without its PIN, so a thief with the key could open the disk by a touch
  // alone. From 2.1 on there are two secrets, and ours is the one behind the PIN.
  const behindPin = i.versions.some((v) => v === "FIDO_2_1" || v === "FIDO_2_1_PRE" || /^FIDO_2_[2-9]$/.test(v)), opens = es256 && secret && behindPin && pinSet;
  return {
    standard: true, pinSet, login: es256, disk: opens, vault: opens, sign: ed,
    why: !pinSet ? "This key has no PIN yet. Set one first." : !secret ? "This key can not keep the secret that opens a disk or a vault (hmac-secret)." : !behindPin ? "This key is of an older kind (before FIDO 2.1): its secret does not need its PIN. It can sign you in, but it can not open the disk or your passwords." : !ed ? "This key can not make the kind of signature used here (Ed25519)." : null,
  };
}

// --- The record the setup program keeps (root writes, everyone may read): dates and counts, never an id or a secret -----
export const RECORD_FILE = "/var/lib/purser-key/record.json";
const At = z.iso.datetime();
/** How the key screen looks and sounds: the owner's own desktop settings, so it is as readable there as here. */
export const Look = z.strictObject({ sound: z.boolean(), dark: z.boolean(), contrast: z.boolean(), reader: z.boolean(), scale: z.number().min(0.5).max(3) });
export type Look = z.infer<typeof Look>;
export const PLAIN_LOOK: Look = { sound: false, dark: false, contrast: false, reader: false, scale: 1 };
export const KeyRecord = z.strictObject({
  v: z.literal(1), owner: z.string().regex(/^[a-z_][a-z0-9_-]{0,31}$/),
  /** The newest paper key: when it was last typed right, and its slot, to tell it from an older one that still works. */
  paper: z.strictObject({ at: At, slot: z.number().int().min(0).max(31) }).nullable(),
  /** On trial: a restart takes the login keys off again, until the owner unlocked with them and said to keep them. */
  login: z.strictObject({ at: At, trial: z.boolean() }).nullable(),
  disk: z.strictObject({ at: At }).nullable(),
  /** `paper`: does the paper key of now open them too? */
  vault: z.strictObject({ at: At, keys: z.number().int().min(1).max(8), paper: z.boolean() }).nullable(),
  sign: z.strictObject({ at: At, pub: z.string().max(400).regex(/^sk-ssh-ed25519@openssh\.com [A-Za-z0-9+/=]+$/) }).nullable(),
  practised: z.strictObject({ at: At, what: z.enum(["key", "paper", "both"]) }).nullable(),
  lost: z.strictObject({ at: At }).nullable(),
  /** What a lost key may still open. Set when a key is lost, cleared by the step that shuts it out: never told from dates, which a wrong clock turns round. */
  stale: z.strictObject({ disk: z.boolean(), vault: z.boolean(), sign: z.boolean() }).default({ disk: false, vault: false, sign: false }),
  used: z.strictObject({ at: At, what: z.enum(["vault", "secret", "sign", "try"]) }).nullable(),
  look: Look,
});
export type KeyRecord = z.infer<typeof KeyRecord>;
export const emptyRecord = (owner: string): KeyRecord => ({ v: 1, owner, paper: null, login: null, disk: null, vault: null, sign: null, practised: null, lost: null, stale: { disk: false, vault: false, sign: false }, used: null, look: PLAIN_LOOK });
/** The record's text, or null when it is not exactly a record. A missing
 *  file, or one of an earlier owner, is an empty record: this owner has set up nothing. */
export function parseRecord(text: string | null, owner: string): KeyRecord | null {
  if (text === null) return emptyRecord(owner);
  try { const r = KeyRecord.safeParse(JSON.parse(text)); return !r.success ? null : r.data.owner === owner ? r.data : emptyRecord(owner); } catch { return null; }
}

// --- The rule that keeps the owner in ------------------------------------------------------------------------------------
export type Verdict = { ok: true } | { ok: false; code: string; say: string };
const no = (code: string, say: string): Verdict => ({ ok: false, code, say });
/** Login may need a key only with two different keys touched, or one key and the paper key typed, in this one sitting. */
export function loginGuard(x: { enrolledBefore: number; newKeys: number; distinct: boolean; paperTyped: boolean }): Verdict {
  if (x.newKeys < 1) return no("no_key", "No key was added.");
  if (x.newKeys + x.enrolledBefore > 1 && !x.distinct) return no("same_key", "That is the same key again. A spare must be another key.");
  if (x.enrolledBefore + x.newKeys >= 2 || x.paperTyped) return { ok: true };
  return no("one_key", "With one key and no recovery key on paper, losing the key would lock you out. Nothing was changed.");
}
/** The disk and the vault get a key only after the paper key was typed and opened its own slot, in this sitting. */
export function paperGuard(x: { paperTyped: boolean }): Verdict {
  return x.paperTyped ? { ok: true } : no("no_paper", "First your recovery key on paper. Without it, losing the key would lock you out. Nothing was changed.");
}

// --- The page ------------------------------------------------------------------------------------------------------------
export interface DiskFacts { keys: number; paper: number; password: number; chipPin: boolean }
/** The slot table of purser-disk-status, if it was made in the last two minutes: an older list is not "now". */
const DiskFile = z.object({ v: z.literal(1), at: At, devices: z.array(z.object({ dev: z.string().max(64), list: z.string().max(16384), tokens: z.array(z.object({ type: z.string(), pin: z.boolean() })).max(32) })).max(16) });
export function diskFacts(text: string | null, now: Date): DiskFacts | null {
  let f; try { f = DiskFile.safeParse(JSON.parse(text ?? "null")); } catch { return null; }
  if (!f.success || f.data.devices.length !== 1) return null; // no encrypted disk, or more than one: not told apart here
  const age = now.getTime() - Date.parse(f.data.at); if (age < -5_000 || age > 120_000) return null;
  const d = f.data.devices[0]!, slots = parseSlots(d.list); if (!slots) return null;
  const n = (t: string) => slots.filter((s) => s.type === t).length;
  return { keys: n("fido2"), paper: n("recovery"), password: n("password"), chipPin: d.tokens.some((t) => t.type === "systemd-tpm2" && t.pin) };
}
/** `systemd-cryptenroll <disk>`: SLOT TYPE, one row per slot; null when any row is something else. */
export function parseSlots(out: string): { slot: number; type: string }[] | null {
  const ls = out.split("\n").map((l) => l.trim()).filter(Boolean);
  if (!/^SLOT\s+TYPE$/.test(ls[0] ?? "")) return null;
  const rows: { slot: number; type: string }[] = [];
  for (const l of ls.slice(1)) { const m = /^(\d{1,2})\s+(password|recovery|pkcs11|fido2|tpm2|other)$/.exec(l); if (!m || rows.some((r) => r.slot === Number(m[1]))) return null; rows.push({ slot: Number(m[1]), type: m[2]! }); }
  return rows;
}

export interface YourKeyInput {
  now: Date;
  /** The keys plugged in, each with its getInfo or null; null: the laptop could not look. */
  keys: { name: string; info: KeyInfo | null }[] | null;
  /** Login keys of this user in pam_u2f's mappings; null: not read. */
  loginKeys: number | null;
  disk: DiskFacts | null;
  record: KeyRecord | null;
  /** The passwords still lie under their old key file: the lock with the key is made, not yet used. */
  vaultWaits?: boolean;
  /** The passwords and the copy of their lock came from another laptop, and this one has no lock yet. */
  lockCopy?: boolean;
  /** For the tests of the step that is off now: KEY_AT_START. */
  keyAtStart?: boolean;
  /** Can paused agents be started again here (an operator key is set up)? Null: not read. */
  agentsResume?: boolean | null;
}
export type State = "on" | "off" | "wait" | "unknown";
export interface Step { id: string; flow: Flow | null; title: string; state: State; say: string; button: string | null }
export interface YourKeyView { plugged: { name: string; say: string; ok: boolean }[] | null; spare: { state: State; say: string }; used: string; steps: Step[]; next: string | null; sound: boolean | null; lost: boolean; never: string; signPub: string | null; warning: string | null; away: { title: string; say: string }; lockCopy: boolean }

/** A key is lost: whatever a key opens here may still open with it, until its own step is done again. */
export const nowLost = (r: KeyRecord, at: string): KeyRecord => ({ ...r, lost: { at }, stale: { disk: true, vault: r.vault !== null, sign: r.sign !== null } });
const USED = { vault: "to open your passwords", secret: "to show a most secret password", sign: "to sign something", try: "to practise" } as const;
export function yourKeyView(x: YourKeyInput): YourKeyView {
  const r = x.record, one = x.keys?.length === 1 ? x.keys[0]!.info : null, can = one ? canDo(one) : null;
  const paper = r ? r.paper !== null && (x.disk === null || x.disk.paper > 0) : null;
  const step = (id: string, flow: Flow, title: string, on: boolean | null, says: { on: string; off: string }, button: { on: string | null; off: string | null }): Step =>
    on === null ? { id, flow: null, title, state: "unknown", say: NOT_READ, button: null } : { id, flow, title, state: on ? "on" : "off", say: on ? says.on : says.off, button: on ? button.on : button.off };
  const n = x.loginKeys;
  const steps: Step[] = [
    step("pin", "pin", "A PIN on your key", can ? (can.standard ? can.pinSet : null) : null, { on: "This key has a PIN.", off: "This key has no PIN yet. Whoever finds it could use it." }, { on: null, off: "Set a PIN" }),
    step("paper", "paper", "Your recovery key on paper", x.disk ? x.disk.paper > 0 && paper : null,
      { on: "You typed it over from paper once, and it was right.", off: x.disk && x.disk.paper > 0 ? "There is one on this laptop. Check that the one on your paper is right." : "The way back in when a key is lost. Do this first." }, { on: "Check it again", off: x.disk && x.disk.paper > 0 ? "Check my paper" : "Make one" }),
    step("login", "login", "Sign in and unlock", n === null ? null : n > 0, { on: n === 1 ? "The sign-in and lock screens ask your password and a touch of your one key. Add a spare." : `The sign-in and lock screens ask your password and a touch of one of your ${n} keys.`, off: "Your password alone opens this laptop." }, { on: "Add a spare key", off: "Use my key" }),
    ...(x.keyAtStart ?? KEY_AT_START ? [] : [{ id: "disk", flow: null, title: "Open the disk at start", state: x.disk ? "off" as const : "unknown" as const, say: x.disk ? NOT_AT_START : NOT_READ, button: null }]),
    ...(!(x.keyAtStart ?? KEY_AT_START) ? [] : [step("disk", "disk", "Open the disk at start", x.disk ? x.disk.keys > 0 : null,
      { on: "Your key and its PIN can open the disk at start. Your other ways still work.", off: x.disk?.chipPin ? "The disk opens with your start PIN. Your key can be a second way." : "Your key can be one more way to open the disk." }, { on: "Add another key", off: "Add my key" })]),
    step("vault", "vault", "Your passwords", r ? r.vault !== null && r.vault.paper && !r.stale.vault : null, { on: "They open with your key, and the most secret ones ask for it each time.",
      off: !r?.vault ? "They open when you are signed in, without your key." : r.stale.vault ? "The lost key can still open them. Lock them again with the key you have." : "Your new paper key does not open them yet. Keep your old paper until this is done." }, { on: "Add another key", off: !r?.vault ? "Lock them with my key" : r.stale.vault ? "Lock them again" : "Use my new paper" }),
    step("sign", "sign", "Your signature", r ? r.sign !== null && !r.stale.sign : null, { on: "You can sign files and code with a touch.", off: r?.sign ? "It may belong to the key you lost. Set it up again with the key you have." : "Sign files and code, so others can see it was you." }, { on: "Use another key", off: r?.sign ? "Set it up again" : "Set up signing" }),
    step("try", "try", "Practise for a bad day", r ? r.practised !== null : null, { on: `Last practised on ${r?.practised?.at.slice(0, 10) ?? ""}.`, off: "Try your spare key and your paper once, while nothing is wrong." }, { on: "Practise again", off: "Practise now" }),
  ];
  if (n !== null && n > 0 && r?.login?.trial) steps.splice(2, 1, { id: "keep", flow: "keep", title: "Sign in and unlock", state: "off", say: "On trial. Lock the screen and unlock it, twice with each key. Then keep it. Can not get in? Restart: your password alone works again.", button: "Keep it" });
  // A lost key that still opens the disk is the disk's next step; else taking keys off is asked for, never offered.
  if (x.disk && x.disk.keys > 0 && r?.stale.disk) steps[3] = { id: "disk-lost", flow: "disk-off", title: "Open the disk at start", state: "off", say: "The lost key still has a way into the disk. Take the keys off.", button: "Take keys off" };
  else if (x.disk && x.disk.keys > 0) steps.splice(4, 0, { id: "disk-off", flow: "disk-off", title: "Take keys off the disk", state: "off", say: "For a lost key. Your start PIN and your paper key stay.", button: "Take keys off" });
  if (n !== null && n > 1) steps.push({ id: "drop", flow: "drop", title: "Is a key lost?", state: "off", say: "Keep the keys you still have, and the lost one no longer signs you in.", button: "A key is lost" });
  // From another laptop, with the copy of their lock: a new lock here would never fit them, so that step is not offered.
  const vs = steps.find((s) => s.id === "vault")!;
  if (x.lockCopy) Object.assign(vs, { flow: null, state: "off", say: "They came from another laptop, with a copy of their lock. Put it back with this laptop's paper key and the old paper or a key.", button: null });
  // The lock is made but the passwords are still under the old one: "On" would not be true yet.
  if (vs.state === "on" && x.vaultWaits) Object.assign(vs, { state: "wait", say: "One more step: open your passwords once, below on this page. Until then they still open without your key." });
  const warning = n === 1 && x.disk?.paper === 0 ? "You have one login key and no recovery key on paper. If you lose this key, you can not get in. Make the paper key now." : null;
  const plugged = x.keys === null ? null : x.keys.map((k) => { const c = k.info ? canDo(k.info) : null; return { name: k.name, ok: !!c && c.standard && c.why === null, say: c ? c.why ?? "This key can do everything on this page." : NOT_READ }; });
  const spare = n === null ? { state: "unknown" as const, say: NOT_READ } : n >= 2 ? { state: "on" as const, say: `Yes: ${n} keys can sign you in.` } : n === 1 ? { state: "wait" as const, say: "No. If you lose this key, your paper key is the only way back." } : { state: "off" as const, say: "No key signs you in yet." };
  const next = warning ? "paper" : steps.find((s) => s.state === "off" && (s.flow !== null || (s.id === "vault" && x.lockCopy)) && s.id !== "disk-off" && s.id !== "drop")?.id ?? null;
  return { plugged, spare, used: r === null ? NOT_READ : r.used ? `${r.used.at.slice(0, 16).replace("T", " ")} UTC, ${USED[r.used.what]}. Signing in is not counted here.` : "Not used here yet. Signing in is not counted.", steps, next, sound: r?.look.sound ?? null, lost: !!r?.lost && n === 0, never: NEVER_PAYS, signPub: r?.sign?.pub ?? null, warning, lockCopy: x.lockCopy === true,
    away: x.agentsResume ? { title: "The screen locks and your agents pause", say: "Put it back and nothing starts by itself. You start your agents again." }
      : { title: "The screen locks", say: x.agentsResume === false ? "Your agents go on working: they pause only when an operator key is set up, because without one nobody could start them again." : "Could not read whether your agents pause too." } };
}
