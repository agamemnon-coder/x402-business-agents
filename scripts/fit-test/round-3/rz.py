# rz.py file spec...: per hunk: o (ours) t (theirs) ot to (both) or a file @path with the text
import re,sys
f=sys.argv[1]; specs=sys.argv[2:]; s=open(f).read()
pat=re.compile(r'<<<<<<< [^\n]*\n(.*?)(?:\|\|\|\|\|\|\| [^\n]*\n.*?)?=======\n(.*?)>>>>>>> [^\n]*\n',re.S)
hs=pat.findall(s)
if len(hs)!=len(specs): sys.exit(f"{f}: {len(hs)} hunks, {len(specs)} given")
it=iter(specs)
def r(m):
    k=next(it); o,t=m.group(1),m.group(2)
    if k.startswith('@'): return open(k[1:]).read()
    return ''.join({'o':o,'t':t}[c] for c in k)
open(f,'w').write(pat.sub(r,s))
