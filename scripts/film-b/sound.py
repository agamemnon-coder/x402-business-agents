"""The sound of the film, made here from noise and struck-metal arithmetic: no samples, no music. Every moment is taken from machine.py's own times.
python scripts/film-b/sound.py <out.wav>    (needs numpy, scipy and ffmpeg)"""
import re, subprocess, sys, wave
import numpy as np
from scipy.signal import butter, sosfilt, sosfiltfilt

SR = 48000; R = np.random.default_rng(1850)
LENGTHS = [("open", 4.5), ("read", 3.0), ("paid", 2.5), ("stop", 4.0), ("wait", 4.0), ("engrave", 4.0), ("split", 3.0), ("end", 5.0)]
AT, _t = {}, 0.0
for _n, _l in LENGTHS: AT[_n] = _t; _t += _l
N = int(_t * SR); mix = np.zeros((N, 2)); wet = np.zeros((N, 2))

def band(x, lo, hi, order=2): return sosfilt(butter(order, [lo, hi], "bandpass", fs=SR, output="sos"), x)
def noise(sec): return R.standard_normal(int(sec * SR))
def norm(x): return x / (np.abs(x).max() + 1e-9)
def shape(sec, points): return np.interp(np.arange(int(sec * SR)) / SR, *zip(*points))
def put(x, at, gain, pan=0.0, room=.25):
    i = int(at * SR); x = x[: max(0, N - i)] * gain; a = (pan + 1) * np.pi / 4; s = np.stack([x * np.cos(a), x * np.sin(a)], 1); mix[i:i + len(x)] += s; wet[i:i + len(x)] += s * room
def struck(modes, sec, hard=.002):
    """A struck body: partials (Hz, seconds to die away, strength), and the short noise of the blow."""
    t = np.arange(int(sec * SR)) / SR; x = sum(g * np.sin(2 * np.pi * f * t + R.uniform(0, 6.28)) * np.exp(-t / d) for f, d, g in modes); return norm(x * (1 - np.exp(-t / hard)))
def rustle(sec, lo=900, hi=7500, rough=60):
    """Paper: noise that opens and closes irregularly, as a sheet bends."""
    n = int(sec * SR); k = np.repeat(R.random(int(sec * rough) + 2) ** 3, SR // rough + 1)[:n]; k = sosfiltfilt(butter(2, 90, fs=SR, output="sos"), k); return norm(band(R.standard_normal(n), lo, hi) * np.clip(k, 0, None))

# the room: hardly there, and gone before the last words
t = np.arange(N) / SR; end = AT["end"]
room = norm(sosfilt(butter(2, 260, fs=SR, output="sos"), R.standard_normal(N))) * .5 + .22 * np.sin(2 * np.pi * 47 * t) + .16 * np.sin(2 * np.pi * 70.6 * t + np.sin(t * .4)) + .06 * np.sin(2 * np.pi * 141.5 * t) * (1 + np.sin(t * .9))
put(room * np.interp(t, [0, .8, AT["split"] + .78, AT["split"] + 1.2, end - .5, end], [0, 1, 1, .45, .3, 0]), 0, .050, 0, 0)

# open: the stack bursts up, turns in the air, files itself, one bill comes close
o = AT["open"]
put(rustle(1.1, 500, 6000, 90) * shape(1.1, [(0, 0), (.06, 1), (.35, .7), (1.1, 0)]), o + .15, .34)
for i in range(34): at = .35 + 3.0 * (i / 34) ** .9; d = R.uniform(.05, .13); put(rustle(d, 1200, 9000, 140) * shape(d, [(0, 0), (.012, 1), (d, 0)]), o + at, R.uniform(.07, .17), R.uniform(-.8, .8))
for i in range(12): put(struck([(R.uniform(170, 240), .03, 1), (R.uniform(500, 700), .012, .5)], .12) + .5 * rustle(.12, 1500, 8000, 200), o + 2.1 + i * .125, .075, (i % 5 - 2) * .25)
put(rustle(.9, 700, 6500, 50) * shape(.9, [(0, 0), (.55, 1), (.9, 0)]), o + 3.6, .20)

# read: a breath of light, and the seven stops
r = AT["read"]; put(norm(band(noise(3.0), 2500, 6000)) * shape(3.0, [(0, 0), (1.2, 1), (3.0, 0)]), r, .012)
for i in range(7): put(struck([(196 + 7 * i, .05, 1), (613 + 19 * i, .035, .5), (1480 + 40 * i, .02, .25), (3300, .008, .2)], .3), r + .10 + (6 - i) * .30 + .40, .15, (i - 3) * .22)

# paid: the bill slides in, the hard card touches down, both leave
p = AT["paid"]; put(rustle(.7, 600, 5000, 40) * shape(.7, [(0, .2), (.3, 1), (.7, 0)]), p, .13, -.2)
put(struck([(310, .035, 1), (890, .022, .6), (2150, .012, .5), (4200, .006, .4)], .2, .0008), p + .86, .20); put(struck([(98, .09, 1), (147, .06, .4)], .4), p + .87, .10)
put(rustle(.55, 700, 6000, 60) * shape(.55, [(0, 0), (.3, 1), (.55, 0)]), p + 1.88, .14, .3)

# stop: one dull metal hit. The word that follows is only a weight set down
s = AT["stop"]; put(norm(band(noise(.42), 120, 900)) * shape(.42, [(0, 0), (.40, 1), (.42, .2)]) ** 2, s, .10)
gate = struck([(46, .42, .55), (71.5, .40, .7), (109, .36, .9), (163, .30, 1), (251, .24, .85), (397, .17, .6), (631, .11, .4), (1010, .06, .22)], 2.6, .0015); blow = norm(sosfilt(butter(2, 1400, fs=SR, output="sos"), noise(.09)) * np.exp(-np.arange(int(.09 * SR)) / SR / .014))
put(gate, s + .42, .62, 0, .55); put(blow, s + .42, .30, 0, .4); put(struck([(52, .16, 1), (81, .10, .6), (167, .05, .3)], .7), s + 2.37, .22)

# wait: the light goes over the glass, twice
w = AT["wait"]
for at in (.95, 2.65): put(norm(sum(np.sin(2 * np.pi * f * np.arange(int(1.4 * SR)) / SR + R.uniform(0, 6)) for f in (1870, 2791, 4133))) * shape(1.4, [(0, 0), (.6, 1), (1.4, 0)]) ** 2, w + at, .009, 0, .8)

# engrave: the longest sound. A point goes through steel: a fine, slightly uneven hiss, the chatter of the tool, and the plate that answers
e = AT["engrave"]; sec = 3.86; n = int(sec * SR); tt = np.arange(n) / SR
slow = norm(sosfiltfilt(butter(2, 5, fs=SR, output="sos"), R.standard_normal(n))); fast = norm(sosfiltfilt(butter(2, 70, fs=SR, output="sos"), R.standard_normal(n))); press = shape(sec, [(0, 0), (.10, .8), (.9, .5), (2.0, .78), (2.9, .62), (3.5, 1), (sec, 0)])
x = R.standard_normal(n); cut = norm(band(x, 2600, 6200)) * .62 + norm(band(x, 900, 2300)) * .55 + norm(sum(g * band(x, f * .992, f * 1.008, 1) for f, g in ((743, .5), (1312, .7), (2217, 1), (3489, .8)))) * .55
chat = .72 + .28 * np.sin(2 * np.pi * np.cumsum(118 + 14 * slow) / SR); put(norm(cut * chat * (1 + .40 * slow + .28 * fast) * press), e + .06, .30, 0, .30); put(struck([(870, .05, 1), (2310, .03, .7), (5100, .012, .5)], .25, .0006), e + .06, .14)

# split: the wheel turns one step, then one dry crack
c = AT["split"]
for at, g in ((.37, .10), (.47, .10), (.62, .20)): put(struck([(520, .014, 1), (1730, .010, .8), (4100, .004, .6)], .1, .0004), c + at, g, .3)
d = noise(.5) * np.exp(-np.arange(int(.5 * SR)) / SR / .020); put(norm(band(d, 350, 9000)), c + .80, .62, .1, .12)
for i in range(16): u = R.exponential(.07); q = noise(.02) * np.exp(-np.arange(int(.02 * SR)) / SR / .0025); put(norm(band(q, R.uniform(700, 1800), 9500)), c + .81 + u, .34 * np.exp(-u * 9), R.uniform(-.2, .5), .1)
put(struck([(74, .10, 1), (118, .07, .6)], .5), c + .80, .24); put(struck([(52, .16, 1), (81, .10, .6), (167, .05, .3)], .7), c + 1.27, .18)

# end: nothing at all while the lines run in; then one low, soft weight under the words
put(struck([(55, .95, 1), (82.4, .85, .6), (110.2, .7, .45), (165, .4, .16)], 3.2, .09), end + 1.62, .17, 0, .3)

# a small steel room: two short noise tails, one for each ear
tail = lambda: band(noise(.9), 160, 5200) * np.exp(-np.arange(int(.9 * SR)) / SR / .16)
for ch in (0, 1): h = tail(); size = 1 << int(np.ceil(np.log2(N + len(h)))); y = np.fft.irfft(np.fft.rfft(wet[:, ch], size) * np.fft.rfft(h, size), size)[:N]; mix[:, ch] += y * .030
mix[int((end + .10) * SR):int((end + 1.55) * SR)] *= 0; k = int(.10 * SR); mix[int(end * SR):int(end * SR) + k] *= np.linspace(1, 0, k)[:, None]; k = int(.5 * SR); mix[-k:] *= np.linspace(1, 0, k)[:, None]

def limit(x, top):
    """Look-ahead limiter: the gain is down before the peak arrives and returns slowly."""
    from scipy.ndimage import minimum_filter1d, uniform_filter1d
    g = np.minimum(1, top / (np.abs(x).max(1) + 1e-9)); return x * uniform_filter1d(minimum_filter1d(g, 4801), 2401)[:, None]
def save(path, x):
    with wave.open(path, "wb") as f: f.setnchannels(2); f.setsampwidth(2); f.setframerate(SR); f.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())
def measure(path):
    log = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", path, "-af", "ebur128=peak=true", "-f", "null", "-"], capture_output=True, text=True).stderr.split("Summary:")[-1]; return float(re.search(r"I:\s+(-?[\d.]+)", log)[1]), float(re.search(r"Peak:\s+(-?[\d.]+)", log)[1])

out = sys.argv[1]; gain = 1.0
for _ in range(9):
    y = limit(mix * gain, 10 ** (-1.6 / 20)); save(out, y); loud, peak = measure(out); gain *= 10 ** (np.clip(-16 - loud, -9, 9) / 20)
    if abs(loud + 16) < .15: break
print(f"{N / SR:.1f} s, {loud} LUFS, true peak {peak} dB, gain {20 * np.log10(gain):.1f} dB")
rms = lambda a, b: 20 * np.log10(np.sqrt((y[int(a * SR):int(b * SR)] ** 2).mean()) + 1e-9)
for n, l in LENGTHS: q = y[int(AT[n] * SR):int((AT[n] + l) * SR)]; print(f"{n:8} rms {rms(AT[n], AT[n] + l):6.1f} dB  peak {20 * np.log10(np.abs(q).max() + 1e-9):6.1f} dB")
