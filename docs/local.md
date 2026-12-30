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
ID), and you are in. Make practice invoices in the **Sandbox**, or put in a PDF of your own under **Invoices**: it stays on your computer. What comes of
them is in **Books**.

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

## Let a model on this computer do the work

A model you run yourself can read your invoices and answer questions about your books, with [Ollama](https://ollama.com), LM Studio or
another program that speaks the same language. Nothing leaves your computer. It never approves or pays: that takes you.

1. Start Ollama. Has it no model yet? Type `ollama pull qwen3.5:4b` in a terminal (about 3 GB); any other model works the same way.
2. In Purser: **Connections**, then the tab **Your AI**. Under **The AI on this computer** stand the models that are there, and what each
   can do. **Try it** has one read a few practice invoices and says how many fields were right and how long it took.
3. Press **Use this one**. From then on:
   - **Put in an invoice** (or the page **Invoices**, **Upload**): the model reads your PDF. A bar says that it is at work, and has a button for not waiting.
   - **Ask a question**, or **Ask Purser** at the top: "Which invoices need me?", "What is the VAT of this quarter?" It looks that up in your own books and says where it found it.
4. **Stop using it** gives the work back to Purser's own reader.

LM Studio: start its server (**Developer**, **Start server**), then **Look again**. Any other program: **Another program, or another address**.
Only an address of this computer is taken.

**What it reads, and what it does not**

| | |
|---|---|
| A PDF with text | The model reads it. Purser holds the reading to the invoice's own lines. Where the amount, the account or the number differs it asks once more, and then the invoice waits for you, with what differs |
| A scan | Only a model that sees pictures, up to 3 pages; a longer scan goes to no model, and the invoice says so. A scan always waits for you: one model is no second pair of eyes |
| Practice invoices | Purser's own reader, so that you do not wait for ten of them |
| It is away, too slow, or talks nonsense | Purser's own reader reads, and the invoice waits for you and says why |

The page of each invoice says which model read it. A question is answered from what the reading tools of Purser gave; a sentence with an amount that none of
them gave is left out, and the answer says that something was. A model that cannot call tools chooses from a list what Purser
looks up for it. Models that Ollama runs at its own company ("cloud") are not offered.

**How fast and how good.** Tried on 30 December 2026 with Ollama 0.40.26 on a busy computer with four cores and no graphics card, on practice
invoices of nine fields each:

| Model | Invoices | Fields right | One invoice |
|---|---|---|---|
| `qwen3:1.7b` | 4 | 35 of 36 | 2.5 to 4 minutes |
| `qwen3.5:4b` | 2 (the trial was cut off there) | 18 of 18 | a bit over 2 minutes |

A scan was not read within ten minutes there; Purser now waits up to twenty for pictures, and that was not tried again.
A graphics card and larger models were not tried. A model that cannot stop thinking out loud takes much longer; Purser drops those
thoughts and keeps none. Purser asks Ollama for the room a question needs (8,192 tokens, more for a long invoice) and sends nothing that would not fit.
To keep the computer quick while a model works, put `"threads": 3` in `ai.json` in the data folder.

## Let another AI program read your books

LM Studio, Claude Code or any program that speaks MCP can read this company's books and, if you allow it, put a payment forward. It can
never approve or pay. (Ollama by itself is no such program: use it as above.)

1. On the same page, under **Let another program read your books**, press **Make a token**. It reads only, unless you tick **May propose payments**.
2. Press **Add to LM Studio** (0.3.17 or newer) and confirm there.
3. Open a chat there with a model that can use tools, switch `purser` on, and ask: "Which invoices need me?"

Does the button do nothing, or do you use another program? Under it is the text for its `mcp.json`, with your token and address in it.
Give the model room for at least 8,000 tokens (its context length); 16,000 is better. Purser keeps what it sends here short for that:
all its tools take about 1,600 tokens, and a list of ten invoices about 400. LM Studio itself has not been tried on record:
`test/browser/local.check.ts` uses the link and the token with a client of its own.

## What is different from Purser Cloud

- **No AI reads the invoices until you choose one**, and then it is one on this computer. Until then Purser's own reader does, and the page says so.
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
