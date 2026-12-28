// The console's key-transparency card (#/approval-log, "The keys that can approve for you"; cloud/src/keyLogView.ts): every
// approval key from the company's key log, those that can approve and those that cannot (with why), any key the
// database holds that the log does not, and the device's own check: the browser keeps the last head it saw and checks the
// RFC 9162 consistency proof itself (WebCrypto), so a fork shows in red whatever the server says.
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { KEYLOG_VIEW_JS } from "../cloud/src/keyLogView.js";
import { consistencyProof, leafHashOf, rootOf } from "../src/keylog/merkle.js";
import { MESSAGES } from "../src/ui/i18n.js";

class Node {
  kids: (Node | string)[] = [];
  constructor(readonly tag: string, public cls: string) {}
}
const el = (tag: string, cls: string, kids?: unknown): Node => {
  const n = new Node(tag, cls);
  n.kids = ([] as unknown[]).concat(kids ?? []).filter((k) => k !== null && k !== undefined && k !== false) as (Node | string)[];
  return n;
};
const text = (n: Node | string): string => (typeof n === "string" ? n : n.kids.map(text).join(""));
const { keyLogShown, keyLogViewOf, keyLogConsistent } = new Function(`${KEYLOG_VIEW_JS.replace(/\n\/\/ The device's last seen head[\s\S]*$/, "")}\nreturn { keyLogShown, keyLogViewOf, keyLogConsistent };`)() as {
  keyLogShown: (m: unknown, log: unknown) => boolean;
  keyLogViewOf: (m: unknown, log: unknown, check: unknown, t: unknown, e: typeof el, f: unknown) => Node[] | null;
  keyLogConsistent: (m: number, n: number, oldRoot: string, newRoot: string, proof: string[]) => Promise<boolean>;
};
const tr = (lang: "en" | "nl") => {
  const m = MESSAGES[lang] as Record<string, string>;
  return (k: string, v: Record<string, unknown> = {}) => (m[k] ?? `MISSING:${k}`).replace(/\{(\w+)\}/g, (_, x: string) => String(v[x] ?? `{${x}}`));
};
const fmt = { stamp: (iso: string) => `at ${iso}` };
const CFO = { kind: "session", demo: null, role: "cfo", scopes: ["read", "approve"], user: { id: "u_carla" } };
const key = (o: Record<string, unknown>) => ({ credential_id: "k", label: "Carla CFO", algorithm: "ES256", fingerprint_short: "3FA0-91C2-7B44-0E1D", enrolled_at: "2026-11-10T09:00:00.000Z",
  authorised: "first_key", how: null, status: "active", revoked_at: null, not_before: null, problem: null, database: "active", can_approve: true, ...o });
const LOG = {
  on: true, state: "ok", reason: null, log_id: "ab".repeat(16), head: { size: 3, root: "cd".repeat(32) },
  keys: [key({}), key({ credential_id: "k2", label: "Dirk Owner", authorised: "approver_key" }),
    key({ credential_id: "k3", label: "Sam CFO", authorised: "operator", how: "cosigned", not_before: "2099-01-01T00:00:00.000Z", can_approve: false }),
    key({ credential_id: "k4", label: "Old phone", status: "revoked", revoked_at: "2026-11-11T09:00:00.000Z", can_approve: false })],
  unlogged: [{ credential_id: "evil", label: "Mallory" }],
};

describe("the keys that can approve for you", () => {
  it("lists the log's keys that can approve, then those that cannot with why, and the keys the log does not hold, in both languages", () => {
    for (const lang of ["en", "nl"] as const) {
      const kids = keyLogViewOf(CFO, LOG, { ok: true, fresh: 0 }, tr(lang), el, fmt)!;
      const all = kids.map(text).join("\n");
      expect(all).not.toContain("MISSING:");
      expect(all).toContain(tr(lang)("cs.kt.can_h"));
      const lists = kids.filter((k) => k.tag === "ul").map((u) => u.kids.map(text));
      expect(lists[0]!.map((l) => l.split(" · ")[0])).toEqual(["Carla CFO", "Dirk Owner"]);
      expect(lists[1]!.join("\n")).toContain(tr(lang)("cs.kt.cooling", { when: "at 2099-01-01T00:00:00.000Z" }));
      expect(lists[1]!.join("\n")).toContain(tr(lang)("cs.kt.revoked", { when: "at 2026-11-11T09:00:00.000Z" }));
      expect(all).toContain(tr(lang)("cs.kt.unlogged", { names: "Mallory" }));
      expect(all).toContain("3FA0-91C2-7B44-0E1D");
    }
  });

  it("a fork this device sees is shown in red whatever the server says; new key events since the last look are counted; a log that does not verify lists no keys", () => {
    const forked = keyLogViewOf(CFO, LOG, { ok: false, kind: "fork" }, tr("en"), el, fmt)!;
    expect(forked.find((k) => k.cls === "note-bad")).toBeTruthy();
    expect(text(forked.find((k) => k.cls === "note-bad")!)).toMatch(/^This device saw another version of this log before\./);
    expect(text(keyLogViewOf(CFO, LOG, { ok: true, fresh: 2 }, tr("en"), el, fmt)!.find((k) => k.cls === "note-warn")!)).toMatch(/^2 key event/);
    const bad = keyLogViewOf(CFO, { ...LOG, state: "fork", reason: "rewritten" }, null, tr("en"), el, fmt)!;
    expect(bad.filter((k) => k.tag === "ul")).toEqual([]);
    expect(text(bad[2]!)).toMatch(/^This log was rewritten\. No approval counts/);
    for (const state of ["fork", "rollback", "bad_head", "tampered"]) expect(text(keyLogViewOf(CFO, { ...LOG, state, reason: "its latest tree head cannot be read" }, null, tr("nl"), el, fmt)![2]!)).not.toMatch(/MISSING|tree head|[{}]/);
    expect(keyLogShown({ ...CFO, demo: "demo" }, LOG)).toBe(false);
    expect(keyLogShown(CFO, { ...LOG, on: false })).toBe(false);
  });

  it("the device's own consistency check (WebCrypto) agrees with the server's RFC 9162 code, and refuses a fork", async () => {
    const leaves = Array.from({ length: 9 }, (_, i) => leafHashOf(Buffer.from(`e${i}`)));
    for (const m of [1, 2, 3, 4, 5, 8]) {
      expect(await keyLogConsistent(m, 9, rootOf(leaves.slice(0, m)), rootOf(leaves), consistencyProof(leaves, m))).toBe(true);
      const forked = [leafHashOf(Buffer.from("other")), ...leaves.slice(1)];
      expect(await keyLogConsistent(m, 9, rootOf(leaves.slice(0, m)), rootOf(forked), consistencyProof(forked, m))).toBe(false);
    }
    expect(await keyLogConsistent(9, 8, rootOf(leaves), rootOf(leaves.slice(0, 8)), [])).toBe(false);
  });

  it("the console carries the card and its words", () => {
    const html = consolePage("n0nce", { origin: "https://cloud.example", rpId: "cloud.example", mailDomain: "in.example", engine: true });
    expect(html).toContain("async function logCard(path,id,viewOf)");
    expect(html).toContain("logCard('/v1/engine/keylog','keylog',keyLogViewOf)");
    for (const k of Object.keys(MESSAGES.en).filter((x) => x.startsWith("cs.kt."))) {
      expect(k in MESSAGES.nl, k).toBe(true);
      expect(html).toContain(`"${k}":`);
    }
  });
});
