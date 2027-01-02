export const CONTEXT = 'Codex reviews completed';
const ACTIONS_BOT = 41898282;
const proofContext = (number) => `Codex retarget PR #${number}`;

export function evaluateReceipt(comments, head) {
  const official = comments.filter((comment) => comment.user?.id === 199175422 &&
    comment.user.type === 'Bot' && comment.performed_via_github_app?.id === 1144995 &&
    comment.body?.includes('<!-- codex-pull-request-review-summary -->'));
  if (official.length !== 1) return 'Official review summary missing or ambiguous';
  const markers = [...official[0].body.matchAll(/<!-- codex-review-state:v1 (.*?) -->/gs)];
  if (markers.length !== 1) return 'Unsupported review receipt';
  let receipt;
  try { receipt = JSON.parse(markers[0][1]); } catch { return 'Invalid review receipt'; }
  for (const kind of ['code_review', 'security_review']) {
    if (receipt?.[kind]?.commit_sha !== head || receipt[kind].status !== 'completed') {
      return `${kind} incomplete on current commit`;
    }
  }
  return null;
}

export function isDependabot(pr) {
  return pr.user?.id === 49699333 && pr.user.type === 'Bot';
}

export function latestRetarget(events) {
  return events.filter((event) => event.event === 'base_ref_changed')
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id)[0];
}

export function hasRetargetProof(pr, event, statuses) {
  return !event || statuses.some((status) => status.context === proofContext(pr.number) &&
    status.creator?.id === ACTIONS_BOT && status.state === 'success' &&
    status.description === `Fresh head after retarget ${event.id}`);
}

export async function run({ github, context, core, observe = false }) {
  const { owner, repo } = context.repo;
  const params = { owner, repo, per_page: 100 };
  const list = (route, extra) => github.paginate(route, { ...params, ...extra });
  const getPr = async (number) => (await github.rest.pulls.get({ owner, repo, pull_number: number })).data;
  const timeline = (number) => list(github.rest.issues.listEventsForTimeline, { issue_number: number });
  const statuses = (sha) => list(github.rest.repos.listCommitStatusesForRef, { ref: sha });
  const write = (sha, state, description, name = CONTEXT) => github.rest.repos.createCommitStatus({
    owner, repo, sha, context: name, state, description,
    target_url: `${context.serverUrl}/${owner}/${repo}/actions/runs/${context.runId}`,
  });
  const payload = context.payload;
  if (observe) {
    const eventPr = payload.pull_request;
    if (context.eventName !== 'pull_request_target' || payload.action !== 'synchronize' ||
      !eventPr || payload.after !== eventPr.head.sha || !payload.before || payload.before === eventPr.head.sha) return;
    const pr = await getPr(eventPr.number);
    if (pr.head.sha !== eventPr.head.sha || pr.base.ref !== 'master') return;
    const retarget = latestRetarget(await timeline(pr.number));
    if (retarget && Date.parse(eventPr.updated_at) > Date.parse(retarget.created_at)) {
      await write(pr.head.sha, 'success', `Fresh head after retarget ${retarget.id}`, proofContext(pr.number));
    }
    return;
  }
  // Invalidate the affected commit before reads which may fail.
  let affected = payload.pull_request?.head.sha;
  if (!affected && payload.issue?.pull_request) affected = (await getPr(payload.issue.number)).head.sha;
  if (affected) await write(affected, 'pending', 'Rechecking managed review completion');
  const prs = await list(github.rest.pulls.list, { state: 'open' });
  const groups = new Map();
  for (const pr of prs) {
    if (!groups.has(pr.head.sha)) groups.set(pr.head.sha, []);
    groups.get(pr.head.sha).push(pr);
  }
  for (const [head, related] of groups) {
    if (!related.some((pr) => pr.base.ref === 'master')) continue;
    let previous;
    let historyLoaded = false;
    let invalidated = head === affected;
    try {
      const history = await statuses(head);
      historyLoaded = true;
      previous = history.find((status) => status.context === CONTEXT);
      let reason = null;
      for (const pr of related) {
        if (pr.base.ref !== 'master') { reason = 'Shared commit also targets another branch'; break; }
        if (pr.draft && !isDependabot(pr)) { reason = 'Pull request is a draft'; break; }
        if (!hasRetargetProof(pr, latestRetarget(await timeline(pr.number)), history)) {
          reason = 'Push a fresh commit after changing the base branch'; break;
        }
        if (isDependabot(pr)) continue;
        const comments = await list(github.rest.issues.listComments, { issue_number: pr.number });
        reason = evaluateReceipt(comments, head);
        if (reason) break;
      }
      let state = reason ? 'pending' : 'success';
      let description = reason ?? (related.every(isDependabot)
        ? 'Dependabot uses the existing required CI checks'
        : 'Code and Security reviews completed on this commit');
      if (!invalidated && previous?.state === state && previous.description === description &&
        previous.creator?.id === ACTIONS_BOT) continue;
      if (state === 'success') {
        if (!invalidated) {
          await write(head, 'pending', 'Verifying current pull request revisions');
          invalidated = true;
        }
        const current = await list(github.rest.pulls.list, { state: 'open' });
        const fingerprint = (items) => JSON.stringify(items.map((pr) => [pr.number, pr.head.sha, pr.base.ref, pr.base.sha, pr.draft, pr.updated_at]).sort());
        if (fingerprint(current.filter((pr) => pr.head.sha === head)) !== fingerprint(related)) {
          core.warning(`Pull request changed during reconciliation of ${head}`);
          continue;
        }
        for (const pr of related.filter((item) => !isDependabot(item))) {
          const comments = await list(github.rest.issues.listComments, { issue_number: pr.number });
          const latestReason = evaluateReceipt(comments, head);
          if (latestReason) {
            state = 'pending';
            description = latestReason;
            break;
          }
        }
      }
      await write(head, state, description);
    } catch (error) {
      if (!invalidated && (!historyLoaded || previous?.state === 'success')) {
        try {
          await write(head, 'pending', 'Review verification failed; awaiting retry');
        } catch (writeError) {
          core.warning(`Could not invalidate ${head}: ${writeError.message}`);
        }
      }
      core.setFailed(`Review verification failed for ${head}: ${error.message}`);
    }
  }
}
