# Out loud: hold a button and ask, or have today read to you

For the second, separate sandbox of Purser Cloud on Azure. **Test money and made-up companies only.** Built and tested against stand-ins and in a browser with a test tone; **no voice has gone to Azure yet**, and none does until the owner of Purser
says yes to that by itself (`OWNER_SAID_YES` in `src/compliance/recordedServices.ts`): his yes of 1 January 2027 was to the text of invoices. Until then the server says `azure_speech_off` in its log and people type.

On `/v1/azure/ask` a person holds a button and talks, in English or Dutch. The words appear in large letters, to be read and changed. Only a press on "Ask this" asks them. The answer may be read out. "Read me what waits today" goes through the
invoices one by one, for somebody who is walking or cannot see well: the paper on the screen is the one that is heard. Who cannot hold a button taps once to begin and once to end; the space bar works too.
Code: `cloud/node-host/azure/speech*.ts` and `talk*.ts`. Template: [speech.bicep](speech.bicep).

```text
button held ──► the browser records ──► one plain WAV, made in the page ──► POST /v1/speech/hear ──► Azure AI Speech ──► words on the screen ──► a person reads them ──► "Ask this" ──► Ask Purser
                                                                                                                                                    └── an order to pay, sign or approve: it stops here
```

## No voice approves

- **No route of this part can write, propose or pay.** There are three, and they hear, speak and read.
- **"Approve it", "akkoord", "betaal maar": the page says "Not by voice"** and where to do it, with a passkey on the exact terms. Nothing is asked and nothing changes. What slips past that is one more question to Ask, which refuses it again and could not do it anyway.
- **The voice says only what Purser said.** Each answer carries a seal, and any other text is refused, so nobody can run up the bill with a book. The seal is an HMAC under a key that is made when the server starts and lies nowhere. It holds three things:
  the answer's exact text; whom it was said to, which is a signed-in person's company or, for a visitor, the network they asked from (the IPv4 address, or the first half of an IPv6 one); and until when, a quarter of an hour.
  It does not hold which person, which browser or which question. A colleague, or somebody behind the same address, who has the text and its seal can have it read out too.
- **A visitor's words are not handed back in Purser's voice** by the answers that code writes: a supplier or a number it does not know is "that name" and "that number". An answer of the model can hold words of the question; it is read out as the screen shows it, and only to that network.
- **What may be paid already is never called held.** A payment that was sent and got no answer is counted apart: look at the bank first, do not pay it again.

## Why through this server, and not from the browser

The other way is a token of some minutes for the browser. That needs a script of Microsoft's and an open road to its address in the page's policy, and then what is said is no longer counted here. Through the server:

- the page's content security policy is as strict as every other page's: no script but its own, no address but this one. Sound is played from memory, so nothing had to be opened for it;
- the sound is looked at first: its form, that it is at most half a minute, and that there is something in it. Silence costs nothing. Only the samples go on, under a header made here;
- every second and every letter is counted before it is paid for.

On the live product the browser's own speech recognition is used, which can send a voice to the browser's maker. With this part on, the microphones in the console and on Ask lead to this screen, and that recognition is not begun.

## Where a voice goes, and what is kept

**Nothing is kept.** The sound is in the server's memory for as long as the call takes; no file, no row in the database and no line in the log has the sound, a word that was said or one that was read. Microsoft says the same of both calls it gets: fast transcription
"doesn't store audio input or transcription output after it returns the response" and stays in the resource's region, and for speaking with a ready-made voice neither the text nor the sound is stored. The region is Sweden Central, or another in the EU; the template takes no other.

Only a made-up company's words go there, and none of a company that chose to read without AI.

## What it costs

The resource costs nothing while nobody talks. In Sweden Central before VAT, from Microsoft's [price list](https://prices.azure.com/api/retail/prices) on 31 December 2026:

| | |
|---|---|
| An hour of speech written down (fast transcription) | 0.33 euro (0.36 US dollars). There is a lower promotion price now; Purser counts with the full one |
| A million characters read out (neural voice) | 13.67 euro (15 US dollars): about 0.01 euro a minute |
| A question of ten seconds and an answer of 300 characters | About half a cent |

Azure bills every code point of what is sent except the two outer tags, and a Chinese character twice ([billable characters](https://learn.microsoft.com/azure/ai-services/speech-service/text-to-speech#billable-characters)). The page does not say whether an
apostrophe, which goes as `&#39;`, is one character or five; Purser counts five.

**The most a day is `dayCents`**, 100 cents unless you say otherwise, and visitors without an account together get half of it. One person has ten minutes of speech and 20,000 characters read out a day, twelve recordings a minute. After that the page says so, and typing goes on.

## To be told (`speech` in `AZURE_PARTS_VALUES`)

Nothing has to be. If wanted:

| | |
|---|---|
| `region` | `swedencentral`, `westeurope`, `northeurope`, `francecentral`, `germanywestcentral` or `italynorth` |
| `dayCents` | The most a day in cents of a US dollar, 10 to 1000 |
| `openNetwork` | `true` lets the resource answer other networks than the server's subnet. See below |

## What was read, and when

Microsoft's pages, on 31 December 2026:

| What | Where |
|---|---|
| Speech to text in one call: address, form, `api-version=2025-10-15`, a token in place of a key | [Fast transcription](https://learn.microsoft.com/azure/ai-services/speech-service/fast-transcription-create) |
| Text to speech, and that a token is written `aad#<resource id>#<token>` | [Text to speech REST API](https://learn.microsoft.com/azure/ai-services/speech-service/rest-text-to-speech) |
| Both are in each of the six regions | [Regions](https://learn.microsoft.com/azure/ai-services/speech-service/regions) |
| Which characters are billed | [Text to speech](https://learn.microsoft.com/azure/ai-services/speech-service/text-to-speech#billable-characters) |
| Dutch and British voices: `nl-NL-FennaNeural`, `en-GB-SoniaNeural` | [Languages and voices](https://learn.microsoft.com/azure/ai-services/speech-service/language-support) |
| What is kept of speech, and of a text read out | [Speech to text](https://learn.microsoft.com/azure/foundry/responsible-ai/speech-service/speech-to-text/data-privacy-security), [text to speech](https://learn.microsoft.com/azure/foundry/responsible-ai/speech-service/text-to-speech/data-privacy-security) |
| The server's right: Cognitive Services Speech User, which lists no key | [Roles](https://learn.microsoft.com/azure/ai-services/speech-service/role-based-access-control) |

## Not proven until it ran on Azure

- **Reading out loud with the network shut.** Microsoft's page about [private access](https://learn.microsoft.com/azure/ai-services/speech-service/speech-services-private-link) says that a token works for this call only with "All networks" open, and it is not clear whether that is also meant for a token of Entra's. When the log says `azure_speech_failed` with `it answered 403` for `say`, set `openNetwork` to `true`. It then answers nobody without the server's identity all the same, since it takes no key.
- The address of that call for a resource with a name of its own, `/tts/cognitiveservices/v1`: the page shows it for the list of voices only.
- How well Dutch is understood, in a car or on the street. Purser measured none of that, and the person reads their words first.

## Switching it off

Take `speech` out of `AZURE_PARTS`. The screen stays with `ask` on, to type on. Delete the account `purser-speech-...` in the portal; Azure keeps its name for 48 hours.
