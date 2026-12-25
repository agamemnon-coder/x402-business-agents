// The one reading of a passkey's clientDataJSON (24 Dec 2026), used wherever Purser checks one: the runner's door
// (src/passkey/webauthn.ts), the execution guard (src/passkey/storedSignature.ts) and the Worker (worker/src/).
// TextDecoder drops a byte-order mark and Buffer does not, and both replace bytes that are not UTF-8, so two checks read
// one input differently: here a byte-order mark, a byte that is not UTF-8 and anything but a JSON object are unreadable,
// and what cannot be read is refused by the caller, never handed on. No imports: the Worker's start path loads it.

/** The client data as an object, or null when it cannot be read strictly. */
export function readClientData(bytes: Uint8Array): Record<string, unknown> | null {
  try {
    const v = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)) as unknown;
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Whether the browser may have run the ceremony inside a frame on another site: crossOrigin is anything but false or
 * absent. Only a browser writes this member, as a boolean; "true", 1 or null is no browser's word that it was not framed.
 */
export const isFramed = (client: { crossOrigin?: unknown }): boolean => client.crossOrigin !== undefined && client.crossOrigin !== false;
