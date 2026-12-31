// Whose AI reads the invoices in this deployment, and who keeps its data (29 Dec 2026): Claude and Cloudflare, unless a host
// outside Cloudflare hands in another answer (the sandbox on Azure: src/azure/elsewhere.ts, which no Worker carries). It is
// one thing, a function that both the Worker (./worker.ts) and the engine (./engine/hostWorker.ts) are given: the reader, the
// register's row, and the words. No setting or binding of a Worker is a function, so there it is always Claude and Cloudflare,
// and no text changes by a letter. Every list and every page asks here (./whoGets.ts, ./yourData.ts, ./copiesElsewhere.ts,
// ./pilotAgreement.ts, ./console.ts, ./approveView.ts).
import type { AskModel } from "./ask/model.js";
import type { OtherReader } from "./engine/claudeAccess.js";
import { SettingsRefused } from "./wrappedEnv.js";
import type { Kept } from "./yourData.js";

/** The register's row of such a host. */
export const AZURE = "microsoft-azure";
/** The register's row of the second check of an invoice's text there (../node-host/azure/shield.ts). */
export const TEXT_CHECK = "azure-content-safety";
export interface Elsewhere {
  /** The reader in Claude's place, or null where Claude reads there too. */
  reader: OtherReader | null;
  /** The companies there that are made up, by their short names: their invoices are nobody's, so no agreement is asked (./pilotAgreement.ts). */
  madeUp: readonly string[];
  /** The second check of an invoice's text is on there, so its row is shown. */
  textCheck?: true;
  /** The register's rows of what else is on there (src/azure/elsewhere.ts): a translator. */
  more?: readonly string[];
  /** It runs on the person's own computer (scripts/local/words.ts), so no other company keeps the data: no row names one. */
  own?: true;
  /** Pieces of page script on that computer (scripts/local/connect.ts): in the card "Connect your AI", after its forms and after a token was made, and at the end of the whole script. */
  connect?: { card: string; token: string; page: string };
  /** A model of that host's that answers in Ask Purser (./ask/routes.ts), in Claude's place: on a person's own computer, or Azure's (src/azure/ask.ts). */
  ask?: AskModel | undefined;
  /** A voice there that reads Purser's own answers out loud (../node-host/azure/speech.ts). It reads only what carries its seal. */
  speaks?: Speaks;
  /** A sentence of ours with the right names in it. */
  named(text: string): string;
  /** What is true of copies there, for the row about backups. */
  backups: Record<"en" | "nl", Kept>;
}
/** `seal`: for the words on the screen, whole, and whom they were said to (./ask/limits.ts saidTo): a company, or a visitor's network. */
export interface Speaks { seal(text: string, whose: string): Promise<string> }
export interface Placed { ELSEWHERE?: (() => Elsewhere) | undefined }
let from: Placed["ELSEWHERE"] | null = null, given: Elsewhere | null = null;

/** Settles it, at the first request or the first engine. Another answer after that is refused: what is said would be true of one only. */
export function useDeployment(e: Placed): void {
  const f = typeof e.ELSEWHERE === "function" ? e.ELSEWHERE : undefined;
  if (from === null) { given = f?.() ?? null; from = f; }
  if (from !== f) throw new SettingsRefused("the Worker and the engine were not given the same answer to who reads and who keeps the data");
}
/** For tests: as before the first request. */
export const forgetDeployment = (): void => { from = given = null; };

export const otherReader = (): OtherReader | null => given?.reader ?? null;
/** Whether the data is with another company than the agreement and an owner's consent name: a company's own invoices are then not taken in. */
export const elsewhere = (): Elsewhere | null => given;
/** The register's rows of who keeps the data, and of whose AI gets the text. */
export const keeperRow = (): "cloudflare" | typeof AZURE => (given ? AZURE : "cloudflare");
export const readerRow = (): "anthropic" | typeof AZURE => (otherReader() ? AZURE : "anthropic");
/** A service that this deployment does not have: its row is not shown, not even as one that could be switched on. */
/** Rows that stand only where a host outside Cloudflare says that it has them. */
export const TRANSLATOR = "azure-translator";
export const notHere = (id: string): boolean => (id === TRANSLATOR ? given?.more?.includes(id) !== true : id === TEXT_CHECK ? given?.textCheck !== true : given ? id === "cloudflare" || (given.own === true && id === AZURE) || (!!given.reader && (id === "anthropic" || id === "aws-bedrock")) : id === AZURE);
/** What stands at one of those places: nothing, wherever a host gives none. */
export const connectPiece = (at: "card" | "token" | "page"): string => given?.connect?.[at] ?? "";
/** A text about the reader or the keeper, and every text in a list. */
export const named = (text: string): string => given?.named(text) ?? text;
export const allNamed = <T>(v: T): T => (given ? JSON.parse(named(JSON.stringify(v))) as T : v);
