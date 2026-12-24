# word-level 3-way merge of each conflict hunk; leaves a hunk that truly clashes. prints what it solved.
import re,sys,subprocess,tempfile,os
fs=sys.argv[1:] or subprocess.run("git diff --name-only --diff-filter=U",shell=True,capture_output=True,text=True).stdout.split()
pat=re.compile(r'<<<<<<< [^\n]*\n(.*?)(?:\|\|\|\|\|\|\| [^\n]*\n(.*?))?=======\n(.*?)>>>>>>> [^\n]*\n',re.S)
enc=lambda s:''.join(repr(t)+'\n' for t in re.findall(r'\w+|\s+|[^\w\s]',s))
for f in fs:
    n=[0,0]
    def r(m):
        d=tempfile.mkdtemp();ps=[]
        for i,k in enumerate((m[1],m[2] or '',m[3])):
            p=f'{d}/{i}';open(p,'w').write(enc(k));ps.append(p)
        x=subprocess.run(['git','merge-file','-p',*ps],capture_output=True,text=True)
        if x.returncode!=0: n[1]+=1;return m[0]
        n[0]+=1
        return ''.join(eval(l) for l in x.stdout.split('\n') if l)
    s=open(f).read();t=pat.sub(r,s);open(f,'w').write(t);print(f,'solved',n[0],'left',n[1])
