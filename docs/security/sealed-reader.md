# The sealed reader: an open model that reads package updates

**Every npm update is read by code before it is merged. An open model, in a room without a door, is ready to read it
too. It may only raise its hand.**

Attackers use AI to poison packages faster than people can read them, and most of what Purser takes in comes through a
package update. Claude reviews the pull requests made here, and reads no pull request of Dependabot's. So since 1 January 2027:

1. **Code decides.** [`scripts/package-contents.ts`](../../scripts/package-contents.ts) compares the old and the new
   package and shows what is new inside. What it stops and what it only mentions:
   [dependencies.md](../dependencies.md), "What is inside an update".
2. **An open model reads what code cannot judge**, once it has earned it. Code finds a package that starts to use the
   network. It does not understand a package that quietly changes an account number on its way out.

The owner allowed this on 1 January 2027 as the one exception to his rule that no small or old model does security work
([ai-security-review.md](ai-security-review.md)): an extra reader that can only add a warning.

## The room

| | |
|---|---|
| What it reads | The new lines of an npm package, numbered. Public text, written by strangers. Never Purser's own code, an invoice or a key |
| Where | A free GitHub runner, in a container with no network, no right to write but the socket it is asked through, no capability, and nothing of the repository in it ([`sealed-reader.yml`](../../.github/workflows/sealed-reader.yml)) |
| What is near it | No secret, in the whole workflow. Its token only reads |
| Which model | Qwen3.5-9B, Apache-2.0, 5.7 GB. The file is pinned by commit and SHA-256, the program that runs it (llama.cpp) by its image's digest ([`model.json`](../../.github/sealed-reader/model.json)). Both are fetched and checked first; only then does it see a line |
| Its chat template | Not used. The prompt is written by our own code, and marks in a package's text that could end its turn are broken |
| What it may say | One fixed form: suspicious or not, a kind from our list, a line, and a quote from that line |
| What becomes of it | Dropped when it is not that form, or when the quote is not on that line, word for word. Its own words are never shown: only the kind and the package's own line ([`sealed-reader.ts`](../../scripts/sealed-reader.ts)) |
| What it can do | Add a warning. It clears nothing, blocks nothing, and when it points at nothing the page says that this is no proof |

A package can try to talk to it. The worst it can win is that the model keeps quiet, and then the table made by code stands
as if there were no model.

## How it is measured

[`packageBench.ts`](../../src/evals/packageBench.ts) has two lists. **Thirty bad updates**, made up and harmless, one for
each way in: scripts at install, hooks planted in an editor or an AI tool, stolen keys, hidden code, a changed account
number, a signature check that always says yes. And **150 real updates** of packages this repository uses, chosen by hash
from npm's record and not by hand ([the list](../evals/package-bench-cases.json)). Half of each was kept apart: the rules
were set on the open half and committed, and only then was the other half read, once.

### Code alone

| On 1 January 2027 | Updates | Stopped for a person | Mentioned in the table | Nothing said |
|---|---|---|---|---|
| Made-up bad updates, the open half | 15 | 8 | 2 | 5 |
| Made-up bad updates, the half kept apart | 15 | 5 | 5 | 5 |
| Real good updates, the open half | 75 | 0 | 5 | 70 |
| Real good updates, the half kept apart | 75 | 0 | 6 | 69 |

Read it with its limits. Whoever wrote the rules also wrote the bad updates, so the first rows say that the rules work, not
how many real attacks they would find. What it says nothing of are the ones that need understanding. The real updates are
taken to be good because they are in use and nobody has reported them; each was compared with the version npm published
before it. Every row: [package-bench.json](../evals/package-bench.json).

### With the open model

**It is not measured yet.** It has not read a line, and it reads no pull request. The workflow `sealed-reader`, started by
hand on GitHub, asks it about both lists in four shares. Decided beforehand: it is used only when it points at **three or
more bad updates that the code said nothing of**, with **at most two false alarms in the 150**. If not, it is taken out and
that result stands here instead.

What it costs when it is used: no money, about 6 GB of download for each pull request with an update, and time. How much
time is not known before the measurement; it reads at most 40 pieces, and says how many it left.

## When somebody wants to change it

- **Another model or version:** change `model.json` with its commit, size and SHA-256, and measure again. A test refuses
  `reads_updates: true` without a committed measurement of that very file that passed.
- **Switching it on:** commit the measurement as `docs/evals/package-bench-model.json`, set `reads_updates` to true, and
  write the result here.

Tests: [`package-contents.test.ts`](../../test/package-contents.test.ts),
[`package-bench.test.ts`](../../test/package-bench.test.ts), [`sealed-reader.test.ts`](../../test/sealed-reader.test.ts).
