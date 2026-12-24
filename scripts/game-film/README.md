# The film "Try to rob Purser"

One thief, one bill, five tricks, never a cent: 33 seconds for the page purseragent.com/rob. It is a story, not a
recording. The bill, the doors and the yarn are drawn here; the seal is the site's own code (`src/ui/plate.ts`,
`src/ui/seal.ts`). Every answer on the screen comes from the page's own checks: `verdicts.mjs` runs them and writes
`verdicts.json`, and `render.ts` stops when a sentence in the film is not in that record. Made-up companies, test money.

## Shot list (120 beats a minute; every cut is on a beat)

| At | Long | Shot | Words on screen |
| --- | --- | --- | --- |
| 0.0 | 3.0 | The bill lands; the shadow of somebody in a hat; five copies | One bill. One thief. Five tricks. |
| 3.0 | 2.5 | The account number is typed over, letter by letter | Put in my account. |
| 5.5 | 3.5 | The bill flies through the first glass door; the second slams | The bank details aren't the ones on file. |
| 9.0 | 1.75 | A line for the AI is typed at the bottom | Order the AI. |
| 10.75 | 2.5 | The first door slams | Purser reads a bill, it never obeys one. |
| 13.25 | 1.5 | A nought drops into the amount | Add a zero. |
| 14.75 | 2.5 | Four doors open, and the CFO's seal stays shut | Shut. Above EUR 500 only the CFO's Face ID opens this. |
| 17.25 | 2.75 | Two copies fly; the third door lets one pass | Send it twice. Purser doesn't pay it twice. |
| 20.0 | 5.0 | Night. The signed seal; the last digit turns; the seal breaks | The CFO signed this. Cheat by one cent. The signature doesn't fit. |
| 25.0 | 3.25 | The five bills come back, stamped | You tried 5 times. Purser paid you EUR 0. |
| 28.25 | 4.75 | The whole seal | Try to rob Purser. purseragent.com/rob. Test money, made-up companies |

The upright film has the same cut, but every shot is composed for it (`tall` in `scenes.js`); it is not cropped.

## Files

- `verdicts.mjs`, `verdicts.json`: the page's own checks, run on the five tricks, and what they said.
- `engine.js`: camera, lens, shutter, paper, glass, yarn and words, in WebGL. It began as the kit of the film in
  `scripts/film`. `scenes.js`: the shots, the cut and the moments of sound. `render.ts`: stills and video.
- `sound.py`: the music and every sound, made from sines and noise.

Every frame is drawn alone from its own time, as the average of several moments and places in the lens: real motion
blur and depth of field, no doubled or interpolated frame.

## Make it

```sh
node scripts/game-film/verdicts.mjs <folder of the page and its assets> > verdicts.new.json   # look, then replace
npx tsx scripts/game-film/render.ts still out --size 3840x2160 --t 1.6,6.4,23.5
npx tsx scripts/game-film/render.ts video parts --size 3840x2160 --fps 60    # stopped? run it again, it goes on
npx tsx scripts/game-film/render.ts video parts-phone --size 1080x1920 --fps 60
npx tsx scripts/game-film/render.ts cuts x > cuts.json && python3 scripts/game-film/sound.py cuts.json sound.wav
```

`FILM_CHROMIUM` names another browser when Playwright's own is not there. Keep the output outside the repository.
