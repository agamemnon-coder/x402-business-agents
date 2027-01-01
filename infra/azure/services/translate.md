# An invoice in your own language

An invoice comes in Finnish, Polish or Greek, and whoever has to sign for it reads Dutch. With this part they press one button, **Read it in Dutch**, and the
invoice stands beside itself: what it says on the left, the same in Dutch or English on the right, and in the middle the figures, once. It is on the invoice's own page in
the portal, and in the tab in Teams under the paper.

**State on 31 December 2026: written and tested against stand-ins, never run on Azure. It is off, and it cannot be switched on yet** ([what stands in the way](#what-stands-in-the-way)). Test
money only, as the whole sandbox. The live product on Cloudflare has no way to it.

## What it does for a customer

- **It is for reading, and for nothing else.** Every check, amount, account and signature uses the invoice as it came. No code of the checks or the payments reads a word of the translation (`test/azure-translate.test.ts`), and the sheet says so at its foot.
- **The figures are the paper's own.** Amounts, dates and numbers at the end of a line are not sent and not translated: they stand in the middle, between both languages. A figure inside a sentence goes along, and is
  compared when it comes back: its value, its place among the others, and the per cent or currency beside it. "11,5 %" is not "115 %", and "30 days, or 10 with 2 %" is not "10 days, or 30 with 2 %". Does one differ, is one missing or one too many, then that sentence is not shown: the original stands there, and the sheet says why.
- **Hidden words are named as hidden.** What the file holds and the paper does not show stands at the top, on ink, with the page. An order to software is called that, and so is a line about another account, with what to do; those stand first. Purser's own screens look at the
  original, before an account is taken out of it, and at the translation: they know more Dutch than Finnish. A line they warn about is never taken for a name or an address. That is for the person who reads. It does not hold an invoice; the checks do that by themselves.
- **Of an account the last four characters**, on the sheet and in what is sent: an IBAN, 12 figures and more in one piece or in the groups accounts are written in, and six and more on a line that says it is about an account, whatever dash or comma stands with it. Invoice numbers, days, years and amounts stay as they are; an amount is a number with decimals or in groups of three. One table in `test/azure-translate.test.ts` holds what is cut and what stays. Names and addresses that stand alone stay as they are.
- **Asked once.** The answer is kept beside the document, sealed, for that company alone; a second person, or the same one a year later, costs nothing. Does the translator fall away halfway, then what it answered is kept, and only the rest is asked the next time. It goes with the document, and with the company.
- **Not offered** for an invoice that is in the reader's language already. That is told by the server itself, from its commonest words.

| Piece | |
|---|---|
| `translate.bicep` | The resource, without keys, and the one role on it for the server |
| `cloud/node-host/azure/translate.ts` | Asks, counts, keeps, and the two routes |
| `cloud/node-host/azure/translateMask.ts` | What is cut out of a line before it goes anywhere, and what stays |
| `cloud/node-host/azure/translateText.ts` | What is words and what is figures; what may be shown |
| `cloud/node-host/azure/translateView.ts` | The sheet, the same one in the portal and in Teams |

| Setting | |
|---|---|
| `AZURE_TRANSLATE_RESOURCE` | The id of the resource, the output `resource` of `translate.bicep` |
| `AZURE_TRANSLATE_IDENTITY` | The client id of the server's managed identity |
| `AZURE_TRANSLATE_CHARACTERS` | The most characters of a day, for all companies together. `characters` in `AZURE_PARTS_VALUES`; 200,000 when nothing is said |
| `AZURE_TRANSLATE_CENTS` | The most euro cents of a day. `costCents`; 200 when nothing is said. The smaller of the two counts |

None set: it is off. One missing or wrong: the server does not start (exit 2) and says which. One company takes at most half of a day. What is over is refused with a plain sentence, and works again the next day (UTC).
A question that Microsoft refused does not count. One whose answer got lost or cannot be read does, because Microsoft may bill it.

## What leaves

The words of the lines of one invoice, when a signed-in person presses the button: not the file, not the amounts beside the lines, not whose invoice it is, no e-mail address or telephone number that Purser recognises, and of an account four characters. A name in the
middle of a sentence does go. Nothing leaves for a company that `PURSER_AZURE_MADE_UP_COMPANIES` does not name, or that was not made as a sandbox company, or that reads without AI; that is looked at before each question, also halfway an invoice. No key of an agent can ask.

**Where to.** `api-eur.cognitive.microsofttranslator.com`. Microsoft [writes](https://learn.microsoft.com/azure/ai-services/translator/region-support) that this address works in France Central or West Europe, and
[that text translation stores no customer data](https://learn.microsoft.com/azure/ai-foundry/responsible-ai/translator/data-privacy-security) (both read on 31 December 2026).
The resource's own address could be closed to all but one subnet, but Microsoft's page does not say where that one works on a text, and with such a rule the European address does not answer. So the resource stands open to whoever signs in with a right on it: that is the server, and nobody has a key.

## What it costs

List price before VAT for S1 in France Central, from Microsoft's [retail price list](https://prices.azure.com/api/retail/prices), read on 31 December 2026: **9.1154 euro (10 US dollars) for a million characters**. No fixed sum.
Translator is not sold in Sweden Central, where the rest of the sandbox is.

| | |
|---|---|
| The made-up Greek invoice of the tests, once | about 380 characters, 0.0035 euro |
| 1,000 of those a month | about 3.50 euro |
| The longest that is translated (20,000 characters; a longer one is cut and says so) | 0.18 euro |
| The most of a day, as it stands when nothing is said | 1.82 euro (200,000 characters) |

There is a free tier (`sku: 'F0'`): 2 million characters a month, one resource of a subscription. Whether Microsoft keeps it inside its EU Data Boundary it does not say.

## What it does not protect

- **A translation can be wrong and sound right.** Figures are compared, words are not: "not" can be lost. For a term that matters, ask the supplier.
- **A number written as a word** ("thirty days") is compared with nothing. Where the translation has one, the sheet says so beside it: check it in the original. An amount or a per cent in words is not shown at all; the original stands there. Purser knows the number words of Dutch and English, not those of the language the invoice is in.
- **A figure that can be read two ways** ("1.853" on a paper) is shown only when it comes back just so.
- **A day that comes back written another way** ("14.12.2026" as "14 December 2026") is refused, and so are 500 kr that come back as 500 SEK: the original stands there. A range may come back with another dash or as its two ends ("10–14", "10-14", "10 to 14").
- **A short account number on a line that does not say it is one** goes along whole. So does one whose word for "account" Purser does not know, one behind a word for an invoice, a customer or a telephone, and one written as an amount is ("532.013.000"). An IBAN never does.
- **An order to software that neither language shows as one** is not named. Of the hidden words at most 60 pieces are shown, those with a warning first; were there more, the sheet says so.
- **A photo or a scan** has no text of its own, and is not translated.
- **Who may deploy** can read what is sent with a program of their own.

## What stands in the way

Purser gives no invoice's text to a company whose row in [third-parties.json](../../../docs/compliance/third-parties.json) is not whole. The one for this service, `azure-translator`, is prepared and not taken over: [prepared/azure-translator.json](../../../docs/compliance/prepared/azure-translator.json).
Software read the pages in it on 31 December 2026. No person has taken what they leave open for their account, and nobody but the owner can. As long as that is so the server refuses to start with this part, and `deploy.sh` refuses to switch it on.

**The owner's step:** read `not_verified` in that file, five lines. Accept them, or not. If yes, then in one change: the row, with who read it and the day, into the register; `azure-translator` to `true` in `src/compliance/recordedServices.ts`; the line `not_yet` out of
`infra/azure/parts.json`; the words "Cannot be switched on yet" out of `docs/azure.md`; and `npm run compliance:controls`. Tests hold them to each other.

Then: name the made-up companies in `companies`, add `translate` to `AZURE_PARTS`, run **azure-deploy**, `new version`. It needs no secret.

## To switch it off

Take `translate` out of `AZURE_PARTS` and deploy. The button is gone, nothing is sent, and the server's right is taken away. What was kept stays with its documents. Then delete the resource whose name begins with `purser-translate-`.

## Not proven until it has run

- That the European address takes a managed identity's token with the id of the resource beside it. Microsoft shows exactly that for its worldwide address, and names no other rule for this one.
- How good the Dutch is. The made-up invoices in the tests have an answer written by hand.
- How long it takes. Microsoft writes 150 to 300 milliseconds for 100 characters, and 15 seconds at most.
