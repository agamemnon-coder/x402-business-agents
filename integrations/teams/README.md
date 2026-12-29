# Purser's app for Microsoft Teams

The files of the app: what it is, its two icons, its Dutch words, and Microsoft's own schema to check them against. Teams hosts nothing of it: the tab and the
messages come from a Purser server of your own (`cloud/node-host/azure/teams*.ts`). A sandbox: test money and made-up invoices only.

It shows an owner or CFO what waits for them, and sends one message for each payment that changes along with it. **Nothing in Teams approves, pays or
changes anything.** You sign in Purser, in your own browser, with your passkey.

```sh
npx tsx scripts/teams-package.ts --host purser.example.com --client-id <application id in Entra>
```

makes `purser-teams.zip` for that one server. The steps around it, what it costs, what it may see and what it does not protect:
[infra/azure/services/teams.md](../../infra/azure/services/teams.md). No server switches it on yet; that page says what is missing.

| File | |
|---|---|
| `manifest.json` | The manifest, version 1.31, with places for the server, the registration and the app's id. The script fills them in |
| `nl.json` | The Dutch name, description and name of the tab |
| `color.png`, `outline.png` | 192 and 32 pixels, drawn from `docs/assets/brand/purser-mark.svg` by `npx tsx scripts/teams-package.ts icons` |
| `schema/` | Microsoft's schemas of the manifest and of its translations, from `developer.microsoft.com/json-schemas/teams/v1.31/`, fetched on 29 December 2026 (MIT, © Microsoft Corporation) |
