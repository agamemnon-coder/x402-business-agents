# The leak drill

Written by `npm run breach:drill -- --record` (`scripts/breach-drill.ts`) from `breach-drill.json`; do not edit by hand.

Three cases played on a local copy of Purser Cloud with made-up companies: a thief acts, then the breach desk is walked
to its last step. The times are the machine's. **They say nothing about how long a person needs**: nobody has been timed
yet. What a person still does is counted instead: the steps, and the places only they can fill in.

## Every run

| Run | Checks held | What was missing |
| --- | --- | --- |
| 1. 2026-12-24, before any repair. Two of the five were the drill's own mistakes: the count was right (it had seen the person the thief added), and the invitation had already expired. The key and the silence about it were real | 37 of 41 | A stolen laptop with an open session: the count for alder is the true number; A stolen laptop with an open session: a key made on the stolen session still opens the invoices; A stolen laptop with an open session: an open link still lets somebody enrol a passkey; A stolen laptop with an open session: nothing on the desk says a person and an address were added after the laptop went |
| 2. 2026-12-24, after the repair, and with a thief who also enrols a passkey | 44 of 44 | nothing the checks look for |

## The last run, step by step

### A stolen laptop with an open session

8 steps for the owner, 1 places to fill in by hand (Dutch drafts), 124 ms of machine time.

| Step | Times | Machine time |
| --- | --- | --- |
| Four answers, freeze, evidence kept | 1 | 18 ms |
| A step by hand, ticked off | 2 | 20 ms |
| Counted what could be reached | 1 | 14 ms |
| Decided: reasonably certain | 1 | 11 ms |
| Drafts written | 1 | 14 ms |
| Shown in the customer's portal | 1 | 11 ms |
| Customer told, on record | 1 | 15 ms |
| Written down when it stopped | 1 | 11 ms |
| Closed with what was learned | 1 | 10 ms |

### A leaked API key

8 steps for the owner, 1 places to fill in by hand (Dutch drafts), 92 ms of machine time.

| Step | Times | Machine time |
| --- | --- | --- |
| Four answers, freeze, evidence kept | 1 | 9 ms |
| Counted what could be reached | 1 | 11 ms |
| A step by hand, ticked off | 2 | 20 ms |
| Decided: reasonably certain | 1 | 9 ms |
| Drafts written | 1 | 9 ms |
| Shown in the customer's portal | 1 | 9 ms |
| Customer told, on record | 1 | 9 ms |
| Written down when it stopped | 1 | 8 ms |
| Closed with what was learned | 1 | 8 ms |

### A supplier of ours is hacked

17 steps for the owner, 18 places to fill in by hand (Dutch drafts), 233 ms of machine time.

| Step | Times | Machine time |
| --- | --- | --- |
| Four answers, freeze, evidence kept | 1 | 9 ms |
| A step by hand, ticked off | 2 | 22 ms |
| Counted what could be reached | 3 | 36 ms |
| Decided: reasonably certain | 1 | 8 ms |
| Drafts written | 4 | 35 ms |
| Shown in the customer's portal | 3 | 27 ms |
| Customer told, on record | 3 | 28 ms |
| Decided with a reason | 2 | 21 ms |
| Report to the AP, on record | 1 | 9 ms |
| People told, on record | 1 | 9 ms |
| Written down when it stopped | 1 | 9 ms |
| Freeze lifted | 1 | 11 ms |
| Closed with what was learned | 1 | 9 ms |

## What a drill here cannot show

- How long a tired person needs, and whether they understand the words. Play it once by hand: "Practise first" on the desk.
- Whether the desk is there when the hacked supplier is Cloudflare itself. Then the paper page is what is left.
- A lost laptop of Purser's own: the admin session on it ends only when its key leaves ADMIN_KEYS, by hand.
