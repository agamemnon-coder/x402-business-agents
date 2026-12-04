// Purser OS Home: the trust globe in WebGL (three.js r170, vendored in the image and served by the shell itself:
// appliance/pins/three.json). The same Earth as Purser Security's trust globe (docs/assets/security/trust-globe.html):
// a dot matrix from the Natural Earth land mask, a dark glass ocean, an atmosphere, bloom, arcs with messages on them,
// and labels that follow their nodes with leader lines to cards beside the globe.
//
// Nothing here decides a colour: app.js calls PurserGlobe3D.set({ n2, n1, cloud, rekor, ots, n3 }) with "up", "down" or
// "unknown" from the live answers (purser-status, the notary link, the egress proxy, Purser Cloud's own report of the
// public logs); a node is green only when that answer says so. Built with the DOM API only (the page's CSP requires
// Trusted Types and allows none). prefers-reduced-motion: one still frame, redrawn only when a state changes.
// Light on the X1's Arc iGPU: at most 1.5 device pixels, 30 frames a second, paused when Home is not shown.
/* global document, window, matchMedia, ResizeObserver, Event */
import * as THREE from "/vendor/three/three.module.min.js";
import { EffectComposer } from "/vendor/three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "/vendor/three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "/vendor/three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "/vendor/three/addons/postprocessing/OutputPass.js";
import { OrbitControls } from "/vendor/three/addons/controls/OrbitControls.js";
import { LAND } from "/globe-data.js";

const COL = { up: "#34d399", down: "#f87171", unknown: "#8b95aa", link: "#6ea8ff" };
const NS = "http://www.w3.org/2000/svg";
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The nodes: the two notaries at their countries, Purser Cloud above (Cloudflare's edge has no one place), the logs on an orbit. */
const NODES = [
  { id: "n2", lat: 52.37, lon: 4.9 },
  { id: "n1", lat: 48.86, lon: 2.35 },
  { id: "n3", lat: 50.11, lon: 8.68, optional: true },
  { id: "cloud", hub: true },
  { id: "rekor", orbit: 28 },
  { id: "ots", orbit: 58 },
];
const ARCS = [["n2", "n1"], ["n2", "cloud"], ["n1", "cloud"], ["cloud", "rekor"], ["cloud", "ots"], ["n3", "n1"], ["n3", "cloud"]];

function webglAvailable() {
  try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; }
}

function mount(wrap) {
  if (wrap.__globe) return wrap.__globe;
  const canvas = document.createElement("canvas");
  canvas.className = "g3d";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Trust network: this ThinkPad (N2), N1, Purser Cloud and the public logs, each with its live state");
  const leaders = document.createElementNS(NS, "svg");
  leaders.setAttribute("class", "g3d-leaders");
  leaders.setAttribute("aria-hidden", "true");
  wrap.insertBefore(leaders, wrap.firstChild);
  wrap.insertBefore(canvas, wrap.firstChild);

  let W = Math.max(320, wrap.clientWidth), H = Math.max(320, wrap.clientHeight);
  const DPR = Math.min(window.devicePixelRatio || 1, 1.5);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power", preserveDrawingBuffer: false });
  renderer.setPixelRatio(DPR);
  renderer.setSize(W, H, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  // The trust globe's sky: a radial gradient, drawn once (the canvas is opaque under bloom, so it carries its own).
  scene.background = (() => {
    const c = document.createElement("canvas"); c.width = 512; c.height = 320; const g = c.getContext("2d");
    const gr = g.createRadialGradient(290, 150, 10, 290, 150, 430);
    gr.addColorStop(0, "#0b1530"); gr.addColorStop(0.5, "#060a16"); gr.addColorStop(1, "#03050a");
    g.fillStyle = gr; g.fillRect(0, 0, 512, 320);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const camera = new THREE.PerspectiveCamera(28, W / H, 0.1, 100);
  // The globe sits left of the cards' column: a view offset moves its centre to 40 % of the width.
  const frameCamera = () => {
    camera.aspect = W / H;
    camera.position.set(0, 0.42, 5.5);
    camera.lookAt(0, 0, 0);
    camera.setViewOffset(W, H, -0.035 * W, 0.03 * H, W, H);
    camera.updateProjectionMatrix();
  };
  frameCamera();

  const LIGHT = new THREE.Vector3(-0.55, 0.62, 0.75).normalize();
  const world = new THREE.Group(); scene.add(world);
  const earth = new THREE.Group(); world.add(earth);
  earth.quaternion.copy(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), THREE.MathUtils.degToRad(30))
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(-12))));
  const ll = (lat, lon, r = 1) => { const a = THREE.MathUtils.degToRad(lat), b = THREE.MathUtils.degToRad(lon); return new THREE.Vector3(r * Math.cos(a) * Math.sin(b), r * Math.sin(a), r * Math.cos(a) * Math.cos(b)); };

  // The ocean: dark glass, a faint graticule, a rim.
  earth.add(new THREE.Mesh(new THREE.SphereGeometry(1, 128, 96), new THREE.ShaderMaterial({
    uniforms: { uLight: { value: LIGHT } },
    vertexShader: "varying vec3 vN; varying vec3 vW; varying vec3 vO; void main(){ vO = normal; vN = normalize(mat3(modelMatrix)*normal); vec4 w = modelMatrix*vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }",
    fragmentShader: `uniform vec3 uLight; varying vec3 vN; varying vec3 vW; varying vec3 vO;
      void main(){
        vec3 n = normalize(vN), v = normalize(cameraPosition - vW);
        float l = dot(n, uLight), day = smoothstep(-0.2, 0.9, l);
        float fr = pow(1.0 - max(dot(n, v), 0.0), 2.6);
        vec3 col = mix(vec3(0.0016,0.0028,0.0070), vec3(0.0065,0.0130,0.0300), day);
        vec3 h = normalize(uLight + v); col += vec3(0.45,0.62,1.0) * pow(max(dot(n,h),0.0), 90.0) * 0.06 * step(0.0,l);
        float lat = asin(clamp(vO.y,-1.,1.)), lon = atan(vO.x, vO.z);
        float g1 = abs(fract(lat / 0.2617994 + 0.5) - 0.5) / fwidth(lat / 0.2617994);
        float g2 = abs(fract(lon / 0.2617994 + 0.5) - 0.5) / fwidth(lon / 0.2617994);
        col += vec3(0.30,0.45,0.85) * (1.0 - min(min(g1, g2), 1.0)) * 0.014 * (0.3 + day);
        col += mix(vec3(0.10,0.22,0.70), vec3(0.15,0.60,0.55), 0.25) * fr * (0.10 + 0.22 * day);
        gl_FragColor = vec4(col, 1.0);
      }`,
  })));

  // Land: a dot matrix from the Natural Earth mask (public domain).
  const grid = new Uint8Array(LAND.cols * LAND.rows);
  LAND.rle.split("|").forEach((row, r) => { let c = 0, v = 0; for (const t of row.split(",")) { const n = parseInt(t, 36); if (v) grid.fill(1, r * LAND.cols + c, r * LAND.cols + c + n); c += n; v ^= 1; } });
  const landAt = (lat, lon) => grid[Math.min(LAND.rows - 1, Math.max(0, Math.floor((90 - lat) / LAND.step))) * LAND.cols + Math.min(LAND.cols - 1, Math.max(0, Math.floor((lon + 180) / LAND.step)))] === 1;
  const STEP = 0.7, dots = [];
  for (let lat = -84; lat <= 84; lat += STEP) {
    const n = Math.max(1, Math.round((360 * Math.cos(THREE.MathUtils.degToRad(lat))) / STEP));
    for (let k = 0; k < n; k++) { const lon = -180 + (k + 0.5 * (Math.round(lat / STEP) & 1)) * (360 / n); if (landAt(lat, lon)) dots.push([lat, lon]); }
  }
  const land = new THREE.InstancedMesh(new THREE.CircleGeometry(STEP * 0.0062, 8), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uLight: { value: LIGHT } },
    vertexShader: `uniform vec3 uLight; varying float vL; varying float vF; varying vec3 vC;
      void main(){ vec4 wc = modelMatrix * instanceMatrix * vec4(0.,0.,0.,1.); vec3 n = normalize(wc.xyz);
        vL = dot(n, uLight); vF = dot(n, normalize(cameraPosition - wc.xyz)); vC = instanceColor;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }`,
    fragmentShader: "varying float vL; varying float vF; varying vec3 vC; void main(){ float day = smoothstep(-0.30, 0.80, vL); gl_FragColor = vec4(vC * (0.10 + 0.62 * day), smoothstep(0.0, 0.22, vF)); }",
  }), dots.length);
  const dummy = new THREE.Object3D(), tint = new THREE.Color(), hi = new THREE.Color(0.8, 0.88, 1.0), teal = new THREE.Color(0.30, 0.78, 0.70);
  const homes = NODES.filter((n) => n.lat !== undefined && !n.optional).map((n) => ll(n.lat, n.lon));
  dots.forEach(([lat, lon], i) => {
    const p = ll(lat, lon, 1.0015); dummy.position.copy(p); dummy.lookAt(p.clone().multiplyScalar(2)); dummy.updateMatrix(); land.setMatrixAt(i, dummy.matrix);
    const glow = Math.max(0, ...homes.map((v) => 1 - v.distanceTo(p) / 0.16));
    tint.setRGB(0.36, 0.50, 0.92).lerp(teal, 0.18 + 0.12 * Math.sin(lon * 0.05 + lat * 0.08)).lerp(hi, glow * 0.45);
    land.setColorAt(i, tint);
  });
  earth.add(land);

  // The atmosphere: a back-side halo and a thin front rim, additive.
  const atmo = (r, side, pow, k) => new THREE.Mesh(new THREE.SphereGeometry(r, 72, 48), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side, blending: THREE.AdditiveBlending, uniforms: { uLight: { value: LIGHT } },
    vertexShader: "varying vec3 vN; varying vec3 vW; void main(){ vN = normalize(mat3(modelMatrix)*normal); vec4 w = modelMatrix*vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }",
    fragmentShader: `uniform vec3 uLight; varying vec3 vN; varying vec3 vW;
      void main(){ vec3 v = normalize(cameraPosition - vW); float d = dot(normalize(vN), v);
        float i = ${side === THREE.BackSide ? `pow(max(0.0, 0.62 + d), ${pow.toFixed(1)})` : `pow(1.0 - max(d, 0.0), ${pow.toFixed(1)})`};
        float day = 0.45 + 0.55 * smoothstep(-0.5, 0.8, dot(normalize(vW), uLight));
        gl_FragColor = vec4(mix(vec3(0.22,0.45,1.0), vec3(0.25,0.85,0.75), 0.22) * i * ${k.toFixed(2)} * day, 1.0); }`,
  }));
  world.add(atmo(1.14, THREE.BackSide, 5.5, 1.1));
  world.add(atmo(1.003, THREE.FrontSide, 3.2, 0.30));

  // Stars, fixed (a seeded generator: the same sky every time).
  {
    const n = 700, pos = new Float32Array(n * 3); let s = 11; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) { const v = new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize().multiplyScalar(30 + r() * 20); pos.set([v.x, v.y, v.z], i * 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x8fa6d8, size: 0.06, transparent: true, opacity: 0.5, depthWrite: false })));
  }

  // Nodes: a hot core, a halo, a beam and two pulse rings on the surface; a torus around the floating ones.
  const glowTex = (() => {
    const c = document.createElement("canvas"); c.width = c.height = 128; const g = c.getContext("2d"); const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.18, "rgba(255,255,255,.55)"); gr.addColorStop(0.45, "rgba(255,255,255,.12)"); gr.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const ORBIT_R = 1.42, TILT = new THREE.Euler(THREE.MathUtils.degToRad(13), 0, THREE.MathUtils.degToRad(16));
  const orbitPos = (deg) => new THREE.Vector3(Math.cos(THREE.MathUtils.degToRad(deg)) * ORBIT_R, 0, Math.sin(THREE.MathUtils.degToRad(deg)) * ORBIT_R).applyEuler(TILT);
  {
    const pts = []; for (let i = 0; i <= 200; i++) pts.push(orbitPos((i / 200) * 360));
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: 0x6f8fd6, dashSize: 0.03, gapSize: 0.025, transparent: true, opacity: 0.38, depthWrite: false }));
    line.computeLineDistances(); world.add(line);
  }
  const state = { n2: "unknown", n1: "unknown", n3: "absent", cloud: "unknown", rekor: "unknown", ots: "unknown" };
  const hot = (hex, k) => new THREE.Color(hex).multiplyScalar(k);
  const nodes = {}, pulses = [];
  for (const n of NODES) {
    const g = new THREE.Group(), surface = n.lat !== undefined;
    const p = surface ? ll(n.lat, n.lon, 1.004) : n.hub ? new THREE.Vector3(0.48, 1.04, 0.5) : orbitPos(n.orbit);
    g.position.copy(p); (surface ? earth : world).add(g);
    if (surface) g.lookAt(p.clone().multiplyScalar(2));
    const big = n.hub ? 1.5 : surface ? 1 : 1.15;
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.0125 * big, 20, 14), new THREE.MeshBasicMaterial({ toneMapped: false }));
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
    halo.scale.setScalar(0.085 * big); g.add(core, halo);
    const parts = { g, core, halo, rings: [], beam: null, torus: null, surface };
    if (surface) {
      const beamMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uC: { value: new THREE.Color() } },
        vertexShader: "varying float vY; void main(){ vY = position.y / 0.22 + 0.5; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }",
        fragmentShader: "uniform vec3 uC; varying float vY; void main(){ gl_FragColor = vec4(uC * pow(1.0 - vY, 1.6), 1.0); }" });
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.0018, 0.0018, 0.22, 8, 1, true), beamMat);
      beam.rotation.x = Math.PI / 2; beam.position.z = 0.11; g.add(beam); parts.beam = beam;
      for (let k = 0; k < 2; k++) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.018, 0.0215, 48), new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
        g.add(ring); parts.rings.push(ring); pulses.push({ ring, phase: k * 0.5 + (n.id === "n2" ? 0.25 : 0) });
      }
    } else {
      const torus = new THREE.Mesh(new THREE.TorusGeometry(0.03 * big, 0.0016, 8, 48), new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, opacity: 0.8 }));
      torus.rotation.x = Math.PI / 2.4; g.add(torus); parts.torus = torus;
    }
    nodes[n.id] = parts;
  }

  // Arcs: a tube with a travelling head (the messages: co-signatures, the link, the anchors) and a bead on it.
  scene.updateMatrixWorld(true);
  const local = (id) => world.worldToLocal(nodes[id].g.getWorldPosition(new THREE.Vector3()));
  const arcs = ARCS.map(([a, b], i) => {
    const A = local(a), B = local(b), mid = A.clone().add(B).multiplyScalar(0.5), len = A.distanceTo(B);
    const curve = new THREE.QuadraticBezierCurve3(A, mid.clone().normalize().multiplyScalar(Math.max(mid.length(), 1) + 0.16 + len * 0.32), B);
    const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uT: { value: 0 }, uA: { value: new THREE.Color() }, uB: { value: new THREE.Color() }, uOn: { value: 1 }, uPhase: { value: i * 0.17 } },
      vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }",
      fragmentShader: `uniform float uT; uniform vec3 uA; uniform vec3 uB; uniform float uOn; uniform float uPhase; varying vec2 vUv;
        void main(){ float t = vUv.x; vec3 c = mix(uA, uB, t); float head = fract(uT * 0.16 + uPhase), d = t - head;
          float trail = (d < 0.0) ? exp(d * 9.0) : exp(-d * 120.0);
          float a = uOn > 0.5 ? 0.30 + trail * 1.6 : 0.34 * step(0.45, fract(t * 46.0));
          gl_FragColor = vec4(c * a, 1.0); }` });
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 160, 0.0024, 8, false), mat);
    world.add(tube);
    const bead = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }));
    bead.scale.setScalar(0.045); world.add(bead);
    return { a, b, curve, mat, tube, bead };
  });

  function paint() {
    for (const n of NODES) {
      const s = state[n.id], parts = nodes[n.id], absent = s === "absent";
      parts.g.visible = !absent;
      if (absent) continue;
      const col = COL[s] || COL.unknown, live = s === "up";
      parts.core.material.color.copy(hot(col, live ? 3.2 : 1.6));
      parts.halo.material.color.copy(hot(col, live ? 0.9 : 0.45));
      if (parts.beam) { parts.beam.material.uniforms.uC.value.copy(hot(col, live ? 2.2 : 0.8)); parts.beam.visible = s !== "unknown"; }
      for (const r of parts.rings) { r.material.color.copy(hot(col, 2.0)); r.visible = live; }
      if (parts.torus) parts.torus.material.color.copy(hot(col, live ? 1.8 : 0.9));
    }
    for (const a of arcs) {
      const sa = state[a.a], sb = state[a.b], on = sa === "up" && sb === "up";
      const hide = sa === "absent" || sb === "absent";
      a.tube.visible = !hide; a.bead.visible = !hide && on && !reduce;
      a.mat.uniforms.uOn.value = on ? 1 : 0;
      const ca = sa === "down" || sb === "down" ? COL.down : on ? COL.link : COL.unknown;
      a.mat.uniforms.uA.value.copy(hot(ca, 1)); a.mat.uniforms.uB.value.copy(hot(on ? COL.up : ca, 1));
      a.bead.material.color.copy(hot(COL.up, 2.4));
    }
  }

  // Cards beside the globe: one per node, in a column, sorted by the node's height on screen; a leader to each node.
  const cards = () => Array.prototype.slice.call(wrap.querySelectorAll(".gcard[data-node]"));
  const proj = (v) => { const p = v.clone().project(camera); return [(p.x * 0.5 + 0.5) * W, (-p.y * 0.5 + 0.5) * H]; };
  const camDir = new THREE.Vector3();
  function place() {
    while (leaders.firstChild) leaders.removeChild(leaders.firstChild);
    leaders.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const list = [];
    for (const el of cards()) {
      const id = el.getAttribute("data-node"), parts = nodes[id];
      if (!parts || !parts.g.visible) { el.classList.add("hide"); continue; }
      const wp = parts.g.getWorldPosition(new THREE.Vector3());
      camDir.copy(camera.position).sub(wp).normalize();
      const vis = parts.surface ? wp.clone().normalize().dot(camDir) > 0.1 : true;
      el.classList.toggle("hide", !vis);
      if (!vis) continue;
      const [x, y] = proj(wp);
      list.push({ el, x, y, h: el.offsetHeight, s: state[id] });
    }
    list.sort((a, b) => a.y - b.y);
    const gap = 8, top0 = 16, bottom = H - 16, colW = Math.min(300, Math.max(240, W * 0.24)), colX = W - colW - 16;
    list.forEach((it, k) => { it.top = Math.max(it.y - it.h / 2, k ? list[k - 1].top + list[k - 1].h + gap : top0); });
    for (let k = list.length - 1; k >= 0; k--) { const lim = k === list.length - 1 ? bottom : list[k + 1].top - gap; if (list[k].top + list[k].h > lim) list[k].top = lim - list[k].h; }
    // Never above the top: when the column is full, it starts at the top and keeps its order.
    if (list.length && list[0].top < top0) list.forEach((it, k) => { it.top = k ? list[k - 1].top + list[k - 1].h + gap : top0; });
    for (const it of list) {
      it.el.style.left = `${colX}px`; it.el.style.top = `${it.top}px`; it.el.style.width = `${colW}px`;
      const ly = it.top + Math.min(it.h / 2, 24), col = COL[it.s] || COL.unknown;
      const path = document.createElementNS(NS, "path");
      path.setAttribute("d", `M${it.x.toFixed(1)} ${it.y.toFixed(1)} L${(colX - 28).toFixed(1)} ${ly.toFixed(1)} L${colX} ${ly.toFixed(1)}`);
      path.setAttribute("fill", "none"); path.setAttribute("stroke", col); path.setAttribute("stroke-opacity", ".55"); path.setAttribute("stroke-width", "1.1");
      if (it.s !== "up") path.setAttribute("stroke-dasharray", "3 3");
      const dot = document.createElementNS(NS, "circle");
      dot.setAttribute("cx", it.x.toFixed(1)); dot.setAttribute("cy", it.y.toFixed(1)); dot.setAttribute("r", "3.4");
      dot.setAttribute("fill", "none"); dot.setAttribute("stroke", col); dot.setAttribute("stroke-opacity", ".85");
      leaders.appendChild(path); leaders.appendChild(dot);
    }
  }

  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(DPR); composer.setSize(W, H);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(W / 2, H / 2), 0.7, 0.55, 0.82);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const controls = new OrbitControls(camera, canvas);
  controls.enableZoom = false; controls.enablePan = false; controls.enableDamping = !reduce; controls.dampingFactor = 0.06;
  controls.rotateSpeed = 0.45; controls.minPolarAngle = Math.PI * 0.25; controls.maxPolarAngle = Math.PI * 0.72;

  const T0 = 1.6;
  function frame(t) {
    for (const a of arcs) { a.mat.uniforms.uT.value = t; if (a.bead.visible) a.bead.position.copy(a.curve.getPoint(((t * 0.16 + a.mat.uniforms.uPhase.value) % 1 + 1) % 1)); }
    for (const p of pulses) { const k = (t * 0.45 + p.phase) % 1; p.ring.scale.setScalar(1 + k * 2.6); p.ring.material.opacity = (1 - k) * 0.85; }
    composer.render();
    place();
  }
  let running = false, last = 0, frames = 0;
  const clock = new THREE.Clock();
  function loop(now) {
    if (now - last < 32) return; // ~30 frames a second is plenty for a slow sway
    last = now; frames++;
    const t = clock.getElapsedTime() + T0;
    world.rotation.y = Math.sin((t - T0) * 0.09) * 0.22;
    controls.update(); frame(t);
  }
  const visible = () => document.visibilityState === "visible" && wrap.isConnected && wrap.offsetParent !== null;
  function sync() {
    const want = !reduce && visible();
    if (want && !running) { renderer.setAnimationLoop(loop); running = true; }
    if (!want && running) { renderer.setAnimationLoop(null); running = false; }
    if (reduce && visible()) frame(T0);
  }
  if (reduce) controls.addEventListener("change", () => frame(T0));
  document.addEventListener("visibilitychange", sync);
  const ro = new ResizeObserver(() => {
    const w = Math.max(320, wrap.clientWidth), h = Math.max(320, wrap.clientHeight);
    if (w === W && h === H) return;
    W = w; H = h; renderer.setSize(W, H, false); composer.setSize(W, H); bloom.setSize(W / 2, H / 2); frameCamera();
    if (!running) frame(T0);
  });
  ro.observe(wrap);
  paint();

  const api = {
    set(s) { let changed = false; for (const k of Object.keys(state)) if (s[k] && s[k] !== state[k]) { state[k] = s[k]; changed = true; } if (changed) { paint(); if (!running) frame(T0); } },
    sync,
    frames: () => frames,
    stop: () => { renderer.setAnimationLoop(null); running = false; },
  };
  wrap.__globe = api;
  frame(T0);
  sync();
  return api;
}

window.PurserGlobe3D = { available: webglAvailable(), mount };
document.dispatchEvent(new Event("purser-globe3d"));
