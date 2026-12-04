// A small local model for offline first-pass triage (docs/security/purser-os-hardening.md, 8): the local guard's
// events and Ask Purser's questions get a quick "routine / needs review / suspicious" from a text classifier running
// on the X1 Carbon Gen 12's Intel NPU (Meteor Lake, the in-tree intel_vpu driver) through OpenVINO, with no network.
// Claude stays for the heavy work. Fedora 45 packages what this needs: openvino with python3-openvino and
// libopenvino-intel-npu-plugin, intel-npu-driver (the Level Zero user-space driver), intel-npu-compiler and
// intel-npu-firmware (packages.fedoraproject.org); OpenVINO GenAI is not packaged, so the model is a classifier
// (a sequence-classification model exported to OpenVINO IR), not a chat model. Without an NPU it runs on the CPU.
//
// The model's answer is advice, never an action: parsed with zod, three labels and three scores, nothing else; no
// field of it reaches a command, a setting or an approval. The text it reads is stripped of anything key-shaped first
// (the Crypto Steward's stripKeyMaterial) and cut to length. The runner (purser-npu-triage, user purser-ai) has no
// network, no TPM and no credentials.
import { connect } from "node:net";
import { z } from "zod";
import { looksLikeKeyMaterial, stripKeyMaterial } from "../../../src/crypto/steward/agentInput.js";

export const SOCKET = "/run/purser-npu/triage.sock";
export const LABELS = ["routine", "needs_review", "suspicious"] as const;
export const MAX_INPUT = 2000;

export const Reply = z.object({ v: z.literal(1), device: z.enum(["NPU", "CPU"]), model_sha256: z.string().regex(/^[0-9a-f]{64}$/), scores: z.array(z.number().min(0).max(1)).length(LABELS.length) }).strict();
export const Refusal = z.object({ v: z.literal(1), error: z.enum(["no_model", "model_mismatch", "bad_input", "failed"]) }).strict();
export type Advice = { ok: true; advisory: true; label: (typeof LABELS)[number]; confidence: number; device: "NPU" | "CPU"; model_sha256: string } | { ok: false; advisory: true; reason: string };

/** What the model may read: no key material, no addresses, no control characters, at most MAX_INPUT characters. */
export function triageInput(text: string): string {
  // eslint-disable-next-line no-control-regex
  const t = stripKeyMaterial(text).replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[ip]").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").slice(0, MAX_INPUT);
  if (looksLikeKeyMaterial(t)) throw new Error("the text still looks like key material: not sent to the model");
  return t;
}

/** The runner's one-line answer, as advice. Anything else is "no advice". */
export function parseAdvice(line: string): Advice {
  let raw: unknown;
  try { raw = JSON.parse(line); } catch { return { ok: false, advisory: true, reason: "the local model gave no answer" }; }
  const r = Reply.safeParse(raw);
  if (!r.success) {
    const f = Refusal.safeParse(raw);
    return { ok: false, advisory: true, reason: f.success ? (f.data.error === "no_model" ? "no local model is installed (docs/security/purser-os-hardening.md, 8)" : `the local model refused: ${f.data.error}`) : "the local model's answer is not one Purser reads" };
  }
  const sum = r.data.scores.reduce((a, b) => a + b, 0);
  if (Math.abs(sum - 1) > 0.01) return { ok: false, advisory: true, reason: "the local model's scores do not add up" };
  const i = r.data.scores.indexOf(Math.max(...r.data.scores));
  return { ok: true, advisory: true, label: LABELS[i]!, confidence: Math.round(r.data.scores[i]! * 100) / 100, device: r.data.device, model_sha256: r.data.model_sha256 };
}

/** One question to the runner over its socket (one JSON line each way, 10 s). */
export function triage(text: string, socket = SOCKET): Promise<Advice> {
  let input: string;
  try { input = triageInput(text); } catch (e) { return Promise.resolve({ ok: false, advisory: true, reason: (e as Error).message }); }
  return new Promise((resolve) => {
    let buf = "";
    const s = connect(socket);
    const done = (a: Advice) => { s.destroy(); resolve(a); };
    s.setTimeout(10_000, () => done({ ok: false, advisory: true, reason: "the local model took too long" }));
    s.on("error", () => done({ ok: false, advisory: true, reason: "the local model is not running" }));
    s.on("data", (c) => { buf += c.toString("utf8"); if (buf.length > 4096) done({ ok: false, advisory: true, reason: "the local model's answer is too long" }); const n = buf.indexOf("\n"); if (n >= 0) done(parseAdvice(buf.slice(0, n))); });
    s.on("connect", () => s.write(`${JSON.stringify({ v: 1, text: input })}\n`));
  });
}
