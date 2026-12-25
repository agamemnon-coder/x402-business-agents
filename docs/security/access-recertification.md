# Access recertification (P22-006)

**Every quarter**, and when someone leaves:

| What | Who reviews | How |
|---|---|---|
| Purser Cloud owners, CFOs, approvers per company | that company's owner | Settings → People: remove anyone not current; approval keys per person |
| Platform admin keys (`ADMIN_KEYS`) and admin passkeys | the maintainer | each entry's id, scopes and expiry; entries expire within 90 days anyway |
| API keys and connector tokens | each company's owner | Settings → Keys and Connections: revoke unused |
| GitHub collaborators, Cloudflare and Google accounts | the maintainer | account member lists; the rule is a hardware-key second factor on each: look, and write down what was seen |

**Separation-of-duties conflicts** to look for: the same person adding a supplier contact, confirming its call-back
and approving the payment (allowed today, an open decision); one person holding every approval key of a company.
Record the review: date, reviewer, what was removed.

## Reviews

One row per review, the newest last. The company desk counts a quarter from the last date here
([company-desk.md](../growth/company-desk.md)). No names of people who were removed: how many, and from what.

| Date | Reviewer | What was removed |
|---|---|---|
| *none yet* | | |
