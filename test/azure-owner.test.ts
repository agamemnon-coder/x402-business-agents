// The owner's own steps for the parts of the Azure sandbox (infra/azure/owner.sh), run for real in bash against a stand-in for
// Azure's CLI that keeps a small world in a file. What it prints for AZURE_PARTS_VALUES is asked of infra/azure/deploy.sh. No
// network. Whether Azure does what the stand-in does is known only after the first real use.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { keys, rig, running, type World } from "./support/azureRig.js";

const dir = mkdtempSync(join(tmpdir(), "purser-azure-owner-"));
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });
const ME = "44444444-4444-4444-8444-444444444444", APP = "55555555-5555-4555-8555-555555555555", SCANNER = "66666666-6666-4666-8666-666666666666", FROM = "20.1.2.3";
interface Azure { secrets: Record<string, string>; open: string[]; rights: string[]; role?: boolean; scanner?: boolean; budget?: string; slow?: number; vaults?: number; shutFails?: boolean; group?: boolean }
const AZ = String.raw`#!${process.execPath}
const fs = require("node:fs"), a = process.argv.slice(2), file = process.env.WORLD, w = JSON.parse(fs.readFileSync(file, "utf8")), is = (...x) => x.every((y, i) => a[i] === y), of = (k) => a[a.indexOf(k) + 1];
fs.appendFileSync(process.env.CALLS, a.join(" ") + "\n");
const keep = () => fs.writeFileSync(file, JSON.stringify(w)), out = (x) => { if (x) console.log(x); process.exit(0); }, no = (x) => { console.error(x); process.exit(1); };
const vault = "/subscriptions/s/resourceGroups/purser-azure/providers/Microsoft.KeyVault/vaults/purser-tail";
if (is("group", "show")) w.group === false ? no("(ResourceGroupNotFound)") : out("/subscriptions/s/resourceGroups/purser-azure");
if (is("account", "show")) out("s");
if (is("ad", "signed-in-user", "show")) out("${ME}");
if (is("ad", "sp", "list")) out(of("--display-name") === "purser-github" ? "${APP}" : w.scanner ? "${SCANNER}" : "");
if (is("provider", "register")) out();
if (is("role", "definition", "list")) out(w.role ? "r" : "");
if (is("role", "definition", "create")) { w.role = true; keep(); out(); }
if (is("role", "assignment", "list")) out(w.rights.filter((r) => r.startsWith(of("--assignee") + " " + of("--scope")))[0]);
if (is("role", "assignment", "create")) { if (w.slow > 0) { w.slow--; keep(); no("(RoleDefinitionDoesNotExist)"); } const r = of("--assignee-object-id") + " " + of("--scope") + " " + of("--role"); w.rights.push(r); keep(); out(r); }
if (is("role", "assignment", "delete")) { w.rights = w.rights.filter((r) => r !== of("--ids")); keep(); out(); }
if (is("keyvault", "list")) out(Array.from({ length: w.vaults ?? 1 }, () => vault).join("\n"));
if (is("keyvault", "network-rule", "add")) { w.open.push(of("--ip-address")); keep(); out(); }
if (is("keyvault", "network-rule", "remove")) { if (w.shutFails) no("(Conflict)"); w.open = w.open.filter((x) => x !== of("--ip-address")); keep(); out(); }
if (is("rest")) w.budget ? out(w.budget) : no("(404)");
if (a[0] === "keyvault" && a[1] === "secret") {
  if (!w.open.includes("${FROM}")) no("(Forbidden) Client address is not authorized and caller is not a trusted service.\nClient address: ${FROM}\nCaller: appid=x");
  if (!w.rights.some((r) => r.startsWith("${ME} " + vault))) no("(Forbidden) Caller is not authorized to perform action on resource.");
  if (a[2] === "list") out(Object.keys(w.secrets).join("\n"));
  if (a[2] === "show") out(w.secrets[of("--name")]);
  if (a[2] === "set") { w.secrets[of("--name")] = fs.readFileSync(of("--file"), "utf8"); keep(); out(); }
}
no("not a call this stand-in knows: " + a.join(" "));
`;
mkdirSync(join(dir, "bin")); writeFileSync(join(dir, "bin/az"), AZ); chmodSync(join(dir, "bin/az"), 0o755);
let n = 0;
function owner(more: Partial<Azure>, args: string[], typed = "") {
  const at = join(dir, `w${++n}`), world = join(at, "world.json"), calls = join(at, "calls");
  mkdirSync(join(at, "tmp"), { recursive: true }); writeFileSync(world, JSON.stringify({ secrets: {}, open: [], rights: [], ...more })); writeFileSync(calls, "");
  const again = (words: string[], input = "") => {
    const r = spawnSync("bash", ["infra/azure/owner.sh", ...words], { encoding: "utf8", input, env: { PATH: `${join(dir, "bin")}:${process.env.PATH}`, WORLD: world, CALLS: calls, TMPDIR: join(at, "tmp"), POLL_SECONDS: "0", OWNER_TRIES: "5" } });
    return { status: r.status, out: r.stdout, said: r.stderr, world: JSON.parse(readFileSync(world, "utf8")) as Azure, calls: readFileSync(calls, "utf8"), left: spawnSync("ls", ["-A", join(at, "tmp")], { encoding: "utf8" }).stdout };
  };
  return { ...again(args, typed), again };
}
const SECRET = "Abc8Q~made-up-value-of-a-secret-1234567";

describe("the owner's steps for Azure's parts", { timeout: 60_000 }, () => {
  it("ready: asks for every kind of service the parts name, and gives the deployment the one small right, also when the role is not known at once", () => {
    const r = owner({ slow: 2 }, ["ready"]);
    expect([r.status, r.said]).toEqual([0, expect.stringContaining("nothing else on the subscription")]);
    const kinds = new Set([...r.calls.matchAll(/provider register --namespace Microsoft\.(\w+)/g)].map((m) => m[1]!)), list = JSON.parse(readFileSync("infra/azure/parts.json", "utf8")) as { parts: { providers?: string[] }[] };
    expect(list.parts.flatMap((p) => p.providers ?? []).filter((k) => !kinds.has(k))).toEqual([]);
    expect([...kinds].sort()).toEqual(/for p in ([\w ]+); do az provider register/.exec(readFileSync("docs/azure.md", "utf8"))![1]!.split(" ").sort());
    expect(r.world.rights).toEqual([`${APP} /subscriptions/s Purser mail scanner`]);
    expect(JSON.parse(/--role-definition (\{.*\})/.exec(r.calls)![1]!)).toMatchObject({ Actions: ["Microsoft.Security/datascanners/read", "Microsoft.Security/datascanners/write"], AssignableScopes: ["/subscriptions/s"] });
    // Once more changes nothing.
    const twice = r.again(["ready"]);
    expect([twice.status, twice.world.rights.length, (twice.calls.match(/role definition create/g) ?? []).length]).toEqual([0, 1, 1]);
  });

  it("a secret goes from the keyboard to the vault: never printed, never an argument, and the vault and the right are as they were", () => {
    const r = owner({}, ["secret", "m365-client-secret"], `  ${SECRET}\n`);
    expect([r.status, r.world.secrets]).toEqual([0, { "m365-client-secret": SECRET }]);
    expect(r.out + r.said + r.calls).not.toContain(SECRET);
    expect([r.world.open, r.world.rights, r.left]).toEqual([[], [], ""]);
  });

  it("what is no secret is refused before the vault is opened: an id, something short, a name that is none, one that is made here", () => {
    for (const [name, typed] of [["m365-client-secret", ME], ["m365-client-secret", "short"], ["session-secret", SECRET], ["", SECRET], ["azure-events-state", SECRET]] as const) {
      const r = owner({}, ["secret", name], `${typed}\n`);
      expect([name, r.status, r.world.secrets, r.calls.includes("network-rule")]).toEqual([name, 1, {}, false]);
      expect(r.said).toContain("STOPPED");
    }
  });

  it("the word for events is made once, and only its digest is ever shown", () => {
    const r = owner({}, ["word"]), made = r.world.secrets["azure-events-state"]!;
    expect([r.status, Buffer.from(made, "base64").length]).toEqual([0, 32]);
    expect(r.out + r.said + r.calls).not.toContain(made);
    expect(r.again(["word"]).world.secrets["azure-events-state"]).toBe(made);
    const v = r.again(["values"], "owner@example.test\n\n\n");
    expect((JSON.parse(v.out) as { events: unknown }).events).toEqual({ stateDigests: [createHash("sha256").update(made).digest("hex")] });
    expect(v.out + v.said).not.toContain(made);
    expect([v.world.open, v.world.rights, v.left]).toEqual([[], [], ""]);
  });

  it("the values it prints are taken by the deployment, before and after the scanner is there, and keep the budget's first day", () => {
    const parts = "vault monitor mail fraudlab auditCopy evidence", ask = (out: string) => rig(running({ environment: true, keys: { ...keys(), "fraud-lab-key": "v1" } } as unknown as World), { fresh: true }).run("parts_same", { PARTS: parts, PARTS_VALUES: out, SHOWN: "x" }).said;
    const early = owner({}, ["values"], "owner@example.test\n\n\n"), late = owner({ scanner: true, budget: "2026-12-01T00:00:00Z" }, ["values"], "owner@example.test\nproef fraud-lab bakery\n250\n");
    expect(JSON.parse(early.out)).toMatchObject({ companies: ["proef", "fraud-lab"], monitor: { tell: "owner@example.test", budgetAMonth: 300, budgetFrom: expect.stringMatching(/^20\d\d-\d\d-01$/) }, mail: { droppers: [ME] }, evidence: { administrator: ME } });
    expect(JSON.parse(late.out)).toMatchObject({ companies: ["proef", "fraud-lab", "bakery"], monitor: { budgetAMonth: 250, budgetFrom: "2026-12-01" }, mail: { scannerPrincipal: SCANNER } });
    for (const v of [early, late]) { expect(v.status).toBe(0); expect(ask(v.out)).not.toMatch(/is not right/); }
    expect(ask(early.out.replace("300", "\"x\""))).toMatch(/is not right/);
  });

  it("stops, and says so, without the group, with no vault or two, and with an address that is none; and says when it could not shut the vault", () => {
    expect(owner({ group: false }, ["ready"])).toMatchObject({ status: 1, said: expect.stringContaining("there is no group") });
    for (const vaults of [0, 2]) expect(owner({ vaults }, ["word"])).toMatchObject({ status: 1, said: expect.stringContaining("not exactly one vault") });
    expect(owner({}, ["values"], "nobody\n")).toMatchObject({ status: 1, out: "" });
    expect(owner({ shutFails: true }, ["word"]).said).toContain(`may still let ${FROM} in`);
    expect(owner({}, [])).toMatchObject({ status: 2, calls: "", said: expect.stringContaining("bash owner.sh ready") });
  });
});
