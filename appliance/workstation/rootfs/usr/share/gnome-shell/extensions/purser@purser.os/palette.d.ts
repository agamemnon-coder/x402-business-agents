// Types for palette.js (the extension ships plain JavaScript; the tests import it through these).
export interface QuickApp { id: string; desktop: string; label: string; icon: string }
export interface Power { id: string; label: string; icon: string; run: "lock" | "logout" | "restart" | "poweroff" | "windows"; argv?: string[]; unit?: string; confirm?: boolean }
export interface Item { id: string; title: string; subtitle?: string; keywords?: string; icon: string | null; run: string; app?: string; text?: string }
export const QUICK_APPS: QuickApp[];
export const POWER: Power[];
export const ACTIONS: Item[];
export function score(query: string, text: string): number;
export function rank<T extends { title: string; subtitle?: string; keywords?: string }>(query: string, items: T[], limit?: number): T[];
export function calc(input: string): number | null;
export function paletteResults(query: string, apps: { id: string; name: string; keywords?: string }[], limit?: number): Item[];
