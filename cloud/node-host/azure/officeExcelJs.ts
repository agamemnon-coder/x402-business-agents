// The part of the pane's script that works in a sheet (./officePaneJs.ts holds the rest and its helpers): reads the sheet that is open as it is
// shown, and writes only on a press, only in cells that were empty, and only what it can take away again.
//
// asText: Excel takes a text that begins with = + - or @ for a formula. A leading apostrophe is Excel's own sign for "this is text", and the cells
// are set to text before anything is put in them, so a supplier's words stay words.
//   https://learn.microsoft.com/en-us/javascript/api/excel/excel.range (values: a text that begins with one of these is read as a formula)
export const EXCEL_CSS = `.leaf{margin:22px 0 4px}.leaf .of-pi{min-height:0;padding-bottom:5cqi}.leaf dl{display:grid;gap:0;border-top:1.5px solid #0b1c2c}.leaf dl div{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:2px 14px;padding:9px 0;border-bottom:1px solid #d5dde2;font-size:15.5px;line-height:1.35}.leaf dt{font-weight:680;color:#0b1c2c}.leaf dd{font-weight:600;margin-left:auto}.leaf .of-mk{margin:0}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));gap:10px;margin-top:22px}.tiles .of-tile{min-height:132px;gap:16px;padding:16px 18px 18px}.tiles .of-tile .of-ti{width:40px;height:40px}
.leaf .of-pi>dl:first-child{border-top:0;margin-top:8px}.fx{font:600 15px/1.5 ui-monospace,Consolas,monospace;letter-spacing:-.02em;overflow-wrap:anywhere}.res .say{margin-top:3px;color:var(--soft);font-size:16px;line-height:1.4}.letter{white-space:pre-wrap;overflow-wrap:anywhere;padding:14px 16px;border-radius:12px;background:var(--sheet);box-shadow:inset 0 0 0 2px var(--line);font-size:16px;line-height:1.5;user-select:text}`;

export const EXCEL_JS = String.raw`
${/* --- Excel --------------------------------------------------------------------------------------------------------- */""}
const X=window.Excel,TABLE='PurserOpen',TONE={well:['#D6EBE9','#0B1C2C'],stop:['#FFD3C6','#9C2505'],look:['#E8EAEC','#0B1C2C']};
const asText=(s)=>"'"+String(s==null?'':s).replace(/[\p{Cc}\u2028\u2029]/gu,' ').slice(0,300);
const serial=(d)=>Math.round((Date.parse(d+'T00:00:00Z')-Date.UTC(1899,11,30))/864e5);
const noX=(e)=>{going=false;const k=e&&e.say||'x_no';page(w(k+'_h'),w(k),[quiet(w('x_back'),start)],{focus:true})};
const say_=(k)=>Object.assign(new Error(k),{say:k});
const working=()=>{show([PL.h(w('x_reading')),el('div','sheet',PL.blank({icon:'clock',label:'Excel'}))],{busy:true,focus:true})};
async function lay(){if(going)return;going=true;working();
  try{const u=await X.run(async(c)=>{const s=c.workbook.worksheets.getActiveWorksheet(),r=s.getUsedRangeOrNullObject(true);s.load('id');r.load('text,rowIndex,columnIndex,rowCount,columnCount');await c.sync();
      if(r.isNullObject)throw say_('x_empty');return {sheet:s.id,rows:r.text.slice(0,1000).map((x)=>x.slice(0,40).map((v)=>String(v).slice(0,1000))),top:r.rowIndex,col:r.columnIndex+r.columnCount}});
    if(u.rows.some((r)=>r.some((v)=>/^#{2,}$/.test(v))))throw say_('x_narrow');
    const d=await ask('statement',{rows:u.rows},60000);going=false;if(closed(d))return shut(d);if(typeof d.head!=='string')return page(w('shut_h'),d.say||w('away'),[quiet(w('x_back'),start)],{focus:true});
    compared(d,u,null)}catch(e){noX(e)}}
function compared(d,u,put){const row=(x)=>{const kids=[el('p','r',[el('span','',x.no),x.amount?el('b','',x.amount):'']),x.note?el('p','w',x.note):null];return el('li','',x.url?to(el('a','',kids),x.url):kids)};
  const act=d.marks.length?put?quiet(w('x_gone'),()=>unmark(d,u,put)):press(w('x_put'),()=>mark(d,u)):null;
  ${/* The list as it lies beside the books: each line with what it came to. */""}
  const leaf=()=>{const M=d.marks.slice(0,14),n=d.marks.length-M.length,mk=(m)=>{const e=el('span','of-mk'+(m.tone==='stop'?' red':m.tone==='look'?' grey':''),m.say);return e};return el('div','leaf',el('article','of-pp',el('div','of-pi',[el('header','',el('b','',d.supplier)),el('dl','',M.map((m)=>el('div','',[el('dt','',m.no),el('dd','',mk(m))]))),n>0?el('p','of-pn',w('x_rest',{n})):null])))};
  tell(d.head);
  show([el('div','act',[act,act&&!put?el('p','drop',w('x_put_p')):null,quiet(w('x_back'),start)].filter(Boolean)),put?el('p','note',w('x_put_h')):null,d.marks.length?leaf():null,...d.lists.map((l)=>el('section','res',[el('h2','',l.title),el('p','say',l.say),el('ul','',l.rows.map(row))])),...d.notes.map((n)=>el('p','note',n)),
    d.draft?el('div','res',el('details','',[el('summary','',[el('span','',d.draft.title)]),el('p','say',d.draft.say),(()=>{const p=el('p','letter',d.draft.subject+'\n\n'+d.draft.body);p.lang=d.draft.lang;p.tabIndex=0;return p})()])):null],{focus:true,ink:[PL.h(d.head),d.say?PL.p(d.say):null]})}
${/* One column, right of what the sheet holds: it is looked at first, and written only where it is empty. */""}
async function mark(d,u){if(going)return;going=true;try{const put=await X.run(async(c)=>{const s=c.workbook.worksheets.getItem(u.sheet),first=Math.max(0,Math.min(...d.marks.map((m)=>m.row))-1),all=s.getRangeByIndexes(u.top,u.col,u.rows.length,1);all.load('values');all.format.load('columnWidth');await c.sync();
      if(all.values.some((r)=>r[0]!==''))throw say_('x_full');
      const cells=[...(first<Math.min(...d.marks.map((m)=>m.row))?[{row:first,say:'Purser',tone:null}]:[]),...d.marks];
      for(const m of cells){const r=s.getRangeByIndexes(u.top+m.row,u.col,1,1);r.numberFormat=[['@']];r.values=[[asText(m.say)]];const t=TONE[m.tone];if(t){r.format.fill.color=t[0];r.format.font.color=t[1]}else r.format.font.bold=true}
      all.format.autofitColumns();await c.sync();return {rows:cells.map((m)=>[m.row,m.say]),width:all.format.columnWidth}});going=false;compared(d,u,put)}catch(e){noX(e)}}
${/* Only cells that still hold what was put there. */""}
async function unmark(d,u,put){if(going)return;going=true;try{await X.run(async(c)=>{const s=c.workbook.worksheets.getItem(u.sheet),R=put.rows.map(([row,say])=>{const r=s.getRangeByIndexes(u.top+row,u.col,1,1);r.load('values');return {r,say}}),all=s.getRangeByIndexes(u.top,u.col,u.rows.length,1);await c.sync();for(const x of R)if(x.r.values[0][0]===x.say)x.r.clear();all.format.columnWidth=put.width;await c.sync()});going=false;compared(d,u,null)}catch(e){noX(e)}}
${/* What is open, as a table of Excel's own. One that is there is brought up to date where it stands; a new one goes where the person's cell is, and only on empty cells. */""}
async function putOpen(){if(going)return;going=true;working();
  try{const d=await ask('open',null,60000);if(closed(d))return shut(d);if(!Array.isArray(d.rows)){going=false;return page(w('shut_h'),d.say||w('away'),[quiet(w('x_back'),start)],{focus:true})}
    const W0=d.head.length,rows=d.rows.length?d.rows:[d.head.map((_h,i)=>({text:i?'':w('x_there0')}))],n=rows.length,val=(x)=>x.sum!==undefined?x.sum:x.day?serial(x.day):asText(x.text),fmt=(x)=>x.sum!==undefined?'#,##0.00':x.day?'d mmm yyyy':'@';
    const at=await X.run(async(c)=>{let t=c.workbook.tables.getItemOrNullObject(TABLE);t.load('name');await c.sync();
      if(t.isNullObject){const cell=c.workbook.getActiveCell(),all=cell.getResizedRange(n,W0-1);all.load('values,address');await c.sync();if(all.values.some((r)=>r.some((v)=>v!=='')))throw say_('x_full');
        const head=cell.getResizedRange(0,W0-1);head.numberFormat=[d.head.map(()=>'@')];head.values=[d.head.map(asText)];t=c.workbook.tables.add(all,true);t.name=TABLE;t.style='TableStyleLight1'}
      else{const b=t.getDataBodyRange();b.load('rowCount,columnCount');await c.sync();if(b.columnCount!==W0)throw say_('x_full');if(b.rowCount<n)t.rows.add(null,Array.from({length:n-b.rowCount},()=>d.head.map(()=>'')));else if(b.rowCount>n)b.getRow(n).getResizedRange(b.rowCount-n-1,0).delete('Up');await c.sync()}
      const body=t.getDataBodyRange();body.numberFormat=rows.map((r)=>r.map(fmt));body.values=rows.map((r)=>r.map(val));rows.forEach((r,i)=>r.forEach((x,k)=>{if(x.url&&x.url.startsWith(ORIGIN+'/'))body.getCell(i,k).hyperlink={address:x.url,textToDisplay:x.text}}));
      const whole=t.getRange();whole.load('address');whole.format.autofitColumns();await c.sync();return whole.address});
    going=false;const m=d.rows.length;tell(n1('x_there1','x_there',m));
    show([el('div','act',[press(w('x_refresh'),putOpen),quiet(w('x_back'),start)]),el('p','note',d.note),d.more?el('p','note',d.more):null],{focus:true,ink:[PL.h(m?n1('x_there1','x_there',m):w('x_there0')),m?PL.p(w('x_there_p',{at:String(at).split('!').pop().split(':')[0]})):null]})}catch(e){noX(e)}}
${/* Purser's own functions, set where the person's cell is, and only on empty cells (./officeCellsJs.ts). The last line is Excel's own sum: it goes on counting where Purser is not there to. */""}
const FN=['=PURSER.DUE("EUR")','=PURSER.DUE("EUR",TODAY()+7)','=PURSER.STOPPED("EUR")','=PURSER.PAID(,"EUR")','=PURSER.VAT()','=PURSER.ASOF()'],ALL=['=PURSER.OPEN()','=PURSER.INVOICE("AP-0012")','=PURSER.PAID(2026)','=PURSER.VAT("2026Q4","balance")'];
${/* The same six for the pane, which shows what the cells show. */""}
const WATCH=[['DUE',()=>['EUR']],['DUE',()=>['EUR',new Date(Date.now()+7*864e5).toLocaleDateString('sv-SE')]],['STOPPED',()=>['EUR']],['PAID',()=>[undefined,'EUR']],['VAT',()=>[]],['ASOF',()=>[]]];
const letters26=(n)=>{let s='';for(n++;n>0;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s};
async function putCells(){if(going)return;going=true;
  if(!has('CustomFunctionsRuntime','1.1')){going=false;return page(w('x_f_no_h'),w('x_f_no'),[quiet(w('x_back'),start)],{focus:true})}working();const L=w('x_f_rows').split('|'),n=FN.length;
  try{await X.run(async(c)=>{const cell=c.workbook.getActiveCell(),all=cell.getResizedRange(n,1);all.load('values,rowIndex,columnIndex');await c.sync();if(all.values.some((r)=>r.some((v)=>v!=='')))throw say_('x_full');
      const names=cell.getResizedRange(n,0),right=cell.getOffsetRange(0,1).getResizedRange(n,0),ref=letters26(all.columnIndex+1)+(all.rowIndex+n);
      names.numberFormat=[...L,''].map(()=>['@']);names.values=[...L,'Purser'].map((x)=>[asText(x)]);
      right.formulas=[...FN,'=IF(ISNUMBER('+ref+'),IF(NOW()-'+ref+'>1/24,"'+w('x_f_was')+'","'+w('x_f_now')+'"),"'+w('x_f_was')+'")'].map((x)=>[x]);all.format.autofitColumns();await c.sync()});
    going=false;tell(w('x_f_h'));
    show([el('div','act',quiet(w('x_back'),start)),el('div','leaf',el('article','of-pp',el('div','of-pi',el('dl','',WATCH.map(([f,a],i)=>{const v=el('dd','','…'),C=window.PurserCells,off=C.watch(f,a(),(x)=>{if(v.textContent!=='…'&&!v.isConnected)return off();v.textContent=C.text(x,f==='ASOF')});return el('div','',[el('dt','',L[i]),v])}))))),el('p','note',w('x_f_old')),el('section','res',[el('h2','',w('x_f_more')),el('ul','',[...FN,...ALL].map((f)=>el('li','',el('p','fx',f))))])],{focus:true,ink:[PL.h(w('x_f_h')),PL.p(w('x_f_say'))]})}catch(e){noX(e)}}
if(X)extra=()=>{const a=PL.tile({icon:'file-check',title:w('x_st'),words:w('x_st_p'),tag:'button'}),b=PL.tile({icon:'layout-dashboard',title:w('x_open'),words:w('x_open_p'),tag:'button'}),f=window.PurserCells?PL.tile({icon:'receipt',title:w('x_f'),words:w('x_f_p'),tag:'button'}):null;a.addEventListener('click',lay);b.addEventListener('click',putOpen);if(f)f.addEventListener('click',putCells);
  X.run(async(c)=>{const t=c.workbook.tables.getItemOrNullObject(TABLE);t.load('name');await c.sync();if(!t.isNullObject)b.querySelector('div span').textContent=w('x_again')}).catch(()=>{});return el('div','tiles',[f,b,a].filter(Boolean))};
`;
