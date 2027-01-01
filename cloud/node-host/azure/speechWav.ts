// The sound a browser sends (./speech.ts), looked at before anybody is asked: one form only, so what it is and how long it lasts is
// known here and not said by the sender. Of what came, only the samples go on, under a header made here: nothing else that a file can carry.
/** Sixteen thousand samples a second, sixteen bits each, one channel: what the page makes (./talkScript.ts), and what speech needs. */
export const RATE = 16_000, BYTES_A_SECOND = RATE * 2;
export const SECONDS = { least: 0.3, most: 30 } as const;
export const WAV_MAX = 44 + SECONDS.most * BYTES_A_SECOND;
export type Heard = { ok: true; wav: Uint8Array; seconds: number } | { ok: false; why: "form" | "short" | "long" | "silent" };

/** A plain WAV file of these samples. */
export function wavOf(samples: Uint8Array): Uint8Array {
  const out = new Uint8Array(44 + samples.byteLength), v = new DataView(out.buffer), word = (at: number, s: string) => { for (let i = 0; i < 4; i++) out[at + i] = s.charCodeAt(i); };
  word(0, "RIFF"); v.setUint32(4, 36 + samples.byteLength, true); word(8, "WAVE"); word(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, BYTES_A_SECOND, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); word(36, "data"); v.setUint32(40, samples.byteLength, true);
  out.set(samples, 44);
  return out;
}

export function heardIn(b: Uint8Array): Heard {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), word = (at: number) => String.fromCharCode(...b.subarray(at, at + 4));
  if (b.byteLength < 44 || word(0) !== "RIFF" || word(8) !== "WAVE" || word(12) !== "fmt " || v.getUint32(16, true) !== 16 || v.getUint16(20, true) !== 1 || v.getUint16(22, true) !== 1 || v.getUint32(24, true) !== RATE || v.getUint16(34, true) !== 16 || word(36) !== "data") return { ok: false, why: "form" };
  const size = v.getUint32(40, true);
  if (size !== b.byteLength - 44 || size % 2) return { ok: false, why: "form" };
  const seconds = size / BYTES_A_SECOND;
  if (seconds < SECONDS.least) return { ok: false, why: "short" };
  if (seconds > SECONDS.most) return { ok: false, why: "long" };
  // Nothing in it that could be a voice: a microphone that is shut costs nobody anything.
  let loud = 0;
  for (let i = 44; i < b.byteLength; i += 2) if (Math.abs(v.getInt16(i, true)) > 250) loud++;
  if (loud < RATE / 50) return { ok: false, why: "silent" };
  return { ok: true, seconds, wav: wavOf(b.subarray(44)) };
}
