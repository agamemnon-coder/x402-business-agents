# Ask for the key

Somebody in a call looks and sounds like the CFO, and wants EUR 48,000 sent today. **Others try to detect fakes. Purser asks for the key.** The real CFO holds a passkey that no voice and no face can copy.

It is a proof that somebody is there, and nothing more. It approves no payment, signs nobody in and pays nothing. Test money only, as everything here.

## What happens

1. Whoever is in the call opens **Ask for the key** in Purser (`/key`, in the search of Purser, or beside the meeting in Teams) and presses the colleague's name. If an amount was named, they type it.
2. Two digits fill the screen. They say them in the call, or show them: "Show it to everybody" opens a page to share.
3. The real colleague gets one message, on their phone, by e-mail or in Teams. It never holds the digits. It opens a page of Purser's own.
4. There they type the digits of the call and use their passkey, or they press **That is not me**, with their passkey too. **"Not me" is heard for a day**, also when the three minutes are over: in a real attack the real person is often elsewhere. A key never comes late.
5. Both screens, and the page for the meeting, change by themselves. The asker can take a question back; "not me" can still follow.

| How it ends | What the asker reads | What it means |
|---|---|---|
| **Anna gave the key.** | That was Anna's own key. It does not prove that the voice in this call is Anna's: somebody can have read Anna the digits. Do not pay on this alone. | Her own passkey, and the digits of this call. With it stand the full name and role, whether another colleague has that name, and whether the key is less than a day old |
| **This is not Anna.** | Hang up now. Call Anna on a number you already had. Pay nothing they asked for. | Anna said so with her passkey, in time or up to a day later. Every owner, the CFO and the asker are told, and the screen says only what went out. It stays with the asker, on Home too, until they say they saw it |
| **No key came.** | That proves nothing. Do not pay on this call. Call Anna on a number you already had. | Three minutes went by, or the digits were wrong three times. Purser never calls this a fake |

With an amount, it also says what the records say: "No invoice of exactly EUR 48,000 is in Purser." Or that one waits, waits for somebody to look at it, is on its way, was stopped, was rejected, was paid, or may have been paid. What is still open goes before what was paid, and a rejected invoice of that sum is always named: whoever tries a refused invoice again by phone asks for the same sum.

## What it does not stop

- **Somebody who has the real person on the line at the same time.** They ask for the key, phone the real Anna with a good story, and read her the two digits. If she types them, the key comes. So her page asks, before the button, whether somebody phoned her and gave her these digits; the asker's page and the meeting's say that a key does not prove the voice; and a payment still needs its own signature.
- **Somebody who holds the colleague's unlocked phone or laptop**, or got a passkey of their own on that account before the question was asked. A passkey that is added after the question does not count, and of one that is less than a day old the asker is told.
- **Anyone who pays outside Purser.** It can only say what it knows. Hanging up is a person's to do.
- **A company whose people do not use it.** Agree on it beforehand: who asks for money in a call, gives the key.
- It does not say that a voice or a picture is made up, and hears and sees nothing of the call. A key that came says who answered, not that everything said in the call is true.

## What it holds to

- **A tag of its own** (`purser/its-me/v1`, [challengeDomain.ts](../src/lib/challengeDomain.ts)). The passkey signs SHA-256 of the tag and of one sentence: the company, the question, who asks, who is asked, until when, the answer and the digits that were typed. So it is never an approval, a sign-in or the CFO's stop, and none of those is this.
- **No file that decides a payment knows of it.** A test looks through every file of the engine, the policy, the payouts and the ledger.
- **Only the person who is asked answers.** Not the asker, not an owner, not an API key or an agent, not another company. Each of those gets "there is no such question".
- **Nobody is worn down.** One question at a time for one person, three an hour from the same asker, six an hour from everybody, and one asker asks six times an hour in all.
- **The page for the meeting** holds a first name, the digits and how it ended. No company, no amount, no other name. Its address is random and sealed: it names no company to whoever gets it. Ten minutes after the end it says only that it is over, with the date: how a question ended is no proof in another call.
- **Every end is in the security log.** What was signed is kept 30 days beside the question.
- It works while the platform is frozen: no money moves by it, and that is when it is needed most.

The code: [askKey.ts](../cloud/src/askKey.ts), its pages [askKeyPage.ts](../cloud/src/askKeyPage.ts) and [askKeyView.ts](../cloud/src/askKeyView.ts), Teams [teamsCall.ts](../cloud/node-host/azure/teamsCall.ts). Refusals first: [test/ask-key.test.ts](../test/ask-key.test.ts), [test/teams-call.test.ts](../test/teams-call.test.ts). On three screens at once with a real passkey ceremony in the browser: `npx tsx test/browser/ask-key.check.ts`.

## In Teams

A panel beside the meeting, the same as a tab, and the meeting's stage. Built on 1 January 2027 and **not yet run in a real Teams**; the steps are in [teams.md](../infra/azure/services/teams.md#ask-for-the-key-beside-a-meeting).
Answering is never in Teams: a frame there may not ask for a passkey. In a call with somebody of another organisation Microsoft shows no panel, and that is the very call this is for: then use Purser itself, on the phone or in a browser.

## Film it in 30 seconds, with one friend

You need a laptop and two phones, and Purser with your company in it. **Your friend acts as the false Anna. Nobody's voice or face is copied, and say so in the film.** Money is test money.

Before: invite a second person in Purser, Settings, People, as CFO, with the name "Anna" and an e-mail address you read on **phone 1**. Open that invitation on phone 1 and make the passkey there. Sign in on the **laptop** as yourself, and open `/key`. Start an ordinary video call from the laptop to your friend, who has **phone 2** and the camera off.

| Second | What is seen | What is said |
|---|---|---|
| 0 | The call on the laptop. Your friend, camera off | Friend: "Hi, it's Anna. I need forty-eight thousand sent before five." |
| 5 | You open Purser beside the call, type `48000`, press **Ask Anna** | You: "Sure. Just give me your key." |
| 9 | The two digits fill the laptop's screen. Under them: "No invoice of exactly EUR 48,000 is in Purser." | You read the digits out loud |
| 13 | Silence in the call. Cut to phone 1, in another room, as the message comes in | Friend: "Eh... my phone is not with me." |
| 18 | The hand on phone 1 presses **That is not me**. Face ID | (nothing) |
| 22 | The laptop turns by itself: **This is not Anna.** Hang up now | You hang up |
| 27 | Black. One line: "They detect fakes. We ask for the key." | In small: "An actor, no copied voice. Test money." |

A second take for the good end: give phone 1 to your friend, let them type the digits and press **This is me**. The laptop says "Anna gave the key", and beside it that this does not prove the voice and is no reason to pay. Made Anna's passkey today? Then it says that too: film this take a day later.

If no mail comes: open `/key` on phone 1, signed in as Anna, and leave it open: it says within seconds that you ask for the key. Home says it too, when it is opened or loaded again. The same person can be asked three times in an hour, so rehearse with somebody else's name.
