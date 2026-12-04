# Employee Monthly Feedback

Added 2026-12-04. Employees can read their own management feedback once a monthly
review is marked Reviewed. This is one shared overall comment per employee/month,
not per-task comments or an assessment score.

## Root Cause And Implementation

The existing tables already stored review_comment, review_status and reviewed_at,
but table RLS exposed reviews only to Admin and authorized same-team Managers.
There was no Employee page/navigation. Existing management access was intentional
and is preserved: employees still cannot select the monthly tables directly.

The new no-argument RPC `public.get_my_monthly_review_feedback()`:

- Requires auth.uid(), resolves profiles.id and requires profiles.role = user.
- Derives ownership from that profile's display_name, never a client employee_id.
- Returns only own rows with review_status = reviewed, including closed periods
  and historical reviewed records. Blank reviewed comments are not discarded.
- Returns review_id, period_id, period_name, year, month, reviewer_name,
  review_comment and reviewed_at. It exposes no other employee's data or drafts.
- Resolves only the associated reviewer's current display name; missing/deleted
  reviewer profiles return null. This narrowly scoped name exposure is deliberate;
  no broad profile directory SELECT access is granted.
- Is STABLE and SECURITY DEFINER with an empty search_path and schema-qualified
  relations. PUBLIC/anon execute is revoked; authenticated execute still requires
  an Employee profile. The function performs no writes.

No existing policy, grant, table/column or save_monthly_progress_review definition
is changed. Admin permissions, current-team Manager permissions, closed-period
write protection and existing task/weight behavior remain unchanged.

## Manual Migration And Deployment

1. Confirm the original Monthly Progress Review migration
   `20261007000000_add_monthly_progress_reviews.sql` is already installed.
2. Review and manually apply the NEW additive migration in Supabase SQL Editor:
   `supabase/migrations/20261204010000_employee_monthly_review_feedback.sql`.
   Run the complete file/transaction as the normal trusted migration owner.
   Do not reapply or edit older migrations.
3. Deploy the updated frontend after SQL setup. No environment variable/package
   changes, data backfill, review resubmission or employee table grants are needed.
4. If the API schema cache has not refreshed, reload the PostgREST schema cache
   through the normal Supabase procedure and retry. Missing-RPC errors show a setup
   message, not a misleading empty inbox.
5. Sign in as a user account, open My Monthly Feedback from AppShell, or visit
   `/employee/monthly-reviews`. Historical reviewed periods appear automatically.

Direct SQL Editor calls normally have no employee JWT/auth.uid() and will be denied.
Test the RPC using authenticated test users, not a service-role browser key or a
new caller-supplied employee_id. No SQL or deployment was run against production.

## UI And Release Semantics

- Latest month first (year/month descending), followed by previous reviewed months.
- Period name/month, reviewer, reviewed timestamp and multiline overall feedback.
- Blank comment: "ตรวจทานแล้ว โดยไม่มีความคิดเห็นเพิ่มเติม".
- Friendly loading, empty, API/setup error, retry and unauthorized states.
- Read-only page and a user-only My Monthly Feedback navigation link. No unread
  count, acknowledgement flag, editing controls or reviewer actions are added.
- Account sign-out/switch clears displayed feedback and invalidates in-flight loads.

Saving a new/not_reviewed comment is a draft and remains private. Mark as reviewed
publishes the current shared comment. IMPORTANT: existing management behavior is
preserved: Save comment on an already Reviewed record keeps it Reviewed, so that
updated comment is visible to the employee immediately. This feature does not add
an independent post-publication draft, comment version history or a feedback snapshot.
Reviewer name follows the saved reviewer_id and current profile name; reviewed_at
keeps its existing meaning, not a timestamp for every later comment edit.

Period closure does not revoke released feedback. Closing a period still prevents
management saves through the existing RPC. Display-name changes still follow the
project's existing employee_id = profiles.display_name identity convention.

## Verification And UAT

Local verification on 2026-12-04: all 114 regression tests passed, zero skipped;
TypeScript and npm run build passed. The latest frontend tests were rerun after
the missing-session redirect check. Playwright passed on all three viewports.
The existing baseline-browser-mapping freshness warning is non-blocking.

Automated database tests use disposable PGlite only. Coverage:

- Admin/Manager draft comments are hidden; marking Reviewed releases own feedback.
- Employee A/B isolation, no employee_id RPC argument, anonymous/non-user/missing
  profile denial, no direct employee writes or management-save RPC permission.
- Existing RLS/policies and writer function are byte-for-byte unchanged by migration.
- Historical and closed reviews, blank comments, missing reviewer, descending month
  order and schema-qualified reads despite an attacker-created temporary relation.
- Existing Manager team limits and closed-period saves, unchanged tasks/weights.

Frontend/helper tests cover pagination, sorting without mutation, read-only content,
multiline/blank text, loading/empty/error/retry states, role guards, navigation and
discarding prior-account responses. Local Playwright checks use fictional data,
intercept all backend traffic and reject unexpected backend calls. They cover
1440/834/390px layouts, no horizontal overflow, history, empty/error/retry, Refresh
and Manager page denial. Screenshots/results: `artifacts/monthly-feedback/`.
These browser checks are not real-account Supabase UAT.

```powershell
$env:MONTHLY_REVIEW_PGLITE_PATH = "$env:TEMP\gantt-zero-monthly-review-tests\node_modules\@electric-sql\pglite"
node --test tests/*.test.cjs
npx tsc --noEmit --incremental false
npm run build
```

Optional local browser check: run `node tests/monthly-feedback.browser.cjs` with
the local app on port 3001. The script accepts MONTHLY_FEEDBACK_TEST_URL,
PLAYWRIGHT_PATH and PLAYWRIGHT_CHROMIUM_EXECUTABLE; its defaults use the existing
temporary Playwright/Chromium installation outside the repository.

Manual staging UAT after applying the migration:

1. Admin saves a new draft for Employee A: A sees no new feedback for that month.
2. Manager saves a same-team draft: still hidden. Mark Reviewed: A sees it on
   Refresh, with Manager/date. Employee B cannot see A's feedback.
3. Admin marks B Reviewed: B sees only their own result. Verify no Employee write
   controls and rejected direct writes/save RPC/another-employee RPC argument.
4. Mark a blank review Reviewed and close the period: it remains visible with
   the no-comment state; further management saves remain rejected.
5. Verify historical months appear newest first without resubmitting. Verify
   Manager cross-team denial and Admin access using the existing reviewer pages.

## Changed Files

- `supabase/migrations/20261204010000_employee_monthly_review_feedback.sql`
- `utils/monthlyReviewFeedback.ts`
- `components/monthly-reviews/MyMonthlyFeedback.tsx`
- `components/monthly-reviews/MyMonthlyFeedback.module.css`
- `app/employee/monthly-reviews/page.tsx`
- `components/AppShell.tsx`
- `tests/monthly-reviews.test.cjs`, `tests/monthly-feedback.test.cjs`
- `tests/monthly-feedback.browser.cjs`
- `docs/monthly-progress-review.md`, this document

No tasks, official/progress-only weights, assessment scoring/snapshots, AS Revision,
Peer Review, AI Summary, Attendance/Leave or MAINTENANCE_MODE was changed.
No commit, push, deployment or production migration was performed.
