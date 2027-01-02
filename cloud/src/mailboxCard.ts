// The card "Connect your mailbox" on #/settings (1 Jan 2027; ./mailboxState.ts answers it): the company's address with a button to copy
// it, the steps for Outlook, Gmail and iCloud, and, as soon as the first mail comes in, when that was and whether its sender
// could be shown. It asks every few seconds while it is on the screen and nobody has to press anything.
//
// The steps are the providers' own, read on 1 January 2027: support.microsoft.com "Use rules to automatically forward messages",
// support.google.com/mail/answer/10957, support.apple.com/guide/icloud (Set up rules; Automatically forward email). The same
// steps with more around them: docs/integrations/email-forwarding.md. Elements only through el(), text as text.
const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const MAILBOX_WORDS = {
  en: {
    h: "Connect your mailbox", d: "Your suppliers keep mailing you. A rule in your mailbox hands their invoices on to Purser.", addr: "Your address at Purser", copy: "Copy", copied: "Copied", pick: "Your mailbox",
    outlook: "Outlook", gmail: "Gmail", icloud: "iCloud",
    outlook_1: "Open Outlook in your browser: the gear, Mail, Rules, Add new rule.", outlook_2: "Give it a name. Condition: Subject includes, and type invoice. Add a second one: Has attachment.",
    outlook_3: "Action: Redirect to, and paste the address above. Not Forward: then you would be the sender.", outlook_4: "Save. With an account from work, an administrator may have to allow this first.",
    gmail_1: "Open Gmail in your browser: the gear, See all settings, Forwarding and POP/IMAP, Add a forwarding address. Paste the address above.", gmail_2: "Gmail sends a code. It appears here within a minute. Type it in Gmail and press Verify.",
    gmail_3: "In Gmail's search bar, press Show search options. Has the words: filename:pdf invoice. Press Create filter.", gmail_4: "Tick Forward it to, choose the address and press Create filter.",
    icloud_1: "Open icloud.com/mail and go to Settings, Rules. Add a rule and give it a name.", icloud_2: "Under Message, choose Subject contains, and type invoice.", icloud_3: "Under Action, choose Forward to, and paste the address above.", icloud_4: "Press Add. Apple says a new rule can take up to 15 minutes.",
    code: "Gmail's code for {gmail}: {code}",
    wait: "No mail has come in yet. Send yourself an invoice from another address: this turns by itself.",
    first: "The first mail came in at {at}", last: "Connected. The last mail came in at {at}",
    reading: "Purser is reading it.", in: "Purser read its invoice.", no_invoice: "There was no invoice in it. Purser looks for a PDF, a photo or an e-invoice in the attachments.", waits: "It is kept and waits. Invoices says what for.", refused: "Purser did not take it in. Invoices says why.",
    shown: "The mail server confirmed who sent it.", not: "The mail server could not confirm who sent it, so its invoices wait until you have looked.",
    not_way: "The sender's own signature did not come through your mailbox: he never signed the mail, or the mailbox changed it on the way. If it stays so, let this supplier mail straight to your Purser address.",
    same: "The sender uses the same mail service as your mailbox, so a forged mail would look just the same. Let this supplier mail straight to your Purser address.",
    ms_passed: "Microsoft did confirm the sender when the mail reached your mailbox. Purser shows that, and does not go by it.", ms_failed: "Microsoft could not confirm the sender either.",
    see: "Show the steps", save: "Save this mail", open: "Open the invoices",
  },
  nl: {
    h: "Verbind je mailbox", d: "Je leveranciers blijven jou mailen. Een regel in je mailbox geeft hun facturen door aan Purser.", addr: "Je adres bij Purser", copy: "Kopieer", copied: "Gekopieerd", pick: "Je mailbox",
    outlook: "Outlook", gmail: "Gmail", icloud: "iCloud",
    outlook_1: "Open Outlook in je browser: het tandwiel, E-mail, Regels, Nieuwe regel toevoegen.", outlook_2: "Geef hem een naam. Voorwaarde: Onderwerp bevat, en typ factuur. Voeg een tweede toe: Heeft bijlage.",
    outlook_3: "Actie: Omleiden naar, en plak het adres hierboven. Niet Doorsturen: dan ben jij de afzender.", outlook_4: "Sla op. Bij een account van je werk moet een beheerder dit misschien eerst toestaan.",
    gmail_1: "Open Gmail in je browser: het tandwiel, Alle instellingen bekijken, Doorsturen en POP/IMAP, Een doorstuuradres toevoegen. Plak het adres hierboven.", gmail_2: "Gmail stuurt een code. Die verschijnt hier binnen een minuut. Typ hem in Gmail en druk op Verifiëren.",
    gmail_3: "Druk in de zoekbalk van Gmail op Zoekopties tonen. Bevat de woorden: filename:pdf factuur. Druk op Filter maken.", gmail_4: "Vink Doorsturen naar aan, kies het adres en druk op Filter maken.",
    icloud_1: "Open icloud.com/mail en ga naar Instellingen, Regels. Voeg een regel toe en geef hem een naam.", icloud_2: "Kies onder Bericht dat het onderwerp iets bevat, en typ factuur.", icloud_3: "Kies onder Actie doorsturen, en plak het adres hierboven.", icloud_4: "Druk op Voeg toe. Volgens Apple duurt een nieuwe regel soms 15 minuten.",
    code: "De code van Gmail voor {gmail}: {code}",
    wait: "Er is nog geen mail binnen. Stuur jezelf een factuur vanaf een ander adres: dit verandert vanzelf.",
    first: "De eerste mail kwam om {at} binnen", last: "Verbonden. De laatste mail kwam om {at} binnen",
    reading: "Purser leest hem.", in: "Purser las de factuur.", no_invoice: "Er zat geen factuur in. Purser zoekt een pdf, een foto of een e-factuur in de bijlagen.", waits: "Hij is bewaard en wacht. Bij Facturen staat waarop.", refused: "Purser nam hem niet aan. Bij Facturen staat waarom.",
    shown: "De mailserver bevestigde wie hem stuurde.", not: "De mailserver kon niet bevestigen wie hem stuurde, dus zijn facturen wachten tot jij hebt gekeken.",
    not_way: "De eigen handtekening van de afzender kwam niet door je mailbox: hij ondertekende de mail nooit, of de mailbox veranderde hem onderweg. Blijft dat zo, laat deze leverancier dan rechtstreeks naar je Purser-adres mailen.",
    same: "De afzender zit bij dezelfde maildienst als je mailbox, dus een vervalste mail zou er net zo uitzien. Laat deze leverancier rechtstreeks naar je Purser-adres mailen.",
    ms_passed: "Microsoft bevestigde de afzender wel toen de mail in je mailbox kwam. Purser laat dat zien en gaat er niet op af.", ms_failed: "Microsoft kon de afzender ook niet bevestigen.",
    see: "Toon de stappen", save: "Bewaar deze mail", open: "Open de facturen",
  },
} as const;

/** How often the card asks: quickly while somebody is setting up the rule, then seldom. */
export const MAILBOX_ASKS = { quick_ms: 5_000, quick_for_ms: 15 * 60_000, slow_ms: 60_000 } as const;

export const MAILBOX_JS = String.raw`
${/* --- Connect your mailbox (./mailboxCard.ts) -------------------------------------------------------------------------- */""}
const MB_W=` + json(MAILBOX_WORDS) + String.raw`,MB_T=` + json(MAILBOX_ASKS) + String.raw`;
function mailboxCard(m){if(!m.inbox||m.demo||m.kind!=='session'||!m.scopes.includes('admin')||agClosed(m))return null;
  const w=(k,v)=>{let s=MB_W[NL?'nl':'en'][k];for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
  const card=el('div','card panel mb'),copy=btn(w('copy'),'sm','copy'),state=el('div','mb-state'),code=el('div',''),steps=el('ol','mb-steps'),tabs=el('div','mb-pick'),how=el('div','mb-how'),again=el('button','linkish',w('see'));
  state.setAttribute('role','status');code.setAttribute('role','status');tabs.setAttribute('role','group');tabs.setAttribute('aria-label',w('pick'));again.type='button';
  copy.onclick=async()=>{try{await navigator.clipboard.writeText(m.inbox);copy.replaceChildren(ic('circle-check'),w('copied'))}catch(x){}};
  const show=(k)=>{for(const b of tabs.children)b.setAttribute('aria-pressed',String(b.dataset.k===k));steps.replaceChildren(...[1,2,3,4].map((n)=>el('li','',w(k+'_'+n))))};
  for(const k of ['outlook','gmail','icloud']){const b=el('button','',w(k));b.type='button';b.dataset.k=k;b.onclick=()=>show(k);tabs.append(b)}
  const at=(x)=>{const d=new Date(x),n=new Date(),day=d.toDateString()===n.toDateString()?{}:{day:'numeric',month:'long'};return nb(new Intl.DateTimeFormat(NL?'nl-NL':'en-GB',{hour:'2-digit',minute:'2-digit',...day}).format(d))};
  let said='',open=true,had=false;
  const draw=(r)=>{const now=JSON.stringify([r.last,r.first_at,r.gmail_code]);if(now===said)return;said=now;
    code.replaceChildren(...(r.gmail_code?[note(w('code',r.gmail_code),'ok')]:[]));
    const l=r.last;if(!had||!l||r.gmail_code)open=!l||!!r.gmail_code;had=!!l;how.hidden=!open;again.hidden=open;
    if(!l){state.replaceChildren(el('p','mb-wait',[ic('clock'),el('span','',w('wait'))]));return}
    const kids=[el('p','mb-in',[ic('circle-check'),el('b','',w(r.first_at===l.at?'first':'last',{at:at(l.at)}))]),el('p','',w(l.state)+(l.sender===null||l.state==='no_invoice'||l.state==='refused'?'':' '+w(l.sender?'shown':'not')))];
    if(l.sender===false){if(l.same_service||l.through)kids.push(el('p','',w(l.same_service?'same':'not_way')));if(l.microsoft==='passed'||l.microsoft==='failed')kids.push(el('p','',w('ms_'+l.microsoft)))}
    const a=el('a','btn sm',w('open'));a.href='#/invoices';const k=btn(w('save'),'sm','download');k.onclick=()=>download('/v1/mail/mailbox/'+encodeURIComponent(l.id),'mail-as-it-came-in.eml').catch(()=>{});if(l.state!=='reading')kids.push(el('div','row2',[a,k]));
    state.replaceChildren(...kids)};
  again.onclick=()=>{open=true;how.hidden=false;again.hidden=true;tabs.firstChild.focus()};
  const began=Date.now();let seen=false;
  const ask=async()=>{if(card.isConnected)seen=true;else if(seen)return;
    if(document.visibilityState!=='hidden')try{draw(await api('/v1/mail/mailbox'))}catch(e){if(e instanceof Expired)return}
    setTimeout(ask,Date.now()-began<MB_T.quick_for_ms?MB_T.quick_ms:MB_T.slow_ms)};
  how.append(tabs,steps);show('outlook');state.append(el('p','mb-wait',[ic('clock'),el('span','',w('wait'))]));again.hidden=true;
  card.append(el('h2','',w('h')),el('p','mb-d',w('d')),el('div','mb-addr',[el('span','mb-l',w('addr')),el('b','mono',m.inbox),copy]),state,code,how,again);ask();return card}
`;

export const MAILBOX_CSS = `
:root:root:root body.signed-in #view .set-sec > .mb.card > h2:first-child { font-size: 18px; letter-spacing: 0; text-transform: none; color: var(--text); } .signed-in #view .mb p, .signed-in #view .mb li { margin: 0; max-width: 62ch; font-size: 16px; line-height: 1.5; } .signed-in #view .mb > * + * { margin-top: 20px; } .signed-in #view .mb > h2 + .mb-d { margin-top: 4px; }
.mb-addr { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; } .mb-addr .mb-l { flex-basis: 100%; font-size: 16px; } .signed-in #view .mb-addr b { margin: 0; line-height: 1.3; font-size: 18px; overflow-wrap: anywhere; }
.mb-state { display: grid; gap: 8px; } .mb-state .ico { flex: none; margin-top: 3px; } .mb-wait, .mb-in { display: flex; gap: 10px; align-items: flex-start; } .signed-in #view .mb-in { font-size: 18px; color: var(--ok); } .mb-in b { font-weight: 600; }
.signed-in #view .mb-steps { margin: 16px 0 0; padding-left: 1.4em; display: grid; gap: 8px; } .mb [hidden], .mb > div:empty { display: none; }
.mb-pick { display: inline-flex; gap: 4px; } .signed-in #view .mb-pick button { min-height: 44px; padding: 0 16px; font: inherit; font-size: 16px; border: 1px solid var(--border); border-radius: 8px; background: none; color: var(--text); cursor: pointer; } .signed-in #view .mb-pick button[aria-pressed=true] { border-color: var(--text); font-weight: 600; }
`;
