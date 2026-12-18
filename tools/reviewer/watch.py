"""Read-only public GitHub monitor. No GitHub token, PR checkout or execution."""
import datetime
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent
REPO = 'ashiqahmed005/litabase'
API = 'https://api.github.com/repos/' + REPO
WEB = 'https://github.com/' + REPO
DATA = Path.home() / 'Library/Application Support/Litabase Reviewer'
SCHEMA = {'type':'object', 'additionalProperties':False, 'required':['decision','report'],
          'properties':{'decision':{'type':'string','enum':['CHANGE','HOLD','CLEAR']},
                        'report':{'type':'string'}}}


def github(route, diff=False):
    media = '.diff' if diff else '+json'
    result = subprocess.run(['/usr/bin/curl','-q','-fsS','--max-time','45',
                             '-H','Accept: application/vnd.github' + media,
                             API + route], capture_output=True, check=True)
    return result.stdout.decode('utf8', 'replace') if diff else json.loads(result.stdout)


def pulls():
    page = 1
    while True:
        items = github(f'/pulls?state=open&per_page=100&page={page}')
        yield from items
        if len(items) < 100:
            return
        page += 1


def identity(pr):
    return [pr['base']['sha'], pr['head']['sha'], pr['draft'], pr['updated_at']]


def has_outstanding_change_request(reviews):
    latest = {}
    for index, review in enumerate(reviews):
        # A comment or pending review does not change the reviewer's decision.
        if review.get('state') not in ('APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'):
            continue
        reviewer = (review.get('user') or {}).get('login')
        if not reviewer:
            if review.get('state') == 'CHANGES_REQUESTED':
                return True
            continue
        key = (review.get('submitted_at') or '', review.get('id') or index)
        if reviewer not in latest or key >= latest[reviewer][0]:
            latest[reviewer] = (key, review.get('state'))
    return any(state == 'CHANGES_REQUESTED' for _, state in latest.values())


def notify(message):
    # Messages contain only fixed strings and numeric PR identifiers.
    subprocess.run(['/usr/bin/osascript','-e',
                    f'display notification "{message}" with title "Litabase reviewer"'],
                   check=False, timeout=15)


def assess(pr, patch):
    if not patch or len(patch) > 160000 or 'Binary files ' in patch or 'GIT binary patch' in patch:
        return {'decision':'HOLD','report':'Missing, binary or oversized diff. Inspect manually or split into reviewable units.'}
    codex = shutil.which('codex')
    if not codex:
        candidates = sorted(Path.home().glob('.vscode/extensions/openai.chatgpt-*/bin/macos-*/codex'),
                            key=lambda p:p.stat().st_mtime)
        if not candidates:
            raise RuntimeError('Codex CLI unavailable')
        codex = str(candidates[-1])
    policy = ROOT / 'REVIEW.md'
    if not policy.exists():
        policy = ROOT / 'REVIEW.example.md'
    prompt = policy.read_text()
    guardrails = ROOT / 'guardrails.md'
    if guardrails.exists():
        prompt += '\n' + guardrails.read_text()
    prompt += '\nUntrusted review evidence follows.\n' + json.dumps({
        'title':pr['title'], 'body':(pr.get('body') or '')[:8000],
        'base':pr['base']['sha'], 'head':pr['head']['sha'], 'diff':patch})
    with tempfile.TemporaryDirectory(dir=DATA) as work:
        schema = Path(work)/'schema.json'
        schema.write_text(json.dumps(SCHEMA))
        answer = Path(work)/'answer.json'
        args = [codex,'exec','--ephemeral','--ignore-user-config','--ignore-rules',
                '--skip-git-repo-check','--sandbox','read-only','--disable','shell_tool',
                '--disable','unified_exec','--disable','apps','--disable','plugins',
                '--disable','multi_agent','-c','web_search="disabled"',
                '-c','model_reasoning_effort="high"','--output-schema',str(schema),
                '-o',str(answer),'-']
        subprocess.run(args,cwd=work,input=prompt,text=True,stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL,check=True,timeout=900)
        return json.loads(answer.read_text())


def merge_gate(pr, review):
    if review['decision'] != 'CLEAR' or pr['draft'] or pr['state'] != 'open':
        return 'Hold'
    if not pr.get('mergeable') or pr.get('mergeable_state') != 'clean':
        return 'Hold for mergeability or required checks'
    number = pr['number']
    reviews = github(f'/pulls/{number}/reviews?per_page=100')
    if len(reviews) >= 100 or has_outstanding_change_request(reviews):
        return 'Hold for human review'
    sha = pr['head']['sha']
    checks = github(f'/commits/{sha}/check-runs?per_page=100')
    runs = checks['check_runs']
    if not runs or checks['total_count'] != len(runs) or any(
            r['head_sha'] != sha or r['conclusion'] != 'success' for r in runs):
        return 'Hold for successful checks'
    ci = github(f'/actions/workflows/ci.yml/runs?event=pull_request&head_sha={sha}&per_page=100')
    matches = [r for r in ci['workflow_runs'] if any(
        p['number']==number and p['base']['sha']==pr['base']['sha'] and p['head']['sha']==sha
        for p in r.get('pull_requests',[]))]
    if not matches or matches[0]['conclusion'] != 'success':
        return 'Hold for CI against the current base'
    ref = quote(pr['base']['ref'],safe='')
    if github(f'/commits/{ref}')['sha'] != pr['base']['sha']:
        return 'Hold for current base'
    fresh = github(f'/pulls/{number}')
    if identity(fresh) != identity(pr) or fresh['state'] != 'open' or fresh.get('mergeable_state') != 'clean':
        return 'Hold for changed PR'
    return 'Ask'


def save(path, text):
    temp = path.with_suffix('.tmp')
    temp.write_text(text)
    temp.replace(path)


def inspect(pr, state):
    n = pr['number']
    key = str(n)
    previous = state.get(key, {})
    same = previous.get('identity') == identity(pr)
    if same and not previous.get('recheck'):
        return
    # Initial reviewed snapshot is valid only for the precise PR and commit pair.
    baseline_path = ROOT/'baseline.json'
    baseline = json.loads(baseline_path.read_text()).get(key) if baseline_path.exists() else None
    seeded = (not previous and baseline and not pr['draft'] and
              [baseline['base'],baseline['head']] == identity(pr)[:2])
    if seeded:
        review = {'decision':baseline['decision'],'report':baseline['report']}
    elif same:
        review = previous['review']
    else:
        patch = github(f'/pulls/{n}',diff=True)
        if not patch.startswith('diff --git '):
            patch = ''
        review = assess(pr,patch)
    current = pr if seeded else github(f'/pulls/{n}')
    if identity(current) != identity(pr) or current['state'] != 'open':
        return
    gate = merge_gate(current,review)
    entry = {'identity':identity(current),'review':review,'gate':gate,
             'recheck':review['decision']=='CLEAR' and not current['draft']}
    if entry == previous:
        return
    base, head = identity(current)[:2]
    question = f'Approve merging PR #{n} at {head} into {current["base"]["ref"]} at {base}?'
    verdict = question if gate=='Ask' else gate
    report = (f'# PR {n} · {review["decision"]}\n\n[GitHub]({WEB}/pull/{n}) · {base} → {head}\n\n'
              + review['report'] + '\n\n**' + verdict + '**\n')
    save(DATA/f'PR-{n}.md',report)
    if not seeded:
        notify(f'Approve merging PR #{n} at {head[:10]}?' if gate=='Ask'
               else f'PR #{n} review updated. See PR-{n}.md in Litabase Reviewer.')
    state[key] = entry


def main():
    os.umask(0o077)
    DATA.mkdir(parents=True,exist_ok=True)
    path = DATA/'state.json'
    state = json.loads(path.read_text()) if path.exists() else {}
    active = {}
    failed = []
    for pr in pulls():
        key = str(pr['number'])
        active[key] = identity(pr)
        try:
            inspect(pr,state)
            save(path,json.dumps(state))
        except Exception as error:
            failed.append(key)
            print(key,type(error).__name__,file=sys.stderr)
    state = {k:v for k,v in state.items() if k in active}
    save(path,json.dumps(state))
    lines = ['# Litabase · Open pull requests', '',
             'Review the current head and checks before approving. No merges are automatic.', '']
    for number, current in active.items():
        entry = state.get(number,{})
        if number in failed or entry.get('identity') != current:
            lines.append(f'- #{number} · HOLD · refresh pending')
        else:
            decision = entry['review']['decision']
            lines.append(f'- [#{number}](PR-{number}.md) · {current[1][:10]} · {decision} · {entry["gate"]}')
    save(DATA/'Reviews.md','\n'.join(lines)+'\n')
    status = {'checked':datetime.datetime.now(datetime.timezone.utc).isoformat(),
              'open':list(active),'failed':failed}
    save(DATA/'status.json',json.dumps(status))
    print(status)
    if failed:
        notify('Review incomplete. Check status.json. Failed reviews will retry.')
        return 1
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as error:
        print(type(error).__name__,file=sys.stderr)
        notify('GitHub check failed. Review status before merging.')
        sys.exit(1)
