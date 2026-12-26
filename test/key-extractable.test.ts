// Keys that never leave the engine that holds them, and bytes wiped once they are a key (X-PLAN-005; ASVS V8.3.6). Every
// WebCrypto call that makes or takes in a key asks for one that cannot be exported; the code that owns the raw bytes wipes
// them (cloud/src/crypto.ts keyOnce). A string cannot be wiped in a Worker: that part of the risk stays, and is on record.
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { keyOnce } from "../cloud/src/crypto.js";

const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}/${e.name}`) : /\.ts$/.test(e.name) && !/\.gen\.ts$/.test(e.name) ? [`${d}/${e.name}`] : []));
/** Where "extractable" stands in each call. */
const AT: Record<string, number> = { importKey: 3, generateKey: 1, deriveKey: 3, unwrapKey: 5 };
/** A call that may hand its key out again, with why ("file: the call's first words"). None today; a new one is reviewed first. */
const MAY: Record<string, string> = {};

function calls(file: string, source: string): { at: string; name: string; extractable: string; first: string }[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true), out: { at: string; name: string; extractable: string; first: string }[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text in AT && /\bsubtle\b/.test(n.expression.expression.getText(sf)))
      out.push({ at: `${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`, name: n.expression.name.text, extractable: n.arguments[AT[n.expression.name.text]!]?.getText(sf) ?? "missing", first: n.arguments.slice(0, 2).map((a) => a.getText(sf)).join(", ") });
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe("a key in WebCrypto", () => {
  it("is made and taken in so that it cannot be exported, in every call of the Workers, the engine and the crypto code", () => {
    const all = ["cloud/src", "worker/src", "src/crypto", "src/passkey"].flatMap(files).flatMap((f) => calls(f, readFileSync(f, "utf8")));
    expect(all.length).toBeGreaterThan(40);
    expect(all.filter((c) => c.extractable !== "false" && !Object.hasOwn(MAY, `${c.at.split(":")[0]!}: ${c.first}`)).map((c) => `${c.at} ${c.name}(${c.first}) extractable: ${c.extractable}`)).toEqual([]);
    // A copy handed over is a copy nobody wipes.
    expect(all.filter((c) => c.at.startsWith("cloud/src") && /^"raw", new Uint8Array\(/.test(c.first)).map((c) => c.at)).toEqual([]);
    // The rule itself sees what it is for.
    expect(calls("x.ts", 'await crypto.subtle.importKey("raw", k, "AES-GCM", true, ["encrypt"]); subtle().generateKey({ name: "x" }, extractable, []);').map((c) => c.extractable)).toEqual(["true", "extractable"]);
  }, 60_000);

  it("keyOnce leaves zeros behind, also when the bytes make no key, and gives back a key that works and does not export", async () => {
    const raw = crypto.getRandomValues(new Uint8Array(32)), same = new Uint8Array(raw), k = await keyOnce(raw, "AES-GCM", ["encrypt"]);
    expect(raw).toEqual(new Uint8Array(32));
    await expect(crypto.subtle.exportKey("raw", k)).rejects.toThrow();
    const iv = new Uint8Array(12), seal = async (key: CryptoKey) => Buffer.from(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new Uint8Array([1, 2, 3]))).toString("hex");
    expect(await seal(k)).toBe(await seal(await keyOnce(same, "AES-GCM", ["encrypt"])));
    const bad = new Uint8Array([9, 9, 9]);
    await expect(keyOnce(bad, "AES-GCM", ["encrypt"])).rejects.toThrow();
    expect(bad).toEqual(new Uint8Array(3));
  });
});
