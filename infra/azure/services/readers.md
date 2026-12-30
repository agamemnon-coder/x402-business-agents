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
on 30 December 2026: `src/azure/evaluated.ts` is empty. Until then the server starts, says `azure_readers_off` with the reason in its log, and its parser reads.

1. `bash owner.sh look` in the portal's Cloud Shell names the models that stay in the EU and that this subscription may have; with none, leave the part off. Switch the part on with two of them, your own public address in `from` and your object id in `evaluator`. That makes the two accounts and the two deployments.
2. On your own machine, signed in with `az login`: `AZURE_READERS='<the setting>' npm run eval:azure-readers` says what it would cost, and asks nothing. The
   setting is in the portal, at the Container App, among its environment variables. With `-- --yes --max-usd 2` it asks, and writes `docs/evals/azure-readers.json`.
3. The readers the record calls fit go into `src/azure/evaluated.ts`, and a person completes Microsoft's row (`docs/compliance/prepared/microsoft-azure.json` is prepared). Both by pull request.
4. Take your address and your id out again, and run `new version`. The right of a person who was taken out of `evaluator` is not taken away by that: remove it in the portal.

## What it costs

The accounts cost nothing while nobody asks. Document Intelligence's invoice model is 9.12 euro for 1,000 pages in Sweden Central before VAT
([price list](https://prices.azure.com/api/retail/prices), read on 30 December 2026). What a model asks for its tokens depends on the model you choose; the evaluation prints an estimate first. A company's reading stops
at the limits Purser has for Claude: 0.50 US dollars for one action, and its day and month.

## To be told (`readers` in `AZURE_PARTS_VALUES`)

| | |
|---|---|
| `read`, `review` | Two different models: `{ "model": "...", "version": "YYYY-MM-DD", "reasoning": false, "input_usd_per_million": 0, "output_usd_per_million": 0 }`, with the dearest price that applies |
| `usdPer1000Pages` | What 1,000 pages of Document Intelligence cost, in US dollars |
| `deploymentType`, `from`, `evaluator` | If wanted: `Standard`; public addresses; one object id |

## Switching it off

Take `readers` out of `AZURE_PARTS`: Claude's place is empty then and the parser reads. Delete the accounts `purser-openai-...` and `purser-documents-...` in the portal; Azure keeps a deleted
one for 48 hours. Not proven: that a deployment of these models is offered to this subscription at all, which Microsoft decides per model and region.
