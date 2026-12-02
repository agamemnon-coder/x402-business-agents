// The Solidity compiler every compile script uses (src/tokenize/compile.ts, src/compliance/compile.ts,
// src/metal/verifierCompile.ts), pinned in one place. The contracts' bytecode is committed (contracts/*.json) and the
// tests compile again byte for byte, so only this exact version may compile them: package.json pins it, the contracts'
// pragmas name it, and Dependabot leaves it alone (.github/dependabot.yml). A different installed solc stops here with
// what to do, before the compiler's own "Source file requires different compiler version" (test/solc-pin.test.ts).
import { createRequire } from "node:module";

export const SOLC_VERSION = "0.8.36";

export interface Solc {
  version: () => string;
  compile: (input: string, cb?: { import: (p: string) => { contents: string } | { error: string } }) => string;
}

/** The installed solc, refused unless it is exactly SOLC_VERSION. `load` is for the test. */
export function pinnedSolc(load: () => Solc = () => createRequire(import.meta.url)("solc") as Solc): Solc {
  const solc = load();
  const v = solc.version();
  if (!v.startsWith(`${SOLC_VERSION}+`)) {
    throw new Error(`solc ${v} is installed, but the contracts are pinned to solc ${SOLC_VERSION} (src/lib/solc.ts): run npm ci to install the locked version; a new compiler is a deliberate change, with every contracts/*.json recompiled`);
  }
  return solc;
}
