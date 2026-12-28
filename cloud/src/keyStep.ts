// A high-risk payment needs two keys of one person: Face ID and a security key (src/policy/secondKey.ts). Whose keys are
// in is the engine's to say (src/engine/host.ts second_key.people), and a page tells its reader "your security key" only
// when the Face ID that is in is theirs: a second approver starts with their own Face ID. Plain script, carried as it is by
// the console (./consolePayment.ts) and the approval page (./approveView.ts); it decides which of the reader's keys the
// browser asks for first, never what the engine counts.
import { BATCH_CARD_JS } from "./batchCard.js";

/** With what stands above the button (./batchCard.ts): the same on every page that signs. */
export const KEY_STEP_JS = BATCH_CARD_JS + String.raw`
${/** A payment's facts and warnings in the reader's language (lang; else this page's), the company's own when the engine sent no other. Never what is signed. Pure. */ ""}
const factsIn=(p,lang)=>{const o=p&&p.other_language;return o&&o.lang===(lang||(NL?'nl':'en'))?o:p||{}};
${/** This person's own entry among those with a key in, by any of their approval passkeys (ids); null when none is theirs. Pure. */ ""}
const keysIn=(p,ids)=>(p&&p.second_key&&p.second_key.people||[]).find((x)=>[x.passkey].concat(x.passkeys||[]).some((k)=>k&&(ids||[]).includes(k)))||null;
${/** 'mine': this person's Face ID is in, their security key is next. 'other': only a colleague's is. '': neither. Pure. */ ""}
function keyStep(p,ids){const me=keysIn(p,ids);if(me)return me.passkey&&!me.security_key?'mine':'';
  return (p&&p.second_key&&p.second_key.people||[]).some((x)=>x.passkey&&!x.security_key)?'other':''}
${/** The engine's sentence above the button: what is left for this person, by their own keys only. Pure. */ ""}
function keyWords(p,ids){const k=p.second_key,me=keysIn(p,ids);return me?me.message:k.message_new||k.message}
${/** Whether this person has signed the payment already and a second person is next (four eyes). Pure. */ ""}
function signedByMe(p,ids){return (p.cosigned_by||[]).some((id)=>(ids||[]).includes(id))}
${/** The security keys to offer for the second signature: this person's own (GET /v1/engine my_security_keys), never a colleague's. Pure. */ ""}
function keyIds(p,eng){const own=(eng&&eng.my_security_keys||[]).map((k)=>k.credential_id);return p.second_key.security_keys.filter((id)=>own.includes(id))}
`;
