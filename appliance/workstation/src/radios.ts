/**
 * Radios (Settings, "Radios"): Bluetooth, Wi-Fi and mobile data, and airplane mode (all of them off), read from rfkill.
 * Off is one press (rfkill block, as the user: the session's own /dev/rfkill access). On asks for the owner's PIN and
 * key on the secure screen and is done by purser-gated (gated.ts "radio.on", rfkill unblock as root): a radio that
 * opens the machine to the air comes back only when the owner says so. A hardware switch is reported as such and
 * cannot be overridden from here.
 */
import { z } from "zod";

export const RADIOS = ["bluetooth", "wlan", "wwan"] as const;
export type Radio = (typeof RADIOS)[number];
export const RadioTarget = z.enum([...RADIOS, "all"]);
export interface RadioState { radio: Radio; present: boolean; on: boolean; hardBlocked: boolean; devices: number }
export interface Radios { radios: RadioState[]; airplane: boolean }

const Rfkill = z.object({ rfkilldevices: z.array(z.object({ type: z.string().max(40), soft: z.string().max(20), hard: z.string().max(20) }).passthrough()).max(64) });

/** The radios from `rfkill --json`: a radio is on when any of its devices is neither soft- nor hard-blocked. */
export function parseRadios(json: string): Radios {
  const p = Rfkill.safeParse((() => { try { return JSON.parse(json) as unknown; } catch { return null; } })());
  const devs = p.success ? p.data.rfkilldevices : [];
  const radios = RADIOS.map((radio): RadioState => {
    const of = devs.filter((d) => d.type === radio);
    return { radio, present: of.length > 0, on: of.some((d) => d.soft === "unblocked" && d.hard === "unblocked"), hardBlocked: of.some((d) => d.hard === "blocked"), devices: of.length };
  });
  const present = radios.filter((r) => r.present);
  return { radios, airplane: present.length > 0 && present.every((r) => !r.on) };
}

/** The rfkill arguments for a change: block for off, unblock for on; only the known radio names reach the command. */
export function rfkillArgs(on: boolean, target: unknown): string[] {
  return [on ? "unblock" : "block", RadioTarget.parse(target)];
}

/**
 * Every radio off (the kill switch, X-591-134): through the gate, which owns /dev/rfkill; when it does not answer or
 * refuses, by starting purser-radios-off.service (root, rfkill block all; polkit lets the desktop user start it). Answers
 * which way worked, or null when neither did.
 */
export async function allRadiosOff(askGate: () => Promise<{ ok: boolean }>, startUnit: (unit: string) => { status: number | null }): Promise<"gate" | "unit" | null> {
  const g = await askGate().catch(() => ({ ok: false }));
  if (g.ok) return "gate";
  return startUnit("purser-radios-off.service").status === 0 ? "unit" : null;
}
