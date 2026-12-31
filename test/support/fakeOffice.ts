// Outlook, Word, Excel and PowerPoint as far as Purser's pane asks anything of them (cloud/node-host/azure/officePaneJs.ts), as a script that stands in
// for Microsoft's office.js in a browser check: what it would ask besides is not there, and shows as an error. Shaped like Microsoft's
// pages (read 31 December 2026). It writes down what it was asked (window.asked) and which pages were opened (window.opened).
import { inScript } from "./inScript.js";

export type Host = "Outlook" | "Word" | "Excel" | "PowerPoint";
export interface Attached { id: string; name: string; size?: number; attachmentType?: string; isInline?: boolean; contentType?: string; file?: Buffer }
export interface MailThere { id: string; subject: string; atts: Attached[]; headers?: string }
export interface Program {
  host: Host; token: string; lang: string; dark: boolean; web?: boolean;
  /** Outlook: the open mail's attachments and what its server wrote; and the mails that are picked, for a package that may read them. */
  atts?: Attached[]; headers?: string; picked?: MailThere[];
  /** The others: the document that is open; without `pdf` it gives none, as Word does in a browser. */
  doc?: { url: string; pdf: Buffer | null };
  /** More of the program, set on window by a script of the check's own. */
  extra?: string;
}
const att = (a: Attached) => ({ attachmentType: "file", isInline: false, contentType: "application/octet-stream", size: a.file?.length ?? 40_000, ...a, file: a.file?.toString("base64") ?? null });

/** Slides as far as the pane makes one: what it put on it stands in window.slides, a list of shapes for each slide. */
const SLIDES = `window.slides=[['a slide that was there']];window.PowerPoint={run:async(f)=>{const shape=(s,x)=>{s.push(x);return {fill:{setSolidColor:(v)=>{x.color=v}},lineFormat:{},textFrame:{textRange:{font:{}}}}},S=window.slides;return f({sync:async()=>{},presentation:{pageSetup:{load:()=>{},slideWidth:960,slideHeight:540},slides:{add:()=>S.push([{text:'Click to add title'}]),getCount:()=>({value:S.length}),getItemAt:(i)=>({shapes:{load:()=>{},get items(){return S[i].map((x)=>({delete:()=>{S[i]=S[i].filter((y)=>y!==x)}}))},addGeometricShape:(_t,at)=>shape(S[i],{...at}),addTextBox:(text,at)=>shape(S[i],{text,...at})}})}}})}};`;

export const standIn = (o: Program): string => `(()=>{const P=${inScript({ host: o.host, token: o.token, atts: (o.atts ?? []).map(att), headers: o.headers ?? "", picked: o.picked?.map((m) => ({ ...m, atts: m.atts.map(att) })) ?? null, url: o.doc?.url ?? "", pdf: o.doc?.pdf?.toString("base64") ?? null })};
const asked=window.asked=[];window.opened=[];const done=(f,value)=>setTimeout(()=>f({status:'succeeded',value}),8),no=(f)=>setTimeout(()=>f({status:'failed',error:{code:5001}}),8),bytes=(s)=>Uint8Array.from(atob(s),(c)=>c.charCodeAt(0));
const mail=(atts,headers,who)=>({attachments:atts.map(({file,...a})=>a),getAttachmentContentAsync:(id,f)=>{asked.push(who+id);const a=atts.find((x)=>x.id===id);a&&a.file?done(f,{format:'base64',content:a.file}):no(f)},getAllInternetHeadersAsync:(f)=>{asked.push(who+'headers');done(f,headers||'')}});
let loaded=null;const on={};
window.OfficeRuntime={auth:{getAccessToken:async()=>{if(!P.token)throw {code:13001};return P.token}}};
window.dropped=(files)=>on.dragAndDropEvent({type:'dragAndDropEvent',dragAndDropEventData:{type:'drop',dataTransfer:{files:files.map((x)=>({name:x.name,type:'',fileContent:new Blob([bytes(x.base64)])}))}}});
window.Office={EventType:{DragAndDropEvent:'dragAndDropEvent',ItemChanged:'olkItemSelectedChanged',SelectedItemsChanged:'olkSelectedItemsChanged'},onReady:async()=>({host:P.host,platform:'${o.web ? "OfficeOnline" : "PC"}'}),context:{platform:'${o.web ? "OfficeOnline" : "PC"}',displayLanguage:${inScript(o.lang)},officeTheme:{bodyBackgroundColor:'${o.dark ? "#292929" : "#FFFFFF"}'},requirements:{isSetSupported:(s,v)=>!(s==='Mailbox'&&v==='1.15'&&!P.picked)},ui:{openBrowserWindow:(u)=>window.opened.push(u)},
...(P.host==='Outlook'?{mailbox:{item:mail(P.atts,P.headers,''),addHandlerAsync:(t,f,then)=>{on[t]=f;done(then)},getSelectedItemsAsync:(f)=>P.picked?done(f,P.picked.map((m)=>({itemId:m.id,subject:m.subject,hasAttachment:m.atts.length>0}))):no(f),
  loadItemByIdAsync:(id,f)=>{asked.push('load '+id);if(loaded){asked.push('still loaded');return no(f)}const m=P.picked.find((x)=>x.id===id);loaded=id;done(f,{...mail(m.atts,m.headers,id+' '),unloadAsync:(g)=>{loaded=null;done(g)}})}}}
:{document:{url:P.url,getFileAsync:(type,opt,f)=>{asked.push('file '+type);if(type!=='pdf'||!P.pdf)return no(f);const all=bytes(P.pdf),n=Math.min(opt.sliceSize,900),count=Math.ceil(all.length/n);done(f,{size:all.length,sliceCount:count,getSliceAsync:(i,g)=>done(g,{index:i,data:[...all.subarray(i*n,(i+1)*n)]}),closeAsync:(g)=>{asked.push('closed');done(g)}})},setSelectedDataAsync:(t,_o,f)=>{asked.push('put');window.typed=t;done(f)}}})}};
${o.host === "PowerPoint" ? SLIDES : ""}
${o.extra ?? ""}
})();`;
