# The page about the sandbox: what runs here, for a stranger

For the second, separate sandbox of Purser Cloud on Azure. **Test money and made-up companies only.** Built and tested on this repository's
stand-ins; it has not been deployed, and no real Azure service has stood behind it yet.

`GET /v1/azure` is one page for somebody who has never seen Purser and has a minute, such as a member of a jury. It is in English, and in Dutch at
`/v1/azure?lang=nl`. `GET /v1/azure/state` is the same as JSON. Nobody signs in for it, and nothing can be changed there. With the part [`openCompany`](openCompany.md) on, it opens with a
made-up company that does its own administration, and everything here stands lower. With [`live`](live.md) on, a visitor sends a made-up invoice through this very sandbox.

It shows:

- that this is a second Purser Cloud, with test money only, since when this server runs, and the commit it was built from, with a link to it;
- the way of one invoice, as a drawing, with only those services of Azure that work here now;
- each part that is on, what it is for, whose service it uses and its last sign of life; and each part that is off;
- what the sandbox is not, and where to read more.

## Where each time comes from

| Part | What the page says of it | Read from |
|---|---|---|
| The server | Since when it runs | Its own clock, from the moment it had the lease |
| `vault` | That the vault opened the keys at this start | The server would not have started otherwise |
| `monitor` | The last round of the security log, and whether all of it had been sent. A round with nothing to send asks Azure nothing, so it is not called a good one | The monitor's own row, `azure_log_state` |
| `backup` | The last copy, and the last time one was tried out | The backup's own row, `azure_backup_state`. What a drill wrote down is looked up by the backup once an hour |
| `defence` | How many findings of Microsoft's security services were open at the last look, and when that was. Never which, and "not known" when none of them said | The memory of this server; it reads the record of the morning's look once an hour |
| `mail` | The last look into the drop | The memory of this server; that look is made once an hour |
| `fraudlab` | How many forged invoices got through in the last night, how many honest ones were held, how many had no answer | The nights as [the lab's own page](fraudLab.md) has them |
| `readers` | Whether they are asked, or are on and not asked yet | The server's own answer to that at its start |
| `ask`, `speech` | Whether they are used, or are on and not used yet | The server's own answer to that at its start |
| The others | No time | See below |

**Some have no time, on purpose.** Outlook, Teams, Copilot, the shield, the copy of the audit logs and the ledger of proofs work when a company does something. When they last did would tell when that
company got an invoice, asked something or paid. So the page says that they are on, and that no time is given.

**What is not known is said.** A row that cannot be read, a record that is not there or not whole, a part that is on and did not start: each has words of its own, in the colour for what is wrong. The words of
an error are in the server's log and never on the page. A copy, a drill, a round or a look that is longer ago than it should be is called that, by the same limits as the alarms.

## What it holds to

- **Nothing of a company:** no name, amount, number, or how many there are. It reads the two rows above and no table of a company's. `test/azure-about.test.ts` fills some companies and looks.
- **Nothing that helps to break in:** no subscription, directory, client or resource, no address of a service, no setting's value. Which parts are on is said; a run of the workflow shows that in public already.
- **A crowd costs one look in half a minute**, however many ask, and the server's own limit for each address stands before it.
- **No script, and nothing from anywhere else:** its policy (CSP) allows its own style, font and icon, and nothing more. With [`live`](live.md) or [`openCompany`](openCompany.md) on there is a script for each in the page, under the page's own nonce, that may ask this
  address alone. Without it the page says that nothing can be sent, and the rest of it is whole.
- It says "built on Microsoft Azure" and no more. Microsoft has no part in this sandbox but that Purser uses its services.

## Switching it on

Put `about` in `AZURE_PARTS` ([docs/azure.md](../../../docs/azure.md#switching-a-part-on)). It has no values, no secret, no right and no price: like `copilot` it is a switch in the server.

It is a part, and not a setting beside the parts, because then there is one list of what is on. The page that is read before the second approval names it, so nobody publishes something without having seen it there.

With `AZURE_ALLOWED_RANGES` set, only those addresses reach the server, and so this page.

## Switching it off

Take `about` out of `AZURE_PARTS` and run `new version`. Both addresses then answer 404. Nothing is left.

## Not proven

- How it looks with a real Azure behind it: the times in it come from parts that never ran there.
- That it runs on Azure is what the deployment tells the server with this switch, and not something the server finds out: switched on by hand on another machine, the page would say the same. Only the server's own place is different: Azure Container Apps and
  Azure Files are named when that platform told the container its app and its revision, and not otherwise.
