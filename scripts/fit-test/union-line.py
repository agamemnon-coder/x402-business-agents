"""Joins a clash in which both branches added words to the same long line: names between " + " (cloud/src/console.ts: the
list of page scripts) or "quoted" names between ", " (the engine's methods, the tables not restored). Also a test's count of such a list,
`toHaveLength(103); // why`: each side's own additions are added up and both reasons stay; the test then proves it. Three-way, by whole word: what both kept stays, what either added comes in at its own place, what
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
    count = [re.fullmatch(r"(.*\.toHaveLength\()(\d+)(\);) // (.*)", x) for x in (ours, base, theirs)]
    if all(count):
        o, b, t = count
        if not o[4].endswith(b[4]) or not t[4].endswith(b[4]) or len({(x[1], x[3]) for x in count}) != 1:
            sys.exit("the reasons of the count were rewritten: read it yourself")
        why = o[4][: -len(b[4])] + t[4]
        n = int(o[2]) + int(t[2]) - int(b[2])
        print("count:", b[2], "->", n)
        return f"{o[1]}{n}{o[3]} // {why}\n"
    head = tail = ""
    sep, name = " + ", r"[A-Z0-9_]+"
    if re.search(r'\["\w+", ', base):
        sep, name = ", ", r'"\w+"'
        head, tail = base[: base.index("[") + 1], base[base.rindex("]"):]
        if any(not x.startswith(head) or not x.endswith(tail) for x in (ours, theirs)):
            sys.exit("more than the list was changed: read it yourself")
        ours, base, theirs = (x[len(head): len(x) - len(tail)] for x in (ours, base, theirs))
    o, b, t = (x.split(sep) for x in (ours, base, theirs))
    named = [[w for w in x if re.fullmatch(name, w)] for x in (o, b, t)]
    if any(len(set(x)) != len(x) for x in named):
        sys.exit("a name stands twice in the line: read it yourself")
    out = [w for w in o if w not in b or w in t]
    for i, w in enumerate(t):
        if w in b or w in out:
            continue
        if not re.fullmatch(name, w):
            sys.exit(f"more than a name was changed ({w[:60]}): read it yourself")
        before = next((x for x in reversed(t[:i]) if x in out), None)
        out.insert(out.index(before) + 1 if before else 0, w)
    if any(w not in b and not re.fullmatch(name, w) for w in o):
        sys.exit("more than a name was changed on our side: read it yourself")
    print("added:", [w for w in out if w not in o], "taken out:", [w for w in o if w not in out])
    return head + sep.join(out) + tail + "\n"


done, n = CLASH.subn(join, src)
if not n or "<<<<<<<" in done:
    sys.exit("no clash of this shape, or one is left")
open(path, "w").write(done)
