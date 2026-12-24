<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# The sealed export

**A company takes its books, invoices and evidence out as one encrypted file that opens without Purser, or gives its accountant a file that only that accountant's key opens.**

[Take it out](#take-it-out) · [For an accountant](#for-an-accountant) · [Who can read what](#who-can-read-what) · [The format](#the-format) · [What a message says](#what-a-message-says) · [Limits](#limits) · [Check it](#check-it)

</div>

## Take it out

In Purser Cloud, an owner signed in with a passkey opens **Records, Your data**.

1. Take the passphrase Purser proposes (125 random bits), or choose one of at least 16 characters. Only the
   plainest guesses are refused (rows of keys, counts, a few common words): a short one of your own can still be weak. Write it down and
   keep it away from the file. **Whoever loses it cannot open the file, and Purser cannot help.**
2. If the browser can do it, tick the box to let one of your passkeys open the file too. A passkey is never the only way in.
3. **Seal and save.** The browser fetches the export, compares every part and every document with its SHA-256,
   encrypts all of it and saves one file, `purser-export-<day>.purser-sealed`. Nothing unencrypted is saved.
4. Read the moment the page gives. Purser makes one export a day at most: if one was still open, that one is sealed, and
   the page says that what changed since is not in it.
5. **Save the opener**, `purser-opener.html`, beside it. The page shows the SHA-256 of both files; write those down.

To open it, on any computer, without the internet and without Purser: open `purser-opener.html` in a browser, choose the
file, type the passphrase. The opener checks everything first and only then shows the files, with a button that saves
them as a zip. A file with a passphrase does not prove who made it, and the opener says so: do not trust one that
someone else sent you. A wrong passphrase, one changed byte or a cut file: refused, and nothing of the contents is shown. What
you save from the opener is no longer encrypted.

Inside: every table of the company as Purser holds it (`books/`), the manifest Purser signed, the documents
(`documents/`, named by their SHA-256) and `READ-ME.txt`, which also names each document Purser no longer had. A new
Purser can take these books in again (`cloud/src/restore.ts`).

## For an accountant

1. The accountant opens Purser's opener (`/open-export`), makes a key under a passphrase of their own and saves two
   files: the **key file**, which stays with them, and the **public file**, which goes to the company.
2. An owner adds the public file on Records, Your data. The key waits.
3. The owner **calls the accountant on a number they already know**, asks for the code on the accountant's screen and
   types what they hear. The page never shows the code it expects. Another code: refused, and every owner is told.
4. In the same call the owner reads out the company's own code. The accountant types it with every file: a file that
   another company signed is refused.
5. **Seal the books for them.** The accountant opens the file with their key file, its passphrase and the company's code.

Another key for the same accountant is a new key: added by a person, waiting, and checked by phone again. When it is
checked, the earlier key **under the same name** is removed; a key under another name stays until someone removes it. The
page shows the code of every checked key, to compare with the accountant's own screen. Purser signs each check with a key
that is not in the database, so a key changed, added or set back to checked there by hand is not used; only a whole old
row, signature included, put back from an earlier copy would pass. Each step needs a signed-in owner's fresh passkey
check, never an API key, and is told to every owner.

The file has the suppliers, invoices, payments, transactions, documents and journal. The list of people, the sign-ins, the
audit log, the security events and the settings stay out. A name can still be in it: an invoice says who approved it. The
signed manifest names every part of the full export with its number of rows, also the parts that are not in the file.

## Who can read what

| Who | What they can read |
|---|---|
| Purser's server | The company's books and invoices **while it works on them**, and what it needs to make the export. The export's parts are on Purser's servers for a day at most. It never gets the passphrase or the accountant's key. One caveat for a file a passkey opens too: a passkey answers to Purser's own web address, so a harmful Purser page that also had the file could ask it |
| Someone who finds the file | That it is a Purser export, whether it is for the company or an accountant, the day, the size, and a passkey's id or the fingerprint of the accountant's key. No company name, no amount |
| The accountant | The books and documents sealed for them, for as long as they keep the file. Removing their key stops new files, not files they already have |
| The browser that seals | Everything, while the page is open: a harmful browser extension could read it too |

A SHA-256 is a **fingerprint**: it shows that something did not change. It hides nothing and is never encryption.

## The format

`PURSER-SEALED-EXPORT/1`, in [src/sealedout/seal.ts](../../src/sealedout/seal.ts). Every cipher is the browser's own
(WebCrypto) or `@noble`'s; the file format around them is Purser's own and has had no outside review.

| Part | What is used |
|---|---|
| Contents | AES-256-GCM in segments of 1 MiB, under a random key made for this one file. A segment's nonce is its number and whether it is the last, so none repeats, and none can be moved, left out or cut off |
| Header | Readable, and bound to the keys: with one byte of it changed, nothing opens. A 32-byte commitment to the key is compared first, so a file has one content only |
| Passphrase | PBKDF2-HMAC-SHA-256, **1,200,000** iterations, a random 32-byte salt. The [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html), read on 24 December 2026, asks for at least 600,000; twice that, because a file can be guessed at offline for years. It is the only slow derivation every browser has built in |
| Passkey | The WebAuthn PRF extension, on an input of this file's own. It works only on Purser's own web address, so it stands beside the passphrase and never alone: refused when sealing and when opening |
| Accountant | X25519 **and** ML-KEM-1024 (FIPS 203) combined by HKDF over both secrets, both ciphertexts and both public keys: both must break before the file opens without the key |
| Sender | Inside the encrypted part, a statement signed with Ed25519 **and** ML-DSA-65 (FIPS 204), the pair Purser signs its export manifests with today; both must verify. It names the file, the company, the accountant's key and the SHA-256 of the contents, so a file cannot be passed on as if it were made for someone else |
| Files inside | A list with each file's path, size and SHA-256, checked before anything is shown. Only names and kinds of file Purser itself writes (no programs); a supplier's own file, XML included, is as they sent it, so open it with the same care as their mail; a supplier's file name never names a file |

A file that asks for another method, fewer iterations or an unknown field is refused. A later version gets a new first
line; version 1 stays readable, held by files kept in `test/fixtures/sealed-export/`.

The first part of the file says in plain words what opens it: `needs`: "passphrase", "passphrase or passkey" or "the
accountant's own key".

## Who can take the whole export

A signed-in owner, after a fresh passkey check. An API key cannot, whatever its scopes, until an owner allows it for that
one key with their passkey (Settings, API keys); it can then make the staged export only. Every owner is told. Reading
single records with a key works as before.

## What a message says

What leaves Purser Cloud by mail, push, chat, webhook or log says as little as it can. Titles and subjects name
no supplier, amount or account number. The text of an approval alert, of an agent's request and of the second-channel
confirmation does name the payee and the amount, on WhatsApp and ntfy too, where a phone can show it; the confirmation
also the account's last four, because its whole use is that a person compares the terms somewhere else. A company's
webhook and chat events carry amounts. Security events sent to a company's webhook and evidence store lose suppliers' and people's names, account digits and
mailbox codes
([cloud/src/outwardDetail.ts](../../cloud/src/outwardDetail.ts)). Logs drop amounts, addresses and keys
([cloud/src/log.ts](../../cloud/src/log.ts)). An archived file is asked for by an id, and a search by a header, so neither
puts a supplier, a number or an amount in an address.

A test holds the rest: [test/data-guard.test.ts](../../test/data-guard.test.ts) reads the whole schema and fails when a
column that can hold personal or bank data is not named in
[test/data/stored-columns.json](../../test/data/stored-columns.json) as sealed, a fingerprint, or plain with a reason;
and when a log line gets a field nobody judged.

## Limits

- **The passphrase is the lock.** PBKDF2 needs no memory, so someone with many graphics cards is slowed less than by
  Argon2id, which browsers do not have built in. The proposed passphrase does not depend on that; a short sentence of
  your own does.
- **Purser signs for the company.** The sender's statement says that Purser signed it for an owner who had just passed a
  passkey check. It is not that person's own signature. When Purser Cloud's signing secret is replaced, the company's
  code changes and it is read to the accountant again. Once the old secret is gone too, Purser cannot confirm earlier
  checks: the page says so, and each accountant's key is added and checked again.
- **Size.** One sealed file holds at most 512 MB and 20,000 files.
- **The page comes from Purser.** The page that seals is served by Purser Cloud, so its code has to be trusted at that
  moment; so does the list of accountants' keys it gets from Purser, which is why it shows their codes. The opener can be
  kept, and its SHA-256 compared: save it with the button, because a copy of the page `/open-export` has one line more.
- **The phone call is a person's work.** Purser cannot see whether the call took place; it only asks for the code and
  never shows it.
- **512 MB** is the most a browser seals at once. A larger company uses the staged export
  ([docs/cloud.md](../cloud.md)).

## Check it

```sh
npx vitest run test/sealed-out.test.ts test/sealed-export-page.test.ts test/cloud-accountant-keys.test.ts   # the format, the pages, the accountant's keys
npx vitest run test/sealed-export-drill.test.ts   # the drill: export, lose the company, open, compare every hash, restore
npx vitest run test/data-guard.test.ts test/outward-less.test.ts   # what is stored, logged and said
npx tsx test/browser/sealed-export.check.ts   # the same drill in Chromium, the opener offline from the disk
npm run sealed:build   # builds the module and the opener again after a change in src/sealedout/
```
