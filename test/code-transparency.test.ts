// Code transparency (docs/security/code-transparency.md): the signed code manifest, its log entry, the client's check
// (verifyPageAgainstManifest), the deploy gate and the post-deploy check. Offline: the log is a fake Rekor built the way
// Rekor builds its answers, the live site a fake fetch.
import { createHash, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { PQ_CONTEXT } from "../src/audit/pq.js";
import { buildEnv, bundleAgainstManifest, bundleFiles, compareBuilds, makeManifest, normaliseBundle, toolchainRefusal } from "../src/codeTransparency/build.js";
import { codeCheckOutcome, codeGateRefusals, codeTransparencyMode, githubSignature, STAGED_WARNING, type GateFacts } from "../src/codeTransparency/gate.js";
import { liveCodeCheck } from "../src/codeTransparency/live.js";
import { liveScriptProblems, recordedDeployment, type MainGit } from "../src/codeTransparency/liveScript.js";
import { canonicalJson, CODE_MANIFEST_PATH, CODE_PQ_CONTEXT, scriptsOfHtml, sriOf, type CodeLogRecord, type CodeManifest, type ManifestPage } from "../src/codeTransparency/manifest.js";
import { rebuildAndCompare } from "../src/codeTransparency/rebuild.js";
import { CODE_KEY_ENV, CODE_PUB_FILE, codeKeyFromPem, CodeKeyError, generateCodeKey, loadCodeKey, publishToLog, signManifest, type CodeKey } from "../src/codeTransparency/sign.js";
import { assertSafeToSign, CodeMismatchError, derToP1363, verifyPageAgainstManifest, verifyRecord, type CodeTrust, type Verdict, type WitnessPort } from "../src/codeTransparency/verify.js";
import { keyId, leafHash, setPayload, type HashedRekordBody, type LogTrust, type RekorClient, type RekorEntry } from "../src/transparency/rekor.js";
import { deploySteps, stageServed, TARGETS, type Target } from "../scripts/deploy.js";
/** A string as a literal inside a regular expression: every metacharacter escaped, the backslash included. */
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest();
const sha384 = (s: string | Buffer) => createHash("sha384").update(s).digest("base64");
const node = (l: Buffer, r: Buffer) => sha256(Buffer.concat([Buffer.from([1]), l, r]));
const mth = (h: Buffer[]): Buffer => { if (h.length === 1) return h[0]!; let k = 1; while (k * 2 < h.length) k *= 2; return node(mth(h.slice(0, k)), mth(h.slice(k))); };
const path = (m: number, h: Buffer[]): Buffer[] => {
  if (h.length <= 1) return [];
  let k = 1; while (k * 2 < h.length) k *= 2;
  return m < k ? [...path(m, h.slice(0, k)), mth(h.slice(k))] : [...path(m - k, h.slice(k)), mth(h.slice(0, k))];
};
const ecKey = () => generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pemOf = (k: KeyObject) => k.export({ type: "spki", format: "pem" }).toString();
const edPem = () => generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();

/** A fake Rekor: its own key and tree; each answer carries a SET, an inclusion proof and a signed checkpoint. */
function fakeLog(origin = "fake.rekor.test") {
  const keys = ecKey();
  const trust: LogTrust = { publicKeyPem: pemOf(keys.publicKey), origin };
  const logID = keyId(trust.publicKeyPem);
  const leaves: Buffer[] = Array.from({ length: 5 }, (_, i) => sha256(Buffer.from(`other entry ${i}`)));
  const client: RekorClient = {
    url: "https://fake.rekor.test",
    async createEntry(b: HashedRekordBody) {
      const body = Buffer.from(JSON.stringify(b)).toString("base64");
      const index = leaves.length;
      leaves.push(Buffer.from(leafHash(body), "hex"), sha256(Buffer.from(`later ${index}`)));
      const size = index + 1, root = mth(leaves.slice(0, size));
      const e = { body, integratedTime: 1796000000 + index, logID, logIndex: 900_000 + index };
      const cpBody = `${origin} - 1\n${size}\n${root.toString("base64")}\n`;
      const cpSig = sign("sha256", Buffer.from(cpBody), keys.privateKey);
      const entry: RekorEntry = {
        ...e,
        verification: {
          signedEntryTimestamp: sign("sha256", setPayload(e), keys.privateKey).toString("base64"),
          inclusionProof: { logIndex: index, treeSize: size, rootHash: root.toString("hex"), hashes: path(index, leaves.slice(0, size)).map((x) => x.toString("hex")), checkpoint: `${cpBody}\n— ${origin} ${Buffer.concat([Buffer.from(logID.slice(0, 8), "hex"), cpSig]).toString("base64")}\n` },
        },
      };
      return { uuid: `24296fb24b8ad77a${leafHash(body)}`, entry };
    },
  };
  return { trust, client };
}

const ORIGIN = "https://purser-try.example.test";
const COMMIT = "c".repeat(40);
const INLINE = "document.title='approve';";
const APP_JS = "console.log('the app');";
const PAGES: ManifestPage[] = [{ path: "/approve/*", scripts: [{ src: null, sha384: sha384(INLINE) }, { src: "/assets/app.js", sha384: sha384(APP_JS) }] }];

const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "code-transparency-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** A bundle folder: one Worker module, a served script, a served image and the edge's _headers. */
function bundle(dir: string, appJs = APP_JS): string {
  for (const [p, body] of [["purser-try/worker/entry.js", "export default {};\n"], ["purser-try/assets/assets/app.js", appJs], ["purser-try/assets/icon.png", "png"], ["purser-try/assets/_headers", "/*\n  X: y\n"]] as const) {
    mkdirSync(join(dir, p, ".."), { recursive: true });
    writeFileSync(join(dir, p), body);
  }
  return dir;
}

let codeKey: CodeKey, trust: CodeTrust, log: ReturnType<typeof fakeLog>;
const submit = ecKey();
const manifestOf = (o: { sequence?: number; dir?: string; commit?: string; identical?: boolean } = {}): CodeManifest => makeManifest({
  target: "purser-try", origin: ORIGIN, commit: o.commit ?? COMMIT, sourceDateEpoch: o.sequence ?? 1_796_000_000,
  toolchain: { node: "22.23.5", wrangler: "4.169.1", esbuild: "0.28.2" }, builds: 2, identical: o.identical ?? true, inputs: {},
  files: bundleFiles(o.dir ?? join(tmp, "good"), "purser-try"), pages: PAGES,
});
const publish = async (m: CodeManifest, key = codeKey) => publishToLog(await signManifest(m, key), submit.privateKey, pemOf(submit.publicKey), log.client, log.trust, { ...trust, codeKey: { ed25519: key.edPublic, ml_dsa_65: key.pq.publicKey } });
const clone = (r: CodeLogRecord): CodeLogRecord => JSON.parse(JSON.stringify(r)) as CodeLogRecord;
const goodScripts = () => [{ src: null, content: INLINE }, { src: `${ORIGIN}/assets/app.js`, content: APP_JS }];
const refusal = (v: Verdict) => (v.ok ? "ok" : v.reason);

let record: CodeLogRecord;
beforeAll(async () => {
  bundle(join(tmp, "good"));
  codeKey = await codeKeyFromPem(edPem());
  log = fakeLog();
  trust = { codeKey: { ed25519: codeKey.edPublic, ml_dsa_65: codeKey.pq.publicKey }, logSignerPem: pemOf(submit.publicKey), log: log.trust };
  record = await publish(manifestOf());
});

describe("the manifest", () => {
  it("lists every file of the bundle with its route, SHA-384 and size; Worker modules and _headers are not served", () => {
    const m = manifestOf();
    expect(m.files.map((f) => [f.path, f.route])).toEqual([
      ["assets/_headers", null], ["assets/assets/app.js", "/assets/app.js"], ["assets/icon.png", "/icon.png"], ["worker/entry.js", null],
    ]);
    expect(m.files.find((f) => f.route === "/assets/app.js")).toMatchObject({ sha384: sha384(APP_JS), size: APP_JS.length });
    expect(m.sequence).toBe(m.build.source_date_epoch);
    // No time of its own: the same build makes the same bytes.
    expect(canonicalJson(manifestOf())).toBe(canonicalJson(m));
  });

  it("lists a file only the Worker reads by its hash, without a route; the same name elsewhere keeps its route", () => {
    const dir = bundle(join(tmp, "worker-only"));
    for (const p of ["assets/sanctions-list.json", "sanctions-list.json"]) writeFileSync(join(dir, "purser-try/assets", p), "{}");
    const files = bundleFiles(dir, "purser-try");
    expect(files.find((f) => f.path === "assets/assets/sanctions-list.json")).toEqual({ path: "assets/assets/sanctions-list.json", route: null, sha384: sha384("{}"), size: 2 });
    expect(files.find((f) => f.path === "assets/sanctions-list.json")?.route).toBe("/sanctions-list.json");
  });

  it("is signed as canonical JSON (keys sorted), which refuses a float", () => {
    expect(canonicalJson({ b: 1, a: [true, null, "x"] })).toBe('{"a":[true,null,"x"],"b":1}');
    expect(() => canonicalJson({ a: 1.5 })).toThrow(/safe integers/);
  });

  it("reads an ECDSA signature's strict DER as WebCrypto's r || s, and refuses anything else", () => {
    const k = ecKey();
    // Twenty signatures (high and low s, short r and s among them): each converted one verifies as r || s.
    for (let i = 0; i < 20; i++) {
      const der = sign("sha256", Buffer.from(`m${i}`), k.privateKey);
      const raw = derToP1363(der);
      expect(raw?.length).toBe(64);
      expect(verify("sha256", Buffer.from(`m${i}`), { key: k.publicKey, dsaEncoding: "ieee-p1363" }, raw!)).toBe(true);
    }
    const der = sign("sha256", Buffer.from("x"), k.privateKey);
    expect(derToP1363(Buffer.concat([der, Buffer.from([0])]))).toBeNull();
    expect(derToP1363(Buffer.from([0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x81]))).toBeNull(); // a negative s
    expect(derToP1363(Buffer.from([0x30, 0x07, 0x02, 0x02, 0x00, 0x01, 0x02, 0x01, 0x01]))).toBeNull(); // r not minimal
    expect(derToP1363(Buffer.from([0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01]))).toEqual(new Uint8Array([...new Array(31).fill(0), 1, ...new Array(31).fill(0), 1]));
  });

  it("its ML-DSA-65 context is the one src/audit/pq.ts signs under", () => {
    expect(PQ_CONTEXT.codeManifest).toBe(CODE_PQ_CONTEXT);
  });
});

describe("verifyPageAgainstManifest: the client's check before it signs", () => {
  it("passes the published page: its inline script and its script from a URL, signed, in the log", async () => {
    const v = await verifyPageAgainstManifest(ORIGIN, goodScripts(), { record, trust, page: "/approve/P-0001" });
    expect(v).toMatchObject({ ok: true, target: "purser-try", commit: COMMIT, scripts_checked: 2 });
    expect(() => assertSafeToSign(v)).not.toThrow();
  });

  it("refuses a tampered script: other bytes at the same path, an injected inline script, a script from another origin", async () => {
    const tampered = await verifyPageAgainstManifest(ORIGIN, [{ src: null, content: INLINE }, { src: "/assets/app.js", content: `${APP_JS}fetch('/steal')` }], { record, trust, page: "/approve/P-0001" });
    expect(refusal(tampered)).toBe("script_mismatch");
    expect(tampered.ok ? [] : tampered.mismatches).toEqual(expect.arrayContaining([expect.objectContaining({ src: "/assets/app.js", expected: sha384(APP_JS), why: "its bytes differ from the published build" })]));
    const injected = await verifyPageAgainstManifest(ORIGIN, [...goodScripts(), { src: null, content: "sendTermsElsewhere()" }], { record, trust, page: "/approve/P-0001" });
    expect(refusal(injected)).toBe("script_mismatch");
    const foreign = await verifyPageAgainstManifest(ORIGIN, [...goodScripts(), { src: "https://evil.example/x.js", sha384: sha384("x") }], { record, trust });
    expect(foreign.ok ? "" : foreign.details.join(" ")).toMatch(/another origin/);
    // A page that drops one of its published scripts is not the published page either.
    expect(refusal(await verifyPageAgainstManifest(ORIGIN, [{ src: null, content: INLINE }], { record, trust, page: "/approve/P-0001" }))).toBe("script_mismatch");
    // And a page the manifest does not list cannot be vouched for.
    expect(refusal(await verifyPageAgainstManifest(ORIGIN, goodScripts(), { record, trust, page: "/somewhere-else" }))).toBe("script_mismatch");
    expect(() => assertSafeToSign(tampered)).toThrow(CodeMismatchError);
    expect(() => assertSafeToSign(tampered)).toThrow(/refusing to sign/);
  });

  it("refuses a manifest for another origin", async () => {
    expect(refusal(await verifyPageAgainstManifest("https://kit11.example.test", goodScripts(), { record, trust }))).toBe("wrong_origin");
  });

  it("refuses a manifest whose signature is bad: changed after signing, ML-DSA-65 alone wrong, or another code key", async () => {
    const changed = clone(record);
    changed.signed.manifest.files[1]!.sha384 = sha384("other");
    expect(refusal(await verifyRecord({ record: changed, trust }))).toBe("bad_signature");
    // Ed25519 alone is not enough: an ML-DSA-65 signature by another key over the same manifest is refused.
    const other = await codeKeyFromPem(edPem());
    const mixed = clone(record);
    mixed.signed.signature.ml_dsa_65 = (await signManifest(record.signed.manifest, other)).signature.ml_dsa_65;
    const v = await verifyRecord({ record: mixed, trust });
    expect(refusal(v)).toBe("bad_signature");
    expect(v.ok ? [] : v.details).toEqual(expect.arrayContaining([expect.stringMatching(/ML-DSA-65/)]));
    const byOther = await publish(manifestOf(), other);
    expect(refusal(await verifyRecord({ record: byOther, trust }))).toBe("bad_signature");
    expect(refusal(await verifyRecord({ record: { ...record, schema: "x" }, trust }))).toBe("malformed");
  });

  it("refuses a manifest the log does not hold: no inclusion proof, another entry's proof, a forged SET, another submitter", async () => {
    const noProof = clone(record);
    delete noProof.entry.verification.inclusionProof;
    expect(refusal(await verifyRecord({ record: noProof, trust }))).toBe("not_in_log");
    // The log entry of another manifest, put beside this one.
    const otherEntry = await publish(manifestOf({ sequence: 1_796_000_001 }));
    const swapped = { ...clone(record), entry: otherEntry.entry, uuid: otherEntry.uuid };
    expect(refusal(await verifyRecord({ record: swapped, trust }))).toBe("not_in_log");
    const forgedSet = clone(record);
    forgedSet.entry.integratedTime += 60;
    expect(refusal(await verifyRecord({ record: forgedSet, trust }))).toBe("not_in_log");
    // Logged by someone else's key: the entry is real, but not Purser's.
    const stranger = ecKey();
    const strangers = await publishToLog(record.signed, stranger.privateKey, pemOf(stranger.publicKey), log.client, log.trust, { ...trust, logSignerPem: pemOf(stranger.publicKey) });
    expect(refusal(await verifyRecord({ record: strangers, trust }))).toBe("not_in_log");
    // A record whose proof is checked against another log's key.
    expect(refusal(await verifyRecord({ record, trust: { ...trust, log: fakeLog().trust } }))).toBe("not_in_log");
  });

  it("refuses an old manifest when the log holds a newer one for the same origin, and two different ones of one sequence", async () => {
    const old = await publish(manifestOf({ sequence: 1_700_000_000, commit: "a".repeat(40) }));
    const newer = await publish(manifestOf({ sequence: 1_800_000_000, commit: "b".repeat(40) }));
    const rolled = await verifyPageAgainstManifest(ORIGIN, goodScripts(), { record: old, trust, logView: [old, newer] });
    expect(refusal(rolled)).toBe("rolled_back");
    expect(rolled.ok ? "" : rolled.details[0]).toMatch(/sequence 1800000000/);
    expect(refusal(await verifyRecord({ record: newer, trust, logView: [old, newer] }))).toBe("ok");
    // The client's own high-water mark refuses it as well, with no log view at all.
    expect(refusal(await verifyRecord({ record: old, trust, highWater: 1_800_000_000 }))).toBe("rolled_back");
    // A "newer" record that does not verify proves nothing.
    const fake = clone(newer);
    fake.signed.manifest.sequence = 1_900_000_000;
    expect(refusal(await verifyRecord({ record: newer, trust, logView: [fake] }))).toBe("ok");
    // Two different manifests under one sequence: the log shows equivocation.
    const twin = await publish(manifestOf({ sequence: 1_800_000_000, commit: "d".repeat(40) }));
    expect(refusal(await verifyRecord({ record: newer, trust, logView: [twin] }))).toBe("equivocation");
  });

  it("asks a witness when told to, and refuses a checkpoint no witness cosigned", async () => {
    expect(refusal(await verifyRecord({ record, trust, requireWitness: true }))).toBe("not_witnessed");
    const seen: number[] = [];
    const witness: WitnessPort = { cosigned: async (cp) => { seen.push(cp.treeSize); return "cosigned"; } };
    expect(refusal(await verifyRecord({ record, trust, requireWitness: true, witness }))).toBe("ok");
    expect(seen).toEqual([record.entry.verification.inclusionProof!.treeSize]);
    expect(refusal(await verifyRecord({ record, trust, requireWitness: true, witness: { cosigned: async () => "not_cosigned" } }))).toBe("not_witnessed");
  });
});

describe("reproducible builds", () => {
  it("removes wrangler's two undeterministic files, and finds any difference between two builds", () => {
    const a = bundle(join(tmp, "a")), b = bundle(join(tmp, "b"));
    for (const d of [a, b]) {
      writeFileSync(join(d, "purser-try/worker/README.md"), `built at ${Math.random()}`);
      writeFileSync(join(d, "purser-try/worker/entry.js.map"), `{"sourceRoot":"${d}"}`);
    }
    expect(compareBuilds(bundleFiles(a, "purser-try"), bundleFiles(b, "purser-try")).length).toBe(2);
    expect(normaliseBundle(join(a, "purser-try/worker"))).toEqual(["README.md", "entry.js.map"]);
    normaliseBundle(join(b, "purser-try/worker"));
    expect(compareBuilds(bundleFiles(a, "purser-try"), bundleFiles(b, "purser-try"))).toEqual([]);
    writeFileSync(join(b, "purser-try/assets/assets/app.js"), `${APP_JS} `);
    expect(compareBuilds(bundleFiles(a, "purser-try"), bundleFiles(b, "purser-try"))).toEqual([expect.stringMatching(/^assets\/assets\/app\.js: differs/)]);
  });

  it("builds with an allow-listed environment: the pins and the public inputs, never a secret", () => {
    const env = buildEnv({ PATH: "/bin", HOME: "/h", CLOUDFLARE_API_TOKEN: "secret", KIT11_RELAY_TOKEN: "secret", PURSER_CODE_TRANSPARENCY_KEY: "secret", TRY_SIGN_ENABLED: "on" }, 1_796_000_000);
    expect(env).toEqual({ PATH: "/bin", HOME: "/h", TZ: "UTC", LC_ALL: "C", LANG: "C", SOURCE_DATE_EPOCH: "1796000000", WRANGLER_SEND_METRICS: "false", NO_COLOR: "1", TRY_SIGN_ENABLED: "on" });
  });

  it("refuses a Node other than .nvmrc's", () => {
    const pinned = readFileSync(".nvmrc", "utf8").trim();
    expect(toolchainRefusal(process.cwd(), { node: pinned, wrangler: "4.169.1", esbuild: "0.28.2" })).toBeNull();
    expect(toolchainRefusal(process.cwd(), { node: "24.0.0", wrangler: "4.169.1", esbuild: "0.28.2" })).toMatch(/not the pinned/);
  });

  it("a tampered bundle is not the manifest's: the gate names the file", () => {
    const m = manifestOf();
    expect(bundleAgainstManifest(m, "purser-try", bundleFiles(join(tmp, "good"), "purser-try"), COMMIT)).toEqual([]);
    const bad = bundle(join(tmp, "tampered"), `${APP_JS}/* changed */`);
    expect(bundleAgainstManifest(m, "purser-try", bundleFiles(bad, "purser-try"), COMMIT)).toEqual(expect.arrayContaining([expect.stringMatching(/assets\/assets\/app\.js: differs/), "the bundle's digest is not the manifest's"]));
    expect(bundleAgainstManifest(m, "purser-try", bundleFiles(join(tmp, "good"), "purser-try"), "e".repeat(40))).toEqual([expect.stringMatching(/not eeeeeeeeeeee/)]);
    expect(bundleAgainstManifest(manifestOf({ identical: false }), "purser-try", bundleFiles(join(tmp, "good"), "purser-try"), COMMIT)).toEqual(["the manifest does not record two identical builds"]);
  });
});

describe("the live code built again elsewhere (P17-015)", () => {
  const built = (js?: string) => bundleFiles(bundle(mkdtempSync(join(tmp, "again-")), js), "purser-try");
  const go = async (o: { record?: CodeLogRecord; onMain?: boolean; js?: string; target?: string; none?: boolean } = {}) => {
    const calls: [string, Record<string, string>][] = [];
    const r = await rebuildAndCompare({ record: o.record ?? record, trust, target: o.target ?? "purser-try", origin: ORIGIN },
      { onMain: () => o.onMain ?? true, build: (c, i) => { calls.push([c, i]); return o.none ? [] : built(o.js); } });
    return { ...r, calls };
  };
  it("the same source gives the same files: said with the commit and how many", async () => {
    expect(await go()).toEqual({ same: true, commit: COMMIT, files: 4, problems: [], calls: [[COMMIT, {}]] });
  });
  it("one changed line is caught and the file is named", async () => {
    const r = await go({ js: `${APP_JS} ` });
    expect(r.same).toBe(false);
    expect(r.problems[0]).toMatch(/^bundle vs manifest: assets\/assets\/app\.js: differs/);
  });
  it("builds nothing from an unsigned manifest, another site's, a commit not on main, or an unknown input", async () => {
    const changed = clone(record);
    changed.signed.manifest.files[0]!.size += 1;
    const inputs = await publish({ ...manifestOf(), build: { ...manifestOf().build, inputs: { NODE_OPTIONS: "--require ./x.js" } } });
    for (const [o, why] of [[{ record: changed }, /refused \(bad_signature\)/], [{ target: "kit11" }, /not kit11's/], [{ onMain: false }, /not on main/], [{ record: inputs }, /NODE_OPTIONS/]] as const) {
      const r = await go(o);
      expect([r.same, r.calls]).toEqual([false, []]);
      expect(r.problems.join()).toMatch(why);
    }
  });
  it("a build that gives nothing is never the same", async () => expect((await go({ none: true })).same).toBe(false));
  it("the nightly job does it for every Worker, with reads only and no secret", () => {
    const wf = parseYaml(readFileSync(".github/workflows/release-verify.yml", "utf8")) as { jobs: Record<string, { permissions: unknown; strategy: { matrix: { target: string[] } }; steps: { run?: string; with?: Record<string, unknown> }[] }> };
    const job = wf.jobs.workers!;
    expect(job.strategy.matrix.target).toEqual(TARGETS.map((t) => t.name));
    expect(job.permissions).toEqual({ contents: "read" });
    expect(job.steps[0]!.with!["egress-policy"]).toBe("block");
    for (const t of TARGETS) expect(String(job.steps[0]!.with!["allowed-endpoints"])).toContain(`${new URL(t.url).host}:443`);
    expect(JSON.stringify(job)).not.toContain("secrets.");
    expect(job.steps.at(-1)!.run).toContain('rebuild --only "$TARGET"');
  });
});

describe("the deploy gate", () => {
  const ok: Verdict = { ok: true, target: "purser-try", origin: ORIGIN, sequence: 1, commit: COMMIT, manifest_sha256: "0".repeat(64), log_index: 1, scripts_checked: 0 };
  const good: GateFacts = { treeRefusal: null, signature: { verified: true, how: "GitHub: valid" }, toolchainRefusal: null, build: { builds: 2, differences: [] }, manifests: [{ target: "purser-try", verdict: ok, bundleProblems: [] }] };

  it("lets a clean, signed, reproducible build with its signed and logged manifest through", () => {
    expect(codeGateRefusals(good)).toEqual([]);
  });

  it("refuses a dirty tree, an unsigned commit, a build that is not reproducible, and a missing or refused manifest", () => {
    expect(codeGateRefusals({ ...good, treeRefusal: "the tree has uncommitted changes ( M cloud/src/app.ts): commit them to main first" })).toEqual([expect.stringMatching(/uncommitted/)]);
    expect(codeGateRefusals({ ...good, signature: { verified: false, how: "GitHub: unsigned" } })).toEqual([expect.stringMatching(/signature is not verified \(GitHub: unsigned\)/)]);
    expect(codeGateRefusals({ ...good, build: { builds: 2, differences: ["worker/entry.js: differs"] } })).toEqual([expect.stringMatching(/not reproducible: 1 difference/)]);
    expect(codeGateRefusals({ ...good, build: { builds: 1, differences: [] } })).toEqual([expect.stringMatching(/built 1 time/)]);
    expect(codeGateRefusals({ ...good, build: null })).toEqual([expect.stringMatching(/no reproducible build/)]);
    expect(codeGateRefusals({ ...good, manifests: [] })).toEqual([expect.stringMatching(/no code manifest/)]);
    expect(codeGateRefusals({ ...good, manifests: [{ target: "kit11", verdict: null, bundleProblems: [] }] })).toEqual(["kit11: no code manifest published"]);
    expect(codeGateRefusals({ ...good, manifests: [{ target: "kit11", verdict: { ok: false, reason: "not_in_log", details: ["no inclusion proof"] }, bundleProblems: [] }] })).toEqual([expect.stringMatching(/refused \(not_in_log: no inclusion proof\)/)]);
    expect(codeGateRefusals({ ...good, toolchainRefusal: "Node 24 is not the pinned 22" })).toEqual(["Node 24 is not the pinned 22"]);
    // Every refusal at once, so the owner fixes them all in one go.
    expect(codeGateRefusals({ treeRefusal: "dirty", signature: { verified: false, how: "none" }, toolchainRefusal: null, build: null, manifests: [] })).toHaveLength(4);
  });

  // Staged rollout (4 Dec): until the code transparency key's public file is committed no manifest can be signed, so the
  // gate lets a deploy through without one, and only then; everything else it asks is asked as before.
  it("staged (no key committed): no manifest needed, a loud warning; still a clean tree, a signed commit and a reproducible build", () => {
    expect(codeTransparencyMode(false)).toBe("staged");
    const none: GateFacts = { ...good, manifests: [] };
    expect(codeGateRefusals(none, "staged")).toEqual([]);
    expect(codeGateRefusals({ ...none, manifests: [{ target: "kit11", verdict: null, bundleProblems: [] }] }, "staged")).toEqual([]);
    expect(codeGateRefusals({ ...none, treeRefusal: "the tree has uncommitted changes" }, "staged")).toEqual([expect.stringMatching(/uncommitted/)]);
    expect(codeGateRefusals({ ...none, signature: { verified: false, how: "git verify-commit: no signature" } }, "staged")).toEqual([expect.stringMatching(/signature is not verified/)]);
    expect(codeGateRefusals({ ...none, build: { builds: 2, differences: ["worker/entry.js: differs"] } }, "staged")).toEqual([expect.stringMatching(/not reproducible/)]);
    expect(codeGateRefusals({ ...none, build: null }, "staged")).toEqual([expect.stringMatching(/no reproducible build/)]);
    expect(codeGateRefusals({ ...none, toolchainRefusal: "Node 24 is not the pinned 22" }, "staged")).toEqual(["Node 24 is not the pinned 22"]);
    expect(STAGED_WARNING).toMatch(/^CODE TRANSPARENCY IS STAGED: .*NOT signed and NOT published/);
    // The live check: "no manifest served" is a warning, not a failure.
    expect(codeCheckOutcome("staged", ["kit11: /.well-known/purser-code-manifest.json answered 404: no code manifest is served"])).toEqual({ errors: [], warnings: [expect.stringMatching(/^staged, no manifest published yet: kit11: .* 404/)] });
  });

  it("enforced (key committed): the same facts are refused as before, and the live check fails on them; nothing skips it", () => {
    expect(codeTransparencyMode(true)).toBe("enforced");
    expect(codeGateRefusals({ ...good, manifests: [] }, "enforced")).toEqual([expect.stringMatching(/no code manifest/)]);
    expect(codeGateRefusals({ ...good, manifests: [{ target: "kit11", verdict: null, bundleProblems: [] }] }, "enforced")).toEqual(["kit11: no code manifest published"]);
    expect(codeGateRefusals({ ...good, manifests: [] })).toEqual(codeGateRefusals({ ...good, manifests: [] }, "enforced"));
    expect(codeCheckOutcome("enforced", ["kit11: no code manifest is served"])).toEqual({ errors: ["kit11: no code manifest is served"], warnings: [] });
    // scripts/deploy.ts takes the mode from the committed file alone: no flag, variable or argument decides it.
    const deploy = readFileSync(new URL("../scripts/deploy.ts", import.meta.url), "utf8");
    expect(deploy).toContain("const mode = codeTransparencyMode(existsSync(join(root, CODE_PUB_FILE)));");
    expect(deploy.match(/codeTransparencyMode\(/g)).toHaveLength(1);
    expect(deploy).toContain("codeGateRefusals(facts, mode)");
    expect(deploy).toContain("codeCheckOutcome(mode, codeProblems)");
  });

  it("reads GitHub's verification of a commit", () => {
    expect(githubSignature({ commit: { verification: { verified: true, reason: "valid" } } })).toEqual({ verified: true, how: "GitHub: valid" });
    expect(githubSignature({ commit: { verification: { verified: false, reason: "unsigned" } } })).toEqual({ verified: false, how: "GitHub: unsigned" });
    expect(githubSignature({})).toMatchObject({ verified: false });
  });

  it("serves the manifest beside the deployed files: purser-try's assets, kit11 a folder of its own with its headers", () => {
    const [tryT, kit11] = TARGETS as [Target, Target];
    const dir = join(tmp, "stage");
    mkdirSync(join(dir, "purser-try", "assets"), { recursive: true });
    writeFileSync(join(dir, "purser-try", "assets", "icon.png"), "png");
    const s1 = stageServed(tryT, dir, record);
    expect(JSON.parse(readFileSync(join(s1, ".well-known", "purser-code-manifest.json"), "utf8"))).toEqual(record);
    expect(existsSync(join(s1, "icon.png"))).toBe(true);
    // The bundle's own assets folder is not touched (it is what was attested).
    expect(existsSync(join(dir, "purser-try", "assets", ".well-known"))).toBe(false);
    const s2 = stageServed(kit11, dir, record);
    expect(readFileSync(join(s2, "_headers"), "utf8")).toMatch(new RegExp(`^${reEscape(CODE_MANIFEST_PATH)}\\n {2}Content-Type: application/json`));
    const stamp = ["--var", "GIT_SHA:x"];
    expect(deploySteps(kit11, "/b", stamp, "r".repeat(64), "/node", s2)[0]!.args).toEqual(["worker/node_modules/wrangler/bin/wrangler.js", "deploy", "/b/kit11/worker/index.js", "--no-bundle", "--assets", s2, "-c", "worker/wrangler.jsonc", ...stamp]);
    expect(deploySteps(tryT, "/b", stamp, undefined, "/node", s1).at(-1)!.args).toContain(s1);
  });
});

describe("after a deploy: the live site against its manifest", () => {
  const site = (o: { appJs?: string; integrity?: string | null; served?: unknown; inline?: string } = {}) => {
    const integrity = o.integrity === undefined ? sriOf(sha384(APP_JS)) : o.integrity;
    const html = `<!doctype html><script type="application/json">{"not":"run"}</script><script type="module" nonce="abc">${o.inline ?? INLINE}</script><script src="/assets/app.js"${integrity ? ` integrity="${integrity}"` : ""}></script>`;
    const files: Record<string, string> = { [CODE_MANIFEST_PATH]: JSON.stringify(o.served ?? record), "/assets/app.js": o.appJs ?? APP_JS, "/icon.png": "png", "/approve/P-0001": html };
    const asked: string[] = [];
    const f = async (url: string) => {
      const p = new URL(url).pathname;
      asked.push(p);
      return files[p] === undefined ? new Response("no", { status: 404 }) : new Response(files[p], { status: 200 });
    };
    return { f, asked };
  };

  it("passes a site that serves exactly its manifest, and reads only the data block as not a script", async () => {
    const { f, asked } = site();
    const out = await liveCodeCheck(record, trust, f);
    expect(out.problems).toEqual([]);
    expect(asked).toEqual(expect.arrayContaining([CODE_MANIFEST_PATH, "/assets/app.js", "/icon.png", "/approve/P-0001"]));
    expect(scriptsOfHtml('<script type="application/json">{}</script><script src="/a.js" integrity="sha384-x"></script>')).toEqual([{ src: "/a.js", integrity: "sha384-x", text: "", type: null }]);
  });

  it("fails loudly on a changed file, a missing integrity attribute, an injected inline script, or another manifest served", async () => {
    expect((await liveCodeCheck(record, trust, site({ appJs: "evil()" }).f)).problems).toEqual(expect.arrayContaining([expect.stringMatching(/^\/assets\/app\.js: serves sha384-/), expect.stringMatching(/its bytes differ from the published build/)]));
    expect((await liveCodeCheck(record, trust, site({ integrity: null }).f)).problems).toEqual([expect.stringMatching(/carries integrity none/)]);
    expect((await liveCodeCheck(record, trust, site({ inline: "steal()" }).f)).problems).toEqual(expect.arrayContaining([expect.stringMatching(/an inline script the manifest does not list/)]));
    // A file the page's own script loads later (Purser Cloud's screens): listed, so fetched and held to the manifest too.
    const later = await publish({ ...manifestOf(), pages: record.signed.manifest.pages.map((p) => ({ ...p, scripts: [...p.scripts, { src: "/assets/portal/books.js", sha384: sha384("books()") }] })) });
    const withLater = (body?: string) => { const s = site({ served: later }); return async (u: string) => (new URL(u).pathname === "/assets/portal/books.js" && body !== undefined ? new Response(body) : s.f(u)); };
    expect((await liveCodeCheck(later, trust, withLater("books()"))).problems).toEqual([]);
    for (const body of ["evil()", undefined]) expect((await liveCodeCheck(later, trust, withLater(body))).problems.join(" "), String(body)).toContain("/assets/portal/books.js");
    const older = await publish(manifestOf({ sequence: 1_600_000_000 }));
    expect((await liveCodeCheck(record, trust, site({ served: older }).f)).problems).toEqual([expect.stringMatching(/is not the record published/)]);
  });
});

// P10-020: the version Cloudflare runs, read with a read-only token, held to the signed manifest. A fake Cloudflare.
describe("the running Worker against the signed manifest", () => {
  const V1 = "11111111-2222-3333-4444-555555555555", ENTRY = "export default {};\n", ACCOUNT = "0123456789abcdef0123456789abcdef", TOKEN = "read-only-test-token";
  const git: MainGit = { onMain: (s) => (s === COMMIT ? COMMIT : null), holds: (b, a) => b === a || a === "0".repeat(40) };
  type Live = { versions?: { version_id: string; percentage: number }[]; stamp?: string | null; modules?: Record<string, string>; refuse?: string };
  const cloudflare = (l: Live = {}) => async (url: string, init?: RequestInit): Promise<Response> => {
    const u = new URL(url), ok = (result: unknown) => Response.json({ success: true, result });
    expect(u.origin).toBe("https://api.cloudflare.com");
    expect({ method: init?.method ?? "GET", redirect: init?.redirect, auth: new Headers(init?.headers).get("authorization") }).toEqual({ method: "GET", redirect: "error", auth: `Bearer ${TOKEN}` });
    const what = u.pathname.split("/workers/scripts/purser-try/")[1]!;
    if (l.refuse && what.startsWith(l.refuse)) return Response.json({ success: false, errors: [{ code: 10000 }] }, { status: 403 });
    if (what === "deployments") return ok({ deployments: [{ versions: l.versions ?? [{ version_id: V1, percentage: 100 }] }, { versions: [{ version_id: "older", percentage: 100 }] }] });
    if (what === `versions/${V1}`) return ok({ resources: { bindings: l.stamp === null ? [] : [{ type: "plain_text", name: "GIT_SHA", text: l.stamp ?? COMMIT.slice(0, 12) }] } });
    const form = new FormData();
    for (const [k, v] of Object.entries(l.modules ?? { "entry.js": ENTRY })) form.append(k, new Blob([v]), k);
    return new Response(form);
  };
  const look = (l: Live = {}, o: Partial<Parameters<typeof liveScriptProblems>[0]> = {}) => liveScriptProblems({ target: { name: "purser-try", url: ORIGIN, entry: "entry.js" }, record, trust, git, recorded: COMMIT, token: TOKEN, account: ACCOUNT, fetch: cloudflare(l), ...o });

  it("the deployed version, alone, with the manifest's modules and commit: nothing to say", async () => {
    expect(await look()).toEqual([]);
    expect(await look({}, { recorded: "0".repeat(40) })).toEqual([]); // newer than the record: a deploy that was not recorded
    expect(await look({}, { recorded: null })).toEqual([]);
  });
  it("changed code, code added, code missing", async () => {
    expect(await look({ modules: { "entry.js": "export default { evil: 1 };" } })).toEqual(["purser-try: module entry.js live is not the one in the signed manifest"]);
    expect(await look({ modules: { "entry.js": ENTRY, "extra.js": "x" } })).toEqual(["purser-try: module extra.js is live but not in the signed manifest"]);
    expect(await look({ modules: { "other.js": "x" } })).toHaveLength(2);
  });
  it("a second version for one request in a hundred, a version without a commit, one of another commit", async () => {
    expect(await look({ versions: [{ version_id: V1, percentage: 99 }, { version_id: "x", percentage: 1 }] })).toEqual(["purser-try: 2 version(s) answer (99%, 1%), not one alone at 100%"]);
    expect(await look({ versions: [] })).toEqual(["purser-try: 0 version(s) answer (none read), not one alone at 100%"]);
    expect(await look({ stamp: null })).toEqual([expect.stringContaining("names no commit")]);
    expect(await look({ stamp: "d".repeat(12) })).toEqual([`purser-try: the version that answers is stamped ${"d".repeat(12)}, the signed manifest is for ${COMMIT.slice(0, 12)}`]);
  });
  it("an old signed version put back, one not on main, another target's manifest, one not signed by the key", async () => {
    expect(await look({}, { recorded: "e".repeat(40) })).toEqual([expect.stringMatching(/does not hold e{12}, the last deployment on record: an older version was put back/)]);
    expect(await look({}, { git: { ...git, onMain: () => null } })).toEqual([expect.stringContaining("is not on main")]);
    expect(await look({}, { target: { name: "purser-cloud", url: ORIGIN, entry: "entry.js" } })).toEqual([expect.stringContaining("is for purser-try on")]);
    const forged = clone(record);
    forged.signed.manifest.files.find((f) => f.path === "worker/entry.js")!.sha384 = sha384("export default { evil: 1 };");
    // Refused before Cloudflare is asked anything: nothing is compared with a list nobody signed.
    expect(await look({}, { record: forged, fetch: async () => { throw new Error("asked"); } })).toEqual(["purser-try: the manifest the site serves is refused (bad_signature)"]);
    expect(await look({}, { record: { hello: 1 } })).toEqual(["purser-try: the manifest the site serves is refused (malformed)"]);
  });
  it("what Cloudflare does not answer is an error, never a pass, and names no token or account", async () => {
    for (const refuse of ["deployments", "versions", "content"]) {
      const e = await look({ refuse }).then(() => null, (x: Error) => x.message);
      expect(e, refuse).toMatch(/403/);
      expect(e).not.toContain(TOKEN);
      expect(e).not.toContain(ACCOUNT);
    }
  });
  it("the last deployment on record is the newest success, not a failed or replaced one", async () => {
    const f = (states: Record<string, string>) => async (url: string) => {
      const m = /\/deployments\/(\d+)\/statuses/.exec(url);
      return Response.json(m ? [{ state: states[m[1]!] }] : [{ id: 3, sha: "3".repeat(40) }, { id: 2, sha: "2".repeat(40) }, { id: 1, sha: "1".repeat(40) }]);
    };
    expect(await recordedDeployment("o/r", "kit11", undefined, f({ 3: "failure", 2: "success", 1: "inactive" }))).toBe("2".repeat(40));
    expect(await recordedDeployment("o/r", "kit11", undefined, async () => Response.json([]))).toBeNull();
    // Only failed ones say nothing about what should run: never read as "none on record".
    await expect(recordedDeployment("o/r", "kit11", undefined, f({ 3: "failure", 2: "error" }))).rejects.toThrow(/none of the last 3 deployments of kit11/);
    await expect(recordedDeployment("o/r", "kit11", "t", async () => new Response("no", { status: 500 }))).rejects.toThrow(/answered 500/);
  });
});

describe("the code transparency key", () => {
  it("is made at random, its private half 0600 outside the repo, its public halves committed; never written over", async () => {
    const root = mkdtempSync(join(tmp, "repo-"));
    const out = join(tmp, "keys", "code.pem");
    const pub = await generateCodeKey(root, out);
    expect(statSync(out).mode & 0o777).toBe(0o600);
    const committed = JSON.parse(readFileSync(join(root, CODE_PUB_FILE), "utf8")) as { ed25519: string; ml_dsa_65: string };
    expect(committed).toMatchObject({ ed25519: pub.ed25519, ml_dsa_65: pub.ml_dsa_65 });
    await expect(generateCodeKey(root, out)).rejects.toThrow(/not overwritten/);
    await expect(generateCodeKey(root, join(tmp, "keys", "second.pem"))).rejects.toThrow(/--replace/);
    await expect(generateCodeKey(root, join(root, "inside.pem"), { replace: true })).rejects.toThrow(/inside the repository/);
    // Loaded from the environment, it must be the committed key, and not another Purser key.
    const pem = readFileSync(out, "utf8");
    expect((await loadCodeKey(root, { [CODE_KEY_ENV]: pem })).edPublic).toBe(pub.ed25519);
    await expect(loadCodeKey(root, { [CODE_KEY_ENV]: pem, PURSER_TRANSPARENCY_KEY: pem })).rejects.toThrow(/its own key/);
    await expect(loadCodeKey(root, { [CODE_KEY_ENV]: edPem() })).rejects.toThrow(CodeKeyError);
    await expect(loadCodeKey(root, {})).rejects.toThrow(/no code transparency key/);
    // Its ML-DSA-65 half is its own: not the checkpoint key's derivation of the same seed.
    const k = await codeKeyFromPem(pem);
    const { mlDsaFromSeed, ed25519Seed } = await import("../src/audit/pq.js");
    expect(k.pq.publicKey).not.toBe(mlDsaFromSeed(ed25519Seed(k.ed)).publicKey);
    await expect(codeKeyFromPem(ecKey().privateKey.export({ type: "pkcs8", format: "pem" }).toString())).rejects.toThrow(/not an Ed25519 key/);
  });
});
