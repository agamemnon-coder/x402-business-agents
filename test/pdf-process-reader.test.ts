// An untrusted PDF read in its own locked-down process (P11-026, src/ap/pdfTextProcess.ts): an empty environment,
// Node's permission model (read only the PDF library, write nothing, start no process), a heap limit, killed on time.
// Breaks if the reading process sees the runner's environment, can read another file or start a process, if a slow
// read is not killed, or if an answer that does not parse is taken.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { processPdfReader, readerArgs } from "../src/ap/pdfTextProcess.js";
import { pdfOf } from "./fakes/pdf.js";

/** Runs a script under the reading process's own flags (its permission model), with an empty environment. */
const sandboxed = (script: string) => {
  const args = readerArgs();
  const i = args.indexOf("-e");
  try { return execFileSync(process.execPath, [...args.slice(0, i), "-e", script], { env: {}, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
  catch (e) { return `refused: ${String((e as { stderr?: string }).stderr ?? e).split("\n").find((l) => /ERR_ACCESS_DENIED|Error/.test(l)) ?? "error"}`; }
};

describe("the PDF reading process", () => {
  it("reads a PDF's text, and refuses one it cannot read", async () => {
    process.env.PURSER_TEST_SECRET_NOT_REAL = "must-not-reach-the-reader";
    const read = processPdfReader();
    const r = await read(await pdfOf("Invoice 4711\nTotal 10.00 EUR"), 200);
    expect(r.text).toMatch(/Invoice 4711/);
    expect(r.pages).toBe(1);
    await expect(read(new TextEncoder().encode("%PDF-1.7 not really"), 200)).rejects.toThrow();
  }, 60_000);

  it("runs with an empty environment, may read nothing but the library, write nothing, start no process", () => {
    expect(sandboxed("process.stdout.write(JSON.stringify(Object.keys(process.env)))")).toBe("[]");
    expect(sandboxed("require('fs').readFileSync('/etc/hostname')")).toMatch(/refused: .*(ERR_ACCESS_DENIED|Access to this API has been restricted)/);
    expect(sandboxed("require('fs').writeFileSync('/tmp/purser-pdf-reader-probe', 'x')")).toMatch(/refused: .*(ERR_ACCESS_DENIED|Access to this API has been restricted)/);
    expect(sandboxed("require('child_process').execSync('true')")).toMatch(/refused: .*(ERR_ACCESS_DENIED|Access to this API has been restricted)/);
    expect(sandboxed("new Function('return 1')()")).toMatch(/refused/);
  }, 60_000);

  it("kills a read that takes too long", async () => {
    const read = processPdfReader({ timeoutMs: 1 });
    await expect(read(await pdfOf("slow"), 200)).rejects.toThrow(/took longer than/);
  }, 60_000);
});
