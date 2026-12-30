// One host at a time. Two hosts on the same ledgers is the worst thing that can happen to them, so a host takes an
// exclusive lease before it opens any file, renews it while it runs, and does nothing more with money once it cannot
// be sure that it still holds it. SQLite's exclusive lock on each file (./ledgerFile.ts) is the second barrier.
//
// Where the lease is kept is behind LeaseStore: a local file now (./localLease.ts), a blob's lease later. The keeper's
// own deadline does not trust the store to say in time that the lease is over: it counts from before the last renewal
// was asked, on the wall clock and on the steady clock, whichever has moved most (a machine that slept, a clock set back).

/** Where the lease is kept. Each step is atomic in the store: of two hosts that ask at once, one gets it. */
export interface LeaseStore {
  /** Takes the lease for ttlMs and answers its token; null: another host holds it. */
  acquire(ttlMs: number): Promise<string | null>;
  /** Holds it ttlMs longer. false: it is not this token's any more. A throw: not known, and asked again. */
  renew(token: string, ttlMs: number): Promise<boolean>;
  /** Gives it back, if it is still this token's. */
  release(token: string): Promise<void>;
}

export class LeaseLost extends Error {
  constructor(why: string) {
    super(`this host does not hold the lease on the ledgers any more (${why}); nothing was done`);
    this.name = "LeaseLost";
  }
}

export interface LeaseClock { wall(): number; steady(): number }
const CLOCK: LeaseClock = { wall: () => Date.now(), steady: () => performance.now() };
/** The longest a blob's lease can be, and so this one's. */
const TTL_MS = 60_000;

export interface LeaseOptions { ttlMs?: number; clock?: LeaseClock }

export class LeaseKeeper {
  private lost: string | null = null;
  private until = { wall: 0, steady: 0 };
  private timer: ReturnType<typeof setInterval> | null = null;
  private told: (why: string) => void = () => undefined;

  private constructor(private readonly store: LeaseStore, private readonly token: string, private readonly ttlMs: number, private readonly clock: LeaseClock) {}

  /** Takes the lease, or throws when another host holds it: nothing was opened then. */
  static async take(store: LeaseStore, o: LeaseOptions = {}): Promise<LeaseKeeper> {
    const ttlMs = o.ttlMs ?? TTL_MS, clock = o.clock ?? CLOCK;
    const asked = { wall: clock.wall(), steady: clock.steady() };
    const token = await store.acquire(ttlMs);
    if (token === null) throw new Error("another host holds the lease on these ledgers; nothing was opened");
    const k = new LeaseKeeper(store, token, ttlMs, clock);
    k.extend(asked);
    k.timer = setInterval(() => { void k.renew().catch(() => undefined); }, Math.max(1, Math.floor(ttlMs / 4)));
    return k;
  }

  /** Called once, at the moment the lease is known to be lost. */
  onLost(f: (why: string) => void): void {
    this.told = f;
    if (this.lost) f(this.lost);
  }

  /** Throws unless this host holds the lease now. Asks nobody: before every read and write of a ledger. */
  check(): void {
    if (!this.lost && (this.clock.wall() >= this.until.wall || this.clock.steady() >= this.until.steady)) this.lose("it was not renewed in time");
    if (this.lost) throw new LeaseLost(this.lost);
  }

  /** Throws unless the store itself says so now: before every call to a bank. */
  async confirm(): Promise<void> {
    this.check();
    await this.renew();
    this.check();
  }

  /** Gives the lease back; from here on it is not held. */
  async release(): Promise<void> {
    const held = !this.lost;
    this.end("it was given back");
    if (held) await this.store.release(this.token);
  }

  private async renew(): Promise<void> {
    const asked = { wall: this.clock.wall(), steady: this.clock.steady() };
    const ours = await this.store.renew(this.token, this.ttlMs);
    if (this.lost) return;
    if (!ours) this.lose("another host has it");
    else this.extend(asked);
  }

  /** A tenth of it is left unused: the time a call that was just let through needs to reach the bank. */
  private extend(from: { wall: number; steady: number }): void {
    const ms = this.ttlMs * 0.9;
    this.until = { wall: from.wall + ms, steady: from.steady + ms };
  }

  private lose(why: string): void {
    this.end(why);
    this.told(why);
  }

  private end(why: string): void {
    this.lost ??= why;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
