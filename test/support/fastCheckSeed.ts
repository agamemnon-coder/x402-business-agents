// Vitest setup (vitest.config.ts setupFiles): every fast-check property runs from one seed, so a pull request's run is
// the same run each time and a failure replays as it was. The seed is fixed (FC_SEED_DEFAULT) unless FC_SEED names
// another: the nightly run (.github/workflows/nightly-evidence.yml, suite "properties") sets a new one each night and
// writes it to the run's summary, so a counterexample found there replays with FC_SEED=<that seed>. A property that
// passes its own `seed` keeps it.
import fc from "fast-check";

export const FC_SEED_DEFAULT = 20261202;

/** The seed for this run: FC_SEED when set (a whole number fast-check accepts), the fixed default otherwise. */
export function fcSeed(raw: string | undefined): number {
  if (raw === undefined || raw === "") return FC_SEED_DEFAULT;
  if (!/^-?\d{1,10}$/.test(raw) || Math.abs(Number(raw)) > 2 ** 31 - 1) throw new Error(`FC_SEED must be a whole number of at most 31 bits, not ${JSON.stringify(raw)}`);
  return Number(raw);
}

fc.configureGlobal({ ...fc.readConfigureGlobal(), seed: fcSeed(process.env.FC_SEED) });
