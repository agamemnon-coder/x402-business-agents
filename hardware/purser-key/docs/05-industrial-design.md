# Purser Key: industrial design

*4 December 2026. Concept renders, not photographs: no device has been made. The screen shows fictional test data
(Demo Supplier GmbH, the ISO 13616 documentation example IBAN, invoice DS-2026-0042).*

![Purser Key, three-quarter view with a second device showing the etched back](../renders/purser-key-hero.png)

## Form

- **Body**: 86 x 52 x 9.5 mm, a flat slab with 10.5 mm plan corners and 1.3 mm soft edges, so it sits flat on a desk
  and the screen reads without picking it up. Close to a credit card's footprint, about three card thicknesses.
- **Material**: 6000-series aluminium unibody, bead-blasted and anodised graphite. The Purser Security mark (the
  feather in the shield), the name and a small regulatory line are laser-etched on the back: the etch is lighter and
  rougher than the anodised face, so it reads without paint.
- **Top**: one piece of strengthened cover glass with a printed black bezel, the e-paper under its left two thirds,
  a round cut-out on the right for the fingerprint sensor.
- **Sensor and switch**: a sapphire-style disc in a polished chamfer ring, 13 mm across, slightly below the glass so a
  finger finds it without looking; the whole disc presses through to the confirm switch. A thin light ring around it
  says waiting, signed or refused.
- **Ports**: USB-C on the right end, centred in the thickness.
- **Radio windows**: aluminium blocks NFC and Bluetooth. The NFC coil runs under the glass around the display on a
  ferrite sheet, and the BLE antenna sits at the glass end, so both radiate through glass, not metal. The plain
  alternative, a glass or ceramic back, would hide the etched mark.

![Purser Key, the approval screen](../renders/purser-key-display.png)

## The screen

E-paper, black on warm white, with one accent colour (red) for `TEST` and for warnings such as a payee check that does
not match. Type: Inter for words, JetBrains Mono for the IBAN and the terms fingerprint (fixed width makes groups of
four line up for comparison). The layout, top to bottom: what is asked (`Approve payment`), the amount in the largest
type, the payee, the IBAN with the middle masked, the payee check and invoice, the terms fingerprint, the two
algorithms and the relying party, and the gesture (`Touch + press`).

## Exploded view

![Purser Key exploded view](../renders/purser-key-exploded.svg)

Top to bottom: cover glass; e-paper with front light, and the fingerprint sensor; NFC coil and ferrite; main board
(MCU, secure element, power management, BLE antenna, USB-C, confirm switch); tamper mesh over the MCU and secure
element, and the evidence label; battery; enclosure.

## How the pictures were made

- `renders/src/scene.html`: three.js 0.170.0, physically based materials (metal, clearcoat glass), a room environment
  for reflections, one shadowed key light and two coloured fills; the e-paper image is drawn on a canvas from the same
  sample terms the firmware tests use (`0f2b c96f 21a3 10d8` is the first 8 bytes of their SHA-256). No bloom: an
  e-paper screen does not glow. `?view=hero` and `?view=top` give the two renders, screenshotted with Playwright's
  Chromium (software WebGL) at 1600 x 1000 with a device pixel ratio of 1.5 inside the page.
- `renders/src/exploded.py` writes `renders/purser-key-exploded.svg` from the same dimensions, in isometric projection.
- `renders/src/README.md` says how to run both.
