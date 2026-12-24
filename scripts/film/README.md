# The film of Purser

One idea: **the pile goes away, and you still hold the pen.** Real screens of the pilot and the site, made-up data, test
money. Few words, readable with the sound off. Every frame is drawn alone from its own time: no frame is doubled or
interpolated, so any part can be made again by itself.

## Shot list (100 beats a minute; every cut is on a beat)

| At | Long | Shot | Words on screen |
| --- | --- | --- | --- |
| 0.0 | 6.0 | A pen on a clean table. Bills fall on the beat, faster and faster, and bury it | Every month, the pile. |
| 6.0 | 4.8 | The pile is a line. One bill a beat: read, then checked | AI reads every bill. / Code checks every one. |
| 10.8 | 2.4 | The site's limit panel; the first row needs nobody | The small ones get paid. |
| 13.2 | 3.6 | Night. One bill alone; the last four digits of the account turn | One is a trick. |
| 16.8 | 3.0 | The pilot's own page: blocked, and why | Stopped. |
| 19.8 | 4.8 | The phone. The camera goes into the empty rings of the payment | The big ones wait for you. |
| 24.6 | 9.6 | Face ID, then the pen engraves the seal of exactly this payment | You hold the pen. |
| 34.2 | 4.8 | The amount turns to €1,850.01: the seal breaks. Turned back, it closes | One cent more? / Refused. |
| 39.0 | 2.4 | The globe; the payment leaves | Paid. |
| 41.4 | 2.4 | The payment's own page, step by step | Booked. |
| 43.8 | 2.4 | Its note, with the same seal | Proven. |
| 46.2 | 3.6 | The same table, empty. The pen lies where it lay; evening sun | Your evening is yours again. |
| 49.8 | 6.0 | The seal at night | The headline, purseragent.com, Ask for a pilot. |

The upright film is a cut of 27.6 s from the same scenes (`SHORT` in `scenes.js`).

## Files

- `portal.ts`: photographs the pilot from this computer's own copy, one name per screen. `site.ts`: the site's limit panel.
- `engine.js`: camera, cards, shadows, words, and the video's planes. The seal, pen and globe are the site's own code.
- `scenes.js`: the scenes, the words (English and Dutch) and the cut. `render.ts`: stills and video. `sound.py`: the
  music and every sound, made from sines and noise.

## Make it

```sh
npx tsx scripts/film/site.ts shots
npx tsx scripts/film/portal.ts shots desk        # and: phone. For Dutch screens add: nl
npx tsx scripts/film/render.ts still shots out --t 4.6,17.6,37
npx tsx scripts/film/render.ts video shots parts --size 3840x2160 --fps 120 --workers 4   # run it again to go on
npx tsx scripts/film/render.ts cuts shots x > cuts.json && python3 scripts/film/sound.py cuts.json sound.wav
```

A new look of a screen: run `portal.ts` with that screen's name, look at the still, render only the parts it is in
(delete those `p….mkv` files and run `render.ts video` again). The places where a card stands up from its page are
fractions of the window in `scenes.js`. Keep the output outside the repository.

## The second look: one night, one table (`desk/`)

The same story in a real renderer: Blender's Cycles on the processor, with real light, paper and metal. `paper.ts` draws
the bills, the words of the end and the picture in the red light in a browser, with the site's own font; `desk.py` holds
the materials, the lamp, the window, the phone, the pen and the seal (its lines are checked against the site's own
formula); `shots.py` holds the shots `open`, `macro`, `refused`, `phone`, `sign`, `end` and the moving one, `lift`.

```sh
python3.13 -m venv venv && venv/bin/pip install bpy numpy scipy pillow fonttools brotli
FILM_NIGHT=1 FILM_ONE_KEY=1 npx tsx scripts/film/portal.ts night phone
npx tsx scripts/film/desk/paper.ts night tex
venv/bin/python scripts/film/desk/desk.py tex open open.png --size 1920x1080 --samples 128
venv/bin/python scripts/film/desk/desk.py tex lift frames --size 1280x720 --samples 16 --frames 15:120:1 --fps 30   # run it again to go on
```
