// Secure Payment Confirmation in Purser Cloud's console (W3C SPC; src/passkey/spc.ts): where the browser has it (Chrome
// and Edge, on a computer or an Android phone; not Safari, Firefox or any browser on iOS), a payment is approved through
// the browser's own payment dialog, which shows the payee, the amount and its currency outside this page's script and
// writes them into what the passkey signs; the engine accepts the signature only if they are the signed terms' exactly.
// Elsewhere, and for a high-risk payment's security key, the passkey signs as before and the card says so. The engine
// hands each waiting payment's dialog (ProposalView.spc: payee, total, instrument, our own icon) with its challenge.
//
// With the hybrid post-quantum approval (./pqHybridUi.ts): a key with a worker leg never signs through the payment dialog
// (it gives no PRF output), and a new approval passkey is still made with the PRF extension (spcCreate keeps it).
//
// Kept in its own file so the console's script (cloud/src/console.ts) changes in three calls only: approvalCredential
// for a payment's signature (the payment card and Pay all ready), spcCreate for a new approval passkey, spcLine for the
// card's words. The console's CSP is unchanged; its permissions policy allows the Payment Request API for this site.

/** The console's SPC functions, inlined into its one script (cloud/src/console.ts __UI__). */
export const SPC_JS = String.raw`
${/* Secure Payment Confirmation (cloud/src/consoleSpc.ts): the browser's own dialog shows the payee and amount signed. */""}
let spcProbe=null;
const spcDeclined=new Set();
function spcReady(){
  spcProbe=spcProbe||(async()=>{try{const PR=window.PaymentRequest;if(typeof PR!=='function')return false;
    if(typeof PR.securePaymentConfirmationAvailability==='function')return (await PR.securePaymentConfirmationAvailability())==='available';
    const r=new PR([{supportedMethods:'secure-payment-confirmation',data:{challenge:new Uint8Array(32),rpId:CFG.rpId,credentialIds:[new Uint8Array(16)],payeeName:'Purser',instrument:{displayName:'Purser',icon:location.origin+'/assets/app-icon-192.png'},timeout:60000}}],{total:{label:'Total',amount:{currency:'EUR',value:'0.01'}}});
    return await r.canMakePayment()}catch(e){return false}})();
  return spcProbe}
${/* How a payment's approval is signed here: 'spc' (the browser's dialog), 'passkey' (the passkey alone, labelled), */""}
${/* 'needed' (the company requires the browser's dialog and this browser has none), or 'none' (not a payment it can show). */""}
async function spcMode(p,allow){if(!p||!p.spc||!allow||!allow.length)return 'none';const ok=!spcDeclined.has(p.id)&&await spcReady();return ok?'spc':p.spc.required?'needed':'passkey'}
${/* The signature of an approval: through the browser's payment dialog where it can, else the passkey's. allow: the keys */""}
${/* that may sign. direct: a security key, or a key with a post-quantum worker leg (its PRF output only comes through */""}
${/* WebAuthn, never through the payment dialog): always the passkey's own ceremony. extensions: the PRF request, if any. */""}
async function approvalCredential(p,allow,direct,extensions){
  const mode=direct?'none':await spcMode(p,allow);
  if(mode==='needed')throw new Error(t('cs.spc.needed'));
  if(mode!=='spc')return navigator.credentials.get({publicKey:Object.assign({challenge:fromB64u(p.challenge),rpId:CFG.rpId,allowCredentials:allow,userVerification:'required',timeout:120000},extensions?{extensions}:{})});
  const s=p.spc;
  try{const req=new PaymentRequest([{supportedMethods:'secure-payment-confirmation',data:{challenge:fromB64u(p.challenge),rpId:CFG.rpId,credentialIds:allow.map((a)=>a.id),payeeName:s.payeeName,instrument:{displayName:s.displayName,icon:s.icon,iconMustBeShown:true},timeout:120000}}],{total:{label:'Total',amount:{currency:s.currency,value:s.value}}});
    const r=await req.show();try{await r.complete('success')}catch(e){}return r.details}
  ${/* Cancelled, or a passkey made before it could do this: unless required, the next press signs with the passkey alone. */""}
  catch(e){if(s.required)throw e;spcDeclined.add(p.id);throw new Error(t('cs.spc.fallback'))}}
${/* The card's words on how this payment will be signed (empty for anything the browser cannot show). */""}
${/* needs: where it stands in sight when the company requires the browser's payment window and this browser has none. */""}
function spcLine(p,allow,needs){const n=el('p','');n.setAttribute('data-spc','');
  spcMode(p,allow).then((m)=>{const w={spc:t('cs.spc.spc'),passkey:t('cs.spc.passkey'),needed:t('cs.spc.needed')}[m];if(m==='needed'&&needs)needs.replaceChildren(note(w,'warn'));else if(w)n.textContent=w}).catch(()=>{});return n}
${/* A new approval passkey: one the browser's payment dialog can use where it has one (the payment extension, on this */""}
${/* device, discoverable, user verified: W3C SPC §3), else as before; the engine verifies it like any other. */""}
async function spcCreate(publicKey){
  if(!(await spcReady()))return navigator.credentials.create({publicKey});
  const sel=Object.assign({},publicKey.authenticatorSelection,{authenticatorAttachment:'platform',residentKey:'required',requireResidentKey:true,userVerification:'required'});
  try{return await navigator.credentials.create({publicKey:Object.assign({},publicKey,{authenticatorSelection:sel,extensions:Object.assign({},publicKey.extensions,{payment:{isPayment:true}})})})}
  catch(e){if(!e||!['NotSupportedError','TypeError','SecurityError'].includes(e.name))throw e;return navigator.credentials.create({publicKey})}}
`;
