// Ask Purser's extras (13 Dec 2026, the owner: "remove all the text in the bottom and the what can I do widgets, make it
// liquid small without the box; add voice mode; that it can make graphs and PDFs, and that you can connect with it").
// Appended to /ask's one module script (page.ts SCRIPT), so it uses that script's own helpers: $, el, mk, C, CFG, q,
// form, chat, hello, ask(). Everything is built with the DOM (Trusted Types: no markup strings), on this device only:
// - Voice: the browser's speech-to-text (the Web Speech API; processLocally where the browser can) fills the question box
//   and sends it; the answer is read aloud with speechSynthesis. A tap stops it. Purser records and keeps no audio. At the
//   first press one line says where the voice goes, and listening starts only once that line is in sight.
// - A chart: from the numbers the answer itself shows (its invoice cards, or "label … EUR 1,234.00" lines), a small bar
//   chart drawn as SVG. No figure is made up: no two figures, no chart.
// - PDF: the browser's own print to PDF, of the conversation only (print CSS below).
// - Connect: the MCP addresses to connect Claude or another agent (read only; the demo company's public token), copied
//   with one tap, and the page that says how.
// The fine print (read only, test money, can be wrong; and when live, where the question goes) is one tap away under an
// info button; while live, the notice of where the question goes stays in sight until the first question is asked.

import { PALETTE } from "../consoleLook.js";
import { PICK_VOICE_JS } from "../everyone.js";

export const EXTRAS_WORDS = {
  en: {
    mic: "Speak your question", listening: "Listening… tap to stop", speaking: "Reading the answer… tap to stop", noMic: "This browser cannot turn speech into text here.",
    voiceLine: "Your browser turns your voice into text, on your device or at its maker's service. We get only the text.",
    chart: "Chart", chartOf: "Amounts in this answer", pdf: "Save as PDF", listen: "Listen",
    connect: "Connect an agent", connectHead: "Connect Claude or your agent", connectLine: "Purser as an MCP server: read the books; it never approves or pays.",
    books: "The books (read only)", headless: "Headless agents", copy: "Copy", copied: "Copied", how: "How to connect",
    info: "About these answers",
  },
  nl: {
    mic: "Spreek je vraag in", listening: "Luistert… tik om te stoppen", speaking: "Leest het antwoord voor… tik om te stoppen", noMic: "Deze browser kan hier geen spraak omzetten in tekst.",
    voiceLine: "Je browser maakt tekst van je stem, op je apparaat of bij de maker van de browser. Wij krijgen alleen de tekst.",
    chart: "Grafiek", chartOf: "Bedragen in dit antwoord", pdf: "Bewaar als pdf", listen: "Voorlezen",
    connect: "Koppel een agent", connectHead: "Koppel Claude of je agent", connectLine: "Purser als MCP-server: leest de boeken; keurt nooit goed en betaalt nooit.",
    books: "De boeken (alleen lezen)", headless: "Headless agents", copy: "Kopieer", copied: "Gekopieerd", how: "Zo koppel je",
    info: "Over deze antwoorden",
  },
};

export const EXTRAS_JS = `
// ---- Extras: voice, chart, PDF, connect, the fine print (./extras.ts) ----
{
const XW = ${JSON.stringify(EXTRAS_WORDS)}[document.documentElement.lang === 'nl' ? 'nl' : 'en'];
const NS = 'http://www.w3.org/2000/svg';
const svgI = (ds, s) => { const v = document.createElementNS(NS, 'svg'); for (const [k, x] of [['width', String(s || 18)], ['height', String(s || 18)], ['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']]) v.setAttribute(k, x); for (const d of ds) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); v.append(p); } return v; };
const I = { mic: ['M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z', 'M19 10v2a7 7 0 0 1-14 0v-2', 'M12 19v3'], chart: ['M3 3v18h18', 'M7 16v-5', 'M12 16V7', 'M17 16v-8'], pdf: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z', 'M14 2v6h6', 'M12 18v-6', 'm9 15 3 3 3-3'], plug: ['M12 22v-5', 'M9 8V2', 'M15 8V2', 'M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z'], info: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 16v-4', 'M12 8h.01'], vol: ['M11 5 6 9H2v6h4l5 4V5Z', 'M15.5 8.5a5 5 0 0 1 0 7', 'M19 5a10 10 0 0 1 0 14'] };
const ib = (cls, label, icon) => { const b = el('button', 'ib ' + cls); b.type = 'button'; b.setAttribute('aria-label', label); b.title = label; b.append(svgI(icon)); return b; };
const row = form.querySelector('.row'), sendB = $('send');

${/* The fine print, one tap away (the lines stay in the page for screen readers: the box's aria-describedby). */""}
const foot = $('foot'), ainote = $('ainote');
const info = ib('xinfo', XW.info, I.info); info.setAttribute('aria-expanded', 'false');
const tip = el('div', 'xtip'); tip.hidden = true; tip.setAttribute('role', 'note');
for (const p of [foot, ainote]) if (p) tip.append(el('p', null, p.textContent));
info.addEventListener('click', () => { tip.hidden = !tip.hidden; info.setAttribute('aria-expanded', String(!tip.hidden)); chatting(); });
form.append(tip);
${/* While the empty state shows, the page is not yet a conversation (body.chatting off): the live AI notice stays in sight. */""}
const chatting = () => {
  const on = !!hello.hidden || chat.childElementCount > 0; document.body.classList.toggle('chatting', on);
  ${/* A company's own panel opens in full: its questions are the way in (22 Dec 2026). */""}
  const open = on || document.body.classList.contains('own-co') || !!(document.getElementById('xconnect') && !document.getElementById('xconnect').hidden) || !!(document.querySelector('.xtip') && !document.querySelector('.xtip').hidden) || !!(document.querySelector('.xvoice') && !document.querySelector('.xvoice').hidden);
  ${/* In the button's panel: small (the box alone) until there is a conversation (page.ts ASK_BUTTON_JS, #pask-panel.small). */""}
  if (CFG.embed) { try { parent.postMessage({ type: 'purser-ask:size', small: !open }, location.origin); } catch (e) {} }
};
new MutationObserver(chatting).observe(hello, { attributes: true, attributeFilter: ['hidden'] }); new MutationObserver(chatting).observe(chat, { childList: true }); chatting();

${/* Voice: speech in, the answer read aloud. */""}
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const mic = ib('xmic', XW.mic, I.mic); const dots = el('span', 'xdots'); dots.setAttribute('aria-hidden', 'true'); for (let i = 0; i < 5; i++) dots.append(el('i')); mic.append(dots);
let rec = null, voice = false, waiting = null;
const vline = el('p', 'xvoice', XW.voiceLine); vline.hidden = true; vline.setAttribute('role', 'status'); form.append(vline);
${/* Shows the line, then calls start once the browser reports it in sight. Returns the way to cancel the wait. */""}
const listenAfter = (line, start) => {
  line.hidden = false; chatting(); line.scrollIntoView({ block: 'nearest' });
  const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting && e.intersectionRatio >= .95)) { io.disconnect(); start(); } }, { threshold: [0, .5, .95, 1] });
  io.observe(line);
  return () => io.disconnect();
};${PICK_VOICE_JS}
${/* The first ask makes some browsers load their list of voices. */""}
if (window.speechSynthesis) speechSynthesis.getVoices();
const mstate = (s) => { mic.dataset.s = s; const w = s === 'listening' ? XW.listening : s === 'speaking' ? XW.speaking : XW.mic; mic.setAttribute('aria-label', w); mic.title = w; mic.setAttribute('aria-pressed', String(s !== 'idle')); };
const hush = () => { if (waiting) { waiting(); waiting = null; } if (rec) { try { rec.abort(); } catch (e) {} rec = null; } if (window.speechSynthesis) speechSynthesis.cancel(); mstate('idle'); };
const speak = (text) => { if (!window.speechSynthesis) { mstate('idle'); return; } const v = text && pickVoice(speechSynthesis.getVoices(), document.documentElement.lang === 'nl' ? 'nl' : 'en'); if (!v) { mstate('idle'); return; } speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text.replace(/\\[(\\d{1,2})\\]/g, '').replace(/\\*\\*/g, '').slice(0, 900)); u.lang = document.documentElement.lang === 'nl' ? 'nl-NL' : 'en-GB'; u.voice = v; u.onend = u.onerror = () => mstate('idle'); mstate('speaking'); speechSynthesis.speak(u); };
${/* A host with a voice of its own (../aiReader.ts speaks) has a screen for it; the panel in the console asks the page around it to go there. */""}
if (CFG.talk) mic.addEventListener('click', (e) => { e.stopImmediatePropagation(); if (CFG.embed) parent.postMessage({ type: 'purser-ask:talk' }, document.body.classList.contains('own-co') ? '*' : location.origin); else location.href = CFG.talk + (document.documentElement.lang === 'nl' ? '?lang=nl' : ''); });
else if (!SR) { mic.disabled = true; mic.title = XW.noMic; mic.setAttribute('aria-label', XW.noMic); }
mic.addEventListener('click', () => {
  if (mic.dataset.s && mic.dataset.s !== 'idle') { hush(); return; }
  if (!SR) return;
  if (waiting) { hush(); return; }
  rec = new SR(); rec.lang = document.documentElement.lang === 'nl' ? 'nl-NL' : 'en-GB'; rec.interimResults = true; rec.maxAlternatives = 1;
  try { rec.processLocally = true; } catch (e) {}
  let heard = '';
  rec.onresult = (e) => { heard = [...e.results].map((r) => r[0].transcript).join(' ').trim(); q.value = heard; q.dispatchEvent(new Event('input')); };
  rec.onerror = () => { rec = null; mstate('idle'); };
  rec.onend = () => { rec = null; if (heard) { voice = true; mstate('idle'); ask(heard); } else mstate('idle'); };
  waiting = listenAfter(vline, () => { waiting = null; mstate('listening'); try { rec.start(); } catch (e) { mstate('idle'); } });
});
mstate('idle');
if (row && sendB) row.insertBefore(mic, sendB);
if (row) row.insertBefore(info, row.querySelector('.grow'));

${/* Connect: the MCP addresses, copied with a tap. */""}
const bar = document.querySelector('.convo > .bar');
const plug = ib('xplug', XW.connect, I.plug); plug.setAttribute('aria-expanded', 'false'); plug.setAttribute('aria-controls', 'xconnect');
const pop = el('section', 'xconnect'); pop.id = 'xconnect'; pop.hidden = true; pop.setAttribute('aria-label', XW.connectHead);
const line = (label, url) => { const c = el('button', 'xcopy', XW.copy); c.type = 'button'; c.addEventListener('click', async () => { try { await navigator.clipboard.writeText(url); c.textContent = XW.copied; setTimeout(() => { c.textContent = XW.copy; }, 1600); } catch (e) {} }); return mk('div', 'xurl', [el('span', 'xl', label), el('code', null, url), c]); };
const how = el('a', 'xhow', XW.how + ' →'); how.href = '/connect-ai'; how.target = '_blank'; how.rel = 'noopener';
pop.append(el('h3', null, XW.connectHead), el('p', null, XW.connectLine), line(XW.books, location.origin + '/mcp'), line(XW.headless, location.origin + '/mcp/headless'), how);
plug.addEventListener('click', () => { pop.hidden = !pop.hidden; plug.setAttribute('aria-expanded', String(!pop.hidden)); chatting(); });
if (bar) { bar.insertBefore(plug, bar.querySelector('#tterm')); bar.after(pop); }

${/* Each answer: Chart (from its own figures), Listen and Save as PDF. */""}
const figs = (cards, text) => {
  const out = [];
  for (const c of cards || []) for (const r of (c && Array.isArray(c.items) ? c.items : [])) { const v = Number(r.total); if (r.vendor && isFinite(v) && v > 0 && /^[A-Z]{3}$/.test(String(r.currency))) out.push({ label: String(r.vendor), cur: String(r.currency), v }); }
  if (!out.length) for (const m of String(text || '').matchAll(/([A-Za-zÀ-ÿ][^\\n:|*]{1,40}?)[:\\s·-]+\\**([A-Z]{3})\\s?([0-9][0-9.,]*[0-9])\\**/g)) { const v = Number(m[3].replace(/,(?=\\d{3}(\\D|$))/g, '').replace(/,/g, '.')); if (isFinite(v) && v > 0) out.push({ label: m[1].replace(/^[-*\\s]+/, '').trim(), cur: m[2], v }); }
  const cur = out.length ? out[0].cur : ''; const one = out.filter((x) => x.cur === cur);
  return one.length >= 2 ? one.slice(0, 12) : [];
};
const chartOf = (data) => {
  const W = 520, rh = 30, H = data.length * rh + 8, max = Math.max(...data.map((d) => d.v)), lw = 170;
  const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 ' + W + ' ' + H); s.setAttribute('role', 'img'); s.setAttribute('aria-label', XW.chartOf);
  data.forEach((d, i) => {
    const y = 4 + i * rh, bw = Math.max(2, Math.round((W - lw - 110) * d.v / max));
    const t = document.createElementNS(NS, 'text'); t.setAttribute('x', String(lw - 10)); t.setAttribute('y', String(y + 18)); t.setAttribute('text-anchor', 'end'); t.setAttribute('class', 'xl'); t.textContent = d.label.length > 24 ? d.label.slice(0, 23) + '…' : d.label;
    const r = document.createElementNS(NS, 'rect'); r.setAttribute('x', String(lw)); r.setAttribute('y', String(y + 6)); r.setAttribute('width', String(bw)); r.setAttribute('height', '16'); r.setAttribute('rx', '4'); r.setAttribute('class', 'xb'); r.style.setProperty('--i', String(i));
    const tt = document.createElementNS(NS, 'title'); tt.textContent = d.label + ': ' + d.cur + ' ' + d.v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }); r.append(tt);
    const v = document.createElementNS(NS, 'text'); v.setAttribute('x', String(lw + bw + 8)); v.setAttribute('y', String(y + 18)); v.setAttribute('class', 'xv'); v.textContent = d.cur + ' ' + d.v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    s.append(t, r, v);
  });
  return mk('figure', 'xchart', [s, el('figcaption', null, XW.chartOf)]);
};
document.addEventListener('purser-ask:answered', (e) => {
  const d = e.detail || {}; if (!d.m) return;
  const acts = el('div', 'xacts'); const data = figs(d.cards, d.text);
  const act = (icon, label, fn) => { const b = el('button', 'xact'); b.type = 'button'; b.append(svgI(icon, 15), el('span', null, label)); b.addEventListener('click', fn); acts.append(b); return b; };
  if (data.length) { let fig = null; const b = act(I.chart, XW.chart, () => { if (fig) { fig.remove(); fig = null; b.setAttribute('aria-pressed', 'false'); return; } fig = chartOf(data); acts.before(fig); b.setAttribute('aria-pressed', 'true'); }); b.setAttribute('aria-pressed', 'false'); }
  if (window.speechSynthesis) act(I.vol, XW.listen, () => speak(d.text));
  ${/* A company's panel is sandboxed, where a page can't print; its own pages have the export. */""}
  if (!document.body.classList.contains('own-co')) act(I.pdf, XW.pdf, () => window.print());
  d.m.append(acts);
  if (voice) { voice = false; speak(d.text); }
});
}
`;

export const EXTRAS_CSS = `
.xdots{display:none;gap:2px;align-items:center}.xdots i{width:3px;height:3px;border-radius:50%;background:currentColor;opacity:.4}
.ib.xmic[data-s="listening"],.ib.xmic[data-s="speaking"]{color:var(--accent);background:var(--accent-soft)}
.ib.xmic[data-s="listening"] svg,.ib.xmic[data-s="speaking"] svg{display:none}.ib.xmic[data-s="listening"] .xdots,.ib.xmic[data-s="speaking"] .xdots{display:inline-flex}
@media (prefers-reduced-motion:no-preference){.ib.xmic[data-s="listening"] .xdots i{animation:xd 1s ease-in-out infinite}.xdots i:nth-child(2){animation-delay:.12s !important}.xdots i:nth-child(3){animation-delay:.24s !important}.xdots i:nth-child(4){animation-delay:.36s !important}.xdots i:nth-child(5){animation-delay:.48s !important}.ib.xmic[data-s="speaking"] .xdots i{animation:xd 1.6s ease-in-out infinite}}
@keyframes xd{50%{opacity:1;transform:translateY(-3px)}}
.ib.xmic:disabled{opacity:.35;cursor:default}
.foot{position:absolute !important;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;margin:-1px;padding:0;border:0}
body:not(.chatting) #ainote{position:static !important;width:auto;height:auto;overflow:visible;clip:auto;white-space:normal;margin:8px 4px 0;font-size:12px;line-height:1.45;color:var(--faint);text-align:center}
.xtip{margin:8px 4px 0;padding:10px 12px;border-radius:12px;border:1px solid var(--line,var(--border));background:var(--glass,var(--surface));-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);font-size:12.5px;line-height:1.5;color:var(--muted)}.xtip p{margin:0}.xtip p+p{margin-top:6px}
.xvoice{margin:8px 4px 0;font-size:13px;line-height:1.45;color:var(--muted)}.xvoice[hidden]{display:none}
.xconnect{margin:6px 12px 0;padding:14px 16px;border-radius:16px;border:1px solid var(--line,var(--border));background:var(--glass,var(--surface));-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);display:grid;gap:8px}
.xconnect h3{margin:0;font-size:14px;font-weight:650}.xconnect p{margin:0;font-size:12.5px;color:var(--muted)}
.xurl{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:2px 8px}.xurl .xl{grid-column:1 / -1;font-size:11.5px;color:var(--faint)}.xurl code{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:500 12.5px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;padding:6px 8px;border-radius:8px;background:var(--sunken)}
.xcopy{min-height:32px;padding:0 12px;border-radius:999px;border:1px solid var(--line,var(--border));background:transparent;color:var(--text);font:600 12px/1 Inter,system-ui,sans-serif;cursor:pointer}.xcopy:hover{border-color:var(--accent)}
.xhow{font-size:12.5px;color:var(--accent);text-decoration:none}
.xacts{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}.msg.bot>.xacts,.msg.bot>.xchart{grid-column:2}
.xact{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 12px;border-radius:999px;border:1px solid var(--line,var(--border));background:transparent;color:var(--muted);font:550 12.5px/1 Inter,system-ui,sans-serif;cursor:pointer}.xact:hover,.xact[aria-pressed="true"]{color:var(--text);border-color:color-mix(in srgb,var(--accent) 55%,var(--border))}.xact svg{color:var(--accent)}
.xchart{margin:12px 0 0;padding:12px 14px 8px;border-radius:14px;border:1px solid var(--line,var(--border));background:color-mix(in srgb,var(--surface) 70%,transparent)}.xchart svg{display:block;width:100%;max-width:560px;height:auto}
.xchart .xl{fill:var(--muted);font:500 12px Inter,system-ui,sans-serif}.xchart .xv{fill:var(--text);font:600 12px ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums}.xchart .xb{fill:#3fd0bf}
@media (prefers-reduced-motion:no-preference){.xchart .xb{transform-box:fill-box;transform-origin:left;animation:xg .6s cubic-bezier(.2,.7,.2,1) both;animation-delay:calc(var(--i) * 50ms)}}@keyframes xg{from{transform:scaleX(0)}}
.xchart figcaption{margin-top:4px;font-size:11.5px;color:var(--faint)}
@media print{body{background:#fff !important;color:#000 !important}.bar,.side,.detail,.composer,.ctxbar,.term,.xacts,.xconnect,canvas,header,.skip,#hello{display:none !important}.shell,.scroll,.convo{display:block !important;height:auto !important;overflow:visible !important;border:0 !important;box-shadow:none !important;background:none !important}.msg.you .txt{background:#eee !important;color:#000 !important}.body,.who{color:#000 !important}.xchart{border-color:#ccc !important}.xchart .xl,.xchart .xv{fill:#000}}
`;

const P = PALETTE, inkVars = (m: "light" | "dark") => { const p = P[m]; return `--bg:${p.surface};--surface:${p.surface};--sunken:${p.sunken};--border:${p.border};--line:${p.border};--text:${p.text};--muted:${p.muted};--faint:${p.muted};--accent:${p.accent};--accent-soft:${p.wash};--ok:${p.ok};--track:${p.track};--hover:${p.sunken};--bubble:${p.sunken};--on-bubble:${p.text};--ink:${p.text};--on-ink:${p.surface};color-scheme:${m}`; };

/**
 * The panel as the portal beside it (22 Dec 2026; ../consoleLook.ts): one solid surface with one line, its tokens and its
 * face, corners of 12 and 9, no glass and no pills. The last word in the frame's stylesheet. An invoice is a row as on
 * the Invoices page, its amount at the right; a source is a quiet link behind its sentence.
 */
export const PANEL_LOOK_CSS = `@font-face{font-family:"Mona Sans";src:url(/assets/mona-sans.woff2) format("woff2");font-weight:200 900;font-stretch:75% 125%;font-display:swap}
:root:root:root{${inkVars("light")}}@media (prefers-color-scheme:dark){:root:root:root{${inkVars("dark")}}}
body.embed{--face:"Mona Sans",system-ui,sans-serif;background:var(--surface);color:var(--text);font:460 15px/1.5 var(--face)}body.embed :is(h1,h2,h3,p,a,b,strong,small,span,li,label,summary,button,textarea,figcaption){font-family:var(--face) !important;letter-spacing:0;font-variant-numeric:normal}body.embed :is(b,strong,h1,h2,h3){font-weight:640}
body.embed .shell{background:var(--surface);border:0;box-shadow:none}body.embed .bar{background:none;border-bottom:1px solid var(--border);min-height:54px;padding:8px 10px 8px 16px}body.embed .bar h1{font-size:17px}body.embed :is(.bar .status,.bar .logo,.cx,.ctxbar){display:none}
body.embed .ib,body.embed .send{width:36px;height:36px;border-radius:9px}body.embed .ib:not(:hover){background:none}body.embed .send{background:var(--ink);color:var(--on-ink)}body.embed .send:disabled{background:var(--sunken);color:var(--muted)}
body.embed:not(.own-co) #hello{display:none !important}body.embed .hello h2{font-size:18px}body.embed .hello p{font-size:15px}body.embed .hello .acts.ctx{display:grid !important;grid-template-columns:minmax(0,1fr);gap:0;margin:14px 0 0;border:1px solid var(--border);border-radius:12px;overflow:hidden}body.embed .hello .acts.ctx button{width:100%;min-height:48px;padding:10px 14px;border:0;border-radius:0;background:var(--surface);font-size:15px}body.embed .hello .acts.ctx li+li{border-top:1px solid var(--border)}body.embed .hello .acts.ctx button:hover{background:var(--sunken)}body.embed .hello .acts.ctx button::after{content:"→";color:var(--muted)}body.embed .hello .forpage h3{display:none}
body.embed .scroll{padding:4px 16px 12px}body.embed .msg.bot{grid-template-columns:minmax(0,1fr)}body.embed .msg.bot>.av{display:none}body.embed .msg.bot>*{grid-column:1 !important}body.embed .msg.you .txt{border-radius:12px;padding:9px 13px;font-size:15px}
body.embed .body{font-size:15px;line-height:1.55;overflow-wrap:break-word;word-break:normal}.nb{white-space:nowrap}
.ref{font-size:14px;color:var(--muted)}.body a.ref{color:var(--muted);text-decoration:underline;text-decoration-color:var(--track);text-underline-offset:3px}.body a.ref:hover{color:var(--text)}
.body ul.irows{list-style:none;margin:2px 0 14px;padding:0;border:1px solid var(--border);border-radius:12px;overflow:hidden}.body .irows li{margin:0}.body .irows li+li{border-top:1px solid var(--border)}.body .irows a,.body .irows p{display:flex;align-items:center;gap:4px 14px;margin:0;padding:12px 14px;min-height:52px;color:var(--text);text-decoration:none}.irows a:hover{background:var(--sunken)}.irows a:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}.irows .iv{flex:1;min-width:0}.irows .iv b{display:block;font-size:15px;overflow-wrap:anywhere}.irows .iv small{display:block;font-size:14px;line-height:1.4;color:var(--muted)}.irows .amt{flex:none;font-size:16px;font-weight:680;white-space:nowrap}.irows .more{color:var(--muted);font-size:14px}
body.embed .meta{margin-top:4px}body.embed :is(.how,.note,.mh){font-size:14px;line-height:1.45;color:var(--muted)}body.embed :is(.src,.rv,.xcopy,.fups button,.alink){border-radius:9px;background:var(--surface);border:1px solid var(--border)}body.embed .src b{background:none;color:var(--muted)}
body.embed .xacts{margin-top:2px}body.embed .xact{border:0;border-radius:9px;padding:0 8px 0 0;font-weight:560;color:var(--muted);background:none}body.embed .xact:hover{color:var(--text)}body.embed .xact svg{color:currentColor}
body.embed :is(.trace,.xchart,.xtip,.xconnect,.icard,.att){border-radius:12px;background:var(--surface);border:1px solid var(--border);box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none}
body.embed .composer{background:var(--surface);border-top:0;padding:8px 12px 12px}body.embed .box{border-radius:12px;background:var(--surface);border:1px solid var(--border);box-shadow:none;padding:10px 8px 8px 14px}body.embed .box:focus-within{border-color:var(--accent)}body.embed textarea{min-height:28px;font:460 16px/1.45 var(--face)}body.embed:not(.chatting) #ainote{font-size:14px;text-align:left;margin:10px 2px 0}`;

/**
 * /ask's conversation as clean as its empty state (13 Dec 2026, the owner: "like this kind of screen when you get into
 * chat; the menu is really ugly but Ask Purser is really clean with the globe"): the globe stays behind, the shell has no
 * box, the menu is the same glass card, the thread and the box one centred column.
 */
export const PAGE_CLEAN_CSS = `body.page .shell{background:transparent;-webkit-backdrop-filter:none;backdrop-filter:none;border-color:transparent;box-shadow:none}
body.page .side{background:var(--glass,var(--surface));-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);border:1px solid var(--glass-line,var(--border));border-radius:18px}
body.page .convo>.bar{background:transparent;border-bottom-color:transparent}
body.page:not(.empty) .chat{width:100%;max-width:760px;margin:0 auto}
body.page:not(.empty) .convo>.composer{width:100%;max-width:760px;margin:0 auto;border-top:0;background:transparent}
body.page .composer .box{background:var(--glass,var(--surface));-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px)}
body.page canvas.pw-wave{opacity:1;-webkit-mask-image:none;mask-image:none}
body.page:not(.empty) canvas.pw-wave{opacity:.42}
body.page:not(.empty) .msg.you .txt{background:var(--glass,var(--bubble));-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);border:1px solid var(--glass-line,transparent)}`;

/** The button's panel on the page (page.ts ASK_BUTTON_JS's style): one solid surface, as the portal's cards. */
export const PANEL_FRAME_CSS = `#pask-panel{width:min(420px,calc(100vw - 32px));height:min(640px,calc(100vh - 106px));border-radius:12px;border:1px solid ${P.light.border};background:${P.light.surface};box-shadow:0 18px 48px -18px rgba(11,28,44,.35)}#pask-panel.small{height:186px}@media (prefers-reduced-motion:no-preference){#pask-panel{transition:height .35s cubic-bezier(.2,.7,.2,1)}}@media (prefers-color-scheme:dark){#pask-panel{background:${P.dark.surface};border-color:${P.dark.border};box-shadow:0 18px 48px -18px rgba(0,0,0,.7)}}@media (max-width:560px){#pask-panel{border-radius:0;border:0;width:100%;height:100%}#pask-panel.small{inset:auto 0 0 0;height:200px;border-top:1px solid ${P.light.border}}}`;
