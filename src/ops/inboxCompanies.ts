// Companies, the owner's records on /inbox (22 Dec 2026): a list by stage that reads on a phone, and one company at a time
// with its next step on top. It draws what worker/src/crmDesk.ts answers (src/company/crm.ts), in English or Dutch, with the
// DOM only: a name, a note or a pasted mail is text, never markup. No name is ever in an address: the page posts what it
// looks for. It runs inside the inbox's one script (./inboxPage.ts) with the helpers of ./inboxGrowth.ts and ./inboxToday.ts.
import { FIRM_QUESTIONS, FIRM_WORDS, PORTAL_URL } from "../company/pilots.js";
import { CRM_PATH, FILE_MAX_BYTES, STAGES, STAGE_WORDS } from "../company/crm.js";

export const COMPANIES_CSS = `
.ib-wrap.on-co .ib-status:not(.bad) { display: none; }
.co h2 { margin: 28px 4px 10px; } .co .gw-card + .gw-card { margin-top: 12px; } .co p.gw-sub { margin: 10px 4px 0; }
.co-find { display: flex; gap: 10px; margin: 0 0 16px; } .co-find input { flex: 1; min-width: 0; background: var(--gc); }
.co-row { min-height: 64px; } .co-row .gw-sub { display: block; margin-top: 2px; }
.co-back { margin: 0 0 12px -8px; padding: 0 8px; border-color: transparent; color: var(--gm); }
.co-next { padding: 22px 20px; display: grid; gap: 10px; } .co-next h2 { margin: 0; font-size: 28px; font-weight: 600; letter-spacing: -.025em; line-height: 1.15; overflow-wrap: anywhere; } .co-next h2:focus { outline: none; } .co-next .co-when { color: var(--gm); font-size: 17px; } .co .co-next > details { border-top: 1px solid var(--gl); margin: 8px -20px -22px; padding: 6px 20px; }
.co-pick { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; border: 0; margin: 0; padding: 0; min-width: 0; } .co-pick label { display: flex; align-items: center; justify-content: center; min-height: 48px; border: 1px solid var(--gi); border-radius: 10px; color: var(--gt); font-size: 16px; font-weight: 600; cursor: pointer; } .co-pick input { position: absolute; opacity: 0; width: 1px; min-height: 0; height: 1px; padding: 0; } .co-pick label:has(:checked) { background: var(--gt); color: var(--gb); border-color: var(--gt); } .co-pick label:has(:focus-visible) { outline: 3px solid var(--ga); outline-offset: 2px; }
.gw label.co-tick { display: flex; align-items: center; gap: 12px; min-height: 44px; color: var(--gt); font-size: 16px; } .co input[type="file"]::file-selector-button { min-height: 32px; margin-right: 12px; padding: 0 12px; border: 1px solid var(--gi); border-radius: 8px; background: transparent; color: var(--gt); font: inherit; font-size: 15px; font-weight: 600; } :root[data-theme="light"] .co { color-scheme: light; } :root[data-theme="dark"] .co { color-scheme: dark; }
.co-tick input { flex: none; width: 22px; min-height: 22px; height: 22px; padding: 0; accent-color: var(--gt); }
.co-line { padding: 16px 20px; border-top: 1px solid var(--gl); display: grid; gap: 6px; } .co-line:first-child { border-top: 0; } .co-line .gw-text { font-size: 16px; } .co-line summary { font-size: 14px; color: var(--gm); font-weight: 400; } .co a.gw-b { color: var(--gt); text-decoration: none; } .co-line a { color: var(--gt); text-decoration-color: var(--gi); text-underline-offset: 4px; min-height: 44px; display: inline-flex; align-items: center; } .co-line .gw-b { min-height: 44px; font-size: 15px; justify-self: start; }
.co .gw-card > details { padding: 6px 20px; } .co .gw-card > details + *, .co .gw-card > * + details { border-top: 1px solid var(--gl); } .co .gw-card > details[open] { padding-bottom: 20px; } .co details .gw-form { padding: 0; }
.co-no { color: var(--gw); }
@media (max-width: 420px) { .co .gw-acts .gw-b { flex: 1 1 auto; } }
`;

export const COMPANIES_HTML = `<section class="gw co" id="co" aria-labelledby="ib-title" hidden>
  <div id="co-list"></div>
  <div id="co-one" hidden></div>
  <p class="gw-toast" id="co-toast" role="status" aria-live="polite"></p>
</section>`;

const T = {
  title: ["Companies", "Bedrijven"], search: ["Search", "Zoek"], searchFor: ["Name or address", "Naam of adres"], all: ["All companies", "Alle bedrijven"], noneYet: ["No companies yet.", "Nog geen bedrijven."], notFound: ["Nothing found.", "Niets gevonden."],
  add: ["Add a company", "Voeg een bedrijf toe"], name: ["Name", "Naam"], site: ["Website", "Website"], where: ["E-mail address, or whom on LinkedIn", "E-mailadres, of wie op LinkedIn"], keep: ["Keep", "Bewaar"],
  noKey: ["Set PILOT_SEAL_KEY first. Names are stored only sealed.", "Zet eerst PILOT_SEAL_KEY. Namen worden alleen versleuteld bewaard."], unread: ["Some rows were stored under another key and cannot be shown.", "Sommige rijen zijn met een andere sleutel bewaard en zijn niet te tonen."],
  noNext: ["No next step.", "Geen volgende stap."], plan: ["Plan a next step", "Plan een volgende stap"], change: ["Change it", "Wijzig"], what: ["What you will do", "Wat je gaat doen"], when: ["On", "Op"], done: ["Done", "Gedaan"], before: ["Before", "Vóór"], from: ["From", "Vanaf"], growth: ["Open Growth", "Open Groei"], requests: ["Open the request", "Open de aanvraag"],
  message: ["The message", "Het bericht"], happened: ["What happened", "Wat er gebeurde"], write: ["Write down what happened", "Schrijf op wat er gebeurde"], more: ["More", "Meer"], move: ["Change the stage or the pilot", "Wijzig de fase of de pilot"], download: ["Download", "Download"], answer: ["They wrote", "Zij schreven"], call: ["You called", "Je belde"], note: ["Note", "Notitie"], line: ["In one line", "In één zin"], paste: ["Paste what they wrote", "Plak wat ze schreven"], pasteWhy: ["Read once for a request to stop, then forgotten.", "Eén keer gelezen op een verzoek om te stoppen, daarna vergeten."], whole: ["Keep the whole message", "Bewaar het hele bericht"], wholeWhy: ["Sealed, and deleted with the rest.", "Versleuteld, en verwijderd met de rest."],
  people: ["People", "Mensen"], noPeople: ["Nobody yet.", "Nog niemand."], yes: ["You may write", "Je mag schrijven"], from2: ["From", "Van"], until: ["Kept until", "Bewaard tot"], runs: ["Kept while it runs", "Bewaard zolang het loopt"], why: ["Why", "Waarom"], copyOf: ["Download their data", "Download hun gegevens"], erase: ["Erase", "Wis"], sure: ["Tap again to erase", "Tik nog eens om te wissen"], addPerson: ["Add a person", "Voeg iemand toe"], edit: ["Change", "Wijzig"], role: ["Role", "Rol"], by: ["Reach by", "Bereik via"], email: ["E-mail", "E-mail"], phone: ["Phone", "Telefoon"], yesCall: ["You may call", "Je mag bellen"], quote: ["The words there that ask for offers", "De woorden daar die om aanbiedingen vragen"], found: ["Where you found it", "Waar je het vond"], foundWhere: ["The page, or when and how they asked", "De pagina, of wanneer en hoe ze erom vroegen"], onSite: ["On their website", "Op hun website"], kvk: ["In the trade register", "In het Handelsregister"], onLinkedIn: ["On LinkedIn", "Op LinkedIn"], invited: ["They asked for contact", "Ze vroegen om contact"], legal: ["Legal form", "Rechtsvorm"], unknown: ["Not looked up yet", "Nog niet opgezocht"], company: ["A company (bv, nv)", "Een bedrijf (bv, nv)"], person: ["Eenmanszaak, vof or maatschap", "Eenmanszaak, vof of maatschap"],
  copy: ["Copy the message", "Kopieer het bericht"], sentIt: ["I sent it", "Ik heb het verstuurd"], theCall: ["For the call", "Voor het gesprek"], refused: ["Not ready to send:", "Niet klaar om te versturen:"], aboutPilot: ["The pilot", "De pilot"],
  firm: ["Ask at the first talk", "Vraag bij het eerste gesprek"], open: ["open", "open"], allKnown: ["all answered", "alles beantwoord"], agreement: ["Agreement", "Overeenkomst"], none: ["not sent", "niet verstuurd"], sent: ["sent", "verstuurd"], signed: ["signed", "getekend"], state: ["Where it stands", "Hoe het ervoor staat"], version: ["Version", "Versie"], day: ["On", "Op"], price: ["Agreed price, euro a month", "Afgesproken prijs, euro per maand"], priceFrom: ["From", "Vanaf"], priceBad: ["Write the price as 49 or 49,50.", "Schrijf de prijs als 49 of 49,50."], record: ["This is your own note. The agreement itself is recorded in Purser Cloud.", "Dit is je eigen notitie. De overeenkomst zelf leg je vast in Purser Cloud."], portal: ["Open Purser Cloud", "Open Purser Cloud"],
  counts: ["Numbers", "Aantallen"], notKnown: ["unknown", "onbekend"], countsWhy: ["From their own progress page. This desk cannot see their invoices.", "Van hun eigen voortgangspagina. Deze pagina kan hun facturen niet zien."], cIn: ["Invoices in", "Facturen binnen"], cCfo: ["To the CFO", "Naar de CFO"], cStop: ["Stopped by a check", "Gestopt door een controle"], cFirst: ["Minutes to the first invoice, if known", "Minuten tot de eerste factuur, als je het weet"],
  file: ["Add a file", "Voeg een bestand toe"], fileBig: ["A file may be 1.5 MB at most.", "Een bestand mag hooguit 1,5 MB zijn."], stage: ["Stage", "Fase"], pilotStart: ["The pilot started on", "De pilot startte op"], pilotEnd: ["The pilot ended on", "De pilot eindigde op"], started: ["Started", "Gestart"], ended: ["Ended", "Afgelopen"],
  end: ["Stop or erase", "Stop of wis"], stop: ["They said stop", "Ze zeiden stop"], askStop: ["Did they ask you to stop? Nothing is changed yet.", "Vroegen ze je te stoppen? Er is nog niets veranderd."], askWhy: ["They said stop erases this record at once, and Purser will not write to them again.", "Ze zeiden stop wist dit bedrijf meteen, en Purser schrijft ze nooit meer."], notStop: ["No, keep it", "Nee, bewaar het"], endWhy: ["Both erase this record at once. After stop, Purser also refuses to write to them again.", "Allebei wissen ze dit bedrijf meteen. Na stop weigert Purser ook om ze ooit nog te schrijven."], stopped: ["Erased. Purser will not write to them again.", "Gewist. Purser schrijft ze niet meer."], erased: ["Erased.", "Gewist."],
  outAll: ["Take everything out", "Haal alles eruit"], outWhy: ["For this, sign out and in again first. It works for five minutes after that.", "Log hiervoor eerst uit en weer in. Daarna werkt het vijf minuten."], outNow: ["The file holds names. Keep it somewhere safe.", "In het bestand staan namen. Bewaar het veilig."], signOut: ["Sign out", "Log uit"], audit: ["What left or was erased", "Wat eruit ging of gewist is"], kept: ["Kept.", "Bewaard."],
} as const;
const AUDIT = { all_csv: ["Everything, as CSV", "Alles, als CSV"], all_json: ["Everything, as JSON", "Alles, als JSON"], person_export: ["One person's data", "Gegevens van één persoon"], person_erase: ["One person erased", "Eén persoon gewist"], company_erase: ["One company erased", "Eén bedrijf gewist"], stop: ["One company said stop", "Eén bedrijf zei stop"] } as const;

/** Uses the page's own $, el, api, gwB, gwActs, gwField, gwInput, gwPick, gwRow, tw's language (tdLang), tv and tdDate. */
export const COMPANIES_JS = `
  var CRM = ${JSON.stringify(CRM_PATH)}, CO_MAX = ${FILE_MAX_BYTES}, CO_STAGES = ${JSON.stringify(STAGES)}, CO_SAY = ${JSON.stringify(STAGE_WORDS)}, CW = ${JSON.stringify(T)}, CO_AUDIT = ${JSON.stringify(AUDIT)}, CO_FIRM = ${JSON.stringify(FIRM_QUESTIONS.map((q) => [q, FIRM_WORDS[q].ask]))}, CO_PORTAL = ${JSON.stringify(PORTAL_URL)}, coGot = null, coAsk = null;
  var coList = null, coRec = null, coWords = "", coBusy = false, coOpen = {}, coKind = "answer";
  var cw = function (k) { return CW[k][tdLang === "nl" ? 1 : 0]; }, coDay = function (iso) { return tdDate(iso.slice(0, 10)); };
  var coSay = function (t) { $("co-toast").textContent = t; clearTimeout(coSay.t); coSay.t = setTimeout(function () { $("co-toast").textContent = ""; }, t.length > 60 ? 45000 : 6000); };
  var coSave = function (o) { var a = el("a"), u = URL.createObjectURL(new Blob([o.text], { type: o.type })); a.href = u; a.download = o.file; a.click(); setTimeout(function () { URL.revokeObjectURL(u); }, 5000); };
  var coDo = function (body, then) {
    if (coBusy) return; coBusy = true;
    api(CRM, { method: "POST", body: body }).then(function (x) {
      coBusy = false;
      if (x.res.status === 401) { deskShow("req"); load(false); return; }
      if (!x.res.ok) { coSay((x.j && x.j.error) || String(x.res.status)); if (x.j && x.j.id) coShow(x.j.id); return; }
      if (x.j.list && body.action !== "find") { coList = x.j.list; coWords = ""; }
      if (x.j.out) coSave(x.j.out);
      if (x.j.record) coRec = x.j.record; else if (body.action !== "find" && body.action !== "out") coRec = null;
      if (then) then(x.j); coDraw();
    }, function () { coBusy = false; coSay(tw("offline")); });
  };
  var coShow = function (id) { if (desk !== "co") deskShow("co", true); coOpen = {}; coKind = "answer"; coGot = null; coAsk = null; coDo({ action: "open", id: id }, function () { setTimeout(function () { scrollTo(0, 0); var h = $("co-h"); if (h) h.focus({ preventScroll: true }); }, 0); }); };
  var coBack = function () { coRec = null; coDraw(); coLoad(); scrollTo(0, 0); $("co-q").focus({ preventScroll: true }); };
  /** A part that stays open when the page is drawn again. */
  var coPart = function (id, title, fill) { var d = el("details"); d.open = !!coOpen[id]; d.append(el("summary", "", title)); d.addEventListener("toggle", function () { coOpen[id] = d.open; }); fill(d); return d; };
  var coForm = function (run) { var f = el("form", "gw-form"); f.addEventListener("submit", function (e) { e.preventDefault(); run(); }); return f; };
  var coGo = function (text, solid) { var b = el("button", "gw-b" + (solid ? " solid" : ""), text); b.type = "submit"; return b; };
  var coDate = function (v) { var i = el("input"); i.type = "date"; i.value = v || ""; return i; };
  /** A button that asks once more before it erases. */
  var coSure = function (text, run) { var sure = false, b = gwB(text, function () { if (sure) { run(); return; } sure = true; b.textContent = cw("sure"); setTimeout(function () { sure = false; b.textContent = text; }, 5000); }); return b; };
  var coWhen = function (n) { return !n.at ? "" : n.by === "owner" ? coDay(n.at) : cw(coRec.help && coRec.help.step === "reply" ? "before" : "from") + " " + tdDate(n.at.slice(0, 10)); };

  var coAdd = function () {
    var n = gwInput("", 120), s = gwInput("", 500), a = gwInput("", 254), f = coForm(function () { coDo({ action: "add", name: n.value, website: s.value, address: a.value }, function () { coOpen = {}; scrollTo(0, 0); }); });
    n.required = true; s.inputMode = "url"; f.append(gwField(cw("name"), n), gwField(cw("site"), s), gwField(cw("where"), a), gwActs(coGo(cw("keep"), true))); return f;
  };
  var coDrawList = function () {
    var box = $("co-list"), q = $("co-q"), typed = q ? q.value : coWords, focus = q && document.activeElement === q; box.textContent = ""; if (!coList) return;
    if (coList.seal_key_missing) { var k = el("div", "gw-card co-next"); k.append(el("p", "", cw("noKey"))); box.append(k); return; }
    var f = el("form", "co-find"); f.setAttribute("role", "search"); q = gwInput(typed, 200); q.id = "co-q"; q.type = "search"; q.enterKeyHint = "search"; q.placeholder = cw("searchFor"); q.setAttribute("aria-label", cw("searchFor"));
    f.append(q, coGo(cw("search"))); f.addEventListener("submit", function (e) { e.preventDefault(); coWords = q.value.trim(); if (!coWords) { coLoad(); return; } coDo({ action: "find", words: coWords }, function (j) { coList = j.list; }); });
    q.addEventListener("search", function () { if (!q.value) { coWords = ""; coLoad(); } });
    box.append(f);
    CO_STAGES.forEach(function (st) {
      var mine = coList.companies.filter(function (c) { return c.stage === st; }); if (!mine.length) return;
      var card = el("div", "gw-card"); box.append(el("h2", "", tv(CO_SAY[st])), card);
      mine.forEach(function (c) { var b = el("button", "gw-row co-row"), l = el("span"); b.type = "button"; l.append(el("span", "gw-lab", c.name)); if (c.next) l.append(el("span", "gw-sub", tv(c.next.text))); b.append(l, el("span", "gw-val", c.next && c.next.at ? gwDayIn(c.next.at) : "")); b.addEventListener("click", function () { coShow(c.id); }); card.append(b); });
    });
    if (!coList.companies.length) { var e = el("div", "gw-card co-next"); e.append(el("p", "", cw(coWords ? "notFound" : "noneYet"))); box.append(e); }
    var more = el("div", "gw-card"); more.style.marginTop = "28px";
    more.append(coPart("add", cw("add"), function (d) { d.append(coAdd()); }), coPart("out", cw("outAll"), function (d) {
      var ok = !!coList.out_until; d.append(el("p", "gw-sub", cw(ok ? "outNow" : "outWhy")));
      if (ok) d.append(gwActs(gwB("CSV", function () { coDo({ action: "out", format: "csv" }); }), gwB("JSON", function () { coDo({ action: "out", format: "json" }); }))); else { var a = el("a", "gw-b", cw("signOut")); a.href = "/inbox?out"; d.append(gwActs(a)); }
      if (coList.audit.length) { d.append(el("h3", "", cw("audit"))); d.lastChild.style.marginTop = "20px"; coList.audit.forEach(function (x) { d.append(el("p", "gw-sub", (CO_AUDIT[x.what] || [x.what, x.what])[tdLang === "nl" ? 1 : 0] + ", " + tdDate(x.at, true))); }); }
    }));
    box.append(more); if (coList.unreadable) box.append(el("p", "gw-sub", cw("unread"))); if (focus) $("co-q").focus();
  };
  var gwDayIn = function (iso) { return new Date(iso.slice(0, 10) + "T12:00:00Z").toLocaleDateString(tdLang === "nl" ? "nl-NL" : "en-GB", { day: "numeric", month: "short", timeZone: "Europe/Amsterdam" }); };

  var coNext = function (r) {
    var c = el("div", "gw-card co-next"), n = r.next, h = el("h2", "", n ? tv(n.text) : cw("noNext")); h.id = "co-h"; h.tabIndex = -1; c.append(h); if (n && n.at) c.append(el("p", "co-when", coWhen(n)));
    if (n && n.by === "owner") c.append(gwActs(gwB(cw("done"), function () { coDo({ action: "next", id: r.id, text: "", at: null }); }, true)));
    else if (r.help) {
      var h2 = r.help, m = el("div", "co-draft"); m.append(el("span", "gw-lab", tv(h2.draft.subject)), el("div", "gw-text", tv(h2.draft.text))); c.append(m); h2.draft.refusals.forEach(function (x) { c.append(el("p", "co-no", cw("refused") + " " + x.why)); });
      c.append(gwActs(h2.draft.refusals.length ? null : gwB(cw("copy"), function () { spCopy(tv(h2.draft.text), coSay); }, true), gwB(cw("sentIt"), function () { coDo({ action: "did", id: r.id, step: h2.step }, function () { coSay(cw("kept")); }); }), r.requests.length ? gwB(cw("requests"), function () { deskShow("req"); }) : null));
    } else if (n && n.go === "growth") c.append(gwActs(gwB(cw("growth"), function () { if (r.lead) gwOpen[r.lead] = 1; deskShow("growth"); }, true)));
    if (r.call.length) c.append(coPart("call", cw("theCall"), function (d) { var u = el("ul", "co-ask"); r.call.forEach(function (x) { u.append(el("li", "", tv(x))); }); d.append(u); }));
    c.append(coPart("next", cw(n && n.by === "owner" ? "change" : "plan"), function (d) {
      var own = n && n.by === "owner", t = gwInput(own ? n.text.en : "", 200), w = coDate(own ? n.at : ""), f = coForm(function () { coDo({ action: "next", id: r.id, text: t.value, at: w.value || null }, function () { coOpen.next = false; }); });
      t.required = true; f.append(gwField(cw("what"), t), gwField(cw("when"), w), gwActs(coGo(cw("keep")))); d.append(f);
    })); return c;
  };
  /** Kept, erased after the owner's own word, or a question first: a line that may ask to stop changes nothing by itself. */
  var coNote = function (b) { coDo(b, function (j) { coAsk = j.ask_stop ? { line: j.ask_stop, body: b } : null; coGot = j.support && (j.support.case || j.support.answers.length) ? j.support : null; coSay(cw(j.ask_stop ? "askStop" : j.stopped ? "stopped" : "kept")); if (j.ask_stop) setTimeout(function () { var q = $("co-askstop"); if (q) q.focus(); }, 0); }); };
  var coStopAsk = function () {
    var q = el("div", "gw-part"), h = el("h3", "", cw("askStop")), say = function (stop) { return function () { var b = {}; Object.keys(coAsk.body).forEach(function (k) { b[k] = coAsk.body[k]; }); b.stop = stop; coNote(b); }; };
    h.id = "co-askstop"; h.tabIndex = -1; q.append(h, el("blockquote", "", coAsk.line), el("p", "gw-sub", cw("askWhy")), gwActs(gwB(cw("stop"), say(true)), gwB(cw("notStop"), say(false), true))); return q;
  };
  var coHappened = function (r) {
    var card = el("div", "gw-card"), t = gwInput("", 300), m = el("textarea"), k = el("input"), more = el("div"), tick = el("label", "co-tick"), mf = gwField(cw("paste"), m);
    var f = coForm(function () { var b = { action: "note", id: r.id, kind: coKind, text: t.value }; if (coKind === "answer" && m.value.trim()) { b.message = m.value; b.keep = k.checked; } coNote(b); });
    if (coAsk && coAsk.body.id === r.id) card.append(coStopAsk());
    var pick = el("fieldset", "co-pick"); pick.append(el("legend", "sr", cw("happened")));
    ["answer", "call", "note"].forEach(function (x) { var l = el("label"), i = el("input"); i.type = "radio"; i.name = "co-kind"; i.value = x; i.checked = coKind === x; i.addEventListener("change", function () { coKind = x; more.hidden = x !== "answer"; t.required = x !== "answer"; }); l.append(i, cw(x)); pick.append(l); });
    m.maxLength = 10000; k.type = "checkbox"; tick.append(k, cw("whole")); more.className = "gw-form"; more.style.padding = "0"; more.append(mf, el("span", "gw-sub", cw("pasteWhy")), tick, el("span", "gw-sub", cw("wholeWhy"))); more.hidden = coKind !== "answer"; t.required = coKind !== "answer";
    f.append(pick, gwField(cw("line"), t), more, gwActs(coGo(cw("keep"), true))); f.style.padding = "0"; card.append(coPart("happened", cw("write"), function (d) { d.append(f); }));
    r.timeline.forEach(function (x) { card.append(coLine(r, x)); }); return card;
  };
  var coPersonForm = function (r, p) {
    var ty = (p && p.typed) || {};
    var n = gwInput(p && p.name, 120), ro = gwInput(p && p.role, 120), ch = gwPick((p && p.channel) || "email", [["email", cw("email")], ["linkedin", "LinkedIn"], ["phone", cw("phone")]]), qu = gwInput(ty.quote, 500), a = gwInput(p && p.address, 254), fo = gwPick(ty.found || "website", [["website", cw("onSite")], ["kvk", cw("kvk")], ["linkedin", cw("onLinkedIn")], ["invited", cw("invited")]]), w = gwInput(p && p.found_where, 300), lf = gwPick(ty.legal_form || "unknown", [["unknown", cw("unknown")], ["company", cw("company")], ["person", cw("person")]]);
    var f = coForm(function () { coDo({ action: "person", id: r.id, person: p ? p.id : null, name: n.value, role: ro.value, channel: ch.value, address: a.value, found: fo.value, found_where: w.value, legal_form: lf.value, quote: qu.value }, function () { coOpen["p" + (p ? p.id : "")] = false; }); }), g = el("div", "gw-two");
    g.append(gwField(cw("name"), n), gwField(cw("role"), ro), gwField(cw("by"), ch), gwField(cw("where"), a), gwField(cw("found"), fo), gwField(cw("foundWhere"), w), gwField(cw("quote"), qu), gwField(cw("legal"), lf)); f.append(g, gwActs(coGo(cw("keep")))); return f;
  };
  var coPeople = function (r) {
    var card = el("div", "gw-card"); if (!r.people.length) card.append(el("div", "co-line", cw("noPeople")));
    r.people.forEach(function (p) {
      var l = el("div", "co-line"), who = [p.name, p.role].filter(Boolean).join(", ");
      l.append(el("span", "gw-lab", who || p.address)); if (who && p.address) l.append(el("span", "", p.address)); l.append(el("span", p.may_write.ok ? "gw-sub" : "co-no", p.may_write.ok ? cw(p.channel === "phone" ? "yesCall" : "yes") : tv(p.may_write.why)));
      l.append(coPart("p" + p.id, p.held.until ? cw("until") + " " + coDay(p.held.until) : cw("runs"), function (d) {
        d.append(el("p", "gw-sub", tv(p.held.why)), el("p", "gw-sub", cw("from2") + ": " + tv(p.found) + (p.found_where ? ". " + p.found_where : "")));
        d.append(gwActs(gwB(cw("copyOf"), function () { coDo({ action: "person_export", id: r.id, person: p.id }); }), coSure(cw("erase"), function () { coDo({ action: "person_erase", id: r.id, person: p.id }, function (j) { coSay(tv(j.erased)); }); })));
        if (/^PE-/.test(p.id)) { var e = coPersonForm(r, p); e.style.paddingTop = "20px"; d.append(e); }
      })); card.append(l);
    });
    card.append(coPart("p", cw("addPerson"), function (d) { d.append(coPersonForm(r, null)); })); return card;
  };
  var coFile = function (r) {
    var i = el("input"); i.type = "file"; i.addEventListener("change", function () {
      var f = i.files[0]; if (!f) return; if (f.size > CO_MAX) { coSay(cw("fileBig")); i.value = ""; return; }
      var rd = new FileReader(); rd.onload = function () { coDo({ action: "file", id: r.id, name: f.name.slice(0, 200), data: String(rd.result).split(",")[1] || "" }, function () { coSay(cw("kept")); }); }; rd.readAsDataURL(f);
    }); return gwField(cw("file"), i);
  };
  var coGet = function (f) { fetch(f.url, { headers: key ? { authorization: "Bearer " + key } : {}, cache: "no-store" }).then(function (x) { if (!x.ok) throw 0; return x.blob(); }).then(function (b) { var a = el("a"); a.href = URL.createObjectURL(b); a.download = f.name; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000); }).catch(function () { coSay(tw("offline")); }); };
  var coLine = function (r, t) {
    var l = el("div", "co-line"); l.append(el("span", "gw-sub", t.kind === "draft" ? tv(t.title) : tv(t.title) + ", " + coDay(t.at))); if (t.text || t.file) l.append(el("span", "gw-text", t.text || t.file.name));
    var mine = /^(EV|FI)-/.test(t.id) && ["answer", "call", "note", "file"].indexOf(t.kind) >= 0;
    if (t.message || mine) l.append(coPart("m" + t.id, cw(t.message ? "message" : "more"), function (d) {
      if (t.message) d.append(el("p", "gw-text", t.message));
      if (mine) d.append(gwActs(t.file ? gwB(cw("download"), function () { coGet(t.file); }) : null, coSure(cw("erase"), function () { coDo({ action: "forget", id: r.id, row: t.id }); })));
    })); return l;
  };
  var coStage = function (r) {
    var card = el("div", "gw-card"), f = el("div", "gw-form"), s = gwPick(r.stage, CO_STAGES.map(function (x) { return [x, tv(CO_SAY[x])]; })); s.addEventListener("change", function () { coDo({ action: "stage", id: r.id, stage: s.value }); }); f.append(gwField(cw("stage"), s));
    var running = r.pilot && !r.pilot.ended, d = coDate(new Date().toISOString().slice(0, 10));
    f.append(gwField(cw(running ? "pilotEnd" : "pilotStart"), d), gwActs(gwB(cw(running ? "ended" : "started"), function () { coDo({ action: "pilot", id: r.id, state: running ? "end" : "start", day: d.value }); })), coFile(r)); f.style.padding = "0"; card.append(coPart("stage", cw("move"), function (x) { x.append(f); })); return card;
  };
  var coPilot = function (r) {
    var card = el("div", "gw-card"), left = CO_FIRM.filter(function (q) { return !r.firm[q[0]]; }).length, ag = r.agreement, n = r.counts;
    card.append(coPart("firm", cw("firm") + ": " + (left ? left + " " + cw("open") : cw("allKnown")), function (d) {
      var i = {}, f = coForm(function () { var b = { action: "firm", id: r.id }; CO_FIRM.forEach(function (q) { b[q[0]] = i[q[0]].value; }); coDo(b, function () { coOpen.firm = false; coSay(cw("kept")); }); });
      CO_FIRM.forEach(function (q) { i[q[0]] = gwInput(r.firm[q[0]], 200); f.append(gwField(tv(q[1]), i[q[0]])); }); f.append(gwActs(coGo(cw("keep")))); d.append(f);
    }), coPart("agree", cw("agreement") + ": " + (ag ? cw(ag.state) + ", " + coDay(ag.date) : cw("none")), function (d) {
      var s = gwPick(ag ? ag.state : "none", ["none", "sent", "signed"].map(function (x) { return [x, cw(x)]; })), v = gwInput(ag && ag.version, 60), on = coDate(ag ? ag.date : new Date().toISOString().slice(0, 10)), p = gwInput(ag && ag.price_cents !== null ? String((ag.price_cents / 100).toFixed(2)) : "", 10), from = coDate(ag && ag.price_from), g = el("div", "gw-two");
      var f = coForm(function () { var t = p.value.trim(), m = /^(\\d{1,5})(?:[.,](\\d{2}))?$/.exec(t); if (t && !m) { coSay(cw("priceBad")); return; } coDo({ action: "agreement", id: r.id, state: s.value, version: v.value, date: on.value || null, price_cents: m ? Number(m[1]) * 100 + Number(m[2] || 0) : null, price_from: from.value || null }, function () { coOpen.agree = false; coSay(cw("kept")); }); });
      p.inputMode = "decimal"; var money = [gwField(cw("price"), p), gwField(cw("priceFrom"), from)], only = function () { money.forEach(function (m) { m.hidden = s.value !== "signed"; }); if (s.value !== "signed") p.value = from.value = ""; }; s.addEventListener("change", only); only(); g.append(gwField(cw("state"), s), gwField(cw("version"), v), gwField(cw("day"), on), money[0], money[1]); f.append(g, el("p", "gw-sub", cw("record"))); var a = el("a", "gw-b", cw("portal")); a.href = CO_PORTAL; a.target = "_blank"; a.rel = "noopener noreferrer"; f.append(gwActs(coGo(cw("keep")), a)); d.append(f);
    }));
    if (r.pilot) card.append(coPart("counts", cw("counts") + ": " + (n ? n.invoices + " / " + n.for_cfo + " / " + n.stopped : cw("notKnown")), function (d) {
      var i = [["invoices", "cIn"], ["for_cfo", "cCfo"], ["stopped", "cStop"], ["first_minutes", "cFirst"]].map(function (x) { var e = gwInput(n && n[x[0]] !== null ? String(n[x[0]]) : "", 6); e.inputMode = "numeric"; e.pattern = "[0-9]{1,6}"; e.required = x[0] !== "first_minutes"; return [x[0], e, x[1]]; }), g = el("div", "gw-two");
      var f = coForm(function () { var b = { action: "counts", id: r.id }; i.forEach(function (x) { b[x[0]] = x[1].value === "" ? null : Number(x[1].value); }); coDo(b, function () { coOpen.counts = false; coSay(cw("kept")); }); });
      i.forEach(function (x) { g.append(gwField(cw(x[2]), x[1])); }); f.append(el("p", "gw-sub", cw("countsWhy")), g, gwActs(coGo(cw("keep")))); d.append(f);
    })); return card;
  };
  var coDrawOne = function () {
    var box = $("co-one"), r = coRec; box.textContent = ""; if (!r) return;
    var back = gwB("\\u2190 " + cw("all"), coBack); back.classList.add("co-back");
    box.append(back, coNext(r)); if (coGot) { var got = el("div", "gw-card sp-got"); got.style.marginTop = "12px"; spDraw(coGot, got, coSay); box.append(got); }
    if (r.requests.length || r.pilot || r.agreement || r.stage === "talking") box.append(el("h2", "", cw("aboutPilot")), coPilot(r));
    box.append(el("h2", "", cw("happened")), coHappened(r), el("h2", "", cw("people")), coPeople(r), el("h2", "", cw("stage") + ": " + tv(CO_SAY[r.stage])));
    var end = coStage(r); end.append(coPart("end", cw("end"), function (d) { d.append(el("p", "gw-sub", cw("endWhy")), gwActs(coSure(cw("stop"), function () { coDo({ action: "stop", id: r.id }, function () { coSay(cw("stopped")); scrollTo(0, 0); }); }), coSure(cw("erase"), function () { coDo({ action: "erase", id: r.id }, function () { coSay(cw("erased")); scrollTo(0, 0); }); }))); })); box.append(end);
    if (r.until) box.append(el("p", "gw-sub", cw("until") + " " + coDay(r.until) + "."));
  };
  var coDraw = function () { $("co").lang = tdLang; $("co-list").hidden = !!coRec; $("co-one").hidden = !coRec; if (coRec) coDrawOne(); else coDrawList(); deskWords(); };
  var coLoad = function () { api(CRM).then(function (x) { if (x.res.status === 401) { load(false); return; } if (!x.res.ok) { coSay((x.j && x.j.error) || String(x.res.status)); return; } coList = x.j.list; if (!coRec) coDraw(); }, function () { coSay(tw("offline")); }); };
  /** Locked: nothing of a company stays on the page. */
  var coClear = function () { coList = coRec = null; coGot = null; coWords = ""; coOpen = {}; ["co-list", "co-one", "co-toast"].forEach(function (i) { $(i).textContent = ""; }); };
`;
