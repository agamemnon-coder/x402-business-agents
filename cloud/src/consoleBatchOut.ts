// "Take this out of the batch" (26 Dec 2026): #/batch/{batch}/{payment}, reached from each payment of a batch that waits
// for its signature (./batchCard.ts batchLines, ./batchStep.ts inBatch). Whoever approves takes one payment out with their
// own passkey (POST /v1/engine/proposals/{id}/lines/{line}/remove): nothing is paid or approved, the batch closes, and
// the other payments wait as a new batch, signed anew.
//
//   - What the passkey signs is made on this page, from the batch's hash and the payment's number (src/policy/batch.ts
//     batchRemovalSha256). Where the server asks for anything else, nothing is signed.
//   - A screen of its own, so it loads when it is opened (docs/portal-parts.md); its one signature is the shell's passkeyFor.
//   - Which payment cannot be signed as it stands (another account on file, a possible copy, a bill the supplier collects)
//     is read from each payment itself, and only where the batch says that there is one.
// Elements only through el(), text as text. Both languages' words are here.
import { BATCH_REMOVAL_TAG } from "../../src/lib/batchRemoval.js";

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const BATCH_OUT_WORDS = {
  en: {
    h: "Take a payment out of the batch", lede: "The other payments wait as a new batch. Nothing is paid by this.", open: "Open batch {id}", take: "Take this out of the batch",
    sure: "Take {who}, {amount}, out of the batch? Its invoice stays open, and the rest of the batch is signed anew.", go: "Take it out with Face ID", stop: "Go back",
    did: "{who}, {amount}, is out of the batch. Its invoice is open again.", next: "The other payments wait in a new batch.", none: "Nothing is left in the batch.", over: "This batch does not wait for a signature any more, so nothing can be taken out.",
    who: "Only the person who approves payments can take one out.", key: "Make your approval passkey first, on an invoice or in Settings.", other: "The server asked to confirm something else than what you chose. Nothing was signed.",
    account: "The account in this payment is not the one on file now.", copy: "Another invoice has the same number and total.", collects: "The supplier collects this one itself.",
    e_not_waiting: "This batch does not wait for a signature any more. Nothing changed.", e_not_in_batch: "This payment is not in the batch any more. Nothing changed.", e_may_be_paid: "This payment may already be at the bank, so it stays where it is.",
    e_bad_signature: "That was not your approval passkey. Nothing changed.", e_not_your_key: "That key belongs to somebody else. Sign with your own. Nothing changed.", e_cooling_off: "Your approval passkey is new and does not count yet. Nothing changed.", e_not_found: "There is no such batch.",
  },
  nl: {
    h: "Haal een betaling uit de batch", lede: "De andere betalingen wachten daarna als een nieuwe batch. Hiermee wordt niets betaald.", open: "Batch {id} openen", take: "Haal deze uit de batch",
    sure: "{who}, {amount}, uit de batch halen? De factuur blijft open. De rest van de batch teken je opnieuw.", go: "Haal hem eruit met Face ID", stop: "Terug",
    did: "{who}, {amount}, is uit de batch. De factuur staat weer open.", next: "De andere betalingen wachten in een nieuwe batch.", none: "Er zit niets meer in de batch.", over: "Deze batch wacht niet meer op een handtekening. Er kan niets meer uit.",
    who: "Alleen wie betalingen goedkeurt kan er een uit halen.", key: "Maak eerst je passkey voor goedkeuren, bij een factuur of in Instellingen.", other: "De server vroeg iets anders te bevestigen dan je koos. Er is niets getekend.",
    account: "De rekening in deze betaling is niet de rekening die nu bij de leverancier staat.", copy: "Een andere factuur heeft hetzelfde nummer en totaal.", collects: "De leverancier schrijft deze zelf af.",
    e_not_waiting: "Deze batch wacht niet meer op een handtekening. Er is niets veranderd.", e_not_in_batch: "Deze betaling zit niet meer in de batch. Er is niets veranderd.", e_may_be_paid: "Deze betaling is misschien al bij de bank en blijft dus staan.",
    e_bad_signature: "Dat was niet je passkey voor goedkeuren. Er is niets veranderd.", e_not_your_key: "Die sleutel is van iemand anders. Teken met je eigen sleutel. Er is niets veranderd.", e_cooling_off: "Je passkey voor goedkeuren is nieuw en telt nog niet. Er is niets veranderd.", e_not_found: "Deze batch bestaat niet.",
  },
} as const;

/** The refusal to sign a payment, alone or in a batch, whose account is not the one on file now (src/policy/accountOnFile.ts), in Dutch: part of NL_PATTERNS (./consoleNl.ts). */
const ACCOUNT_EN = "is not the account on file now \\(ending (\\w+)\\)\\. Nothing was signed: check the account with the supplier, then file the payment again\\.$";
const ACCOUNT_NL = "). Er is niets getekend. Controleer de rekening met de leverancier en vraag de betaling dan opnieuw aan.";
export const ACCOUNT_DIFFERS_NL: readonly (readonly [string, string])[] = [
  // The refusal of a batch whose bank is not known any more (src/engine/awxActions.ts).
  ["^(P-\\d+): Purser cannot tell at which bank its payments were planned, so nothing of it was signed or sent\\. Cancel the batch and pay the invoices again\\.?$", "$1: Purser weet niet meer bij welke bank deze betalingen zijn klaargezet. Er is niets getekend of verstuurd. Annuleer de batch en betaal de facturen opnieuw."],
  [`^The account of (.+) in this payment \\(ending (\\w+)\\) ${ACCOUNT_EN}`, `De rekening van $1 in deze betaling (eindigt op $2) is niet de rekening die nu bij de leverancier staat (eindigt op $3${ACCOUNT_NL}`],
  [`^The account of (.+) in this payment ${ACCOUNT_EN}`, `De rekening van $1 in deze betaling is niet de rekening die nu bij de leverancier staat (eindigt op $2${ACCOUNT_NL}`],
  [`^In (P-\\d+) of this batch, the account of (.+) in this payment \\(ending (\\w+)\\) ${ACCOUNT_EN}`, `In $1 van deze batch: de rekening van $2 in deze betaling (eindigt op $3) is niet de rekening die nu bij de leverancier staat (eindigt op $4${ACCOUNT_NL}`],
  [`^In (P-\\d+) of this batch, the account of (.+) in this payment ${ACCOUNT_EN}`, `In $1 van deze batch: de rekening van $2 in deze betaling is niet de rekening die nu bij de leverancier staat (eindigt op $3${ACCOUNT_NL}`],
];

export const BATCH_OUT_JS = String.raw`
${/* --- One payment out of a waiting batch (cloud/src/consoleBatchOut.ts) ---------------------------------------------------- */""}
const BO_W=` + json(BATCH_OUT_WORDS) + String.raw`;
const bow=(k,v)=>{let s=BO_W[NL?'nl':'en'][k]??'';for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/* What the passkey signs for this batch and this payment, as base64url: the same as src/passkey/storedSignature.ts challengeFor over src/policy/batch.ts batchRemovalSha256. */""}
async function boSigns(terms,line){const te=new TextEncoder(),sha=async(b)=>new Uint8Array(await crypto.subtle.digest('SHA-256',b)),tag=te.encode('purser/approve/v1'),h=await sha(te.encode(` + json(BATCH_REMOVAL_TAG) + String.raw`+' '+terms+' '+line)),u=new Uint8Array(tag.length+32);u.set(tag);u.set(h,tag.length);return b64u(await sha(u))}
${/* Why one payment cannot be signed as it stands, or null. Read from the payment itself; one that cannot be read says nothing. */""}
const boWhy=async(line)=>{try{const q=(await engineCall('/v1/engine/proposals/'+encodeURIComponent(line))).proposal;return bow(q.account_differs?'account':q.copy_held?'copy':q.supplier_collects?'collects':'')||null}catch(e){if(e instanceof Expired)throw e;return null}};
async function batchOutView(id,line){
  title(bow('h'));const at='/v1/engine/proposals/'+encodeURIComponent(id);
  const [r,who,eng]=await Promise.all([engineCall(at),me(),engineStatus()]),p=r.proposal,c=factsIn(p).batch_card,may=(who.scopes||[]).includes('approve'),mine=eng&&eng.my_passkey,signs=new Map((p.removals||[]).map((x)=>[x.line,x.challenge]));
  const to=(b)=>{const a=el('a','btn',[ic('shield-check'),bow('open',{id:b})]);a.href='/approve/'+encodeURIComponent(b);return a};
  const said=el('div','');said.setAttribute('role','status');
  const page=(...kids)=>view().replaceChildren(head(bow('h'),bow('lede')),...kids.filter(Boolean),said);
  if(p.status!=='PENDING_APPROVAL'||!c||!signs.size){page(note(bow('over'),'info'));return}
  const row=(l)=>{const acts=el('div','acts'),why=el('div',''),take=btn(bow('take'),'','x'),v={who:l.payee||'?',amount:l.amount||'?'};take.dataset.line=l.id;take.setAttribute('aria-label',bow('take')+': '+v.who);
    const can=may&&mine&&signs.has(l.id),first=()=>acts.replaceChildren(...(can?[take]:[]));
    take.onclick=()=>{const go=btn(bow('go'),'primary','scan-face'),stop=btn(bow('stop'));stop.onclick=()=>{said.replaceChildren();first();take.focus()};
      go.onclick=async()=>{if(go.disabled)return;go.disabled=stop.disabled=true;said.replaceChildren();
        try{const want=await boSigns(p.terms_sha256,l.id);if(want!==signs.get(l.id))throw new Error(bow('other'));
          const k=await passkeyFor({challenge:want,allow:myAllow(eng,mine).map((x)=>b64u(x.id))});
          const a=await engineCall(at+'/lines/'+encodeURIComponent(l.id)+'/remove',{method:'POST',body:{credential:signedOf(k)}});engineStale();
          page(a.proposal?el('div','acts',[to(a.proposal.id)]):null);said.replaceChildren(note(bow('did',v)+' '+bow(a.proposal?'next':'none'),'ok'))}
        catch(e){if(e instanceof Expired)return;go.disabled=stop.disabled=false;said.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.eng.cancelled'):bow('e_'+(e&&e.code))||e.message,'bad'))}};
      acts.replaceChildren(el('p','',bow('sure',v)),go,stop);go.focus()};
    first();if(p.account_differs||p.copy_held||p.supplier_collects)boWhy(l.id).then((w)=>{if(w)why.replaceChildren(note(w,'warn'))}).catch(()=>undefined);
    const li=el('li','bt-line',[el('div','bt-h',[el('b','bt-who',v.who),el('b','bt-amt',v.amount)]),el('p','bt-m',[l.invoice_no?l.invoice_no+' · ':'',el('span','bt-acct',l.account||'?')]),why,acts]);
    return {li,open:()=>{if(can)take.onclick()},id:l.id}};
  const rows=c.lines.map(row);
  page(may?mine?null:note(bow('key'),'warn'):note(bow('who'),'info'),el('ol','bt-lines',rows.map((x)=>x.li)),el('div','acts',[to(id)]));
  const one=rows.find((x)=>x.id===line);if(one)one.open()}
`;
