// The money path's core does not grow into the presentation side (test/support/moneyCoreGraph.ts): from the files that
// decide and guard a payment (src/policy, src/executors, src/payouts, src/passkey, src/lib/terms.ts, cloud/src/engine),
// following runtime imports, the edges into the site's pages and UI, the dashboard, the relay (site and Worker), the
// CLIs, Purser Cloud's console and the film are the ones listed here (2 December 2026) and no others. A new edge fails;
// one that is gone must be taken off the list, so the list only shrinks. Five cheap ones were cut that day (below).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CORE, PRESENTATION, isCore, isPresentation, moneyCoreGraph, runtimeImports } from "./support/moneyCoreGraph.js";

/** The edges into the presentation side the core reaches today. Each is a debt: take it off when it is cut. */
const ALLOWED = [
  // Passkey verification is the Worker's (worker/src/webauthn.ts): Purser Cloud's sign-in, step-up and engine routes use it.
  "cloud/src/auth.ts -> worker/src/webauthn.ts",
  "cloud/src/engine/routes.ts -> worker/src/webauthn.ts",
  "cloud/src/stepUp.ts -> worker/src/webauthn.ts",
  // 21 Dec: the owner's bound actions on a held invoice (one passkey signature per action) verify it with the same module.
  "cloud/src/holdActions.ts -> worker/src/webauthn.ts",
  // 12 Dec: the approval-key AAGUID allowlist reads the AAGUID through the same module (attestationAaguid), so the
  // Worker loads @simplewebauthn lazily; it imported the library directly before. Same debt as the three above.
  "cloud/src/passkeyAaguid.ts -> worker/src/webauthn.ts",
  // Purser Cloud's mail asks whether a company is the guest demo (the demo takes no mail).
  "cloud/src/mail.ts -> cloud/src/guest/guest.ts",
  // So does the agreement gate: the demo company needs no signed agreement.
  "cloud/src/pilotAgreement.ts -> cloud/src/guest/guest.ts",
  // An owner's tick for an uploaded invoice asks the same one question: the demo company never has that door.
  "cloud/src/ownReadConsent.ts -> cloud/src/guest/guest.ts",
  // The demo company's id: the nightly watch passes it by, since looking at it opens an empty engine that refuses (27 Dec 2026).
  "cloud/src/guard.ts -> cloud/src/guest/guest.ts",
  // And the engine's events: the demo company is told nothing outside.
  "cloud/src/engine/events.ts -> cloud/src/guest/guest.ts",
  // The site's address, and the engine's words in the visitor's language.
  "src/config/brand.ts -> src/ui/siteUrl.ts",
  "src/engine/host.ts -> src/ui/i18n.ts",
  // The exposure figure reads the recorded run the site shows.
  "src/policy/exposureSources.ts -> src/redesign/run.ts",
];

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const imports = (f: string) => runtimeImports(read(f));

describe("the money path's core and the presentation side", () => {
  it("knows the core and the presentation side", () => {
    expect(CORE).toEqual(["src/policy/", "src/executors/", "src/payouts/", "src/passkey/", "src/lib/terms.ts", "cloud/src/engine/"]);
    for (const f of ["src/policy/approvals.ts", "src/policy/signedApproval.ts", "src/payouts/requestId.ts", "src/lib/terms.ts", "cloud/src/engine/object.ts"]) expect({ f, core: isCore(f) }).toEqual({ f, core: true });
    for (const f of ["src/ui/i18n.ts", "src/redesign/run.ts", "src/dashboard/snapshot.ts", "worker/src/agentLine.ts", "src/relay/config.ts", "src/cli/approve.ts", "cloud/src/console.ts", "src/film/scenes.ts"]) expect({ f, presentation: isPresentation(f) }).toEqual({ f, presentation: true });
    expect(PRESENTATION.length).toBeGreaterThanOrEqual(10);
  });

  it("reads runtime imports and leaves type-only ones out", () => {
    expect(runtimeImports('import { a } from "./a.js";\nimport type { B } from "./b.js";\nimport { type C, type D } from "./c.js";\nimport { type E, f } from "./e.js";\nexport { g } from "./g.js";\nexport type { H } from "./h.js";\nimport "./side.js";\nconst x = await import("./lazy.js");'))
      .toEqual(["./a.js", "./e.js", "./g.js", "./side.js", "./lazy.js"]);
  });

  it("reaches the presentation side by the listed edges only, each of which still exists", () => {
    const { reached, crossings } = moneyCoreGraph();
    expect(reached).toContain("src/policy/approvals.ts");
    expect(crossings).toEqual([...ALLOWED].sort());
  });

  // 2 Dec: five edges that pulled presentation or wiring code under the core, each cut by moving what it needed.
  it("cut: the policy's fee rules read the fee cap from a pure module, not the Airwallex platform client", () => {
    expect(imports("src/policy/rules.ts").filter((s) => s.includes("airwallex/"))).toEqual([]);
    expect(imports("src/policy/rules.ts")).toContain("../lib/platformFee.js");
    for (const f of ["src/policy/entities.ts", "src/executors/supplierPayment.ts"]) expect({ f, awx: imports(f).filter((s) => s.endsWith("airwallex/platform.js")) }).toEqual({ f, awx: [] });
  });

  it("cut: the audit log's redactor derives the relay's keys without the relay's config", () => {
    expect(imports("src/lib/redact.ts").filter((s) => s.includes("relay/"))).toEqual([]);
  });

  it("cut: the payables agents' cores check a reason's numbers without the relay Worker", () => {
    for (const f of ["src/ap/payerCore.ts", "src/ap/checkerCore.ts", "src/ap/coderCore.ts"]) expect({ f, worker: imports(f).filter((s) => s.includes("worker/")) }).toEqual({ f, worker: [] });
  });

  it("cut: the audit pack names the refusal events without the dashboard", () => {
    expect(imports("src/audit/pack.ts").filter((s) => s.includes("dashboard/"))).toEqual([]);
  });

  it("cut: the Airwallex client reads its OAuth settings without the cloud sync", () => {
    expect(imports("src/airwallex/client.ts").filter((s) => s.includes("cloudsync/"))).toEqual([]);
  });
});
