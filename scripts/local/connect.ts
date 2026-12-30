// What the card "Connect your AI" adds on somebody's own computer (../local.ts), for LM Studio and other programs with a
// model of one's own: the steps that work there, a button that puts Purser in LM Studio, its mcp.json with the real token
// and address, and one question to begin with. Page script, run inside the card's own function (cloud/src/console.ts
// claudeCard), so `steps`, `url`, `name` `kids` and `copyBtn` are the card's. Nothing here reaches a page of Purser Cloud.
// LM Studio's documentation, read on 30 December 2026: lmstudio.ai/docs/app/mcp/deeplink (the link: name, and config as
// base64 of the server's own part of mcp.json) and lmstudio.ai/docs/app/mcp (where mcp.json is edited).
//
// The claude.ai steps are taken away, since a service on the internet cannot reach this computer, and so is what only a
// Purser laptop needs. The address, and the token by itself, come after what most people need.
const CARD = String.raw`
  const own=(en,nl)=>NL?nl:en;
  steps.replaceChildren(...[
    own('Press “Make a token”. Your AI can then read your books, and nothing more, unless you tick the first box.','Druk op “Token maken”. Je AI kan dan je boekhouding lezen, en verder niets, tenzij je het eerste vakje aanvinkt.'),
    own('Press “Add to LM Studio” and confirm there.','Druk op “Toevoegen aan LM Studio” en bevestig het daar.'),
    own('In LM Studio, open a chat with a model that can use tools, such as Qwen, switch “purser” on, and ask your question.','Open in LM Studio een gesprek met een model dat tools kan gebruiken, zoals Qwen, zet “purser” aan en stel je vraag.')].map((x)=>el('li','',x)));
  for(const x of [awxMcp,lapLab,urlRow,guide.parentElement])if(kids.includes(x))kids.splice(kids.indexOf(x),1);
  kids.push(urlRow,guide.parentElement);
  name.value='LM Studio';
  const lmStudio=(r,plain)=>{
    const server={url,headers:{Authorization:'Bearer '+r.token}},file=JSON.stringify({mcpServers:{purser:server}},null,2),ask=own('Which invoices need me?','Welke facturen hebben mij nodig?');
    const add=el('a','btn primary',[own('Add to LM Studio','Toevoegen aan LM Studio'),' ',ic('external-link')]);add.id='lm-add';add.href='lmstudio://add_mcp?name=purser&config='+encodeURIComponent(btoa(JSON.stringify(server)));
    const hand=el('details','',[el('summary','',own('The button does nothing, or you use another program','De knop doet niets, of je gebruikt een ander programma')),
      el('p','sub',own('In LM Studio: the Program tab on the right, Install, Edit mcp.json. Replace what is there with this. Other servers in it already? Then add only the part “purser”.','In LM Studio: het tabblad Program rechts, Install, Edit mcp.json. Vervang wat er staat door dit. Staan er al andere servers in? Voeg dan alleen het stuk “purser” toe.')),
      el('code','cmd',file),el('div','row2',[copyBtn(file)]),plain]);hand.id='lm-hand';
    const box=el('div','once',[el('b','',own('Your AI may now read your books. This is shown once.','Je AI mag nu je boekhouding lezen. Dit zie je één keer.')),
      el('span','',r.can_propose?own('It may read, and put a payment forward. Only you approve one, with your own log-in.','Hij mag lezen, en een betaling klaarzetten. Goedkeuren doe alleen jij, met je eigen log-in.')
        :own('It may only read. It cannot put a payment forward, approve or pay: only you do.','Hij mag alleen lezen. Een betaling klaarzetten, goedkeuren of doen kan hij niet: dat doe alleen jij.')),
      el('div','row2',[add]),el('b','',own('A good first question','Een goede eerste vraag')),el('code','cmd',ask),el('div','row2',[copyBtn(ask)]),hand]);
    box.id='lm-studio';return box};
`;
/** A token for test invoices only is another thing: no button then. */
const TOKEN = ";if(!r.can_submit)out.replaceChildren(lmStudio(r,out.firstChild))";

export const connectHere = { card: CARD, token: TOKEN };
