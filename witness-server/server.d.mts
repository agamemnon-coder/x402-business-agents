// Types for server.mjs, for the tests (test/witness-server.test.ts); the service itself is plain JavaScript.
import type { Server } from "node:http";
import type { WitnessKey } from "./witness.mjs";

export interface Protector { protect(b: Buffer): Promise<Buffer>; unprotect(b: Buffer): Promise<Buffer> }
export function protectWithDpapi(scope?: "CurrentUser" | "LocalMachine"): Protector;
export function loadOrCreateKey(dataDir: string, alg: "ml-dsa-44" | "ed25519", protector?: Protector): Promise<{ key: WitnessKey; created: boolean; file: string }>;
export interface WitnessConfig {
  name: string; logs: string; dataDir: string; alg?: "ml-dsa-44" | "ed25519"; protector?: Protector;
  host?: string; port?: number; ratePerMinute?: number; maxBody?: number; trustProxy?: boolean;
  now?: () => Date; log?: (line: Record<string, unknown>) => void;
}
export function startWitness(cfg: WitnessConfig): Promise<{ server: Server; vkey: string; created: boolean; url: string; close(): Promise<void> }>;
