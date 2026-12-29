# The questions behind /faq

Where the questions of [purseragent.com/faq](https://purseragent.com/faq) come from (24 December 2026). The answers are in one file,
[`src/lib/faq.ts`](../../src/lib/faq.ts), which the page, the portal's "?" and Ask Purser all read; each rests on a line
in our code, a record or a published text ([`test/fixtures/faq-proof.ts`](../../test/fixtures/faq-proof.ts), held by [`test/faq.test.ts`](../../test/faq.test.ts)).

## How they were found

1. **Six readers, each an AI agent playing one person** (a CFO, a bookkeeper, an owner of 20 people, an IT person, a
   privacy officer, a bank employee), read our site and wrote what they still did not know: 131 questions, each with how
   surely it would stop them (5: they leave). These are not interviews with customers. We have none yet.
2. **Public pages** where people ask the same things in their own words, read for subjects only. Nothing was copied.
3. The 131 were merged into the 39 on the page, the ones that stop somebody first. Later ones were added when a reader still
   missed them; on 25 December 2026: whether Purser itself can take money from an account.
4. **Three rounds of six new readers** got only the page and 20 questions a round. What they got wrong, could not find or
   did not believe was rewritten after each round.

## The public pages

- A forum of Dutch entrepreneurs, on giving a bookkeeper access to the bank: <https://www.higherlevel.nl/forums/topic/53800-toegang-tot-bank-geven-boekhouder/>,
  and on a bookkeeper who hardly checks the bank lines: <https://www.higherlevel.nl/forums/topic/75959-boekhouder-controleert-slecht-of-nauwelijks-de-zakelijke-afschriften-logisch/>
- KVK on invoice fraud: <https://www.kvk.nl/en/secure-business/check-your-bill-do-not-fall-for-invoice-fraud/>, and on fraud by a
  false e-mail from the boss: <https://www.kvk.nl/en/secure-business/protect-yourself-against-bec-fraud/>
- The Dutch Payments Association on getting a wrong payment back: <https://www.betaalvereniging.nl/en/knowledge-base/account-to-account-payments/recovery-transactions/>
- Rabobank on a wrong business payment: <https://www.rabobank.nl/bedrijven/service/betalen-en-ontvangen/verkeerde-zakelijke-betaling-terughalen>
- The complaints institute Kifid, ruling 2018-599: <https://www.kifid.nl/wp-content/uploads/2018/10/Uitspraak-2018-599-Bindend.pdf>
- DNB, the supervisor, on payment services and licences: <https://www.dnb.nl/voor-de-sector/open-boek-toezicht/sectoren/betaalinstellingen/vergunningaanvraag-betaaldiensten-overzichtspagina>
- A comparable product's own questions: <https://www.pleo.io/en/faq>. Reviews and help pages of four others were read too.

## What the three rounds changed

| What readers stumbled on | What the page says now |
| --- | --- |
| "Above 10,000 euros in total": total of what? | The amount one signature covers; and who the second signer is |
| "Small bills go out alone": small, and which limit? | The limit is an amount per invoice, for suppliers you approved |
| "100 of your own invoices" beside "send us no personal data" | The processing agreement is signed together with the pilot agreement. Since 29 December 2026 an owner can hand in an invoice before that, with a tick |
| Nobody found that one CFO alone cannot add a supplier | It says so |
| "By itself", "as long as our page is honest", "always" | Plain words |

Still doubted after the third round, because it is true and unpleasant: one person holds the keys; nobody outside has
tested Purser; there is no price and no date for real money. Those need a change in the business, not in a sentence.

## The 131 questions, by who asked

The number is how surely the question would stop that person.

### CFO: 22

- (5) If Purser pays the wrong account or the wrong amount and the money is gone, who pays me back?
- (5) When can I pay real suppliers with it, and what exactly has to happen first?
- (5) What does it cost after the free 30 days at 900 invoices a month, including what each payment and currency conversion costs?
- (5) Who is behind this, how many people, and what happens to my payments and books if that one person is ill or stops?
- (5) Do I have to move my money to Airwallex, or can I keep my own bank and pay all four currencies from it?
- (5) Who in my team can add a supplier or change a bank account, and can the same person who enters it also get it paid?
- (4) Can I sign a payment run of 80 invoices in one go, or do I do Face ID 80 times?
- (4) Small payments go out with no human: is there a daily or per-supplier total that stops twenty invoices of 499 euro from one fake supplier?
- (4) I am on holiday or in hospital and payroll-critical suppliers are due: who signs?
- (4) My phone is stolen on a Friday: how fast can I block it and be signing again?
- (4) Will my external auditor accept these controls in spring without any SOC 2, ISAE 3402 or outside test?
- (4) Has anyone independent tried to break it, or is it only you marking your own homework?
- (4) How often does it read an invoice wrong on real messy ones: scans, foreign languages, credit notes, several bank accounts?
- (4) Does it match invoices to purchase orders and goods received, and handle credit notes, part payments and disputed invoices?
- (4) Does it really work with our bookkeeping, both ways, with our supplier list and open items, or do we type things twice?
- (4) When I approve on the phone, do I see the invoice and whether the account changed, or only an amount that Purser's own server tells me?
- (4) How can you promise never twice when the same bill comes back with another number, as a scan, a reminder or a statement, or my clerk also pays it at the bank?
- (3) Can I really run it for my company without running software on somebody's own computer and registering apps myself?
- (3) Can the 30-day pilot tell me anything at my size, with 100 invoices, capped amounts and no real IBANs?
- (3) Where exactly do my invoices and supplier bank details go, and would my lawyer sign the data agreement as it stands?
- (3) Who else uses it that I can phone?
- (2) If I leave, do I get books and invoices out in a form my auditor and bookkeeper can use for seven years?

### Bookkeeper: 23

- (5) Can my client use this for a single real euro? If not, what am I supposed to sell him, and when does real money start?
- (5) Does it work with SnelStart at all?
- (5) Does Exact Online really work, live, with VAT codes, ledger accounts, cost centres and the PDF attached, or am I importing a CSV myself every week for every client?
- (5) How does it handle Dutch VAT: 21, 9, 0, exempt, reverse charge (verlegd), EU purchases, imports, private use and non-deductible VAT?
- (5) Is the invoice booked when it arrives, or only when it is paid? What about bills that are held, rejected or not yet paid at quarter end?
- (5) Can I run my 60 clients from one login, each kept apart, with me preparing and the client only signing?
- (5) What happens with invoices that are already collected by direct debit, paid by card or iDEAL, or paid by hand in the bank app?
- (5) My client banks at ING or Rabobank. Do I have to move his money to Airwallex, or can he upload one batch file with all this week's payments?
- (5) If Purser pays the wrong account or the wrong amount, or books it wrong, who pays for it, and does my own professional liability insurance cover me for recommending it?
- (4) Who is behind this? If it is one person, what happens to my clients' books and payments when that person is ill or stops?
- (4) It is all 'run Purser on your own computer' and keys for Moneybird, Exact and the bank file. Who installs and maintains that for a bakery with three staff?
- (4) Does it chase missing invoices: match bank lines without a document and remind the supplier or the client?
- (4) Can clients just mail or photograph invoices and receipts to it, and does that replace Basecone, Dext or the scan in Exact and Moneybird?
- (4) Will it catch the same bill coming back as a reminder, a scan with a slightly different number, a credit note or a statement, before paying it under the limit on its own?
- (4) Does the betalingskenmerk or invoice reference go along with the payment, and what about G-rekening splits for subcontractors and Belastingdienst payments?
- (4) A supplier I have never paid sends a first invoice with a fraudster's IBAN. What checks the account belongs to that company, or is it just the owner clicking yes on his phone?
- (4) The owner is on holiday or loses his phone on Friday and salaries of suppliers are due. Who else can sign, and how does he get back in?
- (4) Can I fix a wrong coding or VAT code before and after it has gone to the books, and will Purser and the ledger then still agree?
- (4) What does it cost after the 30 days, per client company, and is there an office price?
- (4) If a client stops or the pilot just runs out, do I still have the invoices and audit trail for the seven years the Belastingdienst requires?
- (4) Has anyone independent tested this, and has anyone actually used it for a real creditors run?
- (3) Is the app itself in Dutch, including the screen the client signs on and the error messages, and can my client call somebody in Dutch?
- (3) The invoices go to an AI in the US. May I put my clients' invoices in it under my own engagement terms, and who is processor and sub-processor between me, the client and Purser?

### Owner: 21

- (5) Can I use this with my own ordinary bank to pay my real bills this Sunday, or is it all pretend money?
- (5) Do I have to open an account with Airwallex and move my money there, or can I stay with my bank?
- (5) What will it cost me per month once the free month is over?
- (5) If it pays a crook or pays the wrong amount, do I get my money back, and from whom?
- (5) A crook sends a fake invoice from a 'new' supplier, or says our supplier changed account. What exactly makes sure I don't just tap Face ID and pay him on a tired Sunday?
- (5) Who is actually behind this? Is it one person, and what happens to my payments if they are ill or give up?
- (4) Small invoices get paid without me: what stops a crook sending me lots of fake ones for just under 500 euro?
- (4) Is there any other company like mine using it with real money that I can ring?
- (4) Has anyone independent checked that this is safe, or did you only test yourself?
- (4) What do I actually do on Sunday evening, step by step, and is it quicker than my bank app?
- (4) How do my invoices get in: can I forward the email or snap a photo of a paper one with my phone?
- (4) If my phone is stolen, broken or replaced, can I still pay, and can the thief?
- (4) If someone gets into my email or login, can he change the limit or a supplier's account and help himself?
- (4) Do you hold my money at any moment, and are you allowed by the Dutch bank watchdog to move it?
- (4) When something goes wrong on Sunday night, who can I phone?
- (3) Can I pay a whole batch at once, or do I have to Face ID every single bill over the limit?
- (3) Do my bookkeeper and my bank records still line up, and does it work with my accounting package for real?
- (3) Does it get the VAT and amounts right, or do I have to check everything it read anyway?
- (3) Who sees my invoices and supplier bank details, and do they go to America?
- (2) If I stop, do I simply stop, with nothing billed and my records in my hands?
- (2) Can you tell me in five plain lines, in Dutch, what it does for me and what it cannot do yet?

### IT: 22

- (5) Someone leaves on Friday. When I disable them in Entra ID, do they lose Purser too, including their passkey, live sessions, API keys and AI connector tokens, or do I have to remember to do it by hand in Purser?
- (5) Is there single sign-on and provisioning with Microsoft 365, and can my Conditional Access and MFA rules apply? Or is this one more separate set of accounts?
- (5) Who is the company behind this: legal name, address, how many people, and what happens to our approvals and books if that one person is ill, gone or gives up?
- (5) If something is wrong on a Saturday night (a stolen phone, a strange approval), what phone number do I call and who answers within an hour?
- (5) Has anyone outside the maker tested or audited this, and if not, when will it happen and by whom?
- (5) The CFO's phone is lost or stolen at the airport. What exactly do I do in the first ten minutes to kill that passkey, and how does the CFO get back in if there is only one owner?
- (5) Can an owner or admin account add a new approver, raise the limit or change a supplier's bank account on their own? What needs a second human, and who is told?
- (5) If Purser connects to our Microsoft 365 mail or OneDrive to fetch invoices, which Graph permissions does it ask for, and can I limit it to one shared mailbox or folder?
- (5) When can we use this with real money, and can we even use it if we do not bank with Airwallex?
- (5) Are there actually contracts with Cloudflare, Anthropic and the others, and a legal basis for sending our invoices to the US, before we upload anything real?
- (4) Is the CFO's passkey allowed to be one synced in iCloud or Google on a personal account, and can I require a company-managed device or a hardware key?
- (4) Who on your side can see, change or export our books, approvers or limits with the platform admin token, and would we see it in a log?
- (4) Several connections say 'you run Purser on your own computer'. Which computer, who patches it, where do its keys sit, and is this a server I now have to own?
- (4) Staff can hook Claude, ChatGPT or Cursor to Purser with a token. Can I turn that off for the company, see who made tokens, and revoke them all?
- (4) The sign-up terms say you give no uptime promise and liability is nil during a free pilot. What changes when we pay, and what does it cost?
- (4) Are backups of our books actually made and has a restore ever been done? How much would we lose and how long would we be down?
- (4) If an invoice is below the limit and passes the checks, it is paid with nobody looking. How do I stop a fake supplier that somebody added, or many small fake invoices?
- (3) Can I get the sign-ins, admin changes and approvals into our own logging, and get an alert in Teams when someone adds a user, key or passkey?
- (3) How do I check that the e-mail forwarding route cannot be fed fake invoices by anyone who learns the address, and does it need a mail rule that forwards our finance mail outside the company?
- (3) Where is the one-page answer for me: what accounts, permissions, mail rules, devices and firewall entries the pilot needs from IT?
- (2) Do approvers need an iPhone with Face ID, or does Windows Hello, Android or a security key work on our managed laptops?
- (2) When we leave, do the approvals and audit trail come out in a form we can still read and verify without you, and will you confirm deletion, including copies at the providers?

### Privacy officer: 22

- (5) Our invoices can name clients and the care they got. That is health data. May we put those in Purser at all, and if not, how are they stopped or removed before anything reads them?
- (5) Is there a processor agreement I can sign today, with the processor's legal name, legal form, address and KvK number filled in, and checked by a lawyer?
- (5) Do you have signed processor agreements with Anthropic, Cloudflare, Airwallex and the rest before our data reaches them, and by what date?
- (5) Which is true about transfers to the US: nothing is in place, or SCCs and the Data Privacy Framework already apply?
- (4) Can the whole reading of invoices stay in the EU, for example Claude in an EU region or a provider under EU law?
- (4) If I switch Claude off, can I set that for the whole company from day one, can a colleague switch it back on, and what stops working?
- (4) Is there a finished DPIA I can actually use, in Dutch or at least readable on the site, that covers health data, and do you say a DPIA is required?
- (4) Where is the transfer impact assessment for the US, finished and reviewed by someone qualified?
- (4) Where and by whom is Airwallex processing our suppliers' names and bank accounts, when it is used for every company?
- (4) You say our own invoices are refused until every service that touches them has a transfer basis. Most have none, so can we run a pilot with our own invoices at all?
- (4) What stops someone in our finance team from uploading real invoices to the free trial without any processor agreement, and are we then told or protected?
- (4) Who exactly can open our invoices on your side, can I see every time they did, and are the documents encrypted so that one person with the admin token cannot read them?
- (4) Who notices and reports a breach when your single owner is asleep, ill or on holiday, and what happens to our data if they stop altogether?
- (4) Has anyone independent tested your security, and is there ISO 27001 or NEN 7510, or a date for it?
- (4) A client or freelancer named on an invoice asks to see, correct or delete their data. How do I find them inside the PDFs and remove only them?
- (4) If one wrong document with a diagnosis gets in, can I delete that single document now, from the database, the AI provider and the backups?
- (3) When does the off-site backup copy get deleted?
- (3) Can Anthropic staff read an invoice its safety filter flags, and can we get zero data retention before we start?
- (3) Do approval messages by e-mail, WhatsApp or chat show the payee's name, and can I block those channels for the whole company?
- (3) Does any other AI, such as Cloudflare Workers AI or a Claude or ChatGPT that a colleague connects over MCP, get to see our invoice data?
- (3) If something goes wrong with our data, who pays the fine and the damage, given that pilot liability is excluded and you are a one-person firm?
- (2) Is there one Dutch page I can give my board that says plainly: do not use with client data, or safe to use under these conditions?

### Bank employee: 21

- (5) Who exactly am I contracting with? What is the company's legal name, KvK number, address and the person behind it?
- (5) You send payment orders from my account through Airwallex's connection. Why is that not payment initiation under PSD2, and has DNB or a lawyer confirmed you need no licence?
- (5) If your server, your admin account or your code is compromised, can money leave my account without my Face ID, given that the bank never checks that signature itself?
- (5) If a wrong or fraudulent payment goes out because of your bug or a hack on your side, who pays me back, and up to what amount?
- (5) Do you check every payee against EU and Dutch sanctions lists before paying, and what happens on a hit?
- (5) A payment has gone to a fraudster. Can it be stopped or recalled, who starts the recall, how fast, and who can I phone at night?
- (5) How does a company use this with a real Dutch business account at ING, Rabobank, ABN AMRO or us today?
- (4) Is the Face ID in Purser the strong customer authentication for the payment, or does it replace none of what my bank or Airwallex requires?
- (4) Below my limit money goes out with no authentication at all. Under whose authority is that, and what stops someone draining us with many small invoices over days?
- (4) Do you check the payee name against the IBAN (Verification of Payee) before paying, including on the very first payment to a new supplier?
- (4) When real money starts, whose Airwallex account is it, who holds the keys, and has Airwallex approved your app to connect to customers?
- (4) Can the person who sets up suppliers, limits or API keys also approve? Can four eyes be forced for large payments with two real people?
- (4) The approving passkey sits in iCloud or Google and syncs. What if the CFO's phone passcode or cloud account is stolen, and how do I shut that passkey off at once?
- (4) On the signing screen, can I be sure what I see is what I sign, if the web page itself has been tampered with?
- (4) Has anyone independent tested this, and will you have a pentest or audit before any real euro moves?
- (4) If your one maintainer is ill or gone, or your service is down on salary or supplier day, how do we pay and get our records?
- (4) Has a single real payment ever gone through this, and what exactly has to happen, by when, before one can?
- (3) Bank details, invoices and AI reading go to US companies, and nothing has been checked by a lawyer. Is the processing agreement something we can actually sign?
- (3) Do you do any transaction monitoring or unusual-payment reporting, or is that entirely left to the bank and Airwallex?
- (3) When a payment fails, is returned or sits in an unclear state, how do I find out and who puts it right without paying twice?
- (2) Can I hand a court or our claims team proof of who approved what, and does it show it was really that person?

**After the trace (24 December).** Two readers traced the answers to the code and a third tried to refute them; 21 answers
were made more exact. Two fresh readers then answered 20 questions from only those answers, one in English and one in
Dutch: every sum was right and neither found a fact that the text got wrong. What they had to read twice was rewritten,
and two more readers read those rewrites: every answer right, no contradiction, a few sentences made plainer after that. The first two still doubt that our screens "never" show what is in an invoice.
