// Purser Cloud's Pilot programme page (#/pilot, 12 Dec 2026; cloud/src/pilotProgram.ts): a pilot company follows 100
// test invoices end to end. It opens with the pilot's steps for a real company (12 Dec): bring your suppliers, send your
// invoices (upload or mail), Purser checks, the CFO signs one payment with a passkey (a link to the invoice waiting for
// the CFO: the passkey on that invoice's own page is the only way to approve, test money on the sandbox engine), and the
// report. Your invoices and the practice ones are counted apart; the checks' figures and the period read as they do on
// Shadow mode and the exit report (./consoleShadow.ts vxChecks, vxPeriod, from ./pilotFigures.ts). Claude's reads against the allowance of 100 (a progress bar), whether Claude reads here at
// all (and if not, what the operator sets: names, never a value), the drip's 30 days (released against scheduled per
// pilot day), the pace (an owner or the CFO sets it), time saved (measured by Purser's own clock, against a manual
// baseline that is an assumption and says so), the fraud and duplicate cases stopped, and where each invoice went:
// invoices and payments, the books (journal and VAT), transactions, cash & FX. Nothing here approves or pays: above the
// limit a payment waits for the CFO's passkey over its exact terms, as everywhere.
//
// The script goes into the console at __UI__ (cloud/src/console.ts) and uses its helpers: el, ic, t, head, title,
// view, api, note, btn, fld, tile, dcard, stamp, riseIn, ME, Expired, and the value pages' shared parts (vxw, vfw, vxChecks,
// vxPeriod, vxReleased, vxMoney, vxPill). Every value is set as text.

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const PILOT_WORDS = {
  en: {
    l_h: "Your agreement", l_pilot: "Pilot agreement", l_dpa: "Data processing (DPA)", l_where: "Where your data is", l_sec: "Security",
    "c_new_supplier": "New supplier", "c_possible_duplicate": "Maybe a duplicate", "c_duplicate": "Duplicate", "c_direct_debit": "Supplier collects it", "c_possible_fraud": "Possible fraud", "c_bank_change_language": "Another bank account", "c_bic_unclear": "Unclear bank code", "c_bank_details_changed": "Bank details changed", "c_pressure_language": "Pressure to pay", "c_instructions_in_document": "Instructions in the invoice", "c_hidden_text": "Hidden text", "c_not_read_in_full": "Not read in full", "c_maybe_a_bill": "Is this a bill?", "c_sender_unverified": "Sender not verified", "c_sum_mismatch": "Sums do not add up", "c_overdue": "Overdue", "c_missing_fields": "Fields missing", "c_no_bank_details": "No bank details", "c_unusual_amount": "Unusual amount", "c_lookalike_vendor": "Lookalike name", "c_credit_note": "Credit note", "c_text_not_checked": "Text not checked", "c_sandbox_real_iban": "Real IBAN", "c_possible_split": "Split invoice", "c_iban_invalid": "Invalid IBAN", "c_mixed_scripts": "Mixed alphabets", "c_unusual_for_supplier": "Unusual for supplier", "c_reminder": "Reminder",
    a_aria: "How Purser fits together: invoices and AI agents go into Purser's core, which checks them; the CFO signs with a passkey; the bank pays; the books and VAT follow; every step is in a post-quantum signed audit trail.", a_in: "Invoices", a_in_s: "PDF · UBL · mail", a_ag: "AI agents", a_ag_s: "Claude · ChatGPT · Gemini", a_core: "Purser core", a_core_s: "checks · policy · audit", a_cfo: "CFO passkey", a_cfo_s: "Face ID · exact terms", a_trail: "Audit trail", a_trail_s: "post-quantum signed", a_bank: "Bank", a_bank_s: "Airwallex · Alta", a_books: "Books & VAT", a_books_s: "Moneybird · Xero",
    w_h: "Your pilot", w_over_lede: "This pilot has ended. Everything stays readable.", w_over_drip: "No new practice invoices come in: the pilot has ended.", w_days: "Day {d} of {n}", w_days_s: "ends {end}", w_inv: "{u} / {l}", w_inv_s: "of your own invoices (practice ones do not count)", w_next_b: "See and choose", w_ended_days: "This pilot ended on {end}. Everything stays readable: your invoices, payments, books and audit trail. Nothing new is taken in or paid. To go on, choose what comes next.", w_ended_inv: "Your {l} invoices are used: no new invoice of your own is taken in. Payments of what is here run until {end}. To go on, choose what comes next.",
    f_h: "How each invoice goes", f_aria: "How each invoice goes through Purser", f_inbox: "Inbox", f_read: "Read", f_checks: "Checks", f_cfo: "CFO's passkey", f_paid: "Paid", f_books: "Books and VAT", f_cash: "Cash", fs_inbox: "invoices", fs_read: "by Claude", fs_checks: "stopped for review", fs_cfo: "ready or waiting", fs_paid: "test money", fs_books: "journal entries", fs_cash: "forecast", f_wk: "{n} wk", f_stopped: "{n} stopped as fraud or duplicate, never paid", art_csv: "CSV", art_pdf: "PDF", art_inbox: "INBOX", art_iban: "IBAN", art_amount: "AMOUNT · VAT", art_dup: "DUPLICATE", art_new: "NEW SUPPLIER", art_terms: "TERMS", art_signed: "SIGNED", art_caught: "CAUGHT", art_paid: "PAID", art_time: "TIME", art_amt: "€ 1,250", 
    approval_rule: "Above the company's limit a payment waits for the CFO's passkey over its exact terms; the pilot changes nothing of that.", more_h: "Discover more of Purser", more_s: "What Purser does beyond the pilot", m_books: "Books & VAT", m_books_s: "Every invoice booked, VAT worked out", m_sec: "Security centre", m_sec_s: "How your money is protected", m_agents: "Agents", m_agents_s: "AI agents and their spending limits", m_pq: "Post-quantum", m_pq_s: "Signatures ready for quantum computers",
    v1: "Suppliers", v1_s: "{f} on file", v1_todo: "Import a list", v1_wait: "Not open yet", v2: "Invoices", v2_s: "{y} yours · {p} practice", v2_todo: "Upload a PDF", v2_wait: "Practice ones first", v3: "Checked", v3_todo: "As they come in", v4: "Signed with Face ID", v4_s: "By the CFO", v4_todo: "The CFO signs one", v5: "Report", v5_s: "What it caught", sign_done_s: "{n} signed by the CFO",
    steps_h: "The pilot, step by step", next: "Next", done: "Done", open: "Open",
    s1: "Bring your suppliers", s1_done: "{n} on your list · {f} on file", s1_todo: "Import your supplier list (CSV) so Purser knows who you pay.",
    s3: "Purser checks", s3_done: "{n} invoices · {h} stopped for review, {s} of them as fraud or duplicate", s3_todo: "Every invoice is read and checked as it comes in.",
    s4: "CFO signs one with a passkey", s4_done: "{n} signed with the CFO's passkey", s4_todo: "The CFO signs one payment's exact terms with Face ID or a security key.",
    s5: "Report", s5_s: "What the pilot measured, from your own records.",
    sign_h: "Sign your first payment", sign_wait: "{inv} from {vendor}, {amt}, waits for the CFO's signature. Open it: the CFO signs its exact terms with the passkey on that page.",
    sign_file: "{inv} from {vendor}, {amt}, passed Purser's checks. Open it, file it for approval, then the CFO signs its exact terms with the passkey.",
    sign_none: "No invoice is ready to sign yet: one shows here once an invoice passes the checks.", sign_go: "Open the invoice",
    sign_cfo: "You are the CFO: you sign it.", sign_ask: "Ask your CFO to sign it: only the CFO's passkey approves.",
    sign_rule: "Test money on the sandbox engine. The passkey over the exact terms is the only way to approve: there is no shortcut, here or anywhere.",
    sign_done: "The CFO has signed {n} with the passkey: each is in the approvals register.", reg: "Approvals register", practice_tag: "practice invoice", yours_tag: "your invoice",
    checks_h: "Purser's checks", checks_sub: "The same figures as on Shadow mode and the pilot report.",
    t_yours: "Your invoices", t_practice: "Practice invoices", t_measured: "median {m} · {n} measured", t_unmeasured: "time not measured yet",
    pace_realtime: "In real time: over 30 days", pace_10x: "Ten times faster: over 3 days", pace_now: "Now: the rest at once",
    a_label: "An assumption, change it if yours differs", a_how: "Reading, matching and preparing the approval. Time saved is the invoices handled times these minutes, less the time Purser measured. Your own invoices are not measured yet, and an invoice stopped for a person still takes that person's time.", a_clock: "Measured from the moment an invoice came in until it was filed, read and checked.",
    t_saved: "Saved on practice invoices", t_saved_told: "{min} minutes, at the {a} minutes an invoice you told us", t_saved_s: "{min} minutes at {a} minutes an invoice by hand (assumption)", t_saved_none: "no measured invoice yet",
    flow_from: "From this company's {n} invoices as they stand now; above the limit nothing is paid without the CFO's passkey over the exact terms.",
  },
  nl: {
    l_h: "Je overeenkomst", l_pilot: "Pilotovereenkomst", l_dpa: "Verwerkersovereenkomst", l_where: "Waar je gegevens staan", l_sec: "Beveiliging",
    "c_new_supplier": "Nieuwe leverancier", "c_possible_duplicate": "Mogelijk dubbel", "c_duplicate": "Dubbel", "c_direct_debit": "Leverancier schrijft af", "c_possible_fraud": "Mogelijke fraude", "c_bank_change_language": "Ander rekeningnummer", "c_bic_unclear": "Onduidelijke bankcode", "c_bank_details_changed": "Bankgegevens gewijzigd", "c_pressure_language": "Druk om te betalen", "c_instructions_in_document": "Instructies in de factuur", "c_hidden_text": "Verborgen tekst", "c_not_read_in_full": "Niet helemaal gelezen", "c_maybe_a_bill": "Is dit een rekening?", "c_sender_unverified": "Afzender niet geverifieerd", "c_sum_mismatch": "Bedragen kloppen niet", "c_overdue": "Vervaldatum voorbij", "c_missing_fields": "Velden ontbreken", "c_no_bank_details": "Geen bankgegevens", "c_unusual_amount": "Ongebruikelijk bedrag", "c_lookalike_vendor": "Lijkt op bekende naam", "c_credit_note": "Creditnota", "c_text_not_checked": "Tekst niet gecontroleerd", "c_sandbox_real_iban": "Echt IBAN", "c_possible_split": "Opgesplitste factuur", "c_iban_invalid": "Ongeldig IBAN", "c_mixed_scripts": "Gemengde alfabetten", "c_unusual_for_supplier": "Ongebruikelijk voor leverancier", "c_reminder": "Herinnering",
    a_aria: "Hoe Purser in elkaar zit: facturen en AI-agents gaan naar de kern van Purser, die ze controleert; de CFO tekent met een passkey; de bank betaalt; de boeken en btw volgen; elke stap staat in een post-quantum ondertekende audittrail.", a_in: "Facturen", a_in_s: "pdf · UBL · mail", a_ag: "AI-agents", a_ag_s: "Claude · ChatGPT · Gemini", a_core: "Purser-kern", a_core_s: "controles · beleid · audit", a_cfo: "CFO-passkey", a_cfo_s: "Face ID · exacte voorwaarden", a_trail: "Audittrail", a_trail_s: "post-quantum ondertekend", a_bank: "Bank", a_bank_s: "Airwallex · Alta", a_books: "Boeken & btw", a_books_s: "Moneybird · Xero",
    w_h: "Je pilot", w_over_lede: "Deze pilot is afgelopen. Alles blijft leesbaar.", w_over_drip: "Er komen geen nieuwe oefenfacturen meer: de pilot is afgelopen.", w_days: "Dag {d} van {n}", w_days_s: "eindigt {end}", w_inv: "{u} / {l}", w_inv_s: "van je eigen facturen (oefenfacturen tellen niet mee)", w_next_b: "Bekijk en kies", w_ended_days: "Deze pilot is geëindigd op {end}. Alles blijft leesbaar: je facturen, betalingen, boeken en audittrail. Er wordt niets nieuws ingelezen of betaald. Wil je verder? Kies dan wat er hierna gebeurt.", w_ended_inv: "Je {l} facturen zijn gebruikt: er wordt geen nieuwe eigen factuur meer ingelezen. Betalingen van wat er staat lopen tot {end}. Wil je verder? Kies dan wat er hierna gebeurt.",
    f_h: "Zo gaat elke factuur", f_aria: "Zo gaat elke factuur door Purser", f_inbox: "Inbox", f_read: "Gelezen", f_checks: "Controles", f_cfo: "Passkey CFO", f_paid: "Betaald", f_books: "Boeken en btw", f_cash: "Saldo", fs_inbox: "facturen", fs_read: "door Claude", fs_checks: "tegengehouden ter controle", fs_cfo: "klaar of wachtend", fs_paid: "testgeld", fs_books: "journaalposten", fs_cash: "prognose", f_wk: "{n} wk", f_stopped: "{n} gestopt als fraude of dubbel, nooit betaald", art_csv: "CSV", art_pdf: "PDF", art_inbox: "INBOX", art_iban: "IBAN", art_amount: "BEDRAG · BTW", art_dup: "DUBBEL", art_new: "NIEUWE LEV.", art_terms: "EXACT", art_signed: "GETEKEND", art_caught: "GESTOPT", art_paid: "BETAALD", art_time: "TIJD", art_amt: "€ 1.250", 
    approval_rule: "Boven de limiet van het bedrijf wacht een betaling op de passkey van de CFO over de exacte voorwaarden; de pilot verandert daar niets aan.", more_h: "Ontdek meer van Purser", more_s: "Wat Purser doet naast de pilot", m_books: "Boeken & btw", m_books_s: "Elke factuur geboekt, btw berekend", m_sec: "Beveiligingscentrum", m_sec_s: "Zo wordt je geld beschermd", m_agents: "Agents", m_agents_s: "AI-agents en hun bestedingslimieten", m_pq: "Post-quantum", m_pq_s: "Handtekeningen klaar voor quantumcomputers",
    v1: "Leveranciers", v1_s: "{f} bekend", v1_todo: "Lijst importeren", v1_wait: "Nog niet open", v2: "Facturen", v2_s: "{y} eigen · {p} om te oefenen", v2_todo: "PDF uploaden", v2_wait: "Eerst oefenfacturen", v3: "Gecontroleerd", v3_todo: "Zodra ze binnenkomen", v4: "Getekend met Face ID", v4_s: "Door de CFO", v4_todo: "De CFO tekent er één", v5: "Rapport", v5_s: "Wat Purser tegenhield", sign_done_s: "{n} getekend door de CFO",
    steps_h: "De pilot, stap voor stap", next: "Volgende", done: "Klaar", open: "Open",
    s1: "Breng je leveranciers mee", s1_done: "{n} op je lijst · {f} bekend", s1_todo: "Importeer je leverancierslijst (CSV) zodat Purser weet wie je betaalt.",
    s3: "Purser controleert", s3_done: "{n} facturen · {h} tegengehouden ter controle, waarvan {s} als fraude of dubbel", s3_todo: "Elke factuur wordt bij binnenkomst gelezen en gecontroleerd.",
    s4: "CFO tekent er één met een passkey", s4_done: "{n} getekend met de passkey van de CFO", s4_todo: "De CFO tekent de exacte voorwaarden van één betaling met Face ID of een beveiligingssleutel.",
    s5: "Rapport", s5_s: "Wat de pilot heeft gemeten, uit je eigen gegevens.",
    sign_h: "Teken je eerste betaling", sign_wait: "{inv} van {vendor}, {amt}, wacht op de handtekening van de CFO. Open hem: de CFO tekent de exacte voorwaarden met de passkey op die pagina.",
    sign_file: "{inv} van {vendor}, {amt}, kwam door de controles van Purser. Open hem, dien hem in ter goedkeuring, daarna tekent de CFO de exacte voorwaarden met de passkey.",
    sign_none: "Er is nog geen factuur om te tekenen. Zodra er een door de controles komt, staat hij hier.", sign_go: "Open de factuur",
    sign_cfo: "Jij bent de CFO: jij tekent hem.", sign_ask: "Vraag je CFO hem te tekenen: alleen de passkey van de CFO keurt goed.",
    sign_rule: "Testgeld op de sandbox-engine. De passkey over de exacte voorwaarden is de enige manier om goed te keuren: er is geen kortere weg, hier of elders.",
    sign_done: "De CFO tekende er {n} met de passkey: elk staat in het register van goedkeuringen.", reg: "Register goedkeuringen", practice_tag: "oefenfactuur", yours_tag: "je eigen factuur",
    checks_h: "De controles van Purser", checks_sub: "Dezelfde cijfers als in de schaduwmodus en het pilotrapport.",
    t_yours: "Je facturen", t_practice: "Oefenfacturen", t_measured: "mediaan {m} · {n} gemeten", t_unmeasured: "tijd nog niet gemeten",
    pace_realtime: "In echte tijd: in 30 dagen", pace_10x: "Tien keer sneller: in 3 dagen", pace_now: "Nu: de rest in één keer",
    a_label: "Een aanname, pas die aan als het bij jou anders is", a_how: "Lezen, vergelijken en de goedkeuring voorbereiden. Bespaarde tijd is het aantal verwerkte facturen keer deze minuten, min de tijd die Purser heeft gemeten. Je eigen facturen zijn nog niet gemeten, en een factuur die voor een persoon wordt tegengehouden kost die persoon nog steeds tijd.", a_clock: "Gemeten vanaf het moment dat een factuur binnenkwam tot hij was opgeslagen, gelezen en gecontroleerd.",
    t_saved: "Bespaard op oefenfacturen", t_saved_told: "{min} minuten, bij de {a} minuten per factuur die je ons gaf", t_saved_s: "{min} minuten bij {a} minuten per factuur met de hand (aanname)", t_saved_none: "nog geen gemeten factuur",
    flow_from: "Uit de {n} facturen van dit bedrijf zoals ze nu staan; boven de limiet wordt niets betaald zonder de passkey van de CFO over de exacte voorwaarden.",
  },
} as const;

export const PILOT_JS = String.raw`
${/* --- The pilot programme (12 Dec 2026) -------------------------------------------------------------------------------- */""}
function ppBar(n,max,label){const b=el('div','pp-bar');b.setAttribute('role','progressbar');b.setAttribute('aria-valuemin','0');b.setAttribute('aria-valuemax',String(max));b.setAttribute('aria-valuenow',String(n));b.setAttribute('aria-label',label);
  const f=el('span','');f.style.width=(max>0?Math.min(100,n/max*100):0).toFixed(1)+'%';b.append(f);return b}
${/* The drip's 30 pilot days: a column per day, its height the invoices scheduled, filled as far as they went out. */""}
function ppTimeline(P){
  const max=Math.max(1,...P.timeline.map((d)=>d.scheduled));
  const cols=el('div','pp-days',P.timeline.map((d)=>{const c=el('div','pp-day'+(P.pilot_day===d.day?' today':''));
    const s=el('span','sch');s.style.height=(d.scheduled/max*100).toFixed(1)+'%';const r=el('span','rel');r.style.height=(d.released/max*100).toFixed(1)+'%';
    c.title=t('cs.pp.day_tip',{day:d.day,released:d.released,scheduled:d.scheduled});c.append(s,r);return c}));
  cols.setAttribute('role','img');cols.setAttribute('aria-label',t('cs.pp.timeline_a11y',{released:P.released,total:P.total}));
  const tbl=el('details','ctable',[el('summary','',t('cs.pp.timeline_table')),el('table','table',[el('thead','',[el('tr','',[el('th','',t('cs.pp.day')),el('th','r',t('cs.pp.scheduled')),el('th','r',t('cs.pp.released'))])]),
    el('tbody','',P.timeline.map((d)=>el('tr','',[el('td','',String(d.day)),el('td','r',String(d.scheduled)),el('td','r',String(d.released))])))])]);
  return el('div','',[cols,el('ul','klegend pp-lg',[el('li','',[el('i','sch'),t('cs.pp.scheduled')]),el('li','',[el('i','rel'),t('cs.pp.released')])]),tbl])}
const ppSecs=(ms)=>ms==null?'–':ms<1000?ms+' ms':(ms/1000).toFixed(1)+' s';
${/* A check by its short name, never its code: the pilot page and the report (cloud/src/consoleExit.ts). */""}
const checkName=(c)=>ppw('c_'+c)!=='c_'+c?ppw('c_'+c):td(TD_WHY[c]||'w_person');
const PPW=` + json(PILOT_WORDS) + String.raw`;
const ppw=(k,v)=>vxw(PPW,k,v),paceW=(v)=>ppw('pace_'+v);
${/* The pilot's steps for a real company, each with where it stands and a link; the first one not done is the next.
   The pilot, step by step (18 Dec 2026, the owner: "less text, visuals that move"): five tiles, each a small line drawing
   that moves, one number and a few words, joined by a line that flows from one step to the next. Each tile is a link.
   Each drawing as data, built with createElementNS (no HTML string: the page's Trusted Types policy lets only plain
   icons through, and these carry text); labels are textContent. */""}
const PP_ART={"sup":["svg",{"viewBox":"0 0 160 100","fill":"none","stroke":"currentColor","stroke-width":"1.4","stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true"},[["rect",{"class":"m","x":"8","y":"14","width":"44","height":"64","rx":"5"}],["path",{"class":"m","d":"M8 28h44M8 42h44M8 56h44M27 14v64"}],["text",{"class":"lbl","x":"30","y":"10","text-anchor":"middle"},"@art_csv"],["path",{"class":"a-flow","d":"M56 46h22"}],["g",{"class":"a-card c1"},[["rect",{"x":"84","y":"10","width":"68","height":"22","rx":"6"}],["circle",{"cx":"96","cy":"21","r":"5"}],["path",{"class":"m","d":"M106 18h26M106 24h18"}],["path",{"class":"g","d":"M140 18l3 3 6-6"}]]],["g",{"class":"a-card c2"},[["rect",{"x":"84","y":"39","width":"68","height":"22","rx":"6"}],["circle",{"cx":"96","cy":"50","r":"5"}],["path",{"class":"m","d":"M106 47h30M106 53h14"}],["path",{"class":"g","d":"M140 47l3 3 6-6"}]]],["g",{"class":"a-card c3"},[["rect",{"x":"84","y":"68","width":"68","height":"22","rx":"6"}],["circle",{"cx":"96","cy":"79","r":"5"}],["path",{"class":"m","d":"M106 76h22M106 82h20"}],["path",{"class":"m","d":"M141 79h7"}]]]]],"inv":["svg",{"viewBox":"0 0 160 100","fill":"none","stroke":"currentColor","stroke-width":"1.4","stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true"},[["g",{"class":"a-fly f1"},[["rect",{"x":"10","y":"8","width":"34","height":"24","rx":"3"}],["path",{"d":"M10 10l17 12 17-12"}]]],["g",{"class":"a-fly f2"},[["path",{"d":"M14 46h18l8 8v26H14z"}],["path",{"d":"M32 46v8h8"}],["text",{"class":"lbl","x":"27","y":"72","text-anchor":"middle"},"@art_pdf"]]],["path",{"class":"a-flow","d":"M50 30q20 0 34 18M48 66q22 0 36-12"}],["path",{"d":"M84 52h18l6 10h22l6-10h18v34H84z"}],["g",{"class":"a-drop"},[["rect",{"x":"106","y":"14","width":"26","height":"32","rx":"3"}],["path",{"class":"m","d":"M111 22h16M111 28h16M111 34h10"}],["text",{"class":"lbl","x":"119","y":"43","text-anchor":"middle"},"€"]]],["text",{"class":"lbl n","x":"122","y":"78","text-anchor":"middle"},"@art_inbox"]]],"chk":["svg",{"viewBox":"0 0 160 100","fill":"none","stroke":"currentColor","stroke-width":"1.4","stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true"},[["rect",{"x":"10","y":"8","width":"52","height":"84","rx":"5"}],["path",{"class":"m","d":"M18 20h30M18 30h36M18 40h22M18 66h36M18 76h26"}],["rect",{"class":"hi","x":"16","y":"48","width":"40","height":"10","rx":"2"}],["path",{"class":"a-scan2","d":"M6 20h60"}],["g",{"class":"row r1"},[["path",{"class":"g","d":"M76 18l4 4 8-8"}],["path",{"class":"m","d":"M96 18h48"}],["text",{"class":"lbl","x":"96","y":"12"},"@art_iban"]]],["g",{"class":"row r2"},[["path",{"class":"g","d":"M76 44l4 4 8-8"}],["path",{"class":"m","d":"M96 44h40"}],["text",{"class":"lbl","x":"96","y":"38"},"@art_amount"]]],["g",{"class":"row r3"},[["path",{"class":"r","d":"M76 64l10 10M86 64l-10 10"}],["path",{"class":"m","d":"M96 70h44"}],["text",{"class":"lbl r","x":"96","y":"63"},"@art_dup"]]],["g",{"class":"row r4"},[["path",{"class":"w","d":"M81 84v6M81 94v.5"}],["path",{"class":"m","d":"M96 92h36"}],["text",{"class":"lbl w","x":"96","y":"86"},"@art_new"]]]]],"key":["svg",{"viewBox":"0 0 160 100","fill":"none","stroke":"currentColor","stroke-width":"1.4","stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true"},[["rect",{"x":"56","y":"4","width":"48","height":"92","rx":"10"}],["path",{"class":"m","d":"M72 9h16"}],["path",{"d":"M66 24v-5a3 3 0 0 1 3-3h5M86 16h5a3 3 0 0 1 3 3v5M94 38v5a3 3 0 0 1-3 3h-5M74 46h-5a3 3 0 0 1-3-3v-5"}],["path",{"d":"M74 25v3M86 25v3M80 26v7h-2M74 37c3 3 9 3 12 0"}],["rect",{"class":"a-ring","x":"62","y":"12","width":"36","height":"38","rx":"8"}],["text",{"class":"lbl n","x":"80","y":"64","text-anchor":"middle"},"@art_amt"],["path",{"class":"m","d":"M66 70h28M66 76h20"}],["rect",{"class":"a-ok","x":"64","y":"82","width":"32","height":"8","rx":"4"}],["path",{"class":"m","d":"M10 40h36M10 50h28M10 60h34"}],["text",{"class":"lbl","x":"10","y":"32"},"@art_terms"],["path",{"class":"a-flow","d":"M46 50h8"}],["g",{"class":"a-lock"},[["rect",{"x":"122","y":"44","width":"26","height":"20","rx":"4"}],["path",{"d":"M127 44v-6a8 8 0 0 1 16 0v6"}],["path",{"class":"g","d":"M130 54l4 4 7-7"}]]],["text",{"class":"lbl","x":"135","y":"78","text-anchor":"middle"},"@art_signed"]]],"rep":["svg",{"viewBox":"0 0 160 100","fill":"none","stroke":"currentColor","stroke-width":"1.4","stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true"},[["rect",{"x":"8","y":"8","width":"144","height":"84","rx":"8"}],["path",{"class":"m","d":"M8 24h144"}],["circle",{"class":"m","cx":"17","cy":"16","r":"2"}],["circle",{"class":"m","cx":"24","cy":"16","r":"2"}],["path",{"class":"m","d":"M20 82h70"}],["rect",{"class":"a-bar b1","x":"24","y":"58","width":"12","height":"24","rx":"2"}],["rect",{"class":"a-bar b2","x":"44","y":"46","width":"12","height":"36","rx":"2"}],["rect",{"class":"a-bar b3","x":"64","y":"34","width":"12","height":"48","rx":"2"}],["g",{"class":"row r1"},[["circle",{"class":"r","cx":"108","cy":"40","r":"5"}],["text",{"class":"lbl","x":"118","y":"43"},"@art_caught"]]],["g",{"class":"row r2"},[["circle",{"class":"g","cx":"108","cy":"58","r":"5"}],["text",{"class":"lbl","x":"118","y":"61"},"@art_paid"]]],["g",{"class":"row r3"},[["circle",{"cx":"108","cy":"76","r":"5"}],["path",{"d":"M108 73v3l2 2"}],["text",{"class":"lbl","x":"118","y":"79"},"@art_time"]]]]]};
function ppSvg(n){const [tag,attrs,kids]=n;const e=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs||{}))e.setAttribute(k,v);
  if(typeof kids==='string')e.textContent=kids[0]==='@'?ppw(kids.slice(1)):kids;else if(Array.isArray(kids))for(const c of kids)e.append(ppSvg(c));return e}
${/* Discover more of Purser (18 Dec 2026, the owner): the parts a pilot does not need, closed until someone opens it.
   18 Dec 2026: the pilot's window (cloud/src/pilotWindow.ts): the day of 30 and the company's own invoices of 100, and
   once it ends, what still works (reading) and how to go on (the closing page). */""}
function ppWindow(W){if(!W)return null;const end=typeof dday==='function'?dday(W.ends_at):String(W.ends_at).slice(0,10);const total=Math.max(1,Math.round((Date.parse(W.ends_at)-Date.parse(W.started_at))/864e5));
  const day=Math.min(total,Math.max(1,total-W.days_left+1));
  const box=el('section','card panel pp-window'+(W.ended?' ended':''),[el('h2','',ppw('w_h')),el('div','pp-wgrid',[
    el('div','',[el('p','pp-big',[el('b','num',ppw('w_days',{d:day,n:total}))]),ppBar(day,total,ppw('w_days',{d:day,n:total})),el('p','sub',ppw('w_days_s',{end}))]),
    el('div','',[el('p','pp-big',[el('b','num',ppw('w_inv',{u:W.used,l:W.invoice_limit}))]),ppBar(W.used,W.invoice_limit,ppw('w_inv_s')),el('p','sub',ppw('w_inv_s'))])])]);
  if(W.ended){const go=el('a','btn primary',ppw('w_next_b'));go.href='#/closing';go.id='pp-closing';box.append(note(ppw(W.ended==='days'?'w_ended_days':'w_ended_inv',{end,l:W.invoice_limit}),'warn'),el('div','row2',[go]))}
  ${/* 18 Dec 2026: invoices by e-mail (in.purseragent.com): the company's own address, to forward its invoices to. */""}
  else if(typeof ME!=='undefined'&&ME&&ME.inbox)box.append(agMail(ME,'pp-mail'));
  return box}
${/* 18 Dec 2026 (role review: a director or compliance officer asks for the agreement first): the pilot's legal papers,
   one click each, the templates as kept in the repository (docs/compliance/templates, docs/privacy, docs/security.md). */""}
const PP_DOCS='https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/';
function ppLegal(){const items=[['file-check','l_pilot','compliance/templates/pilot-agreement.md'],['shield-check','l_dpa','compliance/templates/dpa.md'],['database','l_where','privacy/where-data-is-processed.md'],['lock','l_sec','security.md']];
  return el('section','card panel pp-legal',[el('h2','',ppw('l_h')),el('div','pp-legal-g',items.map(([icon,k,path])=>{const a=el('a','pp-legal-t',[el('span','pp-more-ic',[ic(icon)]),el('b','',ppw(k)),el('span','pp-more-go',[ic('external-link')])]);a.href=PP_DOCS+path;a.target='_blank';a.rel='noopener';return a}))])}
const PP_ARCH=["svg", {"viewBox": "0 0 720 300", "class": "pp-arch", "role": "img", "aria-label": "@a_aria"}, [["path", {"d": "M170 65 C220 65 220 130 270 130", "class": "ar-f"}], ["path", {"d": "M170 235 C220 235 220 170 270 170", "class": "ar-f"}], ["path", {"d": "M450 130 C500 130 500 65 550 65", "class": "ar-f"}], ["path", {"d": "M450 170 C500,170,500,235,550,235", "class": "ar-f"}], ["path", {"d": "M360 62 L360 108", "class": "ar-f up"}], ["path", {"d": "M360 192 L360 238", "class": "ar-f"}], ["circle", {"r": "3.2", "class": "ar-dot"}, [["animateMotion", {"dur": "2.4s", "repeatCount": "indefinite", "begin": "0s", "path": "M170 65 C220 65 220 130 270 130"}]]], ["circle", {"r": "3.2", "class": "ar-dot"}, [["animateMotion", {"dur": "2.4s", "repeatCount": "indefinite", "begin": "-0.8s", "path": "M170 235 C220 235 220 170 270 170"}]]], ["circle", {"r": "3.2", "class": "ar-dot"}, [["animateMotion", {"dur": "2.4s", "repeatCount": "indefinite", "begin": "-1.2s", "path": "M450 130 C500 130 500 65 550 65"}]]], ["circle", {"r": "3.2", "class": "ar-dot"}, [["animateMotion", {"dur": "2.4s", "repeatCount": "indefinite", "begin": "-1.6s", "path": "M450 170 C500,170,500,235,550,235"}]]], ["circle", {"r": "3.2", "class": "ar-dot up"}, [["animateMotion", {"dur": "2.4s", "repeatCount": "indefinite", "begin": "-0.4s", "path": "M360 108 L360 62"}]]], ["circle", {"r": "3.2", "class": "ar-dot"}, [["animateMotion", {"dur": "2.4s", "repeatCount": "indefinite", "begin": "-2s", "path": "M360 192 L360 238"}]]], ["a", {"href": "#/invoices", "class": "ar-n "}, [["title", {}, "@a_in"], ["rect", {"x": "40", "y": "25", "width": "130", "height": "80", "rx": "14"}], ["g", {"transform": "translate(74.5 34.5) scale(1.45)", "class": "ar-i"}, [["path", {"d": "M11 4h14l7 7v25H11z"}], ["path", {"d": "M25 4v7h7"}], ["path", {"d": "M16 17h11M16 22h11M16 27h7"}], ["path", {"d": "M31 30l4 4m0-4l-4 4", "class": "a-blip"}]]]]], ["a", {"href": "#/agents", "class": "ar-n "}, [["title", {}, "@a_ag"], ["rect", {"x": "40", "y": "195", "width": "130", "height": "80", "rx": "14"}], ["g", {"transform": "translate(74.5 204.6) scale(1.45)", "class": "ar-i"}, [["rect", {"x": "8", "y": "13", "width": "26", "height": "19", "rx": "5"}], ["circle", {"cx": "16", "cy": "22", "r": "2.2", "class": "a-blink"}], ["circle", {"cx": "26", "cy": "22", "r": "2.2", "class": "a-blink"}], ["path", {"d": "M21 13V7"}], ["circle", {"cx": "21", "cy": "5.5", "r": "1.6"}], ["path", {"d": "M4 20v5M38 20v5"}]]]]], ["a", {"href": "#/security", "class": "ar-n key"}, [["title", {}, "@a_cfo"], ["rect", {"x": "310", "y": "4", "width": "100", "height": "58", "rx": "14"}], ["g", {"transform": "translate(335.9 8.9) scale(1.15)", "class": "ar-i"}, [["path", {"d": "M6 13V9a3 3 0 0 1 3-3h4M29 6h4a3 3 0 0 1 3 3v4M36 29v4a3 3 0 0 1-3 3h-4M13 36H9a3 3 0 0 1-3-3v-4"}], ["path", {"d": "M15 15v3M27 15v3"}], ["path", {"d": "M21 15v7h-2"}], ["path", {"d": "M15 27c3.5 3 8.5 3 12 0"}], ["rect", {"x": "6", "y": "6", "width": "30", "height": "1.4", "class": "a-scan"}]]]]], ["a", {"href": "#/overview", "class": "ar-n core"}, [["title", {}, "@a_core"], ["rect", {"x": "270", "y": "100", "width": "180", "height": "100", "rx": "14"}], ["g", {"transform": "translate(320.1 110.1) scale(1.9)", "class": "ar-i"}, [["path", {"d": "M21 3l14 5v11c0 10-6 15.5-14 19C13 34.5 7 29 7 19V8z"}], ["path", {"d": "M14 20.5l5 5 9-9", "class": "a-tick"}]]]]], ["a", {"href": "#/pq", "class": "ar-n "}, [["title", {}, "@a_trail"], ["rect", {"x": "310", "y": "238", "width": "100", "height": "58", "rx": "14"}], ["g", {"transform": "translate(335.9 242.8) scale(1.15)", "class": "ar-i"}, [["rect", {"x": "3", "y": "15", "width": "10", "height": "12", "rx": "2"}], ["rect", {"x": "16", "y": "15", "width": "10", "height": "12", "rx": "2"}], ["rect", {"x": "29", "y": "15", "width": "10", "height": "12", "rx": "2", "class": "a-new"}], ["path", {"d": "M13 21h3M26 21h3"}], ["path", {"d": "M7 21h2M20 21h2M33 21h2"}]]]]], ["a", {"href": "#/transactions", "class": "ar-n "}, [["title", {}, "@a_bank"], ["rect", {"x": "550", "y": "25", "width": "130", "height": "80", "rx": "14"}], ["g", {"transform": "translate(584.5 34.5) scale(1.45)", "class": "ar-i"}, [["path", {"d": "M5 15L21 6l16 9z"}], ["path", {"d": "M10 18v12M17 18v12M25 18v12M32 18v12"}], ["path", {"d": "M5 34h32M7 31h28"}], ["circle", {"cx": "21", "cy": "12", "r": "1.6", "class": "a-blink"}]]]]], ["a", {"href": "#/books", "class": "ar-n "}, [["title", {}, "@a_books"], ["rect", {"x": "550", "y": "195", "width": "130", "height": "80", "rx": "14"}], ["g", {"transform": "translate(584.5 204.6) scale(1.45)", "class": "ar-i"}, [["path", {"d": "M21 10c-4.5-3.5-11-3.5-16-1v24c5-2.5 11.5-2.5 16 1 4.5-3.5 11-3.5 16-1V9c-5-2.5-11.5-2.5-16 1z"}], ["path", {"d": "M21 10v24"}], ["path", {"d": "M9 26v-4M13 26v-7M17 26v-5", "class": "a-bars"}], ["path", {"d": "M25 15h8M25 19h8M25 23h6"}]]]]]]];
function ppMore(){
  const items=[['landmark','m_books','#/books'],['shield-check','m_sec','#/security'],['bot','m_agents','#/agents'],['lock','m_pq','#/pq']];
  const grid=el('div','pp-more-g',items.map(([icon,k,href])=>{const a=el('a','pp-more-t',[el('span','pp-more-ic',[ic(icon)]),el('b','',ppw(k)),el('span','',ppw(k+'_s')),el('span','pp-more-go',[ic('arrow-right')])]);a.href=href;return a}));
  ${/* 18 Dec 2026 (the owner: "a clean visual, architecture with animations"): how the parts fit, each block a link; on a
     phone the tiles say the same. */""}
  const arch=ppSvg(PP_ARCH);arch.setAttribute('aria-label',ppw('a_aria'));
  if(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches)arch.querySelectorAll('animateMotion').forEach((m)=>m.remove());
  const d=el('details','card pp-more',[el('summary','',[el('span','pp-more-h',[ic('sparkles'),ppw('more_h')]),el('span','pp-more-sub',ppw('more_s')),el('span','pp-more-chev',[ic('chevron-down')])]),el('div','pp-arch-w',[arch]),grid]);
  return d}
function ppSteps(P,who){const S=P.steps;
  const inv=(S.invoices.yours||0)+(S.invoices.practice||0);
  const steps=[
    ['sup',ppw('v1'),S.suppliers.listed>0,String(S.suppliers.listed||0),S.suppliers.listed>0?ppw('v1_s',{f:S.suppliers.on_file}):ppw(S.own_open===false?'v1_wait':'v1_todo'),'#/suppliers'],
    ['inv',ppw('v2'),inv>0,String(inv),inv>0?ppw('v2_s',{y:S.invoices.yours,p:S.invoices.practice}):ppw(S.own_open===false?'v2_wait':'v2_todo'),'#/invoices'],
    ['chk',ppw('v3'),S.checks.checked>0,String(S.checks.checked||0),S.checks.checked>0?ppw('s3_done',{n:S.checks.checked,h:S.checks.held_for_review,s:S.checks.stopped}):ppw('v3_todo'),'#/shadow'],
    ['key',ppw('v4'),S.sign.signed>0,String(S.sign.signed||0),S.sign.signed>0?ppw('v4_s'):ppw('v4_todo'),S.sign.next?'#/invoices/'+encodeURIComponent(S.sign.next.invoice_id):'#/register'],
    ['rep',ppw('v5'),false,'→',ppw('v5_s'),'#/exit']];
  const next=steps.findIndex((x)=>!x[2]);
  const ol=el('ol','pp-trail',steps.map(([art,label,done,num,sub,href],i)=>{
    const pic=el('span','pp-art',[ppSvg(PP_ART[art])]);
    const a=el('a','pp-tile',[el('span','pp-st',done?'✓':String(i+1)),pic,el('b','pp-num num',num),el('span','pp-lab',label),el('span','pp-sub',sub)]);a.href=href;
    const li=el('li',done?'done':i===next?'next':'',[a]);if(i===next)li.setAttribute('aria-current','step');return li}));
  ${/* The first payment to sign: one line and the way to it; the CFO's passkey on that page is the only way to approve. */""}
  const N=S.sign.next,amt=N&&N.total_cents!=null?vxMoney(N.currency,N.total_cents):'';
  const sign=N?el('div','pp-sign',[el('span','pp-sign-ic',[ic('scan-face')]),el('div','pp-sign-t',[el('b','',ppw('sign_h')),el('span','',[(N.invoice_no||N.invoice_id)+' · '+(N.vendor||'')+(amt?' · '+amt:''),' ',vxPill(ppw(N.group==='practice'?'practice_tag':'yours_tag'),'')])]),
    (()=>{const a=el('a','btn primary',[ic('scan-face'),ppw('sign_go')]);a.href='#/invoices/'+encodeURIComponent(N.invoice_id);return a})()]):
    S.sign.signed>0?el('p','sub pp-signed',[ic('circle-check'),ppw('sign_done_s',{n:S.sign.signed})]):null;
  return el('section','card dcard rise pp-stepcard',[el('div','dh',[el('h2','',ppw('steps_h'))]),ol,sign])}
const ppDoor=(cls,h,sub,kids)=>recFold(h,[el('p','',sub),el('div','',kids)],cls);
async function pilotView(){const onPage=running();
  title(t('cs.pp.h'));
  const who=await me();if(!inSandbox(who)){if(!onPage())return;view().replaceChildren(head(t('cs.pp.h'),t('cs.pp.not')));return}
  ${/* The desk first, for every company with a pilot key (./consolePilotHub.ts); the programme's own figures only where Purser switched it on. */""}
  const [P,U,hub]=await Promise.all([api('/v1/pilot/program'),ppUsage(),pilotHub(who)]);
  if(!P.pilot){if(!onPage())return;view().replaceChildren(...hub);return}
  const may=who.role==='owner'||who.role==='cfo';
  const said=el('div','');said.setAttribute('role','status');
  const act=async(b,path,body)=>{b.disabled=true;said.replaceChildren();
    try{await api(path,{method:'POST',body});return pilotView()}catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{b.disabled=false}};
  ${/* Claude: the counter to 100, and whether it reads here at all. */""}
  const R=P.claude.reads;
  const claude=[el('p','pp-big',[el('b','num',String(R.used)),' / '+R.allowance]),ppBar(R.used,R.allowance,t('cs.pp.reads_a11y',{n:R.used,max:R.allowance})),el('p','sub',t('cs.pp.reads_sub'))];
  ${/* What Purser's operator sets to turn Claude on is the operator's business (GET /v1/pilot/program still names it): the
     customer reads one plain line (16 Dec 2026). */""}
  if(!P.claude.on)claude.push(note(t('cs.pp.claude_why')));
  ${/* 17 Dec 2026: the company's own say (POST /v1/pilot/program/claude): an owner or the CFO turns Claude's reading off. */""}
  if(P.claude.company==='off')claude.push(note(t('cs.pp.mine_note'),'info'));
  if(may){const seg=el('div','ml-seg pp-mine');seg.setAttribute('role','group');seg.setAttribute('aria-label',t('cs.pp.mine'));
    for(const v of ['on','off']){const b=el('button','',t(v==='on'?'cs.pp.mine_on':'cs.pp.mine_off'));b.type='button';b.setAttribute('aria-pressed',String((P.claude.company||'on')===v));b.onclick=()=>act(b,'/v1/pilot/program/claude',{claude:v});seg.append(b)}
    claude.push(fld(t('cs.pp.mine'),seg))}
  if(R.used>=R.allowance)claude.push(note(t('cs.pp.used_up',{n:R.parser_only}),'warn'));
  ${/* The drip: start it, or where it stands, and the pace. */""}
  const drip=[],over=!!(P.window&&P.window.ended==='days');
  ${/* An ended pilot has nothing to start: only what came in, still to read. */""}
  if(over){if(P.started)drip.push(el('p','pp-big',[el('b','num',String(P.released)),' / '+P.total]));drip.push(el('p','sub',ppw('w_over_drip')))}
  else if(!P.started){
    const pace=el('select','field');for(const v of ['realtime','10x']){const o=el('option','',paceW(v));o.value=v;pace.append(o)}
    const go=btn(t('cs.pp.start'),'primary','sparkles');go.onclick=()=>act(go,'/v1/pilot/program/start',{pace:pace.value});
    drip.push(el('p','',t('cs.pp.not_started')),may?el('div','form-row',[fld(t('cs.pp.pace'),pace)]):null,may?el('div','row2',[go]):note(t('cs.pp.who')));
  }else{
    drip.push(el('p','pp-big',[el('b','num',String(P.released)),' / '+P.total]),ppBar(P.released,P.total,t('cs.pp.released_a11y',{n:P.released,max:P.total})),
      el('p','sub',vxReleased(P)),el('p','sub',vxPeriod(P.period)),el('p','sub',paceW(P.pace)));
    if(P.stopped_words)drip.push(note(P.stopped_words,P.stopped==='failed'?'bad':'warn'));
    if(may&&P.released<P.total){const seg=el('div','ml-seg pp-pace');seg.setAttribute('role','group');seg.setAttribute('aria-label',t('cs.pp.pace'));
      for(const v of P.paces){const b=el('button','',paceW(v));b.type='button';b.setAttribute('aria-pressed',String(P.pace===v));b.onclick=()=>act(b,'/v1/pilot/program/pace',{pace:v});seg.append(b)}
      drip.push(fld(t('cs.pp.pace'),seg))}
    else if(!may)drip.push(el('p','sub',t('cs.pp.who')));
  }
  if(!over||P.started)drip.push(ppTimeline(P));
  ${/* Time saved: measured by Purser's own clock; the baseline is an assumption, said so, and editable. */""}
  const T=P.time_saved,A=T.assumption;
  const mins=el('input','field');mins.type='number';mins.min='1';mins.max='240';mins.value=String(A.manual_minutes_per_invoice);mins.disabled=!may;
  const save=btn(t('cs.pp.save'),'','check');save.onclick=()=>act(save,'/v1/pilot/program/assumption',{manual_minutes:Math.max(1,Math.min(240,Math.round(Number(mins.value)||1)))});
  const hours=T.minutes_saved==null?'–':(T.minutes_saved/60).toFixed(1)+' h',G=T.groups;
  const meas=(m)=>m.invoices?ppw('t_measured',{m:ppSecs(m.median_ms),n:m.invoices}):ppw('t_unmeasured');
  ${/* Your invoices and the practice ones apart; held for review and stopped labelled as on Shadow mode and the report. */""}
  const tiles=el('div','tiles figs pp-tiles',[
    tile(ppw('t_yours'),'file-text',String(G.yours.invoices_handled),meas(G.yours.measured),'k-sky'),
    tile(ppw('t_practice'),'file-text',String(G.practice.invoices_handled),meas(G.practice.measured),'k-ok'),
    tile(vfw('held_for_review'),'shield-check',String(P.checks.all.held_for_review),vfw('stopped')+': '+P.checks.all.stopped,'k-wait'),
    tile(ppw('t_saved'),'sparkles',hours,T.minutes_saved==null?ppw('t_saved_none'):ppw(A.source==='told'?'t_saved_told':'t_saved_s',{min:T.minutes_saved,a:A.manual_minutes_per_invoice}),'k-vio')]);
  const codes=Object.entries(P.checks.all.by_code||{});
  const saved=[tiles,...(A.source==='told'?[]:[el('div','pp-assume',[el('span','sub',ppw('a_label')),fld(t('cs.pp.assume'),mins),may?save:null]),el('p','fine',ppw('a_how'))]),el('p','fine',ppw('a_clock'))];
  ${/* 18 Dec 2026 (the owner: no raw codes): each check by its short name, a bar for how often it held an invoice. */""}
  const top=Math.max(1,...codes.map(([,n])=>Number(n)));
  const checks=[vxChecks(P.checks),codes.length?el('ul','plain pp-codes',codes.sort((a,b)=>b[1]-a[1]).map(([c,n])=>{const fill=el('i','');fill.setAttribute('data-w',String(Math.round(n/top*100)));const bar=el('span','pp-cbar',[fill]);
    const li=el('li','',[el('span','pp-cl',checkName(c)),bar,el('b','num',String(n))]);return li})):null];
  if(typeof requestAnimationFrame==='function')requestAnimationFrame(()=>requestAnimationFrame(()=>document.querySelectorAll('.pp-cbar i[data-w]').forEach((i)=>{i.style.width=i.getAttribute('data-w')+'%'})));
  ${/* Where each invoice went. */""}
  const L=P.links,link=(href,icon,key)=>{const a=el('a','btn',[ic(icon),t(key)]);a.href=href;return a};
  const where=[el('div','pp-links',[link(L.invoices,'file-text','cs.pp.l_invoices'),link(L.books,'landmark','cs.pp.l_books'),link(L.vat,'receipt','cs.pp.l_vat'),link(L.transactions,'arrow-left-right','cs.pp.l_tx'),link(L.cash,'coins','cs.pp.l_cash')]),
    el('p','fine',[ic('scan-face'),' ',ppw('approval_rule')])];
  if(P.releases.length){const tb=el('tbody','');for(const r of P.releases){const id=r.invoice_id?(()=>{const a=el('a','',r.invoice_id);a.href='#/invoices/'+encodeURIComponent(r.invoice_id);return a})():el('span','sub',r.filed);
      tb.append(el('tr','',[el('td','num',String(r.seq+1)),el('td','',[r.scenario,r.fraud?el('span','pill warn',' '+t('cs.pp.fraud')):null]),el('td','',id),el('td','',r.status||''),el('td','',el('span','sub',r.findings.join(', '))),el('td','r',ppSecs(r.ms))]))}
    where.push(el('div','scroll',el('table','table',[el('thead','',[el('tr','',[el('th','','#'),el('th','',t('cs.pp.scenario')),el('th','',t('cs.pp.invoice')),el('th','',t('cs.pp.status')),el('th','',t('cs.pp.findings')),el('th','r',t('cs.pp.took'))])]),tb])))}
  ${/* The path every invoice takes, drawn from this company's own releases: dots run along it; the counts are the records'. */""}
  const flow=(()=>{const NS='http://www.w3.org/2000/svg',S2=(n,a,txt)=>{const e=document.createElementNS(NS,n);for(const k in a)e.setAttribute(k,String(a[k]));if(txt!=null)e.textContent=txt;return e};
    ${/* From the records as they stand now (every invoice, yours and practice), the checks' figures as on every page. */""}
    const st=P.statuses||{},C=P.checks.all,ready=(st.ready||0)+(st.waiting_cfo||0)+(st.approved||0),paid=st.paid||0;
    const N=[['inbox',String(C.invoices)],['read',String(R.used)],['checks',String(C.held_for_review)],['cfo',String(ready)],['paid',String(paid)],['books',String(paid)],['cash',ppw('f_wk',{n:13})]].map(([k,v])=>[ppw('f_'+k),v,ppw('fs_'+k)]);
    const W=1200,H=230,y=86,x0=70,dx=(W-140)/(N.length-1),svg=S2('svg',{viewBox:'0 0 '+W+' '+H,class:'pp-flow',role:'img','aria-label':ppw('f_aria')});
    const still=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
    const line=(d,cls,dur,n)=>{svg.append(S2('path',{d:d,class:cls}));if(still)return;for(let i=0;i<n;i++){const c=S2('circle',{r:2.2,class:'pp-dot'});const m=S2('animateMotion',{dur:dur+'s',repeatCount:'indefinite',path:d,begin:(i*dur/n).toFixed(2)+'s'});c.append(m);svg.append(c)}};
    for(let i=0;i<N.length-1;i++)line('M'+(x0+i*dx+26)+' '+y+' L'+(x0+(i+1)*dx-26)+' '+y,'pp-edge',2.4,2);
    const hx=x0+2*dx;line('M'+hx+' '+(y+26)+' C'+hx+' '+(y+70)+' '+(hx+40)+' '+(y+92)+' '+(hx+dx*0.9)+' '+(y+100),'pp-edge held',3.2,1);
    N.forEach((n,i)=>{const x=x0+i*dx;svg.append(S2('circle',{cx:x,cy:y,r:22,class:'pp-node'+(i===3?' key':'')}));svg.append(S2('circle',{cx:x,cy:y,r:4,class:'pp-core'}));
      svg.append(S2('text',{x:x,y:y-38,class:'pp-k','text-anchor':'middle'},n[0]));svg.append(S2('text',{x:x,y:y+52,class:'pp-v','text-anchor':'middle'},n[1]));svg.append(S2('text',{x:x,y:y+70,class:'pp-s','text-anchor':'middle'},n[2]))});
    svg.append(S2('text',{x:hx+dx*0.9+10,y:y+104,class:'pp-k held'},ppw('f_stopped',{n:C.stopped})));
    return el('section','card pp-flowcard',[el('h2','',ppw('f_h')),svg,el('p','fine',ppw('flow_from',{n:C.invoices}))]);
  })();
  if(!onPage())return;view().replaceChildren(...[...hub,over?note(ppw('w_over_lede'),'info'):null,said,ppWindow(P.window),ppQuota(U),ppWaiting(U),ppSteps(P,who),
    ${/* One question here: where does my pilot stand. Each of the rest behind its own line. */""}
    ppDoor('pd-drip',t('cs.pp.drip_h')+(P.started||over?'':inLang([': not started yet',': nog niet gestart'])),t('cs.pp.drip_sub'),drip),ppDoor('pd-checks',ppw('checks_h'),ppw('checks_sub'),checks),ppDoor('pd-saved',t('cs.pp.saved_h'),t('cs.pp.saved_lede'),saved),
    ppDoor('pd-claude',t('cs.pp.claude_h'),P.claude.on?t('cs.pp.claude_on'):t('cs.pp.claude_off'),claude),ppDoor('pd-where',t('cs.pp.where_h'),t('cs.pp.where_sub'),[flow,...where]),
    ${/* 18 Dec 2026: the rest of Purser, closed until asked for; feedback goes through the pilot desk (the corner button). */""}
    ppLegal(),
    ppMore()].filter(Boolean));
  riseIn();
}
// --- Onboarding progress (#/onboarding, 12 Dec 2026): GET /v1/pilot/progress, the pilot's checklist from its own
${/* records (docs/pilot/onboarding-checklist.md): each step done, open, or outside (no record in Purser Cloud can show it:
   the company and Purser tick it off). Kinds and counts only, never who. 16 Dec 2026 (pilot readiness): each step in the
   person's language with what to do and where (its id and href from the API), the single next step on top with a link,
   the month's quota when it bites, and the Feedback box, so a busy owner never reads a record kind to know what is next.
   Only a link to a page of this console (#/...): every step is done there, by its own route, with its own checks. */""}
const obHref=(h)=>typeof h==='string'&&/^#\/[a-z-]+(\?at=[a-z-]{1,30})?$/.test(h)?h:null;
const obStep=(s)=>tk('cs.ob.s.'+s.id,s.step);
function obNext(P){
  const N=P.next,s=N&&(P.steps||[]).find((x)=>x.n===N.n);
  if(!s)return el('section','card panel ob-next done',[el('h2','',t('cs.ob.next_h')),el('p','',t('cs.ob.next_none'))]);
  const href=obHref(N.href),go=href?(()=>{const a=el('a','btn primary',[t('cs.ob.next_go'),' ',ic('arrow-right')]);a.href=href;return a})():null;
  return el('section','card panel ob-next',[el('h2','',t('cs.ob.next_h')),el('p','ob-next-step',[el('span','ob-n num',String(s.n)),' ',el('b','',obStep(s))]),el('p','',tk('cs.ob.do.'+s.id,'')),obLeft(s),go?el('div','row2',[go]):null])}
${/* The walkthrough's parts still to do, in words (its records' kinds stay in the API). */""}
function obLeft(s){if(s.id!=='walkthrough'||s.state!=='open')return null;const w=(s.missing||[]).map((k)=>tk('cs.ob.k.'+k,'')).filter(Boolean);return w.length?el('p','sub',t('cs.ob.missing',{what:w.join(', ')})):null}
${/* The month's invoice quota (GET /v1/usage), on the pilot's pages when it bites: what happened, what to do. Null below 75%. */""}
function ppQuota(U){
  if(!U||U.quota==null||!(U.quota>0))return null;const used=U.used||0,reset=U.resets_on||'';
  if(used>=U.quota){const box=el('section','card panel pp-quota',[el('h2','',t('cs.quota.used_h')),el('p','',t('cs.quota.used',{quota:String(U.quota),month:U.month||'',reset})),
      U.mail_refused_at_quota>0?el('p','',ppRefused(U,reset)):null,el('p','sub',t('cs.quota.ask'))]);box.setAttribute('role','alert');return box}
  return used>=0.75*U.quota?note(t('cs.quota.near',{used:String(used),quota:String(U.quota),reset}),'warn'):null}
const ppRefused=(U,reset)=>U.intake_ended?t('cs.quota.mail_ended',{n:String(U.mail_refused_at_quota)}):t('cs.quota.mail',{n:String(U.mail_refused_at_quota),reset});
${/* E-mails that wait for a place of the day (cloud/src/edge/newSenders.ts) and from whom, said from the first, whatever the
   quota's count; and those refused while the pilot stands still, where the quota's own card is not there to say it. */""}
function ppWaiting(U){if(!U)return null;const n=U.mail_waiting_new_senders||0,said=[],from=U.mail_waiting_from||[];
  if(n>0){said.push(t(U.intake_ended?'cs.quota.waiting_ended':'cs.quota.waiting',{n:String(n)}));
    for(const checked of [true,false]){const f=from.filter((x)=>x.checked===checked).slice(0,10).map((x)=>x.emails>1?x.sender+' ('+x.emails+')':x.sender);if(f.length)said.push(t(checked?'cs.quota.waiting_from':'cs.quota.waiting_typed',{who:f.join(', ')}))}}
  if(U.intake_ended&&U.mail_refused_at_quota>0&&!(U.quota>0&&(U.used||0)>=U.quota))said.push(ppRefused(U,U.resets_on||''));
  return said.length?el('div','pp-waiting',said.map((x)=>note(x,'warn'))):null}
const ppUsage=()=>api('/v1/usage').catch((e)=>{if(e instanceof Expired)throw e;return null});
async function onboardingView(){const onPage=running();
  title(t('cs.ob.h'));
  const m=await me();
  if(!(m.sandbox&&m.sandbox.pilot)){if(!onPage())return;view().replaceChildren(head(t('cs.ob.h'),t('cs.ob.not')));return}
  const [P,U]=await Promise.all([api('/v1/pilot/progress'),ppUsage()]);
  const steps=P.steps||[];
  const list=el('ol','ob-steps',steps.map((s)=>{const st=s.state==='done'||s.state==='open'?s.state:'outside';const href=st==='open'?obHref(s.href):null;
    const sub=st==='open'?el('span','sub',tk('cs.ob.do.'+s.id,'')):st==='outside'?el('span','sub',t('cs.ob.outside_do')):s.last_at?el('span','sub',stamp(s.last_at)):null;
    const li=el('li','ob-'+st,[el('span','ob-n num',String(s.n)),el('div','ob-b',[el('b','',obStep(s)),sub,obLeft(s),href?(()=>{const a=el('a','',[t('cs.ob.next_go'),' ',ic('arrow-right')]);a.href=href;return a})():null]),el('span','ob-st',t('cs.ob.state.'+st))]);
    if(P.next&&P.next.n===s.n)li.setAttribute('aria-current','step');return li}));
  const card=el('section','card panel ob-card',[el('h2','',t('cs.ob.h')),el('p','pp-big',[el('b','num',String(P.done)),' ',t('cs.ob.done',{shown:P.shown_here})]),ppBar(P.done,P.shown_here||1,t('cs.ob.h')),list]);
  if(!onPage())return;view().replaceChildren(...[head(t('cs.ob.h'),t('cs.ob.lede')),ppQuota(U),ppWaiting(U),obNext(P),card,feedbackCard(m)].filter(Boolean))}
${/* The menu's pages outside accounts payable (Settings, for an owner; cloud/src/consolePages.ts): shown or hidden; their
   routes stay either way. */""}
async function menuPagesCard(){
  const P=await api('/v1/company/pages');const box=el('div','card panel set-card mp-card');box.id='menu-pages';const said=el('div','');said.setAttribute('role','status');
  const cb=settingsToggle('mp-non-ap',!!P.non_ap);
  cb.onchange=async()=>{cb.disabled=true;said.replaceChildren();try{const r=await api('/v1/company/pages',{method:'POST',body:{non_ap:cb.checked}});cb.checked=!!r.non_ap;ME=null;await me();menuTabs();said.replaceChildren(note(t('cs.mp.saved'),'ok'))}
    catch(e){if(!(e instanceof Expired)){cb.checked=!cb.checked;said.replaceChildren(note(e.message,'bad'))}}finally{cb.disabled=false}};
  box.append(settingsRow(t('cs.mp.show'),t('cs.mp.lede'),cb,{for:'mp-non-ap',cls:'set-sw-row'}),said);return box}
`;

export const PILOT_CSS = `
${/* The pilot, step by step (18 Dec 2026): five tiles that move, one line flowing through them. */""}
.pp-window .pp-wgrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
@media (max-width: 560px) { .pp-window .pp-wgrid { grid-template-columns: 1fr; } }
.pp-window.ended { border-color: rgba(240, 179, 84, .6); }
.pp-trail { position: relative; list-style: none; margin: 6px 0 16px; padding: 0; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; }
.pp-trail::before { content: ""; position: absolute; left: 6%; right: 6%; top: 74px; height: 1px; background: repeating-linear-gradient(90deg, rgba(240, 179, 84, .55) 0 6px, transparent 6px 14px); background-size: 28px 1px; animation: ppTrail 1.6s linear infinite; z-index: 0; }
@keyframes ppTrail { to { background-position: 28px 0; } }
.pp-trail li { position: relative; z-index: 1; }
.pp-tile { display: grid; justify-items: center; text-align: center; gap: 3px; padding: 18px 12px 14px; border-radius: 14px; border: 1px solid rgba(186, 198, 220, .14); background: #0a1122; color: #e8edf6; text-decoration: none; height: 100%; box-sizing: border-box; transition: border-color .15s ease, transform .15s ease; }
.pp-tile:hover { border-color: rgba(240, 179, 84, .55); transform: translateY(-2px); }
.pp-trail li.next .pp-tile { border-color: rgba(243, 237, 224, .55); box-shadow: 0 0 0 4px rgba(243, 237, 224, .05); }
.pp-trail li.done .pp-tile { border-color: rgba(52, 211, 153, .35); }
.pp-st { position: absolute; top: 10px; left: 10px; width: 20px; height: 20px; border-radius: 999px; display: grid; place-items: center; font-size: 11px; border: 1px solid rgba(186, 198, 220, .3); color: rgba(222, 228, 240, .7); }
.pp-trail li.done .pp-st { border-color: rgba(52, 211, 153, .6); color: #34d399; }
.pp-art { width: 100%; max-width: 168px; aspect-ratio: 160 / 100; color: #f0b354; display: block; margin: 6px auto 2px; } .pp-art svg { width: 100%; height: 100%; overflow: visible; }
.pp-trail li.done .pp-art { color: #7ee0b5; }
.pp-art .m { opacity: .38; } .pp-art .g { stroke: #34d399; } .pp-art .r { stroke: #ff8a7a; fill: none; } .pp-art .w { stroke: #f0b354; }
.pp-art .lbl { fill: currentColor; stroke: none; font: 600 7px/1 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .12em; opacity: .7; } .pp-art .lbl.r { fill: #ff8a7a; } .pp-art .lbl.w { fill: #f0b354; } .pp-art .lbl.n { opacity: .9; font-size: 8px; }
.pp-art .hi { fill: rgba(240, 179, 84, .12); stroke: none; }
.pp-num { font-size: 26px; font-weight: 300; letter-spacing: -0.01em; line-height: 1.1; margin-top: 2px; }
.pp-lab { font-size: 13px; font-weight: 500; } .pp-sub { font-size: 11.5px; color: rgba(214, 222, 236, .55); }
.pp-art .a-flow { stroke-dasharray: 3 4; animation: ppDash 1.2s linear infinite; } @keyframes ppDash { to { stroke-dashoffset: -14; } }
.pp-art .a-card { opacity: 0; animation: ppIn 4.2s ease-out infinite; } .pp-art .c2 { animation-delay: .5s; } .pp-art .c3 { animation-delay: 1s; }
@keyframes ppIn { 0% { opacity: 0; transform: translateX(-10px); } 15%, 85% { opacity: 1; transform: none; } 100% { opacity: 0; } }
.pp-art .a-fly { animation: ppFly 3.6s ease-in-out infinite; } .pp-art .f2 { animation-delay: .9s; }
@keyframes ppFly { 0% { transform: translateX(0); opacity: 1; } 55% { transform: translateX(18px); opacity: .2; } 56% { transform: translateX(-6px); opacity: 0; } 100% { transform: translateX(0); opacity: 1; } }
.pp-art .a-drop { animation: ppDrop 3.6s ease-in-out infinite; } @keyframes ppDrop { 0% { transform: translateY(-8px); opacity: 0; } 25% { opacity: 1; } 60%, 100% { transform: translateY(14px); opacity: 1; } }
.pp-art .a-scan2 { stroke: #f0b354; opacity: .8; animation: ppScan2 2.8s ease-in-out infinite; } @keyframes ppScan2 { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(66px); } }
.pp-art .row { opacity: 0; animation: ppRow 5s ease-out infinite; } .pp-art .r2 { animation-delay: .6s; } .pp-art .r3 { animation-delay: 1.2s; } .pp-art .r4 { animation-delay: 1.8s; }
@keyframes ppRow { 0% { opacity: 0; transform: translateX(6px); } 12%, 88% { opacity: 1; transform: none; } 100% { opacity: 0; } }
.pp-art .a-ring { opacity: 0; animation: ppRing 2.4s ease-in-out infinite; transform-box: fill-box; transform-origin: center; } @keyframes ppRing { 0% { opacity: .6; transform: scale(.9); } 70%, 100% { opacity: 0; transform: scale(1.06); } }
.pp-art .a-ok { fill: rgba(52, 211, 153, .18); stroke: #34d399; animation: ppOk 2.4s ease-in-out infinite; } @keyframes ppOk { 0%, 40% { fill: rgba(52, 211, 153, 0); } 60%, 100% { fill: rgba(52, 211, 153, .25); } }
.pp-art .a-lock { animation: ppLock 2.4s ease-in-out infinite; transform-box: fill-box; transform-origin: center; } @keyframes ppLock { 0%, 50% { transform: scale(.94); opacity: .5; } 70%, 100% { transform: scale(1); opacity: 1; } }
.pp-art .a-bar { transform-box: fill-box; transform-origin: bottom; animation: ppBar 3s ease-in-out infinite; } .pp-art .b2 { animation-delay: .2s; } .pp-art .b3 { animation-delay: .4s; }
@keyframes ppBar { 0% { transform: scaleY(.15); } 50%, 100% { transform: scaleY(1); } }
@media (prefers-reduced-motion: reduce) { .pp-trail::before, .pp-art * { animation: none !important; } }
@media (max-width: 900px) { .pp-trail { grid-template-columns: repeat(2, minmax(0, 1fr)); } .pp-trail::before { display: none; } }
${/* Discover more (18 Dec 2026): closed by default, four calm tiles when opened. */""}
.pp-legal-g { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
@media (max-width: 760px) { .pp-legal-g { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.pp-legal-t { display: grid; grid-template-columns: 36px 1fr 16px; align-items: center; gap: 10px; padding: 12px; border-radius: 12px; border: 1px solid rgba(186, 198, 220, .14); background: #0a1122; color: #e8edf6; text-decoration: none; font-size: 13.5px; }
.pp-legal-t:hover, .pp-legal-t:focus-visible { border-color: rgba(240, 179, 84, .55); }
.pp-arch-w { padding: 4px 20px 14px; }
.pp-arch { display: block; width: 100%; height: auto; max-height: 320px; }
.pp-arch .ar-n rect { fill: #0a1122; stroke: rgba(186, 198, 220, .22); stroke-width: 1; transition: stroke .15s ease, fill .15s ease; }
.pp-arch .ar-n:hover rect, .pp-arch .ar-n:focus-visible rect { stroke: #f0b354; fill: #0e1830; }
.pp-arch .ar-n.core rect { stroke: rgba(240, 179, 84, .7); stroke-width: 1.4; animation: arPulse 2.8s ease-in-out infinite; }
.pp-arch .ar-n.key rect { stroke: rgba(52, 211, 153, .6); }
.pp-arch .ar-i { fill: none; stroke: #e8edf6; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.pp-arch .ar-n.core .ar-i { stroke: #f0b354; } .pp-arch .ar-n.key .ar-i { stroke: #34d399; }
.pp-arch .ar-n:hover .ar-i { stroke: #f0b354; }
.pp-arch .ar-dot { fill: #f0b354; } .pp-arch .ar-dot.up { fill: #34d399; }
.pp-arch .a-scan { fill: #34d399; stroke: none; animation: arScan 2.4s ease-in-out infinite; } @keyframes arScan { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(29px); } }
.pp-arch .a-blink { animation: arBlink 3s ease-in-out infinite; } @keyframes arBlink { 0%, 90%, 100% { opacity: 1; } 95% { opacity: .1; } }
.pp-arch .a-tick { stroke-dasharray: 20; animation: arTick 2.8s ease-in-out infinite; } @keyframes arTick { 0% { stroke-dashoffset: 20; } 40%, 100% { stroke-dashoffset: 0; } }
.pp-arch .a-new { animation: arNew 2.4s ease-in-out infinite; } @keyframes arNew { 0%, 30% { opacity: 0; } 60%, 100% { opacity: 1; } }
.pp-arch .a-bars, .pp-arch .a-blip { stroke: #f0b354; }
@media (min-width: 641px) { .pp-arch-w + .pp-more-g { display: none; } }
.pp-arch .ar-f { fill: none; stroke: rgba(240, 179, 84, .7); stroke-width: 1.4; stroke-dasharray: 4 6; animation: arFlow 1.4s linear infinite; }
.pp-arch .ar-f.up { stroke: rgba(52, 211, 153, .75); animation-direction: reverse; }
@keyframes arFlow { to { stroke-dashoffset: -20; } }
@keyframes arPulse { 0%, 100% { stroke-opacity: .55; } 50% { stroke-opacity: 1; } }
@media (max-width: 640px) { .pp-arch-w { display: none; } }
@media (prefers-reduced-motion: reduce) { .pp-arch * { animation: none !important; } }
.pp-more { padding: 0 !important; background: rgba(8, 14, 28, .72) !important; border: 1px solid rgba(186, 198, 220, .12) !important; border-radius: 12px !important; box-shadow: none !important; }
.pp-more summary { list-style: none; cursor: pointer; display: flex; align-items: center; gap: 12px; padding: 16px 20px; }
.pp-more summary::-webkit-details-marker { display: none; }
.pp-more-h { display: inline-flex; align-items: center; gap: 8px; font-weight: 500; font-size: 14px; } .pp-more-h .ic { color: #f0b354; }
.pp-more-sub { color: rgba(214, 222, 236, .55); font-size: 12.5px; flex: 1; }
.pp-more-chev { transition: transform .2s ease; color: rgba(214, 222, 236, .6); } .pp-more[open] .pp-more-chev { transform: rotate(180deg); }
.pp-more-g { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; padding: 0 20px 18px; }
.pp-more-t { position: relative; display: grid; gap: 4px; padding: 14px; border-radius: 12px; border: 1px solid rgba(186, 198, 220, .14); background: #0a1122; color: #e8edf6; text-decoration: none; transition: border-color .15s ease, transform .15s ease; }
.pp-more-t:hover { border-color: rgba(240, 179, 84, .55); transform: translateY(-2px); }
.pp-more-t b { font-weight: 500; font-size: 13.5px; } .pp-more-t span { font-size: 12px; color: rgba(214, 222, 236, .6); }
.pp-more-ic { width: 32px; height: 32px; display: grid; place-items: center; border-radius: 9px; border: 1px solid rgba(240, 179, 84, .35); color: #f0b354 !important; margin-bottom: 4px; }
.pp-more-go { position: absolute; top: 14px; right: 14px; opacity: .5; }
@media (max-width: 900px) { .pp-more-g { grid-template-columns: repeat(2, minmax(0, 1fr)); } .pp-more-sub { display: none; } }
.pp-sign { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 16px; border-top: 1px solid rgba(186, 198, 220, .12); padding-top: 14px; }
.pp-sign-ic { width: 38px; height: 38px; display: grid; place-items: center; border-radius: 10px; border: 1px solid rgba(240, 179, 84, .4); color: #f0b354; }
.pp-sign-t { display: grid; gap: 2px; flex: 1 1 260px; } .pp-sign-t b { font-weight: 500; font-size: 14px; } .pp-sign-t span { font-size: 12.5px; color: rgba(214, 222, 236, .7); }
.pp-sign .btn.primary { background: #f3ede0 !important; color: #0b1220 !important; border-color: #f3ede0 !important; }
.pp-signed { display: flex; align-items: center; gap: 6px; border-top: 1px solid rgba(186, 198, 220, .12); padding-top: 12px; margin: 0; }
.pp-stepcard, .pp-checks { background: rgba(8, 14, 28, .72) !important; border: 1px solid rgba(186, 198, 220, .12) !important; border-radius: 12px !important; box-shadow: none !important; margin-bottom: 16px; }
.pp-stepcard h2, .pp-checks h2 { font-weight: 400 !important; font-size: 13px !important; letter-spacing: .14em; text-transform: uppercase; color: rgba(222, 228, 240, .78) !important; }
.pp-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; }
.pp-big { font-size: 15px; color: var(--muted); margin: 0 0 6px; } .pp-big b { font-size: 30px; color: var(--text); letter-spacing: -0.02em; }
.pp-bar { display: block; height: 10px; border-radius: 999px; background: var(--sunken); overflow: hidden; margin: 4px 0 10px; }
.pp-bar > span { display: block; height: 100%; border-radius: 999px; background: var(--sky, #38bdf8); transition: width .4s ease; }
.pp-days { display: grid; grid-template-columns: repeat(30, minmax(0, 1fr)); gap: 3px; align-items: end; height: 92px; margin: 14px 0 6px; }
.pp-day { position: relative; height: 100%; display: flex; align-items: flex-end; }
.pp-day .sch { position: absolute; left: 0; right: 0; bottom: 0; border-radius: 3px 3px 0 0; background: var(--sunken); }
.pp-day .rel { position: absolute; left: 0; right: 0; bottom: 0; border-radius: 3px 3px 0 0; background: var(--ok, #34d399); }
.pp-day.today .sch { outline: 1px solid var(--muted); }
.pp-lg i.sch { background: var(--sunken); } .pp-lg i.rel { background: var(--ok, #34d399); }
.pp-pace { flex-wrap: wrap; }
.tiles.pp-tiles { grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); }
.pp-assume { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px; margin: 12px 0 4px; } .pp-assume .field { max-width: 120px; }
.pp-links { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
.pp-set code { word-break: break-all; white-space: pre-wrap; display: inline-block; max-width: 100%; } .pp-codes { display: grid; gap: 8px; max-width: 560px; } ul.plain.pp-codes li { display: grid; grid-template-columns: minmax(0, 200px) 1fr 28px; align-items: center; gap: 12px; } .pp-cl { color: rgba(222, 228, 240, .85); font-size: 13px; } .pp-cbar { height: 6px; border-radius: 3px; background: rgba(186, 198, 220, .1); overflow: hidden; } .pp-cbar i { display: block; height: 100%; width: 0; background: linear-gradient(90deg, #f0b354, #f59e0b); border-radius: 3px; transition: width .8s cubic-bezier(.2,.8,.2,1); }
${/* The pilot page, private-equity calm (12 Dec): light figures, hairlines, platinum and ivory, no coloured badges. */""}
main:has(.pp-grid) h1 { font-weight: 300; letter-spacing: -0.02em; }
main:has(.pp-grid) .lede, main:has(.pp-grid) .sub { color: rgba(214, 222, 236, .62); font-weight: 400; }
.pp-claude, .pp-drip, .pp-saved, .pp-where { background: rgba(8, 14, 28, .72) !important; border: 1px solid rgba(186, 198, 220, .12) !important; border-radius: 12px !important; box-shadow: none !important; }
.pp-claude h2, .pp-drip h2, .pp-saved h2, .pp-where h2 { font-weight: 400 !important; font-size: 13px !important; letter-spacing: .14em; text-transform: uppercase; color: rgba(222, 228, 240, .78) !important; }
.pp-big { font-size: 12.5px; letter-spacing: .02em; } .pp-big b { font-size: 44px; font-weight: 200; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; color: #eef2f8; }
.pp-bar { height: 2px; border-radius: 0; background: rgba(186, 198, 220, .12); margin: 6px 0 14px; } .pp-bar > span { border-radius: 0; background: linear-gradient(90deg, #c8d3e6, #f3ede0); }
.pp-days { gap: 2px; height: 84px; } .pp-day .sch { border-radius: 0; background: rgba(186, 198, 220, .07); } .pp-day .rel { border-radius: 0; background: linear-gradient(180deg, #e9e3d3, #9fb3d1); opacity: .9; }
.pp-day.today .sch { outline: none; box-shadow: inset 0 0 0 1px rgba(243, 237, 224, .55); }
.pp-lg i.rel { background: #d8d2c2; }
.pp-tiles .tile { background: transparent !important; border: 0 !important; border-left: 1px solid rgba(186, 198, 220, .14) !important; border-radius: 0 !important; padding: 4px 18px !important; box-shadow: none !important; }
.pp-tiles .tile svg, .pp-tiles .tile .ico, .pp-tiles .tile i { display: none !important; }
.pp-tiles .tile b, .pp-tiles .tile strong, .pp-tiles .tile .v { font-weight: 200 !important; font-size: 34px !important; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; color: #eef2f8; }
.pp-tiles .tile h3, .pp-tiles .tile .k, .pp-tiles .tile span:first-child { font-weight: 400 !important; font-size: 10.5px !important; letter-spacing: .16em; text-transform: uppercase; color: rgba(214, 222, 236, .55); }
.pp-claude .note, .pp-drip .note { background: transparent !important; border: 0 !important; border-left: 1px solid rgba(240, 179, 84, .55) !important; border-radius: 0 !important; color: rgba(236, 226, 206, .85) !important; padding: 2px 0 2px 12px !important; font-weight: 400 !important; }
.pp-pace .btn, .pp-assume .btn, .pp-links .btn { font-weight: 400 !important; border-radius: 6px !important; background: transparent !important; border: 1px solid rgba(186, 198, 220, .22) !important; }
.pp-pace .btn[aria-pressed="true"], .pp-pace .btn.on { border-color: rgba(243, 237, 224, .6) !important; color: #f3ede0 !important; }
.pp-assume .pill.tmoney { background: transparent !important; border: 1px solid rgba(240, 179, 84, .4) !important; color: rgba(240, 200, 140, .9) !important; font-weight: 400 !important; }
.pp-where table th { font-weight: 400; letter-spacing: .14em; font-size: 10.5px; } .pp-where table td { font-variant-numeric: tabular-nums; }
.pp-tiles .tile .l { font-weight: 400 !important; font-size: 10.5px !important; letter-spacing: .16em; text-transform: uppercase; color: rgba(214, 222, 236, .55) !important; }
.pp-tiles .tile .l svg, .pp-tiles .tile .l .ic, .pp-tiles .tile .l > :first-child:not(:only-child) { display: none !important; }
.pp-tiles .tile .v { font-weight: 200 !important; font-size: 38px !important; color: #eef2f8 !important; }
.pp-tiles .tile .x { font-size: 12px; color: rgba(214, 222, 236, .5); }
.pp-claude .note-bad, .pp-claude .note-warn, .pp-claude .note-info, .pp-drip .note-bad, .pp-drip .note-info { background: transparent !important; border: 0 !important; border-left: 1px solid rgba(240, 179, 84, .55) !important; border-radius: 0 !important; color: rgba(236, 226, 206, .82) !important; padding: 2px 0 2px 12px !important; font-weight: 400 !important; }
.pp-pace { background: transparent !important; padding: 0 !important; gap: 6px !important; }
.pp-pace > * { font-weight: 400 !important; font-size: 12.5px !important; border: 1px solid rgba(186, 198, 220, .2) !important; border-radius: 6px !important; background: transparent !important; color: rgba(222, 228, 240, .7) !important; }
.pp-pace [aria-checked="true"], .pp-pace [aria-pressed="true"], .pp-pace .on, .pp-pace :checked + * { border-color: rgba(243, 237, 224, .6) !important; color: #f3ede0 !important; }
.pp-set code { background: transparent !important; border: 1px solid rgba(186, 198, 220, .14); border-radius: 4px; color: rgba(222, 228, 240, .75); }
.pp-where td:nth-child(1), .pp-where td:nth-child(3), .pp-where td:nth-child(4), .pp-where td:nth-child(6), .pp-where td:nth-child(2) { white-space: nowrap; }
.pp-where td { font-weight: 400 !important; font-size: 12.5px; } .pp-where td:nth-child(6) { font-weight: 300 !important; color: rgba(222, 228, 240, .7); }
.pp-where .pill.warn { background: transparent !important; border: 1px solid rgba(240, 179, 84, .35) !important; color: rgba(240, 200, 140, .85) !important; font-weight: 400 !important; font-size: 10.5px; letter-spacing: .06em; }
.pp-where .pill.warn svg { display: none; }
.pp-links .btn svg { opacity: .6; }
.pp-codes code { background: transparent !important; border: 1px solid rgba(186, 198, 220, .14); border-radius: 4px; color: rgba(222, 228, 240, .7); }
.pp-flowcard { padding: 18px 22px !important; background: rgba(8, 14, 28, .72) !important; border: 1px solid rgba(186, 198, 220, .12) !important; border-radius: 12px !important; box-shadow: none !important; margin-bottom: 16px; }
.pp-flowcard h2 { font-weight: 400 !important; font-size: 13px !important; letter-spacing: .14em; text-transform: uppercase; color: rgba(222, 228, 240, .78) !important; }
.pp-flow { width: 100%; height: auto; display: block; }
.pp-flow .pp-edge { stroke: rgba(186, 198, 220, .22); stroke-width: 1; fill: none; stroke-dasharray: 2 5; }
.pp-flow .pp-edge.held { stroke: rgba(240, 179, 84, .3); }
.pp-flow .pp-dot { fill: #f3ede0; filter: drop-shadow(0 0 4px rgba(243, 237, 224, .7)); }
.pp-flow .pp-node { fill: rgba(10, 18, 34, .9); stroke: rgba(200, 211, 230, .35); stroke-width: 1; }
.pp-flow .pp-node.key { stroke: rgba(243, 237, 224, .75); animation: ppbreath 3.2s ease-in-out infinite; }
.pp-flow .pp-core { fill: #c8d3e6; }
.pp-flow .pp-k { fill: rgba(214, 222, 236, .55); font: 400 10.5px Inter, system-ui, sans-serif; letter-spacing: .16em; }
.pp-flow .pp-k.held { fill: rgba(240, 200, 140, .75); }
.pp-flow .pp-v { fill: #eef2f8; font: 200 24px Inter, system-ui, sans-serif; font-variant-numeric: tabular-nums; }
.pp-flow .pp-s { fill: rgba(214, 222, 236, .45); font: 400 10.5px Inter, system-ui, sans-serif; }
@keyframes ppbreath { 50% { stroke-opacity: .35; } }
@media (prefers-reduced-motion: reduce) { .pp-flow .pp-node.key { animation: none; } }
${/* Onboarding progress and the menu card (12 Dec 2026): the same calm, hairlines and light weights. */""}
.ob-steps { list-style: none; margin: 14px 0 0; padding: 0; display: grid; }
.ob-steps li { display: grid; grid-template-columns: 2.2em minmax(0, 1fr) auto; gap: 4px 14px; align-items: baseline; padding: 12px 0; border-top: 1px solid var(--border); }
.ob-steps li:first-child { border-top: 0; }
.ob-n { font-weight: 200; font-size: 20px; color: var(--muted); }
.ob-b { display: grid; gap: 2px; } .ob-b b { font-weight: 400; } .ob-b .sub { font-weight: 300; }
.ob-st { font-size: 10.5px; letter-spacing: .16em; text-transform: uppercase; font-weight: 400; color: var(--muted); padding: 2px 8px; border: 1px solid var(--border); border-radius: 999px; white-space: nowrap; }
.ob-done .ob-st { border-color: color-mix(in srgb, var(--ok, #34d399) 55%, var(--border)); }
.ob-outside .ob-b b, .ob-outside .ob-n { color: var(--faint); }
.ob-next { border-color: color-mix(in srgb, var(--text, #f3ede0) 35%, var(--border)); } .ob-next h2 { margin-top: 0; }
.ob-next-step { display: flex; gap: 10px; align-items: baseline; font-size: 15px; } .ob-next-step b { font-weight: 500; }
.ob-b a { font-size: 12.5px; justify-self: start; } .pp-quota { border-color: color-mix(in srgb, var(--warn, #f59e0b) 55%, var(--border)); } .pp-quota h2 { margin-top: 0; }
.mp-row { display: flex; gap: 10px; align-items: center; font-weight: 400; margin: 10px 0 4px; }
nav.apptabs .ng[hidden], .btabs a[hidden] { display: none !important; }
`;
