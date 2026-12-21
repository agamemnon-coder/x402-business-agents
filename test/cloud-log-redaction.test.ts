// No personal data or secret reaches a Purser Cloud log line (21 Dec 2026, the owner: "more privacy"): every shape of an
// e-mail address, a phone number, an IBAN and a credential is taken out by cloud/src/log.ts, in free text, in nested
// fields, in arrays and in an error's message; what an operator needs (ids, amounts, dates, hashes) stays. And every
// log line of the cloud goes through it: the code is read for any other console call.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { logEvent, redact } from "../cloud/src/log.js";

// Test data only: documentation IBANs, example domains, made-up numbers and keys.
const SHAPES = {
  email: ["anna.bakker@bergtex.example", "Anna.Bakker+ap@Bergtex.Example", "anna (at) bergtex.example", "anna[at]bergtex.example"],
  phone: ["+31 6 1234 5678", "+31612345678", "+44 (20) 7946-0958", "06-12345678", "06 1234 5678", "0612345678", "020-1234567"],
  iban: ["NL91ABNA0417164300", "NL91 ABNA 0417 1643 00", "nl91abna0417164300", "NL91.ABNA.0417.1643.00", "DE89 3704 0044 0532 0130 00", "de89370400440532013000"],
  secret: ["pck_live_0123456789abcdef", "pcs.eyJ0IjoidF9hYmMifQ.c2lnbmF0dXJl", "whsec_0123456789abcdef", "Bearer abc.def.ghi", "sk-ant-api03-abcdefghijklmnopqrstuv", "ghp_0123456789abcdefghijklmnopqrstuvwxyz", "AKIAIOSFODNN7EXAMPLE"],
} as const;
/** The parts of each shape that must never be in a line: the local part of an address, the digits of a number, the whole account or key. */
const MUST_NOT = [
  "anna.bakker", "Anna.Bakker", "anna (at)", "anna[at]",
  "1234 5678", "612345678", "7946-0958", "12345678", "1234567",
  "NL91ABNA0417164300", "ABNA 0417", "nl91abna0417164300", "ABNA.0417", "3704 0044 0532", "370400440532",
  "0123456789abcdef", "c2lnbmF0dXJl", "abc.def.ghi", "abcdefghijklmnopqrstuv", "abcdefghijklmnopqrstuvwxyz", "IOSFODNN7",
];

const lines: string[] = [];
const capture = () => {
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((s: unknown) => { lines.push(String(s)); });
};
afterEach(() => { vi.restoreAllMocks(); lines.length = 0; });

describe("a cloud log line", () => {
  it("holds no e-mail address, phone number, IBAN or credential, in any field, nested, in an array or in an error", () => {
    capture();
    const all = Object.values(SHAPES).flat();
    for (const v of all) {
      logEvent("info", "free_text", { note: `paid ${v} today`, detail: { reason: `from ${v}`, list: [v, { deeper: v }] } });
      logEvent("error", "failure", { error: new Error(`the bank said: ${v} refused`) });
    }
    // By the field's name, whatever the value's shape.
    logEvent("warn", "named", { phone: "612 345 678", mobile: 31612345678, whatsapp: "+31612345678", iban: "nl-91-abna-0417-1643-00", token: "anything", password: "hunter2hunter2", authorization: "x" });
    expect(lines.length).toBe(all.length * 2 + 1);
    for (const l of lines) JSON.parse(l);
    const text = lines.join("\n");
    expect(MUST_NOT.filter((x) => text.includes(x))).toEqual([]);
    expect(text).not.toContain("hunter2");
    // What stays: an address's domain (a lookalike domain is a fraud signal), an account's last four.
    expect(text).toContain("…@bergtex.example");
    expect(text).toContain("…4300");
    expect(text).toContain("[phone]");
  });

  it("keeps what an operator needs: ids, amounts, dates, hashes, request ids and counts", () => {
    const plain = "tenant t_8f3a2c invoice AP-0042 proposal P-0001 EUR 12,345.67 on 2026-12-21T10:15:00.000Z sha256 a3f1c9e2b7d04c55a3f1c9e2b7d04c55a3f1c9e2b7d04c55a3f1c9e2b7d04c55 request 4f9a2c1e-8b3d-4e6f-9a1b-2c3d4e5f6a7b 1234567890123 rows 1500 at 0.0123";
    expect(redact(plain)).toBe(plain);
    capture();
    logEvent("info", "ok", { key_id: "k_1", tenant_id: "t_1", amount_cents: 123456, count: 3 });
    expect(JSON.parse(lines[0]!)).toMatchObject({ key_id: "k_1", tenant_id: "t_1", amount_cents: 123456, count: 3 });
  });
});

describe("every log line of the cloud goes through cloud/src/log.ts", () => {
  /** Files that write to the console otherwise, and why it is no log line of the running cloud. */
  const ALLOWED: Record<string, string> = {
    "cloud/src/log.ts": "the redacting logger itself",
    "cloud/src/auth.ts": "a comment that shows how to print a new honeytoken from a shell",
    "cloud/src/claude/sdkQuickstart.ts": "sample code inside a string, shown to a developer, never run by the cloud",
  };
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return files(p);
    return /\.ts$/.test(n) && !/\.d\.ts$/.test(n) ? [p] : [];
  });
  it("no other console call in cloud/src", () => {
    const found = files("cloud/src").filter((p) => /\bconsole\.(?:log|warn|error|info|debug)\b/.test(readFileSync(p, "utf8")));
    expect(found.filter((p) => !Object.hasOwn(ALLOWED, p))).toEqual([]);
    for (const p of Object.keys(ALLOWED)) expect(found, `${p} is allowed but writes to the console no more`).toContain(p);
  });
});
