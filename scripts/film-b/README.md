# The machine

A look test for a film of Purser: one instrument of obsidian and steel, drawn with Blender's Cycles on the processor.
Test money and made-up companies only. No live call to a bank or a model is made.

```sh
FILM_CHROMIUM=<chromium> npx tsx scripts/film-b/assets.ts <assets dir>   # texts, bills, and the seal's lines from src/ui/seal.ts
pip install bpy scipy fonttools brotli skia-pathops                      # in an environment of its own
python scripts/film-b/machine.py <assets dir> <out dir> open,read,stop,wait,engrave,end --size 1920x1080 --spp 56
python scripts/film-b/machine.py <assets dir> <out dir> engrave --size 1280x720 --spp 20 --fps 30 --frames 0-100
```

`look/` holds the six key frames and the moving test of the engraving. [PLAN.md](PLAN.md) has the shots and what each frame costs.
