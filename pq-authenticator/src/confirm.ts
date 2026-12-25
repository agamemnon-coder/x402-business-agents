// The approval window: the extension's own page, which the page's scripts cannot reach or draw over. It shows where the
// request comes from and, for a payment, the payee and the amount from the terms themselves, then every other member of
// them (one it cannot show in full is refused); it hashes those terms itself and offers to sign only when they give
// exactly the challenge (what you see is what you sign). It unlocks the key store with the platform
// passkey's PRF (Face ID, Touch ID, Windows Hello) or a PIN, and hands the unlock key (a non-extractable
// WebCrypto key) or the PIN to the service worker, which alone unwraps and signs.

import { b64u, unb64u } from "./core/bytes.js";
import { explain, type Explained } from "./core/purser.js";
import { kekFromPrf, MIN_PIN_LENGTH } from "./core/vault.js";
import type { WindowView } from "./protocol.js";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const rid = new URLSearchParams(location.search).get("r") ?? "";
const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n));

type Reply = { ok?: true; error?: string; retry?: boolean; view?: WindowView; done?: boolean };
async function call(msg: Record<string, unknown>): Promise<Reply> {
  const reg = await navigator.serviceWorker.ready;
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = (e) => resolve(e.data as Reply);
    reg.active!.postMessage({ ...msg, rid }, [ch.port2]);
  });
}

function el(tag: string, cls: string, text?: string): HTMLElement {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
function rows(list: [string, string][]): HTMLElement {
  const dl = el("dl", "rows");
  for (const [k, v] of list) { dl.append(el("dt", "", k), el("dd", k.includes("SHA-256") || k.includes("key") || k.includes("passkey") ? "mono" : "", v)); }
  return dl;
}
const say = (text: string, kind: "" | "bad" | "ok" = "") => { const s = $("status"); s.textContent = text; s.className = `status ${kind}`; };
let busy = false;
function setBusy(on: boolean) { busy = on; for (const b of document.querySelectorAll<HTMLButtonElement>("button")) b.disabled = on; }


/** PRF from this device's own platform passkey for the extension (its RP ID is the extension's id). */
async function prfOutput(credentialId: string | null, salt: Uint8Array): Promise<{ out: Uint8Array; credentialId: string }> {
  let id = credentialId;
  type Prf = { prf?: { results?: { first?: ArrayBuffer } } };
  if (!id) {
    const made = (await navigator.credentials.create({ publicKey: {
      rp: { name: "Purser PQ Authenticator" }, user: { id: rand(16), name: "purser-pq-vault", displayName: "Purser PQ Authenticator" }, challenge: rand(32),
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" },
      extensions: { prf: { eval: { first: salt } } } as AuthenticationExtensionsClientInputs,
    } })) as PublicKeyCredential;
    id = b64u(made.rawId);
    const first = (made.getClientExtensionResults() as Prf).prf?.results?.first;
    if (first) return { out: new Uint8Array(first), credentialId: id };
  }
  const got = (await navigator.credentials.get({ publicKey: {
    challenge: rand(32), allowCredentials: [{ type: "public-key", id: unb64u(id) as Uint8Array<ArrayBuffer> }], userVerification: "required",
    extensions: { prf: { eval: { first: salt } } } as AuthenticationExtensionsClientInputs,
  } })) as PublicKeyCredential;
  const first = (got.getClientExtensionResults() as Prf).prf?.results?.first;
  if (!first) throw new Error("this device's passkey has no PRF (hmac-secret): use a PIN instead");
  return { out: new Uint8Array(first), credentialId: id };
}

async function act(msg: Record<string, unknown>, doneText: string) {
  if (busy) return;
  setBusy(true);
  say("Working…");
  try {
    const r = await call(msg);
    if (r.ok) { say(`${doneText} This window stays open for the next request; you may close it.`, "ok"); $("actions").hidden = true; $("setup").hidden = true; $("close").hidden = false; return; }
    say(r.error ?? "Refused.", "bad");
    if (!r.retry) { $("actions").hidden = true; $("close").hidden = false; }
  } catch (e) {
    say((e as Error).message, "bad");
  } finally {
    setBusy(false);
  }
}

async function main() {
  const r = await call({ op: "load" });
  if (!r.view) { say(r.error ?? "This request is no longer open.", "bad"); $("close").hidden = false; return; }
  const v = r.view;
  $("origin").textContent = v.origin;
  setInterval(() => { void call({ op: "keepalive" }); }, 10_000);
  const what = $("what");
  // Checked here again, from what this window shows: the claim must hash to exactly the challenge.
  let ex: Explained | { refused: string } | null = null;
  if (v.op === "get" && v.credential) ex = v.refused ? { refused: v.refused } : await explain(unb64u(v.challenge), v.claim, v.credential);
  if (v.op === "get" && ex && "refused" in ex) {
    $("title").textContent = "Refused: nothing was signed";
    what.append(el("p", "refused", ex.refused));
    $("close").hidden = false;
    return;
  }
  if (v.op === "get" && ex && !("refused" in ex)) {
    if (ex.kind === "approve") {
      $("title").textContent = ex.title;
      if (ex.headline) what.append(el("p", "payee", ex.headline.payee), el("p", "amount", ex.headline.amount));
    } else $("title").textContent = ex.kind === "revoke" ? "Remove this post-quantum key?" : ex.kind === "vouch" ? "Vouch for a new post-quantum key?" : "Bind this post-quantum key?";
    what.append(rows(ex.rows), el("p", "match ok", "✓ The challenge is SHA-256(\"purser/approve/v1\" ‖ the hash of exactly what is shown here)."));
  }
  if (v.op === "create") {
    $("title").textContent = "Create your post-quantum key?";
    const claim = (v.claim ?? {}) as { partner_credential_id?: unknown };
    what.append(rows([["What", "An ML-DSA-65 key (COSE -49) that signs beside your passkey, never instead of it"], ["For", v.user ?? ""], ["Your passkey", String(claim.partner_credential_id ?? "(not named)")],
      ["Kept", v.keyHost ? `sealed in this computer's TPM by ${v.keyHost.name} ${v.keyHost.version}`.trim() : "in this browser profile, wrapped; unlocked by your platform passkey"]]));
  }
  if (v.credential?.backend === "tpm") what.append(el("p", "muted", "This key is sealed in the TPM: the Purser PQ key host asks for its own PIN."));
  const act$ = $("actions");
  act$.hidden = false;
  $("cancel").onclick = () => act({ op: "cancel" }, "Cancelled: nothing was signed.");
  const pinBox = $<HTMLInputElement>("pin");
  const useHost = v.op === "create" ? v.keyHost !== null : v.credential?.backend === "tpm";
  if (useHost) {
    const b = $<HTMLButtonElement>("approve-host");
    b.hidden = false;
    b.onclick = () => act({ op: "approve", host: true }, "Done.");
  } else if (!v.vault.prf && !v.vault.pin) {
    $("setup").hidden = false;
    $<HTMLButtonElement>("setup-prf").onclick = async () => {
      setBusy(true);
      try {
        const salt = rand(32);
        const { out, credentialId } = await prfOutput(null, salt);
        const kek = await kekFromPrf(out);
        const pin = $<HTMLInputElement>("setup-pin").value;
        setBusy(false);
        await act({ op: "setup", prf: { kek, credentialId, salt: b64u(salt) }, ...(pin ? { pin } : {}) }, "Set up, and done.");
      } catch (e) { setBusy(false); say((e as Error).message, "bad"); }
    };
    $<HTMLButtonElement>("setup-pin-only").onclick = async () => {
      const pin = $<HTMLInputElement>("setup-pin").value;
      if (pin.length < MIN_PIN_LENGTH) { say(`A PIN has at least ${MIN_PIN_LENGTH} characters.`, "bad"); return; }
      await act({ op: "setup", pin }, "Set up, and done.");
    };
  } else {
    if (v.vault.prf) {
      const b = $<HTMLButtonElement>("approve-prf");
      b.hidden = false;
      b.onclick = async () => {
        setBusy(true);
        try {
          const { out } = await prfOutput(v.vault.prf!.credentialId, unb64u(v.vault.prf!.salt));
          const kek = await kekFromPrf(out);
          setBusy(false);
          await act({ op: "approve", kek }, "Signed.");
        } catch (e) { setBusy(false); say((e as Error).message, "bad"); }
      };
    }
    if (v.vault.pin) {
      $("pin-row").hidden = false;
      $<HTMLButtonElement>("approve-pin").onclick = () => act({ op: "approve", pin: pinBox.value }, "Signed.");
    }
  }
}

$("close").onclick = () => window.close();
main().catch((e) => say((e as Error).message, "bad"));
