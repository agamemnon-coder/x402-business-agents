// Records (22 Dec 2026, governance): the one menu entry for what a firm shows its accountant or auditor, at most three
// pages: Access (who can reach the company, signed off by an owner with a passkey), Monthly (the digest every owner
// gets) and Your data (who processes it, how long each kind is kept, export and erasure). The rest lives where people
// already look: the payment page says why it was paid or held (./consoleDossier.ts), people are changed in Settings.
// Read only, except an owner's sign-off, which changes nobody's access. Light and dark, 1440 and 390 (the design's
// tokens; rows like the Connections page's, no pills).
export const RECORDS_TABS = ["access", "monthly", "data"] as const;

export const RECORDS_JS = String.raw`
const REC_TABS=${JSON.stringify(RECORDS_TABS)};
// Each page, by its tab: a tab is in the row only once its page is here.
const REC_PAGES={};
function recTabs(on){
  return el('nav','rec-tabs',REC_TABS.filter((k)=>REC_PAGES[k]).map((k)=>{const a=el('a','rec-tab'+(k===on?' on':''),t('cs.rec.tab.'+k));a.href='#/records'+(k==='access'?'':'/'+k);if(k===on)a.setAttribute('aria-current','page');return a}));
}
async function recordsView(q,tab){
  tab=REC_TABS.includes(tab)?tab:'access';
  title(t('cs.nav.records'));
  const body=el('div','rec-body');
  view().replaceChildren(head(t('cs.nav.records'),t('cs.rec.lede')),recTabs(tab),body);
  await REC_PAGES[tab](body,q);
}
// One row: what it is, a line under it, and what stands, in words.
const recRow=(name,sub,said)=>el('li','rec-row',[el('div','rec-tx',[el('b','',name),sub?el('span','rec-sub',sub):null]),said?el('span','rec-said',said):null]);
const recList=(h,items,empty)=>el('section','rec-sec',[el('h2','rec-h',h),items.length?el('ul','plain rec-rows',items):el('p','sub',empty)]);
const recDay=(iso)=>iso?day(iso):'';
REC_PAGES.access=async function(body){
  const m=await me();const owner=m.kind==='session'&&m.role==='owner'&&!m.demo;
  const r=await api('/v1/access-review');
  const last=r.last_sign_off;const due=Date.parse(r.due_at)<=Date.now();
  const state=el('p','rec-state'+(due?' due':''),last?t(due?'cs.rec.acc.last_due':'cs.rec.acc.last',{at:recDay(last.at),by:(r.people.find((p)=>p.id===last.by)||{}).person||last.by,due:recDay(r.due_at)}):t('cs.rec.acc.never',{due:recDay(r.due_at)}));
  const people=r.people.map((p)=>recRow(p.person,[cap(tk('cs.role.'+p.role,p.role)),t(p.passkeys===1?'cs.rec.acc.pk_one':'cs.rec.acc.pk',{n:String(p.passkeys)}),p.last_sign_in?t('cs.rec.acc.signed_in',{at:recDay(p.last_sign_in)}):t('cs.rec.acc.never_in')].join(' · '),tk('cs.rec.acc.st.'+p.status,p.status)));
  const keys=r.keys.map((k)=>recRow(k.name,[t('cs.rec.acc.can',{s:String(k.scopes).split(/[ ,]+/).filter(Boolean).join(', ')}),k.created_by?t('cs.rec.acc.by',{who:k.created_by}):null,k.expires_at?t('cs.rec.acc.until',{at:recDay(k.expires_at)}):null].filter(Boolean).join(' · '),k.last_used_at?t('cs.rec.acc.used',{at:recDay(k.last_used_at)}):t('cs.rec.acc.unused')));
  const agents=r.agents.map((a)=>recRow(a.name,[t(a.kind==='connector'?'cs.rec.acc.connector':'cs.rec.acc.passport'),t('cs.rec.acc.can',{s:a.can}),t('cs.rec.acc.since',{at:recDay(a.since)})].join(' · '),a.last_used_at?t('cs.rec.acc.used',{at:recDay(a.last_used_at)}):a.kind==='connector'?t('cs.rec.acc.unused'):''));
  const out=el('div','');out.setAttribute('role','status');
  let sign=null;
  if(owner){sign=btn(t('cs.rec.acc.sign'),'primary','scan-face');sign.id='rec-sign';
    sign.onclick=async()=>{sign.disabled=true;out.replaceChildren();
      try{if(!(S.up&&S.up.exp>Date.now()))await stepUp();const s=await api('/v1/access-review/sign-off',{method:'POST',body:{fingerprint:r.fingerprint}});
        out.replaceChildren(note(t('cs.rec.acc.signed',{due:recDay(s.due_at)}),'ok'));await REC_PAGES.access(body)}
      catch(e){if(e instanceof Expired)return;out.replaceChildren(note(e.status===409?t('cs.rec.acc.changed'):e.message,e.status===409?'':'bad'))}finally{sign.disabled=false}}}
  const fp=el('p','fine rec-fp',[t('cs.rec.acc.fp')+' ',el('code','',String(r.fingerprint).slice(0,16)+'…')]);
  const change=el('a','',t('cs.rec.acc.change'));change.href='#/settings?at=people';
  body.replaceChildren(el('section','rec-sec rec-sum',[state,el('div','row2',[sign,change].filter(Boolean)),out,fp]),
    recList(t('cs.rec.acc.people'),people,t('cs.rec.acc.none')),recList(t('cs.rec.acc.keys'),keys,t('cs.rec.acc.no_keys')),recList(t('cs.rec.acc.agents'),agents,t('cs.rec.acc.no_agents')));
};
`;

/** The pages' look: rows on one card, as Connections draws them; the design's tokens only. */
export const RECORDS_CSS = String.raw`
#view nav.rec-tabs { display: flex; gap: 4px; margin: 4px 0 20px; border-bottom: 1px solid var(--border); overflow-x: auto; }
#view nav.rec-tabs a { padding: 10px 14px; border-radius: 12px 12px 0 0; color: var(--muted); text-decoration: none; font-weight: 600; white-space: nowrap; min-height: 44px; box-sizing: border-box; display: inline-flex; align-items: center; }
#view nav.rec-tabs a.on { color: var(--text); border-bottom: 2px solid var(--accent); }
#view .rec-sec { margin: 0 0 26px; }
#view .rec-h { font-size: 19px; margin: 0 0 10px; }
#view .rec-sum { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 18px 20px; }
#view .rec-state { margin: 0 0 12px; font-size: 16px; }
#view .rec-sum .row2 { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
#view .rec-fp code { font-size: 12.5px; }
#view ul.rec-rows { list-style: none; margin: 0; padding: 0; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); }
#view li.rec-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 16px; align-items: center; padding: 14px 18px; }
#view li.rec-row + li.rec-row { border-top: 1px solid var(--border); }
#view .rec-tx { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
#view .rec-tx b { font-weight: 600; overflow-wrap: anywhere; }
#view .rec-sub { color: var(--muted); font-size: 14px; }
#view .rec-said { color: var(--text); font-size: 14px; text-align: right; }
@media (max-width: 760px) { #view li.rec-row { grid-template-columns: 1fr; } #view .rec-said { text-align: left; color: var(--muted); } }
`;
