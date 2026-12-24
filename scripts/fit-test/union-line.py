"""Joins a clash in which both branches added names to the lists in one long line, three-way and by whole name: what both
kept stays, what either added comes in at its own place, what either took out goes. Three shapes, nothing else:
  A_JS + B_JS + "\\n" + C_JS       every such list in the line (cloud/src/console.ts: the page's scripts and styles)
  "one", "two"                    the engine's methods, the tables not restored
  .toHaveLength(103); // why      a test's count of such a list: each side's own additions are added up, both reasons stay
Outside the lists the three lines must be equal, or it refuses: logic never passes through here. A clash it refuses stays
in the file, for a person; the exit code is then 1.

python3 scripts/fit-test/union-line.py <file>   (needs merge.conflictStyle zdiff3 or diff3)"""
import re, sys

path = sys.argv[1]
src = open(path).read()
CLASH = re.compile(r"<<<<<<< [^\n]*\n(.*?)\|\|\|\|\|\|\| [^\n]*\n(.*?)=======\n(.*?)>>>>>>> [^\n]*\n", re.S)
SHAPES = [(" + ", r'(?:[A-Z][A-Z0-9_]*|"\\n")'), (", ", r'"\w+"')]
COUNT = re.compile(r"(.*\.toHaveLength\()(\d+)(\);) // (.*)")


class Refused(Exception):
    pass


def names(o, b, t):
    out = [w for w in o if w not in b or w in t]
    for x in (o, b, t):
        own = [w for w in x if w != '"\\n"']
        if len(set(own)) != len(own):
            raise Refused("a name stands twice")
    for i, w in enumerate(t):
        if w in b or w in out:
            continue
        before = next((x for x in reversed(t[:i]) if x in out), None)
        out.insert(out.index(before) + 1 if before else 0, w)
    print("added:", [w for w in out if w not in o], "taken out:", [w for w in o if w not in out])
    return out


def line(ours, base, theirs):
    counts = [COUNT.fullmatch(x) for x in (ours, base, theirs)]
    if all(counts):
        o, b, t = counts
        if not o[4].endswith(b[4]) or not t[4].endswith(b[4]) or len({(x[1], x[3]) for x in counts}) != 1:
            raise Refused("the reasons of the count were rewritten")
        n = int(o[2]) + int(t[2]) - int(b[2])
        print("count:", b[2], "->", n)
        return f"{o[1]}{n}{o[3]} // {o[4][: -len(b[4])]}{t[4]}"
    for sep, name in SHAPES:
        chain = re.compile(rf"{name}(?:{re.escape(sep)}{name})+")
        frames = [chain.sub("\0", x) for x in (ours, base, theirs)]
        if len(set(frames)) != 1 or "\0" not in frames[0]:
            continue
        lists = [[c.split(sep) for c in chain.findall(x)] for x in (ours, base, theirs)]
        done = iter([sep.join(names(*three)) if len({*map(tuple, three)}) > 1 else sep.join(three[0]) for three in zip(*lists)])
        return re.sub("\0", lambda _: next(done), frames[0])
    raise Refused("more than a list was changed")


left = 0


def join(m):
    global left
    sides = [x.rstrip("\n") for x in m.groups()]
    try:
        if any("\n" in x for x in sides):
            raise Refused("not one line on each side")
        return line(*sides) + "\n"
    except Refused as why:
        left += 1
        print(f"left for a person: {why}", file=sys.stderr)
        return m.group(0)


done, n = CLASH.subn(join, src)
open(path, "w").write(done)
sys.exit(1 if left or not n else 0)
