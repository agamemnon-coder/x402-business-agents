// The line about Microsoft's findings on the platform's page (../../src/console.ts MORE_IN_CONSOLE.watch; ./defence.ts), under Purser's
// own alarms: one sentence, and the list behind it. Of the page's own pieces (el, btn, stamp, note), and only served where the
// part `defence` is on. Every word of a finding goes in as text.
import { RULES } from "./defenceRecord.js";

const W = {
  en: {
    h: "What Microsoft sees here", none: "Microsoft sees 0 open findings", one: "Microsoft sees 1 open finding", more: "Microsoft sees {n} open findings", least: "Microsoft sees at least {n} open {what}", at: "looked at {when}",
    never: "No look yet. The first one is at 06:00 UTC.", late: "That is longer ago than it should be.", unread: "The last look cannot be read now. What is known may be old.",
    silent: "Not known: {who} did not say. What is not known is not nought.", show: "Show the list", calm: "A finding stops nothing. It is for a person to look at.", rest: "And {n} more: see the portal of Azure.",
    defender: "Defender for Cloud", policy: "our own rules (Azure Policy)", sentinel: "Microsoft Sentinel", high: "high", medium: "medium", low: "low", unknown: "not said how bad", since: "since {when}", other: "something else in Azure", broken: "a rule is broken: {rule}", english: "",
  },
  nl: {
    h: "Wat Microsoft hier ziet", none: "Microsoft ziet 0 open bevindingen", one: "Microsoft ziet 1 open bevinding", more: "Microsoft ziet {n} open bevindingen", least: "Microsoft ziet minstens {n} open {what}", at: "gekeken op {when}",
    never: "Er is nog niet gekeken. De eerste keer is om 06:00 UTC.", late: "Dat is langer geleden dan het hoort.", unread: "De laatste blik is nu niet te lezen. Wat bekend is, kan oud zijn.",
    silent: "Niet bekend: {who} zei niets. Wat niet bekend is, is geen nul.", show: "Laat de lijst zien", calm: "Een bevinding houdt niets tegen. Ze is voor een mens om naar te kijken.", rest: "En nog {n}: zie de portal van Azure.",
    defender: "Defender for Cloud", policy: "onze eigen regels (Azure Policy)", sentinel: "Microsoft Sentinel", high: "hoog", medium: "midden", low: "laag", unknown: "niet gezegd hoe erg", since: "sinds {when}", other: "iets anders in Azure", broken: "een regel is overtreden: {rule}", english: "De namen van Defender for Cloud schrijft Microsoft zelf, en die zijn er hier alleen in het Engels.",
  },
} as const;

/** What kind of thing a finding is about, in words a person uses; the service's own name stands behind it. By that name in small letters. */
export const THINGS: Readonly<Record<string, readonly [name: string, en: string, nl: string]>> = Object.fromEntries(([
  ["Microsoft.Storage/storageAccounts", "a store for files", "een opslag voor bestanden"],
  ["Microsoft.Storage/storageAccounts/blobServices/containers", "a folder in a store", "een map in een opslag"],
  ["Microsoft.KeyVault/vaults", "a vault with keys", "een kluis met sleutels"], ["Microsoft.KeyVault/vaults/keys", "a key in a vault", "een sleutel in een kluis"], ["Microsoft.KeyVault/vaults/secrets", "a secret in a vault", "een geheim in een kluis"],
  ["Microsoft.ContainerRegistry/registries", "the place where the server's images are kept", "de plek waar de images van de server staan"],
  ["Microsoft.App/containerApps", "the server", "de server"], ["Microsoft.App/managedEnvironments", "what the server runs in", "waar de server in draait"], ["Microsoft.App/jobs", "a job beside the server", "een klus naast de server"],
  ["Microsoft.Network/virtualNetworks", "the network", "het netwerk"], ["Microsoft.Network/virtualNetworks/subnets", "a part of the network", "een deel van het netwerk"], ["Microsoft.Network/networkSecurityGroups", "the rules of the network", "de regels van het netwerk"],
  ["Microsoft.OperationalInsights/workspaces", "the place with the logs", "de plek met de logboeken"], ["Microsoft.CognitiveServices/accounts", "an AI service", "een AI-dienst"],
  ["Microsoft.ServiceBus/namespaces", "the queues", "de wachtrijen"], ["Microsoft.EventGrid/topics", "the line for messages of Azure", "de lijn voor berichten van Azure"],
  ["Microsoft.Web/sites", "the function that hears of new mail", "de functie die nieuwe mail hoort"], ["Microsoft.DBforPostgreSQL/flexibleServers", "a database", "een database"],
  ["Microsoft.DataProtection/backupVaults", "the vault with the copy of the backups", "de kluis met de kopie van de back-ups"], ["Microsoft.ConfidentialLedger/ledgers", "the ledger of proofs", "het boek met bewijzen"],
  ["Microsoft.BotService/botServices", "the bot for Teams", "de bot voor Teams"], ["Microsoft.ManagedIdentity/userAssignedIdentities", "an identity of a program", "de identiteit van een programma"], ["Microsoft.Authorization/roleAssignments", "a right that was given", "een recht dat gegeven is"],
] as const).map((x) => [x[0].toLowerCase(), x]));

/** Apart from the card above it, and each finding's name on a line of its own. */
export const WATCH_CSS = "#pf-microsoft{margin-top:12px}#pf-microsoft li{margin:10px 0}#pf-microsoft li>*{display:block}#pf-microsoft li b::first-letter{text-transform:uppercase}";

export const WATCH_JS = `
const MSW_W=${JSON.stringify(W).replace(/</g, "\\u003c")},MSW_T=${JSON.stringify(THINGS)},MSW_R=${JSON.stringify(RULES)};
function moreWatch(ask){
  const w=(k,v)=>{let s=(MSW_W[L.lang]||MSW_W.en)[k]||k;for(const x in v||{})s=s.replace('{'+x+'}',()=>String(v[x]));return s};
  ${/* A rule of ours and an incident of ours have words in both languages, and one is shown. What is Microsoft's stays as Microsoft wrote it. */""}
  const nl=L.lang==='nl',thing=(a)=>{const x=Object.hasOwn(MSW_T,a.toLowerCase())?MSW_T[a.toLowerCase()]:null;return x?x[nl?2:1]+' ('+x[0]+')':w('other')+' ('+a+')'};
  const name=(f)=>{if(f.rule&&Object.hasOwn(MSW_R,f.rule))return w('broken',{rule:MSW_R[f.rule][nl?'nl':'en']});const m=f.source==='sentinel'?/^Purser: ([^()]+) \\(([^()]+)\\)$/.exec(f.name):null;return m?m[nl?2:1]:f.name};
  const card=el('div','card pfnew',[el('div','l',[ic('shield-check'),w('h')])]);card.id='pf-microsoft';
  const draw=async()=>{
    const r=await ask('/v1/admin/azure-findings');
    if(!r.looked_at){card.append(note(w(r.unread?'unread':'never'),'warn'));return}
    const who=['defender','policy','sentinel'],quiet=who.filter((k)=>r.open[k]===null),n=who.reduce((a,k)=>a+(r.open[k]||0),0),odd=quiet.length||r.late||r.unread;
    const line=(quiet.length?w('least',{n,what:nl?(n===1?'bevinding':'bevindingen'):n===1?'finding':'findings'}):w(n===0?'none':n===1?'one':'more',{n}))+', '+w('at',{when:stamp(r.looked_at)})+'.';
    card.append(quiet.length===3?note(w('silent',{who:quiet.map((k)=>w(k)).join(', ')}),'warn'):note(line,n||odd?'warn':'ok'));
    if(quiet.length&&quiet.length<3)card.append(el('p','sub',w('silent',{who:quiet.map((k)=>w(k)).join(', ')})));
    if(r.late)card.append(el('p','sub',w('late')));
    if(r.unread)card.append(el('p','sub',w('unread')));
    if(r.findings.length){
      const rest=n-r.findings.length;
      card.append(el('details','',[el('summary','',w('show')),el('ul','plain',r.findings.map((f)=>el('li','',[el('b','',name(f)),el('span','sub',[w(f.severity),f.about?thing(f.about):null,w(f.source),f.since?w('since',{when:stamp(f.since)}):null].filter(Boolean).join(' \\u00B7 '))]))),rest>0?el('p','sub',w('rest',{n:rest})):null]));
    }
    if(nl&&r.findings.some((f)=>f.source==='defender'))card.append(el('p','sub',w('english')));
    if(n)card.append(el('p','sub',w('calm')));
  };
  draw().catch((e)=>{if(!(e instanceof Expired))card.append(note(e.message,'warn'))});
  return card;
}
`;
