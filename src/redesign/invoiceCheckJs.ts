// The script of the free invoice check's pages (src/redesign/invoiceCheckPage.ts): it hands a file or typed fields to the check's
// worker (src/check/worker.ts) and writes the answer into the page. Every word goes in as text (textContent), never as
// markup; the page's policy allows no connection. The worker is stopped when a file takes too long and started again.
import { LIMITS } from "../check/read.js";

export const CHECK_MS = 12_000;

export const INVOICE_CHECK_JS = `(function () {
  var T = JSON.parse(document.getElementById('run-data').textContent), $ = function (id) { return document.getElementById(id); };
  var root = $('ic'), sheet = $('ic-sheet'), out = $('ic-out'), say = $('ic-say'), form = $('ic-form'), file = $('ic-file'), older = $('ic-older');
  var example = sheet.cloneNode(true), worker = null, busy = 0, turn = 0, asked = 0, timer = 0, now = null, base = null, beside = false;
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function stop() { if (worker) worker.terminate(); worker = null; clearTimeout(timer); }
  function start() {
    if (worker) return worker;
    worker = new Worker(T.worker, { type: 'module', name: 'invoice-check' });
    worker.onmessage = function (e) {
      if (e.data.ready) { $('ic-ready').textContent = T.ready; return; }
      if (e.data.id !== busy) return;
      clearTimeout(timer); busy = 0; root.removeAttribute('aria-busy');
      if (e.data.ok) show(e.data); else refuse(e.data.why);
    };
    worker.onerror = function (e) { e.preventDefault(); var b = busy; stop(); if (b) { busy = 0; refuse('no_worker'); } };
    return worker;
  }
  // The last file or form a visitor gave is the one that counts: a question still running is let go.
  function drop() { turn++; if (busy) stop(); busy = 0; clearTimeout(timer); root.removeAttribute('aria-busy'); }
  function ask(m, move) {
    drop();
    m.id = busy = ++asked; m.lang = T.lang; m.today = today();
    root.setAttribute('aria-busy', 'true'); say.textContent = T.busy; clearTimeout(timer);
    timer = setTimeout(function () { stop(); busy = 0; refuse('too_slow'); }, ${CHECK_MS});
    try { start().postMessage(m, move || []); } catch (x) { stop(); busy = 0; refuse('no_worker'); }
  }
  function refuse(why) {
    root.removeAttribute('aria-busy');
    // Our own reader did not load: a fresh worker asks for it again.
    if (why === 'no_reader') stop();
    say.textContent = (now && beside ? T.older + ' ' : '') + (T.refusals[why] || T.refusals.broken); say.className = 'ic-say on';
    if (why !== 'no_worker' && !now) openForm();
    say.scrollIntoView({ block: 'center' });
  }
  function openForm() { form.hidden = false; $('ic-type').setAttribute('aria-expanded', 'true'); }
  function take(f, older) {
    if (!f) return;
    drop();
    // Another invoice: what was found on the one before goes first, so its verdict and its fields never stand beside this one.
    beside = !!older && !!now; if (!beside && now) clear();
    var mine = turn;
    say.className = 'ic-say';
    if (f.size > ${LIMITS.bytes}) { refuse('too_large'); return; }
    f.arrayBuffer().then(function (b) { if (mine === turn) ask(beside ? { bytes: b, current: now.paper } : { bytes: b }, [b]); }, function () { if (mine === turn) refuse('broken'); });
  }
  function rows(list) {
    var box = el('div', 'ic-rows');
    list.forEach(function (r) {
      if (r.kind === 'gap') { box.appendChild(el('p', 'ic-gap', r.skipped + ' ' + T.skipped)); return; }
      var p = el('div', 'ic-row' + (r.kind ? ' ' + r.kind : '') + (r.marks.length ? ' m' : ''));
      if (r.marks.length) { p.id = 'ic-l' + r.marks[0]; var n = el('span', 'ic-n'); r.marks.forEach(function (k) { var a = el('a', '', String(k)); a.href = '#ic-f' + k; if (k > 3) a.addEventListener('click', function () { fold(true); }); n.appendChild(a); }); p.appendChild(n); }
      var l = el('span', 'ic-t'); r.left.forEach(function (t) { l.appendChild(el('span', '', t)); }); p.appendChild(l);
      if (r.right) p.appendChild(el('span', 'ic-a', r.right));
      box.appendChild(p);
    });
    return box;
  }
  // Three things stand there; the rest opens at one line.
  function fold(on) { var r = $('ic-fold'), b = $('ic-unfold'); if (!r || !b) return; r.className = on ? 'open' : ''; b.setAttribute('aria-expanded', String(on)); }
  function item(f, i, lines) {
    var li = el('li', 'ic-f'); li.id = 'ic-f' + (i + 1); li.value = i + 1;
    var h = el('h3'); if (f.line >= 0) { var a = el('a', '', f.title); a.href = '#ic-l' + (i + 1); h.appendChild(a); } else h.textContent = f.title;
    // On a phone the list is the titles; the rest of a finding opens at "Why". On a wide screen and on paper all of it stands there.
    var full = el('div', 'ic-full'), open = el('button', 'ic-open', T.why); full.id = 'ic-w' + (i + 1); open.type = 'button'; open.setAttribute('aria-expanded', 'false'); open.setAttribute('aria-controls', full.id); open.appendChild(el('span', 'vh', ': ' + f.title));
    open.addEventListener('click', function () { open.setAttribute('aria-expanded', String(li.classList.toggle('open'))); });
    li.appendChild(h); li.appendChild(open); li.appendChild(full); full.appendChild(el('p', '', f.why));
    if (f.line >= 0 && !f.said) { var q = el('p', 'ic-strip'); q.appendChild(el('span', 'vh', T.lineOf + ' ')); q.appendChild(el('span', '', lines[f.line].trim().replace(/ {2,}/g, ' ').slice(0, 180))); full.appendChild(q); }
    if (f.now) full.appendChild(el('p', 'ic-now', f.now));
    return li;
  }
  function list(from, all, lines) { var o = el('ol', 'ic-list'); from.forEach(function (f) { o.appendChild(item(f, all.indexOf(f), lines)); }); return o; }
  function show(a) {
    beside = false;
    now = a; paperIs('result'); if (a.paper.kind !== 'typed') base = a.paper; say.textContent = ''; say.className = 'ic-say'; form.hidden = true; $('ic-type').setAttribute('aria-expanded', 'false');
    var first = a.findings.filter(function (f) { return f.ask; }), also = a.findings.filter(function (f) { return !f.ask; }), lines = a.paper.lines;
    out.replaceChildren();
    var credit = a.findings.filter(function (f) { return f.code === 'credit_note'; })[0];
    var h = el('h2', 'ic-h', a.verdict === 'stop' ? (first.length === 1 ? T.first1 : T.firstN.replace('#', first.length)) : a.verdict === 'credit' ? credit.title + '. ' + credit.why : a.verdict === 'little' ? (a.asked ? T.littleTyped : T.little) : a.verdict === 'look' ? T.ahead : T.nothing);
    if (!first.length) h.className = 'ic-h ic-none';
    if (!first.length && credit) h.id = 'ic-f' + (a.findings.indexOf(credit) + 1);
    if (!first.length && credit) also = also.filter(function (f) { return f !== credit; });
    h.tabIndex = -1; $('ic-head').replaceChildren(h);
    // Only what was counted, never more: what is not named here was not counted.
    // A sentence about another account, haste or not calling: the one advice that settles it stands in the result itself.
    if (a.findings.some(function (f) { return f.code === 'bank_change' || f.code === 'speed' || f.code === 'bypass'; })) out.appendChild(el('p', 'ic-now', T.phone));
    if (!first.length && a.counted.length) out.appendChild(el('p', 'ic-soft', T.counted + ' ' + a.counted.map(function (k) { return T.counts[k]; }).join(', ') + '.'));
    if (a.little && first.length && !a.asked) out.appendChild(el('p', 'ic-soft', T.littleToo));
    if (a.paper.layered) out.appendChild(el('p', 'ic-soft', T.layered));
    var top = first.slice(0, 3), then = also.slice(0, 3 - top.length), later = first.slice(3), last = also.slice(then.length);
    if (top.length) out.appendChild(list(top, a.findings, lines));
    if (then.length) { out.appendChild(el('h2', 'ic-h2', T.also)); out.appendChild(list(then, a.findings, lines)); }
    if (later.length + last.length) {
      var n = later.length + last.length, b = el('button', 'ic-link', n === 1 ? T.more1 : T.moreN.replace('#', n)), r = el('div'); b.type = 'button'; b.id = 'ic-unfold'; r.id = 'ic-fold'; b.setAttribute('aria-expanded', 'false'); b.setAttribute('aria-controls', 'ic-fold');
      b.addEventListener('click', function () { fold(r.className !== 'open'); });
      if (later.length) r.appendChild(list(later, a.findings, lines));
      if (last.length) { if (!then.length) r.appendChild(el('h2', 'ic-h2', T.also)); r.appendChild(list(last, a.findings, lines)); }
      out.appendChild(b); out.appendChild(r);
    }
    var dl = $('ic-facts'); dl.replaceChildren();
    a.typed && Object.keys(T.labels).forEach(function (k) { if (k === 'words') return; var v = a.typed[k]; var d = el('div'); d.appendChild(el('dt', '', T.labels[k])); d.appendChild(el('dd', v ? '' : 'no', v ? words(k, v) : T.none)); dl.appendChild(d); });
    $('ic-date').textContent = T.checkedOn + ' ' + new Date().toLocaleDateString(T.lang === 'nl' ? 'nl-NL' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    sheet.replaceChildren(rows(a.rows)); sheet.classList.remove('ex'); $('ic-cap').hidden = true;
    ['supplier', 'no', 'total', 'iban'].forEach(function (k) { $('ic-c-' + k).textContent = a.typed[k] ? words(k, a.typed[k]) : ''; });
    root.classList.add('done'); $('ic-more').hidden = false; $('ic-start').hidden = true;
    h.focus({ preventScroll: true }); root.scrollIntoView({ block: 'start' });
  }
  function words(k, v) {
    if (k === 'iban') return v.replace(/(.{4})(?=.)/g, '$1 ');
    if ((k === 'subtotal' || k === 'tax' || k === 'total') && now) { if (!now.paper.facts.currency) return T.lang === 'nl' ? v.replace('.', ',') : v; try { return new Intl.NumberFormat(T.lang === 'nl' ? 'nl-NL' : 'en-GB', { style: 'currency', currency: now.paper.facts.currency }).format(Number(v)); } catch (x) { return v; } }
    if ((k === 'date' || k === 'due') && /^\\d{4}-\\d\\d-\\d\\d$/.test(v)) return new Date(v + 'T12:00:00').toLocaleDateString(T.lang === 'nl' ? 'nl-NL' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    return v;
  }
  function again() {
    clear(); $('ic-pick').focus({ preventScroll: true }); root.scrollIntoView({ block: 'start' });
  }
  function clear() {
    drop(); now = base = null; paperIs('call'); form.reset(); form.hidden = true; say.textContent = ''; say.className = 'ic-say'; out.replaceChildren(); $('ic-head').replaceChildren(); root.classList.remove('done'); $('ic-more').hidden = true; $('ic-start').hidden = false;
    sheet.replaceChildren.apply(sheet, Array.prototype.slice.call(example.cloneNode(true).childNodes)); sheet.classList.add('ex'); $('ic-cap').hidden = false;
    ['supplier', 'no', 'total', 'iban'].forEach(function (k) { $('ic-c-' + k).textContent = ''; });
  }
  // The browser's own print key prints what is on the page: the result, or the call-back form when there is none.
  function paperIs(what) { document.body.setAttribute('data-print', what); }
  function print(what) { paperIs(what); window.print(); }
  window.addEventListener('afterprint', function () { paperIs(now ? 'result' : 'call'); });

  document.documentElement.classList.add('js');
  $('ic-pick').addEventListener('click', function () { file.click(); });
  file.addEventListener('change', function () { take(file.files[0]); file.value = ''; });
  $('ic-beside').addEventListener('click', function () { older.click(); });
  older.addEventListener('change', function () { take(older.files[0], true); older.value = ''; });
  $('ic-type').addEventListener('click', function () { form.hidden = !form.hidden; this.setAttribute('aria-expanded', String(!form.hidden)); if (!form.hidden) form.elements.supplier.focus(); });
  $('ic-fix').addEventListener('click', function () { openForm(); Object.keys(now.typed).forEach(function (k) { if (form.elements[k]) form.elements[k].value = words(k, now.typed[k]); }); form.elements.supplier.focus(); });
  $('ic-again').addEventListener('click', again);
  $('ic-print').addEventListener('click', function () { print('result'); });
  $('ic-print-call').addEventListener('click', function () { print('call'); });
  form.addEventListener('submit', function (e) {
    e.preventDefault(); var f = {}; Array.prototype.forEach.call(form.elements, function (i) { if (i.name && i.value.trim()) f[i.name] = i.value; });
    if (!f.iban && !f.vat && !f.total) { $('ic-wrong').textContent = T.wrong; form.elements.iban.focus(); return; }
    $('ic-wrong').textContent = ''; beside = false; ask(now ? { fields: f, of: base || undefined } : { fields: f });
  });
  var depth = 0;
  document.addEventListener('dragenter', function (e) { e.preventDefault(); depth++; root.classList.add('over'); });
  document.addEventListener('dragleave', function () { if (--depth <= 0) { depth = 0; root.classList.remove('over'); } });
  document.addEventListener('dragover', function (e) { e.preventDefault(); });
  document.addEventListener('drop', function (e) { e.preventDefault(); depth = 0; root.classList.remove('over'); take(e.dataTransfer && e.dataTransfer.files[0]); });
  // The warm-up has an id of its own: when it fails, a visitor who chose nothing hears nothing.
  // The rest of the check's own files, once the page stands still: from then on it works without a connection.
  function warm() { if (navigator.connection && navigator.connection.saveData) return; try { start().postMessage({ id: -1, warm: true, lang: T.lang, today: '' }); } catch (x) { stop(); } }
  window.addEventListener('load', function () { (window.requestIdleCallback || function (f) { setTimeout(f, 1500); })(warm, { timeout: 4000 }); });
})();`;
