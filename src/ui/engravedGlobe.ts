/**
 * The engraved globe (21 Dec 2026, the owner: "a globe with connection points, animated, clean in 4K"): a banknote's
 * engraving of the world, with a line from Amsterdam to every country Purser has a payment rule for. The countries and
 * how each is paid come from the money path's own table (src/payouts/routes.ts payoutCountries), never from a list here:
 * this file only knows where a country is and what it is called (test/engraved-globe.test.ts: neither side has one the
 * other lacks). It shows rules in the code; so far only test money was paid, and the section says so.
 *
 * One WebGL2 pass a frame, no library. The land is Natural Earth 1:50m (public domain), read at build from
 * scripts/security-visuals/land-mask.json and served as a file of its own, fetched when the section comes near.
 */
import { payoutCountries, type PayoutCountry } from "../payouts/routes.js";
import { versioned } from "./assetVersions.js";
import { FRAME_JUDGE_JS } from "./frameJudge.js";

/** Where each country's point stands (longitude, latitude: a large city or the capital) and its English name. */
const AT: Readonly<Record<string, readonly [name: string, lon: number, lat: number]>> = {
  NL: ["Netherlands", 4.9, 52.4], US: ["United States", -74, 40.7], CN: ["China", 121.5, 31.2], TR: ["Türkiye", 29, 41],
  GB: ["United Kingdom", -0.1, 51.5], DE: ["Germany", 13.4, 52.5], ES: ["Spain", -3.7, 40.4], SE: ["Sweden", 18.1, 59.3],
  IT: ["Italy", 12.5, 41.9], IS: ["Iceland", -21.9, 64.1], GR: ["Greece", 23.7, 38], PT: ["Portugal", -9.1, 38.7],
  PL: ["Poland", 21, 52.2], CY: ["Cyprus", 33.4, 35.2], FR: ["France", 2.35, 48.9], FI: ["Finland", 24.9, 60.2],
  RO: ["Romania", 26.1, 44.4], IE: ["Ireland", -6.3, 53.3], NO: ["Norway", 10.8, 59.9], AT: ["Austria", 16.4, 48.2],
  BE: ["Belgium", 4.4, 50.8], BG: ["Bulgaria", 23.3, 42.7], CH: ["Switzerland", 8.5, 47.4], CZ: ["Czechia", 14.4, 50.1],
  DK: ["Denmark", 12.6, 55.7], EE: ["Estonia", 24.8, 59.4], HR: ["Croatia", 16, 45.8], HU: ["Hungary", 19, 47.5],
  LI: ["Liechtenstein", 9.5, 47.1], LT: ["Lithuania", 25.3, 54.7], LU: ["Luxembourg", 6.1, 49.6], LV: ["Latvia", 24.1, 56.9],
  MC: ["Monaco", 7.4, 43.7], MT: ["Malta", 14.5, 35.9], SI: ["Slovenia", 14.5, 46.1], SK: ["Slovakia", 17.1, 48.1],
  SM: ["San Marino", 12.4, 43.9],
};
const MONEY: Readonly<Record<string, string>> = { USD: "US dollars", CNY: "Yuan", TRY: "Lira", GBP: "Pounds", EUR: "Euros" };
const CLEARING: Readonly<Record<string, string>> = { ACH: "ACH", FASTER_PAYMENTS: "Faster Payments", SEPA: "SEPA" };
/** "Yuan by SWIFT", from the rule itself; a currency or a clearing system without words fails the build. */
export function howPaid(c: PayoutCountry): string {
  const money = MONEY[c.currency], by = c.clearing === null ? null : CLEARING[c.clearing];
  if (!money || by === undefined) throw new Error(`globe: no words for ${c.currency} ${c.clearing ?? ""} in ${c.country}`);
  return c.method === "SWIFT" ? `${money} by SWIFT` : by ? `${money} by ${by}` : `${money} to a local account`;
}
export interface GlobePlace { code: string; name: string; lon: number; lat: number; how: string }
/** The points, Amsterdam's country first (every line starts there), then by name. */
export function globePlaces(rules: PayoutCountry[] = payoutCountries()): GlobePlace[] {
  const extra = Object.keys(AT).filter((c) => !rules.some((r) => r.country === c));
  if (extra.length) throw new Error(`globe: no payment rule for ${extra.join(", ")}`);
  const all = rules.map((r) => { const p = AT[r.country]; if (!p) throw new Error(`globe: no point for ${r.country}`); return { code: r.country, name: p[0], lon: p[1], lat: p[2], how: howPaid(r) }; });
  return all.sort((a, b) => Number(b.code === "NL") - Number(a.code === "NL") || a.name.localeCompare(b.name, "en"));
}
/** The order the light visits: the far corners first, so it crosses the whole picture. */
export const GLOBE_TOUR = ["US", "ES", "CN", "SE", "TR", "IS", "CY", "GB", "PT", "FI", "IT", "DE"] as const;

/** Seconds for each country: the globe turns, the line is drawn, a seal opens. */
const GLOBE_STEP = 3.4;

export const LAND_FILE = "globe-land.txt", GLOBE_STILLS = { light: "globe-light.webp", dark: "globe-dark.webp" } as const;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
export const GLOBE_COPY = { lead: "Purser knows how each one gets paid. So far with test money only.", pause: "Pause", play: "Play", all: "All the countries" } as const;

/** The list under the globe: each way of paying once, with the countries it reaches. */
function byRail(places: GlobePlace[]): string {
  const by = new Map<string, string[]>();
  for (const p of places) by.set(p.how, [...(by.get(p.how) ?? []), p.name]);
  return `<dl>${[...by].sort((a, b) => b[1].length - a[1].length).map(([how, names]) => `<dt>${esc(how)}</dt><dd>${names.map(esc).join(", ")}</dd>`).join("")}</dl>`;
}

/** The section. The changing name is for the eye: it stands only while its line is drawn, so it starts empty. The whole list stands below it as text. */
export function globeHtml(places: GlobePlace[] = globePlaces()): string {
  const n = places.length;
  return `<section class="globe" id="countries" aria-labelledby="h-globe" data-rec="src/payouts/routes.ts"><div class="g-pic" id="g-pic"><canvas id="g-gl" aria-hidden="true"></canvas><canvas id="g-ov" role="img" aria-label="A globe with a line from Amsterdam to each of the ${n} countries Purser has payment rules for"></canvas></div>
<div class="wrap g-wrap"><div class="g-t"><h2 id="h-globe">${n} countries. <br>One pen.</h2><p class="lead">${esc(GLOBE_COPY.lead)}</p><p class="g-now" id="g-now" aria-hidden="true" hidden><b></b><span></span></p><button type="button" class="g-stop" id="g-stop" hidden>${esc(GLOBE_COPY.pause)}</button>
<details class="g-all"><summary>${esc(GLOBE_COPY.all)}</summary>${byRail(places)}</details></div></div></section>`;
}

export const GLOBE_CSS = `
.globe { position: relative; margin-top: 24px; }
.g-pic { position: absolute; inset: 0; overflow: hidden; } .g-pic canvas { position: absolute; inset: 0; width: 100%; height: 100%; } .g-pic img { position: absolute; left: 69%; top: 50%; width: auto; height: min(100%, 100vw); max-width: none; transform: translate(-69%, -50%); } #g-gl, #g-ov { pointer-events: none; }
.g-wrap { position: relative; min-height: min(100vh, 900px); display: flex; align-items: center; pointer-events: none; } .g-t { width: 440px; padding: 90px 0; } .g-t > * { pointer-events: auto; }
.home .g-t .lead { font-size: 20px; max-width: 21em; }
.g-now { width: 340px; max-width: 100%; margin: 44px 0 0; padding-top: 20px; border-top: 2px solid var(--text); } .g-now b { display: block; min-height: 1.3em; font-size: 24px; letter-spacing: -.02em; line-height: 1.3; font-weight: 680 !important; } .g-now span { display: block; min-height: 1.5em; line-height: 1.5; color: var(--muted); } .g-now[hidden] { display: none; } .g-now:not(.g-on) { visibility: hidden; }
.g-stop, .g-all summary { display: inline-flex; align-items: center; min-height: 44px; padding: 0; margin-right: 24px; border: 0; background: none; color: var(--text); font: 560 16px/1.4 var(--font); text-decoration: underline; text-underline-offset: 4px; cursor: pointer; list-style: none; } .g-stop[hidden] { display: none; }
.g-stop { margin-top: 10px; } .g-all { margin-top: 0; } .g-all summary::-webkit-details-marker { display: none; }
.g-all dl { margin: 8px 0 0; padding: 18px 20px 6px; font-size: 16px; line-height: 1.5; color: var(--muted); background: var(--bg); border-radius: 12px; }
@media (max-width: 900px) { .g-pic img { left: 50%; height: min(102.2%, 102.2vw); } .g-pic { position: relative; inset: auto; height: 400px; margin-top: 12px; } .globe { display: flex; flex-direction: column-reverse; padding-top: 76px; margin-top: 0; } .g-wrap { min-height: 0; width: 100%; } .g-t { width: auto; min-width: 0; padding: 0; } .g-now { margin-top: 28px; } .g-all ul { padding: 8px 0; } }
`;

const B = "`";
/** What the script draws with: names, places and rules, by index; no country is named in the script itself. */
const DATA = () => { const p = globePlaces(); return { P: p.map((x) => [x.name, x.lon, x.lat, x.how]), T: GLOBE_TOUR.map((c) => { const i = p.findIndex((x) => x.code === c); if (i < 1) throw new Error(`globe: ${c} is not on it`); return i; }), land: `/assets/${versioned(LAND_FILE)}`, still: { light: `/assets/${versioned(GLOBE_STILLS.light)}`, dark: `/assets/${versioned(GLOBE_STILLS.dark)}` }, pause: GLOBE_COPY.pause, play: GLOBE_COPY.play }; };

export const globeJs = (): string => String.raw`const PurserGlobe = (() => {
const D = ${JSON.stringify(DATA())};
${FRAME_JUDGE_JS}
${/** Made in small pieces: rest() lets a frame through, and answers false once the drawing is no longer wanted. */ ""}
const make=async(cv,over,P,TOUR,LAND_RLE,ratio,rest)=>{
 ${/* Its size first: a canvas that changes its size after it has a context is made twice. */""}
 const cap=(w,h)=>Math.min(ratio(),4096/Math.max(w,h,1)),fit=(w,h)=>{const k=cap(w,h),W=Math.round(w*k),H=Math.round(h*k);if(cv.width!==W||cv.height!==H){cv.width=W;cv.height=H}if(over.width!==W||over.height!==H){over.width=W;over.height=H}return k};
 {const{w,h}=size();if(w)fit(w,h)}
 const gl=cv.getContext('webgl2',{antialias:true,premultipliedAlpha:true,failIfMajorPerformanceCaveat:false});if(!gl)return null;
 const x=over.getContext('2d'),RAD=Math.PI/180,unit=(lo,la)=>[Math.cos(la*RAD)*Math.sin(lo*RAD),Math.sin(la*RAD),Math.cos(la*RAD)*Math.cos(lo*RAD)];
 ${/* The shaders go off first: the graphics card's driver works on them while the land is read. */""}
 const side=gl.getExtension("KHR_parallel_shader_compile");
 const prog=(vs,fs)=>{const p=gl.createProgram(),all=[];for(const[t,s]of[[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){const o=gl.createShader(t);gl.shaderSource(o,'#version 300 es\nprecision highp float;\n'+s);gl.compileShader(o);gl.attachShader(p,o);all.push(o)}gl.linkProgram(p);const at={},was={},u=n=>n in at?at[n]:(at[n]=gl.getUniformLocation(p,n));
  return{p,u,ready:()=>!side||gl.getProgramParameter(p,side.COMPLETION_STATUS_KHR),check:()=>{if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error('globe: '+gl.getProgramInfoLog(p)+all.map(o=>gl.getShaderInfoLog(o)).join(' '))},one:(n,v)=>{if(was[n]!==v)gl.uniform1f(u(n),was[n]=v)},list:(n,v)=>{if(was[n]!==v)gl.uniform3fv(u(n),was[n]=v)}}};
 const PAL=${B}uniform vec3 ink[4];vec3 pal(float a){a=fract(a)*4.;int i=int(a);return mix(ink[i],ink[(i+1)%4],smoothstep(0.,1.,fract(a)));}${B};
 const ball=prog(${B}layout(location=0) in vec2 q;void main(){gl_Position=vec4(q,0,1);}${B},${B}
 uniform vec2 c;uniform float R,px,shift,dark;uniform mat3 toWorld;uniform sampler2D land;uniform vec3 body,soft;${"$"}{PAL}out vec4 o;
 float line(float u,float w){float f=fwidth(u),d=abs(fract(u)-.5);float a=1.-smoothstep(w*.5-f*.6,w*.5+f*.6,d);return mix(a,w,smoothstep(.45,1.,f));}
 vec4 over(vec4 a,vec3 col,float al){return vec4(col*al+a.rgb*(1.-al),al+a.a*(1.-al));}
 void main(){vec2 p=(gl_FragCoord.xy-c)/R;float r=length(p),e=px/R;o=vec4(0);
  vec3 hue=pal(p.x*.30-p.y*.24+shift);
  ${/* a soft light round the edge, in the dark only */""}
  if(r>1.)o=vec4(hue,1.)*exp(-(r-1.)*15.)*.22*dark*(1.-smoothstep(1.02,1.13,r));
  float in1=1.-smoothstep(1.-e,1.+e,r);if(in1>0.){float rr=min(r,.9995);vec3 n=vec3(p*(rr/max(r,1e-5)),sqrt(1.-rr*rr)),w=toWorld*n;
   float la=asin(clamp(w.y,-1.,1.)),lo=atan(w.x,w.z);vec2 uv=vec2(lo/6.2831853+.5,.5-la/3.14159265);
   float L=textureLod(land,uv,0.).r,fw=max(.03,1.2*e*360./max(n.z,.15)/40.);L=smoothstep(.5-fw,.5+fw,L);
   vec3 s=normalize(vec3(-.52,.62,.60));float lit=dot(n,s),sh=clamp(.5+.62*lit,0.,1.);
   ${/* the engraving: lines along the latitude, with a slow wave; thick on land, thinner in the light */""}
   float wave=.0060*sin(lo*9.+la*5.)+.0038*sin(lo*23.-la*11.);
   float N=62.;float u=(la+wave)*N;
   float wl=mix(.80,.42,sh),ws=mix(.15,.055,sh);
   if(dark>.5){wl=mix(.20,.72,sh);ws=mix(.05,.12,sh);}
   float a=line(u,mix(ws,wl,L));
   ${/* a second set of lines, across the first, in the shade on land */""}
   float b=line((lo*cos(la)*.8+la*.75)*N*.8,mix(.34,.0,smoothstep(.22,.62,sh)))*L*(1.-dark);
   vec4 k=vec4(body,1.);
   vec3 col=mix(mix(hue,soft,.45),hue,L);
   k=over(k,col,a*mix(dark>.5?.42:.40,dark>.5?1.:.95,L)*mix(1.,.86,1.-n.z));
   k=over(k,hue,b*.7);
   ${/* light on the ball: a rim in the dark, a shade in the light */""}
   if(dark>.5)k.rgb+=hue*pow(1.-n.z,3.)*.34*smoothstep(-.6,.7,lit);else k.rgb*=1.-.07*pow(1.-n.z,2.);
   k.rgb=mix(k.rgb,hue,(1.-smoothstep(0.,2.2*e,1.-r))*.9);
   o=k*in1+o*(1.-in1);}
 }${B});
 ${/* All lines in one call: each carries where it goes and how far that is (ends). */""}
 const arc=prog(${B}layout(location=0) in vec2 q;layout(location=1) in vec4 ends;uniform vec3 A;uniform mat3 toView;uniform vec2 c,res;uniform float R,px,hot,go,land;out float t;out float sd;out vec3 v;flat out vec4 how;flat out float wd;
 vec3 at(float s,float lift){float d=acos(clamp(dot(A,ends.xyz),-1.,1.)),h=1.+lift*sin(3.14159265*s);return toView*((sin((1.-s)*d)*A+sin(s*d)*ends.xyz)/sin(d))*h;}
 void main(){bool on=abs(float(gl_InstanceID+1)-hot)<.5,far=ends.w>.5;float lift=.03+.24*ends.w/1.6;wd=px*(on?3.6:far?1.8:1.3);how=vec4(on?go+land*.9:-1.,on?.6:.01,on||far?.42:.34,0.);
  t=q.x;sd=q.y;v=at(t,lift);vec3 n=at(min(1.,t+.01),lift),m=at(max(0.,t-.01),lift);vec2 d=normalize(n.xy-m.xy+1e-6);vec2 s=v.xy*R+c+vec2(-d.y,d.x)*sd*(wd*.5+1.);gl_Position=vec4(s/res*2.-1.,0,1);}${B},
 ${B}in float t,sd;in vec3 v;flat in vec4 how;flat in float wd;uniform vec3 hue;out vec4 o;
 void main(){if(v.z<0.&&length(v.xy)<1.)discard;float w=wd*.5+1.,d=abs(sd)*w,al=1.-smoothstep(wd*.5-.6,wd*.5+.6,d);
  float run=t<=how.x?smoothstep(how.x-how.y,how.x,t):0.;float a=al*max(how.z,run);o=vec4(hue*a,a);}${B});
 if(!await rest())return null;
 ${/* land: the grid, blurred a little, so the coast is a smooth curve and not steps; some rows at a time */""}
 const W=720,H=360,raw=new Float32Array(W*H),G=[.06,.24,.4,.24,.06],t1=new Float32Array(W*H),px=new Uint8Array(W*H),rows=LAND_RLE.split('|');
 for(let y=0;y<H;y++){if(rows[y]){let i=0,on=0;for(const n of rows[y].split(',')){const k=parseInt(n,36);if(on)raw.fill(1,y*W+i,y*W+i+k);i+=k;on^=1}}for(let i=0;i<W;i++){let s=0;for(let k=-2;k<3;k++)s+=G[k+2]*raw[y*W+(i+k+W)%W];t1[y*W+i]=s}if(y%60===59&&!await rest())return null}
 for(let y=0;y<H;y++){for(let i=0;i<W;i++){let s=0;for(let k=-2;k<3;k++)s+=G[k+2]*t1[Math.max(0,Math.min(H-1,y+k))*W+i];px[y*W+i]=Math.round(s*255)}if(y%60===59&&!await rest())return null}
 const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,W,H,0,gl.RED,gl.UNSIGNED_BYTE,px);
 for(const[k,v]of[[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.REPEAT],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);
 for(const q of[ball,arc]){while(!q.ready())if(!await rest(20))return null;q.check()}
 const hex=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255),pts=P.map(p=>unit(p[1],p[2])),SEG=96,rib=new Float32Array((SEG+1)*4);for(let i=0;i<=SEG;i++)rib.set([i/SEG,-1,i/SEG,1],i*4);
 const fill=(at,data,n,every)=>{gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);gl.enableVertexAttribArray(at);gl.vertexAttribPointer(at,n,gl.FLOAT,false,0,0);if(every)gl.vertexAttribDivisor(at,every)};
 const one=gl.createVertexArray();gl.bindVertexArray(one);fill(0,new Float32Array([-1,-1,3,-1,-1,3]),2);
 const many=gl.createVertexArray();gl.bindVertexArray(many);fill(0,rib,2);fill(1,Float32Array.from(pts.slice(1).flatMap(p=>[...p,Math.acos(pts[0].reduce((s,v,j)=>s+v*p[j],0))])),4,1);
 const tour=TOUR,STEP=${GLOBE_STEP},ease=v=>v<.5?4*v*v*v:1-(-2*v+2)**3/2,look=(inks,hot,body,soft,pt,ground,paper)=>({ink:Float32Array.from(inks.flatMap(hex)),hot:hex(hot),body:hex(body),soft:hex(soft),inks:[...inks,inks[0]],pt,ground,paper});
 const DAY=look(['#007f78','#1f3fd6','#7429cf','#cc1f73'],'#0b1c2c','#fbfdfd','#9fb2bc','#0b1c2c','#ffffff','#fbfdfd'),NIGHT=look(['#3fd0bf','#7d95ff','#b184ff','#ff6fb0'],'#ffffff','#0a1826','#4b6480','#eef4f6','#07121d','#07121d');
 ${/* The seal that opens where a payment lands: its seven lines once, for a radius of 1. */""}
 const seal=typeof Path2D==="function"?new Path2D():x;const rose=g=>{for(let j=0;j<7;j++)for(let s=0;s<=160;s++){const an=s/160*Math.PI*2,rr=.70+.26*Math.sin(8*an+j/7*Math.PI*2)*Math.cos(j/7*Math.PI+an);s?g.lineTo(rr*Math.cos(an),rr*Math.sin(an)):g.moveTo(rr,0)}};if(seal!==x)rose(seal);
 const n=tour.length,at=i=>tour[((i%n)+n)%n],aimX=i=>14+(P[i][1]-14)*.40,aimY=i=>41-(P[i][1]>90?7:0),toView=new Float32Array(9),toWorld=new Float32Array(9),dot=new Float64Array(3);
 function frame(t,{dark=false,cx=.5,cy=.5,r=.42,still=false}={}){
  const{w,h}=size();if(!w||!h)return-1;const k=fit(w,h),L=dark?NIGHT:DAY,R=Math.min(w,h)*r*k,X=w*cx*k,Y=h*(1-cy)*k,step=Math.floor(t/STEP),f=t/STEP-step,p0=at(step-1),p1=at(step),mv=ease(Math.min(1,f/.72)),
   lon=still?12:aimX(p0)+(aimX(p1)-aimX(p0))*mv,lat=still?40:aimY(p0)+(aimY(p1)-aimY(p0))*mv,cl=Math.cos(lon*RAD),sl=Math.sin(lon*RAD),ct=Math.cos(lat*RAD),st=Math.sin(lat*RAD);
  ${/* The view matrix, row by row: x=(cl,0,-sl) y=(-sl*st,ct,-cl*st) z=(sl*ct,st,cl*ct) */""}
  toWorld[0]=toView[0]=cl;toWorld[1]=toView[3]=0;toWorld[2]=toView[6]=-sl;toWorld[3]=toView[1]=-sl*st;toWorld[4]=toView[4]=ct;toWorld[5]=toView[7]=-cl*st;toWorld[6]=toView[2]=sl*ct;toWorld[7]=toView[5]=st;toWorld[8]=toView[8]=cl*ct;
  const shift=still?.5:.5+t/(STEP*n);
  gl.viewport(0,0,cv.width,cv.height);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  ${/* The ball, and only where the ball and its light are: the rest of the section costs nothing. */""}
  const far=Math.ceil(R*1.14)+2;gl.enable(gl.SCISSOR_TEST);gl.scissor(Math.floor(X-far),Math.floor(Y-far),far*2,far*2);
  gl.useProgram(ball.p);gl.bindVertexArray(one);gl.uniform2f(ball.u('c'),X,Y);ball.one('R',R);ball.list('ink',L.ink);ball.one('shift',shift);ball.one('px',k);ball.one('dark',dark?1:0);gl.uniformMatrix3fv(ball.u('toWorld'),false,toWorld);ball.list('body',L.body);ball.list('soft',L.soft);gl.drawArrays(gl.TRIANGLES,0,3);gl.disable(gl.SCISSOR_TEST);
  ${/* which payment is on its way, and how far */""}
  const now=still?-1:p1,go=ease(Math.min(1,f/.62)),land=Math.max(0,(f-.60)/.40),u=Math.max(.7,R/k/380);
  gl.useProgram(arc.p);gl.bindVertexArray(many);gl.uniform2f(arc.u('c'),X,Y);arc.one('R',R);arc.one('px',k*u);gl.uniformMatrix3fv(arc.u('toView'),false,toView);gl.uniform2f(arc.u('res'),cv.width,cv.height);arc.list('A',pts[0]);arc.list('hue',L.hot);arc.one('hot',now);arc.one('go',go);arc.one('land',land);gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,(SEG+1)*2,P.length-1);
  ${/* places and names, on top */""}
  x.setTransform(k,0,0,k,0,0);x.clearRect(0,0,w,h);const S=q=>{dot[0]=w*cx+(cl*q[0]-sl*q[2])*R/k;dot[1]=h*cy-(-sl*st*q[0]+ct*q[1]-cl*st*q[2])*R/k;return dot[2]=sl*ct*q[0]+st*q[1]+cl*ct*q[2]};
  if(now>0&&land>0&&S(pts[now])>.03){// the payment lands: a small seal opens round the place
   const q=1-(1-Math.min(1,land*1.5))**3,out=land>.8?1-ease((land-.8)/.2):1,RR=46*u*q;if(RR>.01){x.save();x.translate(dot[0],dot[1]);x.globalAlpha=q*out*.9;x.beginPath();x.arc(0,0,RR,0,7);x.fillStyle=L.paper;x.fill();x.globalAlpha=q*out;const g=x.createConicGradient?x.createConicGradient(t,0,0):L.inks[0];if(g.addColorStop)L.inks.forEach((c,i)=>g.addColorStop(i/4,c));x.strokeStyle=g;x.scale(RR,RR);x.lineWidth=1.15*u/RR;if(seal===x){x.beginPath();rose(x);x.stroke()}else x.stroke(seal);x.restore()}}
  x.fillStyle=L.pt;x.strokeStyle=L.ground;for(let i=0;i<pts.length;i++){const z=S(pts[i]);if(z<.03)continue;x.globalAlpha=Math.min(1,z*6);const big=i===0||i===now&&land>0;x.beginPath();x.arc(dot[0],dot[1],(big?5:2.5)*u,0,7);x.fill();x.lineWidth=(big?2.4:1.3)*u;x.stroke()}x.globalAlpha=1;
  ${/* The country whose line is being drawn; none before the pen has set off. */""}
  return go>.04?now:-1
 }
 return frame};
const by = (id) => document.getElementById(id), pic = by("g-pic"), cv = by("g-gl"), over = by("g-ov"), now = by("g-now"), stop = by("g-stop");
if (!pic || typeof IntersectionObserver !== "function") return null;
${/** The section's size, asked again only after it changed; one pair of listeners, however often the drawing is made again. */ ""}
let box = null; const size = () => box || (box = { w: pic.clientWidth, h: pic.clientHeight }), old = () => { box = null; }; if (typeof ResizeObserver === "function") new ResizeObserver(old).observe(pic); addEventListener("resize", old);
const small = matchMedia("(max-width: 900px)"), night = matchMedia("(prefers-color-scheme: dark)"), calm = matchMedia("(prefers-reduced-motion: reduce)");
const dark = () => { const t = document.documentElement.dataset.theme; return t ? t === "dark" : night.matches; };
const saver = !!(navigator.connection && navigator.connection.saveData);
let land = null, frame = null, asking = false, seen = false, paused = false, pace = 0, dead = false, weak = false, held = false, resting = false, gone = false, id = 0, t = 0, last = 0, shown = -1, img = null, ext = null, look = 0;
let ratio = Math.min(small.matches ? 2 : 3, devicePixelRatio || 1); const judge = frameJudge(ratio), STEP = ${GLOBE_STEP}; let end = (D.T.length - .12) * STEP;
const rested = (on) => { paused = on; stop.textContent = on ? D.play : D.pause; };
const SMALL = { cx: .5, cy: .5, r: .46 }, WIDE = { cx: .69, cy: .5, r: .45 }, place = () => (small.matches ? SMALL : WIDE);
const quiet = () => calm.matches || saver || weak;
${/** What stands in the section: the still picture with nothing to pause and no country named, or the drawing. Never a canvas that lost its memory: a browser shows that as a white field. */ ""}
const picture = () => { if (!img) { img = document.createElement("img"); img.alt = over.getAttribute("aria-label"); img.width = 1600; img.height = 1000; pic.append(img); } img.src = D.still[dark() ? "dark" : "light"]; cv.hidden = over.hidden = stop.hidden = now.hidden = true; };
const drawing = () => { if (img) img.remove(); img = null; cv.hidden = over.hidden = false; };
${/** On screen and still nothing that draws: the picture. Asked for again whenever the drawing may have gone. */ ""}
const check = () => { clearTimeout(look); look = setTimeout(() => { if (seen && !frame && !asking && !img) picture(); }, 300); };
const halt = () => { cancelAnimationFrame(id); id = 0; };
const view = { cx: .5, cy: .5, r: .46, dark: false, still: false };
const paint = (still) => { Object.assign(view, place()); view.dark = dark(); view.still = still; let i; try { i = frame(t, view); } catch (e) { frame = null; dead = true; halt(); picture(); return; } if (i > 0 && i !== shown) { shown = i; now.firstChild.textContent = D.P[i][0]; now.lastChild.textContent = D.P[i][3]; now.classList.add("g-on"); } };
const step = (at) => {
  id = 0; if (!frame || held || !seen || document.hidden || (paused && pace < .01)) return;
  ${/* It moves by the time that went by, whatever the screen's rate, sets off softly, and Pause lets it run out softly. */""}
  const ms = last ? at - last : 1, was = Math.floor(t / STEP), dt = Math.min(ms, 250) / 1000, to = paused ? 0 : 1, k = paused ? 12 : 5, e = Math.exp(-k * dt); t += to * dt + (pace - to) * (1 - e) / k; pace = to + (pace - to) * e;
  ${/* One round of the countries, then it rests on the last one, its line drawn, until someone asks for another. */""}
  if (t >= end) { t = end; end += D.T.length * STEP; last = pace = 0; paint(false); if (frame) rested(true); return; }
  ${/* Another sharpness only between two countries, never while it turns. Too slow for either: one still frame, as for less motion. */""}
  if (judge.ratio() !== ratio) { if (Math.floor(t / STEP) !== was) ratio = judge.ratio(); } else if (last && judge.see(ms) === "stop") { weak = true; go(); return; }
  last = at; paint(false); if (!frame) return;
  id = requestAnimationFrame(step);
};
const go = () => { if (!frame) return; stop.hidden = now.hidden = quiet(); if (quiet()) { halt(); paint(true); return; } if (paused && pace < .01) { paint(false); return; } if (!id) { last = 0; if (!paused) pace = 0; id = requestAnimationFrame(step); } };
${/** A reader who is here before the drawing: the picture, on screen before the drawing's setup takes the page's time; waited for at most 0.8 s. */ ""}
const first = async () => { if (dead || resting) return; if (!img) picture(); if (img.decode) await Promise.race([img.decode().catch(() => {}), new Promise((r) => setTimeout(r, 800))]); };
${/** Lets a frame through. The making goes on in the browser's free time, and stops when the drawing is no longer wanted. */ ""}
const rest = (ms) => new Promise((ok) => { const f = () => ok(!dead && !resting); if (ms || typeof requestIdleCallback !== "function") setTimeout(f, ms || 4); else requestIdleCallback(f, { timeout: 60 }); });
const begin = async () => {
  if (frame || asking || dead || resting) return; asking = true; if (!judge.screen()) judge.probe();
  try { if (!land) { const r = await fetch(D.land); if (!r.ok) throw Error("land " + r.status); land = await r.text(); } if (seen) await first(); if (!dead && !resting) frame = await make(cv, over, D.P, D.T, land, () => ratio, rest); if (dead || resting) frame = null; } catch (e) { frame = null; }
  asking = false; if (frame) { if (held) paint(false); drawing(); go(); } else if (!resting) { dead = true; picture(); } else check();
};
cv.addEventListener("webglcontextlost", (e) => { e.preventDefault(); frame = null; halt(); if (resting) check(); else picture(); });
cv.addEventListener("webglcontextrestored", () => { if (gone) return; dead = resting = false; begin(); });
new IntersectionObserver((l) => { if (l.some((x) => x.isIntersecting)) begin(); }, { rootMargin: "500px" }).observe(pic);
new IntersectionObserver((l) => { seen = l[l.length - 1].isIntersecting; if (seen) { if (asking && !frame && !img && !resting) picture(); go(); check(); } }).observe(pic);
document.addEventListener("visibilitychange", go); calm.addEventListener("change", go);
const again = () => { if (img) picture(); else if (frame && !id) paint(quiet()); };
night.addEventListener("change", again); addEventListener("resize", again); new MutationObserver(again).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
${/* On paper: the frame it stands on, drawn in the same moment the page is taken. */""}
addEventListener("beforeprint", () => { if (frame) paint(quiet()); });
stop.addEventListener("click", () => { rested(!paused); if (!id) go(); });
now.hidden = quiet();
${/** Gives the drawing's memory back. Its canvas goes out of sight first. */ ""}
const free = () => { halt(); const g = frame && cv.getContext("webgl2"); frame = null; cv.hidden = over.hidden = true; ext = g && g.getExtension("WEBGL_lose_context"); if (ext) ext.loseContext(); };
${/** For src/ui/sealMotion.ts: hold it while the seal unwinds into it; rest while others need the memory more, and wake; flat: the picture, for good. */ ""}
return { place, failed: () => dead || quiet(), hold: (on) => { held = on; if (!on) go(); },
  rest: () => { if (dead || resting) return; resting = true; free(); check(); },
  wake: () => { if (gone || !resting) return; if (ext) { ext.restoreContext(); ext = null; check(); } else { resting = false; begin(); } },
  flat: () => { gone = dead = true; held = false; free(); ext = null; pic.classList.remove("g-wait"); picture(); } };
})();`;
