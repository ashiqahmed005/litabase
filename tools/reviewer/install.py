"""Install a private snapshot. Repository changes cannot modify the running monitor."""
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import watch

label = 'com.litabase.pr-reviewer'
domain = f'gui/{os.getuid()}'
plist = Path.home()/'Library/LaunchAgents'/(label+'.plist')
dest = watch.DATA
if __name__ == '__main__':
    os.umask(0o077)
    if '--remove' in sys.argv:
        subprocess.run(['launchctl','bootout',domain+'/'+label],check=False)
        if plist.exists():
            plist.unlink()
        sys.exit()
    if plist.exists():
        raise SystemExit('Reviewer already installed. Remove the job before reinstalling.')
    dest.mkdir(parents=True,exist_ok=True)
    plist.parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(watch.ROOT/'watch.py',dest/'watch.py')
    policy = watch.ROOT/'REVIEW.md'
    if not policy.exists():
        policy = watch.ROOT/'REVIEW.example.md'
    shutil.copyfile(policy,dest/'REVIEW.md')
    for name in ['baseline.json','guardrails.md']:
        local_file = watch.ROOT/name
        if local_file.exists():
            shutil.copyfile(local_file,dest/name)
    job = {'Label':label,'ProgramArguments':[sys.executable,'-I',str(dest/'watch.py')],
           'WorkingDirectory':str(dest),'RunAtLoad':True,'StartInterval':3600,
           'EnvironmentVariables':{'PATH':'/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin'},
           'StandardErrorPath':str(dest/'errors.log'),'StandardOutPath':str(dest/'checks.log')}
    with plist.open('xb') as f:
        plistlib.dump(job,f)
    subprocess.run(['launchctl','bootstrap',domain,str(plist)],check=True)
