# Two AI readers of Azure in Claude's place

For the second, separate sandbox of Purser Cloud on Azure. **Test money and made-up invoices only.** Its two models
were measured on made-up invoices on 1 January 2027, and **switched on they read the text of what comes in as an invoice at a made-up company, and nothing else yet**: see [What is on, and what stands in the way](#what-is-on-and-what-stands-in-the-way).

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

## What is on, and what stands in the way

The server asks only what was measured on Purser's own made-up invoices, and only with Microsoft's row in the register of third parties whole.

| | Measured | On the list in `src/azure/evaluated.ts` |
|---|---|---|
| Read a text | 1 January 2027: both models 44 of 44 right, for 1.75 US dollars with the scans ([record](../../../docs/evals/azure-readers.json)) | both |
| Read a scan | the new way: not yet | none |
| Decide, as the Checker, the Coder and the Payer | not yet | none: code decides alone |

Microsoft's row in the [register](../../../docs/compliance/third-parties.md) has been whole since 1 January 2027: software read Microsoft's pages on the owner's instruction, he accepted the points that stay open, and his yes was to
this one thing. So from the first version after that:

- **The text of what comes in as an invoice goes to Azure OpenAI, for a made-up company alone**; a paper that turns out to be none was sent too, to ask what it is. The company is one that the owner of the sandbox named (`companies` in `AZURE_PARTS_VALUES`) and that was made as a sandbox company. For every other company there the AI is as switched off. A company can turn it off itself too.
- **Nothing else goes there**: no scan, no photo, no decision of an agent, and nothing that Purser found or knows of another bill. The note about an invoice that waits is written by code (`test/azure-only-reads.test.ts` catches all that is sent). A scan waits for a person, and the log says `azure_scans_off`. Each waits for its own measurement.
- **Nothing of it is on the live product.** The Worker on Cloudflare has no reader of Azure's, whatever is set (`test/azure-row-opens.test.ts`).

Where a model in the values is not on the list, none of the two is asked: the log says `azure_readers_off` with the reason, and the parser reads.

1. `bash owner.sh values` in the portal's Cloud Shell chooses two models that this subscription may have inside the EU, with the dearest price of Microsoft's own list, or lets you choose by number. Two that the server already has can be kept, turned round or chosen again. Put what it prints in `AZURE_PARTS_VALUES`, `readers` in `AZURE_PARTS`, and run `new version`.
2. `bash owner.sh measure scans` has eighty made-up bills read, as a scanner and a phone make them. Half of them are made when it starts, so that nobody could tune for them. `bash owner.sh measure agents` has the models decide on the cases that Claude was measured on. `bash owner.sh measure readers` is for texts, once more, for other models. Each says first what it would cost, asks for the most it may spend and a typed yes, lets that one shell in, and shuts the accounts again, also when it is stopped half-way. Each leaves a record to download. A run that stops at the most calls nothing fit.
3. What a record calls fit goes into `src/azure/evaluated.ts`, by pull request.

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
