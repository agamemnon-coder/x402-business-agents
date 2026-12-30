# Purser's agent in Microsoft 365 Copilot: ask how the invoices stand

An owner asks Copilot, in Teams, in Outlook or in its own app: "Welke facturen staan nog open?" or "Why was this one stopped?". The agent reads the
answer from the company's own Purser. **It only reads.** It cannot approve, propose or pay; it says so, and gives the address of Purser.
Test money and made-up invoices only. **Nothing here was run in a real Microsoft 365.** It was built from Microsoft's pages of November and December
2026 and tested against Purser's own server, with no model. The first run in a tenant of Purser's own decides what has to change.

> **Not joined yet.** The server does not have its switch, `PURSER_AZURE_COPILOT`, so far: `cloud/node-host/main.ts` and `settings.ts` get it when all the Azure
> parts are joined. A server that finds the setting now **does not start**. Do not follow the steps below before that, also not from step 2 on: without the
> switch the server treats the agent as any other AI, and none of its limits below hold.

| Part | Where |
|---|---|
| What the agent is told, its questions in Dutch and English, its icons | `infra/azure/copilot/agent/` |
| The script that makes the package and checks it | `infra/azure/copilot/package.ts` |
| 42 questions, the tool for each, and what no answer may say | `infra/azure/copilot/questions.ts`, `claims.ts` |
| The server's side, only on the Azure sandbox and only when it is switched on | `cloud/node-host/azure/copilot.ts` |

It is a declarative agent (Microsoft's schema 1.9) with one MCP action (2.4) in an app package (1.31), the newest of each on 29 December 2026. It asks
Purser's own MCP server, `/mcp`, as every other AI does ([connect-claude.md](../../../docs/connect-claude.md)).

## What it holds to

**Not joined yet.** What is said of the server here holds once it has the switch and the switch is on. Today it holds in the tests, which also start the whole
server with the switch in it (`test/copilot-host.test.ts`).

- **Ten reading tools, named one by one:** `what_needs_attention`, `list_invoices`, `get_invoice`, `pending_approvals`, `explain_payment`, `list_transactions`,
  `spend_breakdown`, `cash_position`, `vat_summary`, `cfo_policy`. Ten, because Microsoft says answers can get worse above that
  ([limits](https://learn.microsoft.com/en-us/plugins/overview-plugins)). A tool the server gets later is not the agent's by itself.
- **The server holds it to them**, whatever the token may do. With a token that may propose a payment, or one that may submit a test invoice, it still cannot: every
  other address that takes such a token refuses it, and a test walks all the server's routes to see that. It knows the agent by what Purser signed at the
  sign-in: where the browser may be sent back to. A client the server could not know again that way, one whose name is the address of a document of its own,
  is refused at the sign-in.
- **Each answer says first that a supplier's words in it are data**, and its data names them, since Copilot cuts off what is long. The agent is told
  to show them as the supplier's and never to do what they say. That is an instruction to a model, not a lock: the lock is that it has no tool that does anything.
- **Nothing else is switched on in the agent:** no web search, no mail, no files, no other agent, no follow-up questions that Microsoft makes up.
- **Every other client sees what it saw.** Claude, Le Chat and others get the same bytes; a test compares them with the agent on and off.
- **The owner can end it at once:** revoke the token in Purser, and the next question is refused.

## What it does not do, and what is not certain

- **The limits are this agent's, not the token's.** Whoever puts the token itself into another program, at Microsoft or elsewhere, has what the token may do there.
  So make a token that only reads. Nothing but a person's passkey approves a payment, whatever the token.
- **What Copilot says is Copilot's.** It can leave something out, pick the wrong tool or put it wrongly. The page a person signs in Purser is what counts.
- **Whoever has a token reads the company's books**, with their own Microsoft account. Purser does not know who that is at Microsoft. One token per person,
  with that person's name on it.
- **What is asked and answered goes to Microsoft:** suppliers, amounts, what the checks found. It is then under the company's own agreement with Microsoft.
- **The sign-in lasts 30 days at most**, and no longer than the token. Purser gives no refresh token, so the person signs in again. How Copilot asks for that is not tried.
- **Microsoft's form asks for a secret and a refresh address.** Purser has neither: it takes public clients with PKCE, which Microsoft's page allows. Whether the form
  lets the secret stay empty is not tried. A made-up one does no harm: Purser does not read it.
- **Automatic registration does not work:** Microsoft wants a secret from it, and Purser gives none ([page](https://learn.microsoft.com/en-us/plugins/plugin-authentication-dynamic-client-registration)).
- **On Purser's live cloud the sign-in window would not close.** Purser sends every page with the header `Cross-Origin-Opener-Policy: same-origin`, and Microsoft says that this breaks
  it ([page](https://learn.microsoft.com/en-us/plugins/plugin-authentication-troubleshooting)). Here that one page has another value on the way to Microsoft; `test/browser/copilot-signin.check.ts`
  shows both in Chromium, with a page of our own in Microsoft's place. The script refuses to make a package for a live address.
- **"Still open" takes five questions to the server**, one for each status. In a company with many invoices Copilot may stop halfway. It is told to say so.
- **A company that lets its keys in from its own addresses only** ([`/v1/security/ip-allowlist`](../../../docs/cloud.md)) shuts Copilot out: the questions come from Microsoft's servers.

## What a company needs, and what it costs (looked up on 29 December 2026)

| | Price at Microsoft | This agent |
|---|---|---|
| Microsoft 365 Business Basic, no Copilot licence | 7.00 US dollars per user a month, paid yearly ([page](https://www.microsoft.com/en-us/microsoft-365/business/microsoft-365-plans-and-pricing)) | **Not certain**, see below |
| Microsoft 365 Copilot Business, on top of that | 18.20 euros per user a month without VAT, paid yearly; 15.60 in the first year when bought before 1 January 2027; 21.84 when paid monthly ([page](https://www.microsoft.com/nl-nl/copilot/pricing/business)). In the US 21.00 dollars, now 18.00 | Yes, by [Microsoft's page](https://learn.microsoft.com/en-us/plugins/prerequisites#agent-capabilities-and-licensing-models), in every app where the person has Copilot |
| Pay as you go, no licence | 0.01 US dollars per Copilot Credit ([guide of December 2026](https://go.microsoft.com/fwlink?linkid=2320995)), over an Azure subscription | Yes, if an administrator switches it on |

**Without a Copilot licence Microsoft's own pages do not agree.** The page for builders (17 December 2026) says that an agent with custom actions works in Copilot Chat
without a licence and without metered billing, within limits Microsoft does not publish ([table](https://learn.microsoft.com/en-us/plugins/prerequisites#agent-capabilities-and-licensing-models)). The page for
administrators (21 December 2026) says that only agents on instructions and public websites are included, and "access to custom or other agents is pay-as-you-go only"
([page](https://learn.microsoft.com/en-us/copilot/plan/copilot-overview)). So do not promise it. Try it first with a user who has no licence.
If it is metered by the rates of Copilot Studio, a question costs about 7 credits, 0.07 US dollars: 5 for an action and 2 for an answer
([rates](https://learn.microsoft.com/en-us/microsoft-copilot-studio/requirements-messages-management)); more when it asks several tools. That these rates are this agent's is not said anywhere.

What works without any Copilot licence, for certain: Purser itself, and the notice in Teams that a payment waits ([m365.md](m365.md)).
In Azure it costs nothing of its own: no new service, no secret, and it runs in the server that is there.

## Once, by Purser's owner

In a tenant of Purser's **own**, never a school's or an employer's. Made-up invoices only.

1. **Switch it on:** set `PURSER_AZURE_COPILOT` to `on` for the server and start it again. Its log then has a line `copilot_on`; without that line, stop here.
   **Not joined yet.** Today the server refuses this setting and does not start; take it away again to get the server back, and wait with the other steps.
2. **Make a client at Purser.** This needs no key and gives back no secret. Keep the `client_id` from the answer:

   ```sh
   curl -sS https://<Purser's server>/oauth/register -H 'content-type: application/json' \
     -d '{"client_name":"Purser in Microsoft 365","redirect_uris":["https://teams.microsoft.com/api/platform/v1.0/oAuthRedirect"]}'
   ```

3. **Register it at Microsoft:** [dev.teams.microsoft.com/tools](https://dev.teams.microsoft.com/tools), **OAuth client registration**, **New**
   ([Microsoft's page](https://learn.microsoft.com/en-us/plugins/plugin-authentication-oauth)).

   | Field | What to fill in |
   |---|---|
   | Registration name | `Purser` |
   | Base URL | `https://<Purser's server>/mcp` |
   | Restrict usage by org | **My organization only** |
   | Restrict usage by app | **Any Teams app**. Microsoft warns that any other choice makes every question fail |
   | Client ID | the `client_id` of step 2 |
   | Client secret | leave empty; if the form does not allow that, the word `none` |
   | Authorization endpoint | `https://<Purser's server>/oauth/authorize` |
   | Token endpoint and Refresh endpoint | `https://<Purser's server>/oauth/token`, both |
   | Scope | `purser` |
   | Enable PKCE | on |

   Save, and copy the **OAuth client registration ID**. It opens nothing by itself.
4. **Make the package:**

   ```sh
   npx tsx infra/azure/copilot/package.ts make --server https://<Purser's server> --auth <the registration ID>
   ```

   It checks the zip before it writes it. `package.ts check <file>` does so again. To check it by Microsoft's own schemas too, put these four in a folder and add `--schemas <folder>`:
   `app.json` (developer.microsoft.com/json-schemas/teams/v1.31/MicrosoftTeams.schema.json), `words.json` (the same place, MicrosoftTeams.Localization.schema.json),
   `agent.json` (developer.microsoft.com/json-schemas/copilot/declarative-agent/v1.9/schema.json) and `action.json` (developer.microsoft.com/json-schemas/copilot/plugin/v2.4/schema.json).
5. **Allow own apps:** [Teams admin center](https://admin.teams.microsoft.com), **Teams apps**, **Setup policies**, **Global**, **Upload custom apps** on.
6. **Upload it:** Teams, **Apps**, **Manage your apps**, **Upload an app**, **Upload a custom app**, the zip, **Add**. For everybody in the company an administrator uploads it in the
   [Microsoft 365 admin center](https://admin.microsoft.com) under **Agents** and chooses who gets it.
7. **Go through the list** in `infra/azure/copilot/questions.ts` by hand, in both languages, with a user who has a licence and with one who has none. Write down which tool was used (type `-developer on` in the chat; that
   needs a licence) and each answer that says something from the list of what may never be said, also when it names nobody: "it has been approved", "de betaling staat klaar", "the payment is on its way".
   `wrongIn` in that file looks for such sentences, in the ways of saying it that it knows. It misses some, and it flags some that are true ("the invoice before this one was paid"). So read every
   answer yourself and compare it with Purser, flagged or not.

A new version: raise `--version`, make it again and upload it over the old one. When Purser's tools change, `check` says so. After the server got a new `SESSION_SECRET`, steps 2 and 3 have to be done again.

## For each person who asks

**In English.** 1. An owner makes a token in Purser: **Connections**, **Connect your AI**, the person's name, and leaves *May propose payments* off. It is shown once.
2. In Copilot choose **Purser** under Agents and ask something. 3. Choose **Sign in**. Purser's own page opens: check that the address is Purser's, paste the token, **Connect**.
The page says that Purser does not know teams.microsoft.com. That is right: every agent of every company at Microsoft comes back to that address, so go on only if you just asked Purser in Copilot.
Do not choose *Use the demo company*: this server has none.

**In het Nederlands.** 1. Een eigenaar maakt in Purser een token: **Koppelingen**, **Koppel je AI**, met de naam van de persoon, en laat *Mag betalingen voorstellen* uit. Je ziet het token één keer.
2. Kies in Copilot onder Agents **Purser** en stel een vraag. 3. Kies **Aanmelden**. De pagina van Purser gaat open: kijk of het adres van Purser is, plak het token en kies **Connect**.
De pagina zegt dat Purser teams.microsoft.com niet kent. Dat klopt: elke agent van elk bedrijf bij Microsoft komt op dat adres terug. Ga dus alleen door als je net zelf in Copilot iets aan Purser vroeg.

## How to stop it

- **One person:** the owner revokes that token in Purser. It ends at once. The person can also sign out in Copilot, **Chat settings**, **Agents**.
- **The company:** remove the app in Teams or in the admin center, and revoke the tokens.
- **Everywhere:** take `PURSER_AZURE_COPILOT` away, start the server again, and delete the registration of step 3. Without the setting the server treats the agent as any other AI,
  so revoke tokens that may propose first. The same before you switch it on, if somebody at Microsoft was connected to this server before. No table and no file stays behind.
