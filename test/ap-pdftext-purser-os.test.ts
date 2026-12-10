// On Purser OS an invoice's PDF is never parsed by the process that reads invoices (P06-022,
// docs/security/purser-os-hardening.md 1): with no reader installed, pdfText refuses rather than parse in-process, and
// the Purser OS reader hands the bytes to `purser-hardening invoice-text` (the DisposableVM) and trusts only its JSON.
// Breaks if a PDF is parsed in-process on Purser OS, if the subprocess is run through a shell or with the PDF on its
// command line, or if its answer is taken without being checked.
import { afterEach, describe, expect, it } from "vitest";
import { pdfText, setPurserOsCheck, usePdfReader } from "../src/ap/pdfText.js";
import { HARDENING_BIN, purserOsPdfReader } from "../src/ap/pdfTextPurserOs.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

afterEach(() => { usePdfReader(null); setPurserOsCheck(null); });

describe("PDFs on Purser OS", () => {
  it("are refused, never parsed in-process, when no DisposableVM reader is installed", async () => {
    setPurserOsCheck(() => true);
    await expect(pdfText(await pdfOf(EN))).rejects.toThrow(/DisposableVM/);
  });

  it("are read off Purser OS by the worker thread, as before", async () => {
    setPurserOsCheck(() => false);
    expect((await pdfText(await pdfOf(EN))).text).toMatch(/BTX-2026-21/);
  });

  it("go to purser-hardening invoice-text by file, without a shell, and only its checked JSON comes back", async () => {
    const calls: { file: string; args: string[]; shell: unknown }[] = [];
    const ok = purserOsPdfReader((file, args, o) => { calls.push({ file, args, shell: (o as { shell?: unknown }).shell }); return Promise.resolve({ stdout: JSON.stringify({ pages: 1, text: "BTX-2026-21" }) }); });
    expect(await ok(new Uint8Array([37, 80, 68, 70]), 20)).toEqual({ pages: 1, text: "BTX-2026-21" });
    expect(calls[0]!.file).toBe(HARDENING_BIN);
    expect(calls[0]!.args[0]).toBe("invoice-text");
    expect(calls[0]!.args[1]).toMatch(/\.pdf$/);
    expect(calls[0]!.shell).toBeFalsy();
    const bad = (stdout: string) => purserOsPdfReader(() => Promise.resolve({ stdout }));
    await expect(bad("not json")(new Uint8Array([1]), 20)).rejects.toThrow();
    await expect(bad(JSON.stringify({ pages: 1, text: "x", extra: 1 }))(new Uint8Array([1]), 20)).rejects.toThrow();
    await expect(bad(JSON.stringify({ pages: 99, text: "x" }))(new Uint8Array([1]), 20)).rejects.toThrow(/pages/);
    await expect(purserOsPdfReader(() => Promise.reject(new Error("the DisposableVM refused")))(new Uint8Array([1]), 20)).rejects.toThrow(/refused/);
  });
});
