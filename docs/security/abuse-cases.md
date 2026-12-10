# Abuse-case catalogue and design review (P01-016)

Every new feature's PR fills the threat-model section by asking these questions; a "yes" needs a refusal test.

| # | Abuse case | Question for the feature |
|---|---|---|
| A1 | Approve without the CFO | Can it lead to a payment without the passkey over the exact terms? |
| A2 | Change after signing | Can anything a signature covers change after it? |
| A3 | Pay twice | Can a retry, restore or race send the same bill twice? |
| A4 | Cross tenant | Does every query and route carry the tenant id? |
| A5 | Trust a message | Does a webhook body, invoice text or model output decide anything? |
| A6 | Leak a secret | Can a key reach code, a log, a model or a bundle? |
| A7 | Loosen quietly | Can a limit or check be lowered without a fresh passkey and an audit row? |
| A8 | Lock out | Can a failure leave the company unable to stop or recover? |

**Design review:** a change to the money path also gets a money-path-reviewer pass and a person's review before merge
(CLAUDE.md, GOVERNANCE.md); the PR records both.
