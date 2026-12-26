// docs/security/classical-only.md says which of our signatures are classical alone and who moves first. This holds it to
// the code: every file of the engine, Purser Cloud and the relay that makes an Ed25519, ECDSA or RSA signature is named
// on that page, every file it names exists, and what it lists as signed twice makes an ML-DSA signature too.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const page = readFileSync("docs/security/classical-only.md", "utf8");
const part = (h: string) => page.split(`\n## ${h}\n`)[1]!.split("\n## ")[0]!;
const named = (text: string) => [...text.matchAll(/`((?:src|cloud|worker)\/[\w./-]+\.ts)`/g)].map((m) => m[1]!);

/** A call that makes a classical signature: node:crypto's sign under any of its import names, WebCrypto, noble, viem. */
const SIGNS = /(?<![\w.])(?:edSign|cryptoSign|nodeSign|sign)\((?:null|"sha256"|algorithm)|subtle\.sign\(\{ ?name: "(?:Ed25519|ECDSA|RSA-PSS)|subtle\.sign\("(?:Ed25519|RSASSA-PKCS1-v1_5)|(?:ed25519|p256|secp256k1)\.sign\(|\.signTypedData\(|\.signMessage\(/;
/** Pretended devices and attackers, never Purser's own signature: the red team, the fuzzer, the game day, a test wallet. */
const NOT_OURS = new Set(["src/redteam/authenticator.ts", "src/fuzz/untrustedParsers.ts", "src/gameday/quantumBreak.ts", "src/metal/softPasskey.ts"]);

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") && !e.name.endsWith(".gen.ts") ? [join(dir, e.name).replaceAll("\\", "/")] : []));
}
const signing = ["src", "cloud/src", "worker/src"].flatMap(files).filter((f) => !NOT_OURS.has(f) && SIGNS.test(readFileSync(f, "utf8").replace(/^\s*(?:\/\/|\*).*$/gm, "")));

describe("the table of what is still classical", () => {
  it("names every file that makes a classical signature", () => {
    expect(signing.length).toBeGreaterThan(20); // the reader finds them at all
    const known = new Set(named(page));
    expect(signing.filter((f) => !known.has(f))).toEqual([]);
  });
  it("names no file that is gone", () => {
    expect(named(page).filter((f) => !existsSync(f))).toEqual([]);
  });
  it("says signed twice only of a file that makes a post-quantum signature as well, and lists none of those as classical alone", () => {
    const twice = named(part("Signed twice already"));
    expect(twice.filter((f) => !/pqSign|ml_dsa|mlDsa|ml-dsa/.test(readFileSync(f, "utf8")))).toEqual([]);
    const alone = named(part("Ours to move"));
    expect(alone.filter((f) => twice.includes(f))).toEqual([]);
  });
  it("speaks of a post-quantum signature, never of more", () => {
    expect(page).not.toMatch(/quantum[- ](?:proof|safe|secure)/i);
  });
});
