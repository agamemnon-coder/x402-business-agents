# compact conflict hunks: per hunk the ours/theirs lines against base, long lines cut around the difference
import re,sys,subprocess,difflib
W=int(sys.argv[1]) if len(sys.argv)>1 and sys.argv[1].isdigit() else 420
fs=[a for a in sys.argv[1:] if not a.isdigit()] or subprocess.run("git diff --name-only --diff-filter=U",shell=True,capture_output=True,text=True).stdout.split()
pat=re.compile(r'<<<<<<< [^\n]*\n(.*?)(?:\|\|\|\|\|\|\| [^\n]*\n(.*?))?=======\n(.*?)>>>>>>> [^\n]*\n',re.S)
def show(tag,base,new):
    b=base.split('\n')[:-1];n=new.split('\n')[:-1]
    sm=difflib.SequenceMatcher(None,b,n,False)
    for op,a1,a2,b1,b2 in sm.get_opcodes():
        if op=='equal':continue
        if a2-a1==b2-b1:
            for x,y in zip(b[a1:a2],n[b1:b2]):
                tx=re.findall(r'\w+|\W',x);ty=re.findall(r'\w+|\W',y)
                for o,i1,i2,j1,j2 in difflib.SequenceMatcher(None,tx,ty,False).get_opcodes():
                    if o!='equal': print(f"  {tag} ~ ...{''.join(tx[max(0,i1-8):i1])[-50:]}[-{''.join(tx[i1:i2])[:W]}-][+{''.join(ty[j1:j2])[:W]}+]")
        else:
            for x in b[a1:a2]: print(f"  {tag} - {x[:W]}")
            for y in n[b1:b2]: print(f"  {tag} + {y[:W]}")
for f in fs:
    s=open(f).read()
    for k,m in enumerate(pat.finditer(s)):
        print(f"### {f} hunk {k} line {s[:m.start()].count(chr(10))+1}")
        show('OURS',m[2] or '',m[1]);show('THEIRS',m[2] or '',m[3])
