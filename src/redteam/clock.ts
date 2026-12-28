// The red team's clock (moved here from src/redteamApi/net.ts on 25 December 2026, used by both).

/**
 * A clock for this process that can be moved forward: Date (and Date.now) answer real time plus an offset. The engine
 * runs on the real clock (cloud/src/engine/node.ts), so "a day later" is only reachable this way. Undo with reset().
 */
export function shiftableClock(): { advance(ms: number): void; reset(): void } {
  const Real = globalThis.Date;
  let offset = 0;
  class Shifted extends Real {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(Real.now() + offset);
      else super(...(a as [string]));
    }
    static override now(): number { return Real.now() + offset; }
  }
  globalThis.Date = Shifted as DateConstructor;
  return { advance: (ms) => { offset += ms; }, reset: () => { offset = 0; globalThis.Date = Real; } };
}
