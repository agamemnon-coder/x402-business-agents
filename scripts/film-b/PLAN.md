# The film

30 s at 1920x1080. Shot 1 comes from another branch; the rest is drawn here at 30 frames a second, 12 samples (split: 20) and the denoiser. calm.py then steadies the fine lines from frame to frame, and sound.py makes the sound.

| Shot | What happens | Length | Frames |
| --- | --- | --- | --- |
| Open | A stack of bills files itself; one bill fills the picture (made elsewhere) | 4.5 s | 135 |
| Read | Cut on the same €1,850.00: a blade of light, and the stops come down | 3 s | 90 |
| Paid | A small bill, the agent's own card, "Paid." | 2.5 s | 75 |
| Stop | The gate falls: 3000 on file, 4931 on the bill; then "Stopped." | 4 s | 120 |
| Wait | One payment on dark glass waits for a Face ID | 4 s | 120 |
| Engrave | The signature is cut; colour runs out from the point | 4 s | 120 |
| Split | One cent changes: the plate breaks, its colour goes, "Refused." | 3 s | 90 |
| End | The lines become the feather | 5 s | 150 |

Colour in the engraved lines means "signed": before the signature they are steel. Red is only for what is stopped.

## Where it stands

Paused on 25 December 2026. Finished: `look/shots/engrave.mp4`. Approved but still to be drawn, in this order: stop, read, split, end, paid, wait (645 frames, about 11 to 12 hours on four processor cores). For each shot:

```sh
python machine.py <assets> <frames>/<shot> <shot> --size 1920x1080 --spp 12 --fps 30 --frames 0-<frames>   # split: --spp 20; frames that are there are skipped
python calm.py <frames>/<shot> <calm>/<shot> 1
ffmpeg -framerate 30 -i <calm>/<shot>/<shot>-%04d.png -vf scale=out_color_matrix=bt709 -c:v libx264 -preset slow -crf 12 -pix_fmt yuv420p -colorspace bt709 -color_primaries bt709 -color_trc bt709 <shot>.mp4
```

Then: look at every clip in motion; join them behind the opening (branch `claude/promo-film`, `scripts/film/look/a-open-final.mp4`); 60 frames a second by interpolation, shot by shot, with a look at the gate and at the fine lines of split; the upscale to 4K; the sound from `sound.py` as a file of its own, since nobody has listened to it yet.
