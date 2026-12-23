// Support on /inbox (22 Dec 2026, src/company/support.ts): what the desk made of a question somebody asked: the page's own
// words as an answer to copy, or that no page says it. Used on Today, where the owner pastes a question, and on a company's
// page after an answer. The DOM only, with the helpers of ./inboxGrowth.ts and ./inboxToday.ts.
const T = {
  ask: ["Answer a question", "Beantwoord een vraag"], paste: ["Paste what they asked", "Plak wat ze vroegen"], pasteWhy: ["Read once and not kept.", "Eén keer gelezen en niet bewaard."], find: ["Find the answer", "Zoek het antwoord"],
  copy: ["Copy the answer", "Kopieer het antwoord"], open: ["Open the page", "Open de pagina"], english: ["The page is in English. Put it in your own words.", "De pagina is in het Engels. Zet het in je eigen woorden."],
  none: ["No page says this. Answer it yourself.", "Geen pagina zegt dit. Beantwoord het zelf."], noQuestion: ["There is no question in it that a page could answer.", "Er staat geen vraag in die een pagina kan beantwoorden."],
  idea: ["Keep the question for the site, without names", "Bewaar de vraag voor de site, zonder namen"], keep: ["Keep", "Bewaar"], ideas: ["Questions for new pages", "Vragen voor nieuwe pagina's"], drop: ["Remove", "Haal weg"],
  law: ["This is for you alone. It is on top of Today.", "Dit is alleen voor jou. Het staat bovenaan Vandaag."], refused: ["Not ready to send:", "Niet klaar om te versturen:"],
} as const;

export const SUPPORT_JS = `
  var SW = ${JSON.stringify(T)}, spW = function (k) { return SW[k][tdLang === "nl" ? 1 : 0]; }, spText = "", spGot = null;
  var spCopy = function (text, say) { navigator.clipboard.writeText(text).then(function () { say(tw("copied")); }, function () { say(tw("notCopied")); }); };
  /** What was found, as rows in the box. */
  var spDraw = function (got, box, say) {
    if (got.case) { box.append(el("p", "co-no", spW("law"))); return; }
    if (!got.answers.length) box.append(el("p", "gw-sub", spW("noQuestion")));
    got.answers.forEach(function (a) {
      var r = el("div", "sp-a"); r.append(el("p", "gw-lab", a.question));
      if (a.page) {
        r.append(el("p", "gw-text", a.draft)); if (a.other_language) r.append(el("p", "gw-sub", spW("english")));
        a.refusals.forEach(function (x) { r.append(el("p", "co-no", spW("refused") + " " + x.why)); });
        var o = el("a", "gw-b", spW("open")); if (/^https:\\/\\//.test(a.page.url)) { o.href = a.page.url; o.target = "_blank"; o.rel = "noopener noreferrer"; }
        r.append(gwActs(a.refusals.length ? null : gwB(spW("copy"), function () { spCopy(a.draft, say); }, true), o));
      } else {
        var q = gwInput(a.question, 300), f = el("form", "gw-form"), b = el("button", "gw-b", spW("keep")); b.type = "submit"; f.style.padding = "0";
        f.addEventListener("submit", function (e) { e.preventDefault(); tdDo({ action: "idea", question: q.value, lang: tdLang }, function () { say(cw("kept")); f.hidden = true; }, say); });
        r.append(el("p", "gw-sub", spW("none"))); f.append(gwField(spW("idea"), q), gwActs(b)); r.append(f);
      } box.append(r);
    });
  };
  var spPart = function (s) {
    tdPart("ask", spW("ask"), function (d) {
      var f = el("form", "gw-form"), t = el("textarea"), b = el("button", "gw-b", spW("find")); b.type = "submit"; t.maxLength = 10000; t.required = true; t.value = spText; t.addEventListener("input", function () { spText = t.value; });
      f.addEventListener("submit", function (e) { e.preventDefault(); tdDo({ action: "ask", text: t.value }, function (j) { spGot = j.support; spText = ""; tdDraw(); if (spGot.case) { var n = document.querySelector("#td-now h2"); if (n) { n.focus(); scrollTo(0, 0); } } }); });
      f.append(gwField(spW("paste"), t), el("span", "gw-sub", spW("pasteWhy")), gwActs(b)); d.append(f);
      if (spGot) { var box = el("div", "sp-got"); spDraw(spGot, box, tdSay); d.append(box); }
    });
    if (s.ideas && s.ideas.length) tdPart("ideas", spW("ideas"), function (d) { var ul = el("ul", "td-list"); s.ideas.forEach(function (i) { var x = tdB(spW("drop"), false); x.setAttribute("aria-label", spW("drop") + ": " + i.question); x.addEventListener("click", function () { tdDo({ action: "idea_drop", id: i.id }); }); ul.append(tdRow(i.question, "", x)); }); d.append(ul); });
  };
  var spClear = function () { spText = ""; spGot = null; };
`;
export const SUPPORT_CSS = `
#td-d-ask > .gw-form { padding-top: 4px; } .gw [hidden] { display: none; }
.sp-got { padding: 0 20px 8px; } .sp-a { display: grid; gap: 10px; padding: 18px 0; border-top: 1px solid var(--gl); } .sp-a p { margin: 0; } .gw .sp-a a.gw-b { color: var(--gt); text-decoration: none; }
.co-draft { padding: 18px 20px; margin: 4px -20px 0; border-top: 1px solid var(--gl); border-bottom: 1px solid var(--gl); } .co-draft .gw-lab { display: block; margin-bottom: 12px; } .co-ask { margin: 0; padding: 0 0 8px 20px; display: grid; gap: 10px; }
`;
