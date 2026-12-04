-- Read-only employee feedback. Existing management policies/write RPC are unchanged.
BEGIN;

CREATE FUNCTION public.get_my_monthly_review_feedback()
RETURNS TABLE (
  review_id uuid,
  period_id uuid,
  period_name text,
  year integer,
  month integer,
  reviewer_name text,
  review_comment text,
  reviewed_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor public.profiles%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  SELECT p.* INTO actor FROM public.profiles AS p WHERE p.id = auth.uid();
  IF actor.id IS NULL OR actor.role IS DISTINCT FROM 'user'
    OR actor.display_name IS NULL OR btrim(actor.display_name) = '' THEN
    RAISE EXCEPTION 'Employee profile required' USING ERRCODE = '42501';
  END IF;

  -- Reviewer names are limited to authors of this employee's released feedback.
  -- Closed periods and blank reviewed comments remain visible; drafts never do.
  RETURN QUERY
  SELECT r.id, p.id, p.name, p.year, p.month,
    reviewer.display_name, r.review_comment, r.reviewed_at
  FROM public.monthly_progress_reviews AS r
  JOIN public.monthly_review_periods AS p ON p.id = r.period_id
  LEFT JOIN public.profiles AS reviewer ON reviewer.id = r.reviewer_id
  WHERE r.employee_id = actor.display_name
    AND r.review_status = 'reviewed'
  ORDER BY p.year DESC, p.month DESC, r.reviewed_at DESC, r.id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_monthly_review_feedback() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_monthly_review_feedback() TO authenticated;
COMMENT ON FUNCTION public.get_my_monthly_review_feedback() IS
  'Employee-only, own reviewed monthly feedback derived from auth.uid(); no draft access or writes.';

COMMIT;
