# Purser's app for Microsoft Teams, Outlook, Word, Excel and PowerPoint

The files of the app: what it is, its two icons, its Dutch words, and Microsoft's own schema to check them against. Microsoft hosts nothing of it: the tab, the
pane and the messages come from a Purser server of your own (`cloud/node-host/azure/teams*.ts`). A sandbox: test money and made-up invoices only.

It shows an owner or CFO what waits for them, in Teams, Outlook and the Microsoft 365 app, and sends one message in Teams for each payment that changes along with it. It answers `due`, `stopped` and `why <number>` to the asker alone, can show payment day in a group chat, asks a colleague for their key beside a meeting, and brings `=PURSER.DUE()` and others to Excel (the last four not yet run at Microsoft). With
`--office` it also has a button in Outlook, Word, Excel and PowerPoint that hands in the invoice that is open, or a whole pile. **Nothing in it approves or pays.** You sign in Purser, in your own browser, with your passkey.

```sh
npx tsx scripts/teams-package.ts --host purser.example.com --client-id <application id in Entra> [--office]
```

makes `purser-teams.zip` for that one server. The steps around it, what it costs, what it may see and what it does not protect:
[infra/azure/services/teams.md](../../infra/azure/services/teams.md).

| File | |
|---|---|
| `manifest.json` | The manifest, version 1.31, with places for the server, the registration and the app's id. The script fills them in |
| `nl.json` | The Dutch name, description and name of the tab |
| `office.json`, `office.nl.json` | What `--office` adds: the pane and its button in the four programs, the two rights it asks for (the mail and the document that are open), and the words that go with them |
| `outlook.json`, `outlook.nl.json` | The same for Outlook alone (`--outlook`), with the one right "read item" |
| `color.png`, `outline.png` | 192 and 32 pixels, drawn from `docs/assets/brand/purser-mark.svg` by `npx tsx scripts/teams-package.ts icons`, which also draws the button's three (`cloud/node-host/azure/teamsIcons.gen.ts`) |
| `schema/` | Microsoft's schemas of the manifest and of its translations, from `developer.microsoft.com/json-schemas/teams/v1.31/`, fetched on 29 December 2026 (MIT, © Microsoft Corporation) |
