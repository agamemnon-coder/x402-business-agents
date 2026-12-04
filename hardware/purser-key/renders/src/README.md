# Render sources

Concept renders of Purser Key. Not photographs; the screen shows fictional test data.

| Output | Source | How |
|---|---|---|
| `../purser-key-hero.png` | `scene.html?view=hero` | three.js 0.170.0, screenshot 1600 x 1000 |
| `../purser-key-display.png` | `scene.html?view=top` | as above |
| `../purser-key-exploded.svg` | `exploded.py` | `python3 hardware/purser-key/renders/src/exploded.py > hardware/purser-key/renders/purser-key-exploded.svg` |

To render the PNGs (from a scratch folder, so `node_modules` stays out of the repository):

```sh
mkdir -p /tmp/pk && cp hardware/purser-key/renders/src/{scene.html,mark.js,shot.cjs} /tmp/pk/ && cd /tmp/pk
npm i three@0.170.0 playwright
python3 -m http.server 8791 --bind 127.0.0.1 &
node shot.cjs "scene.html?view=hero" hero.png 1600 1000 1
node shot.cjs "scene.html?view=top" top.png 1600 1000 1
```

`shot.cjs` waits for `window.__done`, which the scene sets after its one frame. It uses Chromium's software WebGL
(SwiftShader); on a machine short of memory the renderer can be killed, and a retry is all it takes. `mark.js` is
the Purser Security mark (shield and feather) as SVG paths; the page loads Inter and JetBrains Mono from the system.
