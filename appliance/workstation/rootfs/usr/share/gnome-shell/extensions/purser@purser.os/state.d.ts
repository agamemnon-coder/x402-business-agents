// Types for state.js (the extension ships plain JavaScript; the tests import it through these).
export type Level = "ok" | "attention" | "alert" | "unknown";
export interface Row { id: string; label: string; value: string; level: "ok" | "warn" | "bad" | "off" }
export interface Normalised {
  at: number | null;
  guard: { state: "ok" | "incident" | "unknown"; incidents: number; proposals: number };
  vault: { state: "ready" | "sealed" | "degraded" | "down" | "unknown"; pending: number };
  n1: "authenticated" | "connecting" | "down" | "not_configured" | "unknown";
  approvals: number | null;
  update: { state: "staged" | "waiting" | "rolled_back" | "current" | "not_checked"; due: boolean; version: string | null };
  keys: { rotationDue: boolean };
  uptime: { down: { id: string; label: string }[] | null };
  integrity: "ok" | "changed" | "unknown";
  lockdown: { on: boolean; since: number | null };
  cockpit: { executed: number | null; bankChanges: number | null };
  rollback: { at: number; from: string; version: string | null } | null;
}
export interface Notice { id: string; title: string; body: string; urgency: "normal" | "critical"; open: "security" | "approvals" | "status" | "cockpit" }
export interface Pet { visible: boolean; mood: "calm" | "alert" | "note" | "nudge" | "sleep" | "off"; animation: "breathe" | "pulse" | "bob" | "wave" | "none"; periodMs: number; says: string; open: "ask" }
export const STALE_MS: number;
export function normalise(raw: unknown): Normalised;
export function indicatorView(raw: unknown, nowMs: number): { level: Level; badge: string; rows: Row[]; tooltip: string; stale: boolean };
export interface Lockdown { state: "on" | "off" | "unknown"; label: string; accessible: string }
export interface LockItem { id: "guard" | "vault" | "updates"; label: string; value: string; level: "ok" | "warn" | "bad" | "off" }
export function lockdownView(raw: unknown, nowMs: number): Lockdown;
export function lockStatus(raw: unknown, nowMs: number): { items: LockItem[]; lockdown: boolean; live: boolean; text: string };
export function notifications(prevRaw: unknown, nextRaw: unknown, nowMs: number): Notice[];
export function petView(raw: unknown, nowMs: number, prefs?: { enabled?: boolean; reducedMotion?: boolean }): Pet;
export function iconThemeFor(scheme: string, current: string): "Purser" | "Purser-Day" | null;
