// "Your key" on the sample machine: the page's own code over a made-up key, record and disk. Nothing is asked of a key.
import { emptyRecord, type KeyRecord } from "../src/key/facts.js";
import { yourKeyCalls, type VaultHolder, type YourKeyDeps } from "../src/key/desk.js";
import type { KeyInfo } from "../src/purserKey.js";

const STANDARD = { aaguid: "00000000-0000-0000-0000-000000000000", versions: ["U2F_V2", "FIDO_2_0", "FIDO_2_1"], extensions: ["credProtect", "hmac-secret"], options: { rk: true, up: true, clientPin: true }, algorithms: [{ alg: -7 }, { alg: -8 }] } as unknown as KeyInfo;
export function sampleYourKey(now: () => Date, vault: YourKeyDeps["vault"], o: { keys?: YourKeyDeps["look"]; record?: KeyRecord } = {}) {
  const at = "2026-12-20T09:12:00.000Z", record: KeyRecord = o.record ?? { ...emptyRecord("owner"), paper: { at, slot: 1 }, login: { at, trial: false }, used: { at, what: "try" }, practised: { at, what: "key" } };
  const holder: VaultHolder = { waits: () => false, copy: () => null, on: () => record.vault !== null, isOpen: () => true, forget: () => undefined, sweep: () => undefined, pub: () => null, key: () => null, take: () => true };
  const calls = yourKeyCalls({
    now, holder, vault, record: () => record, look: o.keys ?? (async () => ({ keys: [{ name: "Security key (sample)", info: STANDARD }], loginKeys: 1, agentsResume: true })),
    disk: async () => JSON.stringify({ v: 1, at: now().toISOString(), devices: [{ dev: "/dev/sample", list: "SLOT TYPE\n   0 password\n   1 recovery\n   2 tpm2\n", tokens: [{ type: "systemd-tpm2", pin: true, pcrs: "" }] }] }),
    desktopLook: () => ({ dark: false, contrast: false, reader: false, scale: 1 }), start: async () => true, ask: async (q) => { if (q.op !== "look") return { ok: false, code: "sample", say: "Sample machine: there is no key here." }; record.look = q.look; return { ok: true }; },
    sign: { files: () => [{ dir: "Documents", name: "Lease (sample).pdf", state: "yours" }, { dir: "Downloads", name: "Quote (sample).pdf", state: "unsigned" }], commits: () => [], path: () => null, keep: () => false, gitOn: () => false, setGit: () => true },
  });
  /** Pressed bare (no body), a call that needs one says so in place of a refusal, as the other sample calls do. */
  const bare = (f: (typeof calls)["yourkey.read"], says: string) => async (b: unknown) => (b === null || b === undefined || (typeof b === "object" && !Object.keys(b).length) ? { ok: true as const, data: null, message: says } : f(b));
  const says = "Sample machine: choose on its page";
  return { ...calls, "yourkey.start": bare(calls["yourkey.start"], says), "yourkey.sound": bare(calls["yourkey.sound"], says), "yourkey.deep": bare(calls["yourkey.deep"], says), "yourkey.sign_file": bare(calls["yourkey.sign_file"], says), "yourkey.git": bare(calls["yourkey.git"], says), "yourkey.vault_open": bare(calls["yourkey.vault_open"], says), "yourkey.vault_close": bare(calls["yourkey.vault_close"], says) };
}
