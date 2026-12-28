# Purser Cloud for your company's admins and approvers (P25-024)

**Roles.** Owner: people, settings, policy, supplier contacts. CFO/approver: approves payments above the limit with
their own passkey. AP clerk: invoices and call-backs, never approves or changes payees. Viewer: reads.

**For owners**
- Invite each person with their own role; never share a sign-in.
- Each approver enrols their own passkey; a new key waits 72 hours (cooling-off) and needs another key to vouch.
- Loosening a setting (a higher limit, call-back off) needs your fresh passkey; tightening is immediate.
- Remove a leaver the same day: Settings → People → **Deactivate**. Their sessions and API keys stop at once, their
  open invites are cancelled, they cannot sign in, and their approval keys are revoked: what they approved that has not
  been paid goes back for a new signature. **Reactivate** lets them sign in again with their passkeys; the keys revoked
  then stay revoked, and an approver enrols a new approval key. This is also the way when your only CFO lost their phone
  and has no second key: deactivate, reactivate, and then confirm their new key; it waits 72 hours. Their own e-mail
  address also leaves the payment alerts; Purser then lists who is still told (a phone number or a chat names no
  person): remove theirs under Alerts, and add the address again under Alerts when they are back. Erase a person only
  when their data must go.
- Change a role in the People table (the role list on their row). Their sessions end and the API keys behind them are
  revoked, and so are their approval keys, also when they become the CFO: they enrol a new one, which another
  approver vouches for and which cools off. Deactivating the CFO does not let an owner approve: nobody approves until the
  CFO is reactivated, erased or another CFO enrols. For the same reason the company's only CFO cannot be given another
  role: let a second CFO's approval key pass its 72 hours first, or erase them. Erasing the CFO waits 72 hours too, and
  the CFO is told and can stop it with their own passkey ([roles.md](../security/roles.md#taking-the-cfos-say-away)).
- Purser never lets the company lose its last owner who can sign in: you cannot deactivate or demote the last one,
  yourself included, until another owner with a passkey exists.
- Each of these (and the access review) asks for your passkey again, is told to every owner and recorded as a
  security event (Settings → Security events; `person.deactivated`, `person.reactivated`, `person.role_changed`).
- Review access regularly: the People table shows each person's last sign-in and status (active, invited,
  deactivated); **Export access review (CSV)** downloads person, role, created, last sign-in, passkeys, status
  and linked accounts.
- An invite that somebody else used first: press **Invite** again. A person without a passkey starts over: the account
  linked with the first invite stops signing in and its sessions end. For a person who has a passkey, press
  **Passkeys** on their row and remove the Google, Microsoft, GitHub or Apple account that is not theirs, and any
  passkey that is not theirs: whoever used the invite could also make a passkey with it. Removing an account also stops
  the person's open invites, so invite them again after it, not before. If in doubt, remove them all and invite the
  person again.

**Menu.** A pilot company's menu has **Your pilot** and **Sandbox** under Home. Onboarding progress (which checklist
steps your records show done, and what each open one still lacks) and the Pilot report are tabs of Your pilot. Each page of the menu
says in one sentence what it is for. Receivables, Agents and Tokenisation are not part of the pilot's accounts payable
and are left out of the menu; an owner shows them in Settings → Menu. The Airwallex page is not shown in a sandbox. Hiding
a page only changes the menu: nothing is switched off.

**Finding invoices.** On Invoices, search a supplier or an invoice number, sort by date, amount or due date, and
filter by status, supplier and dates. The totals are per currency; a total in one currency appears only when Purser
has recorded a rate for each other currency (from its FX advisor), and it says which rate and when. Without one there is
no converted total: Purser does not guess a rate.

**Paying several invoices.** On Invoices, tick the ready ones (at most 20) and choose **Pay selected**. Purser plans
each as on its own and makes one batch; the panel shows, per invoice, whether it is in the batch or why not. The batch
waits for the CFO's passkey over the exact terms of every line: nothing is paid before that, also below the limit.

**Sessions.** Owners and the CFO are signed out after 15 minutes without activity, accountants, viewers and AP clerks
after 30; nobody stays signed in longer than 8 hours. The console warns two minutes before. Approving a payment or
changing policy, people or keys asks for your passkey again however recently you used the console.

**For approvers (5-minute training)**
1. Read the amount, payee and IBAN on the approval screen, not in an e-mail.
2. The screen shows exactly the terms you sign; if anything differs from the invoice, reject.
3. A new or changed supplier account waits until someone called the supplier on a phone number you already had. An
   e-mail does not count: it can come from the fraudster.
4. If something feels wrong: **Stop all payments**, then tell the owner. It works at once; starting again takes your passkey.
