// What a clock gives one company's engine: it goes on to the next one when that time is over, so an engine that never answers keeps no other
// company waiting. Used by the nightly run (./edge/autopilot.ts) and by the payment day's (./payday.ts).
export const ENGINE_MS = 60_000;
export function within<T>(ms: number, run: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_r, reject) => { timer = setTimeout(() => reject(new Error(`the engine did not answer within ${Math.round(ms / 1000)} s`)), ms); });
  return Promise.race([run(), late]).finally(() => clearTimeout(timer));
}
