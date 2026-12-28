// A company's own mark (27 Dec 2026, the owner: "give every pilot a logo instead of such a dull P", and "make better ones").
// Drawn from its name with the pen of the pilot card: a few fine closed lines that weave around one middle, two inks on night
// blue. The same name has the same mark on every device; nothing is uploaded or kept, and no letter stands for it. It
// identifies nobody and proves nothing: the name always stands beside it, and a screen reader is told only the name.

export const COMPANY_MARK_JS = String.raw`
${/* --- A company's own mark, drawn from its name (cloud/src/companyMark.ts) -------------------------------------------------- */""}
const CM_INK=[[95,211,196],[163,176,255],[243,163,198],[255,190,122],[158,226,160],[131,203,242]];
function coMark(name,cls){let h=2166136261;for(const c of String(name||'').trim().toLowerCase())h=Math.imul(h^c.codePointAt(0),16777619)>>>0;h=Math.imul(h^h>>>15,2246822507)>>>0;h=(h^h>>>13)>>>0;
  const pick=(n)=>{const x=h%n;h=Math.floor(h/n);return x},a=pick(6),b=(a+1+pick(5))%6,k=[3,4,5,6,7,8][pick(6)],deep=[2.3,3.1,3.9][pick(3)],twist=[.34,.5,.72,1][pick(4)],turn=pick(12)/12*Math.PI,N=7,g=[];
  for(let j=0;j<N;j++){const u=j/(N-1),mid=9.1+(u-.5)*1.5,p=[];for(let s=0;s<=144;s++){const t=s/144*2*Math.PI,r=mid+deep*Math.cos(k*t+(u-.5)*twist*Math.PI*2);p.push((s?'L':'M')+(16+r*Math.cos(t+turn)).toFixed(2)+' '+(16+r*Math.sin(t+turn)).toFixed(2))}
    g.push(sv('path',{d:p.join('')+'Z',fill:'none',stroke:'rgb('+CM_INK[a].map((v,c)=>Math.round(v+(CM_INK[b][c]-v)*u)).join()+')','stroke-width':.75,'stroke-linejoin':'round'}))}
  return sv('svg',{viewBox:'0 0 32 32',class:'cmark'+(cls?' '+cls:''),'aria-hidden':'true',focusable:'false'},[sv('rect',{width:32,height:32,rx:8.5,fill:'#0f2233'}),...g])}
`;
