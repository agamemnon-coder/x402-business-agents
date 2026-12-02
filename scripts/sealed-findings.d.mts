// Types for scripts/sealed-findings.mjs (plain Node, so the upload jobs run it without a TypeScript loader).
export function keyFrom(b64: string | undefined): Buffer;
export function seal(plain: Buffer, key: Buffer): string;
export function open(sealed: string, key: Buffer): Buffer;
