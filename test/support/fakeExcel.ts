// A sheet as far as Purser's pane works in one (cloud/node-host/azure/officeExcelJs.ts), as a script beside ./fakeOffice.ts: cells with a value,
// a format, a colour and a link, tables, and Excel's two habits that matter: a property can be read only after load() and sync(), and a text that
// begins with = + - or @ becomes a formula unless an apostrophe stands before it. window.grid() gives what stands in the sheet.
import { inScript } from "./inScript.js";

export interface CellThere { v: string | number; formula?: true; format?: string; fill?: string; link?: string }
/** `rows`: what the sheet shows; `at`: where the person's cell is, from 0. */
export const excelOf = (o: { rows: string[][]; at?: [row: number, column: number] }): string => `
const G=new Map(),W=new Map(),T=[],K=(r,c)=>r+','+c;${inScript(o.rows)}.forEach((r,i)=>r.forEach((v,k)=>{if(v!=='')G.set(K(i,k),{v})}));window.cellAt=${inScript(o.at ?? [0, 0])};
window.grid=()=>{const out={};for(const [k,x] of G)out[k]=x;return out};window.touched=[];
const col=(n)=>{let s='';for(n++;n>0;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s};
const store=(r,c,v)=>{window.touched.push(K(r,c));const was=G.get(K(r,c))||{};if(v===''){G.set(K(r,c),{...was,v});return}if(typeof v==='string'&&v[0]==="'"){const {formula,...x}=was;G.set(K(r,c),{...x,v:v.slice(1)})}else if(typeof v==='string'&&/^[=+@-]/.test(v))G.set(K(r,c),{...was,v,formula:true});else G.set(K(r,c),{...was,v})};
const lazy=(o,read)=>{let asked=[];const got={};o.load=(p)=>{asked.push(...String(p).split(','));c0.wait.push(()=>{for(const k of asked)got[k]=read(k);asked=[]})};for(const k of ['values','text','formulas','rowIndex','columnIndex','rowCount','columnCount','address','isNullObject','name','id','columnWidth'])if(!Object.getOwnPropertyDescriptor(o,k))Object.defineProperty(o,k,{configurable:true,get(){if(k==='isNullObject')return !!o.none;if(!(k in got))throw new Error('PropertyNotLoaded: '+k);return got[k]},set(v){o.set(k,v)}});return o};
let c0=null;
const range=(r,c,h,w,none)=>{const all=(f)=>Array.from({length:h},(_x,i)=>Array.from({length:w},(_y,k)=>f(r+i,c+k))),fmt=lazy({set:(k,v)=>{if(k==='columnWidth')W.set(c,v)},autofitColumns:()=>W.set(c,99)},()=>W.get(c)??64);
  Object.defineProperty(fmt,'fill',{value:{set color(v){all((i,k)=>G.set(K(i,k),{...(G.get(K(i,k))||{v:''}),fill:v}))}}});Object.defineProperty(fmt,'font',{value:{set color(v){},set bold(v){}}});
  const o={none,format:fmt,set:(k,v)=>{if(k==='values'){if(v.length!==h||v.some((x)=>x.length!==w))throw new Error('InvalidArgument: values');v.forEach((x,i)=>x.forEach((y,j)=>store(r+i,c+j,y)))}else if(k==='formulas'){if(v.length!==h)throw new Error('InvalidArgument: formulas');v.forEach((x,i)=>x.forEach((y,j)=>store(r+i,c+j,y)))}else throw new Error('no '+k)},getOffsetRange:(i,k)=>range(r+i,c+k,h,w),getCell:(i,k)=>range(r+i,c+k,1,1),getRow:(i)=>range(r+i,c,1,w),getResizedRange:(a,b)=>range(r,c,h+a,w+b),clear:()=>all((i,k)=>G.delete(K(i,k))),
    delete:()=>{all((i,k)=>G.delete(K(i,k)));for(const t of T)if(r>t.r&&r<t.r+t.h)t.h-=h}};
  Object.defineProperty(o,'numberFormat',{set(v){v.forEach((x,i)=>x.forEach((y,j)=>G.set(K(r+i,c+j),{...(G.get(K(r+i,c+j))||{v:''}),format:y})))}});Object.defineProperty(o,'hyperlink',{set(v){G.set(K(r,c),{...G.get(K(r,c)),v:v.textToDisplay,link:v.address})}});
  return lazy(o,(k)=>k==='values'||k==='text'?all((i,j)=>{const x=G.get(K(i,j));return x?k==='text'?String(x.v):x.v:''}):({rowIndex:r,columnIndex:c,rowCount:h,columnCount:w,address:'Blad1!'+col(c)+(r+1)+':'+col(c+w-1)+(r+h)})[k])};
const used=()=>{const at=[...G].filter(([,x])=>x.v!=='').map(([k])=>k.split(',').map(Number));if(!at.length)return range(0,0,1,1,true);const r=at.map((x)=>x[0]),c=at.map((x)=>x[1]),a=Math.min(...r),b=Math.min(...c);return range(a,b,Math.max(...r)-a+1,Math.max(...c)-b+1)};
const sheet=lazy({getUsedRangeOrNullObject:used,getRangeByIndexes:(r,c,h,w)=>range(r,c,h,w)},()=>'S1');
const table=(t)=>{const o={none:!t,getDataBodyRange:()=>range(t.r+1,t.c,t.h-1,t.w),getRange:()=>range(t.r,t.c,t.h,t.w),rows:{add:(_i,v)=>{t.h+=v.length}},set:()=>{}};if(t)Object.defineProperty(o,'name',{get:()=>t.name,set:(v)=>{t.name=v}});return lazy(o,()=>t&&t.name)};
window.Excel={run:async(f)=>{const c={wait:[],sync:async()=>{const w=c.wait;c.wait=[];w.forEach((x)=>x())},workbook:{worksheets:{getActiveWorksheet:()=>sheet,getItem:()=>sheet},getActiveCell:()=>range(window.cellAt[0],window.cellAt[1],1,1),
  tables:{getItemOrNullObject:(n)=>table(T.find((t)=>t.name===n)),add:(r)=>{const t={};r.load('rowIndex,columnIndex,rowCount,columnCount');c.wait.splice(0).forEach((x)=>x());Object.assign(t,{r:r.rowIndex,c:r.columnIndex,h:r.rowCount,w:r.columnCount});T.push(t);return table(t)}}}};c0=c;return f(c)}};`;
