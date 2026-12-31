# The load: invoices by the hundred while the server is started again

For the second, separate sandbox of Purser Cloud on Azure. **Test money and made-up invoices only.** Written and tested on 31 December 2026 on stand-ins and with the real Locust on one machine. **It has not run on Azure yet, and there is no figure of it.**
On 31 December, once and by hand, the same file handed 95 invoices in at the built server on our own machine while that was killed (60 seconds away) and then stopped (2 seconds away): 95 were there, each once.

[The exercise](../../../docs/exercise.md) broke the server 173 times on a machine of ours. It says itself what it does not prove: *nothing about Azure*. This part does the smallest thing that can only be shown on the real one: a made-up company
hands in hundreds of invoices, the real server is started again in the middle of it, and at the end somebody counts. **Each one is there, once, or the owner reads which are not.**

```text
owner.sh load ── yes ──► Azure Load Testing ── ten at a time ──► purser-invoices ──► this server
      │                                                                          ▲
      ├── a third is in: the server is started again ────────────────────────────┘
      └── at the end: how many are there, more than once, missing, paid ──► azure-load.json
```

## What Azure Load Testing cannot do for the exercise

- **It cannot sign.** A payment above the limit needs a person's passkey, and no file at Azure gets one. A key that signs, kept where a load runs, would be just what Purser is built to refuse. So nobody signs in this load, nothing is paid, and that is counted too: *paid 0*. **That nothing is paid twice was shown on our own machine only.**
- **It cannot break what is inside**: the disk, the lease, the simulated bank, the answer that comes too late. It has no way in but the front door.
- **It cannot count.** It says how many questions had an answer. Whether an invoice is there, once, is asked of Purser afterwards by the owner's own command.

## What it does and does not do

- **Only when the owner starts it**, with `bash owner.sh load` and a typed `yes`. Nothing runs by itself.
- **Only this server's address, and one made-up company.** `load/invoices.py` checks both before it sends anything; `owner.sh` checks them as well. A pilot company is refused.
- **At most**: 500 invoices, ten at a time, a quarter of an hour. That is 2.5 virtual user hours. Over 45 in a month it does not begin.
- **It stops** when all are in; when Purser refuses the key or the month is full; when 95 of 100 questions in five minutes have no answer; when the command is stopped.
- **An invoice without an answer is sent again**, the same file: Purser answers with the invoice it was the first time. That is the thing that is tried.
- The key of the company is a secret in the server's vault, `load-test-key`. The load's identity may read that one and nothing else.
- **The server is away for a minute or two**, for everybody. The fraud lab's night is from 01:40 UTC: not then.

## What it costs

Azure's price list for swedencentral in euro, before tax, read on 31 December 2026 (prices.azure.com/api/retail/prices, *Azure App Testing*).

| | |
|---|---|
| The resource, for as long as it is there, with 50 virtual user hours a month in it | 9.12 a month |
| Each virtual user hour over that | 0.14 |
| One run of the largest size: 2.5 hours, eighteen a month within the 50 | 0 |
| With `readers` on: a model reads the first invoices of `load-test` too, at most 40 of them and for 5 US dollars at the most, over all runs together; Purser's parser reads the others | at most 5 US dollars, once |
| With `shield` on: it looks at the words of each invoice, one record of a thousand characters | about 0.18 for 500 invoices |

`owner.sh load` looks at what is on and says these amounts before it asks for the `yes`.

Azure has a limit of its own too, for the hours of a month: portal, `purser-load`, *Usage limits* ([page of 11 June 2026](https://learn.microsoft.com/azure/app-testing/load-testing/how-to-manage-usage-limits)). Set it to 50; no template can.

## Switching it on

1. `bash owner.sh ready`, once more: one more kind of service (`LoadTestService`). Then `bash owner.sh load` in the portal's Cloud Shell. The first time it says what to press for the company `load-test` (a sandbox company and no pilot, 2,000 invoices a month, a raise that waits a day) and takes its key into the vault.
2. `bash owner.sh values` prints `AZURE_PARTS_VALUES` with that company in it. Add `load` to `AZURE_PARTS` and run `new version`.
3. `bash owner.sh load` again. It asks how many and for a `yes`, says what it costs with the parts that are on, and takes about twenty minutes. *RIGHT* or *NOT RIGHT* is its last word, and `azure-load.json` is to download.

Give that file to whoever keeps the code: what it says about Azure goes into [the page of the exercise](../../../docs/exercise.md) by pull request, also when it is bad.

## Switching it off

Take `load` out of `AZURE_PARTS`, run `new version`, and delete `purser-load` in the portal: the resource and the identity. Revoke the key in the company, delete it in the vault, and close the company.

## Not proven

- Anything on Azure. Above all that Azure Load Testing reads a secret in a vault that lets in *trusted services* only: [its own page](https://learn.microsoft.com/azure/app-testing/load-testing/how-to-parameterize-load-tests) (11 June 2026) says that this is the way, and the vault's list of those services does not name it. If it cannot, the run fails before anything is sent.
- That starting again is all that a new version does. A new version also brings other code, and looks at its settings first.
- How fast the server is. Ten at a time is no crowd, and this measures no speed.
