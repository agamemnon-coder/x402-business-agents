// Purser Cloud's tables, one way (13 Dec 2026, Max: "look critically at every tab and make it enterprise"): every
// table.table on a page gets the same finish, whichever view drew it and whenever it lands (many tables arrive after
// the page, from a later answer):
//   - a column whose cells read as amounts or figures is right-aligned in tabular numbers;
//   - a column header is a button that sorts the rows by that column (numbers as numbers, dates as dates, the rest as
//     words in the page's language), once ascending, again descending, with aria-sort said to a screen reader;
//   - a table with a row that spans columns (a detail row, a total) is aligned but never sorted.
// gtable() builds the registry tables of the Agents and Passports pages with the same look and explicit sort keys.
// Nothing here reads or sends data; every value stays text. The script goes into the console at __UI__
// (cloud/src/console.ts) and uses its el, ic, view and NL.

export const TABLE_JS = String.raw`
${/* --- One finish for every table (cloud/src/consoleTable.ts) ------------------------------------------------------------ */""}
const GT_AMT=/^[−-]?\s*(?:[A-Z]{3}|€|\$|£)?\s*[−-]?\d[\d.,\u00a0\u202f ]*%?$/;
${/* A cell's figure: "EUR 1,234.56", "€ 1.234,56", "−12", "40%": the last separator followed by one or two digits is the */""}
${/* decimal one, in either language's format. */""}
function gtNum(s){const x=String(s).replace(/[\u00a0\u202f ]/g,'').replace(/^[^\d−-]*/,'');const neg=/^[−-]/.test(x)||/^[−-]/.test(String(s).trim());
  const d=x.replace(/[^\d.,]/g,'');const m=/[.,](\d{1,2})$/.exec(d);const n=m?Number(d.slice(0,-m[0].length).replace(/[.,]/g,'')+'.'+m[1]):Number(d.replace(/[.,]/g,''));
  return Number.isFinite(n)?(neg?-n:n):null}
function gtKey(td){if(td.dataset&&td.dataset.sort!==undefined){const v=td.dataset.sort;const n=Number(v);return v!==''&&Number.isFinite(n)?n:v}
  const s=(td.textContent||'').trim();if(!s)return null;if(GT_AMT.test(s))return gtNum(s);
  if(/^\d{4}-\d{2}-\d{2}/.test(s)){const d=Date.parse(s);if(Number.isFinite(d))return d}return s.toLowerCase()}
function gtCmp(a,b){if(a===null&&b===null)return 0;if(a===null)return 1;if(b===null)return -1;
  if(typeof a==='number'&&typeof b==='number')return a-b;return String(a).localeCompare(String(b),NL?'nl':'en',{numeric:true})}
function gtSortable(table,th,i,keyOf){
  if(th.querySelector('button.gt-s')||!(th.textContent||'').trim())return;
  const b=el('button','gt-s',[...th.childNodes,el('span','gt-a',ic('chevron-down'))]);b.type='button';th.replaceChildren(b);th.setAttribute('aria-sort','none');
  b.onclick=()=>{const tb=table.tBodies[0];if(!tb)return;const dir=th.getAttribute('aria-sort')==='ascending'?-1:1;
    for(const o of table.tHead.rows[0].cells)if(o!==th)o.setAttribute('aria-sort','none');th.setAttribute('aria-sort',dir===1?'ascending':'descending');
    const rows=[...tb.rows];rows.sort((x,y)=>dir*gtCmp(keyOf(x,i),keyOf(y,i)));tb.append(...rows)}}
function gtEnhance(root){
  for(const table of (root||document).querySelectorAll('table.table:not([data-gt])')){
    const head=table.tHead&&table.tHead.rows[0],tb=table.tBodies[0];if(!head||!tb||!tb.rows.length)continue;
    table.dataset.gt='1';
    const spans=[...head.cells].some((c)=>c.colSpan>1)||[...tb.rows].some((r)=>[...r.cells].some((c)=>c.colSpan>1));
    [...head.cells].forEach((th,i)=>{
      const cells=[...tb.rows].map((r)=>r.cells[i]).filter(Boolean),filled=cells.filter((c)=>(c.textContent||'').trim()&&!c.querySelector('button,select,input'));
      if(filled.length&&filled.filter((c)=>GT_AMT.test((c.textContent||'').trim())).length/filled.length>=.6){th.classList.add('r');for(const c of cells)c.classList.add('r')}
      if(!spans&&tb.rows.length>1&&filled.length)gtSortable(table,th,i,(r,k)=>r.cells[k]?gtKey(r.cells[k]):null)})}}
{const v=document.getElementById('view');if(v&&window.MutationObserver){let q=false;new MutationObserver(()=>{if(q)return;q=true;requestAnimationFrame(()=>{q=false;gtEnhance(v)})}).observe(v,{childList:true,subtree:true})}}
${/* A registry table: columns [{h, cls, sort}] (sort: false leaves a column unsorted) and rows [{cells, keys, cls, id}], */""}
${/* each cell text or a node, each key the value its column sorts by. Drawn as the console's table.table. */""}
function gtable(cols,rows,cls){
  const t=el('table','table gt'+(cls?' '+cls:''),[el('thead','',el('tr','',cols.map((c)=>el('th',c.cls||'',c.h))))]);t.dataset.gt='1';
  const tb=el('tbody','');for(const r of rows){const tr=el('tr',r.cls||'',r.cells.map((c,i)=>el('td',cols[i].cls||'',c)));if(r.id)tr.id=r.id;tr._keys=r.keys||[];tb.append(tr)}t.append(tb);
  if(rows.length>1)[...t.tHead.rows[0].cells].forEach((th,i)=>{if(cols[i].sort!==false)gtSortable(t,th,i,(tr,k)=>tr._keys[k]===undefined?gtKey(tr.cells[k]):tr._keys[k])});
  return el('div','gt-wrap',t)}
`;

export const TABLE_CSS = `
${/* One finish for every table (cloud/src/consoleTable.ts). */ ""}
.table th button.gt-s { appearance: none; border: 0; background: none; padding: 0; margin: 0; font: inherit; color: inherit; letter-spacing: inherit; text-transform: inherit; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }
.table th.r button.gt-s { flex-direction: row-reverse; }
.table th button.gt-s:hover, .table th button.gt-s:focus-visible { color: var(--text); }
.table th .gt-a { display: inline-grid; opacity: 0; transition: opacity .15s ease, transform .15s ease; } .table th .gt-a svg { width: 12px; height: 12px; }
.table th[aria-sort="ascending"] .gt-a, .table th[aria-sort="descending"] .gt-a, .table th button.gt-s:hover .gt-a { opacity: .9; }
.table th[aria-sort="ascending"] .gt-a { transform: rotate(180deg); }
.table td.r { font-variant-numeric: tabular-nums; }
.gt-wrap { overflow-x: auto; margin: 0 calc(-1 * var(--cl-pad, 20px)); padding: 0 var(--cl-pad, 20px); }
.table.gt { width: 100%; border-collapse: collapse; }
.table.gt td { vertical-align: middle; }
.table.gt th, .table.gt td { white-space: nowrap; overflow-wrap: normal; } .table.gt td .gt-wrapc { white-space: normal; min-width: 220px; display: block; }
.table.gt tbody tr { transition: background-color .15s ease; }
.table.gt tbody tr.go { cursor: pointer; } .table.gt tbody tr.go:hover { background: color-mix(in srgb, var(--accent) 6%, transparent); }
.table.gt .mono, .table.gt code { font-family: var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 12px; }
.table.gt .sub { display: block; font-size: 12px; color: var(--faint, var(--muted)); }
@media (prefers-reduced-motion: reduce) { .table th .gt-a, .table.gt tbody tr { transition: none; } }
`;
