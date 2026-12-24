# Render plan

Measured on 4 processor cores, no graphics card, at 1920x1080 with 12 samples and the denoiser. Seconds include building the scene.
At full size, 12 samples and 56 look alike in the engraving; 56 cost about three times as much.

| Shot | How | Length | Traced frames at 24 fps | Seconds a frame | Hours | Source of the time |
| --- | --- | --- | --- | --- | --- | --- |
| Open: the first lines are cut | traced | 3.5 s | 84 | 49.0 | 1.1 | measured |
| Read: the light goes over the bill | traced | 3.5 s | 84 | 52.9 | 1.2 | measured |
| Paid: the small bills shoot out | traced | 2.5 s | 60 | 52.9 | 0.9 | not made yet; taken as read |
| Stop: the gate falls, 3000 and 4931 | 1.5 s traced, 2.5 s still | 4 s | 36 | 62.0 | 0.7 | measured; its 4K still taken as 304 s |
| Wait: the machine opens, one payment | 1 s traced, 3 s still | 4 s | 24 | 47.9 | 0.4 | measured; 4K still 278 s |
| Engrave: the signature | traced | 4 s | 96 | 61.3 | 1.6 | measured |
| Split: one cent changes, the plate breaks | traced | 2.5 s | 60 | 61.3 | 1.0 | not made yet; taken as engrave |
| End: the lines become the feather | 2 s traced, 3 s still | 5 s | 48 | 60.2 | 0.9 | measured; 4K still 265 s |
| **Total** | 20.5 s traced, 8.5 s still | **29.0 s** | **492** | | **7.9** | at 30 fps: 9.8 hours |

A still is one 4K picture that the lens moves over; it costs one frame. Two shots, Paid and Split, and the movement in Stop, Wait and End have yet to be built: their times are estimates until then.
At 1600x900 a frame costs about three quarters as much; that is the way out if the time is short.
Order: Engrave, Stop, Open, End, Wait, Read, Split, Paid. Each shot is kept as its own clip and pushed when it is done, so a lost machine costs one shot at most.
