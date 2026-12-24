# The film's sounds and music, made here from sines and noise: no recording, no sample, no voice.
# Run: python3 scripts/game-film/sound.py <cuts.json from render.ts cuts> <out.wav>
# 120 beats a minute, as the cuts. D minor while the thief tries, silence before the seal breaks, D major at the end.
import json, sys, wave
import numpy as np

SR, BEAT = 48000, .5
film = json.load(open(sys.argv[1])); TOTAL = film["total"]; CUTS = {c["name"]: c for c in film["cuts"]}
N = int(round(SR * TOTAL)); dry = np.zeros((N + SR * 6, 2)); wet = np.zeros_like(dry); R = np.random.default_rng(11)

def add(x, t, gain=1., pan=0., send=.2):
    i = int(t * SR)
    if i < 0: x = x[-i:]; i = 0
    n = min(len(x), len(dry) - i)
    if n <= 0: return
    a = (pan + 1) * np.pi / 4; s = x[:n, None] * np.array([np.cos(a), np.sin(a)]) * gain * 1.3
    dry[i:i + n] += s; wet[i:i + n] += s * send
def T(d): return np.arange(int(d * SR)) / SR
def hz(m): return 440 * 2 ** ((m - 69) / 12)
def band(d, lo, hi):
    n = int(d * SR); f = np.maximum(np.fft.rfftfreq(n, 1 / SR), 1); s = np.fft.rfft(R.standard_normal(n)) / (1 + (lo / f) ** 4) / (1 + (f / hi) ** 4); x = np.fft.irfft(s, n); return x / np.abs(x).max()
def edge(x, a=.002, b=.03):
    x = x.copy(); i, j = max(1, int(a * SR)), int(b * SR); x[:i] *= np.linspace(0, 1, i); x[-j:] *= np.linspace(1, 0, j); return x
def drop(d, f0, f1, fall, damp): t = T(d); return edge(np.sin(2 * np.pi * np.cumsum(f1 + (f0 - f1) * np.exp(-t * fall)) / SR) * np.exp(-t * damp), .001, .08)
def bell(m, d=2.6):
    t, f = T(d), hz(m); return edge(sum(a * np.sin(2 * np.pi * f * r * t) * np.exp(-t * q) for r, a, q in ((1, 1, 1.7), (2, .35, 2.6), (3.01, .16, 4.5), (5.4, .06, 8))))
def string(m, d=.34): # a short plucked low string: the thief on his toes
    t, f = T(d), hz(m); return edge(sum(np.sin(2 * np.pi * f * k * t + k) * np.exp(-t * (7 + 4 * k)) / k ** 1.25 for k in range(1, 9)) + .12 * band(d, 900, 3000) * np.exp(-t * 90))
def pad(m, d, bright=.42):
    t, f = T(d), hz(m); x = sum(np.sin(2 * np.pi * f * 2 ** (c / 12) * k * t + R.random() * 6) * bright ** (k - 1) / k for c in (-.055, 0, .06) for k in range(1, 6)); a = np.minimum(1, t / .25) * np.minimum(1, (d - t) / .6); return x * np.sin(a.clip(0, 1) * np.pi / 2) ** 2 / 4
def whoosh(d, top=.8): # air that comes nearer until `d`
    t = T(d + .12); k = np.minimum(1, t / d); lowb, high = band(d + .12, 160, 900), band(d + .12, 900, 6000); return edge((lowb * k ** 2 + top * high * k ** 4) * np.where(t < d, 1, np.exp(-(t - d) * 60)), .01, .03)

# ---- The pictures' own sounds: render.ts prints when each one happens. ----
def slam(t, g):
    add(drop(1.0, 150, 41, 26, 5.5), t, .74 * g, 0, .22); x = T(.6); add(edge(band(.6, 180, 1900) * np.exp(-x * 24)), t, .52 * g, 0, .5)
    for f, a, q in ((523, .10, 9), (1187, .07, 12), (2093, .05, 16), (3370, .03, 22)): add(edge(np.sin(2 * np.pi * f * T(.7)) * np.exp(-T(.7) * q)), t, a * g, .2, .6) # the glass rings
for e in film["events"]:
    t, k, v = e["at"], e["kind"], e["v"]
    if k == "paper": x = T(.34); add(edge(band(.34, 700, 5200) * (.3 * np.exp(-((x - .10) / .07) ** 2) + .9 * (x > .17) * np.exp(-(x - .17).clip(0) * 42))), t - .17, .5, .2, .25); add(drop(.4, 120, 70, 30, 14), t, .42, 0, .15)
    elif k == "shade": add(drop(1.5, 66, 43, 2, 2.2), t, .5, 0, .4); add(whoosh(.35, .1), t - .3, .16, -.4, .4)
    elif k == "fan": [add(edge(band(.09, 1200, 6500) * np.exp(-T(.09) * 50)), t + i * .075, .28, -.4 + i * .25, .2) for i in range(4)]
    elif k == "key": x = T(.07); add(edge(band(.07, 1300, 6200) * np.exp(-x * 120) + .55 * np.sin(2 * np.pi * (205 + 26 * R.random()) * x) * np.exp(-x * 75), .0006, .01), t, .26 + .06 * R.random(), .24 * np.sin(v * .4), .12)
    elif k == "flight": add(whoosh(max(.3, v)), t, .30, -.15, .3)
    elif k == "pass": add(whoosh(.13, .5), t - .13, .22, .3, .4); add(bell(74 + [0, 3, 7, 10][int(v) % 4], .8), t, .085, .25, .5)
    elif k == "slam": slam(t, v)
    elif k == "drop": add(whoosh(.2), t - .2, .15); add(drop(.5, 210, 72, 24, 11), t, .62, .1, .2); add(edge(band(.12, 500, 3500) * np.exp(-T(.12) * 60)), t, .28, .1, .2)
    elif k == "gong":
        add(drop(1.2, 110, 52, 22, 4), t, .6, 0, .3); x = T(1.6); [add(edge(np.sin(2 * np.pi * f * x) * np.exp(-x * q)), t, a, -.1, .6) for f, a, q in ((147, .20, 2.2), (233, .12, 2.8), (411, .08, 4), (655, .05, 6))]
    elif k == "seal": [add(bell(m, 2.2), t + i * .06, .07, -.3 + .15 * i, .7) for i, m in enumerate((62, 69, 74, 77))]
    elif k == "tick": add(edge(band(.1, 900, 4600) * np.exp(-T(.1) * 90) + .8 * np.sin(2 * np.pi * 360 * T(.1)) * np.exp(-T(.1) * 60), .0008, .02), t, .42, .15, .35)
    elif k == "snap":
        x = T(1.0); w = x / 1.0; add(edge((np.sin(2 * np.pi * np.cumsum(56 + 46 * w ** 2) / SR) + .5 * np.sin(2 * np.pi * np.cumsum(59 + 50 * w ** 2) / SR)) * w ** 2, .02, .012), t - 1.12, .30, 0, .15) # it strains, then a breath of nothing
        x = T(.6); crack = sum((x > o) * np.exp(-(x - o).clip(0) * q) * a * band(.6, 700, 8500) for o, q, a in ((0, 55, 1), (.02, 90, .7), (.05, 70, .7), (.09, 100, .5), (.15, 80, .35), (.24, 90, .2))); add(edge(crack, .0006, .05), t, .62, .1, .45); add(drop(1.4, 170, 38, 28, 4), t, .80, 0, .25)
        [add(bell(m, 1.2), t + .01 + .03 * i, .05, -.6 + .3 * i, .8) for i, m in enumerate((97, 92, 101, 89, 95))]
    elif k == "stamp": add(drop(.35, 160, 74, 34, 15), t + .08, .50, .25, .15); add(edge(band(.16, 300, 2600) * np.exp(-T(.16) * 46)), t + .08, .42, .25, .25)
    elif k == "zero": [add(bell(m, 2.8), t + i * .018, .10, -.3 + .2 * i, .6) for i, m in enumerate((62, 66, 69, 74))]; add(drop(1.2, 100, 73, 20, 3), t, .5, 0, .2)
    elif k == "home": add(drop(1.6, 110, 36.7, 18, 2.4), t, .6, 0, .3); [add(bell(m, 4.4), t + i * .03, .085, -.5 + .2 * i, .7) for i, m in enumerate((50, 62, 69, 74, 78, 81))]
    elif k == "bell": [add(bell(m, 3.4), t + i * .125, .055, -.3 + .2 * i, .7) for i, m in enumerate((81, 86, 90, 93))]

# ---- The music: a plucked string and a beat that push on, and stop dead at every slam. ----
LINE = [38, 0, 38, 41, 0, 38, 44, 43, 38, 0, 38, 41, 0, 45, 44, 41]; events = film["events"]
hits = [e["at"] for e in events if e["kind"] in ("slam", "gong")]; cent, score, end = (CUTS[n]["at"] for n in ("cent", "score", "end"))
def still(t): return any(h - .02 < t < h + .74 for h in hits) or cent - .02 < t < score - .01 or t >= end - .02
for h in range(int(TOTAL / BEAT * 2)):
    t = h * BEAT / 2
    if still(t): continue
    grow = .7 + .3 * min(1, t / 18); m = LINE[h % 16] if t < score else [38, 0, 45, 50, 0, 45, 43, 45][h % 8]
    if m: add(string(m), t, .30 * grow, -.12, .18); add(string(m + 12, .2), t, .10 * grow, .3, .3)
    if h % 2 == 0 and t >= 2.9: add(drop(.36, 125, 47, 38, 12), t, .40 * grow, 0, .04)
    if h % 2 == 1 and t >= 2.9: add(edge(band(.07, 5500, 12000) * np.exp(-T(.07) * 60)), t, .075, .3, .1)
for t, d, ns in ((0, 3.2, (50, 57, 62)), (3, 4.0, (50, 57, 65)), (9, 2.6, (48, 55, 63)), (13.25, 2.6, (46, 53, 62)), (17.25, 1.8, (45, 52, 61)), (cent, 2.2, (50, 57, 62, 65)), (score, 3.3, (43, 55, 62, 66)), (end, TOTAL - end + .4, (38, 50, 57, 62, 66))):
    for i, m in enumerate(ns): add(pad(m, d + .3), t, .085, (-.5, .4, -.1, .5, 0)[i], .5)

# ---- The room, and the level. ----
n = int(1.7 * SR); w = np.arange(n) / SR; out = dry.copy()
for ch in range(2):
    ir = R.standard_normal(n) * np.exp(-w * 4.2) * np.minimum(1, w / .008); f = np.maximum(np.fft.rfftfreq(n, 1 / SR), 1); ir = np.fft.irfft(np.fft.rfft(ir) / (1 + (f / 4600) ** 2) / (1 + (200 / f) ** 2), n); ir /= np.sqrt((ir ** 2).sum()); size = len(wet) + n; out[:, ch] += np.fft.irfft(np.fft.rfft(wet[:, ch], size) * np.fft.rfft(ir, size), size)[:len(wet)] * .8
out = out[:N]; out *= (np.sin(np.minimum(1, (TOTAL - np.arange(N) / SR) / 1.1).clip(0, 1) * np.pi / 2) ** 2)[:, None]
out = np.tanh(out / np.abs(out).max() * 2.2); out *= 10 ** (-1.5 / 20) / np.abs(out).max(); pcm = (out * 8388607).astype("<i4")
with wave.open(sys.argv[2], "wb") as f: f.setnchannels(2); f.setsampwidth(3); f.setframerate(SR); f.writeframes(np.frombuffer(pcm.tobytes(), np.uint8).reshape(-1, 4)[:, :3].tobytes())
print(f"{TOTAL} s, {len(out)} samples, peak {np.abs(out).max():.3f}")
