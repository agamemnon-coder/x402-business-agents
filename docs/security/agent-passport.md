# Agent passports, agent-to-agent receipts and Know Your Agent

AI agents will spend a company's money: on software, on suppliers, and on other companies' agents. Whoever an agent
pays needs an answer to three questions before it accepts: who owns this agent, what is it allowed to spend, and who
said so? Purser answers them with three signed documents anyone can check offline (`src/agentpass/passport.ts`,
`test/agent-passport.test.ts`). Test money only.

## The passport: the CFO's spending authority, carried by the agent

A passport says what one agent may spend without asking:
- per payment, per day and per month, in integer cents and one currency;
- from when until when;
- optionally only to listed payees (by SHA-256 of the payee's id) or in listed categories.

It carries:
- the agent's own hybrid key (Ed25519 + ML-DSA-65);
- the company's key;
- the CFO's passkey;
- where the agent asks when a payment is over a limit.

It is signed twice:
- **by the company**, with its composite key (Ed25519 and ML-DSA-65, context `purser.agent-passport/v1`);
- **by the CFO's passkey**, over the passport's SHA-256. The challenge is Purser's one decision challenge, `SHA-256("purser/approve/v1" ‖ hash)`, so it goes through the same check as every CFO decision (`src/passkey/storedSignature.ts`). The passport's bytes name their own schema, so its hash is never a payment's terms hash.

A passport that does not verify grants nothing. Each of these is refused:
- one changed cent;
- another company key, or a pinned key that differs;
- a missing ML-DSA half (a downgrade);
- the CFO's signature over another passport;
- not yet valid, expired or revoked.

## A spend request: within, or ask the CFO

To pay, the agent signs a request with its own key (`purser.agent-spend/v1`). The request names:
- the passport's hash;
- the payee;
- the amount;
- a fresh nonce;
- the time.

The receiver runs `checkSpend`, which gives one of three answers:
- **within:** the receiver may accept. The answer includes what is left today and this month.
- **needs_cfo:** the payment is over a limit for one payment, the day or the month. The agent asks Purser at the passport's URL. The CFO gets a notification on the phone and signs the exact terms with Face ID, through Purser's own approval and execution guard (money-path invariants 1 and 2). A passport never grants anything above itself.
- **refused**, for any of these:
  - the agent's signature fails (another key, or one changed cent);
  - the request names another passport;
  - a replayed nonce;
  - a time outside the five-minute window;
  - another currency;
  - a payee or category the passport does not allow;
  - what was spent already is unknown.

## Agent-to-agent receipts

After a payment, the paying company signs a receipt (`purser.agent-receipt/v1`) covering:
- the payer's passport hash and agent;
- the payee (and the payee's passport, when it has one);
- the amount;
- the terms hash;
- the payout id;
- whether the passport or the CFO's passkey approved it.

Both sides keep the receipt, and either can verify it later. One changed cent, or another key, is refused.

## Know Your Agent (KYA)

A KYA card, signed by the company (`purser.agent-kya/v1`), says:
- who owns the agent (the company, and its key id);
- the agent's key id;
- the passport's status (active, revoked or expired), currency, per-payment limit and end date;
- the agent's track record: payments made, how many were approved within the passport and how many by the CFO, how many were refused, and disputes;
- that above the passport the CFO signs the exact terms with a passkey.

KYA is to an agent what Know Your Customer is to a person.

## What is built and what is next

Built and tested (offline library):
- issuing, verifying and revoking passports;
- spend checks;
- receipts;
- KYA cards.

Next:
- Purser Cloud routes to issue a passport through the CFO's passkey and to revoke it;
- the public KYA lookup;
- the spend-check endpoint for receivers;
- an over-limit request becoming a proposal that notifies the CFO's phone;
- the pilot's pages.
