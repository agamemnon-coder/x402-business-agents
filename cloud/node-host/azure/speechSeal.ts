// What may be read out loud (./speech.ts): only words that Purser itself said, a short while ago. Each answer gets its seal with it
// (../../src/ask/routes.ts); so this server's voice is nobody's to put words in, and nobody's to run up a bill with. The key is made
// at the start and lies nowhere: after a restart an old answer is on the screen and is read out no more.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Speaks } from "../../src/aiReader.js";

const SEAL_MS = 15 * 60_000;
/** Seals of what may be read out: of these very words, for whom they were said to (a company, or the network a visitor asked from), for a quarter of an hour, by this process. */
export class Seals implements Speaks {
  private readonly key = randomBytes(32);
  constructor(private readonly now: () => number = Date.now) {}
  private made(text: string, whose: string, until: number): string { return createHmac("sha256", this.key).update(JSON.stringify(["purser/say/v2", whose, until, text])).digest("base64url"); }
  seal(text: string, whose: string): Promise<string> { const until = this.now() + SEAL_MS; return Promise.resolve(`${until}.${this.made(text, whose, until)}`); }
  holds(seal: string, text: string, whose: string): boolean {
    const m = /^(\d{13})\.([\w-]{43})$/.exec(seal), until = Number(m?.[1]);
    if (!m || until < this.now() || until > this.now() + SEAL_MS) return false;
    return timingSafeEqual(Buffer.from(m[2]!), Buffer.from(this.made(text, whose, until)));
  }
}
