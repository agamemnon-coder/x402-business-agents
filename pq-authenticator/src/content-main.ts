// The page's side (MAIN world, on Purser's origins only), as password managers' passkey extensions do: it wraps
// navigator.credentials.create/get, asks the extension first, and falls through to the browser's own WebAuthn,
// untouched, for everything the extension does not take (every hardware passkey). Nothing here holds a key or decides
// anything: the service worker and the approval window do. It turns the extension's JSON answer into an object the
// page reads as it reads a PublicKeyCredential (instanceof included).

import { MESSAGE_TAG, type Answer, type CredentialJSON, type OptionsJSON, type PageRequest } from "./protocol.js";

(() => {
  const c = navigator.credentials as CredentialsContainer | undefined;
  if (!c || (window as { __purserPq?: boolean }).__purserPq) return;
  (window as { __purserPq?: boolean }).__purserPq = true;
  const native = { create: c.create.bind(c), get: c.get.bind(c) };

  const b64u = (b: ArrayBuffer | ArrayBufferView): string => {
    const u = b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    let s = "";
    for (const x of u) s += String.fromCharCode(x);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  const unb64u = (s: string): ArrayBuffer => {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
    return Uint8Array.from(bin, (ch) => ch.charCodeAt(0)).buffer;
  };
  const isBuf = (v: unknown): v is ArrayBuffer | ArrayBufferView => v instanceof ArrayBuffer || ArrayBuffer.isView(v);
  /** The options as JSON: buffers as base64url; the claim (extensions.purser) as plain JSON. */
  const json = (v: unknown, depth = 0): unknown => {
    if (depth > 12) throw new TypeError("options nested too deep");
    if (isBuf(v)) return b64u(v);
    if (Array.isArray(v)) return v.map((x) => json(x, depth + 1));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([k]) => k !== "signal").map(([k, x]) => [k, json(x, depth + 1)]));
    return v;
  };

  let seq = 0;
  const ask = (kind: "pq/create" | "pq/get", options: OptionsJSON, signal?: AbortSignal | null): Promise<Answer> => new Promise((resolve) => {
    const rid = `r${Date.now().toString(36)}${(++seq).toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    const onMsg = (e: MessageEvent) => {
      const d = e.data as { tag?: unknown; dir?: unknown; rid?: unknown; ans?: Answer };
      if (e.source !== window || !d || d.tag !== MESSAGE_TAG || d.dir !== "res" || d.rid !== rid) return;
      window.removeEventListener("message", onMsg);
      resolve(d.ans ?? { fallthrough: true });
    };
    window.addEventListener("message", onMsg);
    signal?.addEventListener("abort", () => {
      window.postMessage({ tag: MESSAGE_TAG, dir: "req", req: { kind: "pq/abort", rid } satisfies PageRequest }, location.origin);
      window.removeEventListener("message", onMsg);
      resolve({ error: { name: "AbortError", message: "The operation was aborted." } });
    }, { once: true });
    window.postMessage({ tag: MESSAGE_TAG, dir: "req", req: { kind, rid, options } satisfies PageRequest }, location.origin);
  });

  /** A PublicKeyCredential-shaped object (its prototype the browser's own, every member its own property). */
  function credentialOf(j: CredentialJSON, create: boolean): PublicKeyCredential {
    const r = j.response;
    const response = Object.create(create ? AuthenticatorAttestationResponse.prototype : AuthenticatorAssertionResponse.prototype) as Record<string, unknown>;
    const own = (o: object, k: string, v: unknown) => Object.defineProperty(o, k, { value: v, enumerable: true });
    own(response, "clientDataJSON", unb64u(r.clientDataJSON));
    if (create) {
      own(response, "attestationObject", unb64u(r.attestationObject!));
      own(response, "getAuthenticatorData", () => unb64u(r.authenticatorData));
      own(response, "getPublicKey", () => unb64u(r.publicKey!));
      own(response, "getPublicKeyAlgorithm", () => r.publicKeyAlgorithm);
      own(response, "getTransports", () => [...(r.transports ?? [])]);
    } else {
      own(response, "authenticatorData", unb64u(r.authenticatorData));
      own(response, "signature", unb64u(r.signature!));
      own(response, "userHandle", null);
    }
    const cred = Object.create(PublicKeyCredential.prototype) as Record<string, unknown>;
    own(cred, "id", j.id);
    own(cred, "rawId", unb64u(j.rawId));
    own(cred, "type", "public-key");
    own(cred, "authenticatorAttachment", j.authenticatorAttachment);
    own(cred, "response", response);
    own(cred, "getClientExtensionResults", () => ({}));
    own(cred, "toJSON", () => ({ id: j.id, rawId: j.rawId, type: j.type, authenticatorAttachment: j.authenticatorAttachment, clientExtensionResults: {}, response: { ...r } }));
    return cred as unknown as PublicKeyCredential;
  }

  async function route(kind: "pq/create" | "pq/get", options: CredentialCreationOptions | CredentialRequestOptions | undefined): Promise<Credential | null | "native"> {
    const pk = (options as { publicKey?: unknown } | undefined)?.publicKey;
    if (!pk || typeof pk !== "object") return "native";
    let o: OptionsJSON;
    try { o = json(pk) as OptionsJSON; } catch { return "native"; }
    const ans = await ask(kind, o, options?.signal);
    if ("fallthrough" in ans) return "native";
    if ("error" in ans) throw new DOMException(ans.error.message, ans.error.name);
    return credentialOf(ans.credential, kind === "pq/create");
  }

  const create = async function create(options?: CredentialCreationOptions): Promise<Credential | null> {
    const r = await route("pq/create", options);
    return r === "native" ? native.create(options) : r;
  };
  const get = async function get(options?: CredentialRequestOptions): Promise<Credential | null> {
    const r = await route("pq/get", options);
    return r === "native" ? native.get(options) : r;
  };
  Object.defineProperty(c, "create", { value: create, configurable: true, writable: true });
  Object.defineProperty(c, "get", { value: get, configurable: true, writable: true });
})();
