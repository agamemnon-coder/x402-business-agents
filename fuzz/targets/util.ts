// Shared by the fuzz targets (docs/evidence/fuzzing-coverage-guided.md): splitting one fuzzer input into several fields, and the rule for what
// counts as a finding. A target throws only for a finding; Jazzer.js reports any thrown error as a crash and saves the
// input that caused it.

/** Splits the input into `n` byte fields at the first n-1 0xFF 0x00 markers (the rest goes to the last field). */
export function fields(data: Buffer, n: number): Buffer[] {
  const out: Buffer[] = [];
  let at = 0;
  for (let k = 0; k < n - 1; k++) {
    const i = data.indexOf(Buffer.from([0xff, 0x00]), at);
    if (i < 0) { out.push(data.subarray(at)); at = data.length; continue; }
    out.push(data.subarray(at, i));
    at = i + 2;
  }
  out.push(data.subarray(at));
  return out;
}

export class Finding extends Error {
  constructor(what: string, cause?: unknown) {
    super(`FINDING: ${what}${cause === undefined ? "" : `: ${cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause)}`}`);
    this.name = "Finding";
  }
}

/**
 * Runs `f`; an Error whose message matches one of `expected` is the code refusing bad input, as designed. Anything else
 * thrown (another message, a TypeError or RangeError from inside the parser, a non-Error) is a finding.
 */
export async function refusesOnly<T>(what: string, expected: RegExp[], f: () => T | Promise<T>): Promise<T | undefined> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof Finding) throw e;
    if (e instanceof Error && e.constructor === Error && expected.some((re) => re.test(e.message))) return undefined;
    throw new Finding(`${what} threw something other than its own refusal`, e);
  }
}

/** What a reader may throw: its own errors only. */
export type Refusal = abstract new (...a: never[]) => Error;

/**
 * `f`'s answer, or undefined when it refused with one of `own`. Anything else thrown is a finding (a TypeError, RangeError
 * or ReferenceError also where a plain Error is the reader's own), and so is more than 2 s of this process's own work.
 */
export function only<T>(what: string, own: readonly Refusal[], f: () => T): T | undefined {
  const began = process.cpuUsage();
  let out: T | undefined;
  try { out = f(); } catch (e) {
    const slip = e instanceof TypeError || e instanceof RangeError || e instanceof ReferenceError;
    if (slip || !own.some((c) => e instanceof c)) throw new Finding(`${what} threw something other than its own refusal`, e);
  }
  const used = process.cpuUsage(began), ms = (used.user + used.system) / 1000;
  if (ms > 2_000) throw new Finding(`${what} took ${Math.round(ms)} ms`);
  return out;
}
