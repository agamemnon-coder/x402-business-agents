"""Takes the crawl out of fine lines: every frame is averaged with its neighbours, each moved into place first; where they do not agree (a real change) the frame stays as it is.
python scripts/film-b/calm.py <in dir> <out dir> [reach]    (needs numpy and opencv)"""
import glob, os, sys
import cv2, numpy as np

src, out = sys.argv[1], sys.argv[2]; reach = int(sys.argv[3]) if len(sys.argv) > 3 else 1
names = sorted(glob.glob(os.path.join(src, "*.png"))); os.makedirs(out, exist_ok=True); keep = {}
dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
def load(i):
    if i not in keep: im = cv2.imread(names[i]); keep[i] = im.astype(np.float32), cv2.GaussianBlur(cv2.cvtColor(im, cv2.COLOR_BGR2GRAY), (0, 0), 1.2)
    return keep[i]
for i, name in enumerate(names):
    im, grey = load(i); total, weight = im.copy(), np.ones(grey.shape, np.float32); y, x = np.mgrid[:grey.shape[0], :grey.shape[1]].astype(np.float32); soft = cv2.GaussianBlur(im, (0, 0), 2)
    for j in range(max(0, i - reach), min(len(names), i + reach + 1)):
        if j == i: continue
        other, g = load(j); flow = cv2.GaussianBlur(dis.calc(grey, g, None), (0, 0), 6); moved = cv2.remap(other, x + flow[..., 0], y + flow[..., 1], cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
        gap = np.abs(cv2.GaussianBlur(moved, (0, 0), 2) - soft).max(2); w = np.exp(-(gap / 14) ** 2); total += moved * w[..., None]; weight += w
    cv2.imwrite(os.path.join(out, os.path.basename(name)), np.clip(total / weight[..., None] + .5, 0, 255).astype(np.uint8)); keep.pop(i - reach, None)
