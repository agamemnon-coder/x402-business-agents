# The first try on your ThinkPad

One page, for a tired evening. **No step here changes how you sign in, and none takes away a way into the laptop.** Your password and your start PIN keep working all the way through. You may stop after any step.

None of this has run on a real ThinkPad yet. That is what you are testing.

**Before you start:** the charger is in. Your files are backed up somewhere else. You know your password, your start PIN and the long disk password. You have pen and paper, and one normal FIDO2 key ([which key](YOUR-KEY.md#which-key)).

| | Do | You should see | If it goes wrong |
|---|---|---|---|
| 1 | Restart the laptop with the new version, no key in. Sign in as always. | The start says "Enter the disk PIN" if you have a start PIN. Then your desktop. | Restart. In the start menu, choose the version before it. It starts exactly as it did. |
| 2 | Open Settings, *Your key*. | "No key is in." | Close Settings. Nothing changed. |
| 3 | *Make one* (recovery key on paper), or *Check my paper* if there is one. For a new one: type the disk password, write the key down **in small letters, with the dashes**, type it over. | "Your paper key works." | Esc stops it. Your start PIN and disk password still open the disk. |
| 4 | Put your normal key in. If it has no PIN: *Set a PIN*. | The key screen with your three words. It asks for the PIN twice. | Take the key out. It opens nothing on this laptop yet, so a mistake only touches the key. |
| 5 | *Practise now*, with the key: its PIN and a touch. Do it again and press Esc at the touch. | "Your key, its PIN and its touch work here." The second time you are back at once. | Esc, or take the key out. If the screen stays black: hold the power button until the laptop is off, then start it. |
| 6 | Save your work. Take the key out. | The screen locks. | Your password alone unlocks it. If your agents were paused, start them again yourself. |
| 7 | Lock with Super and L. The lock screen shows a line about a lost key. Hold Ctrl and Alt and press F5. If nothing happens, hold Fn too. | "One moment...", then "No key is needed to sign in. Your password is enough." | Press Enter (*Close*): the lock screen is back. If not: power button, as in step 5. |

Do you have a start PIN, and five more minutes? Then one more:

| | Do | You should see | If it goes wrong |
|---|---|---|---|
| 8 | Restart, no key in. At "Enter the disk PIN" press Enter with nothing typed. | The question changes to "Type your recovery key or disk password". Type your paper key in small letters, with the dashes. The dots stop at 32: go on typing. The laptop starts. | It does not change? Hold the power button until the laptop is off, start it and give your right start PIN. No wrong PIN was used. Is a right paper key refused? Write that down: it may be the dash on another keyboard. |

**Then stop, and write down what you saw at each step.** Steps 7 and 8 matter most: they are the ways back for a lost key and a forgotten start PIN. Nobody has seen them work on a real laptop.

## Not tonight

Leave these two buttons alone for now: *Use my key* (sign in) and *Lock them with my key* (your passwords). Their ways back are tested with made-up keys only. This is your only laptop, so do them when all of this is true:

- Every step above went as it should.
- You have **two** normal keys, and your paper key is right.
- Someone who can help is with you, with another computer.

Then follow the [check list](YOUR-KEY.md#check-list-the-rest-15-minutes-on-the-real-thinkpad).
