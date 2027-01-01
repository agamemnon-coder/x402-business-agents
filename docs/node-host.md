# The Node host: Purser Cloud's engines outside Cloudflare

Purser Cloud runs on Cloudflare: each company's engine lives in a Durable Object with a database of its own. The Node host
(`cloud/node-host/`) runs that same object, `cloud/src/engine/object.ts`, unchanged, on Node with its storage on a disk.
An HTTP server around it gives the Worker's own handlers, `cloud/src/worker.ts`, to a browser, in one container.
It is a second, separate sandbox. **Test money only**, made-up invoices only. It runs on Azure since 30 December 2026; [azure.md](azure.md) says how, and what is not proven there. The Worker does not import it, and its bundle is as it was.

## What is where

| File | What it does |
|---|---|
| `host.ts` | One object per company, the alarms, the namespace `cloud/src/engine/client.ts` reaches the objects through, start and stop |
| `lease.ts`, `localLease.ts` | One host at a time: the lease, and where it is kept now (a file on the machine's own disk) |
| `ledgerFile.ts` | Opens a ledger file for money, or refuses it |
| `storage.ts` | A company's storage and its alarm in one SQLite file, as the engine expects a Durable Object's |
| `d1.ts` | The cloud's own database (D1 in the Worker) over a file |
| `register.ts`, `workers.ts`, `pdfkit.ts` | What Cloudflare's bundler does for three imports, on Node |
| `main.ts` | The program: settings, lease, migrations, engines, HTTP, crons, and the way down |
| `settings.ts` | What it will not start without, and what it will not take |
| `server.ts`, `edge.ts` | HTTP, the health checks, and what Cloudflare's edge does for the Worker before a request reaches it |
| `assets.ts`, `files.ts` | The static files (`ASSETS`), and the documents on the disk (`DOCS`), behind the interfaces the cloud expects |
| `azure/parts.ts` | The parts of Azure's and Microsoft's beside it: their settings in one list, and the order they start and stop in ([azure.md](azure.md#the-parts)). None is on without its settings |
| `azure/` | Those parts, each with a page in `infra/azure/services/`: the vault, the monitor, mail, Microsoft 365, its notices, Teams, Copilot |
| `pdf.ts` | Each PDF is opened in a process of its own, without a key or a setting. It may read the PDF library and nothing else, write nothing and start nothing, in ten seconds and at most 420 MB with its opened pictures; two at a time. It could still open a connection: Node has no wall for that |
| `migrations.ts`, `crons.ts`, `outbound.ts` | The cloud's migrations, the two crons, and where the program may call out to |
| `Dockerfile`, `../scripts/nodeHost.ts` | The image, and the build of the one folder in it |

The data folder holds `cloud.sqlite`, `host.sqlite` (the list of the files this host made) and `companies/<company id>.sqlite`.
The very first start on a folder says `create: true` and makes it; every later one leaves that out. A folder that is empty, not
there, or without `host.sqlite` is refused otherwise, since that is what a disk that was not mounted looks like, and `create` is refused
on a folder that holds any of these, so it cannot be left on. (A first start that broke off halfway: empty the folder, start again.)
A program that uses it from the sources starts with `node --import tsx --import ./cloud/node-host/register.ts <program>`; the
server below is built and needs none of that.

## The server

`npx tsx cloud/scripts/pdfjs.ts && npx tsx cloud/scripts/nodeHost.ts` builds `out/node-host`, by the rules of `cloud/wrangler.jsonc`, so
the code in it is the Worker's. `docker build -f cloud/node-host/Dockerfile .` puts that folder in an image with Node and nothing else.

- **Once, by a person: `node main.mjs init`.** It makes the data folder's files, runs the migrations and ends. It is refused where
  anything of a host is, and it serves nothing, so it cannot be left on. If a migration fails in it, the server goes on from there.
- **`node main.mjs check`** reads the settings and the keys as it would to serve, says what is wrong with them by name (exit 2) or that they are right
  (exit 0), and ends. It opens no file and asks for no lease, so a new version can be tried beside the one that serves.
- **`node main.mjs` serves**, and never makes a folder: one that is not there, empty or not whole is refused (exit 1).

| Setting | |
|---|---|
| `ORIGIN`, `RP_ID` | This server's own address, https, and its host name. One of Purser's live addresses is refused |
| `SESSION_SECRET`, `OAUTH_TOKEN_KEY`, `PURSER_DEK_PQ_KEY`, `PURSER_CLOUD_CHECKPOINT_KEY`, `PURSER_CLOUD_CHECKPOINT_PQ_KEY`, `PURSER_ENROLMENT_SEAL_KEY` | Six secrets, each its own `openssl rand -base64 32`, none of them one of the live cloud's. All needed (exit 2, with the name and never a value) |
| `ADMIN_KEYS` | The platform admin's keys (`npm run cloud:admin-key`). Without them it serves, and nobody can make a company |
| `PURSER_HOST_IN_EU` | `yes`: this machine and its disk are in the EU. Otherwise `ENGINE_JURISDICTION` has to be `global` |
| `PURSER_TRUSTED_PROXIES` | The addresses and ranges the proxy in front of it calls from. Needed where `ORIGIN` is https: this server speaks plain http, so something else ends TLS, and every visitor would count as that one |
| `PURSER_DATA_DIR`, `PORT`, `PURSER_HOST_ADDRESS` | `/data`, `8080`, `0.0.0.0` |
| `AZURE_BACKUP_SETS`, `AZURE_BACKUP_DRILLS`, `AZURE_BACKUP_IDENTITY` | On Azure only: [a nightly backup](../infra/azure/services/backup.md) of the data folder. All three or none (exit 2) |
| `AZURE_AUDIT_COPY_BLOBS` or `AZURE_AUDIT_COPY_HOST`, and `AZURE_AUDIT_COPY_IDENTITY` | On Azure only: [a second copy of each audit log](../infra/azure/services/auditCopy.md) outside this disk, without which nothing is paid then. In files or in a database, never both; the place and the identity, or neither (exit 2) |
| `AZURE_ABOUT_PAGE` | On Azure only: `on` for [a public page that says what runs here](../infra/azure/services/about.md) at `/v1/azure`. Not set: there is none |
| `AZURE_LIVE_COMPANY`, `AZURE_LIVE_DAY` | On Azure only, with that page: the one made-up company to which [a visitor can have a made-up invoice sent](../infra/azure/services/live.md), and how many a day, 40 without it. Not one of the companies named as made up, or without the page: refused (exit 2) |
| `AZURE_OPEN_COMPANY`, `AZURE_OPEN_DAY` | On Azure only, with that page: the one made-up company that [does its own administration there](../infra/azure/services/openCompany.md), and how many invoices it gets a day, 12 at most and without it. Not one of the companies named as made up, the same as the one above, or without the page: refused (exit 2) |
| `AZURE_EVIDENCE_LEDGER`, `AZURE_EVIDENCE_IDENTITY` | On Azure only: [a hash of each paid payment in a ledger that only grows](../infra/azure/services/evidence.md). No payment waits for it. Both or neither (exit 2) |

A few more settings of the Worker are handed on (`settings.ts` has the list). A name that looks like Purser's or a bank's and is not on it
refuses the start: there is no setting for a bank, for the Airwallex gateway, for the pilot inbox or for a key of a model, so only the simulated bank
pays, and the parser reads unless Azure's two readers are on. Everything else is taken out of the process's environment.

The parts have settings of their own, which [azure-deploy](azure.md#the-parts) gives it: `PURSER_AZURE_*` and `AZURE_*`. One half set, or a name that is not quite one of them, refuses
the start, with every problem of the server and of all parts at once.

**Who reads and who keeps the data** is one answer, given to the engines and to the Worker at the start: Microsoft keeps it here, and the pages say so. No agreement of Purser's with a
company names Microsoft, so no company's own invoices are taken in, by upload, mail or Outlook. The exception is a made-up company: named in `PURSER_AZURE_MADE_UP_COMPANIES` by its short name, and made
as a sandbox company, which takes test account numbers alone.

`/-/live` answers 200 while the process can go on, and 503 once a file of it failed, or a company's could not be opened again after a
full disk: only a restart helps then. `/-/ready` answers 200 only
while it serves, so not while it waits for another host to let go of the lease. On SIGTERM it takes no new request, no part begins anything, and it finishes what is under
way (22 seconds at most), gives the lease back and ends with 0. A lease that is lost ends it with 1.

## What it guarantees, and the test of each

The tests are `test/node-host-money.test.ts` (the real engine and a payment the CFO signed, the bank faked) and
`test/node-host-parts.test.ts`; for the server `test/node-host-server.test.ts` (its parts) and `test/node-host-http.test.ts` (the built
program in a process of its own, over HTTP only). All of it is broken on purpose, many times over and under load, by `npm run azure:exercise`: [what came of it](exercise.md).

- **A payment under way when the process dies is paid once.** The payout row is on the disk before the bank is called. A
  process killed at the bank, before or after the bank took the transfer in, leaves the row SUBMITTING; the next host looks
  the payout up and adopts it, or sends it once. The same with the simulated bank, which is kept in the ledger itself.
- **One host.** The lease is taken before any file is opened and renewed every quarter of its minute. The host's own clocks
  end it before another host can have it. It is asked before every read and write of a ledger, and confirmed where it is kept
  before every call through a binding, the bank among them. Lost: the files are closed and the process ends. Behind it,
  SQLite holds each file locked for as long as it is open, so a process that stood still past its lease still keeps others out.
- **An alarm outlives a stop.** It is in the company's own file, and one that fails is rung again, later each time and at least every
  five minutes, for as long as the host runs, also while the disk is full and nothing can be written.
- **A waiting payment without an alarm is found.** A Durable Object writes at once what this host writes one after the other, so a kill
  can fall between the write that takes an alarm away and the one that keeps a payment's time. So each company's engine is opened once when
  its file is opened, at the start for all of them, and keeps a time again for whatever waits, is stuck or is open at the bank. The
  alarm is rung also when that look fails, so a payout that may be at the bank is still looked up.
- **A ledger that cannot be trusted pays nothing.** Damaged, locked by another process, empty or gone when it was here before,
  another company's, or not made by this host: that company is refused, in words, and the others go on. After one error of the disk
  under an open ledger, nothing more is read or written in it until the host is started again; under the cloud's database, or when a
  transaction was left open in it, no company is paid for until then.
- **One company, one file.** A call for another company's engine is refused, also the very first one. An id is letters,
  digits, `_` and `-` only, so it names no other file.
- **The cloud's database behaves as the code expects of D1.** A batch is all or nothing, and errors carry D1's texts, which
  `cloud/src/tenant.ts` reads.
- **A client cannot say who it is, from where, or whom it asks.** Every header Cloudflare would have set (`cf-*`) and every one of a proxy's or
  a login's is dropped. The client's address is the connection's own, or the last one in `x-forwarded-for` that is not a trusted
  proxy's; one that cannot be read is nobody's. The address of a request is `ORIGIN` and the path, whatever `Host` says.
- **A stop in the middle of a payment leaves it paid once.** With SIGTERM the payment is finished first. Killed when the payout row is written, the
  next host's alarm pays it, once, two minutes after it began.
- **The database is the one the program was written for.** Each migration runs whole or not at all, with its line on a list. One that fails, was
  changed afterwards or is newer than the program refuses the start.
- **The static files are Cloudflare's rules.** The same paths go to the Worker first, and the same requests give the same answers:
  `test/cloud-node-host-assets-workerd.test.ts` asks both (with `npm run test:d1`). A path only finds a file on a list made at the start, so none leads out of the folder.
- **One client does not keep the others out.** One address (a /64 of IPv6) has 32 requests under way at most, of 256 in all. A request whose connection closes is let go
  of, also one in line behind others, and so is an answer of which the client reads nothing for 30 seconds. The portal's page is made once, before anyone can ask for it.
- **It calls nobody inside.** Each connection of `fetch` is refused when it goes to this machine, a private network or the metadata service,
  also by a public name that points there or a redirect. On Cloudflare such a call leads nowhere; here it would. It is tried at the start,
  on this machine's own address, and nothing starts when that call is not refused by this very rule.
- **The crons run as deployed.** The guard every five minutes and the daily run at 03:17 UTC, in this process. A stop waits for a run under way, up to ten seconds. A daily run that was missed, cut off or failed is started again, three times a day at most.

Every file is opened with a rollback journal, `synchronous = EXTRA` and `locking_mode = EXCLUSIVE`. Not in WAL mode, as the
runner's ledger is: better-sqlite3 is built so that a power loss in WAL mode can drop the last commit, which can be the payout row.

## What it does not guarantee

- **A network share.** Everything here was tested on a local disk. SQLite's locks and its syncs are only as good as the file
  system's: never an SMB share, and an NFS share only after the crash and lock tests pass on it. The lease file is for hosts on one machine.
- **Power loss.** No test cuts the power. What is known is the order of the calls to the system: the journal, the ledger and
  the emptied journal are each synced before the bank is called. A disk that says "synced" too early undoes that.
- **An older copy put back.** A whole, valid, older file is accepted. The engine's own guards then apply: the payout files kept in the
  cloud's database, and the bank looked up by request id. Put back together with an older `cloud.sqlite`, they know no more than it does.
  Only [the copy outside the disk](../infra/azure/services/auditCopy.md) sees that, where it is switched on.
  Copy the folder only while the host is stopped, `-journal` files included.
- **Mail and webhooks once a lease is lost.** They go out over plain `fetch` and are not held back by it; the process ends at once.
- **A ledger that was refused at the start.** One that only another process held is tried again by itself, after two seconds and then
  later each time, at least every five minutes, and its alarm is set then. One that is damaged, gone, empty or another company's is logged
  once (`node_host_ledger_refused`) and not tried again: a person has to judge it. Put right, it opens at the next call or the next start.
- **A full disk.** A write it refused may be a payment's time. The call fails and says so, and the company's file is closed and opened anew
  once none of its calls is under way, again and again (at least every five minutes) until there is room; then the time is kept again. The
  payment can be late, never made twice. A start while the disk is full goes the same way:
  the lease asks for no new room, in a file here as on a blob. Until there is room again pages are served and what has to be kept is refused.
- **Being up.** One process, no standby. After a crash the next host waits until the lease is over, up to a minute.
- **Memory for a large sort.** SQLite keeps what it sets aside in memory, since the container has no other folder to write in: up to as much as is sorted
  or changed at once. A sort of 40 MB took 26 MB more than with a file.
- **Many companies.** Every company with a file stays open in this one process, and one that computes for long holds up the
  others; a minute without a renewal ends the host. At the start every file is read through, one after the other, with the lease
  renewed in between; one file that takes most of a minute alone still ends the start. Every engine
  then opens at about the same moment, and stays: memory and the time a start takes grow with the number of companies. Measured with twelve young ones, on another machine than Azure's ([exercise.md](exercise.md)); not with many.
- **A second host taking over by itself in a rolling deployment.** A platform that waits for the new one to be ready before it stops the old one waits
  for ever, since the new one is ready only when the old one is gone. Stop the old one first. One replica, never more.
- **A flood from many addresses.** 600 requests a minute and 32 at once per address, 25 MB a request. There is nothing like Cloudflare's network in front of it, and many
  large uploads at once fill the memory of the one process that also pays.
- **The country of a sign-in, and compression of anything but pages.** Cloudflare gave both. A sign-in from a new country is not noticed as such.
- **Mail in, and Cloudflare Access.** No address on the internet leads here. Mail comes in only through the parts `mail` and `m365`. The platform's own routes have no second door in front of them: the
  admin's key and passkey are what there is. The proxy in front ends TLS and must refuse plain http.
- **Documents that are erased.** The file is deleted and its key with it; what the disk keeps of the encrypted bytes is the disk's.
- **Encryption.** The files are as private as the disk and the folder's rights (made for its owner only). The engine encrypts
  its documents only when the sealing key is set, as in the Worker.
