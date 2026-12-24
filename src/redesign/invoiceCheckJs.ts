// The script of the free invoice check's pages (src/redesign/invoiceCheckPage.ts): it hands a file or typed fields to the check's
// worker (src/check/worker.ts) and writes the answer into the page. Every word goes in as text (textContent), never as
// markup; the page's policy allows no connection. The worker is stopped when a file takes too long and started again.
import { LIMITS } from "../check/read.js";

export const CHECK_MS = 12_000;

export const INVOICE_CHECK_JS = `(function () {
  var T = JSON.parse(document.getElementById('run-data').textContent), $ = function (id) { return document.getElementById(id); };
  var root = $('ic'), sheet = $('ic-sheet'), out = $('ic-out'), say = $('ic-say'), form = $('ic-form'), file = $('ic-file'), older = $('ic-older');
  var askForm = $('ic-ask'), put = askForm.elements, wasForm = $('ic-was');
  // paper: the file as read. said: what the visitor confirmed; nothing when they skipped. now: the last result. earlier: the invoice it was laid beside. before: the account on this paper they say they paid before. was: the earlier invoice as read, while we ask about its account. sheetLines: what the paper beside the question says.
  var example = sheet.cloneNode(true), worker = null, busy = 0, turn = 0, asked = 0, timer = 0, paper = null, places = {}, many = false, said, now = null, earlier, beside = false, was = null, sheetLines = [], before = '';
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function stop() { if (worker) worker.terminate(); worker = null; clearTimeout(timer); }
  function start() {
    if (worker) return worker;
    worker = new Worker(T.worker, { type: 'module', name: 'invoice-check' });
    worker.onmessage = function (e) {
      if (e.data.ready) return;
      if (e.data.id !== busy) return;
      clearTimeout(timer); busy = 0; root.removeAttribute('aria-busy');
      if (!e.data.ok) refuse(e.data.why); else if (e.data.question) (beside ? earlierOne : question)(e.data); else show(e.data);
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
    beside = !!older && !!now; if (!beside && (now || paper)) clear();
    var mine = turn;
    say.className = 'ic-say';
    if (f.size > ${LIMITS.bytes}) { refuse('too_large'); return; }
    f.arrayBuffer().then(function (b) { if (mine === turn) ask({ bytes: b }, [b]); }, function () { if (mine === turn) refuse('broken'); });
  }
  function rows(list) {
    var box = el('div', 'ic-rows');
    list.forEach(function (r) {
      if (r.kind === 'gap') { box.appendChild(el('p', 'ic-gap', r.skipped + ' ' + T.skipped)); return; }
      var p = el('div', 'ic-row' + (r.kind ? ' ' + r.kind : '') + (r.marks.length ? ' m' : ''));
      p.id = 'ic-p' + r.line; if (r.marks.length) { p.id = 'ic-l' + r.marks[0]; var n = el('span', 'ic-n'); r.marks.forEach(function (k) { var a = el('a', '', String(k)); a.href = '#ic-f' + k; if (k > 3) a.addEventListener('click', function () { fold(true); }); n.appendChild(a); }); p.appendChild(n); }
      var l = el('span', 'ic-t'); r.left.forEach(function (t) { l.appendChild(el('span', '', t)); }); p.appendChild(l);
      if (r.right) p.appendChild(el('span', 'ic-a', r.right));
      box.appendChild(p);
    });
    return box;
  }
  // The one question. Touching a value lights its line up on the paper; on a phone the line stands under the value.
  var lit = null, strip = el('p', 'ic-strip');
  function light(line, field) {
    if (lit) lit.classList.remove('lit'); lit = line >= 0 ? $('ic-p' + line) : null; strip.remove();
    if (!lit) return;
    lit.classList.add('lit');
    if (window.matchMedia('(min-width: 980px)').matches) lit.scrollIntoView({ block: 'nearest' });
    else if (field) { strip.textContent = sheetLines[line].trim().replace(/ {2,}/g, ' ').slice(0, 180); field.appendChild(strip); }
  }
  function question(a) {
    paper = a.paper; before = ''; var q = a.question; places = q.at; many = q.accounts.length > 1; askForm.reset(); $('ic-q-iban').textContent = q.unread && !q.accounts.length ? T.unread : T.iban; $('ic-another').hidden = true; sums(false);
    put.supplier.value = q.supplier; put.iban.value = q.accounts[0] ? words('iban', q.accounts[0].no) : ''; places.iban = q.accounts[0] ? q.accounts[0].line : -1;
    ['total', 'subtotal', 'tax'].forEach(function (k) { put[k].value = q[k] ? words(k, q[k]) : ''; }); put.rate.value = q.rate;
    $('ic-one').hidden = many; $('ic-many').hidden = !many; sheetLines = paper.lines;
    choices($('ic-list'), many ? q.accounts : [], 'pay', $('ic-another'), $('ic-choose'), put.another);
    sheet.replaceChildren(rows(a.rows)); sheet.classList.remove('ex'); $('ic-cap').hidden = true; asking();
  }
  // One line per account to choose from, and one for another number.
  function choices(l, accounts, name, more, wrong, other) {
    l.replaceChildren(); more.hidden = true; if (!accounts.length) return;
    accounts.concat({ no: '', line: -1, words: '' }).forEach(function (x) {
      var o = el('label', 'ic-pay'), i = el('input'); i.type = 'radio'; i.name = name; i.value = x.no; o.appendChild(i); o.appendChild(el('b', '', x.no ? words('iban', x.no) : T.another)); if (x.words) o.appendChild(el('span', '', x.words));
      i.addEventListener('change', function () { wrong.textContent = ''; more.hidden = !!x.no; light(x.line); if (!x.no) other.focus(); }); l.appendChild(o);
    });
  }
  function chosen(fields, name) { var c = Array.prototype.filter.call(fields, function (i) { return i.name === name && i.checked; })[0]; return c ? c.value : null; }
  // The invoice paid before: only its account is asked, beside its own paper.
  function earlierOne(a) {
    var q = a.question, several = q.accounts.length > 1, f = wasForm.elements; was = a.paper.facts; wasForm.reset(); sheetLines = a.paper.lines;
    f.was.value = q.accounts[0] && !several ? words('iban', q.accounts[0].no) : ''; wasForm.setAttribute('data-line', q.accounts[0] ? q.accounts[0].line : -1);
    $('ic-was-h').textContent = q.accounts.length === 1 ? T.was : T.wasWhich; $('ic-was-one').hidden = several; $('ic-was-many').hidden = !several; $('ic-was-choose').textContent = '';
    choices($('ic-was-list'), several ? q.accounts : [], 'before', $('ic-was-another'), $('ic-was-choose'), f.wasOther);
    sheet.replaceChildren(rows(a.rows)); shell(); askForm.hidden = true; wasForm.hidden = false; $('ic-was-h').focus({ preventScroll: true }); root.scrollIntoView({ block: 'start' });
  }
  function compared(paid) { var m = { judge: now.paper, said: said, earlier: was, before: before }; if (paid) m.paid = paid; ask(m); }
  function asking(sum) {
    shell(); wasForm.hidden = true; askForm.hidden = false; $('ic-choose').textContent = '';
    if (sum) { sums(true); put.subtotal.focus({ preventScroll: true }); $('ic-sum').scrollIntoView({ block: 'center' }); } else { $('ic-ask-h').focus({ preventScroll: true }); root.scrollIntoView({ block: 'start' }); }
  }
  function shell() { root.classList.remove('done'); root.classList.add('asking'); paperIs('call'); $('ic-head').replaceChildren(); $('ic-more').hidden = true; $('ic-start').hidden = true; form.hidden = true; say.textContent = ''; say.className = 'ic-say'; }
  function sums(on) { $('ic-sums').hidden = !on; $('ic-sum').setAttribute('aria-expanded', String(on)); }
  function judge() { ask({ judge: paper, said: said, earlier: earlier, before: before }); }
  // Three things stand there; the rest opens at one line.
  function fold(on) { var r = $('ic-fold'), b = $('ic-unfold'); if (!r || !b) return; r.className = on ? 'open' : ''; b.setAttribute('aria-expanded', String(on)); }
  function item(f, i, lines) {
    var li = el('li', 'ic-f'); li.id = 'ic-f' + (i + 1); li.value = i + 1;
    var h = el('h3'); if (f.line >= 0) { var a = el('a', '', f.title); a.href = '#ic-l' + (i + 1); h.appendChild(a); } else h.textContent = f.title;
    // A stop stands open everywhere. Of the others a phone shows the title and what to do; the rest opens at "Why".
    var full = el('div', 'ic-full'), open = el('button', 'ic-open', T.why); full.id = 'ic-w' + (i + 1); open.type = 'button'; open.setAttribute('aria-expanded', 'false'); open.setAttribute('aria-controls', full.id); open.appendChild(el('span', 'vh', ': ' + f.title));
    open.addEventListener('click', function () { open.setAttribute('aria-expanded', String(li.classList.toggle('open'))); });
    li.appendChild(h); if (f.ask || !f.now) li.classList.add('open'); else li.appendChild(open); li.appendChild(full); full.appendChild(el('p', '', f.why));
    if (f.line >= 0 && !f.said) { var q = el('p', 'ic-strip'); q.appendChild(el('span', 'vh', T.lineOf + ' ')); q.appendChild(el('span', '', lines[f.line].trim().replace(/ {2,}/g, ' ').slice(0, 180))); full.appendChild(q); }
    if (f.now || f.choices) { var act = el('div', 'ic-do'), p = el('p', 'ic-now', f.now); p.id = 'ic-d' + (i + 1); act.appendChild(p); li.appendChild(act);
      if (f.choices) { act.setAttribute('role', 'group'); act.setAttribute('aria-labelledby', p.id); f.choices.forEach(function (no) { var c = el('button', 'ic-link', words('iban', no)); c.type = 'button'; c.addEventListener('click', function () { before = no; judge(); }); act.appendChild(c); }); } }
    return li;
  }
  function list(from, all, lines) { var o = el('ol', 'ic-list'); from.forEach(function (f) { o.appendChild(item(f, all.indexOf(f), lines)); }); return o; }
  function show(a) {
    beside = false; now = a; said = a.said; earlier = a.earlier; paper = a.paper; paperIs('result'); say.textContent = ''; say.className = 'ic-say'; form.hidden = true; askForm.hidden = wasForm.hidden = true; was = null; light(-1); $('ic-type').setAttribute('aria-expanded', 'false');
    var first = a.findings.filter(function (f) { return f.ask; }), also = a.findings.filter(function (f) { return !f.ask; }), lines = a.paper.lines;
    out.replaceChildren();
    var credit = a.findings.filter(function (f) { return f.code === 'credit_note'; })[0];
    var h = el('h2', 'ic-h', a.verdict === 'stop' ? (first.length === 1 ? T.first1 : T.firstN.replace('#', first.length)) : a.verdict === 'credit' ? credit.title + '. ' + credit.why : a.verdict === 'little' ? (a.paper.kind === 'typed' ? T.littleTyped : T.little) : a.verdict === 'look' ? T.ahead : T.nothing);
    if (!first.length) h.className = 'ic-h ic-none';
    if (!first.length && credit) h.id = 'ic-f' + (a.findings.indexOf(credit) + 1);
    if (!first.length && credit) also = also.filter(function (f) { return f !== credit; });
    h.tabIndex = -1; $('ic-head').replaceChildren(h); if (a.verdict === 'good') $('ic-head').appendChild(el('p', '', a.earlier ? T.seen : T.unseen));
    // Without an earlier invoice, comparing is the one big step after "nothing odd"; after comparing it is not asked again.
    $('ic-cmp').hidden = a.verdict === 'good' || !!a.earlier;
    if (a.verdict === 'good' && !a.earlier) { var cmp = el('button', 'btn primary ic-cmp', T.compare); cmp.type = 'button'; cmp.addEventListener('click', function () { older.click(); }); $('ic-head').appendChild(cmp); }
    // What one call to the supplier settles: said once, above the list.
    if (a.phone) out.appendChild(el('p', 'ic-now', T.phone));
    if (a.paper.layered) out.appendChild(el('p', 'ic-soft', T.layered));
    var top = first.slice(0, 3), then = also.slice(0, 3 - top.length), later = first.slice(3), last = also.slice(then.length);
    if (top.length) out.appendChild(list(top, a.findings, lines));
    if (then.length) { if (top.length || a.verdict !== 'look') out.appendChild(el('h2', 'ic-h2', T.also)); out.appendChild(list(then, a.findings, lines)); }
    if (later.length + last.length) {
      var b = el('button', 'ic-link', T.rest), r = el('div'); b.type = 'button'; b.id = 'ic-unfold'; r.id = 'ic-fold'; b.setAttribute('aria-expanded', 'false'); b.setAttribute('aria-controls', 'ic-fold');
      b.addEventListener('click', function () { fold(r.className !== 'open'); });
      if (later.length) r.appendChild(list(later, a.findings, lines));
      if (last.length) { if (!then.length && top.length) r.appendChild(el('h2', 'ic-h2', T.also)); r.appendChild(list(last, a.findings, lines)); }
      out.appendChild(b); out.appendChild(r);
    }
    // Only what was counted, never more: what is not named here was not counted.
    if (!first.length && a.counted.length) out.appendChild(el('p', 'ic-soft', T.counted + ' ' + a.counted.map(function (k) { return T.counts[k]; }).join(', ').replace(/, ([^,]*)$/, (T.lang === 'nl' ? ' en ' : ' and ') + '$1') + '.'));
    if (a.little && first.length && a.paper.kind !== 'typed') out.appendChild(el('p', 'ic-soft', T.littleToo));
    if (a.verdict !== 'credit' && !a.summed) { var odd = a.findings.some(function (f) { return f.code === 'sum_read'; }), s = el('p', 'ic-soft', odd ? '' : T.unsummed + ' '), g = el('button', 'ic-link', T.sumOpen); g.type = 'button'; g.addEventListener('click', function () { back(true); }); s.appendChild(g); out.appendChild(s); }
    else if (a.summed && !a.rated) out.appendChild(el('p', 'ic-soft', T.unrated));
    // On paper: the account that was chosen.
    if (a.said && a.said.iban) out.appendChild(el('p', 'ic-onpaper', T.chosen + ' ' + words('iban', a.said.iban) + '.'));
    $('ic-date').textContent = T.checkedOn + ' ' + new Date().toLocaleDateString(T.lang === 'nl' ? 'nl-NL' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    sheet.replaceChildren(rows(a.rows)); sheet.classList.remove('ex'); $('ic-cap').hidden = true;
    ['supplier', 'no', 'total', 'iban'].forEach(function (k) { $('ic-c-' + k).textContent = a.call[k] ? words(k, a.call[k]) : ''; });
    root.classList.remove('asking'); root.classList.add('done'); $('ic-more').hidden = false; $('ic-start').hidden = true;
    h.focus({ preventScroll: true }); root.scrollIntoView({ block: 'start' });
  }
  function words(k, v) {
    if (k === 'iban') return /^[A-Z]{2}\\d/.test(v) && v.indexOf(' ') < 0 ? v.replace(/(.{4})(?=.)/g, '$1 ') : v;
    if ((k === 'subtotal' || k === 'tax' || k === 'total') && paper) { if (!paper.facts.currency) return T.lang === 'nl' ? v.replace('.', ',') : v; try { return new Intl.NumberFormat(T.lang === 'nl' ? 'nl-NL' : 'en-GB', { style: 'currency', currency: paper.facts.currency }).format(Number(v)); } catch (x) { return v; } }
    return v;
  }
  function again() {
    clear(); $('ic-pick').focus({ preventScroll: true }); root.scrollIntoView({ block: 'start' });
  }
  function clear() {
    drop(); now = paper = null; before = ''; said = earlier = undefined; light(-1); paperIs('call'); form.reset(); form.hidden = true; askForm.hidden = wasForm.hidden = true; was = null; root.classList.remove('asking'); say.textContent = ''; say.className = 'ic-say'; out.replaceChildren(); $('ic-head').replaceChildren(); root.classList.remove('done'); $('ic-more').hidden = true; $('ic-start').hidden = false;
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
  function back(sum) { if (now && now.paper.kind === 'typed') { $('ic-start').hidden = false; openForm(); form.elements[sum ? 'subtotal' : 'supplier'].focus(); } else asking(sum); }
  $('ic-back').addEventListener('click', function () { back(false); });
  askForm.addEventListener('focusin', function (e) { var k = e.target.name; if (k === 'pay' || !(k in places)) return; light(places[k], e.target.parentNode); });
  $('ic-sum').addEventListener('click', function () { sums($('ic-sums').hidden); });
  $('ic-skip').addEventListener('click', function () { said = undefined; judge(); });
  askForm.addEventListener('submit', function (e) {
    e.preventDefault(); var iban = put.iban.value;
    if (many) { iban = chosen(put, 'pay') === '' ? put.another.value.trim() : chosen(put, 'pay') || ''; if (!iban) { $('ic-choose').textContent = T.choose; $('ic-many').scrollIntoView({ block: 'center' }); return; } }
    said = { supplier: put.supplier.value, iban: iban, total: put.total.value }; if (!$('ic-sums').hidden) said.sum = { subtotal: put.subtotal.value, tax: put.tax.value, rate: put.rate.value, other: put.other.value };
    judge();
  });
  wasForm.addEventListener('focusin', function (e) { if (e.target.name === 'was') light(Number(wasForm.getAttribute('data-line')), e.target.parentNode); });
  $('ic-was-skip').addEventListener('click', function () { compared(''); });
  wasForm.addEventListener('submit', function (e) {
    e.preventDefault(); var f = wasForm.elements, c = chosen(f, 'before'), paid = ($('ic-was-many').hidden ? f.was.value : c === '' ? f.wasOther.value : c || '').trim();
    if (!paid) { $('ic-was-choose').textContent = T.wasChoose; $('ic-was-choose').scrollIntoView({ block: 'center' }); return; }
    compared(paid);
  });
  $('ic-again').addEventListener('click', again);
  $('ic-print').addEventListener('click', function () { print('result'); });
  $('ic-print-call').addEventListener('click', function () { print('call'); });
  form.addEventListener('submit', function (e) {
    e.preventDefault(); var f = {}; Array.prototype.forEach.call(form.elements, function (i) { if (i.name && i.value.trim()) f[i.name] = i.value; });
    if (!f.iban && !f.vat && !f.total) { $('ic-wrong').textContent = T.wrong; form.elements.iban.focus(); return; }
    $('ic-wrong').textContent = ''; beside = false; ask({ fields: f, earlier: earlier });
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
