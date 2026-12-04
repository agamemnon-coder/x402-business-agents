// The MPC-TLS WebAssembly verifier's licensing (mpctls/wasm/, REUSE.toml, LICENSES/): the third-party notice that
// npm run mpc-tls:third-party generates from mpctls/Cargo.lock, the .wasm's REUSE annotation and the licence texts must
// agree, and the notice must describe the .wasm that is committed. No cargo here: the generator's own --check needs it.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MPC_TLS_WASM_SHA256 } from "../src/proof/mpcTls.js";
import { chooseLicences, combined } from "../scripts/mpc-tls/third-party.js";

const ROOT = new URL("../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, ROOT), "utf8");
const notice = read("mpctls/wasm/THIRD-PARTY.txt");
const reuse = read("REUSE.toml");

/** The notice's crate rows: name, version, the licences taken under. */
const rows = notice.split("\n").filter((l) => l.split(" | ").length === 5 && !l.startsWith("crate "))
  .map((l) => { const [name, version, taken] = l.split(" | ").map((x) => x.trim()); return { name: name!, version: version!, taken: taken!.split(" AND ") }; });

const expression = /SPDX-License-Identifier of the \.wasm as a whole \(REUSE\.toml\):\n {2}(.+)\n/.exec(notice)![1]!;

describe("the MPC-TLS verifier's licensing", () => {
  it("describes the committed .wasm, the build src/proof/mpcTls.ts pins", () => {
    const sha = createHash("sha256").update(readFileSync(new URL("mpctls/wasm/purser_mpctls_verify.wasm", ROOT))).digest("hex");
    expect(sha).toBe(MPC_TLS_WASM_SHA256);
    expect(notice).toContain(`The .wasm's SHA-256 when generated: ${sha}`);
  });

  it("gives the .wasm, in REUSE.toml, exactly the notice's combined expression", () => {
    const block = reuse.slice(reuse.indexOf('path = "mpctls/wasm/purser_mpctls_verify.wasm"'));
    expect(block).toMatch(/^path = "mpctls\/wasm\/purser_mpctls_verify\.wasm"\nprecedence = "override"\n/);
    expect(/SPDX-License-Identifier = "([^"]+)"/.exec(block)![1]).toBe(expression);
  });

  it("ships the text of every licence in the expression under LICENSES/", () => {
    for (const id of expression.split(" AND ")) expect({ id, text: existsSync(new URL(`LICENSES/${id}.txt`, ROOT)) }).toEqual({ id, text: true });
  });

  it("lists every bundled crate once, each under licences the expression holds, and their union is the expression", () => {
    const n = Number(/Bundled crates: (\d+)/.exec(notice)![1]);
    expect(rows).toHaveLength(n);
    expect(new Set(rows.map((r) => `${r.name}@${r.version}`)).size).toBe(n);
    const ids = new Set(expression.split(" AND "));
    for (const r of rows) for (const l of r.taken) expect({ crate: r.name, l, inExpression: ids.has(l) }).toEqual({ crate: r.name, l, inExpression: true });
    expect(combined(rows.map((r) => ({ chosen: r.taken })))).toBe(expression);
    // The crates that are why the expression is more than MIT, each present.
    for (const c of ["unicode-ident", "bcs", "ring", "rustls-webpki", "arrayref", "subtle", "tiny-keccak", "webpki-roots", "webpki-root-certs", "tlsn-attestation", "tlsn-core"]) expect(rows.map((r) => r.name)).toContain(c);
  });

  it("takes the preferred alternative of an OR, keeps every part of an AND, and refuses an unknown licence", () => {
    expect(chooseLicences("MIT OR Apache-2.0")).toEqual(["MIT"]);
    expect(chooseLicences("Apache-2.0/MIT")).toEqual(["MIT"]);
    expect(chooseLicences("CC0-1.0 OR Apache-2.0 OR Apache-2.0 WITH LLVM-exception")).toEqual(["Apache-2.0"]);
    expect(chooseLicences("Apache-2.0 AND ISC")).toEqual(["Apache-2.0", "ISC"]);
    expect(chooseLicences("(MIT OR Apache-2.0) AND Unicode-3.0")).toEqual(["MIT", "Unicode-3.0"]);
    expect(chooseLicences("Apache-2.0 OR (MIT AND ISC)")).toEqual(["MIT", "ISC"]);
    expect(() => chooseLicences("GPL-3.0-only")).toThrow(/no accepted licence/);
  });
});
