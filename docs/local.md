# Purser on your own computer

The whole of Purser's app on your own Windows, Mac or Linux computer: invoices, payments, suppliers, books, reports and the
Sandbox, with a company of your own. **Test money only:** the bank is made up and nothing here can pay anyone. You need no
key and no account, and after the install no internet. Back to the [README](../README.md).

## Start

You need [Node.js](https://nodejs.org) 22.20 or newer (or 24.5 or newer) and [git](https://git-scm.com). Open a terminal
(on Windows: Command Prompt, since PowerShell may refuse to run `npm`) and type:

```sh
git clone --filter=blob:none https://github.com/agamemnon-coder/x402-business-agents.git purser
cd purser
npm ci --ignore-scripts
npm run local
```

`--ignore-scripts` keeps npm from building the database part itself, which on Windows asks for Visual Studio: a ready one comes with it.

Your browser opens. Tick the terms, make your log-in with Windows Hello, Touch ID, your phone or a PIN (the page calls it Face
ID), and you are in. The Sandbox makes practice invoices, and you can drop in a PDF of your own: it stays on your computer.

- **Stop:** press Ctrl+C in that window. Windows may ask whether to end the batch job: answer Y.
- **The next time:** `npm run local` in the same folder. The same company opens, and you log in as you did before.
- **A newer version:** `git pull`, `npm ci --ignore-scripts`, `npm run local`. Your company stays.

## Where your data is, and how to remove it

| Computer | Folder |
|---|---|
| Windows | `%LOCALAPPDATA%\Purser` |
| Mac | `~/Library/Application Support/Purser` |
| Linux | `~/.local/share/purser` |

- `npm run local -- --fresh` starts over with a new company. It asks first; what it removes is gone.
- To remove everything, delete that folder and the folder `purser` you cloned, and the passkey for `localhost` in your computer's
  or browser's list of passkeys.
- `npm run local -- --data <folder>` keeps the data somewhere else, and `--port <number>` uses another port. If the port is in
  use, it says so and offers the next one.

Other people on the network cannot open it, and Purser itself sends nothing to anyone. On a Mac or Linux only you can read
the folder's files; on Windows that folder is your own user's. Nothing makes a backup: to have one, copy the folder while Purser is
stopped.

## Let LM Studio, or another AI program, read your books

An AI program that speaks MCP can read this company's books and, if you allow it, put a payment forward. It can never approve or pay:
that takes you.

1. In Purser: **Connections**, then **Connect your AI**, then **Make a token**. It reads only, unless you tick **May propose payments**.
2. Press **Add to LM Studio** (LM Studio 0.3.17 or newer) and confirm there.
3. In LM Studio, open a chat with a model that can use tools, such as Qwen, switch `purser` on, and ask: "Which invoices need me?"

Does the button do nothing, or do you use another program? Under it is the text for its `mcp.json`, with your token and address in it.
Give the model room for at least 8,000 tokens (its context length); 16,000 is better. Purser keeps what it sends here short for that:
all its tools take about 1,600 tokens, and a list of ten invoices about 400. LM Studio itself has not been tried on record:
`test/browser/local.check.ts` uses the link and the token with a client of its own.

## What is different from Purser Cloud

- **No AI reads the invoices.** Purser's own reader does, and the page says so.
- **You can do everything alone.** Purser Cloud asks a second person for some steps, waits ten minutes after a signature, and holds
  payments when its sanctions list is older than a week. Here one signature is enough, and an old list only warns.
- **A real bank account is never paid.** An invoice with a real IBAN is read and checked, and you can pay a practice copy.
- **Nothing goes out and no mail comes in:** no e-mail, alerts, webhooks, bank or bookkeeping connections. The Feedback button
  keeps your note on your own computer; nobody reads it there.
- **A lost log-in cannot be restored.** Only `--fresh` helps then.
- **Your phone cannot open it.** It is for the computer it runs on.

## If it does not work

It says in words what is wrong. The program's log is `purser.log` in the data folder. The page has to be at `http://localhost:…`:
passkeys do not work at `http://127.0.0.1:…`. How it is made: [`scripts/local/host.ts`](../scripts/local/host.ts), on the
[Node host](node-host.md).
