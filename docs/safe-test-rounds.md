# Safe Test Rounds

## Change Log

2026-12-01: AS Revision and Assessment periods support immutable `production`
and `test` types. Existing periods remain production. Admin chooses the type;
no test accounts, test-user selection or test-manager setup is required.
Production is the default review/assessment filter. Employee My AS Revision now
automatically lists own Test and Production requests together; see
[Employee AS Revision Visibility](as-revision-employee-visibility.md) (2026-12-04).
Test assessments still require explicit entry.

The local `.env.local` was found with `MAINTENANCE_MODE=true`. At the user's
explicit confirmation it was changed to `false` for local testing only. Vercel
settings were not accessed or changed.

## AS Revision

Opening a test period captures all active `user` employees with original active
AS tasks, without requiring eligibility selections. Employees without AS jobs
cannot form a meaningful AS draft and are skipped. Production eligibility is
unchanged. The one-unpublished-revision restriction now applies to production
only; separate tests and production can coexist for the same employee.

Employees save, compare, submit, receive Return and resubmit using the existing
RPCs. Normal ownership, team scope, per-job approvals, hierarchy, effective
official weight, version checks and source-fingerprint checks still apply.
The final approval routes by immutable period type:

- Production uses `as_revision_publish_production_internal`, the existing live
  writer with an additional explicit production-only check.
- Test uses `as_revision_publish_test_internal`, performs the applicable same
  validation and builds a projected task configuration in JSON. It never inserts
  a live-task write guard or writes tasks, official business history or official
  publications. The request becomes `published_test`; its result is stored in
  `as_revision_test_publications`. The workspace shows Final TEST AS and the
  normal Original vs Revised comparison. Repeated approvals remain idempotent.

Normal task write exemptions explicitly reject test requests. Publication-table
triggers reject the wrong period type. Simulated results are RLS-scoped and
append-only outside the confirmed cleanup transaction.

## Assessment

Assessment uses existing tables, scoring formulas and period-scoped unique keys.
Only the explicit test period receives its snapshots, answers, submissions,
manager evaluations, peer imports/summaries and AI summaries. Row updates cannot
change `period_id`. Test task sources must match the employee; AI snapshot IDs
must match the period and employee; peer rows must match their import's period.

Creation/status updates seed actual manager-assignment rows for active managers
and active employees in the same team. Existing rows, including disabled rows,
are not overwritten. Managers still need an active assignment and a current
same-team employee. Admin retains existing broader access; employees in teams
without a manager can be reviewed by Admin. Production assignment rules remain.

`prepare_test_assessment` creates missing snapshots for the authenticated
employee from database task values, only in a writable test self period. It
cannot target production or rewrite existing snapshots. No broad employee
snapshot-write policy is introduced. Admin snapshot sync stays period-scoped.

Production remains the default current self-assessment and list filter. Test
lists require explicit selection/opening. All assessment detail/review/result
pages show a TEST notice. Test exports have a `TEST_` filename, `[TEST]` title,
type and warning columns; production CSV columns/filename remain unchanged.
AI test prompts are marked non-official and storage stays scoped to the test ID.

## Cleanup

Only Admin can use `test_round_cleanup_preview` and `delete_test_round`.
Close AS editing or set an assessment to `completed` first, including after
simulated publication. The UI shows affected table counts, draft/submission/
approval counts for AS, a permanent-deletion warning and an exact-title input.

The RPC rechecks Admin under a profile lock, locks the period and AS requests,
validates the preview contents token, and deletes a fixed reviewed list of child
tables before deleting the period. AS opening/review/cleanup share an advisory
lock. Assessment child mutations take a parent SHARE lock to serialize with
cleanup. Stale previews and transactional conflicts require preview/retry.
All deletes roll back on failure. Unknown FK dependents block cleanup instead
of following an unreviewed CASCADE. Live task/official-publication links block
AS test cleanup. Production cannot use test cleanup, even if empty.

The private cleanup guard is transaction/actor/module/period scoped and cannot
be set by clients. Existing append-only production history protection remains.
Cleanup removes only the selected test's data; profiles, tasks, official AS
history, other tests and production assessment data are not deleted. A separate
Admin-readable cleanup audit retains period ID/title, counts, actor and time,
not scores or comments. Direct test-period deletion cannot bypass this flow.

## Limitations

- Test AS is a business-configuration simulation, not a second task tracker.
  It does not run live progress-only user-added rebalancing, create live history
  entries or change tracking progress. Official effective-weight validation is
  unchanged. Projected supporting weights are not an allocation preview.
- A real task membership/business change during an AS test still causes the
  normal publication conflict. Recreate the test baseline rather than suppressing
  conflict checks. Test source FKs retain referenced tasks until test cleanup.
- Assessment tests read real authorized task definitions as source material.
  They do not automatically consume an AS test's simulated configuration; the
  two test modules remain independent and need no linking configuration.
  Snapshot preparation copies stored progress/calculated-progress metadata;
  scoring still uses the existing answers/official weights/formulas. Source task
  edits are not offered as part of test evaluation.
- AI Summary still needs the existing server configuration and calls the real
  provider on explicit Generate; it can incur normal costs. No test credentials
  or fake provider were introduced. Stored results are test-period-scoped.
- External Peer Feedback assignments/forms and Attendance period selection stay
  production-only. Practice peer scores/comments use the existing Peer Review
  Result Import on the test period, not real external invitations. The DB blocks
  test external-form settings/assignments. No email/notification sender exists
  in these workflows, and none was added.
- Cleanup does not cancel a running external AI request; a subsequent save to a
  deleted test period fails its FK/period check and cannot recreate the period.
- PGlite tests exercise SQL and serialized concurrent requests, not separate
  networked PostgreSQL sessions. Real-account and multi-session staging UAT is
  still required before production rollout.

## Manual Deployment

1. Back up and test on a staging Supabase project. Review live policies/triggers
   against repository migrations. Do not use production service-role credentials.
2. Confirm all previous migrations are applied, including the pending earlier
   `20261110000000_as_revision_business_fields.sql` if not already installed.
3. Apply the complete new transaction once:
   `supabase/migrations/20261201000000_safe_test_rounds.sql`.
   Never edit/reapply historical migrations. It requires the existing assessment,
   manager, peer, AI, peer-feedback and AS Revision tables/helpers.
4. Run `docs/safe-test-rounds-postcheck.sql`. Check legacy periods are production,
   publication/cleanup helpers are private and test/live linkage queries are empty.
5. Deploy the matching frontend after SQL. Refresh PostgREST schema cache if
   necessary. Restart the local dev server to pick up `.env.local` changes.
6. Complete the UAT below. This change does not automatically apply migrations,
   delete current data, commit, push or deploy anything.

## End To End UAT

### Admin

1. Confirm existing periods/history still appear as production. Create one Test
   Round in each module using only the normal period fields and type selector.
2. Open AS test without selecting employees. Open a real production AS period
   concurrently for the same employee; neither should fail the active-request rule.
3. Create/open assessment test. Confirm same-team assignments exist automatically;
   production assignments were not changed. Test lists are separate by default.
4. Return employee self submission, then advance through manager phase. Import
   practice peer results only into the test ID. Generate test AI if configured.
5. Export test summary: check TEST filename/title/columns. Export a production
   period and compare scores/columns to its original result.
6. Close AS / complete assessment. Preview counts, try an incorrect title, cancel,
   then use the exact title to delete. Test with a disposable staging test round
   only. Confirm live tasks, production periods, other tests and profiles remain.

### Employee

1. Confirm default assessment entry stays on production; enter assessment Test
   Rounds explicitly. My AS Revision automatically lists own Test/Production
   requests together. Verify TEST throughout AS workspace/comparison.
2. Edit AS draft, propose a new AS, promote/keep activities, remove a branch,
   save/reopen, compare and submit at exactly the existing effective-weight target.
3. Correct returned jobs and resubmit. Inspect final TEST AS after approval;
   refresh the main tracker and confirm all live definitions/weights are unchanged.
4. Fill test self scores/evidence, save/submit and resubmit after Return. Check
   the production period's answers/snapshots remain unchanged.
5. Attempt to open another employee's revision/assessment and to call cleanup;
   access must fail under existing role/ownership rules.

### Manager

1. Production review inbox remains default. Select Test Rounds explicitly.
2. Review own team's submitted AS, return individual/all jobs, approve all required
   jobs/removals and inspect simulated publication. Retry final approval safely.
3. Evaluate automatically assigned same-team employees in the test manager phase.
   Confirm an out-of-team URL/API write fails, including after a team change.
4. Confirm manager cannot delete test periods. In separate staging sessions,
   race final approvals and cleanup against writes: success must be atomic or
   return a retry error, never partial deletion/publication or live task updates.

## Files

- `supabase/migrations/20261201000000_safe_test_rounds.sql`
- `utils/periodType.ts`, `utils/assessment.ts`, `utils/asRevision.ts`, `utils/aiSummary.ts`, `types.ts`
- `components/PeriodType.tsx`, `components/TestRoundCleanup.tsx`, `components/as-revisions/AsRevision.tsx`, `app/globals.css`
- `app/admin/assessment-periods/page.tsx` and its submissions, manager-assignments,
  manager-evaluations (list/detail), peer-review-import and export-summary pages
- `app/employee/assessment/page.tsx`, `app/employee/assessment/[period_id]/page.tsx`
- `app/manager/evaluations/page.tsx`, `app/manager/evaluations/[period_id]/page.tsx`
- `app/admin/attendance-import/page.tsx`, `app/admin/peer-feedback-assignments/page.tsx`
- `app/api/admin/peer-feedback-assignments/route.ts`, `app/api/employee/peer-feedback/route.ts`
- `tests/as-revision.test.cjs`, `docs/as-revision-system.md`, this document and the read-only postcheck
- `.env.local` (local maintenance flag only, explicitly authorized, not tracked)

Existing uncommitted AS business-field work from the previous request was kept.

## Verification

All 93 automated tests passed with zero failures/skips, including isolated
PostgreSQL/PGlite integration tests, existing task/scoring/snapshot regressions,
production publication, simulated approvals, test/production coexistence,
cross-team denial, cleanup rollback/unknown dependencies, marked exports/AI,
default official period selection and the confirmation UI. TypeScript validation
and `npm run build` passed. The pre-existing baseline-browser-mapping freshness
warning remains non-blocking. No project package was added; the temporary
PGlite test runner was restored outside the repository. The generated
`next-env.d.ts` production route import was restored to its original dev import.
