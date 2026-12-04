# Employee AS Revision Visibility

## Change Log

2026-12-04: My AS Revision automatically lists the employee's own Test and
Production requests. Employee search, type, team and status filters are removed.
A Period filter is shown only when multiple relevant periods exist. Admin and
Manager review filters and authorization remain unchanged.

## Confirmed Local Root Cause

`RevisionRequests` previously shared one rendering/filter path for employees and
reviewers. Its `periodType` state defaulted to `production`, and the request list
unconditionally required membership in `periodsOfType(periods, periodType)`.
Thus an employee's existing, RLS-visible test request was discarded in the
frontend and the shared table displayed "No AS revisions available."
The previous inbox UI test even expected that behavior for a user account; it
has been replaced with automatic employee visibility and reviewer-only filters.

The current local Safe Test Rounds SQL was inspected and exercised in isolated
PostgreSQL. It already captures active `user` profiles with eligible original AS
tasks on Admin Open, without individual test-user selection. Requests remain
visible under the existing owner-based SELECT policy regardless of window or
submission state. `as_revision_can_edit` separately gates draft/returned editing
by identity and the normal window or explicit Admin extension. Neither capture,
request RLS nor those business authorization functions needed modification.

The old page also rendered a generic empty table while loading or after API
errors. Ordinary period RLS hides draft/no-request periods, so an empty period
SELECT alone cannot establish that no period exists.

## Implementation And Security

- Employee request reads use the ordinary Supabase client, existing RLS and an
  explicit `employee_profile_id = current profiles.id` filter on every page of
  results. The renderer also excludes foreign profile IDs defensively.
- Employees do not load all revision items or team dropdown data for this list.
  No task/baseline/answer read policy has been expanded.
- New read-only `as_revision_employee_inbox_metadata()` has no target-user
  argument and accepts only an authenticated `user` profile. Its narrowly scoped
  SECURITY DEFINER body returns period title/type/status/window metadata for own
  requests or currently eligible periods. It never returns eligibility ID arrays,
  other employee identities, baselines, task data or review answers.
- `has_periods` and `initialized` are operational booleans used to distinguish no
  setup from not-opened and opened-without-capture cases. The only request IDs,
  count and editing flags returned belong to the calling profile. These flags
  reuse `as_revision_can_edit`, not a new authorization rule.
- Raw AS requests are still fetched under caller RLS, not through the definer.
  If the own-request count and visible rows disagree, the page reports a
  SELECT/RLS or concurrent-load error and asks for Refresh/Admin review; it does
  not claim there are no revisions.
- Employee rows show period, TEST badge, request status, editing availability
  and Edit/View only. Closed, future, expired, submitted and published requests
  are not filtered away. An explicit valid Admin extension remains supported.
- Workspace readonly fields still rely on its authoritative `can_edit` response;
  it now also displays a read-only explanation. Save/submit RPCs still recheck
  permissions. List availability refreshes on Refresh/window focus.
- Loading/errors have separate states. Missing capture and not-opened periods
  have per-period notices; filter misses have their own message. Review retains
  Type, Employee, Team, Status and Period filters with a review-filter empty state.
- Refresh/focus only read data. They never open a period or create a request.
  Reopening an initialized test period keeps original request IDs/baselines.

## Migration And Deployment

New additive migration:
`supabase/migrations/20261204000000_as_revision_employee_inbox_metadata.sql`.

It creates one authenticated employee metadata RPC. No tables, columns, RLS
policies, capture rules, scoring, approval or publication writers are changed.
No current data is repaired, inserted or deleted by the migration.

1. Review/apply pending prerequisite AS migrations in staging first, especially
   `20261110000000_as_revision_business_fields.sql` and
   `20261201000000_safe_test_rounds.sql` if not already applied.
2. Apply the complete new metadata migration manually in Supabase SQL Editor.
   Do not edit/reapply old migrations. Refresh PostgREST schema cache if needed.
3. Deploy the matching frontend after SQL. A missing metadata RPC is reported as
   a setup/API error, not as an empty employee inbox.
4. Validate with authenticated application accounts. Calling this employee RPC
   in SQL Editor's unauthenticated/service context does not simulate an employee.

No production migrations, commit, push or deployment were performed automatically.
Existing local Safe Test Rounds/business-field work was preserved. Maintenance
configuration, task definitions, assessment results and AS weights are unchanged.

## Manual UAT

### Admin

1. Create a Test AS period with an active window and no selected test users.
   Open it; check one request per active eligible employee. Ineligible profiles
   with no original AS tasks should not receive a test request.
2. Refresh/reopen and verify no duplicate IDs or baseline replacement.
3. Verify `/admin/as-revisions/reviews` still defaults to production and supports
   Test/Production, Employee, Team, Status and Period filters.
4. Close editing or move the window to the past/future in a disposable test
   period. The employee must still see the request with a readonly explanation.
   An explicit valid Admin extension follows the pre-existing exception rule.

### Employee

1. Open `/employee/as-revisions`. Test and Production requests appear together
   without selecting a type. No Employee/Team/Status filters should appear.
   Period selection appears only for multiple relevant periods.
2. Open Edit, change/save a test draft, refresh and confirm text and visibility.
   Compare and submit; the row remains visible and becomes View only.
3. After Return, edit/resubmit. After final approval inspect `published_test`
   and its simulated result through the readonly workspace. Live tasks must not
   change. Another employee's request URL/API remains forbidden.
4. Check pending-period, missing-capture and closed/expired states with Admin.
   A load failure must show an error, not a generic no-revisions message.

### Manager

1. `/manager/as-revisions` retains all review filters and same-team scope.
2. Select Test Rounds, Return/resubmit and approve each required job. Final
   approval yields a simulated publication; no live tasks/official results change.
3. Verify out-of-team access still fails. Normal production review/publication
   continues through its original rules and writer.

## Files Changed

- `components/as-revisions/AsRevision.tsx`
- `utils/asRevision.ts`
- `supabase/migrations/20261204000000_as_revision_employee_inbox_metadata.sql`
- `tests/as-revision.test.cjs`
- `docs/as-revision-system.md`
- `docs/safe-test-rounds.md`
- This document

Automated SQL tests use a new in-memory PostgreSQL/PGlite database only. Live
Supabase policies/data were not queried or changed; real-account staging UAT
remains manual.

## Verification

All 100 regression tests passed with zero failures/skips using
`node --test tests/*.test.cjs` and the temporary `MONTHLY_REVIEW_PGLITE_PATH`.
The new SQL workflow test was also rerun after adding the active/no-AS missing
capture case and passed. TypeScript (`npx tsc --noEmit --incremental false`) and
`npm run build` passed. No package was added. The existing
baseline-browser-mapping freshness warning is non-blocking; generated
`next-env.d.ts` was restored to its original dev route-type import.
