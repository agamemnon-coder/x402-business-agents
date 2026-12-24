# Check a Purser webhook

Two files to copy, with no package to install: [`check.mjs`](check.mjs) (Node 18 or later) and [`check.py`](check.py)
(Python 3.9 or later). With the TypeScript SDK's source in this repository, `verifyWebhook` does the same check.

1. In Purser Cloud, Connections, Signed webhook: save your https address and keep the secret it shows once.
2. Set `PURSER_WEBHOOK_SECRET` where your receiver runs, and call the check with the raw body.
3. Press "Send a test" in Purser Cloud.

Answer 200 when you have handled an event, and to one you already handled. Any other answer makes Purser send it again,
with the same id: after 5 minutes, 30 minutes, 2, 6 and 24 hours. Events can arrive late and out of order.

An event only asks you to look: read the invoice or proposal again with your own key before you act on it.
`test/webhook-check.test.ts` runs both files against events Purser Cloud signs.
