// The film's drawing kit: one WebGL2 context, one camera model (the seal's own: src/ui/plate.ts), and no clock of its own.
// Everything is drawn from the time it is given, so any frame can be made alone, on any worker, in any order.
/* global PurserPlate, PurserSeal */
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v), lerp = (a, b, k) => a + (b - a) * k, seg = (t, a, b) => clamp((t - a) / (b - a));
const E = { io: (x) => (x < .5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2), out: (x) => 1 - (1 - x) ** 4, in: (x) => x * x * x, soft: (x) => x * x * (3 - 2 * x), sine: (x) => .5 - .5 * Math.cos(Math.PI * x), expo: (x) => (x >= 1 ? 1 : 1 - 2 ** (-11 * x)) };
/** keys: [time, value or list, ease into it]. Holds before the first and after the last. */
const track = (t, keys) => { if (t <= keys[0][0]) return keys[0][1]; for (let i = 1; i < keys.length; i++) if (t < keys[i][0]) { const [a, va] = keys[i - 1], [b, vb, e] = keys[i], k = (e || E.io)((t - a) / (b - a)); return Array.isArray(va) ? va.map((v, j) => lerp(v, vb[j], k)) : lerp(va, vb, k); } return keys[keys.length - 1][1]; };
/** A smooth path through its keys (monotone in time, no stop at a key): for a camera that never halts. */
const glide = (t, keys) => { const n = keys.length, at = (i) => keys[clamp(i, 0, n - 1)], L = Array.isArray(keys[0][1]), one = (j) => { const v = (i) => (L ? at(i)[1][j] : at(i)[1]); if (t <= keys[0][0]) return v(0); if (t >= keys[n - 1][0]) return v(n - 1); let i = 0; while (t >= keys[i + 1][0]) i++; const h = keys[i + 1][0] - keys[i][0], x = (t - keys[i][0]) / h, m = (q) => (q <= 0 || q >= n - 1 ? 0 : (v(q + 1) - v(q - 1)) / (keys[q + 1][0] - keys[q - 1][0])), a = v(i), b = v(i + 1); return (2 * x ** 3 - 3 * x * x + 1) * a + (x ** 3 - 2 * x * x + x) * h * m(i) + (3 * x * x - 2 * x ** 3) * b + (x ** 3 - x * x) * h * m(i + 1); }; return L ? keys[0][1].map((_, j) => one(j)) : one(0); };
const rng = (s) => () => { s = (s + 0x6d2b79f5) | 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const C = { paper: "#eef3f4", ink: "#0b1c2c", teal: "#007f78", night: "#07121d", tealNight: "#3fd0bf", bad: "#d1320a", badNight: "#ff6a3d", amber: "#a35a00", amberNight: "#f2b04a", white: "#ffffff" };

const Kit = (W, H, canvas) => {
  canvas.width = W; canvas.height = H;
  const gl = canvas.getContext("webgl2", { antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: true, alpha: true, depth: false }); if (!gl) throw Error("no WebGL2");
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const program = (g, [vs, fs]) => { const p = g.createProgram(); for (const [k, s] of [[g.VERTEX_SHADER, vs], [g.FRAGMENT_SHADER, fs]]) { const o = g.createShader(k); g.shaderSource(o, s); g.compileShader(o); if (!g.getShaderParameter(o, g.COMPILE_STATUS)) throw Error(g.getShaderInfoLog(o)); g.attachShader(p, o); } g.linkProgram(p); const at = {}; return { p, u: (n) => (n in at ? at[n] : (at[n] = g.getUniformLocation(p, n))), ready: () => true }; };
  const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
  // The picture is made in a texture, so that a last pass can turn it into the video's own planes.
  const mainT = gl.createTexture(), mainF = gl.createFramebuffer(), yT = gl.createTexture(), yF = gl.createFramebuffer();
  const target = (t, f, w, h) => { gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h); for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR); for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); };
  target(mainT, mainF, W, H); target(yT, yF, W / 4, H * 1.5); gl.filmTarget = mainF;

  const HASH = "float hash(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}";
  const CAMV = "uniform mat3 M;uniform vec3 T;uniform vec2 c,res;uniform float R,cam;vec4 see(vec3 p){vec3 q=M*(p-T);float w=(cam-q.z)/cam;return vec4((c/res*2.-1.)*w+R*q.xy*2./res,0.,w);}";
  const card = program(gl, [`#version 300 es
precision highp float;${CAMV}uniform mat3 B;uniform vec3 P;uniform vec2 size;uniform vec3 bend;uniform vec2 grid;out vec2 uv;out vec3 n;out vec3 at;
void main(){int i=gl_VertexID,row=i/int(grid.x*2.+4.),k=i%int(grid.x*2.+4.);k=clamp(k-1,0,int(grid.x)*2+1);vec2 g=vec2(float(k/2)/grid.x,(float(row)+float(k&1))/grid.y);
vec2 m=(uv=g-.5+0.)*(size+.02*size.x);uv=m/size+.5;vec2 s=uv*2.-1.;float z=bend.x*s.y*s.y+bend.y*s.x*s.x+bend.z*s.x*s.y;
vec3 du=vec3(size.x*.5,0.,bend.y*2.*s.x+bend.z*s.y),dv=vec3(0.,size.y*.5,bend.x*2.*s.y+bend.z*s.x);n=B*normalize(cross(du,dv));at=P+B*vec3(m,z);gl_Position=see(at);}`,
  `#version 300 es
precision highp float;in vec2 uv;in vec3 n;in vec3 at;uniform mat3 M;uniform sampler2D tex,tex2;uniform vec2 size;uniform vec4 rect;uniform float radius,alpha,shade,dim,slide,flat_,hollow,glint;uniform vec3 tint;uniform vec4 hl[4];uniform float hp[4];uniform vec3 hc;uniform float scan;uniform vec3 fog;uniform vec2 fade;out vec4 o;${HASH}
float box(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
void main(){vec2 p=(uv-.5)*size;float d=box(p,size*.5,radius),w=max(length(vec2(dFdx(d),dFdy(d))),1e-6),a=clamp(.5-d/w,0.,1.);if(hollow>0.&&d<-hollow)discard;if(a<=0.)discard;
vec2 q=vec2(uv.x,1.-uv.y);float x=q.x+slide;vec4 k;vec2 gx=dFdx(q)*(rect.zw-rect.xy),gy=dFdy(q)*(rect.zw-rect.xy);
if(flat_>.5)k=vec4(tint,1.);else if(slide>0.&&x>1.)k=textureGrad(tex2,vec2(x-1.,q.y),dFdx(q),dFdy(q));else k=textureGrad(tex,mix(rect.xy,rect.zw,vec2(x,q.y)),gx,gy);
for(int i=0;i<4;i++)if(hp[i]>0.){vec4 h=hl[i];h.z=mix(h.x,h.z,hp[i]);vec2 cc=(h.xy+h.zw)*.5,hb=(h.zw-h.xy)*.5;float e=box((q-cc)*size,hb*size,min(.012,hb.x*size.x)),z=max(fwidth(e),1e-6);k.rgb=mix(k.rgb,k.rgb*hc,clamp(.5-e/z,0.,1.));}
if(scan>-1.){float e=abs(q.y-scan)*size.y,z=max(fwidth(q.y)*size.y,1e-6);k.rgb=mix(k.rgb,vec3(0.,.498,.47),clamp((.0045-e)/z+.5,0.,1.)*step(0.,scan)*step(scan,1.));}
vec3 nn=normalize(n);if(!gl_FrontFacing)nn=-nn;vec3 L=normalize(vec3(-.36,.46,.80));float l=dot(nn,L)/L.z;if(shade>0.){k.rgb*=mix(vec3(1.),mix(vec3(.62,.72,.76),vec3(1.),clamp(.30+.70*l,0.,1.)),shade);if(!gl_FrontFacing)k.rgb=mix(k.rgb,vec3(.93,.95,.955),.94);}
if(glint>-9.)k.rgb+=k.a*.30*exp(-pow((uv.x*.9+uv.y*.35-glint)/.07,2.));
k.rgb=mix(k.rgb,fog*k.a,dim);if(fade.x>0.)a*=smoothstep(0.,fade.x,1.-q.y);if(fade.y>0.)a*=smoothstep(0.,fade.y,q.y);
a*=alpha;o=vec4(k.rgb*a,k.a*a);o.rgb+=(hash(gl_FragCoord.xy)-.5)/255.*o.a;}`]);
  const shadow = program(gl, [`#version 300 es
precision highp float;${CAMV}uniform vec3 P;uniform vec2 half_;uniform float soft,turn;out vec2 q;void main(){vec2 s=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;q=s*(half_+soft*2.6);float a=cos(turn),b=sin(turn);gl_Position=see(P+vec3(a*q.x-b*q.y,b*q.x+a*q.y,0.));}`,
  `#version 300 es
precision highp float;in vec2 q;uniform vec2 half_;uniform float soft,dark;uniform vec3 col;out vec4 o;${HASH}float er(float x){x=clamp(x,-3.,3.);return tanh(x*1.2);}
void main(){vec2 a=(q+half_)/soft,b=(q-half_)/soft;float s=(er(a.x)-er(b.x))*(er(a.y)-er(b.y))*.25*dark;s+=(hash(gl_FragCoord.xy+3.)-.5)/255.;o=vec4(col*clamp(s,0.,1.),clamp(s,0.,1.));}`]);
  const sprite = program(gl, [`#version 300 es
uniform vec4 at;uniform vec2 res;out vec2 uv;void main(){vec2 s=vec2(gl_VertexID&1,gl_VertexID>>1);uv=s;vec2 p=mix(at.xy,at.zw,s)/res*2.-1.;gl_Position=vec4(p.x,-p.y,0.,1.);}`,
  `#version 300 es
precision highp float;in vec2 uv;uniform sampler2D tex;uniform float alpha;uniform vec2 res,clip;out vec4 o;void main(){float y=res.y-gl_FragCoord.y;o=texture(tex,uv)*alpha*clamp(y-clip.x+.5,0.,1.)*clamp(clip.y-y+.5,0.,1.);}`]);
  const plain = program(gl, [`#version 300 es
void main(){gl_Position=vec4(vec2(gl_VertexID&1,gl_VertexID>>1)*4.-1.,0,1);}`, `#version 300 es
precision highp float;uniform vec3 col;uniform float alpha;out vec4 o;${HASH}void main(){o=vec4(clamp(col+(hash(gl_FragCoord.xy)-.5)/255.,0.,1.),1.)*alpha;}`]);
  // Evening sun through a window, on the table: four panes with soft edges.
  const panes = program(gl, [`#version 300 es
precision highp float;${CAMV}out vec2 q;void main(){q=(vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.)*9.;gl_Position=see(vec3(q,0.));}`, `#version 300 es
precision highp float;in vec2 q;uniform vec2 off,k;uniform float on,soft;uniform vec3 sun;out vec4 o;${HASH}float b(float x,float a,float c){return smoothstep(a-soft,a+soft,x)*(1.-smoothstep(c-soft,c+soft,x));}
void main(){vec2 p=q-off;p.x-=p.y*k.x;p.y*=k.y;float x=b(p.x,-1.05,-.05)+b(p.x,.05,1.05),y=b(p.y,-1.3,-.05)+b(p.y,.05,1.3);float a=x*y*on;a+=(hash(gl_FragCoord.xy)-.5)/255.;o=vec4(sun*a,a);}`]);
  const yuv = program(gl, [`#version 300 es
void main(){gl_Position=vec4(vec2(gl_VertexID&1,gl_VertexID>>1)*4.-1.,0,1);}`, `#version 300 es
precision highp float;uniform sampler2D tex;uniform vec2 res;out vec4 o;
float Y(vec2 p){return dot(texelFetch(tex,ivec2(p.x,res.y-1.-p.y),0).rgb,vec3(.2126,.7152,.0722));}
vec3 A(vec2 p){return texture(tex,vec2((p.x*2.+1.)/res.x,1.-(p.y*2.+1.)/res.y)).rgb;}
float U(vec2 p,bool v){vec3 k=A(p);float y=dot(k,vec3(.2126,.7152,.0722));return (v?(k.r-y)/1.5748:(k.b-y)/1.8556)*224./255.+128./255.;}
void main(){vec2 f=floor(gl_FragCoord.xy);float x=f.x*4.;if(f.y<res.y){o=vec4(Y(vec2(x,f.y)),Y(vec2(x+1.,f.y)),Y(vec2(x+2.,f.y)),Y(vec2(x+3.,f.y)))*219./255.+16./255.;return;}
float r=f.y-res.y;bool v=r>=res.y*.25;if(v)r-=res.y*.25;float n=res.x*.5,i=r*res.x+x;vec2 p=vec2(mod(i,n),floor(i/n));o=vec4(U(p,v),U(p+vec2(1,0),v),U(p+vec2(2,0),v),U(p+vec2(3,0),v));}`]);
  const none = gl.createVertexArray();

  const texture = (src, { mips = true, wrap = false } = {}) => {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    if (mips) gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); if (mips && aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE); return { t, w: src.width, h: src.height };
  };

  // ---- The camera: what it looks at stands at (cx, cy) of the picture; R: pixels for one unit there; rx, ry, rz: the world's turn. ----
  let V = null; const turn = (rx, ry, rz) => { const a = Math.cos(rx), b = Math.sin(rx), d = Math.cos(ry), e = Math.sin(ry), f = Math.cos(rz), g = Math.sin(rz), m = [d, -e * b, -e * a, 0, a, -b, e, d * b, d * a]; return new Float32Array([m[0] * f + m[3] * g, m[1] * f + m[4] * g, m[2] * f + m[5] * g, -m[0] * g + m[3] * f, -m[1] * g + m[4] * f, -m[2] * g + m[5] * f, m[6], m[7], m[8]]); };
  const camera = (v) => { V = { cx: .5, cy: .5, R: 1, x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, cam: 7, ...v }; V.M = turn(V.rx, V.ry, V.rz); V.px = V.cx * W; V.py = H - V.cy * H; V.Rp = V.R * Math.min(W, H); return V; };
  /** A place in the world, in the picture's pixels from the top left. */
  const place = (x, y, z = 0) => { const m = V.M, a = x - V.x, b = y - V.y, d = z - V.z, X = m[0] * a + m[3] * b + m[6] * d, Y = m[1] * a + m[4] * b + m[7] * d, Z = m[2] * a + m[5] * b + m[8] * d, k = V.cam / (V.cam - Z); return [V.px + V.Rp * X * k, H - V.py - V.Rp * Y * k, k]; };
  const eye = (g) => { gl.uniformMatrix3fv(g.u("M"), false, V.M); gl.uniform3f(g.u("T"), V.x, V.y, V.z); gl.uniform2f(g.u("c"), V.px, V.py); gl.uniform2f(g.u("res"), W, H); gl.uniform1f(g.u("R"), V.Rp); gl.uniform1f(g.u("cam"), V.cam); };
  const begin = (g, vao = none) => { gl.bindFramebuffer(gl.FRAMEBUFFER, mainF); gl.viewport(0, 0, W, H); gl.disable(gl.SCISSOR_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(g.p); gl.bindVertexArray(vao); };
  const fill = (col, alpha = 1) => { if (alpha <= 0) return; begin(plain); gl.uniform3fv(plain.u("col"), typeof col === "string" ? rgb(col) : col); gl.uniform1f(plain.u("alpha"), alpha); gl.drawArrays(gl.TRIANGLES, 0, 3); };
  let nightly = false; const theme = (night) => { nightly = night; };
  /** The soft shadow of a flat thing on the plane z = on: the higher it hangs, the wider and lighter. */
  const cast = (o) => {
    const { x, y, z = 0, w, h, rz = 0, rx = 0, ry = 0, on = 0, dark = 1, spread = 1 } = o, up = Math.max(0, z - on), a = (nightly ? .62 : .30) * dark * (o.alpha ?? 1) / (1 + up * 1.5); if (a < .004) return;
    begin(shadow); eye(shadow); gl.uniform3f(shadow.u("P"), x + up * .62, y - up * .80, on + .0004); gl.uniform2f(shadow.u("half_"), w / 2 * Math.abs(Math.cos(ry)), h / 2 * Math.abs(Math.cos(rx))); gl.uniform1f(shadow.u("soft"), (.012 + up * .30) * spread); gl.uniform1f(shadow.u("turn"), rz); gl.uniform1f(shadow.u("dark"), a); gl.uniform3fv(shadow.u("col"), nightly ? [0, .008, .018] : [.07, .23, .29]); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
  const FLAT = new Float32Array(16), HP = new Float32Array(4);
  const slab = (o) => {
    const { x, y, z = 0, w, h, rx = 0, ry = 0, rz = 0, bend = null, tex = null } = o; if ((o.alpha ?? 1) <= .002) return; begin(card); eye(card);
    const [a, b] = [Math.cos(rx), Math.sin(rx)], [d, e] = [Math.cos(ry), Math.sin(ry)], [f, g] = [Math.cos(rz), Math.sin(rz)]; // Rz Ry Rx, as columns
    gl.uniformMatrix3fv(card.u("B"), false, [f * d, g * d, -e, f * e * b - g * a, g * e * b + f * a, d * b, f * e * a + g * b, g * e * a - f * b, d * a]); gl.uniform3f(card.u("P"), x, y, z); gl.uniform2f(card.u("size"), w, h);
    const bent = bend && (Math.abs(bend[0]) + Math.abs(bend[1]) + Math.abs(bend[2]) > 1e-4), gx = bent ? 18 : 1, gy = bent ? 24 : 1; gl.uniform3fv(card.u("bend"), bend || [0, 0, 0]); gl.uniform2f(card.u("grid"), gx, gy);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex ? tex.t : null); gl.uniform1i(card.u("tex"), 0); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, o.tex2 ? o.tex2.t : null); gl.uniform1i(card.u("tex2"), 1);
    gl.uniform4fv(card.u("rect"), o.rect || [0, 0, 1, 1]); gl.uniform1f(card.u("radius"), o.radius ?? .004); gl.uniform1f(card.u("alpha"), o.alpha ?? 1); gl.uniform1f(card.u("shade"), o.shade ?? 1); gl.uniform1f(card.u("dim"), o.dim ?? 0); gl.uniform3fv(card.u("fog"), rgb(o.fog || C.night)); gl.uniform1f(card.u("slide"), o.slide ?? 0); gl.uniform1f(card.u("flat_"), tex ? 0 : 1); gl.uniform1f(card.u("hollow"), o.hollow ?? 0); gl.uniform1f(card.u("glint"), o.glint ?? -10); gl.uniform3fv(card.u("tint"), o.tint ? (typeof o.tint === "string" ? rgb(o.tint) : o.tint) : [1, 1, 1]); gl.uniform2fv(card.u("fade"), o.fade || [0, 0]);
    HP.fill(0); (o.marks || []).forEach((m, i) => { FLAT.set(m.at, i * 4); HP[i] = m.on; }); gl.uniform4fv(card.u("hl"), FLAT); gl.uniform1fv(card.u("hp"), HP); gl.uniform3fv(card.u("hc"), o.markTint || [.70, .915, .885]); gl.uniform1f(card.u("scan"), o.scan ?? -2);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, (gx * 2 + 4) * gy);
  };
  const sheet = (o) => { cast(o); slab(o); };

  // ---- Words. Each word is drawn once, and rises from behind its own line. ----
  const words = new Map(), measure = document.createElement("canvas").getContext("2d"), font = (px, weight) => `${weight} ${px}px Mona`;
  const setFont = (g, px, weight, track_, stretch) => { g.font = font(px, weight); g.fontStretch = stretch; g.letterSpacing = `${track_ * px}px`; };
  const word = (s, px, weight, col, track_ = -.045, stretch = "semi-expanded") => {
    const k = [s, px, weight, col, track_, stretch].join("|"); let w = words.get(k); if (w) return w; setFont(measure, px, weight, track_, stretch); const wide = measure.measureText(s).width, pad = Math.ceil(px * .12), c = document.createElement("canvas"); c.width = Math.ceil(wide + pad * 2); c.height = Math.ceil(px * 1.36);
    const g = c.getContext("2d"); setFont(g, px, weight, track_, stretch); g.fillStyle = col; g.fillText(s, pad, px * 1.0); w = { ...texture(c, { mips: false }), pad, wide, px }; words.set(k, w); return w;
  };
  const put = (w, x, y, k = 1, alpha = 1, clip = [-1e5, 1e5]) => { if (alpha <= 0) return; begin(sprite); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, w.t); gl.uniform1i(sprite.u("tex"), 0); gl.uniform4f(sprite.u("at"), x - (w.pad || 0) * k, y - (w.px || 0) * k, x - (w.pad || 0) * k + w.w * k, y - (w.px || 0) * k + w.h * k); gl.uniform2f(sprite.u("res"), W, H); gl.uniform1f(sprite.u("alpha"), alpha); gl.uniform2fv(sprite.u("clip"), clip); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
  /** say(t, lines, {x, y, px, in, out, col}): y is the first baseline; align left, center. */
  const say = (t, lines, o) => {
    const { x, y, px, col = C.ink, weight = 720, gap = .98, stagger = .065, align = "left", rise = .62 } = o; if (t < o.in - .01 || o.out !== undefined && t > o.out + .6) return; let n = 0;
    lines.forEach((line, i) => { const ws = line.split(" "), P = Math.round(px), sp = P * .215, W_ = ws.map((s) => word(s, P, weight, col)), all = W_.reduce((s, w) => s + w.wide, 0) + sp * (ws.length - 1); let at = align === "center" ? x - all / 2 : x; const base = y + i * P * gap;
      for (const w of W_) { const a = E.expo(seg(t, o.in + n * stagger, o.in + n * stagger + rise * 1.25)), b = o.out === undefined ? 0 : E.in(seg(t, o.out + n * .018, o.out + n * .018 + .24)); if (a > 0 && b < 1) put(w, at, base + (1 - a) * P * 1.12 - b * P * 1.12, 1, 1, [base - P * .92, base + P * .27]); at += w.wide + sp; n++; } });
  };

  // ---- The seal and the pen: the site's own (src/ui/plate.ts). ----
  const { Plate, Pen, SHADERS, QUILL } = PurserPlate, inks = {}; const colours = (night) => { if (!inks[night]) { document.documentElement.dataset.theme = night ? "dark" : "light"; inks[night] = Plate.look(PurserSeal.kit.inks()); } return inks[night]; };
  let plate = null, pathNow = null, terms = ""; const HOLE = .725, HUB = .585, hand = { size: 1.56, shrt: 1.28, lean: 42, mark: 1 };
  const seal = (p, o) => { if (!plate) plate = Plate.make(canvas, gl, program, SHADERS, QUILL); const k = o.sha + (o.asked || "") + (o.keys || "ab"); if (k !== terms) { terms = k; plate.terms(o.sha, o.asked || o.sha, o.keys || "ab"); } gl.filmTarget = mainF; plate.draw(p, { x: o.x, y: o.y, R: o.R, w: W, h: H, dpr: 1, hub: HUB, hole: HOLE, small: false, map: o.map || 4096 }, colours(!!o.night)); };
  const sealPath = (sha, keys = "ab") => { const k = sha + keys; if (!pathNow || pathNow.k !== k) pathNow = { k, f: Plate.pathOf(sha, keys, HOLE) }; return pathNow.f; };
  let penKit = null; const pen = (s, night = false) => { if (!penKit) penKit = Pen.make(gl, program, SHADERS, QUILL); gl.bindFramebuffer(gl.FRAMEBUFFER, mainF); gl.viewport(0, 0, W, H); const lx = Math.cos(2.24) * 4.4, ly = Math.sin(2.24) * 4.4; penKit.draw({ W, H, R: V.Rp, cx: V.px, cy: V.py, cam: V.cam, dark: night ? 1 : 0, M: V.M, light: new Float32Array([lx, ly, 3.7]), hub: -1 }, { on: 1, roll: 0, press: 0, shrt: 1, mark: 1, ...s, x: s.x - V.x, y: s.y - V.y, h: (s.h || 0) - V.z }); };

  const window_ = (o) => { begin(panes); eye(panes); gl.uniform2fv(panes.u("off"), o.off); gl.uniform2fv(panes.u("k"), o.k); gl.uniform1f(panes.u("on"), o.on); gl.uniform1f(panes.u("soft"), o.soft); gl.uniform3fv(panes.u("sun"), rgb(o.sun)); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
  /** Another canvas (the globe's), laid over the whole picture. */
  let overT = null; const over = (c, alpha = 1) => { if (!overT) overT = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, overT); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR); for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE); put({ t: overT, w: W, h: H }, 0, 0, 1, alpha); };

  const bytes = new Uint8Array(W * H * 1.5);
  /** The finished picture as the video wants it: planes Y, U, V (BT.709, limited range), eight bits. */
  const planes = () => { gl.disable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, yF); gl.viewport(0, 0, W / 4, H * 1.5); gl.useProgram(yuv.p); gl.bindVertexArray(none); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, mainT); gl.uniform1i(yuv.u("tex"), 0); gl.uniform2f(yuv.u("res"), W, H); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.readPixels(0, 0, W / 4, H * 1.5, gl.RGBA, gl.UNSIGNED_BYTE, bytes); return bytes; };
  const still = () => { const d = new Uint8ClampedArray(W * H * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, mainF); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, d); const c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d"), im = g.createImageData(W, H); for (let y = 0; y < H; y++) im.data.set(d.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4); g.putImageData(im, 0, 0); return c; };
  return { W, H, gl, tall: W < H, texture, camera, place, fill, theme, cast, slab, sheet, say, word, put, seal, sealPath, pen, window: window_, over, planes, still, Plate, setFont, HUB, HZ: Plate.G.HZ, hand, view: () => V };
};
