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
    for name in ['watch.py','REVIEW.md','baseline.json']:
        shutil.copyfile(watch.ROOT/name,dest/name)
    shutil.copyfile(watch.ROOT.parents[1]/'docs/project-guardrails.md',dest/'guardrails.md')
    shutil.copyfile(watch.ROOT.parents[1]/'docs/pr-review-baseline.md',dest/'Initial review.md')
    job = {'Label':label,'ProgramArguments':[sys.executable,'-I',str(dest/'watch.py')],
           'WorkingDirectory':str(dest),'RunAtLoad':True,'StartInterval':3600,
           'EnvironmentVariables':{'PATH':'/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin'},
           'StandardErrorPath':str(dest/'errors.log'),'StandardOutPath':str(dest/'checks.log')}
    with plist.open('xb') as f:
        plistlib.dump(job,f)
    subprocess.run(['launchctl','bootstrap',domain,str(plist)],check=True)
