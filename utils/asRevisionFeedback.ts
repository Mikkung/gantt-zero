import type { RevisionItem, RevisionReview, RevisionVersion, RevisionWorkspace } from './asRevision';

const byTime = (a: { created_at: string; id: string }, b: { created_at: string; id: string }) =>
  Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id);

export function currentRevisionFeedback(workspace: RevisionWorkspace) {
  const version = workspace.versions.find(version => version.version_no === workspace.request.current_version);
  // Unversioned legacy events stay in history; never guess that an old return is actionable.
  const events = version ? workspace.reviews.filter(event => event.version_id === version.id).sort(byTime) : [];
  const latest = (action: string, itemId: string | null) => events.filter(event => event.action === action && event.item_id === itemId).at(-1);
  const returnedItems = workspace.request.status === 'returned' ? workspace.items.filter(item => item.review_status === 'returned') : [];
  const overallReturn = returnedItems.length ? latest('return', null) : undefined;
  const itemReturns = new Map<string, RevisionReview>();
  for (const item of returnedItems) {
    const specific = latest('return', item.id);
    const event = specific && (!overallReturn || byTime(specific, overallReturn) > 0) ? specific : overallReturn;
    if (event) itemReturns.set(item.id, event);
  }
  return { returnedItems, overallReturn, overallComment: latest('comment', null), itemReturns };
}

export function revisionActionLabel(action: string, test = false) {
  return ({ submit: 'Submitted for approval', comment: 'Comment added', return: 'Returned for revision',
    approve: 'Job approved', publish: test ? 'Test AS simulated' : 'AS published',
    extend: 'Editing extended', cancel: 'Request cancelled' } as Record<string, string>)[action] ?? action.replaceAll('_', ' ');
}

export function revisionReviewTimeline(workspace: RevisionWorkspace) {
  const entries: { id: string; created_at: string; actor_id: string; action: string;
    version?: RevisionVersion; event?: RevisionReview; item?: RevisionItem }[] = workspace.reviews.map(event => {
      const version = workspace.versions.find(version => version.id === event.version_id);
      const item = event.item_id ? (version?.items ?? workspace.items).find(item => item.id === event.item_id) : undefined;
      return { id: event.id, created_at: event.created_at, actor_id: event.reviewer_id, action: event.action, version, event, item };
    });
  for (const version of workspace.versions) {
    if (!workspace.reviews.some(event => event.action === 'submit' && event.version_id === version.id))
      entries.push({ id: 'version-' + version.id, created_at: version.created_at, actor_id: version.submitted_by, action: 'submit', version });
  }
  return entries.sort(byTime);
}
