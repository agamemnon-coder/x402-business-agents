// Talk to Purser with your voice (13 Dec 2026, the owner: "use your voice like with Claude or ChatGPT to do stuff with
// Purser"; then: "no text widgets, it's too much; people should have dots, like the agents in Purser"). One microphone
// button in Purser Cloud's console, beside Ask Purser's; it opens an orb of dots, as Purser draws its agents. Tap the
// orb and speak ("what is waiting", "brief", "would €1,250 to a new supplier pass?", "wat staat er klaar"); the dots
// listen, think and speak, and one line of caption shows what was heard and what Purser said.
//
// What it is, and what it is not:
//   - The browser turns speech into text (the Web Speech API; on this device where the browser can, processLocally;
//     otherwise the browser's own speech service: the orb's label says so to a screen reader and on hover). Purser
//     receives the text only, never audio, and sends it to POST /v1/talk with the signed-in person's session: the same
//     fixed grammar as a typed message, parsed with zod (src/headless/terms.ts). A transcript is untrusted text.
//   - Voice never approves. "Approve" or "pay" said aloud makes, at most, an ask the CFO then signs with Face ID over the
//     exact terms; a person who may only read is told so (the propose scope, POST /v1/talk).
//   - Spoken answers use the browser's speechSynthesis, on the device; a tap on the orb while it speaks stops it. The orb
//     says so (EU AI Act Art. 50, 21 Dec 2026): Purser's code writes every answer and the voice is synthetic, not a person;
//     when an optional model read the sentence (read_by "model", POST /v1/talk) the caption says that too.
//     Nothing is stored in the browser.
//   - Without speech recognition (Firefox), the orb opens one text line: the same talk, typed.
//   - Under prefers-reduced-motion the dots stand still and only their brightness says the state.
// The page allows the microphone for its own origin only (cloud/src/console.ts PAGE_HEADERS: microphone=(self)); the
// browser still asks the person first.

const WORDS = {
  en: {
    fab: "Talk to Purser", orb: "Tap and speak. Your browser turns speech into text, on this device when it can, otherwise with its own speech service; Purser receives the text only. Voice can ask and read; only your Face ID approves. Purser's code writes every answer, and the voice you hear is your browser's synthetic voice, not a person.",
    byModel: "Understood with an AI model: ", first: "Purser's code answers. The voice is synthetic, not a person.",
    typed: "Ask Purser", signin: "Sign in first.", failed: "Purser could not answer. Try again.",
  },
  nl: {
    fab: "Praat met Purser", orb: "Tik en spreek. Je browser maakt tekst van je stem, op dit apparaat als dat kan, anders met zijn eigen spraakdienst; Purser krijgt alleen de tekst. Met je stem kun je vragen en lezen; alleen jouw Face ID keurt goed. De code van Purser schrijft elk antwoord, en de stem die je hoort is de synthetische stem van je browser, geen mens.",
    byModel: "Begrepen met een AI-model: ", first: "De code van Purser antwoordt. De stem is synthetisch, geen mens.",
    typed: "Vraag het Purser", signin: "Log eerst in.", failed: "Purser kon niet antwoorden. Probeer het opnieuw.",
  },
} as const;

export const VOICE_CSS = `
#pvoice-fab{position:fixed;right:calc(max(16px,env(safe-area-inset-right)) + 58px);bottom:max(16px,env(safe-area-inset-bottom));z-index:2147483000;width:46px;height:46px;display:grid;place-items:center;border-radius:50%;border:1px solid rgba(137,181,252,.5);background:radial-gradient(circle at 30% 25%,#5c9afd,#1e3a6e 70%);color:#fff;cursor:pointer;box-shadow:0 10px 28px -8px rgba(92,154,253,.7)}
#pvoice-fab:focus-visible,#pvoice .pv-orb:focus-visible{outline:3px solid #89b5fc;outline-offset:3px}
#pvoice-fab.on{box-shadow:0 0 0 6px rgba(92,154,253,.25),0 0 30px rgba(92,154,253,.9)}
#pvoice{position:fixed;right:max(16px,env(safe-area-inset-right));bottom:max(74px,calc(env(safe-area-inset-bottom) + 74px));z-index:2147483001;width:min(300px,calc(100vw - 32px));display:grid;justify-items:center;gap:8px;padding:18px 16px 16px;border-radius:24px;border:1px solid rgba(137,181,252,.28);background:radial-gradient(90% 70% at 50% 35%,rgba(30,58,110,.55),transparent 70%),#050b18;color:#eef1f6;box-shadow:0 30px 70px -20px rgba(0,0,0,.85);font:14px/1.45 Inter,system-ui,sans-serif}
#pvoice[hidden],#pvoice-fab[hidden]{display:none}
#pvoice .pv-orb{display:block;width:220px;height:220px;max-width:100%;padding:0;border:0;border-radius:50%;background:none;cursor:pointer}
#pvoice canvas{display:block;width:100%;height:100%}
#pvoice .pv-cap{margin:0;min-height:1.45em;max-width:100%;text-align:center;color:#c9d6ee;font-size:13.5px;overflow-wrap:anywhere}
#pvoice .pv-cap:empty{visibility:hidden}
#pvoice .pv-heard{color:#8d97ab;font-style:italic}
#pvoice form{display:flex;width:100%}
/* A phone (the console's app bar, cloud/src/consoleShell.ts placeAsk): the mic sits in the top bar beside Ask Purser,
   over nothing; the orb opens under the bar. */
.appbar #pvoice-fab{position:static;width:36px;height:36px;border:0;border-radius:10px;box-shadow:none;background:transparent;color:var(--accent,#89b5fc)}
@media (max-width:1023px){#pvoice{top:calc(62px + env(safe-area-inset-top));bottom:auto}body>#pvoice-fab{bottom:calc(var(--tabbar,64px) + env(safe-area-inset-bottom) + 12px)}}
#pvoice input{flex:1;min-width:0;min-height:40px;padding:0 14px;border-radius:999px;border:1px solid rgba(137,181,252,.3);background:#06101f;color:inherit;font:inherit}
`;

/** In the console's module script, after api() and S (cloud/src/console.ts): the button, the orb and the talk. */
export const VOICE_JS = String.raw`
{ // Talk to Purser with your voice (cloud/src/consoleVoice.ts): text to POST /v1/talk; voice never approves.
const VW = ${JSON.stringify(WORDS)}[document.documentElement.lang === 'nl' ? 'nl' : 'en'];
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const STILL = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
const mk = (tag, cls, kids) => { const e = document.createElement(tag); if (cls) e.className = cls; for (const k of [].concat(kids || [])) if (k != null) e.append(k); return e; };
// The microphone, drawn with DOM calls (no markup string: the console runs under Trusted Types).
const micIcon = () => { const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'); for (const [k, v] of [['viewBox', '0 0 24 24'], ['width', '22'], ['height', '22'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']]) s.setAttribute(k, v);
  const r = document.createElementNS(NS, 'rect'); for (const [k, v] of [['x', '9'], ['y', '2'], ['width', '6'], ['height', '12'], ['rx', '3']]) r.setAttribute(k, v); s.append(r);
  for (const d of ['M5 10a7 7 0 0 0 14 0', 'M12 17v5']) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); s.append(p); } return s; };
if (!document.getElementById('pvoice-fab')) {
  const fab = mk('button'); fab.type = 'button'; fab.id = 'pvoice-fab'; fab.setAttribute('aria-label', VW.fab); fab.title = VW.fab; fab.setAttribute('aria-expanded', 'false'); fab.setAttribute('aria-controls', 'pvoice');
  fab.append(micIcon());
  // The orb: dots on a turning sphere, Purser's agents' look. State: idle, listening, thinking, speaking.
  const canvas = mk('canvas'); canvas.setAttribute('aria-hidden', 'true');
  const orb = mk('button', 'pv-orb', canvas); orb.type = 'button'; orb.setAttribute('aria-label', VW.orb); orb.title = VW.orb;
  const cap = mk('p', 'pv-cap'); cap.setAttribute('role', 'status'); cap.setAttribute('aria-live', 'polite'); cap.textContent = VW.first;
  const input = mk('input'); input.type = 'text'; input.maxLength = 500; input.placeholder = VW.typed; input.setAttribute('aria-label', VW.typed);
  const form = mk('form', '', input);
  const panel = mk('div', '', [SR ? orb : null, cap, SR ? null : form]);
  panel.id = 'pvoice'; panel.hidden = true; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', VW.fab);
  document.body.append(panel, fab);
  let state = 'idle', raf = 0;
  const N = 380, PTS = [];
  for (let i = 0; i < N; i++) { const y = 1 - (i / (N - 1)) * 2, r = Math.sqrt(1 - y * y), th = Math.PI * (3 - Math.sqrt(5)) * i; PTS.push([Math.cos(th) * r, y, Math.sin(th) * r]); }
  const draw = (t) => {
    const dpr = Math.min(2, window.devicePixelRatio || 1), W = canvas.clientWidth || 220, H = canvas.clientHeight || 220;
    if (canvas.width !== W * dpr) { canvas.width = W * dpr; canvas.height = H * dpr; }
    const g = canvas.getContext('2d'); if (!g) return; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const s = STILL ? 0 : t / 1000, rot = s * (state === 'thinking' ? 0.9 : 0.25), base = Math.min(W, H) * 0.36;
    const amp = state === 'listening' ? 0.09 : state === 'speaking' ? 0.06 : state === 'thinking' ? 0.03 : 0.015;
    const glow = state === 'idle' ? 0.55 : 1;
    for (const [x0, y0, z0] of PTS) {
      const x = x0 * Math.cos(rot) - z0 * Math.sin(rot), z = x0 * Math.sin(rot) + z0 * Math.cos(rot), y = y0;
      const wave = STILL ? 0 : Math.sin(s * (state === 'speaking' ? 7 : 4) + y0 * 6 + x0 * 3) * amp;
      const R = base * (1 + wave), px = W / 2 + x * R, py = H / 2 + y * R, d = (z + 1) / 2;
      g.globalAlpha = (0.18 + 0.82 * d) * glow; g.fillStyle = d > 0.72 ? '#ffffff' : d > 0.4 ? '#a8c6ff' : '#5996f9';
      g.beginPath(); g.arc(px, py, 0.6 + d * 1.5, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
    if (!STILL && !panel.hidden) raf = requestAnimationFrame(draw);
  };
  const set = (st) => { state = st; fab.classList.toggle('on', st === 'listening'); if (STILL || panel.hidden) { cancelAnimationFrame(raf); draw(0); } };
  const show = (heard, said) => { cap.replaceChildren(...[heard ? mk('span', 'pv-heard', '“' + heard + '” ') : null, said || null].filter(Boolean)); };
  const say = (text) => { if (!window.speechSynthesis || !text) { set('idle'); return; } speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text.slice(0, 600)); u.lang = 'en-GB'; u.onend = u.onerror = () => set('idle'); set('speaking'); speechSynthesis.speak(u); };
  async function talk(message) {
    const m = String(message || '').trim().slice(0, 500); if (!m) { set('idle'); return; }
    if (!S || !S.token) { show(m, VW.signin); set('idle'); return; }
    set('thinking'); show(m, '');
    try { const j = await api('/v1/talk', { method: 'POST', body: { message: m } }); const text = (j && typeof j.text === 'string') ? j.text : VW.failed; show(m, (j && j.read_by === 'model' ? VW.byModel : '') + text); say(text); }
    catch (e) { show(m, (e && e.message && !/signed out/.test(e.message)) ? e.message : VW.failed); set('idle'); }
  }
  form.addEventListener('submit', (e) => { e.preventDefault(); const v = input.value; input.value = ''; talk(v); });
  let rec = null;
  const stop = () => { if (rec) { try { rec.stop(); } catch (e) {} } if (window.speechSynthesis) speechSynthesis.cancel(); };
  orb.addEventListener('click', () => {
    if (rec || state === 'speaking') { stop(); set('idle'); return; }
    rec = new SR(); rec.lang = document.documentElement.lang === 'nl' ? 'nl-NL' : 'en-GB'; rec.interimResults = true; rec.maxAlternatives = 1;
    try { rec.processLocally = true; } catch (e) {}
    let final = '';
    rec.onresult = (ev) => { let interim = ''; for (let i = ev.resultIndex; i < ev.results.length; i++) { const r = ev.results[i]; if (r.isFinal) final += r[0].transcript; else interim += r[0].transcript; } show(final || interim, ''); };
    rec.onerror = () => {};
    rec.onend = () => { rec = null; if (final) talk(final); else set('idle'); };
    show('', ''); set('listening');
    try { rec.start(); } catch (e) { rec = null; set('idle'); }
  });
  const open = (on) => { panel.hidden = !on; fab.setAttribute('aria-expanded', String(on)); if (on) { set('idle'); if (!STILL) raf = requestAnimationFrame(draw); (SR ? orb : input).focus({ focusVisible: false }); } else { stop(); set('idle'); cancelAnimationFrame(raf); } };
  fab.addEventListener('click', () => open(panel.hidden));
  // Only for a signed-in person: the sign-in screen stays as it is (the owner, 13 Dec: "only Purser Cloud and sign in").
  const PHONE = matchMedia('(max-width: 1023px)');
  // On a phone, in the top bar beside Ask Purser (#ask-slot), as Ask Purser is; floating on a laptop.
  const place = () => { const slot = document.getElementById('ask-slot'); const inBar = !!slot && PHONE.matches && document.body.classList.contains('signed-in'); if (inBar && fab.parentElement !== slot) slot.prepend(fab); else if (!inBar && fab.parentElement !== document.body) document.body.append(fab); };
  const sync = () => { const on = !!(S && S.token); fab.hidden = !on; if (!on && !panel.hidden) open(false); place(); };
  sync(); addEventListener('hashchange', sync); addEventListener('storage', sync); PHONE.addEventListener('change', place); setTimeout(sync, 0);
  // Signing in sets body.signed-in after the hash moves: follow the class itself.
  new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { open(false); fab.focus(); } });
}
}
`;
