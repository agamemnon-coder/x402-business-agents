# Runbooks: Purser Security's bad days

**What to do, in order, when something has gone wrong: each runbook says how you notice, the first hour, what holds
while you work, and how you know it is over.** Test money only. The general incident runbook, with the emergency stop
and every alarm, is [docs/runbook.md](../../docs/runbook.md); these are the security cases on top of it.

| Runbook | When |
|---|---|
| [key-compromise.md](key-compromise.md) | A key, token or secret may have leaked |
| [cloudflare-account-compromise.md](cloudflare-account-compromise.md) | Someone else may hold Purser Cloud's Cloudflare account |
| [model-compromise.md](model-compromise.md) | A model, an agent or a research run acts outside its rules: prompt injection, a hostile output, a scope breach |
| [quantum-break.md](quantum-break.md) | An algorithm family is broken, or about to be: the kill-switch |
| [lost-passkey.md](lost-passkey.md) | An approver's passkey (or phone) is lost or stolen |

Every runbook keeps the money path's rules: no model, agent or tool approves, pays, changes a limit or rotates a key;
a person does, through the step the runbook names. The command centre (Purser Cloud, Settings, Purser Security) shows a
company's runtime signals while you work; `npm run purser-security` shows the repository's posture.
