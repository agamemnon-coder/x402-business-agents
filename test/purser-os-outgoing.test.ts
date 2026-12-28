// P06-032: what the laptop's logs hold is cleaned before any of it leaves (appliance/shell/src/outgoing.ts): the owner's
// collector (syslog and OTLP), the journal to the Security agent, the exported audit log and the assistant. Made-up
// lines only. First what must never go, also when it is cut over two lines, comes as bytes or stands in a name; then
// what must still go, so the log is of use: when, which unit, how serious, what kind, hashes and versions.
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { otlpBody, syslogBody } from "../appliance/shell/src/admin.js";
import { outgoingLog } from "../appliance/shell/src/fetchd.js";
import { cleanJson, cleanLines, cleanText, NOT_READABLE, outgoing, OVER_TWO_LINES, peopleOf, type RawEvent } from "../appliance/shell/src/outgoing.js";

const TS = Date.parse("2026-12-26T09:00:00Z");
const ev = (message: unknown, unit = "purser-settingsd.service"): RawEvent => ({ ts: TS, unit, priority: 4, message });
const ANT = "sk-ant-" + "api03-AAAAbbbb1111", GH = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2", IBAN = "NL91 ABNA 0417 1643 00", MAIL = "anna.devries@example.nl", PASSKEY = randomBytes(24).toString("base64url").replace(/^.../, "aB3");
const PEM = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }) as string;
const RECOVERY = "ehujhhkv-tintehjk-crddtjdd-ntdtinec-dbiddvkd-nfldfjch-hbliknei-fdcldruj";
const NEVER: [string, string, string][] = [
  ["an API key", `failed with ${ANT}`, ANT], ["a GitHub token", `git said ${GH}`, GH], ["a bearer token", "Authorization: Bearer abcdefgh12345678", "abcdefgh12345678"],
  ["a session token", "token=9f8a7b6c5d4e", "9f8a7b6c5d4e"], ["a PIN in JSON", '{"event":"x","pin":"48151623"}', "48151623"], ["a PIN in JSON inside JSON", '{"m":"{\\"pin\\":\\"48151623\\"}"}', "48151623"],
  ["a password", "password: hunter2hunter2", "hunter2hunter2"], ["an account", `paid to ${IBAN}`, "0417"], ["an account without spaces", `to ${IBAN.replaceAll(" ", "")}`, "ABNA0417"],
  ["a mail address", `sign-in by ${MAIL}`, "devries"], ["a passkey's id, named", `credential_id=${PASSKEY}`, PASSKEY], ["a passkey's id, not named", `assertion ${PASSKEY} refused`, PASSKEY],
  ["the disk's recovery key", `typed ${RECOVERY}`, "tintehjk"], ["a private key in one line", PEM.replaceAll("\n", " "), PEM.split("\n")[1]!],
];

describe("P06-032: what never leaves", () => {
  it.each(NEVER)("%s", (_, line, secret) => {
    for (const out of [cleanText(line), syslogBody([ev(line)], "h"), otlpBody([ev(line)], "h"), JSON.stringify(cleanJson({ deep: [{ said: line }] })), outgoing([ev(line)])[0]!.message]) expect(out).not.toContain(secret);
  });

  it.each(NEVER.filter(([, l, s]) => l.includes(s) && s.length > 7))("%s, cut over two lines at any place, also with another unit's line between", (_, line, secret) => {
    const from = line.indexOf(secret);
    for (let cut = from + 1; cut < from + secret.length; cut += 3) {
      const out = outgoing([ev(line.slice(0, cut)), ev("something else", "usbguard.service"), ev(line.slice(cut))]);
      // No piece of it of eight or more letters is left on either side.
      const text = out.map((e) => e.message).join("\n");
      for (let i = 0; i + 8 <= secret.length; i++) expect(text, `${cut}`).not.toContain(secret.slice(i, i + 8));
      expect(out[1]!.message).toBe("something else");
    }
  });

  it("a private key over many lines goes to its last line, and the lines after it are whole again", () => {
    const lines = ["starting", ...PEM.trim().split("\n"), "started"];
    const out = cleanLines(lines);
    for (const l of PEM.trim().split("\n").slice(1, -1)) expect(out.join("\n")).not.toContain(l.slice(0, 12));
    expect([out[0], out.at(-1)]).toEqual(["starting", "started"]);
    // One that never ends: nothing after it in that unit is sent.
    const cut = cleanLines(["-----BEGIN PRIVATE KEY-----", "MC4CAQAwBQYDK2Vw", "BCIEIJ1h"]);
    expect(cut).toEqual(["[redacted private key]", OVER_TWO_LINES, OVER_TWO_LINES]);
    // A line that ends in a key: it may run on, so the next line of that unit loses its first word and keeps the rest.
    expect(cleanLines([`key ${ANT}`, "blocked by the policy", "fine"])).toEqual(["key [redacted]", " by the policy", "fine"]);
  });

  it("a line that is no text is not sent, but that there was one is", () => {
    for (const m of [[115, 107, 45], null, undefined, 7, { a: 1 }, `key \ufffd${ANT}`]) expect(outgoing([ev(m)])).toEqual([{ ts: TS, unit: "purser-settingsd.service", priority: 4, message: NOT_READABLE }]);
  });

  it("a field whose name says it is secret, a value this program just used, and the people with an account here", () => {
    expect(cleanJson({ pin: "1234", api_key: "short", at: "x", list: [{ "refresh-token": 99 }] })).toEqual({ pin: "[redacted]", api_key: "[redacted]", at: "x", list: [{ "refresh-token": "[redacted]" }] });
    expect(cleanText("asked with plainvalue9", ["plainvalue9"])).toBe("asked with [redacted]");
    const names = peopleOf("root:x:0:0:Super User:/root:/bin/sh\nanna:x:1000:1000:Anna de Vries,,,:/home/anna:/bin/sh\napprover:x:1001:1001:Purser approver:/home/a:/sbin/nologin\nx:y\n");
    expect(names).toEqual(["Anna de Vries"]);
    expect(syslogBody([ev("locked by Anna de Vries")], "h", names)).toMatch(/locked by \[name\]/);
  });
});

describe("P06-032: what still goes, so that the log is of use", () => {
  it("when, which unit, how serious and what kind; hashes, versions, paths, amounts, unit names and UUIDs stay", () => {
    for (const s of [
      '{"event":"guard.action","action":"lock_screen","finding":"pin-burst","ok":true}', `sha256 ${"0123456789abcdef".repeat(4)}`, "purser-update-install@2026.12.25.1.service: Deactivated successfully.",
      "user@1000.service started", "/usr/lib/systemd/system/purser-guard.service", "IN=wg0 OUT= SRC=10.73.0.1 DST=10.73.0.2 LEN=60 PROTO=TCP DPT=19532", "EUR 1.250,00 above the limit", "id 5f0c6c9e-1b2a-4c3d-8e9f-0a1b2c3d4e5f", "SystemdJournalUploadService", "Thunderbolt authorized=0",
    ]) expect(cleanText(s), s).toBe(s);
    expect(syslogBody([ev("blocked")], "laptop")).toMatch(/^\d+ <36>1 2026-12-26T09:00:00\.000Z laptop purser-settingsd\.service - - - blocked$/);
    expect(outgoing([ev("one"), ev("two"), ev("three")]).map((e) => e.message)).toEqual(["one", "two", "three"]);
  });
});

describe("P06-032: every way out goes through it", () => {
  const dirs: string[] = [];
  afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
  const S = "appliance/mkosi.extra/usr/lib/systemd/";

  it("the journal to the Security agent: cleaned lines into their own namespace, each once; lines that were not taken are tried again", () => {
    const dir = mkdtempSync(join(tmpdir(), "outgoing-")); dirs.push(dir);
    const all = [ev(`key ${ANT} refused`), ev("fine"), ev([1, 2])];
    const journal = (at: string) => { const n = Number(at || 0); return { events: all.slice(n, n + 2), cursor: String(Math.min(all.length, n + 2)) }; };
    const got: string[] = [];
    expect(outgoingLog({ dir, journal, names: [], write: () => false })).toEqual({ sent: 0, ok: false });
    expect(existsSync(join(dir, "outgoing.cursor"))).toBe(false);
    expect(outgoingLog({ dir, journal, names: [], write: (t) => { got.push(t); return true; } })).toEqual({ sent: 3, ok: true });
    const lines = got.join("").trim().split("\n").map((l) => JSON.parse(l) as { at: string; unit: string; message: string });
    expect(lines).toMatchObject([{ at: "2026-12-26T09:00:00.000Z", unit: "purser-settingsd.service", message: "key [redacted] refused" }, { message: "fine" }, { message: NOT_READABLE }]);
    expect(outgoingLog({ dir, journal, names: [], write: () => { throw new Error("nothing new"); } })).toEqual({ sent: 0, ok: true });
    expect(readFileSync(join(dir, "outgoing.cursor"), "utf8")).toBe("3");
    writeFileSync(join(dir, "outgoing.cursor"), "");
  });

  it("systemd-journal-upload reads only that namespace, and only the cleaner writes there, without a network", () => {
    const up = readFileSync(`${S}system/systemd-journal-upload.service.d/50-purser.conf`, "utf8");
    expect(up.match(/^ExecStart=.*$/gm)).toEqual(["ExecStart=", "ExecStart=/usr/lib/systemd/systemd-journal-upload --save-state --namespace=outgoing"]);
    const unit = readFileSync(`${S}system/purser-outgoing-log.service`, "utf8");
    // The namespace has no socket until a unit asks for it: without these two systemd-cat finds nobody, and no line ever leaves.
    for (const l of ["PrivateNetwork=yes", "DynamicUser=yes", "ConditionPathExists=/etc/purser/journal-upload/agent-ca.crt", "Requires=systemd-journald@outgoing.socket", "After=systemd-journald@outgoing.socket"]) expect(unit.split("\n")).toContain(l);
    expect(readFileSync(`${S}system-preset/10-purser.preset`, "utf8")).toMatch(/^enable purser-outgoing-log\.timer$/m);
    const src = "appliance/shell/src";
    for (const f of readdirSync(src)) if (f !== "fetchd.ts") expect(readFileSync(join(src, f), "utf8"), f).not.toContain("--namespace=outgoing");
  });

  it("no program of the shell puts a journal line on a wire or in an export without it", () => {
    const read = (f: string) => readFileSync(`appliance/shell/src/${f}`, "utf8");
    expect(read("admin.ts")).toMatch(/syslogBody = [^\n]*outgoing\(events/);
    expect(read("admin.ts")).toMatch(/logRecords: outgoing\(events/);
    expect(read("admin.ts")).not.toMatch(/export (const|function) syslogFrame/);
    expect(read("v2.ts")).toMatch(/exportTo\("audit", \{[^\n]*events: outgoing\(events/);
    expect(read("v2.ts")).toMatch(/context: cleanJson\(\{ \.\.\.context, log: cleanLines\(log\) \}\)/);
  });
});
