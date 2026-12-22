// A high-risk payment needs two keys of one person: Face ID and a security key (src/policy/secondKey.ts). Whose keys are
// in is the engine's to say (src/engine/host.ts second_key.people), and a page tells its reader "your security key" only
// when the Face ID that is in is theirs: a second approver starts with their own Face ID. Plain script, carried as it is by
// the console (./consolePayment.ts) and the approval page (./approveView.ts); it decides which of the reader's keys the
// browser asks for first, never what the engine counts.
export const KEY_STEP_JS = String.raw`
/** 'mine': this person's Face ID is in, their security key is next. 'other': only a colleague's is. '': neither.
 *  ids: the credential ids of this person's approval keys. Pure. */
function keyStep(p,ids){const on=(p&&p.second_key&&p.second_key.people||[]).filter((x)=>x.passkey&&!x.security_key);
  return on.some((x)=>(ids||[]).includes(x.passkey))?'mine':on.length?'other':''}
/** The engine's sentence above the button: what is left for its signer, or what the payment needs for anyone else. Pure. */
function keyWords(p,ids){const k=p.second_key;return keyStep(p,ids)==='mine'?k.message:k.message_new||k.message}
/** Whether this person has signed the payment already and a second person is next (four eyes). Pure. */
function signedByMe(p,ids){return (p.cosigned_by||[]).some((id)=>(ids||[]).includes(id))}
/** The security keys to offer for the second signature: this person's own (GET /v1/engine my_security_keys), never a colleague's. Pure. */
function keyIds(p,eng){const own=(eng&&eng.my_security_keys||[]).map((k)=>k.credential_id);return p.second_key.security_keys.filter((id)=>own.includes(id))}
`;
