# The portal in parts: how it is cut, and how the next screen is added

Purser Cloud's portal is still written as one page: `consolePage()` in [cloud/src/console.ts](../cloud/src/console.ts),
with its screens in `cloud/src/*View.ts` and its css and words beside them. The Worker cuts that page into files when it
serves it ([cloud/src/parts/page.ts](../cloud/src/parts/page.ts)). There is no list of files to keep and no generated file
in the repository, so a branch that edits a screen edits it where it always did. What it gained: [portal-speed.md](portal-speed.md).

## What a browser gets

| File | What is in it | Loaded |
|---|---|---|
| `/` | the page's frame, two short scripts, the list of files each with its SHA-384 | each time, never stored |
| `/assets/portal/look.<hash>.css` | the rules the shell and more than its late screens need | first, once |
| `/assets/portal/shell-<language>.<hash>.js` | the frame, the menu, sign-in, the session, every signing, the words of one language | first, once |
| `/assets/portal/<screen>.<hash>.js` | one screen, what only it uses, its css rules and its words | when it is opened, or pointed at |
| `/assets/portal/dutch.<hash>.js` | the server's own sentences in Dutch ([consoleNl.ts](../cloud/src/consoleNl.ts), `NL_PATTERNS`) and what the checks wrote down ([findingsNl.ts](../src/ui/findingsNl.ts)) | on a Dutch page only, as the shell starts; an answer waits for it four seconds at most, then shows as it came |
| `/assets/portal/<hash>.png` | a picture of more than 400 characters | where it is shown |

A file's name holds its hash: a stored copy is good for a year, and a change has another address. The browser runs a file
only when its SHA-384 is the one in the page, and Trusted Types allow only the addresses on the page's list.

## Add a screen

1. Write `async function paymentsPlanView(){…}` in a script string of its own module and put that string in the console's
   script, as the other views are. A screen is a function whose name ends in `View`.
2. Name it in `route()`. Nothing else: the Worker sees that only the route calls it, and gives it a file of its own with
   every function, word and css rule that nobody else uses. What a few screens share goes into
   a file of theirs, or into the first script, whichever costs less; no screen loads more than four files.
3. Give it an entry in `PORTAL_BUDGET.screens` only if it needs more than 12,000 bytes.
4. `npx vitest run test/portal-parts.test.ts test/portal-budget.test.ts`, and
   `npx tsx test/browser/portal-parts.check.ts` with the screen in its list.

Four things to know:

- **Top level.** Only functions and constants without a side effect can come late. A line that does something when the page
  loads stays in the shell with all it calls, so keep such lines out of a screen's module.
- **Signing.** Whatever asks for the passkey, calls something that does, has terms signed or sends an approval (`CEREMONY`
  and `SIGNS` in [split.ts](../cloud/src/parts/split.ts)) is in the shell with everything it calls, found by its text. A
  screen that signs calls the shell's function, and so does a page of a screen (`REC_PAGES.monthly = function…`); a view
  that signs in its own body is not cut off at all. The
  operator's page (`platformView`) is the one exception, named there: it holds its own ceremony whole.
- **Unusual code.** The reader refuses what it cannot be sure of, with the place: a template with `${}`, a `/` after a `}`, a
  statement without its `;` before the next one. Write it plainer; the tests fail on it before a merge.
- **Class names.** A class put together in code (`'s-'+status`) is found by its beginning. One made another way keeps its
  rule in the shell: larger, never wrong.

## When a file does not come

The screen shows one sentence ("This page did not load") and "Try again", and nothing else: a screen is drawn only
after all its files are in, each run to its last line, on every opening, so there is no half screen to sign on. After a
deploy an open page may ask for a screen of its old version, which is gone: it says "Purser was renewed", shows what was
typed on the page before so it can be copied, and offers "Reload". It never gets a newer file under an old address.
The same holds for the shell and its stylesheet. If the
Worker cannot cut the page (a branch wrote something the cutter does not read), it logs `portal.not_cut` and serves the
whole page as before; `test/portal-parts.test.ts` fails then, so it is seen before a merge.

## When the budget test fails

It names the part and the bytes it is over. For the shell: look at what the new code is called from; one call from the shell
pulls a whole screen into it. For a screen: a picture as text, or a list of words nobody shows, is the usual cause. Raise
the number in [budget.ts](../cloud/src/parts/budget.ts) only with the reason in the same commit.

Rules of css and words nobody uses any more are named in [unusedCss.ts](../cloud/src/parts/unusedCss.ts) and
[unusedWords.ts](../cloud/src/parts/unusedWords.ts). The walk fails if a screen shows one, and a class or word the script
names again is served again without touching those lists. A table `const X={en:{…},nl:{…}}` with the same keys in both
languages travels in one language, as long as it is asked as `X[NL?'nl':'en']`.
