# Bills from a folder or mailbox

Purser Cloud can take in new bills from one folder in Google Drive, OneDrive, SharePoint or Dropbox, or from one mail
folder in Outlook or one label in Gmail. **Built, not tested live**: it has only run against stand-ins, and it is off
until the platform sets it up ([owner-setup.md](owner-setup.md), 1.13).

**For e-mail, start with forwarding** ([email-forwarding.md](email-forwarding.md)). It gives Purser no access to a
mailbox at all, and Purser can check who sent the message. Connect a mailbox only if forwarding is not possible.

## For a company: three steps

1. Connections, **Bills from a folder or mailbox**, **Connect**. An owner confirms with a passkey and signs in there.
2. Choose the folder with your bills, and confirm once more.
3. Put bills in it. Purser looks every five minutes.

Files that were already there stay out, unless you tick "Also take in what is already in it".

## What Purser does, and does not

- It reads that one folder, not the folders inside it, and never moves, changes or deletes anything there.
- Each file goes the way an upload goes: the same size limit (15 MB; an e-mail from a mailbox 10 MB), the same check of what the file really is, the
  same checks of the invoice. Nothing that comes in this way approves or pays anything.
- PDFs, photos and e-invoices are taken in. A saved e-mail (`.eml`) in a folder is refused: forward
  it instead. So is a Google document: save it as a PDF.
- **The CFO signs every bill that came in this way**, whatever the amount: code never pays one alone. Others can put files
  in your folder too, a supplier for example, so nobody at your company chose to hand it in. A check done again or a
  correction does not change this (`src/policy/fetchedBill.ts`).
- An invoice from a mailbox always waits for a person (`sender_unverified`): a connected mailbox has no result about the
  sender that Purser itself received.
- Each file is filed once. The invoice, and the card where it is signed, say which service and folder it came from. What was refused is listed with the reason.
- At most 5 files per company in each look, 500 files and 500 MB a day, and 2,000 files in the folder. The rest follows
  later; a fuller folder is refused when chosen.
- One bad file does not stop the others. Purser tries it five times, then gives up on it. A file the service or Purser
  could not deliver is tried for three days. Then the owners are told, once, and can press **Try again**.
- **A mail with several bills may stop halfway.** The bills that are in stay in; Purser brings in the rest at a later look.
  The list says how many are in and how many are not, with a link to each bill that is in, for example "2 bills are in, 1
  is not yet". When a try ended without an answer, the number that is not in is not known, and it says so. If Purser gives
  up, or the mail leaves the folder, the owners are told the same numbers.
- In a pilot each bill that comes in counts once against the month's invoices, however often its file was tried. A bill
  that was in Purser already does not count again.
- If the provider does not answer, Purser waits longer each time (5 minutes, up to 6 hours). If the permission has ended,
  the owners are told once and the card says to sign in again.
- **Disconnect** removes the tokens at once. Purser also asks Google or Dropbox to end the permission where that ends no
  other connection of the same account; Microsoft has no call for it. So always remove Purser from the apps in your own
  account there too, as the card says. The bills already in Purser stay.
- When the person who connected it is deactivated, gets another role or is erased, Purser stops reading and tells the
  other owners. One of them signs in again.

## The right asked, and why nothing smaller

Read from each vendor's own pages on 24 December 2026.

| Source | Right asked | What it covers | Why not smaller |
|---|---|---|---|
| Dropbox | An **App folder** app with `files.metadata.read`, `files.content.read` | Purser's own folder in your Dropbox, nothing else | This is the smallest [1] |
| OneDrive | `Files.Read` | The signed-in person's own files | `Files.SelectedOperations.Selected` needs an administrator; `Files.Read.Selected` is for Office file handlers only; the app folder right also writes [2] |
| SharePoint | `Sites.Selected`, `openid` | Only the sites an administrator gave this app | This is the smallest for a site; `Files.Read.All` would cover all [2][3]. `openid` tells which account signed in: an id, no name |
| Google Drive | `drive.readonly` | All files the person can see | See below [4] |
| Outlook | `Mail.Read` | The whole mailbox | `Mail.ReadBasic` leaves out the body and the attachments [2] |
| Gmail | `gmail.readonly` | The whole mailbox | `gmail.metadata` gives no body, and is restricted too [5] |

For OneDrive, Google Drive, Outlook and Gmail the permission is therefore wider than what Purser reads. That Purser
stays in the one folder is Purser's own rule, not the provider's; the card says so before you connect.

**Google Drive, `drive.file` with the Picker.** This right is smaller and needs no security assessment. It covers files a
person opens with the app or picks in Google's Picker. The Picker can let a person pick a folder, but Google's pages do
not say that files put in that folder *later* become readable [4]. Purser does not build on what is not written, so it
asks `drive.readonly`. If a live test shows otherwise, `drive.file` is the better choice.

**What Google asks for a restricted scope** (`drive.readonly`, `gmail.readonly`): verification, and a security
assessment at least every 12 months when data goes through a server, which it does here. Not needed for an app used only
inside one Google Workspace (Internal) or while testing [6].

**Microsoft:** none of the delegated rights above needs an administrator by itself, but people at another company usually
cannot consent to an app whose publisher is not verified [7]. For SharePoint an administrator gives the app `read` on the
site [3].

**Dropbox:** PKCE and `token_access_type=offline`. Purser's permission stays until it is withdrawn [1].

## How it is kept safe

- An owner's session and a fresh passkey start the connection, choose the folder and disconnect. Every owner is told, and
  each step is in the security log.
- The sign-in state is stored as a hash, belongs to one person at one company, works once, and ends after ten minutes.
- Tokens are sealed per company, never shown, logged, exported or restored.
- Calls go only to the provider's own hosts. A download may be sent on only to the provider's own file hosts, over https,
  without the token. A next page on any other host is refused.
- Names of files and folders, and all their contents, are data: shown as text, never followed.
- Purser does not look during a platform freeze, when a company is closed, or before its agreement is recorded.

Code: `cloud/src/sources/`, `src/workplace/`. Tests: `test/cloud-sources.test.ts`, `test/workplace-dropbox.test.ts`.

## Purser's own runner

`npx tsx src/cli/workplace.ts poll dropbox` (settings `PURSER_DROPBOX_*`) does the same for one Dropbox folder from your own machine, like Gmail, Drive, Outlook
and OneDrive ([workplace.md](workplace.md)).

## Sources

1. <https://docs.dropboxapi.com/dropbox-api/docs/oauth>, <https://www.dropbox.com/developers/reference/developer-guide>
2. <https://learn.microsoft.com/en-us/graph/permissions-reference>
3. <https://learn.microsoft.com/en-us/graph/permissions-selected-overview> (page of 26 February 2026)
4. <https://developers.google.com/workspace/drive/api/guides/api-specific-auth> (page of 3 September 2026),
   <https://developers.google.com/workspace/drive/picker/guides/overview>
5. <https://developers.google.com/workspace/gmail/api/auth/scopes>
6. <https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification> (page of
   18 November 2026), <https://support.google.com/cloud/answer/13464323>
7. <https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview>
