# Two AI readers of Azure in Claude's place

For the second, separate sandbox of Purser Cloud on Azure. **Test money and made-up invoices only.** Its two models
were measured on made-up invoices on 1 January 2027, and **switched on today it still asks none**: see [What stands in the way](#what-stands-in-the-way).

Azure OpenAI reads an invoice: its fields, and once more with another model when Purser's code found something in the reading that is not on the
page. A scan or a photo goes [another way](#a-scan-or-a-photo).
Code: `src/azure/`. Template: [readers.bicep](readers.bicep).

## What it holds to

- **What is read is a proposal.** Purser's code checks it as it checks Claude's, and above its limit a payment needs the CFO's passkey. Two readers that agree can both be wrong.
- **Who reads and who keeps the data is one answer**, given to the engines and to the pages at once: with this on, every page says that Microsoft's AI read
  the invoice. Two different answers would be refused (`cloud/src/aiReader.ts`).
- **When a reader is away or declines, the invoice is read by Purser's own parser** and held for a person where that is not enough. None is lost, and none is paid for it.
- **No key exists.** The server asks with its managed identity. The two accounts answer the server's subnet, and an address you name for the evaluation.
- **The models may run anywhere in the EU** (`DataZoneStandard`), or in Sweden Central alone (`Standard`), which not every model has. A deployment never upgrades by itself.

## A scan or a photo

1. One model reads the whole page, for what is printed and not for what was meant. Then one reads it again, with the questions in another order. `values` asks who: the dearer of the two both times, unless you say otherwise.
2. Document Intelligence reads the page by itself, and says how sure it is of each word and where it stands. It is no language model, so it repairs no name.
3. The supplier's name, the invoice number and the account are cut out of the page and made larger. The model that did not read the page first spells each of them letter by letter.

Anything that differs, a word it was less than 80% sure of, or a name that is one or two letters away from a known supplier: the invoice waits for a person.

**It is not on.** On 1 January 2027 an earlier way, without step 3, read 40 of 44 scans right, held 3, and let one through that was wrong: a supplier's name with a q for a g, read by both models as the name it copies. So no way of
reading a scan is on the list, and each scan waits for a person, who is told so. What this new way is worth is not known until it is measured.

## What stands in the way

The server asks only what was measured on Purser's own made-up invoices, and only once Microsoft's row in the register of third parties is complete.

| | Measured | On the list in `src/azure/evaluated.ts` |
|---|---|---|
| Read a text | 1 January 2027: both models 44 of 44 right, for 1.75 US dollars with the scans ([record](../../../docs/evals/azure-readers.json)) | both |
| Read a scan | the new way: not yet | none |
| Decide, as the Checker, the Coder and the Payer | not yet | none: code decides alone |

Microsoft's row is not complete, so nothing is asked. The server says `azure_readers_off` with the reason in its log, and its parser reads.

**The day that row is complete, the reading of texts goes on.** Both models are on the list for it, so nothing else holds it back: with the next version, wherever `readers` is in `AZURE_PARTS`, the text of every invoice goes to
Azure OpenAI, until a company turns its AI off. So the owner's yes to the row is a yes to that. Scans and the agents stay off, each until its own measurement; the server then says `azure_scans_off`. Whoever wants the row and not the reading takes `readers` out of `AZURE_PARTS` first.

1. `bash owner.sh values` in the portal's Cloud Shell chooses two models that this subscription may have inside the EU, with the dearest price of Microsoft's own list, or lets you choose by number. Two that the server already has can be kept, turned round or chosen again. Put what it prints in `AZURE_PARTS_VALUES`, `readers` in `AZURE_PARTS`, and run `new version`.
2. `bash owner.sh measure scans` has eighty made-up bills read, as a scanner and a phone make them. Half of them are made when it starts, so that nobody could tune for them. `bash owner.sh measure agents` has the models decide on the cases that Claude was measured on. `bash owner.sh measure readers` is for texts, once more, for other models. Each says first what it would cost, asks for the most it may spend and a typed yes, lets that one shell in, and shuts the accounts again, also when it is stopped half-way. Each leaves a record to download. A run that stops at the most calls nothing fit.
3. What a record calls fit goes into `src/azure/evaluated.ts`, and a person completes Microsoft's row (`docs/compliance/prepared/microsoft-azure.json` is prepared). Both by pull request.

The models that `values` can choose from are a list in `infra/azure/owner.sh`, read from Microsoft's pages on 31 December 2026. Another model goes into the values by hand. Tried on stand-ins only; not proven: that all of Cloud Shell's traffic leaves from the one address that is let in.

## What it costs

The accounts cost nothing while nobody asks. Document Intelligence's invoice model is 9.12 euro for 1,000 pages in Sweden Central before VAT
([price list](https://prices.azure.com/api/retail/prices), read on 30 December 2026). What a model asks for its tokens depends on the model you choose; the evaluation prints an estimate first. A company's reading stops
at the limits Purser has for Claude: 0.50 US dollars for one action, and its day and month.

## To be told (`readers` in `AZURE_PARTS_VALUES`)

| | |
|---|---|
| `read`, `review` | Two different models: `{ "model": "...", "version": "YYYY-MM-DD", "reasoning": false, "input_usd_per_million": 0, "output_usd_per_million": 0 }`, with the dearest price that applies |
| `scan` | Who reads a scan, and who reads it again: `read` or `review`, twice, as in `"review read"`. `"review review"` when it is left out |
| `usdPer1000Pages` | What 1,000 pages of Document Intelligence cost, in US dollars |
| `deploymentType`, `from`, `evaluator` | If wanted: `Standard`; public addresses; one object id. The last two only for an evaluation from another place than the Cloud Shell; a right given that way is taken away by hand |

## Switching it off

Take `readers` out of `AZURE_PARTS`: Claude's place is empty then and the parser reads. Delete the accounts `purser-openai-...` and `purser-documents-...` in the portal; Azure keeps a deleted
one for 48 hours. Not proven: that a deployment of these models is offered to this subscription at all, which Microsoft decides per model and region.
