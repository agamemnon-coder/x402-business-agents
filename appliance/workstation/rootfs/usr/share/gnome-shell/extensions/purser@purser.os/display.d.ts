// Types for display.js (the extension ships plain JavaScript; the tests import it through these).
export interface Plan { change: boolean; serial: number; connector: string; mode: string; refresh: number; scale: number; from: { mode: string; refresh: number; scale: number }; logical: [number, number, number, number, boolean, [string, string, Record<string, never>][]][] }
export function planDisplay(state: unknown, opts?: { scale?: number; hidpiWidth?: number }): Plan | null;
