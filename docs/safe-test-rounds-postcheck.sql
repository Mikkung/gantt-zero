-- Read-only verification after the safe-test-rounds migration. No deletes/writes.
SELECT table_name,column_name,is_nullable,column_default
FROM information_schema.columns WHERE table_schema='public'
  AND table_name IN ('assessment_periods','as_revision_periods','as_revision_requests')
  AND column_name='period_type';

SELECT 'AS' AS module,period_type,count(*) FROM public.as_revision_periods GROUP BY period_type
UNION ALL SELECT 'Assessment',period_type,count(*) FROM public.assessment_periods GROUP BY period_type;

-- Both queries must return no rows.
SELECT p.id AS official_publication_for_test FROM public.as_revision_publications p
JOIN public.as_revision_requests r ON r.id=p.request_id WHERE r.period_type<>'production';
SELECT t.id AS live_task_linked_to_test FROM public.tasks t
JOIN public.as_revision_requests r ON r.id=t.as_revision_request_id WHERE r.period_type='test';

SELECT r.id,r.status,p.effective_version FROM public.as_revision_requests r
JOIN public.as_revision_test_publications p ON p.request_id=r.id
WHERE r.period_type<>'test' OR r.status<>'published_test';

SELECT routine_name,grantee,privilege_type FROM information_schema.routine_privileges
WHERE routine_schema='public' AND routine_name IN (
  'as_revision_publish_production_internal','as_revision_publish_test_internal',
  'test_round_delete_allowed','delete_test_round','test_round_cleanup_preview','prepare_test_assessment')
ORDER BY routine_name,grantee;

SELECT tablename,rowsecurity FROM pg_tables WHERE schemaname='public'
AND tablename IN ('as_revision_test_publications','test_round_cleanup_guards','test_round_cleanup_audit');

SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND indexname='as_revision_one_active_employee';
