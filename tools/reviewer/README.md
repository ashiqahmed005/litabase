# Litabase principal reviewer

The reviewer runs locally on macOS while the user is logged in. It checks public GitHub pull requests hourly, including drafts and Dependabot. It has no GitHub write credentials. It does not merge, approve, comment, run PR code, or change Notion. New remote branches enter the recurring queue when a pull request opens.

## Operation

- The monitor downloads public diffs and sends review evidence to the signed-in Codex CLI. Reviews consume Codex usage. The CLI runs in a temporary working directory with a read-only sandbox and shell, apps, plugins and web search disabled. The machine needs Python 3, curl, a current Codex CLI and notification permissions.
- `REVIEW.example.md` provides a generic policy for a first install. A local `REVIEW.md` overrides it and is ignored by Git; optional `guardrails.md` and `baseline.json` are local-only too. Installation copies the selected files into the private application-support directory. Refresh the installed copy after changing local policy. Include ticket acceptance criteria in each PR description. The monitor cannot infer private Notion changes.
- Reports are in `~/Library/Application Support/Litabase Reviewer/Reviews.md`. Open the linked PR files for suggestions and evidence. Check status.json for failed numbers and last successful poll. Closed PRs leave the index. Prior reports remain on disk.
- A changed GitHub update time, head, base or draft flag triggers reassessment. Optional local baseline entries seed prior reviews only when both commit hashes match; without a baseline, open pull requests receive a fresh review. A HOLD or CHANGE without new GitHub activity stays on hold. CLEAR decisions refresh the merge checks. Binary, missing or very large diffs require manual review. Anonymous GitHub API rate limits or Codex errors can delay a review.
- A merge prompt requires a clear review, a non-draft open PR, clean mergeability, no outstanding change requests under the conservative review check, successful checks and matching CI for the exact base and head. A macOS notification asks for approval. The full report specifies both commits. Respond to the developer with the PR number and reviewed SHA. Recheck both before acting. A notification grants no authority.

## Install and remove

From a trusted checkout, run `python3 -B tools/reviewer/test_watch.py` and then `python3 -B tools/reviewer/install.py`. The user LaunchAgent takes an independent copy. Updating a checkout cannot change the active monitor. A clean checkout uses the generic policy; local policy and review history are optional.

Run `python3 -B tools/reviewer/install.py --remove` to unload it and remove the launch configuration. Reports and cached decisions remain private on disk. For an update, remove and reinstall from the reviewed checkout. Move state.json aside before restarting if fresh decisions are needed for unchanged PRs.
