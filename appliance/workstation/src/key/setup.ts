// The steps behind the buttons of "Your key", run by root's setup program (bin/purser-key-setup.ts) with the owner in
// front of the key screen (./screen.ts). Each step reads the state now, does one thing, reads again, and says what is
// true. What holds in every step, each with a test of the refusal (test/purser-os-key-setup.test.ts):
//   - A PIN goes only to the key it was typed for: a key that left the port since then stops the step. After a refusal
//     the owner is asked; nothing here tries again by itself.
//   - No step that could lock the owner out ends "on" without the proof ./facts.ts asks for, made in the same sitting.
//   - No slot of the disk is ever removed, but in "disk-off", which the owner starts, proves with the paper key and
//     confirms; and that takes key slots only.
//   - Waiting is free: a touch not given in time costs nothing and is asked again only when the owner says so.
import { randomBytes } from "node:crypto";
import { canDo, loginGuard, LOST_HOW, NOT_AT_START, nowLost, PAPER_AT_START, paperGuard, type Can, type Flow, type KeyRecord, type Verdict } from "./facts.js";
import { plainText, type Screen, type View } from "./screen.js";
import { DISK_RP, handleOf, LOGIN_RP, mappingsOf, paperKey, VAULT_RP, withMappings, type KeyTools, type PluggedKey, type Res } from "./tools.js";
import { addDoor, make, openDeep, openDoor, ownPub, paperSecret, setPaper, type Secrets, type VaultDoors } from "./vaultKey.js";

/** The files of this machine the steps read and write, all root's. A read throws when the file is there but unreadable. */
export interface Host {
  user: string; now: () => Date;
  /** May a key get a way into the disk (facts.ts KEY_AT_START)? */
  keyAtStart: boolean;
  /** `kept`: the owner's line as this laptop keeps it, whichever version of the system is started; null: never set up. */
  mappings: { read: () => string; write: (text: string) => void; kept: () => string | null };
  /** Keep the removed login lines for the owner's helper: root only, never shown. */
  setAside: (lines: string) => void;
  record: { read: () => KeyRecord | null; write: (r: KeyRecord) => void };
  doors: { read: () => VaultDoors | null | "none"; write: (d: VaultDoors) => void };
  signer: { file: string; there: () => boolean; pub: () => string | null; discard: () => void; aside: () => void; back: () => void };
}
export interface Deps { tools: KeyTools; screen: Screen; host: Host }
class Cancelled extends Error {}
export class Stop extends Error {}
const NOTHING = "Nothing was changed.";
const stop = (say: string): never => { throw new Stop(say); };
const need = (v: Verdict) => { if (!v.ok) stop(v.say); };
const TOUCH = "Touch the metal part of your key when it blinks. There is no hurry.";

export function keySteps({ tools, screen, host }: Deps) {
  const at = () => host.now().toISOString();
  const say = async (v: View) => { const r = await screen.ask(v); if (r.t === "cancel") throw new Cancelled(); return r; };
  const choose = async (title: string, lines: string[], primary: string, second?: string) => (await say({ kind: "choice", title, say: lines, primary, second })).t === "second" ? "second" as const : "first" as const;
  const text = async (v: View) => { const r = await say(v); return r.t === "text" ? r.text : null; };
  const note = (f: (r: KeyRecord) => KeyRecord) => { const r = host.record.read(); if (r) host.record.write(f(r)); };

  const quietly = (f: () => void) => { try { f(); } catch { /* told by the page, which reads what is there */ } };
  /** Exactly one key, and one this step can use. The pam tool takes the first key it finds, so two at once is not an option. */
  async function oneKey(can: (c: Can) => boolean, first = "Put your key in"): Promise<PluggedKey> {
    for (let asked = false; ;) {
      const ks = await tools.keys(); if (ks === null) return stop("The laptop could not look for keys. " + NOTHING);
      if (ks.length === 0) {
        const kept = asked ? await tools.keptOut() : [];
        await choose(first, !asked ? ["Put it in a USB port of this laptop."] : kept.length ? [`The laptop keeps a USB device out (${kept.join(", ")}). It lets in only what it knows.`, "If that is your key: press Esc, open a Terminal, type run0 purser-usb-enrol, and choose its number. If it is a YubiKey, first switch its keyboard off (OTP).", "In Lockdown Mode a key that was taken out works again after a restart with the key in."] : ["The laptop sees no key yet. Take it out, put it in again, or try another port. Esc stops this step."], "It is in");
        asked = true; continue;
      }
      if (ks.length > 1) { await choose("There is more than one key in", ["Leave in only the key you want to use now."], "Done"); continue; }
      const i = await tools.info(ks[0]!.dev);
      if (!i) return stop("This key does not answer like a normal FIDO2 key, so it can not be used for this. A key with Purser's own test firmware can only sign approvals. " + NOTHING);
      const c = canDo(i); if (!can(c)) return stop(`${c.why ?? "This key can not do this."} ${NOTHING}`);
      return ks[0]!;
    }
  }
  const same = async (k: PluggedKey) => { const ks = await tools.keys(); return ks?.length === 1 && ks[0]!.dev === k.dev && ks[0]!.plug !== null && ks[0]!.plug === k.plug; };
  const swapped = () => stop("The key was taken out halfway, so its PIN was not sent. Start again. " + NOTHING);

  /** A touch, asked again only when the owner says so. With `k`, only while that very key is still in. */
  async function touch<T>(title: string, lines: string[], work: (s: AbortSignal) => Promise<Res<T>>, k?: PluggedKey): Promise<Res<T>> {
    for (;;) {
      if (k && !(await same(k))) return swapped();
      const r = await screen.touch({ title, say: lines }, work);
      if (r.t !== "done") throw new Cancelled();
      if (r.v.ok || r.v.why !== "timeout") return r.v;
      await choose("Not touched yet", ["That is fine. Nothing was changed and no try was lost.", "Take your time, then start the light again."], "Start again");
    }
  }
  /** The PIN, typed by the owner, for one use. A wrong one is theirs to try again; the tries left are the key's own words. */
  async function withPin<T>(k: PluggedKey, why: string, title: string, work: (pin: string, s: AbortSignal) => Promise<Res<T>>, lines = [TOUCH]): Promise<{ v: T; pin: string }> {
    let before = [why];
    for (;;) {
      const tries = (await tools.info(k.dev))?.tries ?? null;
      if (tries === 0) return stop("This key's PIN is blocked. The key says there are no tries left. Use your other key or your paper key. " + NOTHING);
      const pin = await text({ kind: "pin", title: "Type your key's PIN", say: before, primary: "Go on", tries });
      if (pin === null) continue;
      if (Buffer.byteLength(pin) < 4 || Buffer.byteLength(pin) > 63) { before = ["A key's PIN has 4 to 63 characters. This was not sent to the key."]; continue; }
      const r = await touch(title, lines, (s) => work(pin, s), k);
      if (r.ok) return { v: r.v, pin };
      if (r.why === "pin_wrong") { before = ["That was not this key's PIN."]; continue; }
      if (r.why === "pin_paused") return stop("The key wants a pause after wrong PINs. Take it out, put it back in, and start again when you are sure of the PIN. " + NOTHING);
      if (r.why === "pin_blocked") return stop("This key's PIN is blocked now. Use your other key or your paper key. " + NOTHING);
      return stop("The key did not do this. " + NOTHING);
    }
  }

  // --- Paper --------------------------------------------------------------------------------------------------------------
  const theDisk = async () => (await tools.disk()) ?? stop("This laptop's disk is not locked in a way this page knows, so there is no paper key for it. " + NOTHING);
  const slotsOf = async (disk: string) => (await tools.slots(disk)) ?? stop("The laptop could not read how the disk opens. " + NOTHING);
  /** The paper key, typed over and tried on the disk's own recovery slot. Wrong typing costs nothing. */
  /** `older`: another paper key was made after this one. It still opens the disk, but it is not the one to build on. */
  async function typePaper(why: string, o: { slots?: number[]; again?: () => Promise<void> } = {}): Promise<{ p: string; older: boolean }> {
    const disk = await theDisk(), rec = o.slots ?? (await slotsOf(disk)).filter((s) => s.type === "recovery").map((s) => s.slot);
    if (!rec.length) return stop("There is no paper key for this laptop yet. Make one first. " + NOTHING);
    for (let lines = [why]; ;) {
      const r = await say({ kind: "paper", title: "Type your paper key", say: lines, primary: "Check it", ...(o.again ? { second: "Show it again" } : {}) });
      if (r.t === "second" && o.again) { await o.again(); continue; }
      const p = r.t === "text" ? paperKey(r.text) : null;
      if (!p) { lines = ["That is not a whole paper key yet. It has 64 letters in 8 groups. Wrong typing costs nothing."]; continue; }
      for (const slot of rec) if (await tools.opens(disk, slot, p)) {
        const now = host.record.read()?.paper?.slot, older = !o.slots && now !== undefined && now !== slot && rec.includes(now);
        // Only a date: a full disk must not stand between a right paper key and the owner.
        if (!older) quietly(() => note((r) => ({ ...r, paper: { at: at(), slot } })));
        return { p, older };
      }
      lines = ["That paper key does not open this laptop. Look again for letters that are alike. Wrong typing costs nothing."];
    }
  }
  async function paper(): Promise<string> {
    const disk = await theDisk(), before = await slotsOf(disk);
    if (before.some((s) => s.type === "recovery") && (await choose("Your recovery key on paper", ["This laptop has a paper key. Do you have the paper?"], "Yes, check it", "No, make a new one")) === "first") {
      const { p, older } = await typePaper("Read it from your paper. The laptop checks it and changes nothing."), pw = paperOpensVault(p);
      if (older) return `This is an older paper key. It still opens the disk, but a newer one was made. Check the newer one.${pw ? " Keep this one too: your passwords still need it." : ""}`;
      note((r) => ({ ...r, ...(r.vault && pw !== null ? { vault: { ...r.vault, paper: pw } } : {}) }));
      return pw === false ? "This paper key opens the disk, but not your passwords: those still need an older paper key. Choose Use my new paper on the page Your key." : "Your paper key is right. Does your paper have the 7 dashes between the groups? If not, write them in: when the laptop starts, it takes the key only in small letters and with the dashes. Keep it away from the laptop.";
    }
    if (!before.some((s) => s.type === "password" || s.type === "recovery")) return stop("The disk opens only with your start PIN or a key, and this page can not make a paper key with those yet. " + NOTHING);
    await choose("Take a pen and paper", ["The laptop shows a new recovery key once, here only. You write it down and type it over.", "Do not take a photo of it."], "I have pen and paper");
    let unlock: string | null = null;
    for (let lines = ["Type the long password you chose for the disk when this laptop was set up."]; unlock === null;) {
      const t = await text({ kind: "pin", title: "Your disk password", say: lines, primary: "Go on" }); if (t === null) continue;
      unlock = await tools.opens(disk, null, t) ? t : paperKey(t) && await tools.opens(disk, null, paperKey(t)!) ? paperKey(t) : null;
      lines = ["That does not open the disk. Wrong typing costs nothing."];
    }
    // Its date must be noted later. A disk too full for that is found now, before a paper key is made that nobody has.
    const r0 = host.record.read(); if (!r0) return stop("The laptop could not read its own notes about your key. " + NOTHING);
    try { host.record.write(r0); } catch { return stop("The laptop's disk is full or can not be written. Make room first. " + NOTHING); }
    const made = await tools.addPaper(disk, unlock), after = await slotsOf(disk), fresh = after.filter((s) => !before.some((b) => b.slot === s.slot));
    if (!made || fresh.length !== 1 || fresh[0]!.type !== "recovery") return stop("The new paper key was not made as it should. Your old ways in still work. Start again later.");
    const show = async () => { await say({ kind: "show", title: "Write this down", say: ["Write down all 8 groups in small letters, with the dashes between them. When the laptop starts, it takes the key only like that. After this step nobody can see it again, not even you.", "Write this under it: Lost key? Sign-in screen: Ctrl + Alt + F5, or with Fn too."], secret: made, primary: "I wrote it down" }); };
    let p: string;
    try {
      await show(); ({ p } = await typePaper("Now type it over from your paper. This proves the paper is right.", { slots: [fresh[0]!.slot], again: show }));
    } catch (e) { if (!(e instanceof Cancelled)) throw e; return stop("You stopped before the paper was checked. If you did not write it all down, make a new one. Your old ways in still work."); }
    // The passwords have a paper door of their own. Say so at once: an owner who trusts the new paper would lose them.
    const now = host.doors.read();
    note((r) => ({ ...r, ...(r.vault ? { vault: { ...r.vault, paper: false } } : {}) }));
    if (now !== "none") {
      if (now === null || (await choose("One more thing: your passwords", ["They still open with your old paper key only. Change that now, with your key or the old paper."], "Change it now", "Later")) === "second") return "Your new paper key opens the disk, but not your passwords yet. Keep the old paper until you choose Use my new paper on the page Your key.";
      // The date stays: a key lost since then still has its door, and only the passwords' own step takes it away.
      host.doors.write(setPaper(now, await otherWayIn(now, "Your passwords"), p)); note((r) => ({ ...r, ...(r.vault ? { vault: { ...r.vault, paper: true } } : {}) }));
      return "Your new paper key opens the disk and your passwords. Now open Passwords once, then make a new backup of your files. Keep the old paper until both are done: older backups still need it, or a key.";
    }
    return "Your paper key works. Keep it away from the laptop, somewhere you can reach on a bad day.";
  }

  // --- Sign in ------------------------------------------------------------------------------------------------------------
  /** Is this key one of these? Not knowing is a stop: a spare that is not surely another key is no spare. */
  async function isOneOf(k: PluggedKey, rp: string, creds: string[]): Promise<string | null> {
    for (const c of creds) { const h = await tools.holds(k.dev, rp, c); if (h === null) return stop("The laptop could not tell your keys apart. " + NOTHING); if (h) return c; }
    return null;
  }
  async function otherKey(have: string[], ask: string): Promise<PluggedKey> {
    for (;;) {
      const k = await oneKey((c) => c.login && c.pinSet, ask);
      if (!(await isOneOf(k, LOGIN_RP, have.map(handleOf)))) return k;
      await choose("This key is already in use here", ["A spare must be another key. Take this one out and put the other one in."], "It is in");
    }
  }
  async function enrol(k: PluggedKey, title: string): Promise<string> {
    const { v } = await withPin(k, "The key needs it once, to be added.", title, (pin, s) => tools.makeLogin(host.user, pin, s));
    if ((await tools.holds(k.dev, LOGIN_RP, handleOf(v))) !== true) return stop("The key was added but did not answer the check. " + NOTHING);
    return v;
  }
  async function login(): Promise<string> {
    const had = mappingsOf(host.mappings.read(), host.user); if (had.length >= 8) return stop("Eight keys can sign you in already. " + NOTHING);
    // A spare opens the same door, so whoever adds one shows a way in they have already, not only the password.
    if (had.length && (await choose("First a way in you have", ["This proves it is you who adds a key."], "A key I have", "My paper key")) === "second") await typePaper("The laptop checks it first.");
    else if (had.length) {
      const k0 = await oneKey((c) => c.login, "Put a key in that signs you in now"), cred = await isOneOf(k0, LOGIN_RP, had.map(handleOf)); if (!cred) return stop("This key does not sign you in here. " + NOTHING);
      const r = await touch("Touch your key", [TOUCH], (s) => tools.touchLogin(k0.dev, cred, s)); if (!r.ok) return stop("The key did not answer. " + NOTHING);
    }
    const k = await otherKey(had, had.length ? "Put your spare key in" : "Put your key in"), made = [await enrol(k, "Touch your key")];
    let paperTyped = false;
    if (!had.length) {
      if ((await choose("What if you lose this key?", ["You need one more way in before this is switched on: a second key, or your recovery key on paper."], "I have a second key here", "I have my paper key")) === "first") {
        made.push(await enrol(await otherKey(made, "Put the second key in"), "Touch the second key"));
      } else { await typePaper("This proves you can get back in without the key."); paperTyped = true; }
    }
    need(loginGuard({ enrolledBefore: had.length, newKeys: made.length, distinct: true, paperTyped }));
    // Read again just before writing: another program may have changed the file meanwhile.
    const now = host.mappings.read(); if (mappingsOf(now, host.user).join(":") !== had.join(":")) return stop("The list of keys changed while you were busy. " + NOTHING);
    // The record goes first: if the laptop stops in between, a restart still ends the trial.
    const trial = !had.length || host.record.read()?.login?.trial === true;
    if (!host.record.read()) return stop("The laptop could not read its own notes about your key. " + NOTHING);
    note((r) => ({ ...r, login: { at: at(), trial } }));
    host.mappings.write(withMappings(now, host.user, [...had, ...made]));
    if (mappingsOf(host.mappings.read(), host.user).length !== had.length + made.length) return stop("The laptop could not save your key as it should. Do not lock the screen yet. Ask your helper.");
    return `${had.length + made.length === 1 ? "The sign-in and lock screens ask your key from now on, after your password." : `${had.length + made.length} keys can sign you in now, after your password.`} ${trial ? "This is a trial. Lock the screen and unlock it, twice with each key, then choose Keep it. If you can not get in, restart: your password alone works again." : "Try it now: lock the screen and unlock it."} Lost a key later? ${LOST_HOW}`;
  }
  async function keep(): Promise<string> {
    if (!host.record.read()?.login?.trial) return stop("No key is on trial. " + NOTHING);
    let left = mappingsOf(host.mappings.read(), host.user).map(handleOf); if (!left.length) return stop("No key signs you in now. " + NOTHING);
    const count = left.length;
    await choose("Did it work?", ["Keep it only if you locked the screen and unlocked it, twice with each key.", "After this a restart no longer brings back your password alone."], "Yes, it worked each time");
    for (let ask = "Put your key in"; left.length; ask = "Put your other key in") {
      const k = await oneKey((c) => c.login, ask), cred = await isOneOf(k, LOGIN_RP, left);
      if (!cred) { await choose("Now your other key", ["This one is done, or it does not sign you in here. Put the other one in."], "It is in"); continue; }
      const r = await touch("Touch your key", [TOUCH], (s) => tools.touchLogin(k.dev, cred, s)); if (!r.ok) return stop("The key did not answer. It stays on trial.");
      left = left.filter((c) => c !== cred);
    }
    // The trial was the last thing between one key and a lost owner: the rule is asked again here, with what is there now.
    const paperTyped = count === 1; if (paperTyped) await typePaper("You keep one key only, so your paper key must work.");
    need(loginGuard({ enrolledBefore: 0, newKeys: count, distinct: true, paperTyped }));
    note((r) => ({ ...r, login: { at: at(), trial: false } }));
    return `Kept. The sign-in and lock screens ask your password and one of your keys now. Lost a key? ${LOST_HOW}`;
  }
  /** A key is gone and the owner still has another: only the keys touched now go on signing in. */
  async function drop(): Promise<string> {
    const had = mappingsOf(host.mappings.read(), host.user), kept: string[] = []; if (had.length < 2) return stop(`There is no second key to keep. ${LOST_HOW} ${NOTHING}`);
    await choose("Which keys do you still have?", ["Put them in one after the other and touch each. Every other key then no longer signs you in."], "Start");
    for (;;) {
      const k = await oneKey((c) => c.login, "Put a key in that you still have"), cred = await isOneOf(k, LOGIN_RP, had.map(handleOf));
      if (!cred) return stop("This key does not sign you in here. " + NOTHING);
      const line = had.find((c) => handleOf(c) === cred)!;
      if (!kept.includes(line)) { const r = await touch("Touch your key", [TOUCH], (s) => tools.touchLogin(k.dev, line, s)); if (!r.ok) return stop("The key did not answer. " + NOTHING); kept.push(line); }
      if (kept.length === had.length) return stop("You have all your keys. " + NOTHING);
      if ((await choose("Do you have another key here?", ["If so, put it in now in place of this one."], "No, that is all", "Another one is in")) === "first") break;
    }
    const paperTyped = kept.length === 1; if (paperTyped) await typePaper("With one key left, your paper key must work.");
    need(loginGuard({ enrolledBefore: 0, newKeys: kept.length, distinct: true, paperTyped }));
    const now = host.mappings.read(); if (mappingsOf(now, host.user).join(":") !== had.join(":")) return stop("The list of keys changed while you were busy. " + NOTHING);
    // Noted first: if the laptop stops in between, the page still says what the lost key opens.
    note((r) => nowLost(r, at()));
    host.setAside(`${host.user}:${had.filter((c) => !kept.includes(c)).join(":")}`); host.mappings.write(withMappings(now, host.user, kept));
    if (mappingsOf(host.mappings.read(), host.user).length !== kept.length) return stop("The laptop could not save this as it should. Look at the page Your key.");
    return "The lost key no longer signs you in. It may still open the disk and your passwords: do those steps on the page Your key now.";
  }
  async function lost(): Promise<string> {
    const had = mappingsOf(host.mappings.read(), host.user);
    if (!had.length) return stop("No key is needed to sign in. Your password is enough. " + NOTHING);
    await choose("Lost your key?", ["Take a breath. Your files are safe.", "With your paper key you can sign in with your password alone again. After that, set up a new key."], "I have my paper key");
    await typePaper("The laptop checks it first.");
    await choose("Sign in without a key", ["From now on your password alone signs you in, until you set up a key again. No key can sign you in until then."], "Yes, do that");
    const now = host.mappings.read(), mine = now.split("\n").filter((l) => l.startsWith(`${host.user}:`)).join("\n");
    // Nothing but the removal itself may stop here, not even a full disk: this is the owner's last way in.
    quietly(() => note((r) => nowLost(r, at()))); quietly(() => host.setAside(mine)); host.mappings.write(withMappings(now, host.user, []));
    if (mappingsOf(host.mappings.read(), host.user).length) return stop("The laptop could not change this. Your keys still sign you in.");
    quietly(() => note((r) => ({ ...r, login: null })));
    return "Done. Go back and sign in with your password. Then open Settings, Your key, and follow the steps there for a lost key.";
  }

  // --- The disk -----------------------------------------------------------------------------------------------------------
  async function disk(): Promise<string> {
    if (!host.keyAtStart) return stop(`${NOT_AT_START} ${NOTHING}`);
    const d = await theDisk(), { p } = await typePaper("First your paper key: the disk must always have a way in without the key."); need(paperGuard({ paperTyped: true }));
    const r0 = host.record.read(); if (r0?.stale.disk && (await slotsOf(d)).some((s) => s.type === "fido2")) return stop("A key you lost can still open the disk. First choose Take keys off, then add the key you have. " + NOTHING);
    const pinned = await tools.chipPin(d); if (pinned === null) return stop("The laptop could not read how the disk opens. " + NOTHING);
    // At start the key's question comes first. Without a start PIN an owner is used to typing the long password at the first
    // question, and that would go to the key as its PIN: after eight it blocks for good.
    if (!pinned) return stop("The disk has no start PIN yet. Without one, your disk password is easily typed at the key's question, and wrong PINs block a key. Set a start PIN first. " + NOTHING);
    const k = await oneKey((c) => c.disk), creds = await tools.diskCreds(d); if (!creds) return stop("The laptop could not read how the disk opens. " + NOTHING);
    if (await isOneOf(k, DISK_RP, creds)) return stop("This key can open the disk already. " + NOTHING);
    const { pin } = await withPin(k, "The laptop checks it on the key first, once.", "Touch your key", (x, s) => tools.provePin(k.dev, x, s), [TOUCH, "This is the first of two or three touches."]);
    await pinMatters(k, pin);
    const before = await slotsOf(d);
    const r = await touch("Touch it again", [TOUCH, "The key may blink twice. Touch it each time."], (s) => tools.addKey(d, k.dev, p, pin, s), k);
    const after = await slotsOf(d), kept = before.every((b) => after.some((a) => a.slot === b.slot && a.type === b.type)), added = after.length - before.length;
    if (!kept) return stop("The disk's ways in are not what they were. Do not switch the laptop off. Ask your helper now.");
    if (!r.ok || added !== 1) return stop(added === 0 ? "The key was not added. " + NOTHING : "Something was added, but not as it should. Your other ways in still work.");
    note((x) => ({ ...x, disk: { at: at() }, stale: { ...x.stale, disk: false } }));
    return `Your key and its PIN can open the disk at start. Your start PIN and your paper key still work. When you start with your start PIN, leave the key out until you are signed in. ${PAPER_AT_START}`;
  }
  async function diskOff(): Promise<string> {
    const d = await theDisk(), before = await slotsOf(d), keys = before.filter((s) => s.type === "fido2");
    if (!keys.length) return stop("No key opens the disk. " + NOTHING);
    await typePaper("The laptop takes keys off the disk only when your paper key works.");
    await choose("Take keys off the disk?", [`${keys.length === 1 ? "One key" : `${keys.length} keys`} can open the disk now. After this, none can.`, "Your start PIN and your paper key stay."], "Take them off");
    for (const s of keys) if (!(await tools.wipe(d, s.slot))) break;
    const after = await slotsOf(d), left = after.filter((s) => s.type === "fido2").length;
    if (!before.filter((s) => s.type !== "fido2").every((b) => after.some((a) => a.slot === b.slot && a.type === b.type))) return stop("The disk's ways in are not what they should be. Do not switch the laptop off. Ask your helper now.");
    if (left) return stop(`${left} of ${keys.length} could not be taken off. Your other ways in still work.`);
    note((x) => ({ ...x, disk: null, stale: { ...x.stale, disk: false } }));
    return `No key opens the disk now. Your start PIN and your paper key do. ${PAPER_AT_START}`;
  }

  // --- The passwords ------------------------------------------------------------------------------------------------------
  const saveDoors = (d: VaultDoors) => { host.doors.write(d); note((x) => ({ ...x, stale: { ...x.stale, vault: false }, vault: { at: at(), keys: Math.max(1, d.doors.length - 1), paper: true } })); };
  /** Does this paper key open the passwords too? Null: they are not locked, or it was not read. */
  const paperOpensVault = (p: string): boolean | null => { const d = host.doors.read(); return d === null || d === "none" ? null : openDoor(d.doors.find((x) => x.kind === "paper")!, paperSecret(p)) !== null; };
  /** Past the lock without the paper key of now: with a key that opens it, or the older paper. */
  const otherWayIn = async (now: VaultDoors, title: string): Promise<Secrets> => (await choose(title, ["They were locked with another paper key."], "Use my key", "Type the older paper key")) === "first" ? byKey(now, "Touch your key", "Your key opens the lock, so your new paper key can be added.") : byPaper(now, "Type the older paper key", "Read it from the older paper.");
  async function byPaper(now: VaultDoors, title: string, why: string): Promise<Secrets> {
    const door = now.doors.find((d) => d.kind === "paper")!;
    for (let lines = [why]; ;) {
      const t = await text({ kind: "paper", title, say: lines, primary: "Open" }), p = t === null ? null : paperKey(t), s = p ? openDoor(door, paperSecret(p)) : null;
      if (s) return s; lines = ["That one does not open your passwords. Wrong typing costs nothing."];
    }
  }
  async function byKey(now: VaultDoors, title: string, why: string): Promise<Secrets> {
    const doors = now.doors.filter((d) => d.kind === "key"), k = await oneKey((c) => c.vault), cred = await isOneOf(k, VAULT_RP, doors.map((d) => d.cred!)), door = doors.find((d) => d.cred === cred);
    if (!door) return stop("This key does not open your passwords. Use the other one or your paper key.");
    const { v } = await withPin(k, why, title, (pin, s) => tools.secret(k.dev, door.cred!, door.salt, pin, s));
    return openDoor(door, v) ?? stop("The key answered, but the lock did not open. Use your paper key.");
  }
  const readDoors = () => host.doors.read() ?? stop("The laptop could not read the lock of your passwords. " + NOTHING);
  async function vault(): Promise<string> {
    const { p, older } = await typePaper("Your passwords must always open without the key too."); need(paperGuard({ paperTyped: true }));
    if (older) return stop("This is an older paper key. Your passwords go with the newest one, so type that. If you do not have it, make a new one first. " + NOTHING);
    const now = readDoors(), r0 = host.record.read(); let doors: VaultDoors, secrets: Secrets;
    if (now === "none") ({ doors, secrets } = make(p));
    else {
      const own = openDoor(now.doors.find((x) => x.kind === "paper")!, paperSecret(p)); secrets = own ?? await otherWayIn(now, "Your passwords");
      doors = own ? now : setPaper(now, secrets, p);
      // After a lost key every key's door goes, so the lost one opens nothing; the keys at hand are added again.
      if (r0?.stale.vault) doors = { ...doors, doors: doors.doors.filter((d) => d.kind === "paper") };
      else if (!own) saveDoors(doors); // the new paper counts from here, also when no key is added below
    }
    const k = await oneKey((c) => c.vault);
    // Written before but not noted (the laptop stopped in between), or only the paper was new: then this is the end of it.
    if (await isOneOf(k, VAULT_RP, doors.doors.flatMap((d) => d.cred ?? []))) { saveDoors(doors); return "This key and your paper key open your passwords. Open Passwords once now, so the laptop can change the lock."; }
    const salt = randomBytes(32).toString("base64");
    const { v, pin } = await withPin(k, "The key needs it to keep your passwords shut.", "Touch your key", async (x, s): Promise<Res<{ cred: string; secret: Uint8Array }>> => {
      const c = await tools.makeSecret(k.dev, x, s); if (!c.ok) return c;
      const r = await tools.secret(k.dev, c.v, salt, x, s); return r.ok ? { ok: true, v: { cred: c.v, secret: r.v } } : r;
    }, [TOUCH, "It blinks twice. Touch it each time."]);
    await pinMatters(k, pin);
    const next = addDoor(doors, secrets, v.cred, salt, v.secret), check = openDoor(next.doors.at(-1)!, v.secret);
    if (!check || !Buffer.from(check.open).equals(Buffer.from(secrets.open))) return stop("The new lock did not open in the check. " + NOTHING);
    saveDoors(next);
    return "Your passwords open with your key and its PIN, or with your paper key. Open Passwords once now, so the laptop can change the lock.";
  }
  /** A key between FIDO 2.0 and 2.1 may give the same secret with and without its PIN: measured on the key itself, once. */
  async function pinMatters(k: PluggedKey, pin: string): Promise<void> {
    const i = await tools.info(k.dev); if (i?.versions.some((v) => /^FIDO_2_[1-9]$/.test(v))) return;
    const r = await touch("One more check of your key", [TOUCH, "The laptop checks that the key keeps its secret behind the PIN. It blinks three times. Touch it each time."], (s) => tools.pinMatters(k.dev, pin, s), k);
    if (!r.ok) return stop("The laptop could not check that this key's secret needs its PIN. " + NOTHING);
    if (!r.v) return stop("This key gives its secret without its PIN, so whoever finds it could use it. It can sign you in, but it can not open the disk or your passwords. " + NOTHING);
  }
  /** The lock that came along with the home folder from another laptop, put back: the owner opens it with the old paper or
   *  a key, and from here this laptop's own paper key opens it. It never replaces a lock that is there. */
  async function restore(copy: VaultDoors): Promise<{ key: string; pub: string; doors: string }> {
    if (readDoors() !== "none") return stop("Your passwords have a lock on this laptop already. " + NOTHING);
    const { p, older } = await typePaper("First the paper key of this laptop."); if (older) return stop("This is an older paper key. Type the newest one. " + NOTHING);
    const s = openDoor(copy.doors.find((x) => x.kind === "paper")!, paperSecret(p)) ?? await otherWayIn(copy, "Your passwords from the other laptop");
    if (!ownPub(copy, s)) return stop("This copy of the lock was changed. " + NOTHING);
    const doors = setPaper(copy, s, p); saveDoors(doors);
    return { key: Buffer.from(s.open).toString("base64"), pub: doors.pub, doors: JSON.stringify(doors) };
  }
  /** Through a door: the key at hand (PIN and touch), or the paper key for whoever has no key or can not touch it. */
  async function unlock(title: string, why: string): Promise<Secrets> {
    const now = readDoors(); if (now === "none") return stop("Your passwords are not locked with a key. " + NOTHING);
    return (await choose(title, [why], "Use my key", "Use my paper key")) === "second" ? byPaper(now, "Type your paper key", "Read it from your paper.") : byKey(now, title, why);
  }

  // --- Signing ------------------------------------------------------------------------------------------------------------
  async function sign(): Promise<string> {
    const old = host.signer.there() ? host.signer.pub() : null;
    if (old && host.record.read()?.sign?.pub !== old) { note((x) => ({ ...x, sign: { at: at(), pub: old } })); return "Signing was set up already, and is noted now."; }
    if (old) {
      await choose("Sign with another key?", ["From then on only the new key signs. What you signed before is no longer shown as yours here."], "Go on");
      await typePaper("This proves it is you.");
    }
    const k = await oneKey((c) => c.sign && c.pinSet);
    const { pin } = await withPin(k, "The laptop checks it on the key first, once.", "Touch your key", (x, s) => tools.provePin(k.dev, x, s), [TOUCH, "This is the first of two touches."]);
    if (old) host.signer.aside(); else host.signer.discard(); // a half-made one is no signature key
    let pub: string | null = null;
    try { const r = await touch("Touch it again", [TOUCH], (s) => tools.makeSigner(host.signer.file, pin, s), k); pub = r.ok ? host.signer.pub() : null; }
    finally { if (!pub) { host.signer.discard(); if (old) host.signer.back(); } }
    if (!pub) return stop("This key could not make a signature key. " + NOTHING);
    note((x) => ({ ...x, sign: { at: at(), pub }, stale: { ...x.stale, sign: false } }));
    return "You can sign now. Each signature asks for a touch and shows here what you sign.";
  }

  async function practise(): Promise<string> {
    const what = (await choose("Practise for a bad day", ["Nothing changes. Which one do you want to try?"], "A key", "My paper key")) === "first" ? "key" as const : "paper" as const;
    if (what === "paper") await typePaper("Read it from your paper, as you would on a bad day.");
    else {
      const mine = mappingsOf(host.mappings.read(), host.user), k = await oneKey((c) => c.login, "Put the key in that you want to try");
      if (!mine.length) {
        // No key signs in yet: the key is tried for itself. Nothing is kept, on it or here, and it is no practice for a bad day.
        if ((await tools.info(k.dev))?.options.clientPin !== true) return stop("This key has no PIN yet. Choose Set a PIN first.");
        await withPin(k, "The laptop only tries the key. It keeps nothing.", "Touch your key", (x, s) => tools.provePin(k.dev, x, s));
        return "Your key, its PIN and its touch work here. It does not sign you in, and your password works as before.";
      }
      const cred = await isOneOf(k, LOGIN_RP, mine.map(handleOf));
      if (!cred) return stop("This key does not sign you in on this laptop. You can add it on the page Your key.");
      const r = await touch("Touch your key", [TOUCH], (s) => tools.touchLogin(k.dev, cred, s)); if (!r.ok) return stop("The key did not answer. Try your other key too.");
    }
    note((x) => ({ ...x, used: { at: at(), what: "try" }, practised: { at: at(), what: x.practised && x.practised.what !== what ? "both" : what } }));
    return what === "key" ? "This key works. It signs you in after your password." : "Your paper key works.";
  }
  async function setPin(): Promise<string> {
    const k = await oneKey((c) => c.standard); if ((await tools.info(k.dev))?.options.clientPin !== false) return stop("This key has a PIN already. This page never changes or clears it. " + NOTHING);
    for (let lines = ["At least 6 characters. Letters are fine too.", "After 8 wrong tries the key blocks itself for good, so choose one you know."]; ;) {
      const p = await text({ kind: "newpin", title: "Choose a PIN for your key", say: lines, primary: "Set this PIN" });
      if (p === null) continue;
      if ([...p].length < 6 || Buffer.byteLength(p) > 63) { lines = ["It needs at least 6 characters, and not more than 63."]; continue; }
      if (!(await same(k))) return swapped();
      const r = await tools.setPin(k.dev, p); if (!r.ok) return stop("The key did not take this PIN. " + NOTHING);
      return "Your key has a PIN now. Only you know it, and nobody can look it up.";
    }
  }

  const FLOW: Record<Flow, () => Promise<string>> = { pin: setPin, paper, login, keep, disk, "disk-off": diskOff, vault, sign, try: practise, drop, lost };
  /** One step, to its end. Cancel leaves quietly; anything unexpected says so without its details (they could name a secret). */
  async function run<T>(work: () => Promise<T>, done: (v: T) => string | null): Promise<{ ok: true; v: T } | { ok: false; why: "cancelled" | "stopped" | "failed" }> {
    try { const v = await work(), end = done(v); if (end) await screen.ask({ kind: "choice", title: "Done", say: [end], primary: "Close" }); return { ok: true, v }; }
    catch (e) {
      if (e instanceof Cancelled) return { ok: false, why: "cancelled" };
      const known = e instanceof Stop;
      await screen.ask({ kind: "choice", title: "This did not go through", say: [known ? e.message : "Something went wrong on the laptop. Look at the page Your key to see how things are now."], primary: "Close" }).catch(() => undefined);
      return { ok: false, why: known ? "stopped" : "failed" };
    }
  }
  const used = (what: NonNullable<KeyRecord["used"]>["what"]) => note((r) => ({ ...r, used: { at: at(), what } }));
  return {
    flow: (f: Flow) => run(FLOW[f], (s) => s),
    openVault: () => run(async () => { const s = await unlock("Open your passwords", "A program on your desktop asks to open your passwords. Did you just ask for this yourself? If not, press Esc."); used("vault"); return { key: Buffer.from(s.open).toString("base64") }; }, () => null),
    restoreVault: (copy: VaultDoors) => run(() => restore(copy), () => null),
    showSecret: (title: string, sealed: string) => run(async () => { const s = await unlock("Show a most secret password", `For: ${plainText(title, 100)}`); const t = openDeep(s, title, sealed); if (t === null) return stop("The program that asked gave another name than this password has. Nothing was shown."); used("secret"); return { text: t }; }, () => null),
    sign: (ns: string, what: string[], message: Uint8Array) => run(async () => {
      if (!host.signer.there()) return stop("Signing is not set up yet.");
      await oneKey((c) => c.sign);
      const r = await touch("Sign this?", [...what.map((w) => plainText(w, 200)), "Touch your key to sign. This is not a payment and approves nothing."], (s) => tools.sign(host.signer.file, ns, message, s));
      if (!r.ok) return stop("Nothing was signed. Is this the key you set up for signing?");
      used("sign"); return { signature: r.v };
    }, () => null),
  };
}
/** A start of the laptop ends a trial: the user's login keys go to one side and the password alone signs in. False: no trial. */
export function endTrial(host: Host): boolean {
  if (!host.record.read()?.login?.trial) return false;
  const now = host.mappings.read(), mine = now.split("\n").filter((l) => l.startsWith(`${host.user}:`)).join("\n");
  // The copy is for a helper; a full disk must not keep the owner out.
  if (mine) { try { host.setAside(mine); } catch { /* no copy */ } host.mappings.write(withMappings(now, host.user, [])); }
  host.record.write({ ...host.record.read()!, login: null }); return true;
}
export type KeySteps = ReturnType<typeof keySteps>;
