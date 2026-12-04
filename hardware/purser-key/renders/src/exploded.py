"""Purser Key: the exploded-view diagram (SVG), drawn in isometric projection from the concept's plan dimensions.

    python3 hardware/purser-key/renders/src/exploded.py > hardware/purser-key/renders/purser-key-exploded.svg

Concept dimensions (docs/05-industrial-design.md): body 86 x 52 x 9.5 mm. Layer thicknesses are design targets, not
measurements of a built device.
"""
import math

W, D, R = 86.0, 52.0, 10.5          # plan, mm
S = 4.6                              # px per mm
C30, S30 = math.cos(math.radians(30)), math.sin(math.radians(30))
OX, OY = 440, 960                    # where plan (0, 0) at height 0 lands


def proj(x, z, h):
    """Plan x (right), z (towards viewer), height h (mm) -> SVG px, isometric."""
    return (OX + (x - z) * C30 * S, OY + (x + z) * S30 * S - h * S)


def rrect(w, d, r, n=10):
    pts = []
    cx, cz = w / 2 - r, d / 2 - r
    for sx, sz, a0 in [(1, -1, -90), (1, 1, 0), (-1, 1, 90), (-1, -1, 180)]:
        for i in range(n + 1):
            a = math.radians(a0 + 90 * i / n)
            pts.append((sx * cx + r * math.cos(a), sz * cz + r * math.sin(a)))
    return pts


def path(pts, h):
    return "M" + " L".join(f"{x:.1f},{y:.1f}" for x, y in (proj(px, pz, h) for px, pz in pts)) + "Z"


def slab(pts, h, t, top, side, stroke, extra="", side_extra=""):
    out = []
    steps = max(2, int(t * 3))
    for i in range(steps):
        out.append(f'<path d="{path(pts, h - t + t * i / steps)}" fill="{side}" {side_extra}/>')
    out.append(f'<path d="{path(pts, h)}" fill="{top}" stroke="{stroke}" stroke-width="1.2" {extra}/>')
    return "\n".join(out)


def rect(x0, z0, x1, z1):
    return [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]


def circle(cx, cz, r, n=40):
    return [(cx + r * math.cos(2 * math.pi * i / n), cz + r * math.sin(2 * math.pi * i / n)) for i in range(n)]


body = rrect(W, D, R)
inner = rrect(W - 4, D - 4, R - 2)
FPX = -W / 2 + 2 + 3 + 57 + (W - 4 - 3 - 57) / 2   # fingerprint centre x, as in the render
GAP = 24.0                                          # mm of explode between layers (vertical)

# (name, spec, top height, thickness, draw function)
layers = []   # one list of SVG elements per layer, top layer first
svg = []
label = []
leaders = []


def leader(h, text1, text2, idx, at):
    # from the layer's right-hand corner to the label column
    x, y = proj(at[0], at[1], h)
    ly = y + 6
    leaders.append(f'<path d="M{x:.1f},{y:.1f} L930,{y:.1f}" fill="none" stroke="#5b6478" stroke-width="1" stroke-dasharray="3 3"/>')
    leaders.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="3.2" fill="#9db8ff"/>')
    label.append(f'<text x="944" y="{ly:.1f}" class="t">{text1}</text>')
    label.append(f'<text x="944" y="{ly + 21:.1f}" class="s">{text2}</text>')


h = 0.0
items = [
    ("glass", "Cover glass", "0.7 mm strengthened glass, AR coat, printed bezel, sensor cut-out"),
    ("epd", "E-paper display + front light", "2.7-inch class, 264 x 176, driven only from the secure world"),
    ("nfc", "NFC coil + ferrite, under the glass", "RF window: the antenna sits where the metal is not"),
    ("pcb", "Main board", "MCU (Cortex-M33, TrustZone), secure element, BLE, USB-C, confirm switch"),
    ("mesh", "Tamper mesh + evidence label", "Flex mesh over MCU and SE; a broken label shows"),
    ("bat", "Battery", "Li-ion pouch, about 150 mAh (estimate), for BLE and NFC signing"),
    ("case", "Enclosure", "Anodised 6000-series aluminium unibody, laser-etched mark"),
]
H_TOP = 6 * GAP
ANCHOR = {"glass": (W / 2 - 5, -D / 2 + 3), "epd": (-W / 2 + 64, -D / 2 + 6), "nfc": (W / 2 - 6, -D / 2 + 5),
          "pcb": (W / 2 - 5, -D / 2 + 3), "mesh": (22, -20), "bat": (25, -15), "case": (W / 2 - 3, -D / 2 + 2)}
for idx, (key, t1, t2) in enumerate(items):
    h = H_TOP - idx * GAP
    svg = []
    layers.append(svg)
    if key == "glass":
        svg.append(slab(inner, h, 0.7, "url(#glass)", "#1d2432", "#8fa3c7", 'fill-opacity="0.5"', 'fill-opacity="0.25"'))
        svg.append(f'<path d="{path(circle(FPX, 0, 7.2), h)}" fill="#0b0e14" stroke="#8fa3c7" stroke-width="1"/>')
    elif key == "epd":
        epd = rect(-W / 2 + 4, -D / 2 + 6, -W / 2 + 4 + 60, D / 2 - 6)
        svg.append(slab(epd, h, 1.2, "#e9e8e1", "#9a9a94", "#c9c8c0"))
        for k, (zz, ww) in enumerate([(-14, 28), (-7, 46), (0, 36), (6, 40), (14, 30)]):
            seg = rect(-W / 2 + 9, zz - 1.4, -W / 2 + 9 + ww, zz + 1.4)
            svg.append(f'<path d="{path(seg, h + 0.01)}" fill="#16181c" opacity="{0.85 if k in (1, 3) else 0.45}"/>')
        sensor = circle(FPX, 0, 6.5)
        svg.append(slab(sensor, h, 1.6, "#2a3140", "#151a24", "#c9cdd4"))
        svg.append(f'<path d="{path(circle(FPX, 0, 7.0), h + 0.05)}" fill="none" stroke="#7ee2bd" stroke-width="1.6"/>')
    elif key == "nfc":
        for k in range(4):
            svg.append(f'<path d="{path(rrect(W - 8 - 2.4 * k, D - 8 - 2.4 * k, max(2.0, R - 4 - k)), h)}" fill="none" stroke="#c8794a" stroke-width="1.6"/>')
        svg.append(f'<path d="{path(rrect(W - 6, D - 6, R - 3), h - 0.3)}" fill="none" stroke="#4b5263" stroke-width="1"/>')
    elif key == "pcb":
        svg.append(slab(inner, h, 1.0, "#11402f", "#0a2a1f", "#2f7a5a"))
        parts = [
            ("MCU", rect(-18, -12, -2, 4), "#1b1e24"),
            ("SE", rect(4, -12, 14, -2), "#1b1e24"),
            ("PMIC", rect(-34, 8, -22, 16), "#1b1e24"),
            ("BLE", rect(-40, -20, -30, -10), "#3a2b22"),
            ("USB-C", rect(36, -5, 42, 5), "#9aa0aa"),
        ]
        for name, pts, col in parts:
            svg.append(slab(pts, h + 1.0, 1.0, col, "#08090c", "#5b6478"))
            cx = sum(p[0] for p in pts) / 4
            cz = sum(p[1] for p in pts) / 4
            x, y = proj(cx, cz, h + 1.05)
            svg.append(f'<text x="{x:.1f}" y="{y + 4:.1f}" class="p">{name}</text>')
        svg.append(slab(circle(FPX, 0, 3.2), h + 0.9, 0.9, "#c9cdd4", "#6b7079", "#eef1f5"))
        x, y = proj(FPX, 6.5, h + 1)
        svg.append(f'<text x="{x - 70:.1f}" y="{y - 4:.1f}" class="p">confirm switch</text>')
        for k in range(14):
            z = -D / 2 + 6 + k * 2.9
            svg.append(f'<path d="{path(rect(-W / 2 + 4, z, W / 2 - 6, z + 0.25), h + 0.02)}" fill="#2f7a5a" opacity="0.55"/>')
    elif key == "mesh":
        svg.append(slab(rect(-26, -20, 22, 14), h, 0.3, "#2b2f37", "#15181d", "#6b7079"))
        for k in range(12):
            z = -20 + k * 3
            svg.append(f'<path d="{path(rect(-26, z, 22, z + 0.5), h + 0.01)}" fill="#c8794a" opacity="0.7"/>')
        svg.append(slab(rect(26, 8, 38, 16), h, 0.2, "#e9e8e1", "#9a9a94", "#c9c8c0"))
    elif key == "bat":
        svg.append(slab(rrect(54, 34, 3), h, 3.0, "#3b4250", "#232833", "#7d8699"))
        x, y = proj(0, 0, h)
        svg.append(f'<text x="{x:.1f}" y="{y + 4:.1f}" class="p">Li-ion</text>')
    elif key == "case":
        svg.append(slab(body, h, 9.5, "url(#alu)", "#2b2f37", "#8a919c"))
        svg.append(f'<path d="{path(inner, h + 0.01)}" fill="#14171d" stroke="#5b6478" stroke-width="1"/>')
        # the USB-C opening on the right end
        x0, y0 = proj(W / 2, -4.5, h - 4.4)
        x1, y1 = proj(W / 2, 4.5, h - 4.4)
        svg.append(f'<path d="M{x0:.1f},{y0:.1f} L{x1:.1f},{y1:.1f}" stroke="#050506" stroke-width="10" stroke-linecap="round"/>')
    leader(h, t1, t2, idx, ANCHOR[key])

out = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1560 1260" width="1560" height="1260" role="img" aria-label="Purser Key exploded view: cover glass, e-paper display and fingerprint sensor, NFC coil, main board with MCU and secure element, tamper mesh, battery, aluminium enclosure">
<title>Purser Key: exploded view (concept)</title>
<defs>
<linearGradient id="glass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3a4660"/><stop offset=".5" stop-color="#151b27"/><stop offset="1" stop-color="#2a3447"/></linearGradient>
<linearGradient id="alu" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7a808b"/><stop offset=".55" stop-color="#4d525b"/><stop offset="1" stop-color="#666c76"/></linearGradient>
<style>
.t{{font:600 19px Inter,system-ui,sans-serif;fill:#f3f5fa}}
.s{{font:400 14.5px Inter,system-ui,sans-serif;fill:#aab3c5}}
.p{{font:600 11px Inter,system-ui,sans-serif;fill:#e9edf5;text-anchor:middle}}
.h{{font:700 30px Inter,system-ui,sans-serif;fill:#f3f5fa;letter-spacing:-.5px}}
.n{{font:500 14px Inter,system-ui,sans-serif;fill:#7d8699}}
</style>
</defs>
<rect width="1560" height="1260" fill="#0b0e14"/>
<text x="48" y="64" class="h">Purser Key, exploded</text>
<text x="48" y="92" class="n">Concept, not a built device. 86 x 52 x 9.5 mm. Layer spacing exaggerated; thicknesses are design targets.</text>
{chr(10).join(chr(10).join(layer) for layer in reversed(layers))}
{chr(10).join(leaders)}
{chr(10).join(label)}
<text x="48" y="1228" class="n">The cover glass, display, sensor and switch connect only to the MCU's secure world; the secure element holds the keys' wrapping key, the PIN counter and the attestation key.</text>
</svg>
'''
print(out)
