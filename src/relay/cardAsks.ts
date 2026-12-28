// The runner's side of Airwallex's questions about a card charge (P13-026; the relay's side: worker/src/cardAsk.ts, the
// decision: src/policy/remoteAuth.ts answerCardAsk). One request is held open at the relay; each question it brings is
// answered from the ledger, and the answer goes with the next request at once. An approval the relay could not pass on
// in time is recorded as late: the charge did not go through and used no purchase window. A relay that does not answer
// is asked again after a pause: meanwhile it declines by itself.
import { z } from "zod";
import type { DB } from "../db/open.js";
import { redactSecrets } from "../lib/redact.js";
import { answerCardAsk, answeredTooLate, type CardAnswer } from "../policy/remoteAuth.js";
import { RUNNER_CARD_PATH, RUNNER_HOLD_MS } from "../../worker/src/cardAsk.js";
import { RELAY_SIG_HEADER, RUNNER_SIG_HEADER, signRelayRequest, signRunnerRequest, unsignedStamp } from "../../worker/src/relaySig.js";
import type { RelayConfig } from "./config.js";
import type { RunnerKeyFile, RunnerSigner } from "./runnerKey.js";

const Turn = z.object({ asks: z.array(z.object({ event_id: z.string().max(128), nonce: z.string().max(300), signature: z.string().max(100), body: z.string().max(16_384) })).max(50), late: z.array(z.string().max(128)).max(50) });

interface CardAskDeps { db: DB; cfg: Pick<RelayConfig, "url" | "token">; fetch: typeof fetch; secret: string | readonly string[]; syncKey?: RunnerKeyFile | null; now?: () => Date; log?: (line: string) => void }

/** One request: `answers` out, the next questions in and answered. Returns the answers for the next one. */
export async function cardAskTurn(d: CardAskDeps, answers: readonly CardAnswer[]): Promise<CardAnswer[]> {
  const now = d.now ?? (() => new Date()), payload = JSON.stringify({ answers });
  // Signed as a sync is: under the token and, with a key of the runner's own, by that key too (./runner.ts send).
  const send = async (key?: RunnerSigner) => {
    const sig = d.cfg.token ? await signRelayRequest(d.cfg.token, "POST", RUNNER_CARD_PATH, payload, now().getTime()) : unsignedStamp(now().getTime());
    return d.fetch(`${d.cfg.url}${RUNNER_CARD_PATH}`, {
      method: "POST", headers: { [RELAY_SIG_HEADER]: sig, ...(key ? { [RUNNER_SIG_HEADER]: await signRunnerRequest(key, sig, "POST", RUNNER_CARD_PATH, payload) } : {}), "content-type": "application/json" }, body: payload, signal: AbortSignal.timeout(RUNNER_HOLD_MS + 10_000),
    });
  };
  const own = d.syncKey ? await d.syncKey.signers() : null;
  let res = await send(own?.signer);
  // Refused, so nothing of it was taken: the relay may hold the next key already (./runnerKey.ts).
  if (res.status === 401 && own?.other) res = await send(own.other);
  if (!res.ok) throw new Error(`the relay answered ${res.status} to the card questions`);
  const turn = Turn.parse(await res.json());
  for (const id of turn.late) { answeredTooLate(d.db, id, now()); d.log?.("card     an approval came too late: the relay had declined the charge"); }
  const out: CardAnswer[] = [];
  for (const a of turn.asks) {
    const answer = await answerCardAsk(d.db, a, d.secret, d.now ? { now: d.now } : {});
    if (!answer) continue;
    out.push(answer);
    d.log?.(`card     ${answer.response_status === "AUTHORIZED" ? "charge approved" : "charge declined"}: ${redactSecrets(answer.status_reason)}`);
  }
  return out;
}

export async function cardAskLoop(d: CardAskDeps & { stopped: () => boolean; pause?: (ms: number) => Promise<void> }): Promise<void> {
  const pause = d.pause ?? ((ms: number) => new Promise<void>((r) => { setTimeout(r, ms); }));
  let answers: CardAnswer[] = [], said = "";
  while (!d.stopped()) {
    // Answers are sent once: a request that failed may have delivered them, and the relay declined what it did not get.
    const send = answers;
    answers = [];
    try { answers = await cardAskTurn(d, send); said = ""; } catch (e) {
      const why = redactSecrets((e as Error).message).slice(0, 200);
      if (why !== said) d.log?.(`card     ${why}; the relay declines every charge until this works`);
      said = why;
      await pause(2_000);
    }
  }
}
