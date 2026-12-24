# Your key

What a security key does on a Purser OS laptop, and how to set it up. Everything is in **Settings, Your key**. You never need a Terminal.

**This laptop never approves a payment. That is always done on your phone or on the approval screen, never here.**

Built and tested with made-up keys and a made-up disk. **Nothing here has been tried with a real key on a real ThinkPad yet.** What was seen in a virtual machine is said where it matters.

## Which key

| | Normal FIDO2 key (a Solo 2 as sold) | Solo 2 with Purser's own test firmware |
|---|---|---|
| Sign in and unlock | Yes | No |
| Open the disk at start | Not in this version | No |
| Open your passwords | Yes, if it has a PIN, hmac-secret and FIDO 2.1 | No |
| Sign files and code | Yes, if it can make Ed25519 signatures | No |
| Sign approvals (test) | No | Yes |

Purser's firmware speaks its own language on purpose, so it can not be a login key. The page reads the key itself and says which one is in and what it can do. Before FIDO 2.1 a key gives its secret with a touch alone, so an older key can sign you in but may not open your passwords.

**What to buy: two USB security keys that say "FIDO2", "CTAP 2.1", "hmac-secret" and "PIN", with a plug that fits your laptop.** One is for your pocket, one for a drawer.

How to see it in the shop: open the *specifications*, not the title. Look for the words "FIDO2 / CTAP 2.1" (or "FIDO 2.1") **and** "hmac-secret" (some shops write "HMAC-Secret extension"). For signing files it must also say "Ed25519" or "EdDSA". Only "U2F", only "FIDO2" without a number, or "2.1 PRE"? Ask the shop first, or choose another. Not sure: buy one, put it in, and the page *Your key* tells what it can do before anything is set up.

## What each step does

| Step | What changes | What must be right first |
|---|---|---|
| A PIN on your key | The key gets its first PIN. A PIN that is there is never changed. | One key in the laptop |
| Your recovery key on paper | One more way into the disk, on paper only. | The disk password; then you type the paper over |
| Sign in and unlock | Password **and** a touch, at the sign-in and lock screen | A second, different key, **or** the paper key typed now. A later spare needs a touch of a key you have, or the paper. |
| Keep it | Ends the trial. Until then, a restart brings back your password alone. | You unlocked twice with each key; each key is touched once more. With one key only: the paper key typed again |
| Lock your passwords | They open with your key or your paper key | The paper key typed now |
| Your signature | A touch signs a file or a code change | A key with a PIN |
| Practise for a bad day | Nothing. You try your key or your paper. | Nothing |

- A PIN goes only to the key you typed it for, and never again after the key refused it. A key that was swapped halfway stops the step. After 8 wrong ones the key blocks itself. The screen shows the tries left only when the key said so.
- No step takes a way into the disk away, except *Take keys off the disk*, which you ask for yourself.
- Not quick enough with the touch? Nothing is lost. The screen waits until you want to try again.
- Take a key out: the screen locks and your passwords close. Your agents pause too if an operator key is set up. Put it back: nothing starts by itself.
- A password marked *most secret* asks for your key every time. An export does not hold it.

## If you lose your key

The sign-in screen and the lock screen show this line too: *Lost your key? Have your paper key ready. Hold Ctrl and Alt and press F5. If nothing happens, hold Fn too.*

1. **You have your spare.** Sign in with it. In *Your key*, choose *A key is lost*, touch the spare and type your paper key. The lost key then no longer signs you in. Add a new spare.
2. **You have only your paper.** At the sign-in screen: hold Ctrl and Alt and press F5. If nothing happens, hold Fn too. The screen says "One moment...". Then type the key from your paper. Your password signs you in without a key after that.
3. **The laptop is off and asks for the disk.** Use your start PIN. Forgotten? See below.
4. **Afterwards, always**, in *Your key*: *Take keys off the disk* if the page shows it, *Lock them again* (your passwords) and *Set it up again* (your signature). Until then the lost key and its PIN still open those.
5. **Someone may have your key and its PIN?** An old copy of your files or of the passwords' lock, from a backup, still opens with them. Change the passwords that matter most.

**Start PIN forgotten.** Start the laptop. When it says "Enter the disk PIN", press Enter with nothing typed. The question changes to "Type your recovery key or disk password". Type your paper key **in small letters, with the 7 dashes**, or the long disk password. Only the key screen forgives capitals and missing dashes. The dots stop at 32: go on typing. Is a right key refused? The start may use a US keyboard: there the dash is the key to the right of the 0. After three wrong or empty answers at that question the start stops: hold the power button until the laptop is off, and start again. Nothing is lost. This was seen in a [virtual machine](../../docs/runs/2026-12-24-paper-key-at-start-vm.md), not yet on a real ThinkPad.

**A new paper key** opens the disk at once. Your passwords have their own lock: the laptop asks to change that too, with your key or the old paper. Keep the old paper until the page says it is done. Then open Passwords once and make a new backup of your files, because the backup holds a copy of that lock. Older backups still need the old paper or a key. The old paper also goes on opening the disk, so destroy it only when you no longer need those backups.

**A new laptop.** Put your home folder back from the backup, make a paper key for the new laptop, then choose *Put the lock back* in *Your key*. Do this before you save a new password there. It asks the new paper key, and the old paper key or a key that opened your passwords before.

Without a spare key **and** without the paper there is no way back. That is why the steps ask for one of them first.

## The first five minutes

**Nothing in these four steps can lock you out.** They change nothing about signing in. Is this your only laptop? Use [the first try](FIRST-TRY.md), which says more about each.

1. Open Settings, *Your key*, with no key in. You see "No key is in." **Stop here if** the page does not open or shows an error.
2. *Make one* (your recovery key on paper). Write it down and type it over. **Stop here if** it does not say that you typed it right.
3. Put your key in. If it has no PIN: *Set a PIN*. **Stop here if** the key screen does not show your own three words.
4. *Practise now*, once with the key (its PIN and a touch) and once with the paper. **Stop here if** one of the two did not work.

You can leave it at this for as long as you like.

## Check list: the rest, 15 minutes on the real ThinkPad

You need: the first five minutes done, the laptop on its charger, two **normal** FIDO2 keys, your paper key, the disk password. Back up what you can not miss. **Stop at the first step that shows something else**, and use *Go back*.

| | Do | You should see | Go back |
|---|---|---|---|
| 1 | Put in the Solo 2 with Purser's firmware | "This key carries Purser's own test firmware" | Take it out |
| 2 | **Before any key can sign you in:** lock with Super and L. Hold Ctrl and Alt and press F5. If nothing happens, hold Fn too. | "One moment...", then "No key is needed to sign in. Your password is enough." | Press Enter (*Close*): the lock screen is back. **Does this not work? Do not go on.** It is the way back for a lost key. |
| 3 | Save your work: the screen locks when you swap keys. *Use my key*, then choose *A second key* and put in key 2 | "2 keys can sign you in now", and the line says **On trial** | Restart: the trial is over, your password alone works |
| 4 | Lock with Super and L. Unlock with the password and a touch, twice with each key | Each unlock works. | Can not unlock? Restart: your password alone works. |
| 5 | Lock. Hold Ctrl and Alt and press F5. If nothing happens, hold Fn too. Type the paper key | Your password alone signs you in. Then do step 3 and 4 again. | Restart |
| 6 | *Keep it*, and type the paper key if it asks | The words "On trial" are gone. | From now on: step 5 takes the keys off |
| 7 | Take the key out while signed in, then put it back | The screen locks. If you have an operator key, your agents are paused and stay paused. | Start your agents yourself |
| 8 | *Lock them with my key*. Open Passwords | They open after PIN and touch. Lock the screen: they are closed again. | Your paper key opens them too |
| 9 | *Set up signing*, then *Sign* one file in Documents. Change the file | "Signed by your key", then "Not right: the file or its signature changed" | Delete the small `.sig` file |

## How it is built

- `src/key/facts.ts` the page's facts and the two guards; `setup.ts` the steps; `tools.ts` the commands; `vaultKey.ts` the lock of the passwords; `open.ts` what the desktop may ask; `desk.ts` the page's calls.
- `purser-key-setup@<step>.service` runs a step as root, after the desktop asked your password. `purser-key-open.socket` takes a question from the owner's desktop. `purser-key-screen.service` is the one key screen, on its own console, where desktop programs can not draw or read.
- `purser-key-trial.service` ends a trial at each start, before the sign-in screen. It also makes the list of login keys in `/etc` what the laptop keeps in `/var/lib/purser-key/login`, so going back a version brings no old key back.
- `purser-lost-key` (console 5) starts the lost-key step and says in words what happens. `kargs.d/20-purser-disk-ways-in.toml` gives the paper key its turn at start.
- `purser-key-away.service` pauses the agents through the gate, which only tightens. No unit starts anything when a key returns.
- Tests: `test/purser-os-your-key.test.ts`, `test/purser-os-key-setup.test.ts` (made-up keys in `test/fakes/keyWorld.ts`), `test/purser-os-key-disk.test.ts` (a real encrypted image in an ordinary file).

## Limits

- **Someone who has your laptop for an evening and brings it back.** The part that starts the laptop is not encrypted, and the chip checks only that the software is signed, not that it is yours. A skilled thief could put a false start screen there and catch your start PIN. The key does not stop this. Did the laptop leave your sight in a place you do not trust? Do not type your PIN: let your helper look at it first.
- **"A program on your desktop asks...".** Any program that runs as you can put a question on the key screen, also a bad one. Touch the key only when you just asked for something yourself. Else press Esc.
- The passwords are open in the desktop's memory while you use them. A program running as you could then read the ordinary ones, not the most secret ones. The key locks the file, not a running desktop. A most secret one you open is shown to the desktop, that one only.
- A signature needs a touch, not the PIN. The desktop's questions to the key are refused when the laptop is locked, before the question and again before the answer. That is a help, not a wall: a bad program running as you could get around it. So take the key out when you leave, and finish or cancel an open step first.
- **Your key does not open the disk at start in this version.** In our test, a laptop that asked for a key there never asked for the paper key when the start PIN was forgotten. The paper key comes first. Your start PIN opens the disk.
- Your key guards the sign-in screen and the lock screen, beside your password. It does not replace a strong password.
- **Lockdown Mode** keeps new USB devices out. A key that was taken out works again after a restart with the key in. The lock screen says so.
- Agents pause when a key is taken out only if an operator key is set up, because only that can start them again.
- The lock of your passwords is in `/var/lib/purser-key/vault`, with a copy beside them in your home folder (`vault-lock.json`), so a backup of the home folder holds both.
- The laptop does not count your unlocks during the trial. It takes your word, and one more touch of each key.
