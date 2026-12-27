<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# How Purser uses AI

**What AI does at Purser, what it may never do, where you see it and how to switch it off.**

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by counsel | Published |
|---|---|---|---|---|---|
| The maintainer | 1.0 | 27 December 2026 | 27 June 2027, and when what it says changes | No | At `/ai`, always |

> [!IMPORTANT]
> **Not legal advice; not reviewed by counsel.** Transparency in the sense of Art. 50 of the EU AI Act, from [ai-act-classification.md](../ai-act-classification.md). The Dutch text: [ai-verklaring.md](ai-verklaring.md).

## 1. In short

1. At Purser, AI reads invoices and makes proposals. **Ordinary code checks every proposal.**
2. Above the limit Purser pays only after a person signs, with a passkey (Face ID).
3. AI can be wrong. That is why AI does not decide about your money.

## 2. What AI does

| What | Which AI | What still happens |
|---|---|---|
| Reading an invoice: who, how much, when | Claude, by Anthropic | Code adds the amounts up again and compares them with what is known |
| Checking an invoice and saying why it waits | Claude | Code decides whether it waits. AI can only be more careful |
| Proposing a ledger account | Claude | Someone at your company can change it |
| Proposing a payment | Claude | Code checks the limit. Above it a person signs |
| Answering your questions in Ask Purser | Claude | The answer is text. The chat can pay or approve nothing |

## 3. What AI may never do

Approve a payment. Raise a limit. Trust a supplier's bank account because an invoice says so. Follow orders written in an
invoice or an e-mail: to Purser that text is information, never an order.

## 4. Where you see it

When you talk to Ask Purser, it says that it is AI. Text that an AI wrote is marked, for computers too. In Purser Cloud you
see for each invoice what AI read and what code checked.

## 5. Your data

Claude runs at Anthropic in the United States. No AI is trained on your invoices without permission. How long Anthropic keeps
something is in the [privacy statement](https://purseragent.com/privacy-statement).

## 6. Switching it off

A company can switch Claude off in the settings of Purser Cloud. In the trial you choose **Read without AI**. Purser's own
code then reads your invoices, and no invoice text goes to Anthropic.

## 7. No decisions about people

Purser uses no AI to judge, recognise or follow people. If something is wrong after all, write to
**privacy@purseragent.com**. A person looks at it.

## See also

- [ai-verklaring.md](ai-verklaring.md): the Dutch text.
- [README.md](README.md): every template, its settings and where it is published.
