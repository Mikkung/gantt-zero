# AS Revision Business Fields

## Change Log

2026-11-10: Added quantity unit, expected quality and service recipients to AS
Revision. Removed the time-per-occurrence input only from the revision form;
the database column, stored values and historical comparison remain.

## Fields

| Key | Label | Values |
| --- | --- | --- |
| `quantity_unit` | หน่วยของปริมาณงาน | `document` = ฉบับ, `occurrence` = ครั้ง, `person` = คน |
| `expected_quality` | คุณภาพที่คาดหวัง (Expected Quality) | Nullable multiline text, including Thai |
| `service_recipients` | บุคคล/หน่วยงานที่รับบริการ (Service Recipients) | Nullable multiline text, including Thai |

Quantity is independent of the time period: `frequency_count = 20`,
`quantity_unit = document`, `frequency_unit = year` means 20 ฉบับต่อปี.
Existing units and official effective-weight rules are unchanged. Legacy drafts
do not need to fill in the new optional fields.

## Data Flow And Compatibility

- One additive migration adds three nullable text columns to `public.tasks` and
  a quantity-unit CHECK allowing NULL or the three supported values.
- The shared SQL business normalizer includes and validates the fields. Baseline
  initialization, new proposals, late user-added selection, fingerprints and
  business-history writers already use this helper.
- Draft save extends the explicit key allowlist. Omitted keys retain the stored
  draft value; explicit NULL clears an optional field. Omitting the hidden time
  key does not clear it, and attempts to change its value are rejected.
- Return scope compares normalized objects, so NULL defaults on legacy JSON do
  not incorrectly mark unchanged, non-returned jobs as edited.
- Submission still validates the complete hierarchy and official total. The new
  values survive versioning, Return/resubmission, review and atomic publication.
  Original vs Revised highlights changes and renders missing historical keys as `-`.
- Existing tasks retain stored time values on publication. New legacy draft
  proposals retain any already-saved time value. Archived rows retain their data.
- No baselines, source snapshots, drafts, versions, reviews, publications, histories
  or assessment snapshots are backfilled/rewritten by the migration. Missing and
  NULL new keys produce equal fingerprints; real concurrent changes still block
  publication. Submitted versions remain append-only.
- Apply the migration before deploying the frontend. Older servers reject the
  new business keys. Older clients that omit new keys preserve stored values.
- Existing task UPDATE protections cover these new columns. No direct UPDATE
  grant/policy is added. Normal-user operational editing cannot change the fields;
  admin and approved-publication permissions remain as before.

Assessment scores/snapshots, recursive progress, official weights, user-added
auto-balance, AI Summary, Peer Review, Attendance/Leave, task imports and
`MAINTENANCE_MODE` are unchanged.

## Manual Supabase Deployment

1. Back up the database and test in staging. Confirm prior migrations, including
   `20261030000000_allow_own_as_original_operational_edits.sql`, are applied.
   Do not edit or rerun historical migrations.
2. Run the complete new transactional file once in Supabase SQL Editor:
   `supabase/migrations/20261110000000_as_revision_business_fields.sql`.
3. Verify the three nullable columns and CHECK. Refresh the PostgREST schema cache
   if Supabase has not picked up the new columns yet.
4. Deploy the matching frontend. No environment-variable change is needed.
5. Test employee `/employee/as-revisions/[request_id]` and its `/compare` route,
   manager `/manager/as-revisions/[request_id]`, and admin
   `/admin/as-revisions/reviews/[request_id]` using real accounts.
6. Save/reopen a legacy draft; test Thai multiline values, separate units,
   comparison, Return/resubmit and final approval. Verify live fields and retained
   time values for originals, new proposals and promoted activities. Check blocked
   unauthorized writes and unchanged historical assessment results.

No production SQL, commit, push, deployment or production data update is automated.

## Changed Files

- `types.ts`
- `utils/asRevision.ts`
- `components/as-revisions/AsRevision.tsx`
- `supabase/migrations/20261110000000_as_revision_business_fields.sql`
- `tests/as-revision.test.cjs`
- `docs/as-revision-system.md`
- This document

## Verification

Tests cover save/reload, distinct units, Thai multiline text, legacy missing keys,
comparison highlighting, partial Return/resubmission, new/late/promoted activities,
publication/history, time retention, unchanged snapshots/weights, authorization
and source conflicts. SQL tests use isolated PGlite, not production. Real-account
browser and production Supabase checks remain manual.

Verification results: 87 tests passed, zero failures/skips, using
`node --test tests/*.test.cjs` with `MONTHLY_REVIEW_PGLITE_PATH` pointing to the
temporary PostgreSQL runner. `npx tsc --noEmit --incremental false` and
`npm run build` passed. No project package was added; only the existing temporary
PGlite test runner was restored. The existing baseline-browser-mapping freshness
warning is non-blocking. `next-env.d.ts` was restored to its original development
route-type import after the build.
