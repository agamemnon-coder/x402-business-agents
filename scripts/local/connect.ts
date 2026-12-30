// What the pages have more on somebody's own computer (../local.ts): the card "Connect your AI" begins with the model on this
// computer (./ai/), and has the way for other programs after it; every page says it when that model is at work; and the first
// screen says where to look. Page script, in the console's own (cloud/src/console.ts): `el`, `btn`, `note`, `api`, `ic`, `NL`
// are its helpers, and in the card `steps`, `url`, `name`, `kids` and `copyBtn` are the card's. None of it is in a page of
// Purser Cloud (test/local-start.test.ts).
//
// The other programs: LM Studio's documentation, read on 30 December 2026: lmstudio.ai/docs/app/mcp/deeplink (the link: name,
// and config as base64 of the server's own part of mcp.json) and lmstudio.ai/docs/app/mcp (where mcp.json is edited).
// The claude.ai steps are taken away, since a service on the internet cannot reach this computer, and so is what only a
// Purser laptop needs. The address, and the token by itself, come after what most people need.

/** The model on this computer: what is there, one button for each, a try-out, and how to stop. */
const OWN_AI = String.raw`
  const own=(en,nl)=>NL?nl:en;
  const aiBox=el('div','');aiBox.id='own-ai';const aiSaid=el('div','');aiSaid.setAttribute('role','status');let aiState=null,aiTimer=null;
  const aiCan=(m)=>[own('reads invoices','leest facturen'),m.vision?own('reads scans','leest scans'):own('no scans','geen scans'),m.tools===false?own('answers no questions','beantwoordt geen vragen'):own('answers questions','beantwoordt vragen')].concat(m.thinks==='always'?[own('thinks first, so it is slower','denkt eerst na, dus trager')]:[]).join(' · ');
  const aiDo=async(b,path,o)=>{b.disabled=true;aiSaid.replaceChildren();try{return await api(path,o)}catch(e){if(e instanceof Expired)throw e;aiSaid.replaceChildren(note(e.message,'bad'));return null}finally{b.disabled=false}};
  const aiTook=(ms)=>ms<60000?Math.max(1,Math.round(ms/1000))+' s':Math.floor(ms/60000)+' min '+Math.round(ms%60000/1000)+' s';
  const FIELD={vendor:own('supplier','leverancier'),invoice_no:own('number','nummer'),issue_date:own('invoice date','factuurdatum'),due_date:own('due date','vervaldatum'),currency:own('currency','valuta'),subtotal:own('amount without VAT','bedrag zonder btw'),tax:own('VAT','btw'),total:own('total','totaal'),iban:own('account number','rekeningnummer')};
  const aiTrial=(t)=>{if(!t)return null;const each=t.took.slice(1).length?t.took.slice(1):t.took,one=each.length?each.reduce((a,x)=>a+x,0)/each.length:0;
    const kids=[el('b','',own('Try-out of ','Proef met ')+t.model),el('span','',!t.over?own('Reading practice invoice ','Leest oefenfactuur ')+Math.min(t.of,t.done+1)+own(' of ',' van ')+t.of+'…'
      :t.fields?t.right+own(' of ',' van de ')+t.fields+own(' fields right. ',' velden goed. ')+(one?own('About ','Ongeveer ')+aiTook(one)+own(' for one invoice.',' per factuur.'):''):'')];
    if(t.failed)kids.push(note(own('It gave no answer to one: ','Bij één kwam geen antwoord: ')+t.failed,'bad'));
    if(t.over&&t.wrong.length)kids.push(el('details','',[el('summary','',own('What was wrong','Wat er fout ging')),el('ul','plain',t.wrong.map((w)=>el('li','',w.invoice+', '+(FIELD[w.field]||w.field)+': '+own('read ','gelezen ')+(w.read||own('nothing','niets'))+own(', it is ',', het is ')+(w.is||own('nothing','niets')))))]));
    if(t.over&&t.fields)kids.push(el('span','sub',t.right===t.fields?own('Every field was right.','Elk veld was goed.'):own('Purser checks each reading against the invoice itself. Where they differ, the invoice waits for you.','Purser legt elke lezing naast de factuur zelf. Verschillen ze, dan wacht de factuur op jou.')));
    const d=el('div','once',kids);d.id='ai-trial';return d};
  const aiRow=(f,m)=>{const use=btn(own('Use this one','Gebruik deze'),'primary');use.dataset.model=m.name;use.onclick=async()=>{const s=await aiDo(use,'/local/ai',{method:'POST',body:{base:f.base,model:m.name}});if(s)aiDraw(s)};
    const t=btn(own('Try it','Probeer'));t.dataset.trial=m.name;t.onclick=()=>aiTry(t,f.base,m.name);
    return el('li','',[el('b','mono',m.name),el('span','sub',(m.size?m.size+' · ':'')+aiCan(m)),el('span','row2',[t,use])])};
  async function aiTry(b,base,model){if(await aiDo(b,'/local/ai/try',{method:'POST',body:{base,model}}))aiLook()}
  function aiDraw(s){aiState=s;const c=s.chosen,again=btn(own('Look again','Kijk opnieuw'),'','refresh-cw');again.id='ai-again';again.onclick=async()=>{const n=await aiDo(again,'/local/ai');if(n)aiDraw(n)};
    const other=()=>{const i=el('input','field');i.placeholder='http://127.0.0.1:1234/v1';i.maxLength=300;i.id='ai-other';const go=btn(own('Look there','Kijk daar'));const out=el('div','');
      go.onclick=async()=>{const f=await aiDo(go,'/local/ai/look',{method:'POST',body:{base:i.value||i.placeholder}});if(f)out.replaceChildren(f.models.length?el('ul','plain tokens',f.models.map((m)=>aiRow(f,m))):note(own('It answers, and it has no model that is loaded or downloaded.','Het antwoordt, en er is geen model geladen of gedownload.')))};
      return el('details','',[el('summary','',own('Another program, or another address','Een ander programma, of een ander adres')),el('p','sub',own('LM Studio (Developer, Start server) and every program that speaks the same language. Only on this computer.','LM Studio (Developer, Start server) en elk programma dat dezelfde taal spreekt. Alleen op deze computer.')),el('div','form-row',[fld(own('Address','Adres'),i),el('div','',[go])]),out])};
    const kids=[el('h2','',own('The AI on this computer','De AI op deze computer')),el('p','',own('A model you run yourself can read your invoices and answer questions about your books. Nothing leaves this computer. It never approves or pays: only you do.','Een model dat je zelf draait kan je facturen lezen en vragen over je boekhouding beantwoorden. Er gaat niets van deze computer af. Goedkeuren of betalen doet het nooit: dat doe alleen jij.'))];
    if(c){
      const ask=btn(own('Ask a question','Stel een vraag'),'primary','sparkles');ask.id='ai-ask';ask.onclick=()=>{const b=document.getElementById('pask-fab');if(b)b.click()};
      const put=el('a','btn',own('Put in an invoice','Voeg een factuur toe'));put.href='#/own';const t=btn(own('Try it on practice invoices','Probeer hem op oefenfacturen'));t.id='ai-try';t.onclick=()=>aiTry(t,c.base,c.model.name);
      const off=btn(own('Stop using it','Gebruik hem niet meer'),'danger','x');off.id='ai-off';off.onclick=async()=>{const n=await aiDo(off,'/local/ai',{method:'DELETE'});if(n)aiDraw(n)};
      kids.push(el('div','once',[el('b','',[el('span','pill ok',own('On','Aan')),' ',el('span','mono',c.model.name)]),el('span','',c.model.tools===false?own('It reads the invoices you put in. It cannot look things up, so Purser itself answers questions.','Hij leest de facturen die je toevoegt. Hij kan niets opzoeken, dus vragen beantwoordt Purser zelf.'):own('It reads the invoices you put in and answers your questions.','Hij leest de facturen die je toevoegt en beantwoordt je vragen.')),
        el('span','sub',(c.model.vision?own('It also reads a scan of up to 3 pages. ','Hij leest ook een scan van hoogstens 3 pagina’s. '):own('It reads no scans: this model sees no pictures. ','Scans leest hij niet: dit model ziet geen beelden. '))+own('Practice invoices are read by Purser itself, so that you do not wait for ten of them.','Oefenfacturen leest Purser zelf, zodat je niet op tien stuks wacht.')),
        el('div','row2 wrap-row',[c.model.tools===false?null:ask,put,t,off])]));
    }
    const list=s.found.flatMap((f)=>f.models.filter((m)=>!(c&&c.base===f.base&&c.model.name===m.name)).map((m)=>aiRow(f,m))),ollama=s.found.find((f)=>f.kind==='ollama'),away=s.found.flatMap((f)=>f.away);
    if(list.length)kids.push(el('b','',c?own('Or another one','Of een andere'):own('Found on this computer','Gevonden op deze computer')),el('ul','plain tokens',list));
    else if(ollama&&!c){const cmd='ollama pull qwen3.5:4b';kids.push(note(own('Ollama is running, and it has no model yet. Type this in a terminal (about 3 GB), then look again:','Ollama draait, en heeft nog geen model. Typ dit in een terminal (ongeveer 3 GB) en kijk opnieuw:')),el('code','cmd',cmd),el('div','row2',[copyBtn(cmd),again]))}
    else if(!c)kids.push(note(own('No program with models answers on this computer now. Is Ollama installed? Start it, then look again.','Er antwoordt nu geen programma met modellen op deze computer. Heb je Ollama? Start het en kijk opnieuw.')),el('div','row2',[again]));
    if(c&&!s.found.some((f)=>f.base===c.base))kids.push(note(own('Its program does not answer now, so Purser’s own reader reads. Start the program again.','Het programma antwoordt nu niet, dus Purser leest zelf. Start het programma weer.'),'bad'));
    if(away.length)kids.push(el('p','sub',own('Not offered, since they run at another company: ','Niet aangeboden, want ze draaien bij een ander bedrijf: ')+away.join(', ')));
    kids.push(aiSaid,aiTrial(s.trial),other());aiBox.replaceChildren(...kids.filter(Boolean))}
  ${/* While a try-out runs, what came of it so far; it stops by itself when the page is left. */""}
  function aiLook(){clearTimeout(aiTimer);aiTimer=setTimeout(async()=>{if(!aiBox.isConnected)return;const s=await api('/local/ai').catch(()=>null);if(s){const open=aiBox.querySelector('details[open]');if(!open||!s.trial||!s.trial.over)aiDraw(s);if(s.trial&&s.trial.over){aiDraw(s);return}}aiLook()},2500)}
`;

const CARD = `${OWN_AI}${String.raw`
  steps.replaceChildren(...[
    own('Press “Make a token”. The program can then read your books, and nothing more, unless you tick the first box.','Druk op “Token maken”. Het programma kan dan je boekhouding lezen, en verder niets, tenzij je het eerste vakje aanvinkt.'),
    own('Press “Add to LM Studio” and confirm there. For another program, take the text under it.','Druk op “Toevoegen aan LM Studio” en bevestig het daar. Neem voor een ander programma de tekst eronder.'),
    own('Open a chat there with a model that can use tools, switch “purser” on, and ask your question.','Open daar een gesprek met een model dat tools kan gebruiken, zet “purser” aan en stel je vraag.')].map((x)=>el('li','',x)));
  for(const x of [awxMcp,lapLab,urlRow,guide.parentElement])if(kids.includes(x))kids.splice(kids.indexOf(x),1);
  kids.splice(0,2,aiBox,el('h2','sub-h',own('Let another program read your books','Laat een ander programma je boekhouding lezen')),el('p','',own('LM Studio, Claude Code or any program that speaks MCP. Ollama by itself does not: use it above.','LM Studio, Claude Code of elk programma dat MCP spreekt. Ollama zelf doet dat niet: gebruik het hierboven.')));
  kids.push(urlRow,guide.parentElement);
  name.value='LM Studio';
  const lmStudio=(r,plain)=>{
    const server={url,headers:{Authorization:'Bearer '+r.token}},file=JSON.stringify({mcpServers:{purser:server}},null,2),ask=own('Which invoices need me?','Welke facturen hebben mij nodig?');
    const add=el('a','btn primary',[own('Add to LM Studio','Toevoegen aan LM Studio'),' ',ic('external-link')]);add.id='lm-add';add.href='lmstudio://add_mcp?name=purser&config='+encodeURIComponent(btoa(JSON.stringify(server)));
    const hand=el('details','',[el('summary','',own('The button does nothing, or you use another program','De knop doet niets, of je gebruikt een ander programma')),
      el('p','sub',own('In LM Studio: the Program tab on the right, Install, Edit mcp.json. Replace what is there with this. Other servers in it already? Then add only the part “purser”.','In LM Studio: het tabblad Program rechts, Install, Edit mcp.json. Vervang wat er staat door dit. Staan er al andere servers in? Voeg dan alleen het stuk “purser” toe.')),
      el('code','cmd',file),el('div','row2',[copyBtn(file)]),plain]);hand.id='lm-hand';
    const box=el('div','once',[el('b','',own('The program may now read your books. This is shown once.','Het programma mag nu je boekhouding lezen. Dit zie je één keer.')),
      el('span','',r.can_propose?own('It may read, and put a payment forward. Only you approve one, with your own log-in.','Het mag lezen, en een betaling klaarzetten. Goedkeuren doe alleen jij, met je eigen log-in.')
        :own('It may only read. It cannot put a payment forward, approve or pay: only you do.','Het mag alleen lezen. Een betaling klaarzetten, goedkeuren of doen kan het niet: dat doe alleen jij.')),
      el('div','row2',[add]),el('b','',own('A good first question','Een goede eerste vraag')),el('code','cmd',ask),el('div','row2',[copyBtn(ask)]),hand]);
    box.id='lm-studio';return box};
  api('/local/ai').then((s)=>{aiDraw(s);if(s.trial&&!s.trial.over)aiLook()}).catch((e)=>{if(!(e instanceof Expired))aiBox.replaceChildren(note(e.message,'bad'))});
`}`;
/** A token for test invoices only is another thing: no button then. */
const TOKEN = ";if(!r.can_submit)out.replaceChildren(lmStudio(r,out.firstChild))";

/**
 * On every page: that the model is at work, for how long, and a way not to wait for it. And on the first screens where the
 * three things are, in the place of the question to write to Purser's maker, whom a note from here does not reach.
 */
const PAGE = String.raw`
{const own=(en,nl)=>NL?nl:en,bar=el('div','once');bar.id='ai-busy';bar.hidden=true;bar.setAttribute('role','status');
Object.assign(bar.style,{position:'fixed',left:'50%',bottom:'84px',transform:'translateX(-50%)',zIndex:60,width:'max-content',maxWidth:'calc(100vw - 32px)',flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:'8px 14px',margin:'0',borderStyle:'solid',boxShadow:'0 8px 28px rgba(12,27,42,.18)'});
const said=el('span',''),stop=btn(own('Do not wait','Niet wachten'));stop.id='ai-stop';stop.onclick=()=>{stop.disabled=true;api('/local/ai/stop',{method:'POST'}).catch(()=>{}).finally(()=>{stop.disabled=false})};bar.append(said,stop);document.body.append(bar);
const what={read:own(' reads your invoice',' leest je factuur'),ask:own(' looks up your answer',' zoekt je antwoord op'),try:own(' reads a practice invoice',' leest een oefenfactuur')};
const look=async()=>{let b=null;if(document.visibilityState==='visible'&&S)try{b=(await (await fetch('/local/ai/busy')).json()).busy}catch(e){}
  ${/* An open window of the page stands above everything outside it. */""}
  const over=[...document.querySelectorAll('dialog[open]')].at(-1)||document.body;if(bar.parentElement!==over)over.append(bar);
  bar.style.display=b?'flex':'none';bar.hidden=!b;if(b){said.textContent=b.model+(what[b.what]||'')+' · '+b.seconds+' s'+(b.seconds>45?own('. The first time takes longest.','. De eerste keer duurt het langst.'):'');stop.textContent=b.what==='read'?own('Do not wait: Purser reads it','Niet wachten: Purser leest hem'):own('Stop','Stop')}
  setTimeout(look,b?1500:2500)};bar.style.display='none';look();
const first=()=>{const at=location.hash.replace(/[?].*$/,'');if(at!=='#/overview'&&at!=='#/welcome'&&at!=='')return;const v=document.getElementById('view');if(!v)return;const say=document.getElementById('wl-say');if(say)say.remove();
  if(v.querySelector('#local-first')||!v.querySelector('h1'))return;const go=(h,w)=>{const a=el('a','',w);a.href=h;return a};
  const p=el('p','',[own('Put in an invoice of your own under ','Zet een eigen factuur erin bij '),go('#/invoices',own('Invoices','Facturen')),own(', or make practice ones in the ',', of maak oefenfacturen in de '),go('#/sandbox','Sandbox'),own('. What comes of them is in ','. Wat ervan komt, staat in '),go('#/books',own('Books','Boeken')),own('. A model on this computer can read them: ','. Een model op deze computer kan ze lezen: '),go('#/connections/claude',own('connect your AI','koppel je AI')),'.']);p.id='local-first';
  const h=v.querySelector('h1'),ps=[...h.parentElement.children].filter((x)=>x.tagName==='P');(ps.at(-1)||h).after(p)};
${/* An invoice that an AI read says which model that was, beside the sentence that it did. */""}
const readBy=new Map(),named=()=>{const m=/^#[/]invoices[/]([\w-]+)/.exec(location.hash),v=document.getElementById('view');if(!m||!v||document.getElementById('local-model'))return;
  const p=[...v.querySelectorAll('.paper p,.paper div,.paper span')].find((x)=>!x.children.length&&/^(AI-generated: AI read|Door AI gemaakt: AI las)/.test(x.textContent));if(!p)return;
  if(!readBy.has(m[1])){readBy.set(m[1],'');api('/v1/invoices/'+encodeURIComponent(m[1])).then((i)=>{readBy.set(m[1],/^own(?:-scan)?:/.test(i.read_by||'')?i.read_by.slice(i.read_by.indexOf(':')+1):'');named()}).catch(()=>readBy.delete(m[1]));return}
  if(!readBy.get(m[1]))return;const s=el('b','',' '+own('The model: ','Het model: ')+readBy.get(m[1])+'.');s.id='local-model';p.append(s)};
new MutationObserver(()=>{first();named()}).observe(document.getElementById('view')||document.body,{childList:true,subtree:true});first();named()}
`;

export const connectHere = { card: CARD, token: TOKEN, page: PAGE };
