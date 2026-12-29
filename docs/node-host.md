# The Node host: Purser Cloud's engines outside Cloudflare

Purser Cloud runs on Cloudflare: each company's engine lives in a Durable Object with a database of its own. The Node host
(`cloud/node-host/`) runs that same object, `cloud/src/engine/object.ts`, unchanged, on Node with its storage on a disk.
It is the first piece of a second, separate sandbox. **Test money only**, made-up invoices only. It is not deployed anywhere:
there is no HTTP server, no image and no cloud account behind it yet. The Worker does not import it, and its bundle is as it was.

## What is where

| File | What it does |
|---|---|
| `host.ts` | One object per company, the alarms, the namespace `cloud/src/engine/client.ts` reaches the objects through, start and stop |
| `lease.ts`, `localLease.ts` | One host at a time: the lease, and where it is kept now (a file on the machine's own disk) |
| `ledgerFile.ts` | Opens a ledger file for money, or refuses it |
| `storage.ts` | A company's storage and its alarm in one SQLite file, as the engine expects a Durable Object's |
| `d1.ts` | The cloud's own database (D1 in the Worker) over a file |
| `register.ts`, `workers.ts`, `pdfkit.ts` | What Cloudflare's bundler does for three imports, on Node |

The data folder holds `cloud.sqlite`, `host.sqlite` (the list of the files this host made) and `companies/<company id>.sqlite`.
The very first start on a folder says `create: true` and makes it; every later one leaves that out. A folder that is empty, not
there, or without `host.sqlite` is refused otherwise, since that is what a disk that was not mounted looks like, and `create` is refused
on a folder that holds any of these, so it cannot be left on. (A first start that broke off halfway: empty the folder, start again.)
A program that uses it starts with `node --import tsx --import ./cloud/node-host/register.ts <program>`.

## What it guarantees, and the test of each

The tests are `test/node-host-money.test.ts` (the real engine and a payment the CFO signed, the bank faked) and
`test/node-host-parts.test.ts`.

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

Every file is opened with a rollback journal, `synchronous = EXTRA` and `locking_mode = EXCLUSIVE`. Not in WAL mode, as the
runner's ledger is: better-sqlite3 is built so that a power loss in WAL mode can drop the last commit, which can be the payout row.

## What it does not guarantee

- **A network share.** Everything here was tested on a local disk. SQLite's locks and its syncs are only as good as the file
  system's: never an SMB share, and an NFS share only after the crash and lock tests pass on it. The lease file is for hosts on one machine.
- **Power loss.** No test cuts the power. What is known is the order of the calls to the system: the journal, the ledger and
  the emptied journal are each synced before the bank is called. A disk that says "synced" too early undoes that.
- **An older copy put back.** A whole, valid, older file is accepted. The engine's own guards then apply: the payout files kept in the
  cloud's database, and the bank looked up by request id. Put back together with an older `cloud.sqlite`, they know no more than it does.
  Copy the folder only while the host is stopped, `-journal` files included.
- **Mail and webhooks once a lease is lost.** They go out over plain `fetch` and are not held back by it; the process ends at once.
- **A ledger that was refused at the start.** One that only another process held is tried again by itself, after two seconds and then
  later each time, at least every five minutes, and its alarm is set then. One that is damaged, gone, empty or another company's is logged
  once (`node_host_ledger_refused`) and not tried again: a person has to judge it. Put right, it opens at the next call or the next start.
- **A full disk.** A write it refused may be a payment's time. The call fails and says so, and the company's file is closed and opened anew
  once none of its calls is under way, again and again (at least every five minutes) until there is room; then the time is kept again. The
  payment can be late, never made twice. A start while the disk is full goes the same way.
- **Being up.** One process, no standby. After a crash the next host waits until the lease is over, up to a minute.
- **Many companies.** Every company with a file stays open in this one process, and one that computes for long holds up the
  others; a minute without a renewal ends the host. At the start every file is read through, one after the other, with the lease
  renewed in between; one file that takes most of a minute alone still ends the start. Every engine
  then opens at about the same moment, and stays: memory and the time a start takes grow with the number of companies. Not measured.
- **Encryption.** The files are as private as the disk and the folder's rights (made for its owner only). The engine encrypts
  its documents only when the sealing key is set, as in the Worker.
