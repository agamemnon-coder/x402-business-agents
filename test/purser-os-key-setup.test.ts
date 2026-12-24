// "Your key", the steps (appliance/workstation/src/key/setup.ts) on a made-up laptop (./fakes/keyWorld.ts). Refusals
// first: one key and no paper switches nothing on; the same key is no spare; a PIN is never tried twice by the program;
// no step removes a way into the disk that the owner did not ask to remove; a cancel changes nothing.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KEY_AT_START, nowLost, PAPER_AT_START } from "../appliance/workstation/src/key/facts.js";
import { matchKept } from "../appliance/workstation/src/key/host.js";
import { endTrial, keySteps } from "../appliance/workstation/src/key/setup.js";
import { keyTools, mappingsOf, paperKey } from "../appliance/workstation/src/key/tools.js";
import { make, openDeep, openDoor, paperSecret, sealDeep, VaultDoors } from "../appliance/workstation/src/key/vaultKey.js";
import type { Reply } from "../appliance/workstation/src/key/screen.js";
import { FakeKey, KeyWorld, Owner, paperText } from "./fakes/keyWorld.js";

const YES: Reply = { t: "yes" }, SECOND: Reply = { t: "second" }, CANCEL: Reply = { t: "cancel" }, PIN = "482916";
const PAPER = paperText("the owner's paper");
const steps = (w: KeyWorld, o: Owner) => keySteps({ tools: keyTools(w.run), screen: o, host: w.host });
const withPaper = () => { const w = new KeyWorld(); w.slots.push({ slot: 1, type: "recovery", text: PAPER }, { slot: 2, type: "tpm2" }); return w; };
const pinned = (o = {}) => new FakeKey(PIN, o);
const slotsOf = (w: KeyWorld) => w.slots.map((s) => `${s.slot} ${s.type}`);
const everything = (w: KeyWorld) => JSON.stringify([w.mappings, w.slots, w.record, w.doors, w.signer]);

describe("signing in: never with one key and no way back", () => {
  it("one key, no second key and no paper on this laptop: nothing is switched on", async () => {
    const w = new KeyWorld(); w.plugged = [pinned()];
    const o = new Owner([[/PIN/, PIN], [/What if you lose/, SECOND]]), before = everything(w);
    expect(await steps(w, o).flow("login")).toEqual({ ok: false, why: "stopped" });
    expect(o.last.say[0]).toMatch(/no paper key.*Nothing was changed/); expect(everything(w)).toBe(before);
  });
  it("the same key offered as the second one is refused until another key is in", async () => {
    const w = new KeyWorld(), a = pinned(), b = pinned(); w.plugged = [a];
    const o = new Owner([[/PIN/, PIN], [/What if you lose/, YES], [/already in use here/, YES], [/already in use here/, () => { w.plugged = [b]; return YES; }], [/PIN/, PIN]]);
    expect((await steps(w, o).flow("login")).ok).toBe(true);
    expect(mappingsOf(w.mappings, "owner")).toHaveLength(2); expect(w.record!.login).not.toBeNull();
  });
  it("when the laptop can not tell two keys apart, it adds none", async () => {
    const w = new KeyWorld(); w.plugged = [pinned()]; const o = new Owner([[/PIN/, PIN]]); w.broken.add("fido2-assert");
    expect(await steps(w, o).flow("login")).toEqual({ ok: false, why: "stopped" }); expect(w.mappings).toBe("");
  });
  it("one key and the paper key typed right switches it on; other users' lines stay", async () => {
    const w = withPaper(); w.plugged = [pinned()]; w.mappings = "# kept\nguest:abc\n";
    const o = new Owner([[/PIN/, PIN], [/What if you lose/, SECOND], [/paper key/, PAPER.toUpperCase().replace(/-/g, " ")]]);
    expect((await steps(w, o).flow("login")).ok).toBe(true);
    expect(w.mappings).toMatch(/^# kept\nguest:abc\nowner:/); expect(mappingsOf(w.mappings, "owner")).toHaveLength(1);
  });
  it("a password typed as the paper key is not the paper key", async () => {
    const w = withPaper(); w.plugged = [pinned()];
    const o = new Owner([[/PIN/, PIN], [/What if you lose/, SECOND], [/paper key/, "the long disk password"], [/paper key/, paperText("another laptop")], [/paper key/, CANCEL]]);
    expect(await steps(w, o).flow("login")).toEqual({ ok: false, why: "cancelled" }); expect(w.mappings).toBe("");
  });
  it("a key without a PIN, a key with Purser's own firmware, and two keys at once are not used", async () => {
    const w = withPaper(); w.plugged = [new FakeKey(null)];
    let o = new Owner([]); expect((await steps(w, o).flow("login")).ok).toBe(false); expect(o.last.say[0]).toMatch(/no PIN yet/);
    w.plugged = [new FakeKey(null, { purser: true })]; o = new Owner([]); expect((await steps(w, o).flow("login")).ok).toBe(false); expect(o.last.say[0]).toMatch(/can only sign approvals/);
    w.plugged = [pinned(), pinned({ dev: "/dev/hidraw4" })]; o = new Owner([[/more than one key/, CANCEL]]); expect((await steps(w, o).flow("login")).ok).toBe(false); expect(w.mappings).toBe("");
  });
});

describe("a login key is on trial first", () => {
  const two = async () => { const w = new KeyWorld(), a = pinned(), b = pinned(); w.plugged = [a]; const o = new Owner([[/PIN/, PIN], [/What if/, YES], [/in use here/, () => { w.plugged = [b]; return YES; }], [/PIN/, PIN]]); expect((await steps(w, o).flow("login")).ok).toBe(true); return { w, a, b }; };
  it("a restart takes it off again, once, and leaves other users' lines", async () => {
    const { w } = await two(); w.mappings += "guest:abc\n"; expect(w.record!.login).toMatchObject({ trial: true });
    expect(endTrial(w.host)).toBe(true); expect(w.mappings.trim()).toBe("guest:abc"); expect(w.aside).toHaveLength(1); expect(w.record!.login).toBeNull(); expect(endTrial(w.host)).toBe(false);
  });
  it("is kept only after every key was touched again; a kept key survives a restart, a spare added later too", async () => {
    const { w, a, b } = await two(); w.plugged = [a];
    expect((await steps(w, new Owner([[/Did it work/, YES], [/other key/, CANCEL]])).flow("keep")).ok).toBe(false); expect(w.record!.login!.trial).toBe(true);
    expect((await steps(w, new Owner([[/Did it work/, YES], [/other key/, () => { w.plugged = [b]; return YES; }]])).flow("keep")).ok).toBe(true); expect(endTrial(w.host)).toBe(false); expect(mappingsOf(w.mappings, "owner")).toHaveLength(2);
    w.plugged = [pinned()]; expect((await steps(w, new Owner([[/way in you have/, SECOND], [/paper/, CANCEL]])).flow("login")).ok).toBe(false); w.plugged = [b];
    expect((await steps(w, new Owner([[/way in you have/, YES], [/in use here/, () => { w.plugged = [pinned()]; return YES; }], [/PIN/, PIN]])).flow("login")).ok).toBe(true); expect(w.record!.login!.trial).toBe(false);
    expect((await steps(w, new Owner([])).flow("keep")).ok).toBe(false);
  });
  it("an unreadable record switches nothing on: no trial could end it", async () => { const w = withPaper(); w.plugged = [pinned()]; w.record = null; expect((await steps(w, new Owner([[/PIN/, PIN], [/What if/, SECOND], [/paper/, PAPER]])).flow("login")).ok).toBe(false); expect(w.mappings).toBe(""); });
});

describe("the PIN: only what the owner typed, once each", () => {
  it("a wrong PIN is asked for again and never tried again by the program", async () => {
    const w = withPaper(), k = pinned(); w.plugged = [k];
    const o = new Owner([[/paper key/, PAPER], [/PIN/, "000000"], [/PIN/, "111111"], [/PIN/, CANCEL]]);
    expect((await steps(w, o).flow("disk")).ok).toBe(false);
    expect(k.asked).toEqual(["000000", "111111"]); expect(k.tries).toBe(6);
    expect(o.saw.filter((v) => v.kind === "pin").map((v) => v.tries)).toEqual([8, 7, 6]);
    expect(w.calls.some((c) => c.argv.join(" ").includes("--fido2-device"))).toBe(false);
  });
  it("systemd-cryptenroll, which repeats a stored PIN, gets it only after the key accepted it, and is killed at a refusal", async () => {
    const w = withPaper(), k = pinned(); w.plugged = [k];
    const o = new Owner([[/paper key/, PAPER], [/PIN/, PIN]]), run = w.run;
    // Between the proof and the disk the key's PIN changes: the worst case.
    const s = keySteps({ tools: keyTools((a, x) => { if (a[1]?.startsWith("--fido2-device")) k.pin = "other-pin"; return run(a, x); }), screen: o, host: w.host });
    expect((await s.flow("disk")).ok).toBe(false); expect(k.tries).toBe(7); expect(slotsOf(w)).toEqual(["0 password", "1 recovery", "2 tpm2"]);
  });
  it("no tries left: the key is not asked at all; a PIN of the wrong length is not sent", async () => {
    const w = withPaper(), k = pinned(); w.plugged = [k]; k.tries = 0;
    let o = new Owner([[/paper key/, PAPER]]); expect((await steps(w, o).flow("vault")).ok).toBe(false); expect(k.asked).toEqual([]); expect(o.last.say[0]).toMatch(/blocked/);
    k.tries = 8; o = new Owner([[/paper key/, PAPER], [/PIN/, "123"], [/PIN/, CANCEL]]); await steps(w, o).flow("vault"); expect(k.asked).toEqual([]);
  });
  it("no PIN, paper key, credential or secret is in an argv, a question or the record", async () => {
    const w = withPaper(); w.plugged = [pinned()];
    const o = new Owner([[/paper key/, PAPER], [/PIN/, PIN], [/paper key/, PAPER], [/PIN/, PIN]]), s = steps(w, o);
    expect((await s.flow("disk")).ok && (await s.flow("vault")).ok).toBe(true);
    const seen = JSON.stringify(w.calls.map((c) => c.argv)) + o.words + JSON.stringify(w.record);
    for (const x of [PIN, PAPER, w.slots.at(-1)!.cred!, (w.doors as VaultDoors).doors[1]!.cred!]) expect(seen).not.toContain(x);
  });
  it("a touch that comes too late costs no try and is asked again only when the owner says so", async () => {
    const w = withPaper(), k = pinned(); w.plugged = [k]; k.late = 1;
    const o = new Owner([[/PIN/, PIN], [/Not touched yet/, YES], [/What if/, SECOND], [/paper/, PAPER]]);
    expect((await steps(w, o).flow("login")).ok).toBe(true); expect(k.tries).toBe(8);
    k.late = 1; const p = new Owner([[/Practise/, YES], [/Not touched yet/, CANCEL]]); expect(await steps(w, p).flow("try")).toEqual({ ok: false, why: "cancelled" });
  });
});

describe("the disk", () => {
  it("without a paper key there is no key on the disk", async () => {
    const w = new KeyWorld(); w.plugged = [pinned()]; expect((await steps(w, new Owner([])).flow("disk")).ok).toBe(false); expect(slotsOf(w)).toEqual(["0 password"]);
  });
  it("a key that can not keep a secret is refused with the reason", async () => {
    const w = withPaper(); w.plugged = [pinned({ hmac: false })]; const o = new Owner([[/paper/, PAPER]]);
    expect((await steps(w, o).flow("disk")).ok).toBe(false); expect(o.last.say[0]).toMatch(/hmac-secret/); expect(slotsOf(w)).toHaveLength(3);
  });
  it("adds a slot beside the others, takes none away, and knows the key the next time", async () => {
    const w = withPaper(); w.plugged = [pinned()];
    expect((await steps(w, new Owner([[/paper/, PAPER], [/PIN/, PIN]])).flow("disk")).ok).toBe(true);
    expect(slotsOf(w)).toEqual(["0 password", "1 recovery", "2 tpm2", "3 fido2"]);
    expect(w.calls.some((c) => c.argv.some((a) => a.includes("wipe")))).toBe(false);
    const o = new Owner([[/paper/, PAPER]]); expect((await steps(w, o).flow("disk")).ok).toBe(false); expect(o.last.say[0]).toMatch(/already/);
  });
  it("taking keys off needs the paper key and a yes, and takes key slots only", async () => {
    const w = withPaper(); w.slots.push({ slot: 3, type: "fido2", cred: "x" }, { slot: 4, type: "fido2", cred: "y" });
    await steps(w, new Owner([[/paper/, CANCEL]])).flow("disk-off"); await steps(w, new Owner([[/paper/, PAPER], [/Take keys off/, CANCEL]])).flow("disk-off"); expect(w.slots).toHaveLength(5);
    expect((await steps(w, new Owner([[/paper/, PAPER], [/Take keys off/, YES]])).flow("disk-off")).ok).toBe(true); expect(slotsOf(w)).toEqual(["0 password", "1 recovery", "2 tpm2"]);
  });
});

describe("the paper key", () => {
  it("is made with the disk's password, shown on the key screen only, and counts only when typed over", async () => {
    const w = new KeyWorld(); let paper = "";
    const o = new Owner([[/pen and paper/, YES], [/disk password/, "wrong"], [/disk password/, "the long disk password"], [/Write this down/, (v) => { paper = v.secret!; return YES; }], [/paper key/, paperText("mistyped")], [/paper key/, SECOND], [/Write this down/, YES], [/paper key/, () => paper]]);
    expect((await steps(w, o).flow("paper")).ok).toBe(true); expect(w.record!.paper).not.toBeNull(); expect(slotsOf(w)).toEqual(["0 password", "1 recovery"]);
  });
  it("not checked is not counted: the owner stops before typing it over", async () => {
    const w = new KeyWorld(), o = new Owner([[/pen and paper/, YES], [/disk password/, "the long disk password"], [/Write this down/, YES], [/paper key/, CANCEL]]);
    expect(await steps(w, o).flow("paper")).toEqual({ ok: false, why: "stopped" }); expect(w.record!.paper).toBeNull(); expect(o.last.say[0]).toMatch(/make a new one/);
  });
  it("reads capitals, spaces and missing dashes, and refuses anything else", () => {
    expect(paperKey(` ${PAPER.replace(/-/g, "").toUpperCase()} `)).toBe(PAPER);
    for (const x of ["", PAPER.slice(1), `${PAPER}c`, PAPER.replace(/./, "a"), "the long disk password"]) expect(paperKey(x), x).toBeNull();
  });
});

describe("a lost key", () => {
  const enrolled = async () => { const w = withPaper(); w.plugged = [pinned()]; await steps(w, new Owner([[/PIN/, PIN], [/What if/, SECOND], [/paper/, PAPER]])).flow("login"); w.plugged = []; return w; };
  it("without the paper key nothing changes, however often it is tried", async () => {
    const w = await enrolled(), before = w.mappings, o = new Owner([[/Lost your key/, YES], ...Array.from({ length: 20 }, (_, i): [RegExp, string] => [/paper key/, paperText(`guess ${i}`)]), [/paper key/, CANCEL]]);
    expect((await steps(w, o).flow("lost")).ok).toBe(false); expect(w.mappings).toBe(before); expect(w.record!.lost).toBeNull();
  });
  it("with it, the password signs in alone again; no slot of the disk goes, and the old lines are kept aside", async () => {
    const w = await enrolled(), slots = slotsOf(w);
    expect((await steps(w, new Owner([[/Lost your key/, YES], [/paper key/, PAPER], [/without a key/, YES]])).flow("lost")).ok).toBe(true);
    expect(mappingsOf(w.mappings, "owner")).toEqual([]); expect(w.aside).toHaveLength(1); expect(slotsOf(w)).toEqual(slots); expect(w.record).toMatchObject({ login: null });
  });
});

describe("the passwords' lock", () => {
  const locked = async () => { const w = withPaper(), k = pinned(); w.plugged = [k]; expect((await steps(w, new Owner([[/paper/, PAPER], [/PIN/, PIN]])).flow("vault")).ok).toBe(true); return { w, k }; };
  it("needs the paper key first; another key, a wrong PIN or a wrong paper key opens nothing", async () => {
    const w0 = new KeyWorld(); w0.plugged = [pinned()]; expect((await steps(w0, new Owner([])).flow("vault")).ok).toBe(false); expect(w0.doors).toBe("none");
    const { w, k } = await locked(); w.plugged = [pinned()]; const o = new Owner([[/Open your passwords/, YES]]);
    expect(await steps(w, o).openVault()).toEqual({ ok: false, why: "stopped" });
    w.plugged = [k]; expect((await steps(w, new Owner([[/Open/, YES], [/PIN/, "999999"], [/PIN/, CANCEL]])).openVault()).ok).toBe(false);
    expect((await steps(w, new Owner([[/Open/, SECOND], [/paper/, paperText("no")], [/paper/, CANCEL]])).openVault()).ok).toBe(false);
  });
  it("the key and the paper key open the same lock; each most secret text asks again and names what it is for", async () => {
    const { w } = await locked(), a = await steps(w, new Owner([[/Open/, YES], [/PIN/, PIN]])).openVault(), b = await steps(w, new Owner([[/Open/, SECOND], [/paper/, PAPER]])).openVault();
    expect(a.ok && b.ok && a.v.key === b.v.key).toBe(true); expect(JSON.stringify(a)).not.toMatch(/secret_key|deep/);
    const sealed = sealDeep((w.doors as VaultDoors).pub, "Bank", "hunter2", new Date()), o = new Owner([[/most secret/, YES], [/PIN/, PIN], [/most secret/, YES], [/PIN/, PIN]]), s = steps(w, o);
    expect(await s.showSecret("Bank", sealed)).toEqual({ ok: true, v: { text: "hunter2" } }); expect(o.saw[0]!.say[0]).toBe("For: Bank");
    // A program that names another password than the sealed one gets nothing.
    expect(await s.showSecret("Net\u202eflix", sealed)).toEqual({ ok: false, why: "stopped" }); expect(o.words).toContain("For: Net flix"); expect(o.words).not.toContain("hunter2");
    expect((await steps(w, new Owner([[/most secret/, YES], [/PIN/, PIN]])).showSecret("Bank", sealed.slice(0, -8) + "AAAAAAA=")).ok).toBe(false);
  });
  it("after a lost key the lost one opens nothing, and the passwords stay the same", async () => {
    const { w, k } = await locked(), old = (w.doors as VaultDoors).doors, s0 = openDoor(old[0]!, paperSecret(PAPER))!; w.record = nowLost(w.record!, "2026-12-25T00:00:00.000Z");
    const fresh = pinned(); w.plugged = [fresh]; expect((await steps(w, new Owner([[/paper/, PAPER], [/PIN/, PIN]])).flow("vault")).ok).toBe(true);
    w.plugged = [k]; expect((await steps(w, new Owner([[/Open/, YES]])).openVault()).ok).toBe(false);
    expect(Buffer.from(openDoor((w.doors as VaultDoors).doors[0]!, paperSecret(PAPER))!.open)).toEqual(Buffer.from(s0.open));
    expect(() => openDeep(s0, "x", "AAAA")).toThrow(); expect(VaultDoors.safeParse({ ...(w.doors as VaultDoors), doors: old.slice(1) }).success).toBe(false);
  });
});

describe("the paper, the keys and the passwords stay together", () => {
  const NEW = paperText("a new paper"), locked = async () => { const w = withPaper(), k = pinned(); w.plugged = [k]; expect((await steps(w, new Owner([[/paper/, PAPER], [/PIN/, PIN]])).flow("vault")).ok).toBe(true); return { w, k }; };
  const newPaper = async (w: KeyWorld, end: [RegExp, Reply | string][]) => { let p = ""; const o = new Owner([[/Your recovery key/, SECOND], [/pen and paper/, YES], [/disk password/, "the long disk password"], [/Write this down/, (v) => { p = v.secret!; return YES; }], [/paper key/, () => p], ...end]); const r = await steps(w, o).flow("paper"); return { r, o, p }; };
  const opens = async (w: KeyWorld, paper: string) => (await steps(w, new Owner([[/Open/, SECOND], [/paper/, paper], [/paper/, CANCEL]])).openVault()).ok;
  it("a new paper key opens the passwords too, with the key in hand; the old paper then opens nothing there", async () => {
    const { w } = await locked(), { r, o, p } = await newPaper(w, [[/One more thing/, YES], [/Your passwords/, YES], [/PIN/, PIN]]);
    expect(o.last.say[0]).toMatch(/open Passwords once[\s\S]*new backup[\s\S]*Keep the old paper until both/);
    expect(r.ok).toBe(true); expect(await opens(w, p)).toBe(true); expect(await opens(w, PAPER)).toBe(false); expect(w.record!.vault!.paper).toBe(true);
  });
  it("put off, it says the passwords need the old paper, and the step on the page mends it with the key", async () => {
    const { w } = await locked(), { o, p } = await newPaper(w, [[/One more thing/, SECOND]]);
    expect(o.last.say[0]).toMatch(/not your passwords yet.*Keep the old paper/); expect(w.record!.vault!.paper).toBe(false); expect(await opens(w, p)).toBe(false);
    expect((await steps(w, new Owner([[/paper key/, p], [/Your passwords/, YES], [/PIN/, PIN]])).flow("vault")).ok).toBe(true); expect(await opens(w, p)).toBe(true); expect(w.record!.vault).toMatchObject({ paper: true, keys: 1 }); expect(NEW).not.toBe(p);
  });
  it("lost key, in the page's own order: signing in again first does not leave the lost key's door open", async () => {
    const { w, k } = await locked(); w.mappings = ""; w.record = nowLost(w.record!, w.host.now().toISOString());
    const fresh = pinned(); w.plugged = [fresh]; expect((await steps(w, new Owner([[/PIN/, PIN], [/What if/, SECOND], [/paper/, PAPER]])).flow("login")).ok).toBe(true);
    expect((await steps(w, new Owner([[/paper/, PAPER], [/PIN/, PIN]])).flow("vault")).ok).toBe(true); w.plugged = [k]; expect((await steps(w, new Owner([[/Open/, YES]])).openVault()).ok).toBe(false);
  });
  it("one of two keys is lost: the other must be touched and the paper typed; then the lost one signs in no more", async () => {
    const w = withPaper(), a = pinned(), b = pinned(); w.plugged = [a];
    expect((await steps(w, new Owner([[/PIN/, PIN], [/What if/, YES], [/in use here/, () => { w.plugged = [b]; return YES; }], [/PIN/, PIN]])).flow("login")).ok).toBe(true); const before = w.mappings;
    expect((await steps(w, new Owner([[/still have/, YES], [/another key here/, YES], [/paper/, CANCEL]])).flow("drop")).ok).toBe(false); expect(w.mappings).toBe(before);
    expect((await steps(w, new Owner([[/still have/, YES], [/another key here/, YES], [/paper/, PAPER]])).flow("drop")).ok).toBe(true); expect(mappingsOf(w.mappings, "owner")).toHaveLength(1);
    w.plugged = [a]; expect((await steps(w, new Owner([[/Practise/, YES]])).flow("try")).ok).toBe(false); expect(w.record!.lost).not.toBeNull();
    expect((await steps(w, new Owner([])).flow("drop")).ok).toBe(false);
  });
  it("an older paper key never counts as the new one: the passwords do not move back to it, and the page is not told all is well", async () => {
    const { w } = await locked(), { p } = await newPaper(w, [[/One more thing/, SECOND]]);
    const v = new Owner([[/paper key/, PAPER]]); expect((await steps(w, v).flow("vault")).ok).toBe(false); expect(v.last.say[0]).toMatch(/older paper key/);
    const c = new Owner([[/Your recovery key/, YES], [/paper key/, PAPER]]); expect((await steps(w, c).flow("paper")).ok).toBe(true); expect(c.last.say[0]).toMatch(/older paper key.*Keep this one too/); expect(w.record!.vault!.paper).toBe(false);
    expect((await steps(w, new Owner([[/paper key/, p], [/Your passwords/, SECOND], [/older paper/, PAPER]])).flow("vault")).ok).toBe(true); expect(await opens(w, p)).toBe(true);
    expect((await steps(w, new Owner([[/paper key/, PAPER]])).flow("vault")).ok).toBe(false); expect(await opens(w, p)).toBe(true);
  });
  it("a new paper after a lost key does not hide that the lost key still opens the passwords", async () => {
    const { w, k } = await locked(); w.record = nowLost(w.record!, w.host.now().toISOString()); const { p } = await newPaper(w, [[/One more thing/, YES], [/Your passwords/, SECOND], [/older paper/, PAPER]]);
    expect(w.record!.stale.vault).toBe(true); w.plugged = [pinned()]; expect((await steps(w, new Owner([[/paper/, p], [/PIN/, PIN]])).flow("vault")).ok).toBe(true);
    w.plugged = [k]; expect((await steps(w, new Owner([[/Open/, YES]])).openVault()).ok).toBe(false);
  });
  it("a full disk keeps nobody out: the lost-key step and the end of a trial still take the keys off", async () => {
    for (const how of ["lost", "trial"] as const) {
      const w = withPaper(); w.plugged = [pinned()]; expect((await steps(w, new Owner([[/PIN/, PIN], [/What if/, SECOND], [/paper/, PAPER]])).flow("login")).ok).toBe(true);
      w.host.setAside = () => { throw new Error("ENOSPC"); }; if (how === "lost") w.host.record.write = () => { throw new Error("ENOSPC"); };
      if (how === "lost") expect((await steps(w, new Owner([[/Lost your key/, YES], [/paper key/, PAPER], [/without a key/, YES]])).flow("lost")).ok).toBe(true); else expect(endTrial(w.host)).toBe(true);
      expect(mappingsOf(w.mappings, "owner"), how).toEqual([]);
    }
  });
  it("a lost key on the disk: no other key is added before the lost one is off", async () => {
    const w = withPaper(); w.plugged = [pinned()]; expect((await steps(w, new Owner([[/paper/, PAPER], [/PIN/, PIN]])).flow("disk")).ok).toBe(true); w.record = nowLost(w.record!, w.host.now().toISOString());
    w.plugged = [pinned()]; const o = new Owner([[/paper/, PAPER]]); expect((await steps(w, o).flow("disk")).ok).toBe(false); expect(o.last.say[0]).toMatch(/First choose Take keys off/);
    expect((await steps(w, new Owner([[/paper/, PAPER], [/Take keys off/, YES]])).flow("disk-off")).ok).toBe(true); expect((await steps(w, new Owner([[/paper/, PAPER], [/PIN/, PIN]])).flow("disk")).ok).toBe(true);
  });
  it("a first PIN goes to no other key than the one that was in", async () => {
    const w = withPaper(), a = new FakeKey(null), b = new FakeKey(null); w.plugged = [a]; expect((await steps(w, new Owner([[/Choose a PIN/, () => { w.plugged = [b]; return "123456"; }]])).flow("pin")).ok).toBe(false); expect([a.pin, b.pin]).toEqual([null, null]);
  });
  it("a loss is noted before the keys change, so a stop in between forgets nothing", async () => {
    const w = withPaper(), a = pinned(), b = pinned(); w.plugged = [a];
    expect((await steps(w, new Owner([[/PIN/, PIN], [/What if/, YES], [/in use here/, () => { w.plugged = [b]; return YES; }], [/PIN/, PIN]])).flow("login")).ok).toBe(true);
    w.host.mappings.write = () => { throw new Error("stopped"); }; expect((await steps(w, new Owner([[/still have/, YES], [/another key here/, YES], [/paper/, PAPER]])).flow("drop")).ok).toBe(false); expect(w.record!.lost).not.toBeNull();
  });
  it("the laptop stopped between the lock and its note: the step ends well the next time", async () => {
    const { w } = await locked(); w.record = { ...w.record!, vault: null }; expect((await steps(w, new Owner([[/paper/, PAPER]])).flow("vault")).ok).toBe(true); expect(w.record!.vault).toMatchObject({ keys: 1 });
  });
  it("a key swapped halfway never gets the other key's PIN", async () => {
    for (const flow of ["vault", "disk"] as const) {
      const w = withPaper(), a = pinned(), b = new FakeKey("999999"); w.plugged = [a]; a.late = 1;
      const o = new Owner([[/paper/, PAPER], [/PIN/, PIN], [/Not touched yet/, () => { w.plugged = [b]; return YES; }]]);
      expect((await steps(w, o).flow(flow)).ok, flow).toBe(false); expect(b.asked, flow).toEqual([]); expect(o.last.say[0]).toMatch(/taken out halfway/);
    }
  });
  it("a key that makes a credential without its PIN still has a wrong PIN found, once, and asked again", async () => {
    const w = withPaper(), k = pinned({ lax: true }); w.plugged = [k]; expect((await steps(w, new Owner([[/paper/, PAPER], [/PIN/, "000000"], [/PIN/, PIN]])).flow("vault")).ok).toBe(true); expect(k.asked).toEqual(["000000", PIN]);
  });
  it("a key from before FIDO 2.1 opens no disk and no passwords: a touch alone would do there", async () => {
    for (const flow of ["vault", "disk"] as const) { const w = withPaper(); w.plugged = [pinned({ old: true })]; const o = new Owner([[/paper/, PAPER]]); expect((await steps(w, o).flow(flow)).ok).toBe(false); expect(o.last.say[0]).toMatch(/before FIDO 2\.1/); }
  });
});

describe("signing, practising, a first PIN", () => {
  it("signs only when set up, with that key, after showing what; and says it is no payment", async () => {
    const w = withPaper(), k = pinned(); w.plugged = [k]; const m = new Uint8Array([1, 2, 255]);
    expect((await steps(w, new Owner([])).sign("file", ["a"], m)).ok).toBe(false);
    expect((await steps(w, new Owner([[/PIN/, PIN]])).flow("sign")).ok).toBe(true); expect(k.asked.every((p) => p === PIN)).toBe(true);
    const o = new Owner([]), r = await steps(w, o).sign("file", ["A file: x.pdf"], m); expect(r.ok).toBe(true); expect(o.words).toMatch(/not a payment and approves nothing/); expect(w.calls.at(-1)!.o.stdin).toBe(m);
    w.plugged = [pinned()]; expect((await steps(w, new Owner([])).sign("file", ["a"], m)).ok).toBe(false);
    const c = new Owner([]); c.cancelTouch = true; w.plugged = [k]; expect(await steps(w, c).sign("file", ["a"], m)).toEqual({ ok: false, why: "cancelled" });
  });
  it("signing moves to another key only with the paper key, and a failure keeps the old one", async () => {
    const w = withPaper(), a = pinned(), b = pinned(); w.plugged = [a]; expect((await steps(w, new Owner([[/PIN/, PIN]])).flow("sign")).ok).toBe(true); w.plugged = [b];
    expect((await steps(w, new Owner([[/another key/, YES], [/paper/, CANCEL]])).flow("sign")).ok).toBe(false); expect(w.signer).toBe(a.own);
    w.broken.add("ssh-keygen"); expect((await steps(w, new Owner([[/another key/, YES], [/paper/, PAPER], [/PIN/, PIN]])).flow("sign")).ok).toBe(false); expect(w.signer).toBe(a.own); w.broken.clear();
    expect((await steps(w, new Owner([[/another key/, YES], [/paper/, PAPER], [/PIN/, PIN]])).flow("sign")).ok).toBe(true); expect(w.signer).toBe(b.own);
  });
  it("practising before any key signs in tries only the key: PIN and touch, nothing kept, and not counted as practice", async () => {
    const w = withPaper(), k = pinned(); w.plugged = [k]; const o = new Owner([[/Practise/, YES], [/PIN/, PIN]]);
    expect((await steps(w, o).flow("try")).ok).toBe(true); expect(o.last.say[0]).toMatch(/does not sign you in/); expect(w.record!.practised).toBeNull(); expect(w.mappings).toBe(""); expect(slotsOf(w)).toHaveLength(3);
    w.plugged = [new FakeKey(null)]; const n = new Owner([[/Practise/, YES]]); expect((await steps(w, n).flow("try")).ok).toBe(false); expect(n.last.say[0]).toMatch(/no PIN yet/);
  });
  it("a key that signs nobody in here is told so when practising; a set PIN is never changed", async () => {
    const w = withPaper(); w.mappings = "owner:AAAAAAAAAAAAAAAAAAAAAAAA,BBBBBBBBBBBBBBBBBBBBBBBB,es256,+presence\n"; w.plugged = [pinned()]; const o = new Owner([[/Practise/, YES]]); expect((await steps(w, o).flow("try")).ok).toBe(false); expect(w.record!.practised).toBeNull();
    const p = new Owner([]); expect((await steps(w, p).flow("pin")).ok).toBe(false); expect(p.last.say[0]).toMatch(/never changes or clears/);
    const n = new FakeKey(null); w.plugged = [n]; expect((await steps(w, new Owner([[/Choose a PIN/, "12345"], [/Choose a PIN/, "123456"]])).flow("pin")).ok).toBe(true); expect(n.pin).toBe("123456");
  });
});

describe("after the attack of 24 December", () => {
  const login = async (w: KeyWorld, k: FakeKey) => { w.plugged = [k]; expect((await steps(w, new Owner([[/PIN/, PIN], [/What if/, SECOND], [/paper/, PAPER]])).flow("login")).ok).toBe(true); };
  it("one key is kept for good only with the paper key typed again in that sitting", async () => {
    const w = withPaper(); await login(w, pinned());
    expect((await steps(w, new Owner([[/Did it work/, YES], [/paper key/, CANCEL]])).flow("keep")).ok).toBe(false); expect(w.record!.login!.trial).toBe(true);
    const o = new Owner([[/Did it work/, YES], [/paper key/, PAPER]]); expect((await steps(w, o).flow("keep")).ok).toBe(true); expect(w.record!.login!.trial).toBe(false); expect(o.last.say[0]).toMatch(/Ctrl and Alt and press F5.*hold Fn too/);
  });
  it("going back a version brings no old key back: not one on trial, not a lost one; and a kept key stays asked", async () => {
    const w = withPaper(); await login(w, pinned()); const old = w.mappings; w.mappings = `${old}guest:abc\n`; expect(endTrial(w.host)).toBe(true);
    w.mappings = `guest:abc\n${old}`; expect(matchKept(w.host)).toBe(true); expect(w.mappings).toBe("guest:abc\n"); expect(matchKept(w.host)).toBe(false);
    const v = withPaper(); await login(v, pinned()); const kept = v.mappings; v.mappings = ""; expect(matchKept(v.host)).toBe(true); expect(v.mappings).toBe(kept);
    expect((await steps(v, new Owner([[/Lost your key/, YES], [/paper key/, PAPER], [/without a key/, YES]])).flow("lost")).ok).toBe(true); v.mappings = kept; expect(matchKept(v.host)).toBe(true); expect(v.mappings).toBe("");
  });
  it("a disk without a start PIN gets no key, and the key is asked nothing; a disk that can not be read neither", async () => {
    const w = withPaper(), k = pinned(); w.plugged = [k]; w.startPin = false; const o = new Owner([[/paper/, PAPER]]); expect((await steps(w, o).flow("disk")).ok).toBe(false); expect(o.last.say[0]).toMatch(/no start PIN yet/); expect(k.asked).toEqual([]); expect(slotsOf(w)).toHaveLength(3);
  });
  it("a preview key that gives one secret with and without its PIN opens neither the disk nor the passwords; one with two does", async () => {
    for (const flow of ["disk", "vault"] as const) {
      const w = withPaper(); w.plugged = [pinned({ pre: "same" })]; const o = new Owner([[/paper/, PAPER], [/PIN/, PIN]]); expect((await steps(w, o).flow(flow)).ok, flow).toBe(false); expect(o.last.say[0]).toMatch(/without its PIN, so whoever finds it/); expect(w.doors).toBe("none"); expect(slotsOf(w)).toHaveLength(3);
      w.plugged = [pinned({ pre: "two" })]; expect((await steps(w, new Owner([[/paper/, PAPER], [/PIN/, PIN]])).flow(flow)).ok, flow).toBe(true);
    }
  });
  it("a key the laptop keeps out is named by number with the way out, not asked for again in the same words", async () => {
    const w = withPaper(); w.usb = '7: block id 1050:0407 serial "" name "Free money" hash "x" parent-hash "y" via-port "3-1" with-interface { 03:01:01 03:00:00 } with-connect-type "hotplug"\n8: block id 0781:5581 serial "" name "Stick" hash "z" with-interface 08:06:50\n';
    const o = new Owner([[/Put your key in/, YES], [/Put your key in/, CANCEL]]); expect((await steps(w, o).flow("login")).ok).toBe(false);
    expect(o.last.say[0]).toMatch(/\(1050:0407\)/); expect(o.words).toMatch(/purser-usb-enrol/); expect(o.words).not.toMatch(/Free money|0781/);
  });
  it("a disk too full to note the paper key makes none", async () => {
    const w = new KeyWorld(); w.host.record.write = () => { throw new Error("ENOSPC"); }; const o = new Owner([[/pen and paper/, YES], [/disk password/, "the long disk password"]]);
    expect((await steps(w, o).flow("paper")).ok).toBe(false); expect(o.last.say[0]).toMatch(/Make room first/); expect(slotsOf(w)).toEqual(["0 password"]);
  });
  it("a wrong clock hides no lost key", async () => {
    const w = withPaper(), k = pinned(); w.plugged = [k]; expect((await steps(w, new Owner([[/paper/, PAPER], [/PIN/, PIN]])).flow("vault")).ok).toBe(true); await login(w, k); w.clock = Date.parse("2001-01-01T00:00:00Z");
    expect((await steps(w, new Owner([[/Lost your key/, YES], [/paper key/, PAPER], [/without a key/, YES]])).flow("lost")).ok).toBe(true); expect(w.record!.stale).toMatchObject({ vault: true });
    w.plugged = [pinned()]; expect((await steps(w, new Owner([[/paper/, PAPER], [/PIN/, PIN]])).flow("vault")).ok).toBe(true); expect(w.record!.stale.vault).toBe(false); w.plugged = [k]; expect((await steps(w, new Owner([[/Open/, YES]])).openVault()).ok).toBe(false);
  });
  it("the lock from another laptop goes back with this laptop's paper and the old one; a changed copy, a wrong paper or a lock that is there is refused", async () => {
    const OLD = paperText("the old laptop"), a = make(OLD), other = make("x").doors, w = withPaper();
    const bad = new Owner([[/paper key/, PAPER], [/other laptop/, SECOND], [/older paper/, OLD]]); expect((await steps(w, bad).restoreVault({ ...a.doors, pub: other.pub })).ok).toBe(false); expect(bad.last.say[0]).toMatch(/was changed/); expect(w.doors).toBe("none");
    expect((await steps(w, new Owner([[/paper key/, PAPER], [/other laptop/, SECOND], [/older paper/, PAPER], [/older paper/, CANCEL]])).restoreVault(a.doors)).ok).toBe(false); expect(w.doors).toBe("none");
    const r = await steps(w, new Owner([[/paper key/, PAPER], [/other laptop/, SECOND], [/older paper/, OLD]])).restoreVault(a.doors); expect(r).toMatchObject({ ok: true, v: { key: Buffer.from(a.secrets.open).toString("base64"), pub: a.doors.pub } });
    expect((await steps(w, new Owner([[/Open/, SECOND], [/paper/, PAPER]])).openVault()).ok).toBe(true); expect((await steps(w, new Owner([])).restoreVault(a.doors)).ok).toBe(false);
  });
  it("at start the paper key always gets its turn: the token plugins are off, and the chip and the key are asked by systemd itself", () => {
    const toml = readFileSync(join(import.meta.dirname, "../appliance/workstation/rootfs/usr/lib/bootc/kargs.d/20-purser-disk-ways-in.toml"), "utf8"), kargs = JSON.parse(/^kargs = (\[.*\])$/m.exec(toml)![1]!) as string[];
    // Never fido2-device=auto: a disk without a key then does not start at all.
    // Together or not at all: without the first, plugins off would leave the start PIN unasked; without the second, only the PIN is asked, for ever.
    expect(kargs).toEqual(["rd.luks.options=tpm2-device=auto", "systemd.setenv=SYSTEMD_CRYPTSETUP_USE_TOKEN_MODULE=0"]);
    expect(PAPER_AT_START).toMatch(/press Enter with nothing typed/); expect(readFileSync(join(import.meta.dirname, "../appliance/workstation/YOUR-KEY.md"), "utf8")).toMatch(/press Enter with nothing typed[\s\S]*not yet on a real ThinkPad/);
  });
  it("no key gets a way into the disk in this version: the step refuses before it asks anything, and the page has no button for it", () => {
    expect(KEY_AT_START).toBe(false);
    const w = withPaper(), k = pinned(); w.plugged = [k]; (w.host as { keyAtStart: boolean }).keyAtStart = KEY_AT_START;
    return steps(w, new Owner([])).flow("disk").then((r) => { expect(r.ok).toBe(false); expect(k.asked).toEqual([]); expect(slotsOf(w)).toHaveLength(3); });
  });
});
