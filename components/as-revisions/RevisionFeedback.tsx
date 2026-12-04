'use client';
import type { RevisionItem, RevisionReview, RevisionWorkspace } from '../../utils/asRevision';
import { currentRevisionFeedback, revisionActionLabel, revisionReviewTimeline } from '../../utils/asRevisionFeedback';
import { isTestPeriod } from '../../utils/periodType';
import styles from './AsRevision.module.css';

export function revisionTaskAnchor(id: string) { return 'revision-job-' + id; }
function EventMeta({ event, names }: { event: RevisionReview; names: Record<string, string> }) {
  return <div className={styles.feedbackMeta}>{names[event.reviewer_id] ?? 'Name unavailable'} · <time dateTime={event.created_at}>{new Date(event.created_at).toLocaleString()}</time></div>;
}
export function ReturnedSummary({ workspace, names, onTask }: {
  workspace: RevisionWorkspace; names: Record<string, string>; onTask: (item: RevisionItem) => void;
}) {
  const feedback = currentRevisionFeedback(workspace);
  return <>
    {workspace.request.status === 'returned' && <section className={styles.returnSummary} aria-labelledby="returned-revision-heading">
      <h2 id="returned-revision-heading">Returned for Revision</h2>
      <p><strong>{feedback.returnedItems.length}</strong> งานที่ต้องแก้ไข</p>
      {feedback.overallReturn && <div><strong>Overall return reason</strong><p className={styles.feedbackText}>{feedback.overallReturn.comment || 'No return reason recorded.'}</p><EventMeta event={feedback.overallReturn} names={names}/></div>}
      <ul className={styles.returnedLinks}>{feedback.returnedItems.map(item => <li key={item.id}><a href={'#' + revisionTaskAnchor(item.id)} onClick={event => { event.preventDefault(); onTask(item); }}>{item.business.name}</a></li>)}</ul>
    </section>}
    {feedback.overallComment && <aside className={styles.overallComment}><strong>Overall comment</strong><p className={styles.feedbackText}>{feedback.overallComment.comment}</p><EventMeta event={feedback.overallComment} names={names}/></aside>}
  </>;
}
export function TaskReturnFeedback({ event, names, returned = false }: { event?: RevisionReview; names: Record<string, string>; returned?: boolean }) {
  return event ? <aside className={styles.taskFeedback}><strong>{event.item_id ? 'Task return reason' : 'Overall return applies to this task'}</strong><p className={styles.feedbackText}>{event.comment || 'No return reason recorded.'}</p><EventMeta event={event} names={names}/></aside> : returned ? <aside className={styles.taskFeedback}><strong>Returned for revision</strong><p>No version-linked return reason recorded.</p></aside> : null;
}
export function RevisionHistory({ workspace, names }: { workspace: RevisionWorkspace; names: Record<string, string> }) {
  const entries = revisionReviewTimeline(workspace);
  return <section className={styles.section}><h2>Submission and review history</h2>
    {entries.length === 0 ? <p className={styles.muted}>No submissions or review events yet.</p> : <ol className={styles.timeline}>{entries.map(entry => <li key={entry.id}>
      <div className={styles.timelineHeading}><strong>{revisionActionLabel(entry.action, isTestPeriod(workspace.period))}</strong><time dateTime={entry.created_at}>{new Date(entry.created_at).toLocaleString()}</time></div>
      <div className={styles.feedbackMeta}>{names[entry.actor_id] ?? 'Name unavailable'} · {entry.version ? 'Version ' + entry.version.version_no : 'Version not recorded'}{entry.version && entry.version.version_no !== workspace.request.current_version && ' · Previous version'} · {entry.event?.item_id ? 'Task: ' + (entry.item?.business.name ?? 'Retained task') : 'Overall'}{entry.action === 'submit' && entry.version && ' · ' + entry.version.items.length + ' jobs'}</div>
      {entry.event?.comment && <p className={styles.feedbackText}>{entry.event.comment}</p>}
    </li>)}</ol>}
  </section>;
}
