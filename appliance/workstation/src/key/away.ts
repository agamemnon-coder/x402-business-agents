// Taking the key out: every agent pauses. Pure: the state to ask the gate for, or null when everything is paused already
// (the owner's own pause and its reason stay as they are).
import { pause, type ControlState } from "../agentControl.js";
export const awayState = (s: ControlState, now: Date): ControlState | null => (s.global ? null : pause(s, "all", "system", "the security key was taken out", now));
