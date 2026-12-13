// Talk to Purser with your voice (13 Dec 2026, the owner: "use your voice like with Claude or ChatGPT to do stuff with
// Purser"). One microphone button in Purser Cloud's console, beside Ask Purser's: press it, say "what is waiting",
// "brief", "would €1,250 to a new supplier pass?" or "wat staat er klaar", and Purser answers on screen and out loud.
//
// What it is, and what it is not:
//   - The browser turns speech into text (the Web Speech API; on this device where the browser can, processLocally;
//     otherwise the browser's own speech service, which the panel says before the first use). Purser receives the text
//     only, never audio, and sends it to POST /v1/talk with the signed-in person's session: the same fixed grammar as a
//     typed message, parsed with zod (src/headless/terms.ts). A transcript is untrusted text like any other.
//   - Voice never approves. "Approve" or "pay" said aloud makes, at most, an ask the CFO then signs with Face ID over the
//     exact terms; a person who may only read is told so (the propose scope, POST /v1/talk).
//   - Spoken answers use the browser's speechSynthesis, on the device; a switch turns them off for this visit (nothing
//     is stored in the browser).
//   - Without speech recognition (Firefox), the panel is a text box: the same talk, typed.
// The page allows the microphone for its own origin only (cloud/src/console.ts PAGE_HEADERS: microphone=(self)); the
// browser still asks the person first.

const WORDS = {
  en: {
    fab: "Talk to Purser", title: "Talk to Purser", listen: "Press and speak", listening: "Listening…", send: "Send", placeholder: "Or type: what is waiting",
    note: "Voice can ask and read. Only your Face ID approves.",
    privacy: "Your browser turns your speech into text, on this device when it can, otherwise with its own speech service. Purser receives the text only.",
    speak: "Speak answers", signin: "Sign in first.", nomic: "No microphone here: type instead.", failed: "Purser could not answer. Try again.",
    examples: ["what is waiting", "brief", "would €1,250 to a new supplier pass?"],
  },
  nl: {
    fab: "Praat met Purser", title: "Praat met Purser", listen: "Druk en spreek", listening: "Luisteren…", send: "Stuur", placeholder: "Of typ: wat staat er klaar",
    note: "Met je stem kun je vragen en lezen. Alleen jouw Face ID keurt goed.",
    privacy: "Je browser maakt tekst van je stem, op dit apparaat als dat kan, anders met zijn eigen spraakdienst. Purser krijgt alleen de tekst.",
    speak: "Antwoorden uitspreken", signin: "Log eerst in.", nomic: "Geen microfoon: typ je vraag.", failed: "Purser kon niet antwoorden. Probeer het opnieuw.",
    examples: ["wat staat er klaar", "hoe staan we ervoor", "zou €1.250 naar een nieuwe leverancier doorgaan?"],
  },
} as const;

export const VOICE_CSS = `
#pvoice-fab{position:fixed;right:calc(max(16px,env(safe-area-inset-right)) + 58px);bottom:max(16px,env(safe-area-inset-bottom));z-index:2147483000;width:46px;height:46px;display:grid;place-items:center;border-radius:50%;border:1px solid rgba(137,181,252,.5);background:radial-gradient(circle at 30% 25%,#5c9afd,#1e3a6e 70%);color:#fff;cursor:pointer;box-shadow:0 10px 28px -8px rgba(92,154,253,.7)}
#pvoice-fab:focus-visible{outline:3px solid #89b5fc;outline-offset:3px}
#pvoice-fab.on{box-shadow:0 0 0 6px rgba(92,154,253,.25),0 0 30px rgba(92,154,253,.9)}
#pvoice{position:fixed;right:max(16px,env(safe-area-inset-right));bottom:max(74px,calc(env(safe-area-inset-bottom) + 74px));z-index:2147483001;width:min(400px,calc(100vw - 32px));display:grid;gap:10px;padding:16px;border-radius:16px;border:1px solid rgba(137,181,252,.35);background:#0b1426;color:#eef1f6;box-shadow:0 30px 70px -20px rgba(0,0,0,.8);font:14px/1.45 Inter,system-ui,sans-serif}
#pvoice[hidden],#pvoice-fab[hidden]{display:none}
#pvoice .pv-out:empty,#pvoice .pv-said:empty{display:none}
#pvoice h2{margin:0;font-size:16px;font-weight:500}
#pvoice .pv-note{margin:0;color:#a8c6ff;font-size:13px}
#pvoice .pv-priv{margin:0;color:#8d97ab;font-size:12px}
#pvoice .pv-mic{display:flex;align-items:center;justify-content:center;gap:8px;min-height:48px;border-radius:999px;border:1px solid rgba(137,181,252,.5);background:linear-gradient(115deg,#5996f9,#6ea0ff 45%,#a8c6ff);color:#04112a;font-weight:600;cursor:pointer}
#pvoice .pv-mic.on{animation:pv-live 1.2s ease-in-out infinite}
@keyframes pv-live{50%{box-shadow:0 0 0 8px rgba(110,160,255,.25)}}
@media (prefers-reduced-motion:reduce){#pvoice .pv-mic.on{animation:none}}
#pvoice form{display:flex;gap:8px}
#pvoice input[type=text]{flex:1;min-width:0;min-height:40px;padding:0 12px;border-radius:10px;border:1px solid rgba(137,181,252,.3);background:#06101f;color:inherit;font:inherit}
#pvoice form button{min-height:40px;padding:0 14px;border-radius:10px;border:1px solid rgba(137,181,252,.4);background:#13223d;color:inherit;cursor:pointer}
#pvoice .pv-said{margin:0;color:#8d97ab;font-style:italic;min-height:1em}
#pvoice .pv-out{margin:0;padding:10px 12px;border-radius:10px;background:#06101f;min-height:2.6em;white-space:pre-wrap}
#pvoice .pv-ex{display:flex;flex-wrap:wrap;gap:6px}
#pvoice .pv-ex button{padding:4px 10px;border-radius:999px;border:1px solid rgba(137,181,252,.3);background:none;color:#a8c6ff;font:12.5px/1.3 inherit;cursor:pointer}
#pvoice label{display:flex;align-items:center;gap:8px;color:#8d97ab;font-size:12.5px}
`;

/** In the console's module script, after api() and S (cloud/src/console.ts): the button, the panel and the talk. */
export const VOICE_JS = String.raw`
{ // Talk to Purser with your voice (cloud/src/consoleVoice.ts): text to POST /v1/talk; voice never approves.
const VW = ${JSON.stringify(WORDS)}[document.documentElement.lang === 'nl' ? 'nl' : 'en'];
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const mk = (tag, cls, kids) => { const e = document.createElement(tag); if (cls) e.className = cls; for (const k of [].concat(kids || [])) if (k != null) e.append(k); return e; };
// The microphone, drawn with DOM calls (no markup string: the console runs under Trusted Types).
const micIcon = () => { const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'); for (const [k, v] of [['viewBox', '0 0 24 24'], ['width', '22'], ['height', '22'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']]) s.setAttribute(k, v);
  const r = document.createElementNS(NS, 'rect'); for (const [k, v] of [['x', '9'], ['y', '2'], ['width', '6'], ['height', '12'], ['rx', '3']]) r.setAttribute(k, v); s.append(r);
  for (const d of ['M5 10a7 7 0 0 0 14 0', 'M12 17v5']) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); s.append(p); } return s; };
if (!document.getElementById('pvoice-fab')) {
  const fab = mk('button'); fab.type = 'button'; fab.id = 'pvoice-fab'; fab.setAttribute('aria-label', VW.fab); fab.setAttribute('aria-expanded', 'false'); fab.setAttribute('aria-controls', 'pvoice');
  fab.append(micIcon());
  const said = mk('p', 'pv-said'), out = mk('p', 'pv-out'); out.setAttribute('role', 'status'); out.setAttribute('aria-live', 'polite');
  const mic = mk('button', 'pv-mic'); mic.type = 'button'; mic.append(micIcon(), VW.listen);
  const input = mk('input'); input.type = 'text'; input.maxLength = 500; input.placeholder = VW.placeholder; input.setAttribute('aria-label', VW.placeholder);
  const sendB = mk('button', '', VW.send); sendB.type = 'submit';
  const form = mk('form', '', [input, sendB]);
  let speakOn = true;
  const sw = mk('input'); sw.type = 'checkbox'; sw.checked = speakOn;
  sw.addEventListener('change', () => { speakOn = sw.checked; if (!speakOn && window.speechSynthesis) speechSynthesis.cancel(); });
  const ex = mk('div', 'pv-ex', VW.examples.map((w) => { const b = mk('button', '', w); b.type = 'button'; b.addEventListener('click', () => talk(w)); return b; }));
  const panel = mk('div', '', [mk('h2', '', VW.title), mk('p', 'pv-note', VW.note), SR ? mic : mk('p', 'pv-priv', VW.nomic), said, out, ex, form, mk('label', '', [sw, VW.speak]), SR ? mk('p', 'pv-priv', VW.privacy) : null]);
  panel.id = 'pvoice'; panel.hidden = true; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', VW.title);
  document.body.append(panel, fab);
  const say = (text) => { if (!speakOn || !window.speechSynthesis || !text) return; speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text.slice(0, 600)); u.lang = 'en-GB'; speechSynthesis.speak(u); };
  async function talk(message) {
    const m = String(message || '').trim().slice(0, 500); if (!m) return;
    said.textContent = '“' + m + '”'; out.textContent = '…';
    if (!S || !S.token) { out.textContent = VW.signin; return; }
    try { const j = await api('/v1/talk', { method: 'POST', body: { message: m } }); const text = (j && typeof j.text === 'string') ? j.text : VW.failed; out.textContent = text; say(text); }
    catch (e) { out.textContent = (e && e.message && !/signed out/.test(e.message)) ? e.message : VW.failed; }
  }
  form.addEventListener('submit', (e) => { e.preventDefault(); const v = input.value; input.value = ''; talk(v); });
  let rec = null;
  const stop = () => { if (rec) { try { rec.stop(); } catch (e) {} } };
  mic.addEventListener('click', () => {
    if (rec) { stop(); return; }
    rec = new SR(); rec.lang = document.documentElement.lang === 'nl' ? 'nl-NL' : 'en-GB'; rec.interimResults = true; rec.maxAlternatives = 1;
    try { rec.processLocally = true; } catch (e) {}
    let final = '';
    rec.onresult = (ev) => { let interim = ''; for (let i = ev.resultIndex; i < ev.results.length; i++) { const r = ev.results[i]; if (r.isFinal) final += r[0].transcript; else interim += r[0].transcript; } said.textContent = final || interim; };
    rec.onerror = () => {};
    rec.onend = () => { mic.classList.remove('on'); fab.classList.remove('on'); mic.lastChild.textContent = VW.listen; rec = null; if (final) talk(final); };
    mic.classList.add('on'); fab.classList.add('on'); mic.lastChild.textContent = VW.listening;
    if (window.speechSynthesis) speechSynthesis.cancel();
    try { rec.start(); } catch (e) { rec = null; mic.classList.remove('on'); fab.classList.remove('on'); }
  });
  fab.addEventListener('click', () => { panel.hidden = !panel.hidden; fab.setAttribute('aria-expanded', String(!panel.hidden)); if (panel.hidden) { stop(); if (window.speechSynthesis) speechSynthesis.cancel(); } else (SR ? mic : input).focus(); });
  // Only for a signed-in person: the sign-in screen stays as it is (the owner, 13 Dec: "only Purser Cloud and sign in").
  const sync = () => { const on = !!(S && S.token); fab.hidden = !on; if (!on) { panel.hidden = true; fab.setAttribute('aria-expanded', 'false'); stop(); } };
  sync(); addEventListener('hashchange', sync); addEventListener('storage', sync);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { panel.hidden = true; fab.setAttribute('aria-expanded', 'false'); stop(); fab.focus(); } });
}
}
`;
