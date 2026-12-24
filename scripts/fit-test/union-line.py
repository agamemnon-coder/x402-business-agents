"""Joins a clash in which both branches added words to the same long " + "-separated line (cloud/src/console.ts: the
list of page scripts). Three-way, by whole word: what both kept stays, what either added comes in at its own place, what
either took out goes. It refuses any clash of another shape, so logic never passes through here.

python3 scripts/fit-test/union-line.py cloud/src/console.ts   (needs merge.conflictStyle zdiff3 or diff3)"""
import re, sys

path = sys.argv[1]
src = open(path).read()
CLASH = re.compile(r"<<<<<<< [^\n]*\n(.*?)\|\|\|\|\|\|\| [^\n]*\n(.*?)=======\n(.*?)>>>>>>> [^\n]*\n", re.S)


def join(m):
    ours, base, theirs = (x.rstrip("\n") for x in m.groups())
    if any("\n" in x for x in (ours, base, theirs)):
        sys.exit("not one line on each side: read it yourself")
    o, b, t = (x.split(" + ") for x in (ours, base, theirs))
    named = [[w for w in x if re.fullmatch(r"[A-Z0-9_]+", w)] for x in (o, b, t)]
    if any(len(set(x)) != len(x) for x in named):
        sys.exit("a name stands twice in the line: read it yourself")
    out = [w for w in o if w not in b or w in t]
    for i, w in enumerate(t):
        if w in b or w in out:
            continue
        if not re.fullmatch(r"[A-Z0-9_]+", w):
            sys.exit(f"more than a name was changed ({w[:60]}): read it yourself")
        before = next((x for x in reversed(t[:i]) if x in out), None)
        out.insert(out.index(before) + 1 if before else 0, w)
    if any(w not in b and not re.fullmatch(r"[A-Z0-9_]+", w) for w in o):
        sys.exit("more than a name was changed on our side: read it yourself")
    print("added:", [w for w in out if w not in o], "taken out:", [w for w in o if w not in out])
    return " + ".join(out) + "\n"


done, n = CLASH.subn(join, src)
if not n or "<<<<<<<" in done:
    sys.exit("no clash of this shape, or one is left")
open(path, "w").write(done)
