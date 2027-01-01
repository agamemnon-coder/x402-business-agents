// What the portal may weigh, as it travels (gzip, level 9), in bytes. Held by test/portal-budget.test.ts, which says by
// how much a part is over; docs/portal-parts.md says what to do then. Measured 24 December 2026, with a tenth to spare.
export const PORTAL_BUDGET = {
  /** The page at /: its head, its first lines and the list of its files. */
  document: 24_900, // 25 Dec 2026, was 24,400: purchase orders, the stopped files and the server's sentences in Dutch are three more files in that list; the first script lost 8,000 bytes. Before, was 23,650: Agent passports and Call-backs load late too, their files are in that list; the first script lost 11,000 bytes. Before, was 23,500: Records loads late now, so its file is in that list; the first script lost 5,800 bytes
  /** The shell's script, the larger of the two languages: the frame, the sign-in, every signing and the stop. */
  shell: 224_900, // 1 Jan 2027, was 224,800: that an order was closed while a bill waited for it is a reason of its own. Before: 1 Jan 2027, was 224,300: "Ask for the key" in the search; the search finds "Connect your mailbox"; the month's end in the search window and the line on top. Before: 1 Jan 2027, last, was 223,500: what Home and the lists say of an invoice whose supplier was asked, of one that may be the same bill as another and of one that may be paid already, and the payment day in the search window. The rest of those three is in files of their own. Before: 1 Jan 2027, was 223,300: who makes the one passkey on an invoice signs with it at once, and is asked for no second one; and a bill that was closed as paid another way says where Purser may have paid it too, and to look at the bank before it is opened again. Before: 31 Dec 2026, last, was 223,200: a payment that did not go through is said to be that, and not to be unknown. Before: later that day, was 223,100: the key that the fraud lab needs, a choice in the list of keys. Before: 31 Dec 2026, was 222,800: Power Automate in the list of connections, in Dutch, and why a file from a flow is held. Before: 30 Dec 2026, was 222,700: the sentence that only the e-invoice beside a bill names an account. Before, was 222,200: what a person does with an honest bill that is held for its words all the same. Before: 30 Dec 2026, was 221,600: how many lines were not understood, a sender nobody could show, the way out said again where the short line stands alone, and a link that was replaced. Before: 29 Dec 2026, was 221,200: that page too; it saves every pilot a request before the first thing they see. Before: 28 Dec 2026, was 219,900: a new supplier is one short form and one button, on the payment's own card (./awxActUi.ts awxSupplier). Before, was 215,800: what makes the portal answer at once (./consoleFast.ts): a page's requests beside each other, its last answers drawn first, the press seen on the button. 2,000 bytes once, for one to three trips to the server less on every page. Before, was what was answered under a note, in the feedback window every page has (../noteAnswers.ts), and whether it was opened. Before, was 213,300: the stage and the paper of a pilot's first pages (./consoleStage.ts): Home shows them too and already loads four files, so they come first. Before, was 212,000: one sentence on top of each page that says what it is for (./consoleWhy.ts), and a note in the feedback window that is never lost.
  /** The shell's stylesheet. */
  look: 41_050, // 1 Jan 2027, later, was 40,900: a held invoice that was worked out has its sentence over everything else (../consoleCase.ts). Before: 1 Jan 2027, was 40,700: the month's end and the team. Before: 30 Dec 2026, was 40,650: a menu no label can move. Before: 29 Dec 2026, later, was 40,400: a phone with the browser's own bars in view (390x664, 360x560), where the button has to be in sight. Before, was 38,900: the first page of a pilot is small enough now to come with the shell, its own styles with it (../consoleWelcome.ts). Before: 28 Dec 2026, was 38,200: "I have seen enough" and the end report (../consoleReport.ts), and the marks of one's own invoice. Before, was 36,500: the welcome's paper and that of the pages after it, white with its own inks, on every size of screen; the film's, the tiles' and the pass card's rules went
  /** The files one screen loads when it is opened, together (the larger language). A new screen has `screen`. */
  screen: 12_000,
  screens: {
    // 27 December 2026, the pilot's own screens (the owner: a tour after the film, the first steps by name, a page to say what is
    // wrong, more to try in the Sandbox): they share one file with the pilot's card and its words, which each of them counts whole.
    // None of it is in the first script, which became smaller the same day. airwallexView: no sandbox company opens it.
    // 28 December 2026: "I have seen enough" stands on three pilot screens, so the words of the pilot's own place are a small file they
    // share (2,000 bytes); an invoice of one's own is a file of its own (ownView, ../consoleOwn.ts), which the first steps fetch for
    // their last one; and Purser at work (liveView, ../consoleLive.ts) is one, fetched before somebody presses.
    // 29 December 2026: it shows the invoice's own PDF now, drawn in the PDF frame, with each value marked where it stands (practiceDoc; was 13,000).
    // The same day: its list ticks what was done anywhere in the pilot (24 bytes over 15,100).
    // 1 January 2027: the rule by which invoices are paid by themselves, with its form (../selfPayView.ts; was 12,000, as any screen).
    // The same day (was 12,250): where no mail domain of the company's own is known, the field that names it.
    securitySettingsView: 12_500,
    sandboxView: 15_150, liveView: 14_650, airwallexView: 13_500,
    // 29 December 2026: an invoice for who has none at hand, made in the page as a small PDF with today's date (../consoleOwn.ts
    // ownSample, 3,300 bytes), and the paper at the end that keeps the name one's own invoice has (was 12,000, as any screen).
    // The same day (was 14,800): the tick with which an owner hands in the invoice itself, what it says happens to it, and the way
    // to take it back (../ownReadConsent.ts), all on the screen where it is decided.
    // 29 December 2026, later: the names a test stands in for are a word and a number, so two tests are never taken for one another (131 bytes over 18,700).
    // And last: the tick under what was found on a small phone, a scan that says Purser can read it too, and the words for a device without Face ID (was 18,900).
    ownView: 19_400,
    agentsView: 32_500, booksView: 23_000,
    // 30 December 2026 (was 21,500): each connection says whether it ever ran for real, how many things one does and our advice;
    // and a connection that ends by not being used, or that its provider has not confirmed ended, says so with what to do.
    // Later that day (was 21,800): the bills that were in a file for Xero, with its day and the button to send them after all,
    // and the credit notes, which go in that file.
    connectionsView: 23_700,
    // 25 December 2026, after the joins: Home was 48,000 and is 89 bytes over it. Settings (was 29,000) lists the laptops
    // now, and a person whose passkey goes sees which of their keys still work.
    // 29 December 2026: Home says to a pilot with nothing in it what to start with, and lays its agents beside what happened: 210 bytes.
    // 1 January 2027 (was 30,300): the card "Connect your mailbox", with the steps for three mailboxes in two languages (../mailboxCard.ts).
    // And the words of the log for how a question for a key ended.
    overviewView: 50_500, settingsView: 32_900,
    pilotView: 29_000, invoicesView: 15_000,
    // 25 December 2026: the first script was 11,700 bytes over with a company's own bills in it. What only a few screens use
    // now loads with them (SHELL_COSTS in ./split.ts, and tables of words cut in two: ./someWords.ts): it lost 13,500 bytes, and these
    // screens and invoiceView carry some of that themselves.
    exitView: 14_800, closingView: 17_900,
    // 25 December 2026: the agreements with Purser's own providers and whom to call when a company's data may have leaked.
    // 27 December 2026: the alarms of the last day, so the operator sees why security is not ok.
    // The same day: the globe behind its log-in card (12,000), at the owner's word; only the platform's owner opens this page.
    // And the pilots' notes by pilot, kind and page (was 36,000).
    // 28 Dec 2026: the pilot requests came in here from the site's own inbox (./consolePilotAsks.ts); only the operator loads it.
    // The same day (was 46,600): an answer under each note, with what became of its mail (../noteAnswers.ts).
    platformView: 48_100,
    // 24 December 2026, the real size and 3 percent, each for something the page shows that it did not before:
    // the thread of an invoice with its drawing (PurserThread, 6 KB) and why it was paid; the thread also on Suppliers and a supplier.
    // 25 December 2026: a bill's call to its supplier and the booked lines' own codes.
    // 30 December 2026 (was 62,400): the question about a credit note, a booked bill as a UBL file, and what became of a note that holds a bill.
    // overviewView: 1 Jan 2027, was 48,900: one closed line for the questions to suppliers, one for what may be paid already, and the way to the payment day.
    // The same day, 49,900 (was 49,500): what came in last night, and the month that can be closed (../consoleMonthEnd.ts NIGHT_WORDS).
    // And "This was not Anna" on Home, for whoever asked for a key until they saw it, with the question itself for whoever is asked: 50,150 (50,102 bytes).
    // overviewView, the same day, was 50,300: the words of what was worked out travel with Home, and a wrong link can be taken back (50,434).
    // overviewView and invoiceView, the same day, were 49,900 and 65,150: how many were worked out, and the place of that on the invoice. The rest is
    // a file of its own (caseView, ../consoleCase.ts), which only such an invoice loads.
    // invoiceView: 1 Jan 2027, after the join, was 65,150: the month's end and the company's own bank say theirs of an invoice too (65,187 bytes). Before, was 64,950: three of those sentences say what to do. Before, was 64,100: who paid an invoice that nobody pressed Pay for, or why it waits, in one sentence (../selfPayView.ts). Before: 1 Jan 2027, was 63,000: where the question to its supplier and who said what stand, and that it may be the same bill as another one. Before: 30 Dec 2026, was 62,900: a paper that may be a statement of account carries the way to its comparison.
    invoiceView: 65_700, suppliersView: 17_000, payeeView: 16_000,
    // The security events and the list of what was done about them; since 25 December the data-breach desk's line.
    securityView: 21_900,
    // 25 December 2026: the record of data breaches with its 72-hour clock, and who gets the company's data; since the same
    // day the access review says who may do what and has each person's own buttons, so a finding is acted on where it is read.
    // Who can see the company's data, the monthly summary and one's own data are on the same page (was 15,400).
    recordsView: 17_000,
    // The film of the opening (its own file: it is not in the first script).
    // 28 December 2026: three screens and one invoice in the page's own elements; the drawing with WebGL went (was 24,500).
    openingView: 9_500,
    // 1 January 2027, was the 12,000 of every page: what an earlier ledger counted twice, and the months a bill moved between, in two languages.
    monthEndView: 12_500,
  } as Readonly<Record<string, number>>,
  /** Requests for the portal's own files on a first visit, up to the first screen standing: the page, the look, the shell, its files. */
  requests: 7,
  /** The same on a Dutch page: the server's sentences in Dutch are a file beside the shell since 25 December 2026, 9,000 bytes out of the first script. */
  requestsInDutch: 8,
  /** Files any one screen may need, so that opening it is one round trip and few answers. */
  filesPerScreen: 4,
} as const;
