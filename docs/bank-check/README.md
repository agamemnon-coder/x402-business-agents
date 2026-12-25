# The bank's own check

An example, with test money. No bank runs this today.

When a company pays from its own bank, Purser writes one payment file after a person signed the payment with a passkey
([the guide](../integrations/bank-file.md)). This check shows what a bank could do with that file: look at the signature
itself, and say PAY or REFUSE without asking Purser.

Changed after signing: refused.

## Try it

On [purseragent.com/bank-check](https://purseragent.com/bank-check), in your browser: nothing is uploaded. Or on your own
computer, in a copy of this repository, without a network:

```sh
npm run bank-check -- docs/bank-check/payment.xml docs/bank-check/proof.json docs/bank-check/card.json --now 2026-12-02T10:10:00.000Z
```

`--now` sets the bank's clock (without it, your computer's). `--seen ids.txt` keeps the payments taken before, so the same
payment is refused the second time. The command ends with 0 for PAY, 1 for REFUSE and 2 when it cannot read a file.

## What the bank holds

| File | What it is |
|---|---|
| [payment.xml](payment.xml) | The payment: one SEPA credit transfer in euros, ISO 20022 `pain.001.001.09`, as Purser writes it |
| [proof.json](proof.json) | The terms the person read, their SHA-256, and the passkey signature over it |
| [card.json](card.json) | The bank's own signature card: the company's account, the keys that may sign and whose they are, the site they sign on, and how many people it takes above which amount |
| [proof-other-signer.json](proof-other-signer.json) | The same terms, signed with a key the bank never got |
| [invoice.txt](invoice.txt) | The sample invoice that was paid. The signed terms name it by its SHA-256. The bank does not need it, and the check does not read it |

The bank gets the card once, from the company, before any payment. A key inside a proof is never used.

## What it refuses

- An amount, a name, an IBAN, a bank, a day, an account to pay from or a message that is not what was signed.
- A key that is not on the card, a signature over other terms, on another site, or without Face ID, a fingerprint or a PIN.
- A rejection used as an approval.
- One person where the card asks for two. Two keys of one person count as one person.
- A signature that has expired, and a payment the bank took before.
- A file with two payments, with a field a plain payment does not have, with an entity or a comment, or over 256 KB.

The code is [src/bankcheck/check.ts](../../src/bankcheck/check.ts), and each refusal has a test in
[test/bank-check.test.ts](../../test/bank-check.test.ts).

## What it does not do

- It cannot see what was on the screen. If someone shows you false words and you sign them, the check says PAY.
- Banks already have something like it. With EBICS, used in Germany, France, Austria and Switzerland, a bank holds a
  company's public signature keys, sent to it in advance, and can wait for a second signature. The difference here: a
  passkey on a phone signs words a person can read, and the proof travels beside the file.
- A signature in this example is good for 20 minutes, because that is how long Purser waits before it writes the file. A
  bank reads a file later than that. For real use the signed terms would need a second, later date for the bank.
- Purser does not hand out this proof yet. It holds the IBAN as a SHA-256 without a salt, and an IBAN can be guessed back
  from that.
- The time in the file's header is not signed, so the check does not use it.

Never upload this example to a real bank. The accounts are published test numbers. `npm run bank-check:sample` makes the
example again, with a new key.
