# Two AI readers of Azure in Claude's place

For the second, separate sandbox of Purser Cloud on Azure. **Test money and made-up invoices only.** Built and tested against stand-ins;
no model of Azure's has answered it yet, and **switched on today it still asks none**: see [What stands in the way](#what-stands-in-the-way).

Azure OpenAI reads an invoice: its fields, and once more with another model when Purser's code found something in the reading that is not on the
page. A scan is read twice, and Azure Document Intelligence reads the supplier, the account, the amount and the due date of it once more by itself.
Code: `src/azure/`. Template: [readers.bicep](readers.bicep).

## What it holds to

- **What is read is a proposal.** Purser's code checks it as it checks Claude's, and above its limit a payment needs the CFO's passkey. Two readers that agree can both be wrong.
- **Who reads and who keeps the data is one answer**, given to the engines and to the pages at once: with this on, every page says that Microsoft's AI read
  the invoice. Two different answers would be refused (`cloud/src/aiReader.ts`).
- **When a reader is away or declines, the invoice is read by Purser's own parser** and held for a person where that is not enough. None is lost, and none is paid for it.
- **No key exists.** The server asks with its managed identity. The two accounts answer the server's subnet, and an address you name for the evaluation.
- **The models may run anywhere in the EU** (`DataZoneStandard`), or in Sweden Central alone (`Standard`), which not every model has. A deployment never upgrades by itself.

## What stands in the way

The server asks only a model that was measured on Purser's own made-up invoices, and only once Microsoft's row in the register of third parties is complete. Neither is so
on 31 December 2026: `src/azure/evaluated.ts` is empty. Until then the server starts, says `azure_readers_off` with the reason in its log, and its parser reads.

1. `bash owner.sh values` in the portal's Cloud Shell chooses two models that this subscription may have inside the EU, with the dearest price of Microsoft's own list, or lets you choose by number. With no two that suit it says so and leaves the part out. Put what it prints in `AZURE_PARTS_VALUES`, `readers` in `AZURE_PARTS`, and run `new version`. That makes the two accounts and the two deployments.
2. `bash owner.sh measure readers` shows what the evaluation would cost and asks for the most it may spend (5 US dollars, unless you say otherwise) and a typed yes. Then it lets that one shell in at both accounts, has the two read Purser's made-up invoices, and shuts them again, also when it is stopped half-way. It leaves `azure-readers.json` to download. With the two models that `values` takes by itself the estimate was about 3.84 US dollars on 31 December 2026. A run that stops at the most calls no reader fit.
3. The readers that the record calls fit go into `src/azure/evaluated.ts`, and a person completes Microsoft's row (`docs/compliance/prepared/microsoft-azure.json` is prepared). Both by pull request.

The models that `values` can choose from are a list in `infra/azure/owner.sh`, read from Microsoft's pages on 31 December 2026. Another model goes into the values by hand. Tried on stand-ins only; not proven: that all of Cloud Shell's traffic leaves from the one address that is let in.

## What it costs

The accounts cost nothing while nobody asks. Document Intelligence's invoice model is 9.12 euro for 1,000 pages in Sweden Central before VAT
([price list](https://prices.azure.com/api/retail/prices), read on 30 December 2026). What a model asks for its tokens depends on the model you choose; the evaluation prints an estimate first. A company's reading stops
at the limits Purser has for Claude: 0.50 US dollars for one action, and its day and month.

## To be told (`readers` in `AZURE_PARTS_VALUES`)

| | |
|---|---|
| `read`, `review` | Two different models: `{ "model": "...", "version": "YYYY-MM-DD", "reasoning": false, "input_usd_per_million": 0, "output_usd_per_million": 0 }`, with the dearest price that applies |
| `usdPer1000Pages` | What 1,000 pages of Document Intelligence cost, in US dollars |
| `deploymentType`, `from`, `evaluator` | If wanted: `Standard`; public addresses; one object id. The last two only for an evaluation from another place than the Cloud Shell; a right given that way is taken away by hand |

## Switching it off

Take `readers` out of `AZURE_PARTS`: Claude's place is empty then and the parser reads. Delete the accounts `purser-openai-...` and `purser-documents-...` in the portal; Azure keeps a deleted
one for 48 hours. Not proven: that a deployment of these models is offered to this subscription at all, which Microsoft decides per model and region.
