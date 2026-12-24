# Your key

What a security key does on a Purser OS laptop, and how to set it up. Everything is in **Settings, Your key**. You never need a Terminal.

**This laptop never approves a payment. That is always done on your phone or on the approval screen, never here.**

Built and tested with made-up keys and a made-up disk. **Nothing here has been tried with a real key on a real ThinkPad yet.** The check list below is that first try.

## Which key

| | Normal FIDO2 key (a Solo 2 as sold) | Solo 2 with Purser's own test firmware |
|---|---|---|
| Sign in and unlock | Yes | No |
| Open the disk at start | Yes, if it has a PIN, hmac-secret and FIDO 2.1 | No |
| Open your passwords | The same | No |
| Sign files and code | Yes, if it can make Ed25519 signatures | No |
| Sign approvals (test) | No | Yes |

Purser's firmware speaks its own language on purpose, so it can not be a login key. The page reads the key itself and says which one is in and what it can do. Before FIDO 2.1 a key gives its secret with a touch alone, so an older key can sign you in but may not open the disk or your passwords. Ask the seller for "FIDO 2.1 with hmac-secret". Buy two normal keys: one for your pocket, one for a drawer.

## What each step does

| Step | What changes | What must be right first |
|---|---|---|
| A PIN on your key | The key gets its first PIN. A PIN that is there is never changed. | One key in the laptop |
| Your recovery key on paper | One more way into the disk, on paper only. | The disk password; then you type the paper over |
| Sign in and unlock | Password **and** a touch, at the sign-in and lock screen | A second, different key, **or** the paper key typed now. A later spare needs a touch of a key you have, or the paper. |
| Keep it | Ends the trial. Until then, a restart brings back your password alone. | You unlocked twice with each key; each key is touched once more |
| Open the disk at start | One more way in, beside the start PIN and the paper key | The paper key typed now |
| Lock your passwords | They open with your key or your paper key | The paper key typed now |
| Your signature | A touch signs a file or a code change | A key with a PIN |
| Practise for a bad day | Nothing. You try your key or your paper. | Nothing |

- A PIN goes only to the key you typed it for, and never again after the key refused it. A key that was swapped halfway stops the step. After 8 wrong ones the key blocks itself. The screen shows the tries left only when the key said so.
- No step takes a way into the disk away, except *Take keys off the disk*, which you ask for yourself.
- Not quick enough with the touch? Nothing is lost. The screen waits until you want to try again.
- Take a key out: the screen locks, your agents pause and your passwords close. Put it back: nothing starts by itself.
- A password marked *most secret* asks for your key every time. An export does not hold it.

## If you lose your key

1. **You have your spare.** Sign in with it. In *Your key*, choose *A key is lost*, touch the spare and type your paper key. The lost key then no longer signs you in. Add a new spare.
2. **You have only your paper.** At the sign-in screen, press **Ctrl, Alt and F5** together. Type the key from your paper. Your password then signs you in without a key.
3. **The laptop is off and asks for the disk.** Use your start PIN, or type the paper key there.
4. **Afterwards, always**, in *Your key*: *Take keys off the disk*, *Lock them again* (your passwords) and *Set it up again* (your signature). Until then the lost key and its PIN still open those.

**A new paper key** opens the disk at once. Your passwords have their own lock: the laptop asks to change that too, with your key or the old paper. Keep the old paper until the page says it is done. The old paper goes on opening the disk, so destroy it afterwards.

Without a spare key **and** without the paper there is no way back. That is why the steps ask for one of them first.

## Check list: 15 minutes on the real ThinkPad

**Is this your only laptop? Do [the first try](FIRST-TRY.md) first.** It has only the steps that can not change how you sign in.

You need: the laptop on its charger, two **normal** FIDO2 keys, pen and paper, the disk password. Back up what you can not miss. Stop at the first step that shows something else, and use *Go back*.

| | Do | You should see | Go back |
|---|---|---|---|
| 1 | Settings, *Your key*, no key in | "No key is in." No line is made up: what it can not read says "Could not read this". | Nothing changed |
| 2 | Put in the Solo 2 with Purser's firmware | "This key carries Purser's own test firmware" | Take it out |
| 3 | Put in normal key 1. If it has no PIN: *Set a PIN* | The laptop asks your password, then the key screen shows **your three words**. The PIN is asked twice. | Esc cancels. A PIN can not be taken off here. |
| 4 | *Make one* (recovery key on paper). Write it down, type it over | "You typed it over from paper once, and it was right." | Leaving it does no harm |
| 5 | *Practise now* with key 1 | A drawing of the key, then a clear answer. Do it again and press Esc at the touch: you are back at once. | Nothing changed |
| 6 | *Use my key*, then choose *A second key* and put in key 2 | "2 keys can sign you in now", and the line says **On trial** | Step 9 takes it off |
| 7 | Save your work. Lock with Super and L. Unlock with the password and a touch, twice with each key. Then *Keep it* | Each unlock works. After *Keep it* the words "On trial" are gone. | Can not unlock before *Keep it*: restart, your password alone works. After it: Ctrl, Alt and F5, then the paper key |
| 8 | Take the key out while signed in, then put it back | The screen locks. After signing in, your agents are paused and stay paused. | Start your agents yourself |
| 9 | Lock. Press Ctrl, Alt and F5. Type the paper key | Your password alone signs you in. Then do step 6 again. | Step 6 |
| 10 | *Add my key* (the disk). Restart **with the key in** | The start asks the key's PIN and a touch. Restart once more **without the key**: the start PIN works as before. | *Take keys off* |
| 11 | *Lock them with my key*. Open Passwords | They open after PIN and touch. Lock the screen: they are closed again. | Your paper key opens them too |
| 12 | *Set up signing*, then *Sign* one file in Documents. Change the file | "Signed by your key", then "Not right: the file or its signature changed" | Delete the small `.sig` file |

At start the laptop may offer one typed PIN to both the chip and the key. So keep the key out at start unless you want to use it, and never type the start PIN when the key's light is on.

## How it is built

- `src/key/facts.ts` the page's facts and the two guards; `setup.ts` the steps; `tools.ts` the commands; `vaultKey.ts` the lock of the passwords; `open.ts` what the desktop may ask; `desk.ts` the page's calls.
- `purser-key-setup@<step>.service` runs a step as root, after the desktop asked your password. `purser-key-open.socket` takes a question from the owner's desktop. `purser-key-screen.service` is the one key screen, on its own console, where desktop programs can not draw or read.
- `purser-key-trial.service` ends a trial at each start, before the sign-in screen.
- `purser-key-away.service` pauses the agents through the gate, which only tightens. No unit starts anything when a key returns.
- Tests: `test/purser-os-your-key.test.ts`, `test/purser-os-key-setup.test.ts` (made-up keys in `test/fakes/keyWorld.ts`), `test/purser-os-key-disk.test.ts` (a real encrypted image in an ordinary file).

**Limits.** The passwords are open in the desktop's memory while you use them: a program running as you could then read the ordinary ones, not the most secret ones. The key locks the file, not a running desktop. A most secret one you open is shown to the desktop, that one only.

A signature needs a touch, not the PIN: do not leave the key in an open laptop.

The lock of your passwords is in `/var/lib/purser-key/vault`, with a copy beside them in your home folder (`vault-lock.json`), so a backup of the home folder holds both. There is no button yet to put that copy back on a new laptop: that is a job for your helper, with your paper key.

The laptop does not count your unlocks during the trial. It takes your word, and one more touch of each key.
