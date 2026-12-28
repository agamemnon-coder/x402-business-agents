# The film's music and sounds, made here from sines and noise: no recording, no sample, no voice.
# Run: python3 scripts/film/sound.py <cuts.json from render.ts cuts> <out.wav>
# 100 beats a minute, as the cuts. D major, with a dark turn on the trick bill; the seal closes on the brightest chord.
import json, sys, wave
import numpy as np

SR, BEAT = 48000, .6
film = json.load(open(sys.argv[1])); TOTAL = film["total"]; CUTS = {c["name"]: c for c in film["cuts"]}
N = int(SR * TOTAL); dry = np.zeros((N + SR * 6, 2)); wet = np.zeros_like(dry); R = np.random.default_rng(7)

def at(scene, own):
    """The film's time of a moment in a scene's own time; None if this cut does not show it."""
    c = CUTS.get(scene)
    if not c or own < c["from"] - .02 or own > c["from"] + c["long"] + .02: return None
    return c["at"] + own - c["from"]

def add(sig, t, gain=1., pan=0., send=.2):
    if t is None: return
    i = int(t * SR)
    if i < 0: sig = sig[-i:]; i = 0
    n = min(len(sig), len(dry) - i)
    if n <= 0: return
    a = (pan + 1) * np.pi / 4; s = sig[:n, None] * np.array([np.cos(a), np.sin(a)]) * gain * 1.3
    dry[i:i + n] += s; wet[i:i + n] += s * send

def T(d): return np.arange(int(d * SR)) / SR
def hz(m): return 440 * 2 ** ((m - 69) / 12)
def band(d, lo, hi, tilt=0.):
    n = int(d * SR); f = np.fft.rfftfreq(n, 1 / SR); s = np.fft.rfft(R.standard_normal(n)); f1 = np.maximum(f, 1)
    s *= 1 / (1 + (lo / f1) ** 4) / (1 + (f1 / hi) ** 4) * f1 ** tilt; x = np.fft.irfft(s, n); return x / np.abs(x).max()
def edge(x, a=.004, b=.02):
    x = x.copy(); i, j = int(a * SR), int(b * SR); x[:i] *= np.linspace(0, 1, i); x[-j:] *= np.linspace(1, 0, j); return x

def piano(m, d=3.2, soft=1.):
    """A felt piano: few overtones, each dying at its own pace, and a quiet hammer."""
    t, f = T(d), hz(m); x = np.zeros_like(t)
    for k in range(1, 8):
        fk = f * k * np.sqrt(1 + .00035 * k * k)
        if fk > 9000: break
        x += np.sin(2 * np.pi * fk * t + k) * np.exp(-t * (.9 + .75 * k + f / 900)) * (1 / k ** 1.9) * (soft if k > 2 else 1)
    x += band(d, 200, 900) * np.exp(-t * 60) * .10; return edge(x, .003, .05)
def pad(m, d, bright=.5):
    t, f = T(d), hz(m); x = np.zeros_like(t)
    for c in (-.055, 0, .06):
        for k in range(1, 6): x += np.sin(2 * np.pi * (f * 2 ** (c / 12)) * k * t + R.random() * 6) * bright ** (k - 1) / k
    a = np.minimum(1, t / .7) * np.minimum(1, (d - t) / 1.0); return x * np.sin(a.clip(0, 1) * np.pi / 2) ** 2 / 4
def bass(m, d):
    t, f = T(d), hz(m); return edge((np.sin(2 * np.pi * f * t) + .28 * np.sin(4 * np.pi * f * t) + .08 * np.sin(6 * np.pi * f * t)) * np.exp(-t * .9), .012, .12)
def kick():
    t = T(.42); p = 2 * np.pi * np.cumsum(47 + 62 * np.exp(-t * 38)) / SR; return edge(np.sin(p) * np.exp(-t * 11), .002, .05)
def shaker(): t = T(.09); return band(.09, 5000, 11000) * np.exp(-t * 55) * np.minimum(1, t / .006)
def bell(m, d=2.6):
    t, f = T(d), hz(m); return edge(sum(a * np.sin(2 * np.pi * f * r * t) * np.exp(-t * q) for r, a, q in ((1, 1, 1.7), (2.0, .35, 2.6), (3.01, .16, 4.5), (5.4, .06, 8))), .002, .05)

# ---- Harmony: one chord a bar of four beats. ----
D, Bm, G, A, Em, Fs = (38, [62, 66, 69, 74]), (35, [59, 62, 66, 74]), (31, [59, 62, 67, 71]), (33, [57, 61, 64, 73]), (40, [59, 64, 67, 71]), (30, [57, 61, 66, 69])
GOOD = [D, Bm, G, A]
def chord(t):
    for name, seq in (("trick", [Em, Em]), ("stopped", [Fs, Fs]), ("waits", [G, A]), ("signs", [Bm, G, D, A]), ("cent", [D, Em, A]), ("paid", [D]), ("booked", [Bm]), ("proof", [G]), ("evening", [A, D]), ("end", [D, G, D])):
        c = CUTS.get(name)
        if c and c["at"] - 1e-6 <= t < c["at"] + c["long"] - 1e-6: return seq[min(len(seq) - 1, int((t - c["at"] + 1e-6) / (4 * BEAT)))]
    return GOOD[int(t / (4 * BEAT) + 1e-6) % 4]
def scene(t):
    for c in film["cuts"]:
        if c["at"] - 1e-6 <= t < c["at"] + c["long"] - 1e-6: return c["name"], t - c["at"] + c["from"]
    return "end", 9.
PULSE = {"line": 1, "limit": 1, "waits": .55, "signs": .8, "paid": 1, "booked": 1, "proof": 1, "end": .45}
beats = int(round(TOTAL / BEAT)); last, start = None, 0
for b in range(beats + 1): # pads: held as long as the chord stands
    c = chord(b * BEAT) if b < beats else None
    if c is not last:
        if last is not None:
            d = (b - start) * BEAT + 1.0; tail = b == beats
            for i, m in enumerate(last[1]): add(pad(m - (12 if i == 3 else 0), d + (1.2 if tail else 0), .42), start * BEAT - .15, .060, (-.5, .4, -.15, .55)[i], .5)
        last, start = c, b
ARP = [0, 2, 1, 3, 2, 1, 3, 2]
for h in range(beats * 2):
    t = h * BEAT / 2; name, own = scene(t); root, ns = chord(t); p = PULSE.get(name, 0)
    if t > TOTAL - 1.9: continue
    if p:
        if name == "signs" and own < 1.4: p = 0
        if h % 2 == 0 and p: add(kick(), t, .30 * p, 0, .05)
        if h % 2 == 1 and p >= .8: add(shaker(), t + R.random() * .004, .035 * p, .3, .15)
    if h % 4 == 0 and name not in ("pile", "trick") and not (name == "evening"): add(bass(root, 1.15), t, .15, 0, .05)
    quiet = {"trick": 0, "stopped": 0, "evening": .5, "cent": .6}.get(name, 1)
    if name == "signs" and own < 1.4: quiet = .5
    if name == "cent" and 1.2 < own < 3.4: quiet = 0
    if name == "pile": quiet = .8 if h % 2 == 0 else 0
    if name == "evening" and h % 2: quiet = 0
    if quiet: add(piano(ns[ARP[h % 8]] + (12 if h % 8 in (3, 6) and name in ("signs", "paid", "proof", "end") else 0), 2.6, .5), t, .105 * quiet * (1 + .15 * (h % 4 == 0)) * (.94 + .1 * R.random()), (-.35, .3, -.1, .4)[h % 4], .45)

# ---- The pictures' own sounds. ----
def paper(k): # a sheet comes down: a breath of air and a soft slap
    d = .34; t = T(d); return edge(band(d, 700, 5200) * (np.exp(-((t - .10) / .07) ** 2) * .30 + (t > .17) * np.exp(-(t - .17).clip(0) * 42) * .9) + np.sin(2 * np.pi * (95 + 20 * k) * t) * (t > .17) * np.exp(-(t - .17).clip(0) * 34) * .9)
LAND = [2, 3, 3.5, 4, 4.5, 5, 5.25, 5.5, 5.75, 6, 6.25, 6.5, 6.7, 6.9, 7.1, 7.3, 7.45, 7.6, 7.75, 7.9, 8.05, 8.2, 8.32, 8.44, 8.56, 8.68, 8.8, 8.9, 9.0, 9.1, 9.2, 9.3]
for i, b in enumerate(LAND):
    t = at("pile", b * BEAT)
    if t is not None: add(paper(R.random()), t - .17, .29 * (1 if i < 7 else .62), R.random() * .8 - .1, .22)
for k in range(8): # read, then checked
    t = at("line", (k + .55) * BEAT)
    if t is None: continue
    s = T(.36); f = 1150 + 750 * s / .36; add(edge(np.sin(2 * np.pi * np.cumsum(f) / SR) * np.sin(np.pi * s / .36) ** 2 + .5 * band(.36, 3000, 9000) * np.sin(np.pi * s / .36) ** 2), t - .18, .016, .1, .3)
    c = at("line", (k + .55) * BEAT + .32)
    if c is not None: add(bell(86 if k % 2 else 81, .5) * np.exp(-T(.5) * 9), c, .050, .15, .4)
t = at("limit", .72)
if t is not None: add(bell(81, 1.2), t, .05, .3, .5); add(paper(.4), t - .3, .10, .2, .2)
def low(d, f0, f1): t = T(d); return edge(np.sin(2 * np.pi * np.cumsum(f0 + (f1 - f0) * t / d) / SR) * np.exp(-t * 2.4 / d * 1.4), .01, .1)
t = CUTS["trick"]["at"]; add(low(2.2, 62, 41), t, .34, 0, .35); add(band(1.2, 200, 1400) * np.linspace(0, 1, int(1.2 * SR)) ** 3, at("trick", 1.2), .05, 0, .4)
for i in range(4): # the four digits turn, a dry click each
    c = T(.11); add(edge(band(.11, 900, 4200) * np.exp(-c * 90) + .8 * np.sin(2 * np.pi * (330 - 28 * i) * c) * np.exp(-c * 55), .001, .02), at("trick", 2.43 + .15 * i), .17, .1 * i, .35)
t = CUTS["stopped"]["at"] # stopped: a door, closed softly, for good
s = T(1.4); add(edge(np.sin(2 * np.pi * np.cumsum(46 + 70 * np.exp(-s * 30)) / SR) * np.exp(-s * 5) + .25 * band(1.4, 120, 900) * np.exp(-s * 26), .001, .1), t, .62, 0, .30)
t = at("waits", 2.62); add(band(.5, 500, 3000) * np.sin(np.pi * T(.5) / .5) ** 2, None if t is None else t - .25, .045, .2, .3)
t = at("waits", 3.0); w = T(1.8); add(band(1.8, 180, 1500) * (w / 1.8) ** 2 * np.minimum(1, (1.8 - w) / .12), t, .075, 0, .4)
t = at("signs", .35); add(bell(86, .7), t, .035, 0, .5)
t = at("signs", .95); add(bell(81, 1.6), t, .075, -.1, .5); add(bell(88, 1.6), None if t is None else t + .11, .075, .1, .5)
# The nib on paper: grain that follows the strokes, louder when the camera is near.
c = CUTS["signs"]; own = np.arange(int(c["long"] * SR)) / SR + c["from"]; grain = band(c["long"], 1900, 6800, -.25)
stroke = .55 + .45 * np.sin(2 * np.pi * 3.4 * own + 1.3 * np.sin(2 * np.pi * .61 * own)); near = np.interp(own, [0, 1.45, 1.75, 2.8, 5.0, 7.0, 8.3, 8.45], [0, 0, .6, 1, 1, .42, .30, 0])
flick = np.interp(np.arange(len(own)) / 600, np.arange(len(own) // 600 + 2), np.abs(R.standard_normal(len(own) // 600 + 2)).clip(.2, 2)); add(grain[:len(own)] * stroke * near * flick, c["at"], .050, .2, .12)
t = at("signs", 8.4) # the seal closes: the brightest chord, on the beat
if t is not None:
    for i, m in enumerate((62, 69, 74, 78, 81, 86)): add(bell(m, 3.4), t + i * .022, .072, -.5 + i * .2, .7)
    add(low(1.6, 73, 73), t, .22, 0, .3)
t = at("cent", .98); add(edge(band(.1, 900, 4200) * np.exp(-T(.1) * 90), .001, .02), t, .17, .2, .3)
t = at("cent", 1.3); w = T(1.1); add((np.sin(2 * np.pi * 58 * w) + .6 * np.sin(2 * np.pi * 61.5 * w)) * (w / 1.1) ** 2 * np.minimum(1, (1.1 - w) / .03), t, .17, 0, .2)
t = at("cent", 2.4); w = T(.5) # the crack
crack = sum(np.where(w > o, np.exp(-(w - o).clip(0) * q), 0) * a * band(.5, 700, 7800) for o, q, a in ((0, 60, 1), (.018, 90, .6), (.041, 70, .7), (.075, 110, .4), (.12, 90, .25))); add(edge(crack, .0008, .05), t, .23, .1, .4); add(edge(np.sin(2 * np.pi * np.cumsum(44 + 80 * np.exp(-T(1.2) * 34)) / SR) * np.exp(-T(1.2) * 5.5), .001, .1), t, .55, 0, .25)
t = at("cent", 3.97); add(paper(.9), None if t is None else t - .17, .20, .1, .25)
for i, m in enumerate((74, 81, 86)): add(bell(m, 2.0), None if t is None else t + .05 + i * .03, .055, -.2 + i * .2, .6)
def hit(t, ns, g=.09):
    for i, m in enumerate(ns): add(piano(m, 3.4, .9), t, g, -.3 + .2 * i, .5)
hit(CUTS["paid"]["at"], (50, 62, 69, 78, 81)); w = T(1.5); add(band(1.5, 300, 2600) * np.sin(np.pi * w / 1.5) ** 2, CUTS["paid"]["at"], .035, .3, .5)
if "booked" in CUTS: hit(CUTS["booked"]["at"], (47, 62, 66, 74, 78)); [add(bell(m, .7), at("booked", .30 + i * .15), .035, -.4 + i * .2, .5) for i, m in enumerate((74, 78, 81, 85, 86))]
if "proof" in CUTS: hit(CUTS["proof"]["at"], (43, 59, 67, 74, 83))
if "evening" in CUTS: hit(CUTS["evening"]["at"], (45, 57, 64, 69), .075); hit(at("evening", 2.4), (38, 62, 66, 69), .06)
hit(CUTS["end"]["at"], (38, 50, 62, 69, 74, 78), .10); t = at("end", 2.4)
if t is not None: [add(bell(m, 3.), t + i * .05, .05, -.2 + .2 * i, .7) for i, m in enumerate((81, 86, 90))]

# ---- The room, and the level. ----
n = int(2.4 * SR); w = np.arange(n) / SR; out = dry.copy()
for ch in range(2):
    ir = R.standard_normal(n) * np.exp(-w * 2.9) * np.minimum(1, w / .012); f = np.fft.rfftfreq(n, 1 / SR); ir = np.fft.irfft(np.fft.rfft(ir) / (1 + (np.maximum(f, 1) / 4200) ** 2) / (1 + (180 / np.maximum(f, 1)) ** 2), n); ir /= np.sqrt((ir ** 2).sum())
    size = len(wet) + n; out[:, ch] += np.fft.irfft(np.fft.rfft(wet[:, ch], size) * np.fft.rfft(ir, size), size)[:len(wet)] * .85
out = out[:N]; env = np.minimum(1, (TOTAL - np.arange(N) / SR) / 1.3).clip(0, 1); out *= (np.sin(env * np.pi / 2) ** 2)[:, None]
out = np.tanh(out / np.abs(out).max() * 1.1); out *= 10 ** (-3.5 / 20) / np.abs(out).max(); pcm = (out * 8388607).astype(np.int32)
with wave.open(sys.argv[2], "wb") as f: f.setnchannels(2); f.setsampwidth(3); f.setframerate(SR); f.writeframes(np.frombuffer(pcm.astype("<i4").tobytes(), np.uint8).reshape(-1, 4)[:, :3].tobytes())
print(f"{TOTAL} s, {len(out)} samples, peak {np.abs(out).max():.3f}")
