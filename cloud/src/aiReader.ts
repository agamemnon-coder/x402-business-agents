// Whose AI reads the invoices in this deployment (29 Dec 2026): Claude, everywhere but on a host that hands the engine
// another reader (./engine/claudeAccess.ts OtherReader; the sandbox on Azure). One place says it: which row of the register of
// third parties gets the text (./whoGets.ts, ./yourData.ts, ./copiesElsewhere.ts, ./pilotAgreement.ts), and what the pages'
// own sentences call it. Set by the Worker from its bindings with every request; on Cloudflare it is always Claude.
import { aiName } from "../../src/lib/readBy.js";

const AZURE = "microsoft-azure-ai", CLAUDE_WAYS = ["anthropic", "aws-bedrock"];
let elsewhere = false;
export const useOtherReader = (on: boolean): void => { elsewhere = on; };
/** Whether the invoices go to another company than the agreement and an owner's consent name: a company's own are then not taken in. */
export const readElsewhere = (): boolean => elsewhere;
/** The register's row of the company that gets the text. */
export const readerRow = (): "anthropic" | typeof AZURE => (elsewhere ? AZURE : "anthropic");
/** A road to an AI that this deployment does not have: its row is not shown as one that could be switched on. */
export const notHere = (id: string): boolean => (elsewhere ? CLAUDE_WAYS.includes(id) : id === AZURE);

/** Claude as the app a person connects, not as the reader: those sentences stay ("In Claude, open Settings", "Claude, ChatGPT or"). */
const READER = /(?<!\b(?:for|voor|Connect|Koppel|In|in|Ask|Vraag|and|en|makes|maakt) |· )\bClaude\b(?!,(?! from| uit)| (?:Desktop|Code|·|opens?|about|iets|reads your books|leest je boek|should file|betalingen ter|\()|'s connection| ermee|\.ai| ?'\+)/g;
/** A text about the reader, with the reader's name in it. On Cloudflare: the text itself. */
export const named = (text: string): string => (elsewhere ? text.replace(READER, aiName("azure")).replace(/\bAnthropic\b/g, "Microsoft") : text);
