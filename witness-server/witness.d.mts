// Types for witness.mjs, for the tests (test/witness-server.test.ts); the service itself is plain JavaScript.
export const EMPTY_ROOT: Buffer;
export const TYPE: { logEd25519: number; cosigEd25519: number; cosigMlDsa44: number };
export function b64(text: string): Buffer | null;
export function keyIdOf(name: string, type: number, pub: Buffer): Buffer;
export function vkeyOf(name: string, type: number, pub: Buffer): string;
export interface LogKey { origin: string; keyId: Buffer; pub: Buffer }
export function parseLogVkey(text: string): LogKey;
export type WitnessKey = { alg: "ml-dsa-44"; seed: Buffer } | { alg: "ed25519"; pem: string | Buffer };
export interface Signer { vkey: string; cosign(cp: { origin: string; size: number; root: Buffer; text: string }, time: number): string }
export function loadKey(name: string, k: WitnessKey): Signer;
export function readCheckpoint(note: string): { origin: string; size: number; root: Buffer; text: string; sigs: { name: string; keyId: Buffer; sig: Buffer; line: string }[] } | null;
export function consistent(first: number, second: number, firstHash: Buffer, secondHash: Buffer, proof: Buffer[]): boolean;
export type WitnessState = Record<string, { size: number; root: string; note?: string }>;
export function addCheckpoint(state: WitnessState, body: string, o: { logs: LogKey[]; signer: Signer; now: Date }): { status: number; body: string; contentType: string; state: WitnessState };
export function originHash(origin: string): string;
