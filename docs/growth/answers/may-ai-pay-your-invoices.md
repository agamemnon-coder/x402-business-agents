---
slug: may-ai-pay-your-invoices
lang: en
published: 2026-12-24
updated: 2026-12-24
description: AI can read invoices and prepare payments. A person should say yes to the exact amount and account. Six steps, what the EU rules ask, and the proof to keep.
---

# May AI pay your invoices? Who says yes, and the proof

**Short answer:** let AI read the invoice and prepare the payment. Let fixed rules check it. Let a named person say yes to
the exact amount and bank account, at the start for every payment. Keep a record of all three.

## Six steps that work with any software

1. **Split the work.** AI may read and prepare. It may not add a supplier, change a bank account or raise a limit.
2. **Check with fixed rules.** Is the invoice new? Is the supplier known? Is the account the same as last time?
3. **Call about every new or changed account.** Use a number you already had, not the one on the invoice. The FBI advises a
   second channel to check such changes ([FBI, 11 September 2024](https://www.ic3.gov/PSA/2024/PSA240911)). The steps are in
   [a supplier has a new bank account](supplier-new-bank-account.md).
4. **Take the bank's name check seriously.** If you go on after "no match", the money still goes to that account
   ([Banco de España, 7 October 2025](https://clientebancario.bde.es/pcb/en/blog/nuevo-servicio-gratuito-de-verificacion-del-beneficiario-a-partir-del-9-de-octubre-de-2025-.html)).
   For a file with many payments the check is optional for companies: ask your bank if yours is on.
5. **Set a limit in writing.** Start at zero: a person approves everything. Raise it only for known suppliers. Set a limit
   per day too, or many small payments can slip through.
6. **Say yes to the exact payment.** The person sees the supplier, the amount, the account and the invoice number. If one of
   these changes, the yes is no longer valid.

## The proof to keep

One question, a year later: who approved what, and when? Keep these together for each payment:

- the original invoice, as it came in
- what the AI read and proposed, and the result of each check
- who called the supplier, when, and on which number
- the name of the approver, the time, and the exact terms approved
- the bank's confirmation
- for a payment under the limit: the rule used, and who set it

Store it where the approver cannot change it. Once a quarter, pick five payments and try to rebuild the story. In the
Netherlands you must keep business records for at least 7 years
([Netherlands Enterprise Agency](https://business.gov.nl/regulations/keeping-business-records/), read on 24 December 2026).

## What the law asks, in short

In the EU a payment counts as authorised only if the payer consented, in the form agreed with the bank or payment company
([PSD2, Article 64](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32015L2366), read on 24 December 2026).
When your company pays, your company is the payer. The directive does not mention artificial intelligence. Each EU country
puts it into its own law, so your national law counts.

Two more rules of the same directive limit software that pays alone:

- **Your bank checks who you are.** When you start a payment online, the bank must normally ask for strong authentication, for
  example an app and a code, tied to that amount and that payee (Article 97).
- **The provider may need a licence.** This is about a company that starts payments for you from your account at a bank
  (Article 4, point 15, and Article 11). Ask your provider how it stands.

Ask your bank three things, and get the answers in writing. May software start payments from our account? What counts as our
consent? When must a person log in or confirm?

This is general information, not legal advice.

## What goes wrong

- **A changed bank account.** In 2025 the FBI received 24,768 complaints about business e-mail fraud as a whole, with about
  3.05 billion dollars in reported losses
  ([FBI, report for 2025](https://www.ic3.gov/AnnualReport/Reports/2025_IC3Report.pdf), read on 24 December 2026).
- **Hidden text in an invoice.** An AI model can take text in a document for an order. The UK's cyber security centre says
  this may never be fully fixed, and advises fixed safeguards outside the model
  ([NCSC, 8 December 2025](https://www.ncsc.gov.uk/blog-post/prompt-injection-is-not-sql-injection)).
- **A plain mistake.** A misread amount, or the same invoice twice.
- **A yes without looking.** Someone approves a list and sees only the total.

## Can AI approve a payment?

Do not let it. A model can be misled by the invoice it reads. Let it propose. A person decides, or, below your limit, a fixed
rule that a person has set. People stay accountable for the choice to use an AI agent and the access it gets
([NCSC, 15 May 2026](https://www.ncsc.gov.uk/blogs/thinking-carefully-before-adopting-agentic-ai); UK security advice, not a
rule about who pays).

A "yes" by e-mail is weak proof: a mailbox can be taken over, and the message may leave out the account number.

## What Purser does

- Purser's agents read supplier invoices and propose the payments; code checks each proposal
  ([the checks](../../../src/ap/checkerCore.ts)).
- Above your limit nothing is paid until the CFO signs the exact terms with a passkey, such as Face ID
  ([the approval](../../../src/policy/approvals.ts)). If one cent changes after that, the payment is refused
  ([the check before paying](../../../src/policy/signedApproval.ts)).
- Below the limit an agent pays by itself, only when every check passes ([the limits](../../../src/policy/companyDefaults.ts)).
- Each decision stands in a log with a chain of fingerprints, so a changed line shows
  ([what Purser guarantees, with the tests](../../assurance.md)).

Purser holds no licence as a payment service ([how we read the rule](../../compliance/psd2-sca.md)). Whether Purser needs one
before real money moves is still for a lawyer to say.

How the steps work in code is in [how AI agents pay supplier invoices safely](ai-agents-pay-supplier-invoices-safely.md).

Test money only: Purser has no customers yet ([business model](../../business/model.md)), and no outside firm has tested it.
