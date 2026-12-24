"""Writes again what is counted or copied from another file, after branches that each added to it are joined. A merge can
give a wrong number without any clash (two branches each go from 237 to 238; joined it is 239), so run it after every join.
  cloud/src/schema.ts                    from cloud/migrations/0001_init.sql, word for word
  docs/security/data-classification.md   its badges, chart and record line, from its own inventory

python3 scripts/fit-test/recount.py"""
import json, re, sys

sql = open("cloud/migrations/0001_init.sql").read()
ts = open("cloud/src/schema.ts").read()
if "<<<<<<<" in sql:
    sys.exit("0001_init.sql still has a clash")
head = ts[: ts.index("<<<<<<<" if "<<<<<<<" in ts else "export const SCHEMA")]
open("cloud/src/schema.ts", "w").write(head + "export const SCHEMA = " + json.dumps(sql, ensure_ascii=False) + ";\n")

path = "docs/security/data-classification.md"
md = open(path).read()
inv = md[md.index("\n## Inventory"):]
if "<<<<<<<" in inv:
    sys.exit("the inventory still has a clash: keep every branch's rows, then run this again")
# Above the inventory a clash may only be about the numbers, which are written anew: with the numbers out, both sides equal.
def one(m):
    ours, theirs = (re.sub(r"\d+", "#", x) for x in m.groups())
    if ours.replace("\n", "") != theirs.replace("\n", "") and not all(re.fullmatch(r'\s*"\w+" : #', l) for l in (ours + theirs).splitlines()):
        sys.exit("more than numbers differ above the inventory: read it yourself")
    return m.group(1)
top = re.sub(r"<<<<<<< [^\n]*\n(.*?)\|\|\|\|\|\|\| [^\n]*\n.*?=======\n(.*?)>>>>>>> [^\n]*\n", one, md[: md.index("\n## Inventory")], flags=re.S)
n = {"Restricted": 0, "Internal": 0, "Secret": 0}
for l in inv.split("\n"):
    if l.startswith("| `"):
        tables, level = [c.strip() for c in l.strip()[1:-1].split(" | ")[:2]]
        n[level] += len(re.findall(r"`[^`]+`", tables))
total = sum(n.values())
top = re.sub(r"  title The tables by protection level\n(?:\s*\"\w+\" : \d+\n)+", "  title The tables by protection level\n" + "".join(f'  "{k}" : {v}\n' for k, v in n.items()), top)
top = re.sub(r"\d+( tables, each once, by protection level)", rf"{total}\1", top)
top = re.sub(r"(/badge/tables-)\d+(_%C2%B7_each_once)", rf"\g<1>{total}\2", top)
top = re.sub(r"\d+( tables, each named once; )Restricted \d+, Internal \d+, Secret \d+", rf"{total}\1Restricted {n['Restricted']}, Internal {n['Internal']}, Secret {n['Secret']}", top)
for k, v in n.items():
    top = re.sub(rf"\[{k}: \d+ tables\]", f"[{k}: {v} tables]", top)
    top = re.sub(rf"(/badge/{k}-)\d+(_tables-)", rf"\g<1>{v}\2", top)
open(path, "w").write(top + inv)
print(f"tables: {total}, {n}")
