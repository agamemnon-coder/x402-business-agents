// 1 January 2027: on the real vault a command ended without a word, because the stand-in was kinder than Azure. Here each call in turn fails like that
// (./support/azureOwner.ts speaksAtEveryEnd). No network.
import { describe, it } from "vitest";
import { FIRST, KEY, MAY, SECRET, speaksAtEveryEnd } from "./support/azureOwner.js";

describe("whichever call of Azure's fails without a word, no command ends without one, and what was opened is shut", { timeout: 400_000 }, () => {
  it("look", () => { speaksAtEveryEnd({}, ["look"]); });
  it("ready", () => { speaksAtEveryEnd({}, ["ready"]); });
  it("values", () => { speaksAtEveryEnd({ ...MAY, secrets: { "azure-events-state": "x" } }, ["values"], `${FIRST}\n\n`); });
  it("word", () => { speaksAtEveryEnd({}, ["word"]); });
  it("secret m365-client-secret", () => { speaksAtEveryEnd({}, ["secret", "m365-client-secret"], `${SECRET}\n`); });
  it("register m365", () => { speaksAtEveryEnd({}, ["register", "m365"]); });
  it("register teams", () => { speaksAtEveryEnd({}, ["register", "teams"]); });
  it("count", () => { speaksAtEveryEnd({ costs: [[1, "x"]] }, ["count"]); });
  it("stage", () => { speaksAtEveryEnd({ keyIs: KEY }, ["stage"], `${KEY}\n`); });
  it("defence", () => { speaksAtEveryEnd({ tell: "x@y.example", rules: "Audit", broken: 0, contacts: [{}] }, ["defence"], "yes\nyes\n"); });
  it("defence off", () => { speaksAtEveryEnd({ tell: "x@y.example", rules: "Deny", plans: { Arm: "standard", KeyVaults: "standard", Containers: "standard" } }, ["defence", "off"], "yes\n"); });
});
