// A long list of rows, drawn as it is looked at (docs/portal-speed.md): the first ones at once, the rest in small pieces
// between the person's own clicks and keys, so a list of a thousand never holds the page. Every row does come into the page,
// so the browser's own search, the Tab key and a screen reader find all of them; one far from sight costs no layout and no
// paint until it is near (content-visibility). Until the last row is in, the list says it is busy and keeps the height the
// rest will need, so the scroll bar does not jump.
//
// Plain JavaScript in one string: the console's script carries it with ./invoiceList.ts.

/** Rows drawn at once, and how long one later piece may take. */
export const ROWS_AT_ONCE = 60, ROWS_PIECE_MS = 8;

export const LONG_ROWS_JS = String.raw`
function longRows(list,items,row){
  const first=__AT_ONCE__,piece=__PIECE_MS__,turn=(list.rowsTurn||0)+1;list.rowsTurn=turn;list.removeAttribute('aria-busy');
  for(const i of items.slice(0,first))list.append(row(i));
  if(items.length<=first)return;
  // The height of one row as it stands, for those not drawn yet and those out of sight.
  const one=list.lastElementChild.getBoundingClientRect().height||64,rest=document.createElement('div');let at=first;
  const keep=()=>{rest.style.height=one*(items.length-at)+'px'};rest.setAttribute('aria-hidden','true');list.setAttribute('aria-busy','true');keep();list.append(rest);
  const more=()=>{if(list.rowsTurn!==turn||rest.parentNode!==list)return;
    const end=performance.now()+piece,add=[];do{const r=row(items[at++]);r.style.contentVisibility='auto';r.style.containIntrinsicSize='auto '+one+'px';add.push(r)}while(at<items.length&&performance.now()<end);
    rest.before(...add);
    if(at<items.length){keep();later()}else{rest.remove();list.removeAttribute('aria-busy')}};
  const later=()=>{if(typeof requestIdleCallback==='function'&&document.visibilityState==='visible')requestIdleCallback(more,{timeout:120});else setTimeout(more,16)};
  later()}
`.replace("__AT_ONCE__", String(ROWS_AT_ONCE)).replace("__PIECE_MS__", String(ROWS_PIECE_MS));
