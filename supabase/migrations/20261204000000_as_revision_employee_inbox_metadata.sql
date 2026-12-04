-- Read-only employee period diagnostics. Apply manually after Safe Test Rounds.
-- Request/task SELECT policies and all capture/save/review/publication RPCs stay unchanged.
BEGIN;
CREATE FUNCTION public.as_revision_employee_inbox_metadata() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE actor public.profiles%ROWTYPE; active_profile boolean; visible_periods jsonb; editability jsonb;
BEGIN
  SELECT * INTO actor FROM public.profiles WHERE id=auth.uid();
  IF auth.uid() IS NULL OR actor.role IS DISTINCT FROM 'user' THEN
    RAISE EXCEPTION 'Only authenticated employees can read their own AS Revision inbox metadata' USING ERRCODE='42501';
  END IF;
  active_profile:=coalesce((to_jsonb(actor)->>'is_active')::boolean,true);
  -- Only non-business period metadata. Never return eligibility ID arrays,
  -- other employees' identities, task definitions, baselines or review answers.
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',p.id,'title',p.title,'year',p.year,'cycle',p.cycle,'period_type',p.period_type,
    'status',p.status,'starts_at',p.starts_at,'ends_at',p.ends_at,
    'initialized',EXISTS(SELECT 1 FROM public.as_revision_requests WHERE period_id=p.id)
  ) ORDER BY p.starts_at DESC,p.id),'[]'::jsonb) INTO visible_periods
  FROM public.as_revision_periods p WHERE
    EXISTS(SELECT 1 FROM public.as_revision_requests r WHERE r.period_id=p.id AND r.employee_profile_id=actor.id)
    OR (active_profile AND (p.period_type='test'
      OR actor.id=ANY(p.eligible_profile_ids) OR actor.team_id=ANY(p.eligible_team_ids)));
  SELECT coalesce(jsonb_object_agg(r.id::text,public.as_revision_can_edit(r.id)),'{}'::jsonb) INTO editability
  FROM public.as_revision_requests r WHERE r.employee_profile_id=actor.id AND public.as_revision_can_access(r.id);
  RETURN jsonb_build_object('has_periods',EXISTS(SELECT 1 FROM public.as_revision_periods),
    'periods',visible_periods,'request_editability',editability,
    'own_request_count',(SELECT count(*) FROM public.as_revision_requests WHERE employee_profile_id=actor.id),
    'server_now',now());
END $$;
REVOKE ALL ON FUNCTION public.as_revision_employee_inbox_metadata() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.as_revision_employee_inbox_metadata() TO authenticated;
COMMIT;
