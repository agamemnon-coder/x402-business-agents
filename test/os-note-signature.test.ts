// Each note the Workstation writes is signed (X-591-033): a note changed outside Purser, or a signature moved to
// another note, no longer verifies; a note never written through Purser is unsigned. The key stays on the device, 0600.
import { mkdtempSync, rmSync, statSync, writeFileSync, readFileSync, copyFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadVault, writeNote } from "../appliance/workstation/src/kb.js";
import { noteSignature, SIG_DIR } from "../appliance/workstation/src/noteSig.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const setup = () => { const d = mkdtempSync(join(tmpdir(), "purser-notesig-")); dirs.push(d); return { vault: join(d, "vault"), keyFile: join(d, "config", "note-signing.pem") }; };

describe("signed notes", () => {
  it("a note written through Purser verifies; changed outside, it does not; the key file is the owner's only", () => {
    const { vault, keyFile } = setup();
    const text = "# Bergtex\nBank change confirmed by phone.\n";
    expect(writeNote(vault, "bergtex.md", text, { keyFile })).toEqual({ ok: true });
    expect(noteSignature(keyFile, vault, "bergtex.md", text)).toBe("valid");
    expect(statSync(keyFile).mode & 0o777).toBe(0o600);
    writeFileSync(join(vault, "bergtex.md"), text.replace("confirmed", "NOT confirmed"));
    expect(noteSignature(keyFile, vault, "bergtex.md", readFileSync(join(vault, "bergtex.md"), "utf8"))).toBe("invalid");
  });

  it("a signature copied to another note does not verify it; a note never written through Purser is unsigned", () => {
    const { vault, keyFile } = setup();
    writeNote(vault, "a.md", "# A\n", { keyFile });
    writeFileSync(join(vault, "b.md"), "# A\n");
    expect(noteSignature(keyFile, vault, "b.md", "# A\n")).toBe("unsigned");
    mkdirSync(dirname(join(vault, SIG_DIR, "b.md.sig")), { recursive: true });
    copyFileSync(join(vault, SIG_DIR, "a.md.sig"), join(vault, SIG_DIR, "b.md.sig"));
    expect(noteSignature(keyFile, vault, "b.md", "# A\n")).toBe("invalid");
  });

  it("the signatures folder is hidden from the vault's notes", () => {
    const { vault, keyFile } = setup();
    writeNote(vault, "a.md", "# A\n", { keyFile });
    expect(loadVault(vault, null).map((n) => n.path)).toEqual(["a.md"]);
  });
});
