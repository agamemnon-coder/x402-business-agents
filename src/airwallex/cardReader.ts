// Who reads Airwallex's card transaction events: ./cardEvents.ts names itself here when it is loaded (the runner's ledger
// opener, src/db/open.ts, loads it), as the AI recorder does (src/provenance/aiHook.ts). The cloud engine has no cards and
// does not load it, so the Worker does not carry it. Not loaded, a read is refused: nothing is booked from it.
import type { CardDispute, CardEvent } from "./cardEvents.js";
import type { Airwallex } from "./client.js";

type Api = Pick<Airwallex, "call">;
interface CardReader { events(api: Api, cardId: string): Promise<CardEvent[]>; dispute(api: Api, disputeId: string): Promise<CardDispute> }
let reader: CardReader | null = null;
export const useCardReader = (r: CardReader): void => { reader = r; };
export function cardReader(): CardReader {
  if (!reader) throw new Error("card events are read on a runner only");
  return reader;
}
