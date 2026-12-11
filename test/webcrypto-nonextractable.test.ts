// Every key Purser makes or imports with WebCrypto is non-extractable (P02-019, ASVS V8.3.6 as far as JavaScript
// allows): the private half can be used, never read back out. A generated pair's public key stays exportable, as
// WebCrypto always leaves it. A new call with extractable true fails here.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ts = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? (e.name === "node_modules" ? [] : ts(join(dir, e.name))) : e.name.endsWith(".ts") && !e.name.endsWith(".gen.ts") ? [join(dir, e.name)] : []);

describe("WebCrypto keys are non-extractable", () => {
  it("every importKey, generateKey and deriveKey in cloud/src, src and worker/src passes extractable false", () => {
    const calls: { file: string; extractable: string }[] = [];
    for (const f of [...ts("cloud/src"), ...ts("src"), ...ts("worker/src")]) {
      const text = readFileSync(f, "utf8");
      for (const m of text.matchAll(/subtle\.(importKey|generateKey|deriveKey)\(/g)) {
        // The extractable flag is the first bare true or false among the call's arguments.
        const rest = text.slice(m.index! + m[0].length, m.index! + m[0].length + 600);
        const flag = /(?:^|[,(\s])(true|false)\s*,/.exec(rest);
        calls.push({ file: f, extractable: flag?.[1] ?? "unknown" });
      }
    }
    expect(calls.length).toBeGreaterThan(20);
    expect(calls.filter((c) => c.extractable !== "false")).toEqual([]);
  });
});
