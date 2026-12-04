# AS Revision UX Refinements

Updated: 2026-12-04. Frontend refinements on top of the existing local Safe Test
Rounds and Employee Inbox work. Existing uncommitted changes were preserved.

## Before And After

- Period setup previously defaulted to Production Rounds even on a selected Test
  period. The general list now defaults to All Rounds. Selecting a period aligns
  its type, and the selected row remains visible even if another type is selected.
- Selected Period and All Revision Periods are separate sections. Draft periods
  explain baseline/request capture. Opened periods show request, submitted,
  returned and published/test-completed counts. Only one TEST notice appears.
- Review filters have consistent labels/heights: Type, Employee, Status on the
  first desktop row; Period and Team on the second. Tablet uses two columns and
  mobile one. Filtering and permissions remain unchanged.
- Employees see only their own Test and Production requests automatically, without
  Type, Employee, Team or Status filters. Actions read Continue Editing or View.
- Returned requests show a correction count and task jump links above the weight
  ledger. Overall return reasons and ordinary overall comments are separate.
- Returned jobs have a RETURNED badge and reason outside collapsed details.
  Jump links expand the correct job and move keyboard focus there. Nested tasks,
  official/supporting classification and the weight ledger remain intact.
- History is a chronological timeline with readable action, scope, version,
  timestamp and permitted name. No review/submission data is rewritten.
- The top toolbar groups Review Changes, Save Draft, Submit/Resubmit, Add Task,
  Version and Refresh. Unsaved/disabled explanations are visible. Submission still
  requires saving, comparison and confirmation.

## Boundaries And Limitations

Prominent returns must reference the current immutable version and a currently
returned item. An overall return supplies a fallback reason; a newer task return
takes precedence for that task. Ordinary comments do not imply a Return or unlock
anything. Old-version/unversioned events remain in history, never guessed current.
Missing version-linked reasons show an explicit fallback instead of an older reason.

Names use the existing authenticated client and select only profile ID/display name.
Existing profile RLS applies: an employee may not be allowed to read their manager's
profile. The fallback is Name unavailable with a timestamp. No privileged lookup or
broader directory policy was added.

Returned-only editing, hierarchy restrictions, version/concurrency checks, approval
invalidation, immutable submissions, Test simulation and Production publication are
unchanged. No task/assessment weights, progress, scoring, snapshots, ownership rules,
RLS, database schema or MAINTENANCE_MODE changed in this task. No migration or database
setup is required for these UX changes. Previously pending Safe Test Rounds / Inbox
migrations remain separate prerequisites and were not applied by this task.

## Files

- `components/as-revisions/AsRevision.tsx`: setup, inbox, workspace presentation.
- `components/as-revisions/AsRevision.module.css`: responsive layout and feedback.
- `components/as-revisions/RevisionFeedback.tsx`: summary, task reason, timeline.
- `utils/asRevisionFeedback.ts`: immutable version/scope-aware feedback helpers.
- `components/PeriodType.tsx`: optional local filter class; existing callers unchanged.
- `tests/as-revision.test.cjs`: feedback, selected-period, returned-only regressions
  and updated employee action-label expectations.
- `tests/fixtures/as-revision-ui.cjs`: fictional deterministic fixtures.
- `tests/as-revision-ui.browser.cjs`: local Playwright checks with backend interception.
- `docs/as-revision-system.md` and this document: maintainer change record.

## Verification

- All 105 regression tests passed, zero skipped. Disposable PGlite tests cover
  ownership/RLS, partial Return/resubmit, immutable versions, simulated Test
  publication without live task writes and Production publication.
- `npx tsc --noEmit --incremental false` and `npm run build` passed. Only the existing
  non-blocking baseline-browser-mapping freshness warning remains.
- Browser checks passed at 1440, 834 and 390 pixels: selected Test period, one notice,
  opening/counts, filter alignment/equal heights, no page overflow, employee inbox,
  scoped reasons/locks, jump links, Save Draft, comparison-confirmed Resubmit,
  version-checked manager approval, overall Return and historical feedback separation.
- Browser screenshots and `browser-results.json` are in `artifacts/as-revision-ux/`
  (local ignored artifacts), including `admin-selected-test-desktop.png`,
  `review-filters-desktop.png`, `review-filters-tablet.png`, `review-filters-mobile.png`,
  `employee-returned-desktop.png`, `employee-returned-task-mobile.png`,
  `employee-comparison-desktop.png`, and `employee-overall-return-mobile.png`.
- Browser tests use fictional accounts and intercept backend traffic; unknown
  external calls/direct writes are rejected. They do not use live Supabase auth/data.
  SQL regression tests verify server behavior separately. No repository package added.

Run regression tests in PowerShell with the existing temporary PGlite installation:

```powershell
$env:MONTHLY_REVIEW_PGLITE_PATH = "$env:TEMP\gantt-zero-monthly-review-tests\node_modules\@electric-sql\pglite"
node --test tests/*.test.cjs
npx tsc --noEmit --incremental false
npm run build
```

For browser checks, start the app locally (default localhost:3001). Provide Playwright
via PLAYWRIGHT_PATH and Chromium via PLAYWRIGHT_CHROMIUM_EXECUTABLE, or use the temporary
installation defaults in the script. Run `node tests/as-revision-ui.browser.cjs`.

## Manual UAT

1. Admin: `/admin/as-revisions`; select Test, verify the selected row, single TEST
   notice, draft capture explanation and employee counts after opening.
2. Admin/Manager: `/admin/as-revisions/reviews` or `/manager/as-revisions`; check
   filters and keyboard navigation at desktop/tablet/mobile sizes.
3. Employee: `/employee/as-revisions`; confirm only own Test/Production requests
   and correct editable/read-only labels.
4. In a staging Test round, return one job. Check top summary, correct task reason,
   other jobs locked; save, compare, confirm and resubmit.
5. Return the whole configuration. Check overall feedback applies only to returned
   scopes, then select old versions and confirm history remains available.
6. Complete Test approval: published_test without live task changes. Any Production
   end-to-end UAT should use an isolated staging environment.

Actual-account staging UAT remains manual. No commit, push, deploy, production
migration or production data modification was performed.
