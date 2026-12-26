// The stage of a pilot's first minute (./consoleOpening.ts): a desk, sheets of paper that bend, the firm's black card in
// metal and their soft shadows, drawn with WebGL by hand. No library, nothing loaded: a few hundred lines in the page's one
// script, plain JavaScript in one string (as ./consoleWelcome.ts does it, so the page served is the page published).
//
//   pwStage(canvas)     the renderer, or null where there is no WebGL or only a slow one: then ./consoleOpening.ts draws the
//                       last picture with the page's own elements.
//   pwThing(pose)       a thing with keys; its pose at any time is worked out from them, so a frame never depends on the
//                       frame before it (a slow screen skips frames, never time).
//   pwPaper(i, words)   one invoice on paper, from what the engine read of it. A supplier's words are only ever painted.
//
// It decides nothing and asks nothing: what lies where is the caller's, from the record.

export const OPENING_STAGE_JS = String.raw`
${/* --- The stage of the first minute (./openingStage.ts) --------------------------------------------------------------------- */""}
const pwGap=()=>new Promise((k)=>setTimeout(k,0));
${/* Made in parts, one to a turn of the page: a press on Skip gets in between. Null where there is no good WebGL. */""}
async function pwStage(canvas){
  const gl=canvas.getContext('webgl',{antialias:true,alpha:false,powerPreference:'high-performance',failIfMajorPerformanceCaveat:true});if(!gl)return null;
  const ani=gl.getExtension('EXT_texture_filter_anisotropic');
  const V3='attribute vec2 a;uniform mat4 vp;uniform vec3 pos;uniform mat3 rot;uniform vec2 size;uniform vec3 curl;varying vec2 uv;varying vec3 N;varying vec3 P;'
   +'void main(){uv=vec2(a.x+.5,.5-a.y);vec2 q=a*size;vec2 d=vec2(cos(curl.y),sin(curl.y));float k=curl.x,s=dot(q,d)+curl.z;float z=0.,ss=s;vec3 n=vec3(0.,0.,1.);if(abs(k)>.001){ss=sin(k*s)/k;z=(1.-cos(k*s))/k;n=vec3(-sin(k*s)*d,cos(k*s));}vec3 l=vec3(q+d*(ss-s),z);P=rot*l+pos;N=rot*n;gl_Position=vp*vec4(P,1.);}';
  const HEAD='precision highp float;varying vec2 uv;varying vec3 N;varying vec3 P;uniform vec3 eye;uniform vec4 lamp;uniform float day;float h1(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}';
  ${/* The lamp: where it stands (xyz), and how wide its pool is (w). day: 0 night, 1 the room is light. */""}
  const LIT='float pool(vec3 p){float r=length((p.xy-lamp.xy)*vec2(.82,1.));return exp(-r*r/(lamp.w*lamp.w));}';
  const FP=HEAD+LIT+'uniform sampler2D t;uniform vec4 ring;uniform float ringP;uniform vec3 ringC;uniform float scan;'
   +'void main(){vec3 n=normalize(N);vec3 v=normalize(eye-P);float back=step(dot(n,v),0.);n=mix(n,-n,back);vec3 c=mix(texture2D(t,uv).rgb,vec3(.955,.96,.955),back);'
   +'vec3 L=normalize(lamp.xyz-P);float df=max(dot(n,L),0.);float pl=pool(P);float lit=mix(.10+.98*pl*df,.62+.40*df*(.80+.20*pl),day);'
   +'if(ringP>0.&&back<.5){vec2 q=(uv-ring.xy)/ring.zw;float an=atan(q.y,q.x);float r=length(q)+.035*sin(an*2.+1.)+.02*sin(an*5.);float w=.05;float th=min(1.,length(vec2(cos(an)*.35,sin(an))));w=.0052/max(.012,ring.w)*mix(ring.w/ring.z,1.,abs(sin(an)));float go=fract((an+2.4)/6.2831853);float L=ringP*1.09,e=0.;for(int k=0;k<2;k++){float s=go+float(k),tw=w*smoothstep(0.,.07,s)*smoothstep(0.,.07,L-s);if(tw>1e-5)e=max(e,smoothstep(tw,tw*.35,abs(r-1.-.13*(s-.5))));}c=mix(c,ringC,e*.95);}'
   +'float sd=uv.y-scan,on=step(0.,scan)*step(scan,1.)*(1.-back),sc=exp(-sd*sd*9000.)*on,tr=step(sd,0.)*exp(sd*16.)*on;c=c*lit*(1.-tr*.10)+vec3(.0,.50,.46)*tr*.10;c=mix(c,vec3(.0,.55,.51),sc*.55);'
   +'c+=(h1(gl_FragCoord.xy)-.5)/255.;gl_FragColor=vec4(c,1.);}';
  const FC=HEAD+LIT+'uniform sampler2D t;uniform vec2 size;uniform float sweep;uniform float solid;uniform vec2 px;'
   +'float lu(vec2 p){return dot(texture2D(t,p).rgb,vec3(.33,.45,.22));}'
   +'vec3 env(vec3 r){float a=r.x*.9+r.y*.55+sweep;float s1=smoothstep(.10,.0,abs(a-.05)-.10);float s2=smoothstep(.05,.0,abs(a+.62)-.03);float top=smoothstep(.2,1.,r.z);return vec3(.90,.98,1.)*(s1*1.5+s2*.8)+vec3(.55,.62,.72)*top*.32;}'
   +'void main(){vec2 q=(uv-.5)*size;float R=.052*size.x;vec2 b=abs(q)-size*.5+R;float d=length(max(b,0.))+min(max(b.x,b.y),0.)-R;float aa=max(fwidth(d),.0004);float al=1.-smoothstep(-aa,aa*.2,d);if(al<.01)discard;'
   +'vec3 n=normalize(N);vec3 v=normalize(eye-P);if(solid>.5){float e=pow(max(0.,1.-abs(dot(n,v))),2.);gl_FragColor=vec4(vec3(.10,.105,.115)+vec3(.29,.34,.38)*e,1.)*al;return;}'
   +'vec3 T=normalize(dFdx(P)*dFdy(uv.y)-dFdy(P)*dFdx(uv.y)),B=normalize(cross(n,T));if(dot(n,v)<0.){n=-n;gl_FragColor=vec4(vec3(.045,.047,.052)+env(reflect(-v,n))*.05,1.)*al;return;}'
   +'vec3 c=texture2D(t,uv).rgb;float m=smoothstep(.20,.62,lu(uv));vec2 g=vec2(lu(uv+vec2(px.x,0.))-lu(uv-vec2(px.x,0.)),lu(uv+vec2(0.,px.y))-lu(uv-vec2(0.,px.y)));vec3 nn=normalize(n-(T*g.x-B*g.y)*.55);'
   +'vec3 r=reflect(-v,nn),r0=reflect(-v,n);vec3 e=env(r),e0=env(r0);float fr=.045+.5*pow(1.-max(dot(n,v),0.),4.);float pl=mix(.35+.65*pool(P),1.,day);'
   +'vec3 o=c*(1.12+.18*pl)*(1.-.38*m)+m*c*e*1.15*pl+(1.-m)*(e0*fr*.95+vec3(.006,.010,.014))*pl;float rim=smoothstep(.006,.0,abs(d+.0035)/size.x);o+=rim*(.10+.45*e0)*pl;gl_FragColor=vec4(o+(h1(gl_FragCoord.xy)-.5)/255.,1.)*al;}';
  const FS='precision highp float;varying vec2 uv;varying vec3 P;varying vec3 N;uniform vec2 size;uniform vec2 box;uniform float sig;uniform float op;uniform vec3 ink;'
   +'float er(float x){float s=sign(x),a=abs(x);x=1.+(.278393+(.230389+.078108*(a*a))*a)*a;x*=x;return s-s/(x*x);}'
   +'void main(){vec2 q=(uv-.5)*size;vec2 s=box*.5;float k=.70710678/sig;float a=.25*(er((q.x+s.x)*k)-er((q.x-s.x)*k))*(er((q.y+s.y)*k)-er((q.y-s.y)*k));gl_FragColor=vec4(ink,1.)*a*op;}';
  const FD=HEAD+LIT+'uniform vec3 nightA;uniform vec3 nightB;uniform vec3 dayA;uniform vec3 dayB;'
   +'float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h1(i),h1(i+vec2(1.,0.)),f.x),mix(h1(i+vec2(0.,1.)),h1(i+vec2(1.,1.)),f.x),f.y);}'
   +'void main(){float p=pool(P);vec3 c=mix(mix(nightA,nightB,p),mix(dayB,dayA,smoothstep(0.,.75,p)),day);float g=(vn(P.xy*46.)-.5)*.6+(vn(P.xy*150.)-.5)*.6;c*=1.+g*mix(.10*p,.012,day);c+=(h1(gl_FragCoord.xy)-.5)/255.;gl_FragColor=vec4(c,1.);}';
  const sh=(type,s)=>{const o=gl.createShader(type);gl.shaderSource(o,s);gl.compileShader(o);if(!gl.getShaderParameter(o,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(o));return o};
  const prog=(f)=>{const p=gl.createProgram();gl.attachShader(p,sh(gl.VERTEX_SHADER,V3));gl.attachShader(p,sh(gl.FRAGMENT_SHADER,f));gl.bindAttribLocation(p,0,'a');gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p));const u={},n=gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);for(let i=0;i<n;i++){const x=gl.getActiveUniform(p,i).name;u[x]=gl.getUniformLocation(p,x)}return {p,u}};
  gl.getExtension('OES_standard_derivatives');const X='#extension GL_OES_standard_derivatives : enable\n';
  const G=[];for(const f of [FP,X+FC,FS,FD]){await pwGap();G.push(prog(f))}await pwGap();const [PP,PC,PS,PD]=G;
  const mesh=(nx,ny)=>{const v=[],ix=[];for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++)v.push(i/nx-.5,j/ny-.5);for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){const a=j*(nx+1)+i;ix.push(a,a+1,a+nx+1,a+1,a+nx+2,a+nx+1)}const vb=gl.createBuffer(),ib=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,vb);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(v),gl.STATIC_DRAW);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(ix),gl.STATIC_DRAW);return {vb,ib,n:ix.length}};
  const FLAT=mesh(1,1),SHEET=mesh(12,18);let vp=new Float32Array(16),eye=[0,0,5],lamp=[0,0,4,3],day=0,cur=null;
  const mul=(a,b)=>{const o=new Float32Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++){let s=0;for(let k=0;k<4;k++)s+=a[k*4+r]*b[c*4+k];o[c*4+r]=s}return o};
  const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],nrm=(a)=>{const l=Math.hypot(...a)||1;return a.map((x)=>x/l)};
  const rotM=(rx,ry,rz)=>{const a=Math.cos(rx),b=Math.sin(rx),c=Math.cos(ry),d=Math.sin(ry),e=Math.cos(rz),f=Math.sin(rz);// Rz*Rx*Ry
    const m=[e*c-f*b*d,-f*a,e*d+f*b*c, f*c+e*b*d,e*a,f*d-e*b*c, -a*d,b,a*c];return new Float32Array([m[0],m[3],m[6],m[1],m[4],m[7],m[2],m[5],m[8]])};
  const use=(g)=>{if(cur!==g){cur=g;gl.useProgram(g.p);const u=g.u;gl.uniformMatrix4fv(u.vp,false,vp);if(u.eye)gl.uniform3fv(u.eye,eye);if(u.lamp)gl.uniform4fv(u.lamp,lamp);if(u.day)gl.uniform1f(u.day,day)}return g.u};
  const put=(u,m,o,w,h)=>{gl.uniform3f(u.pos,o.x,o.y,o.z);gl.uniformMatrix3fv(u.rot,false,rotM(o.rx||0,o.ry||0,o.rz||0));gl.uniform2f(u.size,w,h);gl.uniform3f(u.curl,o.k||0,o.ka||0,o.ko||0);gl.bindBuffer(gl.ARRAY_BUFFER,m.vb);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,m.ib);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);gl.drawElements(gl.TRIANGLES,m.n,gl.UNSIGNED_SHORT,0)};
  const api={W:1,H:1,
    tex(src){const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,src);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.generateMipmap(gl.TEXTURE_2D);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);if(ani)gl.texParameteri(gl.TEXTURE_2D,ani.TEXTURE_MAX_ANISOTROPY_EXT,8);return t},
    size(w,h,r){api.W=w;api.H=h;canvas.width=Math.round(w*r);canvas.height=Math.round(h*r);gl.viewport(0,0,canvas.width,canvas.height)},
    begin(c,l,d){eye=c.eye;lamp=l;day=d;cur=null;const f=nrm(sub(c.eye,c.at)),r=nrm(cross(c.up||[0,1,0],f)),u=cross(f,r),V=new Float32Array([r[0],u[0],f[0],0,r[1],u[1],f[1],0,r[2],u[2],f[2],0,-dot(r,c.eye),-dot(u,c.eye),-dot(f,c.eye),1]);
      const n=.05,fa=60,t=1/Math.tan(c.fov/2),as=api.W/api.H,Pm=new Float32Array([t/as,0,0,0,0,t,0,0,0,0,(fa+n)/(n-fa),-1,0,0,2*fa*n/(n-fa),0]);Pm[8]=-c.shift[0];Pm[9]=-c.shift[1];vp=mul(Pm,V);gl.disable(gl.DEPTH_TEST);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.clearColor(...(c.bg||[0,0,0]),1);gl.clear(gl.COLOR_BUFFER_BIT)},
    desk(k){const u=use(PD);gl.uniform3fv(u.nightA,k.nightA);gl.uniform3fv(u.nightB,k.nightB);gl.uniform3fv(u.dayA,k.dayA);gl.uniform3fv(u.dayB,k.dayB);put(u,FLAT,{x:0,y:0,z:0},60,60)},
    ${/** The shadow of a thing on the plane z0 under it: wider and fainter the higher it hangs. */ ""}
    shadow(o,w,h,z0,str,ink){const H=Math.max(0,o.z-z0),L=lamp,dx=(o.x-L[0])/L[2],dy=(o.y-L[1])/L[2],u=use(PS),W=w*Math.abs(Math.cos(o.ry||0))+.02,Hh=h*Math.abs(Math.cos(o.rx||0))+.02;
      const one=(sig,op,ox,oy)=>{const S=sig*3.2;gl.uniform2f(u.box,W,Hh);gl.uniform1f(u.sig,sig);gl.uniform1f(u.op,op);gl.uniform3fv(u.ink,ink);put(u,FLAT,{x:o.x+ox,y:o.y+oy,z:z0+.0005,rz:o.rz},W+S*2,Hh+S*2)};
      one(.012+H*.20,str*.62/(1+H*1.7),dx*H*.75+.012,dy*H*.75-.022);one(.05+H*.42,str*.50/(1+H*1.1),dx*H*1.1+.01,dy*H*1.1-.05)},
    paper(o,tx,w,h){const u=use(PP);gl.bindTexture(gl.TEXTURE_2D,tx);const R=o.ring||[0,0,1,1],C=o.ringC||[.77,.18,.03];gl.uniform4fv(u.ring,R);gl.uniform1f(u.ringP,o.ringP||0);gl.uniform3fv(u.ringC,C);gl.uniform1f(u.scan,o.scan===undefined?-1:o.scan);put(u,SHEET,o,w,h)},
    card(o,tx,w,h,tw,th){const u=use(PC);gl.bindTexture(gl.TEXTURE_2D,tx);gl.uniform1f(u.sweep,o.sweep||0);gl.uniform2f(u.px,1.2/tw,1.2/th);const R=rotM(o.rx||0,o.ry||0,o.rz||0),n=[R[6],R[7],R[8]],face=dot(n,sub(eye,[o.x,o.y,o.z]))>0?-1:1;gl.uniform1f(u.solid,1);const T=.012*w;for(let i=7;i>0;i--){const s=face*T*i/7;put(u,FLAT,Object.assign({},o,{x:o.x+n[0]*s,y:o.y+n[1]*s,z:o.z+n[2]*s}),w,h)}gl.uniform1f(u.solid,0);put(u,FLAT,o,w,h)},
    ${/** Where a point of the room is on the screen, in CSS pixels. */ ""}
    at(p){const x=vp[0]*p[0]+vp[4]*p[1]+vp[8]*p[2]+vp[12],y=vp[1]*p[0]+vp[5]*p[1]+vp[9]*p[2]+vp[13],w=vp[3]*p[0]+vp[7]*p[1]+vp[11]*p[2]+vp[15];return [(x/w*.5+.5)*api.W,(.5-y/w*.5)*api.H]},
    ${/** A point of a thing (0..1 across, 0..1 down) in the room. */ ""}
    on(o,w,h,u,v){const R=rotM(o.rx||0,o.ry||0,o.rz||0),x=(u-.5)*w,y=(.5-v)*h;return [R[0]*x+R[3]*y+o.x,R[1]*x+R[4]*y+o.y,R[2]*x+R[5]*y+o.z]},
    end(){const x=gl.getExtension('WEBGL_lose_context');if(x)x.loseContext()}};
  return api}

${/* Motion: a thing has keys; its pose at a time is worked out from them, so any frame can be drawn on its own. */""}
const pwE={io:(x)=>x<.5?4*x*x*x:1-Math.pow(-2*x+2,3)/2,out:(x)=>1-Math.pow(1-x,3),out5:(x)=>1-Math.pow(1-x,5),in:(x)=>x*x*x,lin:(x)=>x,sine:(x)=>.5-.5*Math.cos(Math.PI*x),back:(x)=>{const c=1.15;return 1+(c+1)*Math.pow(x-1,3)+c*Math.pow(x-1,2)}};
function pwThing(p){const o={p,keys:[]};
  o.at=(t)=>{let q=Object.assign({},o.p);for(const k of o.keys){if(t<=k.t)break;const x=Math.min(1,(t-k.t)/k.d),e=pwE[k.e||'io'](x);for(const n in k.to){const a=q[n]||0;q[n]=a+(k.to[n]-a)*e}if(k.arc)q.z=(q.z||0)+k.arc*Math.sin(Math.PI*pwE.sine(x));if(k.bend)q.k=(q.k||0)+k.bend*Math.sin(Math.PI*x)*Math.cos(x*4)}return q};
  o.go=(t,d,to,x)=>{o.keys.push(Object.assign({t,d,to},x));return o};return o}

${/* The paper: the invoice as the record holds it. Nothing on it that the record does not say. */""}
const pwHash=(s)=>{let h=2166136261;for(const c of s)h=Math.imul(h^c.charCodeAt(0),16777619);return h>>>0};
${/** The paper itself, with its fibres: made once, every sheet is printed on it. */ ""}
let pwBlank=null;
function pwStock(){if(pwBlank)return pwBlank;const w=760,h=1075,c=document.createElement('canvas');c.width=1024;c.height=1024;const x=c.getContext('2d',{alpha:false});x.scale(1024/w,1024/h);x.fillStyle='#fcfcfa';x.fillRect(0,0,w,h);
  let s=7;const rnd=()=>((s=Math.imul(s^(s>>>15),2246822519)+1|0)>>>0)/4294967296;for(let k=0;k<520;k++){const a=rnd()*w,b=rnd()*h,l=4+rnd()*12,g=rnd()*6.28;x.strokeStyle='rgba(70,80,80,'+(.012+rnd()*.03).toFixed(3)+')';x.beginPath();x.moveTo(a,b);x.lineTo(a+Math.cos(g)*l,b+Math.sin(g)*l);x.stroke()}return pwBlank=c}
function pwPaper(i,W,big){const w=760,h=1075,c=document.createElement('canvas');c.width=big?2048:1024;c.height=c.width;const x=c.getContext('2d');x.scale(c.width/w,c.height/h);const F='"Mona Sans",system-ui,sans-serif',ink='#0f1b26',soft='#5a6872';const r=pwHash(i.vendor);
  x.drawImage(pwStock(),0,0,w,h);
  const T=(t,a,b,sz,wt,col,al,st)=>{x.font=wt+' '+sz+'px '+F;try{x.fontStretch=st||'normal'}catch(e){}x.fillStyle=col||ink;x.textAlign=al||'left';x.fillText(t,a,b)};
  const fit=(t,max,sz,wt)=>{x.font=wt+' '+sz+'px '+F;while(x.measureText(t).width>max&&sz>14){sz-=1;x.font=wt+' '+sz+'px '+F}return sz};
  const col=['#17415c','#3a4a2f','#6b3b1f','#2f2f3d','#1f5a52'][r%5],L=64,R=w-64,v=r%3;
  ${/* A letterhead of the supplier's own. */""}
  if(v===0){x.fillStyle=col;x.fillRect(L,64,52,52);x.fillStyle='#fcfcfa';for(let k=0;k<4;k++)x.fillRect(L+9+k*9.5,75,5,30);T(i.vendor,L+72,100,fit(i.vendor,w-280,31,700),700,col)}
  else if(v===1){x.fillStyle=col;x.fillRect(0,0,w,20);T(i.vendor,L,104,fit(i.vendor,w-300,36,760),760,col)}
  else{x.strokeStyle=col;x.lineWidth=5;x.beginPath();x.arc(L+25,90,22,0,6.283);x.stroke();x.beginPath();x.arc(L+25,90,9,0,6.283);x.stroke();T(i.vendor,L+66,101,fit(i.vendor,w-290,30,660),660,col)}
  T(W.inv,R,100,26,500,soft,'right');
  const row=(k,t,y)=>{T(k,L,y,21,460,soft);T(t,L+205,y,fit(t,w-128-205,23,560),560,ink)};
  row(W.to,i.to,216);row(W.no,i.no,254);row(W.date,i.date,292);row(W.due,i.due,330);
  x.fillStyle='#d6dcdc';x.fillRect(L,386,w-128,2);
  T(W.total,L,446,24,460,soft);T(i.amount,L-4,548,fit(i.amount,w-128,96,720),720,ink,'left','expanded');
  x.fillStyle='#d6dcdc';x.fillRect(L,606,w-128,2);
  T(W.pay,L,664,21,460,soft);T(i.vendor,L,704,fit(i.vendor,w-128,27,560),560,ink);T(W.acc+' '+i.ending,L,764,30,600,ink);
  if(i.quote){x.font='500 26px '+F;const ws=i.quote.split(' ');let ln='',y=868;for(const q of ws){if(x.measureText(ln+q).width>w-150&&ln){T(ln,L,y,26,560,ink);y+=37;ln='';if(y>950){ln='';break}}ln+=q+' '}if(ln)T(ln,L,y,26,560,ink)}
  T(W.test,L,h-58,20,600,'#855200');T(i.no,R,h-58,19,460,soft,'right');
  x.strokeStyle='rgba(20,30,40,.10)';x.lineWidth=2;x.strokeRect(1,1,w-2,h-2);
  ${/* Where a red pencil goes: the very thing the check named. */""}
  const over=(t,a,sz,wt,st,y,hh)=>{x.font=wt+' '+sz+'px '+F;try{x.fontStretch=st}catch(e){}const l=x.measureText(t).width;return [(a+l/2)/w,y,(l/2+sz*.45+22)/w,hh]};
  const ring=i.point==='account'?over(W.acc+' '+i.ending,L,30,600,'normal',.7005,.0265):i.point==='number'?over(i.no,L+205,23,560,'normal',.2285,.024):i.point==='quote'?[.47,.825,.425,.072]:over(i.amount,L-4,fit(i.amount,w-128,96,720),720,'expanded',.482,.058);
  return {c,ring}}
`;
