-- Apply manually after 20261110000000. Existing periods stay production.
BEGIN;
ALTER TABLE public.as_revision_periods ADD COLUMN period_type text NOT NULL DEFAULT 'production'
  CHECK (period_type IN ('production','test'));
ALTER TABLE public.assessment_periods ADD COLUMN period_type text NOT NULL DEFAULT 'production'
  CHECK (period_type IN ('production','test'));
ALTER TABLE public.as_revision_periods ADD CONSTRAINT as_revision_periods_id_type_unique UNIQUE(id,period_type);
ALTER TABLE public.as_revision_requests ADD COLUMN period_type text NOT NULL DEFAULT 'production';
ALTER TABLE public.as_revision_requests ADD CONSTRAINT as_revision_request_period_type_fk
  FOREIGN KEY(period_id,period_type) REFERENCES public.as_revision_periods(id,period_type);
ALTER TABLE public.as_revision_requests DROP CONSTRAINT as_revision_requests_status_check;
ALTER TABLE public.as_revision_requests ADD CONSTRAINT as_revision_requests_status_check
  CHECK (status IN ('draft','submitted','returned','approved','published','published_test','cancelled'));
DROP INDEX public.as_revision_one_active_employee;
CREATE UNIQUE INDEX as_revision_one_active_employee ON public.as_revision_requests(employee_profile_id)
  WHERE period_type='production' AND status NOT IN ('published','cancelled');

CREATE TABLE public.test_round_cleanup_guards(
  module_kind text NOT NULL, period_id uuid NOT NULL, actor_id uuid NOT NULL, transaction_id bigint NOT NULL,
  PRIMARY KEY(module_kind,period_id)
);
ALTER TABLE public.test_round_cleanup_guards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.test_round_cleanup_guards FROM PUBLIC,anon,authenticated;
CREATE TABLE public.test_round_cleanup_audit(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), module_kind text NOT NULL,
  period_id uuid NOT NULL, title text NOT NULL, counts jsonb NOT NULL,
  deleted_by uuid NOT NULL, deleted_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.test_round_cleanup_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.test_round_cleanup_audit FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.test_round_cleanup_audit TO authenticated;
CREATE POLICY test_cleanup_audit_admin ON public.test_round_cleanup_audit FOR SELECT TO authenticated USING(public.is_admin());

CREATE FUNCTION public.test_round_delete_allowed(kind text,target_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT public.is_admin() AND EXISTS(SELECT 1 FROM public.test_round_cleanup_guards
    WHERE module_kind=kind AND period_id=target_id AND actor_id=auth.uid() AND transaction_id=txid_current());
$$;
CREATE FUNCTION public.guard_period_type() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE kind text:=CASE WHEN TG_TABLE_NAME='as_revision_periods' THEN 'as_revision' ELSE 'assessment' END;
BEGIN
  IF TG_OP='UPDATE' AND (NEW.period_type IS DISTINCT FROM OLD.period_type OR NEW.id IS DISTINCT FROM OLD.id) THEN
    RAISE EXCEPTION 'Period type and ID are immutable';
  END IF;
  IF TG_OP='DELETE' AND OLD.period_type='test' AND NOT public.test_round_delete_allowed(kind,OLD.id) THEN
    RAISE EXCEPTION 'Use confirmed Delete Test Round cleanup';
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER as_revision_period_type_guard BEFORE UPDATE OR DELETE ON public.as_revision_periods
  FOR EACH ROW EXECUTE FUNCTION public.guard_period_type();
CREATE TRIGGER assessment_period_type_guard BEFORE UPDATE OR DELETE ON public.assessment_periods
  FOR EACH ROW EXECUTE FUNCTION public.guard_period_type();
CREATE FUNCTION public.as_revision_request_type_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF TG_OP='UPDATE' AND (NEW.period_id IS DISTINCT FROM OLD.period_id OR NEW.period_type IS DISTINCT FROM OLD.period_type) THEN
    RAISE EXCEPTION 'Revision period/type is immutable';
  END IF;
  SELECT period_type INTO NEW.period_type FROM public.as_revision_periods WHERE id=NEW.period_id;
  RETURN NEW;
END $$;
CREATE TRIGGER as_revision_request_type_guard BEFORE INSERT OR UPDATE ON public.as_revision_requests
  FOR EACH ROW EXECUTE FUNCTION public.as_revision_request_type_guard();

CREATE TABLE public.as_revision_test_publications(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_id uuid NOT NULL UNIQUE REFERENCES public.as_revision_requests(id),
  version_id uuid NOT NULL REFERENCES public.as_revision_versions(id), effective_version text NOT NULL,
  previous_tasks jsonb NOT NULL, published_tasks jsonb NOT NULL,
  published_by uuid NOT NULL REFERENCES public.profiles(id), published_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.as_revision_test_publications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.as_revision_test_publications FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.as_revision_test_publications TO authenticated;
CREATE POLICY test_publication_read ON public.as_revision_test_publications FOR SELECT TO authenticated
  USING(public.as_revision_can_access(request_id));
CREATE FUNCTION public.guard_as_publication_type() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE kind text;
BEGIN
  SELECT period_type INTO kind FROM public.as_revision_requests WHERE id=NEW.request_id;
  IF kind IS DISTINCT FROM (CASE WHEN TG_TABLE_NAME='as_revision_test_publications' THEN 'test' ELSE 'production' END) THEN
    RAISE EXCEPTION 'Publication type does not match revision period';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER production_publication_type BEFORE INSERT ON public.as_revision_publications
  FOR EACH ROW EXECUTE FUNCTION public.guard_as_publication_type();
CREATE TRIGGER test_publication_type BEFORE INSERT ON public.as_revision_test_publications
  FOR EACH ROW EXECUTE FUNCTION public.guard_as_publication_type();
CREATE TRIGGER test_publications_immutable BEFORE UPDATE OR DELETE ON public.as_revision_test_publications
  FOR EACH ROW EXECUTE FUNCTION public.as_revision_immutable_history();

CREATE OR REPLACE FUNCTION public.as_revision_task_write_allowed(target_task_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT EXISTS(SELECT 1 FROM public.as_revision_write_guards guard
    JOIN public.as_revision_items item ON item.request_id=guard.request_id
    JOIN public.as_revision_requests request ON request.id=item.request_id
    WHERE request.period_type='production' AND item.source_task_id=target_task_id
      AND guard.transaction_id=txid_current() AND guard.actor_id=auth.uid());
$$;

-- Test manager assignments are explicit rows in the existing table, never a bypass.
CREATE FUNCTION public.seed_test_assessment_managers() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF NEW.period_type='test' THEN
    INSERT INTO public.manager_evaluation_assignments(period_id,employee_id,evaluator_id,assigned_by,notes)
      SELECT NEW.id,employee.display_name,manager.id,auth.uid(),'Automatic same-team TEST assignment'
      FROM public.profiles employee JOIN public.profiles manager ON manager.team_id=employee.team_id
      WHERE employee.role='user' AND manager.role='manager' AND employee.id<>manager.id
        AND nullif(btrim(employee.display_name),'') IS NOT NULL
        AND coalesce((to_jsonb(employee)->>'is_active')::boolean,true)
        AND coalesce((to_jsonb(manager)->>'is_active')::boolean,true)
      ON CONFLICT(period_id,employee_id,evaluator_id) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER seed_test_assessment_managers AFTER INSERT OR UPDATE OF status ON public.assessment_periods
  FOR EACH ROW EXECUTE FUNCTION public.seed_test_assessment_managers();
CREATE OR REPLACE FUNCTION public.is_assigned_manager(target_period_id uuid,target_employee_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT public.is_manager() AND EXISTS(SELECT 1 FROM public.manager_evaluation_assignments a
    JOIN public.assessment_periods p ON p.id=a.period_id
    WHERE a.period_id=target_period_id AND a.employee_id=target_employee_id AND a.evaluator_id=auth.uid() AND a.active
      AND (p.period_type='production' OR public.is_same_team_employee(target_employee_id)));
$$;

CREATE FUNCTION public.test_round_assessment_tables() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$ SELECT ARRAY[
  'assessment_ai_summaries','peer_review_results','peer_review_summaries','peer_review_imports',
  'task_self_evaluations','attribute_self_evaluations','self_evaluation_submissions',
  'task_manager_evaluations','attribute_manager_evaluations','manager_evaluation_submissions',
  'assessment_task_snapshots','manager_evaluation_assignments','peer_feedback_assignments','peer_feedback_period_settings']; $$;
CREATE FUNCTION public.guard_assessment_period_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE p public.assessment_periods%ROWTYPE; actor public.profiles%ROWTYPE; employee public.profiles%ROWTYPE;
  linked_period uuid;
BEGIN
  linked_period:=CASE WHEN TG_OP='DELETE' THEN OLD.period_id ELSE NEW.period_id END;
  SELECT * INTO p FROM public.assessment_periods WHERE id=linked_period FOR SHARE;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF TG_OP='UPDATE' AND NEW.period_id IS DISTINCT FROM OLD.period_id THEN RAISE EXCEPTION 'Assessment period ID is immutable'; END IF;
  IF p.id IS NULL THEN RAISE EXCEPTION 'Assessment period not found'; END IF;
  IF TG_TABLE_NAME='peer_review_results' THEN
    IF NOT EXISTS(SELECT 1 FROM public.peer_review_imports WHERE id=NEW.import_id AND period_id=NEW.period_id) THEN
      RAISE EXCEPTION 'Peer import must belong to the same period';
    END IF;
  END IF;
  IF p.period_type='test' THEN
    IF TG_TABLE_NAME IN ('peer_feedback_assignments','peer_feedback_period_settings') THEN
      RAISE EXCEPTION 'External peer form assignments are production only; use test peer result import';
    END IF;
    IF TG_TABLE_NAME IN ('assessment_task_snapshots','task_self_evaluations','task_manager_evaluations') THEN
      IF NOT EXISTS(SELECT 1 FROM public.tasks WHERE id=NEW.task_id AND assignee=NEW.employee_id) THEN
        RAISE EXCEPTION 'Test evaluation task must belong to the employee';
      END IF;
    END IF;
    IF TG_TABLE_NAME='assessment_ai_summaries' THEN
      IF EXISTS(SELECT 1 FROM unnest(NEW.source_snapshot_ids) snapshot_id WHERE NOT EXISTS(
        SELECT 1 FROM public.assessment_task_snapshots s WHERE s.id=snapshot_id AND s.period_id=NEW.period_id AND s.employee_id=NEW.employee_id)) THEN
        RAISE EXCEPTION 'AI snapshot sources must belong to the same test period and employee';
      END IF;
    END IF;
  END IF;
  IF p.period_type='test' AND TG_TABLE_NAME='manager_evaluation_assignments' THEN
    SELECT * INTO actor FROM public.profiles WHERE id=NEW.evaluator_id;
    SELECT * INTO employee FROM public.profiles WHERE display_name=NEW.employee_id;
    IF actor.role='manager' AND (actor.team_id IS NULL OR actor.team_id IS DISTINCT FROM employee.team_id OR employee.role IS DISTINCT FROM 'user') THEN
      RAISE EXCEPTION 'Test manager assignments must remain within the employee team';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DO $$ DECLARE tab text; BEGIN
  FOREACH tab IN ARRAY public.test_round_assessment_tables() LOOP
    EXECUTE format('CREATE TRIGGER test_round_period_link BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_assessment_period_link()',tab);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.as_revision_save_period(target_period_id uuid, configuration jsonb, expected_revision integer DEFAULT 0)
RETURNS public.as_revision_periods LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE actor public.profiles%ROWTYPE; stored public.as_revision_periods%ROWTYPE;
  teams uuid[]; employees uuid[];
BEGIN
  actor := public.as_revision_actor();
  IF actor.role <> 'admin' THEN RAISE EXCEPTION 'Only admins manage revision periods' USING ERRCODE = '42501'; END IF;
  teams := ARRAY(SELECT DISTINCT value::uuid FROM jsonb_array_elements_text(coalesce(configuration->'eligible_team_ids','[]')) ORDER BY 1);
  employees := ARRAY(SELECT DISTINCT value::uuid FROM jsonb_array_elements_text(coalesce(configuration->'eligible_profile_ids','[]')) ORDER BY 1);
  IF EXISTS (SELECT 1 FROM unnest(teams) AS chosen(team_id) WHERE NOT EXISTS (SELECT 1 FROM public.teams t WHERE t.id = chosen.team_id))
    OR EXISTS (SELECT 1 FROM unnest(employees) AS chosen(profile_id) WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = chosen.profile_id AND p.role = 'user')) THEN
    RAISE EXCEPTION 'Select existing teams and user profiles';
  END IF;
  IF target_period_id IS NULL THEN
    INSERT INTO public.as_revision_periods(title,year,cycle,starts_at,ends_at,eligible_team_ids,eligible_profile_ids,created_by,period_type)
    VALUES (btrim(configuration->>'title'),(configuration->>'year')::integer,btrim(configuration->>'cycle'),
      (configuration->>'starts_at')::timestamptz,(configuration->>'ends_at')::timestamptz,teams,employees,actor.id,coalesce(configuration->>'period_type','production')) RETURNING * INTO stored;
  ELSE
    SELECT * INTO stored FROM public.as_revision_periods WHERE id = target_period_id FOR UPDATE;
    IF stored.id IS NULL OR stored.revision IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION 'Period changed; reload before saving' USING ERRCODE = '40001'; END IF;
    IF EXISTS (SELECT 1 FROM public.as_revision_requests WHERE period_id = stored.id)
      AND (teams IS DISTINCT FROM stored.eligible_team_ids OR employees IS DISTINCT FROM stored.eligible_profile_ids) THEN
      RAISE EXCEPTION 'Eligibility is immutable after baseline capture; create a new period';
    END IF;
    IF configuration ? 'period_type' AND configuration->>'period_type' IS DISTINCT FROM stored.period_type THEN RAISE EXCEPTION 'Period type is immutable'; END IF;
    UPDATE public.as_revision_periods SET title=btrim(configuration->>'title'),year=(configuration->>'year')::integer,
      cycle=btrim(configuration->>'cycle'),starts_at=(configuration->>'starts_at')::timestamptz,ends_at=(configuration->>'ends_at')::timestamptz,
      eligible_team_ids=teams,eligible_profile_ids=employees,revision=revision+1,updated_at=now()
    WHERE id=stored.id RETURNING * INTO stored;
  END IF;
  RETURN stored;
END $$;

CREATE OR REPLACE FUNCTION public.as_revision_set_period_status(target_period_id uuid,new_status text,expected_revision integer)
RETURNS public.as_revision_periods LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE actor public.profiles%ROWTYPE; period public.as_revision_periods%ROWTYPE;
  employee public.profiles%ROWTYPE; new_request_id uuid; baseline jsonb; employee_count integer := 0;
BEGIN
  actor := public.as_revision_actor();
  IF actor.role <> 'admin' THEN RAISE EXCEPTION 'Only admins manage revision periods' USING ERRCODE = '42501'; END IF;
  IF new_status IS NULL OR new_status NOT IN ('open','closed') THEN RAISE EXCEPTION 'Invalid revision period status'; END IF;
  PERFORM pg_advisory_xact_lock(2200261022);
  SELECT * INTO period FROM public.as_revision_periods WHERE id=target_period_id FOR UPDATE;
  IF period.id IS NULL OR period.revision IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION 'Period changed; reload' USING ERRCODE = '40001'; END IF;
  IF new_status='open' AND NOT EXISTS (SELECT 1 FROM public.as_revision_requests WHERE period_id=period.id) THEN
    LOCK TABLE public.tasks IN EXCLUSIVE MODE;
    FOR employee IN SELECT p.* FROM public.profiles p WHERE p.role='user'
      -- Read the optional legacy column without requiring a profiles schema change.
      AND coalesce((to_jsonb(p)->>'is_active')::boolean,true)
      AND (period.period_type='test' OR p.id=ANY(period.eligible_profile_ids) OR p.team_id=ANY(period.eligible_team_ids))
      AND (period.period_type<>'test' OR EXISTS(SELECT 1 FROM public.tasks WHERE assignee=p.display_name AND as_archived_at IS NULL AND coalesce(task_source,'as_original')='as_original')) ORDER BY p.id LOOP
      employee_count := employee_count+1;
      IF nullif(btrim(employee.display_name),'') IS NULL OR (SELECT count(*) FROM public.profiles WHERE display_name=employee.display_name) <> 1 THEN
        RAISE EXCEPTION 'Employee display_name must be present and unique: %',employee.id;
      END IF;
      IF period.period_type='production' AND EXISTS (SELECT 1 FROM public.as_revision_requests WHERE employee_profile_id=employee.id AND period_type='production' AND status NOT IN ('published','cancelled')) THEN
        RAISE EXCEPTION 'Employee % already has an unfinished AS revision',employee.display_name;
      END IF;
      IF EXISTS (SELECT 1 FROM public.tasks WHERE assignee=employee.display_name AND as_archived_at IS NULL
        AND task_source='admin_added' AND counts_toward_assessment IS DISTINCT FROM false AND weight>0) THEN
        RAISE EXCEPTION 'Resolve scoreable admin-added tasks for % before opening this period',employee.display_name;
      END IF;
      IF EXISTS(SELECT 1 FROM public.tasks child JOIN public.tasks parent ON parent.id=child.parent_id
        WHERE parent.assignee=employee.display_name AND parent.as_archived_at IS NULL AND child.as_archived_at IS NULL
          AND child.assignee IS DISTINCT FROM employee.display_name) THEN
        RAISE EXCEPTION 'Resolve cross-owner task children for % before capturing a baseline',employee.display_name;
      END IF;
      IF EXISTS (SELECT 1 FROM public.tasks WHERE assignee=employee.display_name AND as_archived_at IS NULL AND task_source='user_added'
        AND (weight IS DISTINCT FROM 0::numeric OR counts_toward_assessment IS DISTINCT FROM false OR include_in_ai_summary IS DISTINCT FROM true)) THEN
        RAISE EXCEPTION 'Resolve unsafe legacy added-task flags for % before opening this period',employee.display_name;
      END IF;
      SELECT coalesce(jsonb_agg(to_jsonb(t)-'as_business_history' ORDER BY t.id),'[]') INTO baseline FROM public.tasks t
        WHERE assignee=employee.display_name AND as_archived_at IS NULL AND coalesce(task_source,'as_original') IN ('as_original','user_added');
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(baseline) WHERE coalesce(value->>'task_source','as_original')='as_original') THEN
        RAISE EXCEPTION 'Employee % has no original AS jobs; configure eligibility before opening',employee.display_name;
      END IF;
      INSERT INTO public.as_revision_requests(period_id,employee_profile_id,employee_id,team_id,baseline)
        VALUES(period.id,employee.id,employee.display_name,employee.team_id,baseline) RETURNING id INTO new_request_id;
      INSERT INTO public.as_revision_items(request_id,source_task_id,parent_task_id,kind,action,original_business,business)
        SELECT new_request_id,(value->>'id')::uuid,(value->>'parent_id')::uuid,
          CASE WHEN value->>'task_source'='user_added' THEN 'user_added' ELSE 'original' END,
          CASE WHEN value->>'task_source'='user_added' THEN 'exclude' ELSE 'original' END,
          public.as_revision_business(value),public.as_revision_business(value) FROM jsonb_array_elements(baseline);
      PERFORM public.as_revision_validate_hierarchy((SELECT jsonb_agg(to_jsonb(i)) FROM public.as_revision_items i WHERE i.request_id=new_request_id));
    END LOOP;
    IF employee_count=0 THEN RAISE EXCEPTION 'No active eligible employees. Select at least one active user profile or team'; END IF;
  END IF;
  UPDATE public.as_revision_periods SET status=new_status,revision=revision+1,updated_at=now() WHERE id=period.id RETURNING * INTO period;
  RETURN period;
END $$;

CREATE OR REPLACE FUNCTION public.as_revision_publish_production_internal(target_request_id uuid,expected_version integer)
RETURNS public.as_revision_requests LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE request public.as_revision_requests%ROWTYPE;employee public.profiles%ROWTYPE;period public.as_revision_periods%ROWTYPE;
  item public.as_revision_items%ROWTYPE;stored public.tasks%ROWTYPE;candidate public.tasks%ROWTYPE;rows jsonb;
  source_rows jsonb;baseline_row jsonb;expected_ids uuid[];current_ids uuid[];previous_rows jsonb;published_rows jsonb;
  version_id uuid;published_time timestamptz:=clock_timestamp();version_label text;balance_parent_id uuid;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.as_revision_requests WHERE id=target_request_id AND period_type='production') THEN RAISE EXCEPTION 'Production publisher rejects test requests'; END IF;
  IF NOT public.as_revision_can_review(target_request_id) THEN RAISE EXCEPTION 'Publication requires an authorized non-self reviewer' USING ERRCODE='42501'; END IF;
  SELECT * INTO request FROM public.as_revision_requests WHERE id=target_request_id FOR UPDATE;
  IF request.current_version IS DISTINCT FROM expected_version THEN RAISE EXCEPTION 'Submitted version changed; reload' USING ERRCODE='40001'; END IF;
  IF request.status='published' THEN RETURN request; END IF;
  SELECT jsonb_agg(to_jsonb(i) ORDER BY source_task_id) INTO rows FROM public.as_revision_items i WHERE request_id=request.id;
  IF request.status NOT IN ('submitted','approved') OR EXISTS(SELECT 1 FROM public.as_revision_items i WHERE request_id=request.id
    AND (kind='original' OR public.as_revision_effective_action(source_task_id,rows)<>'exclude') AND review_status<>'approved') THEN
    RAISE EXCEPTION 'Every required AS job, removal and carried item must be approved before publication'; END IF;
  PERFORM public.as_revision_validate_items(request.id);
  LOCK TABLE public.tasks IN EXCLUSIVE MODE;
  PERFORM 1 FROM public.profiles WHERE id IN(request.employee_profile_id,auth.uid()) ORDER BY id FOR SHARE;
  IF NOT public.as_revision_can_review(target_request_id) THEN RAISE EXCEPTION 'Reviewer permissions changed; reload' USING ERRCODE='42501'; END IF;
  SELECT * INTO employee FROM public.profiles WHERE id=request.employee_profile_id;
  IF employee.display_name IS DISTINCT FROM request.employee_id OR employee.team_id IS DISTINCT FROM request.team_id OR employee.role IS DISTINCT FROM 'user' THEN
    RAISE EXCEPTION 'Employee identity/team changed. Ask admin to cancel and initialize a fresh baseline'; END IF;
  SELECT jsonb_agg(source_snapshot ORDER BY source_task_id),array_agg(source_task_id ORDER BY source_task_id) INTO source_rows,expected_ids
    FROM public.as_revision_items WHERE request_id=request.id AND NOT is_new;
  SELECT array_agg(id ORDER BY id) INTO current_ids FROM public.tasks WHERE assignee=request.employee_id AND as_archived_at IS NULL
    AND coalesce(task_source,'as_original') IN('as_original','user_added');
  IF expected_ids IS DISTINCT FROM current_ids THEN RAISE EXCEPTION 'Live task membership changed (new/missing/archived tasks). Refresh added tasks, or ask admin to initialize a fresh baseline'; END IF;
  IF EXISTS(SELECT 1 FROM public.tasks WHERE assignee=request.employee_id AND as_archived_at IS NULL
    AND task_source='admin_added' AND counts_toward_assessment IS DISTINCT FROM false AND weight>0) THEN
    RAISE EXCEPTION 'Live scoreable admin-added tasks changed. Ask admin to resolve and initialize a fresh baseline'; END IF;
  IF EXISTS(SELECT 1 FROM public.tasks WHERE parent_id=ANY(expected_ids) AND as_archived_at IS NULL AND NOT(id=ANY(expected_ids))) THEN
    RAISE EXCEPTION 'Live task hierarchy gained an outside-baseline child. Ask admin to initialize a fresh baseline'; END IF;
  FOR baseline_row IN SELECT value FROM jsonb_array_elements(source_rows) LOOP
    SELECT * INTO stored FROM public.tasks WHERE id=(baseline_row->>'id')::uuid;
    IF stored.id IS NULL OR public.as_revision_task_fingerprint(to_jsonb(stored)) IS DISTINCT FROM public.as_revision_task_fingerprint(baseline_row) THEN
      RAISE EXCEPTION 'Live AS business/ownership/hierarchy conflict for task %. Ask admin to resolve or initialize a fresh baseline',baseline_row->>'name'; END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM public.as_revision_items i JOIN public.tasks t ON t.id=i.source_task_id
    WHERE i.request_id=request.id AND i.is_new AND public.as_revision_effective_action(i.source_task_id,rows)<>'exclude') THEN RAISE EXCEPTION 'A planned new task ID is already in use; publication cancelled'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(t)-'as_business_history' ORDER BY id),'[]') INTO previous_rows FROM public.tasks t WHERE id=ANY(expected_ids);
  SELECT id INTO version_id FROM public.as_revision_versions WHERE request_id=request.id AND version_no=request.current_version;
  IF version_id IS NULL THEN RAISE EXCEPTION 'Immutable submitted version is missing'; END IF;
  SELECT * INTO period FROM public.as_revision_periods WHERE id=request.period_id;
  INSERT INTO public.as_revision_write_guards(request_id,transaction_id,actor_id) VALUES(request.id,txid_current(),auth.uid());
  FOR item IN SELECT * FROM public.as_revision_items WHERE request_id=request.id ORDER BY is_new,source_task_id LOOP
    -- Local effective action only: never rewrite the employee's saved descendant choices.
    item.action:=public.as_revision_effective_action(item.source_task_id,rows);
    IF item.is_new THEN
      IF item.action='exclude' THEN CONTINUE; END IF;
      candidate:=jsonb_populate_record(NULL::public.tasks,item.business);
      INSERT INTO public.tasks(id,name,description,work_type,output,frequency_count,frequency_unit,quantity_unit,expected_quality,service_recipients,time_per_occurrence_minutes,
        start_date,end_date,priority,is_recurring,recurring_type,recurring_interval,recurring_unit,dependencies,
        assignee,team_id,parent_id,status,progress,weight,task_source,counts_toward_assessment,include_in_ai_summary,
        user_added_weight,user_added_weight_is_manual,as_revision_request_id,as_business_history)
      VALUES(item.source_task_id,candidate.name,candidate.description,candidate.work_type,candidate.output,candidate.frequency_count,
        candidate.frequency_unit,candidate.quantity_unit,candidate.expected_quality,candidate.service_recipients,candidate.time_per_occurrence_minutes,candidate.start_date,candidate.end_date,candidate.priority,
        candidate.is_recurring,candidate.recurring_type,candidate.recurring_interval,candidate.recurring_unit,candidate.dependencies,
        request.employee_id,employee.team_id,item.parent_task_id,'To Do',0,CASE WHEN item.action='promote' THEN candidate.weight ELSE 0 END,
        CASE WHEN item.action='promote' THEN 'as_original' ELSE 'user_added' END,item.action='promote',true,0,false,request.id,
        jsonb_build_array(jsonb_build_object('replaced_at',published_time,'configuration',NULL)));
      UPDATE public.as_revision_items SET existing_task_id=item.source_task_id WHERE id=item.id;
      CONTINUE;
    END IF;
    SELECT * INTO stored FROM public.tasks WHERE id=item.source_task_id;
    candidate:=jsonb_populate_record(stored,item.business);
    UPDATE public.tasks SET
      name=CASE WHEN item.action='exclude' THEN stored.name ELSE candidate.name END,
      description=CASE WHEN item.action='exclude' THEN stored.description ELSE candidate.description END,
      work_type=CASE WHEN item.action='exclude' THEN stored.work_type ELSE candidate.work_type END,
      output=CASE WHEN item.action='exclude' THEN stored.output ELSE candidate.output END,
      frequency_count=CASE WHEN item.action='exclude' THEN stored.frequency_count ELSE candidate.frequency_count END,
      frequency_unit=CASE WHEN item.action='exclude' THEN stored.frequency_unit ELSE candidate.frequency_unit END,
      quantity_unit=CASE WHEN item.action='exclude' THEN stored.quantity_unit ELSE candidate.quantity_unit END,
      expected_quality=CASE WHEN item.action='exclude' THEN stored.expected_quality ELSE candidate.expected_quality END,
      service_recipients=CASE WHEN item.action='exclude' THEN stored.service_recipients ELSE candidate.service_recipients END,
      time_per_occurrence_minutes=stored.time_per_occurrence_minutes,
      start_date=CASE WHEN item.action='exclude' THEN stored.start_date ELSE candidate.start_date END,
      end_date=CASE WHEN item.action='exclude' THEN stored.end_date ELSE candidate.end_date END,
      priority=CASE WHEN item.action='exclude' THEN stored.priority ELSE candidate.priority END,
      is_recurring=CASE WHEN item.action='exclude' THEN stored.is_recurring ELSE candidate.is_recurring END,
      recurring_type=CASE WHEN item.action='exclude' THEN stored.recurring_type ELSE candidate.recurring_type END,
      recurring_interval=CASE WHEN item.action='exclude' THEN stored.recurring_interval ELSE candidate.recurring_interval END,
      recurring_unit=CASE WHEN item.action='exclude' THEN stored.recurring_unit ELSE candidate.recurring_unit END,
      dependencies=CASE WHEN item.action='exclude' THEN stored.dependencies ELSE candidate.dependencies END,
      weight=CASE WHEN item.action IN('original','promote') THEN candidate.weight ELSE stored.weight END,
      task_source=CASE WHEN item.action IN('original','promote') THEN 'as_original' ELSE stored.task_source END,
      counts_toward_assessment=CASE WHEN item.action IN('original','promote') THEN true ELSE stored.counts_toward_assessment END,
      include_in_ai_summary=CASE WHEN item.kind='user_added' AND item.action<>'exclude' THEN true ELSE stored.include_in_ai_summary END,
      as_archived_at=CASE WHEN item.action='exclude' THEN published_time ELSE NULL END,as_revision_request_id=request.id,
      as_business_history=stored.as_business_history||jsonb_build_array(jsonb_build_object('replaced_at',published_time,'configuration',public.as_revision_task_fingerprint(to_jsonb(stored))))
    WHERE id=item.source_task_id;
  END LOOP;
  FOR balance_parent_id IN SELECT DISTINCT parent_task_id FROM public.as_revision_items WHERE request_id=request.id AND kind='user_added' AND parent_task_id IS NOT NULL LOOP
    PERFORM public.rebalance_user_added_weights_internal(balance_parent_id,false);
  END LOOP;
  DELETE FROM public.as_revision_write_guards WHERE request_id=request.id;
  SELECT jsonb_agg(to_jsonb(t)-'as_business_history' ORDER BY id) INTO published_rows FROM public.tasks t WHERE id IN(
    SELECT source_task_id FROM public.as_revision_items WHERE request_id=request.id AND NOT(is_new AND public.as_revision_effective_action(source_task_id,rows)='exclude'));
  version_label:=period.year||'-'||period.cycle||'-'||left(request.id::text,8)||'-v'||request.current_version;
  INSERT INTO public.as_revision_publications(request_id,version_id,effective_version,previous_tasks,published_tasks,published_by,published_at)
    VALUES(request.id,version_id,version_label,previous_rows,published_rows,auth.uid(),published_time);
  UPDATE public.as_revision_requests SET status='published',published_at=published_time,published_by=auth.uid(),updated_at=now() WHERE id=request.id RETURNING * INTO request;
  INSERT INTO public.as_revision_reviews(request_id,version_id,action,comment,reviewer_id) VALUES(request.id,version_id,'publish',version_label,auth.uid());
  RETURN request;
END $$;

CREATE OR REPLACE FUNCTION public.as_revision_publish_test_internal(target_request_id uuid,expected_version integer)
RETURNS public.as_revision_requests LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE request public.as_revision_requests%ROWTYPE;employee public.profiles%ROWTYPE;period public.as_revision_periods%ROWTYPE;
  item public.as_revision_items%ROWTYPE;stored public.tasks%ROWTYPE;candidate public.tasks%ROWTYPE;rows jsonb;
  source_rows jsonb;baseline_row jsonb;expected_ids uuid[];current_ids uuid[];previous_rows jsonb;published_rows jsonb;
  version_id uuid;published_time timestamptz:=clock_timestamp();version_label text;balance_parent_id uuid;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.as_revision_requests WHERE id=target_request_id AND period_type='test') THEN RAISE EXCEPTION 'Test publisher accepts only test requests'; END IF;
  IF NOT public.as_revision_can_review(target_request_id) THEN RAISE EXCEPTION 'Publication requires an authorized non-self reviewer' USING ERRCODE='42501'; END IF;
  SELECT * INTO request FROM public.as_revision_requests WHERE id=target_request_id FOR UPDATE;
  IF request.current_version IS DISTINCT FROM expected_version THEN RAISE EXCEPTION 'Submitted version changed; reload' USING ERRCODE='40001'; END IF;
  IF request.status='published_test' THEN RETURN request; END IF;
  SELECT jsonb_agg(to_jsonb(i) ORDER BY source_task_id) INTO rows FROM public.as_revision_items i WHERE request_id=request.id;
  IF request.status NOT IN ('submitted','approved') OR EXISTS(SELECT 1 FROM public.as_revision_items i WHERE request_id=request.id
    AND (kind='original' OR public.as_revision_effective_action(source_task_id,rows)<>'exclude') AND review_status<>'approved') THEN
    RAISE EXCEPTION 'Every required AS job, removal and carried item must be approved before publication'; END IF;
  PERFORM public.as_revision_validate_items(request.id);
  LOCK TABLE public.tasks IN EXCLUSIVE MODE;
  PERFORM 1 FROM public.profiles WHERE id IN(request.employee_profile_id,auth.uid()) ORDER BY id FOR SHARE;
  IF NOT public.as_revision_can_review(target_request_id) THEN RAISE EXCEPTION 'Reviewer permissions changed; reload' USING ERRCODE='42501'; END IF;
  SELECT * INTO employee FROM public.profiles WHERE id=request.employee_profile_id;
  IF employee.display_name IS DISTINCT FROM request.employee_id OR employee.team_id IS DISTINCT FROM request.team_id OR employee.role IS DISTINCT FROM 'user' THEN
    RAISE EXCEPTION 'Employee identity/team changed. Ask admin to cancel and initialize a fresh baseline'; END IF;
  SELECT jsonb_agg(source_snapshot ORDER BY source_task_id),array_agg(source_task_id ORDER BY source_task_id) INTO source_rows,expected_ids
    FROM public.as_revision_items WHERE request_id=request.id AND NOT is_new;
  SELECT array_agg(id ORDER BY id) INTO current_ids FROM public.tasks WHERE assignee=request.employee_id AND as_archived_at IS NULL
    AND coalesce(task_source,'as_original') IN('as_original','user_added');
  IF expected_ids IS DISTINCT FROM current_ids THEN RAISE EXCEPTION 'Live task membership changed (new/missing/archived tasks). Refresh added tasks, or ask admin to initialize a fresh baseline'; END IF;
  IF EXISTS(SELECT 1 FROM public.tasks WHERE assignee=request.employee_id AND as_archived_at IS NULL
    AND task_source='admin_added' AND counts_toward_assessment IS DISTINCT FROM false AND weight>0) THEN
    RAISE EXCEPTION 'Live scoreable admin-added tasks changed. Ask admin to resolve and initialize a fresh baseline'; END IF;
  IF EXISTS(SELECT 1 FROM public.tasks WHERE parent_id=ANY(expected_ids) AND as_archived_at IS NULL AND NOT(id=ANY(expected_ids))) THEN
    RAISE EXCEPTION 'Live task hierarchy gained an outside-baseline child. Ask admin to initialize a fresh baseline'; END IF;
  FOR baseline_row IN SELECT value FROM jsonb_array_elements(source_rows) LOOP
    SELECT * INTO stored FROM public.tasks WHERE id=(baseline_row->>'id')::uuid;
    IF stored.id IS NULL OR public.as_revision_task_fingerprint(to_jsonb(stored)) IS DISTINCT FROM public.as_revision_task_fingerprint(baseline_row) THEN
      RAISE EXCEPTION 'Live AS business/ownership/hierarchy conflict for task %. Ask admin to resolve or initialize a fresh baseline',baseline_row->>'name'; END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM public.as_revision_items i JOIN public.tasks t ON t.id=i.source_task_id
    WHERE i.request_id=request.id AND i.is_new AND public.as_revision_effective_action(i.source_task_id,rows)<>'exclude') THEN RAISE EXCEPTION 'A planned new task ID is already in use; publication cancelled'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(t)-'as_business_history' ORDER BY id),'[]') INTO previous_rows FROM public.tasks t WHERE id=ANY(expected_ids);
  SELECT id INTO version_id FROM public.as_revision_versions WHERE request_id=request.id AND version_no=request.current_version;
  IF version_id IS NULL THEN RAISE EXCEPTION 'Immutable submitted version is missing'; END IF;
  SELECT * INTO period FROM public.as_revision_periods WHERE id=request.period_id;
  published_rows:='[]'::jsonb;
  FOR item IN SELECT * FROM public.as_revision_items WHERE request_id=request.id ORDER BY source_task_id LOOP
    item.action:=public.as_revision_effective_action(item.source_task_id,rows);
    IF item.is_new AND item.action='exclude' THEN CONTINUE; END IF;
    IF item.is_new THEN
      candidate:=jsonb_populate_record(NULL::public.tasks,item.business);
      candidate.id:=item.source_task_id;candidate.assignee:=request.employee_id;candidate.team_id:=employee.team_id;
      candidate.parent_id:=item.parent_task_id;candidate.status:='To Do';candidate.progress:=0;
      candidate.weight:=CASE WHEN item.action='promote' THEN candidate.weight ELSE 0 END;
      candidate.task_source:=CASE WHEN item.action='promote' THEN 'as_original' ELSE 'user_added' END;
      candidate.counts_toward_assessment:=item.action='promote';candidate.include_in_ai_summary:=true;
      candidate.user_added_weight:=0;candidate.user_added_weight_is_manual:=false;
    ELSE
      SELECT * INTO stored FROM public.tasks WHERE id=item.source_task_id;
      candidate:=CASE WHEN item.action='exclude' THEN stored ELSE jsonb_populate_record(stored,item.business) END;
      candidate.time_per_occurrence_minutes:=stored.time_per_occurrence_minutes;
      IF item.action IN ('original','promote') THEN candidate.task_source:='as_original';candidate.counts_toward_assessment:=true; END IF;
      candidate.as_archived_at:=CASE WHEN item.action='exclude' THEN published_time ELSE NULL END;
    END IF;
    published_rows:=published_rows||jsonb_build_array(to_jsonb(candidate)-'as_business_history');
  END LOOP;
  version_label:='TEST-'||period.year||'-'||period.cycle||'-'||left(request.id::text,8)||'-v'||request.current_version;
  INSERT INTO public.as_revision_test_publications(request_id,version_id,effective_version,previous_tasks,published_tasks,published_by,published_at)
    VALUES(request.id,version_id,version_label,previous_rows,published_rows,auth.uid(),published_time);
  UPDATE public.as_revision_requests SET status='published_test',published_at=published_time,published_by=auth.uid(),updated_at=now() WHERE id=request.id RETURNING * INTO request;
  INSERT INTO public.as_revision_reviews(request_id,version_id,action,comment,reviewer_id) VALUES(request.id,version_id,'publish','TEST simulation: '||version_label,auth.uid());
  RETURN request;
END $$;

CREATE OR REPLACE FUNCTION public.as_revision_publish_internal(target_request_id uuid,expected_version integer)
RETURNS public.as_revision_requests LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM public.as_revision_requests WHERE id=target_request_id AND period_type='test') THEN
    RETURN public.as_revision_publish_test_internal(target_request_id,expected_version);
  END IF;
  RETURN public.as_revision_publish_production_internal(target_request_id,expected_version);
END $$;
REVOKE ALL ON FUNCTION public.as_revision_publish_test_internal(uuid,integer),public.as_revision_publish_production_internal(uuid,integer) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.as_revision_workspace(target_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE request public.as_revision_requests%ROWTYPE;
BEGIN
  IF NOT public.as_revision_can_access(target_request_id) THEN RAISE EXCEPTION 'AS revision access denied' USING ERRCODE='42501'; END IF;
  SELECT * INTO request FROM public.as_revision_requests WHERE id=target_request_id;
  RETURN jsonb_build_object('request',to_jsonb(request),'can_edit',public.as_revision_can_edit(request.id),'can_review',public.as_revision_can_review(request.id),
    'period',(SELECT to_jsonb(p) FROM public.as_revision_periods p WHERE id=request.period_id),
    'items',(SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.source_task_id),'[]') FROM public.as_revision_items i WHERE request_id=request.id),
    'versions',(SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY version_no DESC),'[]') FROM public.as_revision_versions v WHERE request_id=request.id),
    'reviews',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY created_at),'[]') FROM public.as_revision_reviews r WHERE request_id=request.id),
    'publication',coalesce((SELECT to_jsonb(p) FROM public.as_revision_publications p WHERE request_id=request.id),
      (SELECT to_jsonb(p) FROM public.as_revision_test_publications p WHERE request_id=request.id)),
    'available_user_added_tasks',(SELECT coalesce(jsonb_agg(public.as_revision_business(to_jsonb(t))||jsonb_build_object('id',t.id,'parent_id',t.parent_id) ORDER BY t.id),'[]')
      FROM public.tasks t WHERE t.assignee=request.employee_id AND t.task_source='user_added' AND t.as_archived_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM public.as_revision_items WHERE request_id=request.id AND source_task_id=t.id)
        AND EXISTS(SELECT 1 FROM public.as_revision_items WHERE request_id=request.id AND kind='original' AND source_task_id=t.parent_id AND NOT is_new)));
END $$;

CREATE OR REPLACE FUNCTION public.as_revision_review(target_request_id uuid,target_item_id uuid,review_action text,review_comment text,expected_version integer)
RETURNS public.as_revision_requests LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE request public.as_revision_requests%ROWTYPE;item public.as_revision_items%ROWTYPE;version_id uuid;rows jsonb;
BEGIN
  IF NOT public.as_revision_can_review(target_request_id) THEN RAISE EXCEPTION 'Only an authorized non-self reviewer may review this employee' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(2200261022);
  SELECT * INTO request FROM public.as_revision_requests WHERE id=target_request_id FOR UPDATE;
  IF expected_version IS DISTINCT FROM request.current_version THEN RAISE EXCEPTION 'Submitted version changed; reload' USING ERRCODE='40001'; END IF;
  IF review_action IS NULL OR review_action NOT IN ('comment','return','approve') OR request.current_version=0 THEN RAISE EXCEPTION 'Review a submitted version'; END IF;
  SELECT jsonb_agg(to_jsonb(i) ORDER BY source_task_id) INTO rows FROM public.as_revision_items i WHERE request_id=request.id;
  SELECT id INTO version_id FROM public.as_revision_versions WHERE request_id=request.id AND version_no=request.current_version;
  IF target_item_id IS NOT NULL THEN
    SELECT * INTO item FROM public.as_revision_items WHERE id=target_item_id AND request_id=request.id;
    IF item.id IS NULL THEN RAISE EXCEPTION 'Item does not belong to this revision' USING ERRCODE='42501'; END IF;
  END IF;
  IF review_action='comment' THEN
    IF nullif(btrim(review_comment),'') IS NULL THEN RAISE EXCEPTION 'A comment is required'; END IF;
  ELSE
    IF request.status IN ('published','published_test') AND review_action='approve' AND item.review_status='approved' THEN RETURN request; END IF;
    IF request.status<>'submitted' THEN RAISE EXCEPTION 'Only submitted revisions can be approved or returned'; END IF;
    IF review_action='return' THEN
      IF nullif(btrim(review_comment),'') IS NULL THEN RAISE EXCEPTION 'A return reason is required'; END IF;
      UPDATE public.as_revision_items SET review_status='returned',approved_by=NULL,approved_at=NULL
        WHERE request_id=request.id AND (target_item_id IS NULL OR id=target_item_id);
      UPDATE public.as_revision_requests SET status='returned',draft_revision=draft_revision+1,updated_at=now() WHERE id=request.id RETURNING * INTO request;
    ELSE
      IF item.id IS NULL OR (item.kind<>'original' AND public.as_revision_effective_action(item.source_task_id,rows)<>'promote') THEN
        RAISE EXCEPTION 'Approve an official AS job or removal; kept activities are reviewed with their parent'; END IF;
      IF item.review_status='approved' THEN RETURN request; END IF;
      UPDATE public.as_revision_items SET review_status='approved',approved_by=auth.uid(),approved_at=now()
        WHERE request_id=request.id AND (id=item.id OR (action='keep' AND parent_task_id=item.source_task_id));
    END IF;
  END IF;
  INSERT INTO public.as_revision_reviews(request_id,version_id,item_id,action,comment,reviewer_id)
    VALUES(request.id,version_id,target_item_id,review_action,nullif(btrim(review_comment),''),auth.uid());
  IF review_action='approve' AND NOT EXISTS(SELECT 1 FROM public.as_revision_items WHERE request_id=request.id
    AND (kind='original' OR public.as_revision_effective_action(source_task_id,rows)<>'exclude') AND review_status<>'approved') THEN
    RETURN public.as_revision_publish_internal(request.id,expected_version);
  END IF;
  RETURN request;
END $$;

CREATE OR REPLACE FUNCTION public.as_revision_immutable_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF TG_OP='DELETE' AND EXISTS(SELECT 1 FROM public.as_revision_requests r WHERE r.id=OLD.request_id AND r.period_type='test' AND public.test_round_delete_allowed('as_revision',r.period_id)) THEN RETURN OLD; END IF;
  IF TG_OP='DELETE' AND TG_TABLE_NAME IN ('as_revision_versions','as_revision_reviews') THEN
    IF EXISTS(SELECT 1 FROM public.as_revision_deletion_guards g
      JOIN public.as_revision_requests r ON r.period_id=g.period_id
      JOIN public.as_revision_periods p ON p.id=g.period_id
      JOIN public.profiles actor ON actor.id=g.actor_id
      WHERE r.id=OLD.request_id AND p.status='closed' AND r.status<>'published'
        AND r.published_at IS NULL AND r.published_by IS NULL AND actor.role='admin'
        AND g.actor_id=auth.uid() AND g.transaction_id=txid_current()
        AND NOT EXISTS(SELECT 1 FROM public.as_revision_publications WHERE request_id=r.id)) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION 'AS revision history is append-only';
END $$;

CREATE FUNCTION public.test_round_cleanup_tables(module_kind text) RETURNS text[]
LANGUAGE plpgsql IMMUTABLE SET search_path=public,pg_temp AS $$
BEGIN
  IF module_kind='assessment' THEN RETURN public.test_round_assessment_tables(); END IF;
  IF module_kind='as_revision' THEN RETURN ARRAY['as_revision_reviews','as_revision_test_publications','as_revision_versions','as_revision_items','as_revision_requests']; END IF;
  RAISE EXCEPTION 'Unknown test round module';
END $$;
CREATE FUNCTION public.test_round_cleanup_preview(module_kind text,target_period_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE period_row jsonb; parent_table text; tab text; tables text[]; allowed text[]; rels oid[];
  rows jsonb; state jsonb; counts jsonb:='{}'; blocked text; dependency text;
BEGIN
  IF public.is_admin() IS NOT TRUE THEN RAISE EXCEPTION 'Only admins can delete test rounds' USING ERRCODE='42501'; END IF;
  tables:=public.test_round_cleanup_tables(module_kind);
  parent_table:=CASE WHEN module_kind='as_revision' THEN 'as_revision_periods' ELSE 'assessment_periods' END;
  EXECUTE format('SELECT to_jsonb(p) FROM public.%I p WHERE id=$1',parent_table) INTO period_row USING target_period_id;
  IF period_row IS NULL THEN RAISE EXCEPTION 'Period not found'; END IF;
  IF period_row->>'period_type'<>'test' THEN RAISE EXCEPTION 'Production periods cannot use test cleanup'; END IF;
  state:=jsonb_build_object('period',period_row);
  FOREACH tab IN ARRAY tables LOOP
    IF module_kind='assessment' OR tab='as_revision_requests' THEN
      EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY id),''[]''::jsonb) FROM public.%I r WHERE period_id=$1',tab) INTO rows USING target_period_id;
    ELSE
      EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY id),''[]''::jsonb) FROM public.%I r WHERE request_id IN(SELECT id FROM public.as_revision_requests WHERE period_id=$1)',tab) INTO rows USING target_period_id;
    END IF;
    counts:=counts||jsonb_build_object(tab,jsonb_array_length(rows));state:=state||jsonb_build_object(tab,rows);
  END LOOP;
  IF module_kind='as_revision' THEN
    counts:=counts||jsonb_build_object(
      'drafts',(SELECT count(*) FROM public.as_revision_requests WHERE period_id=target_period_id AND status='draft'),
      'submissions',(SELECT count(*) FROM public.as_revision_versions WHERE request_id IN(SELECT id FROM public.as_revision_requests WHERE period_id=target_period_id)),
      'approvals',(SELECT count(*) FROM public.as_revision_items WHERE request_id IN(SELECT id FROM public.as_revision_requests WHERE period_id=target_period_id) AND review_status='approved'));
    IF period_row->>'status'<>'closed' THEN blocked:='Close editing before deleting the test round'; END IF;
    IF EXISTS(SELECT 1 FROM public.tasks WHERE as_revision_request_id IN(SELECT id FROM public.as_revision_requests WHERE period_id=target_period_id))
      OR EXISTS(SELECT 1 FROM public.as_revision_publications WHERE request_id IN(SELECT id FROM public.as_revision_requests WHERE period_id=target_period_id)) THEN
      blocked:='Test round is unexpectedly linked to live tasks or official publication; deletion refused';
    END IF;
    allowed:=tables||ARRAY[parent_table,'tasks','as_revision_publications','as_revision_write_guards','as_revision_deletion_guards'];
  ELSE
    IF period_row->>'status'<>'completed' THEN blocked:='Complete the assessment test round before deleting it'; END IF;
    allowed:=tables||ARRAY[parent_table];
  END IF;
  -- Refuse unknown FK dependents, rather than trusting an unreviewed CASCADE.
  SELECT array_agg(to_regclass('public.'||name)::oid) INTO rels FROM unnest(tables||ARRAY[parent_table]) name;
  SELECT c.conrelid::regclass::text INTO dependency FROM pg_constraint c
    JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace
    WHERE c.contype='f' AND c.confrelid=ANY(rels) AND (n.nspname<>'public' OR NOT(r.relname=ANY(allowed))) LIMIT 1;
  IF dependency IS NOT NULL THEN blocked:='Unreviewed cleanup dependency: '||dependency; END IF;
  RETURN jsonb_build_object('period_id',target_period_id,'title',period_row->>'title','counts',counts,
    'can_delete',blocked IS NULL,'blocked_reason',blocked,'contents_token',md5(state::text));
END $$;

CREATE FUNCTION public.delete_test_round(module_kind text,target_period_id uuid,confirmation_title text,expected_contents_token text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE parent_table text; tables text[]; tab text; preview jsonb; actor public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO actor FROM public.profiles WHERE id=auth.uid();
  IF actor.role IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Only admins can delete test rounds' USING ERRCODE='42501'; END IF;
  tables:=public.test_round_cleanup_tables(module_kind);
  parent_table:=CASE WHEN module_kind='as_revision' THEN 'as_revision_periods' ELSE 'assessment_periods' END;
  PERFORM pg_advisory_xact_lock(2200261022);
  SELECT * INTO actor FROM public.profiles WHERE id=auth.uid() FOR SHARE;
  IF actor.role IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Only admins can delete test rounds' USING ERRCODE='42501'; END IF;
  EXECUTE format('SELECT id FROM public.%I WHERE id=$1 FOR UPDATE',parent_table) USING target_period_id;
  -- Request locks serialize draft/submit/return; assessment writes take parent SHARE locks.
  IF module_kind='as_revision' THEN
    PERFORM 1 FROM public.as_revision_requests WHERE period_id=target_period_id ORDER BY id FOR UPDATE;
  END IF;
  preview:=public.test_round_cleanup_preview(module_kind,target_period_id);
  IF NOT (preview->>'can_delete')::boolean THEN RAISE EXCEPTION '%',preview->>'blocked_reason'; END IF;
  IF confirmation_title IS DISTINCT FROM preview->>'title' THEN RAISE EXCEPTION 'Type the exact period title'; END IF;
  IF expected_contents_token IS DISTINCT FROM preview->>'contents_token' THEN RAISE EXCEPTION 'Test data changed; preview again' USING ERRCODE='40001'; END IF;
  INSERT INTO public.test_round_cleanup_guards VALUES(module_kind,target_period_id,auth.uid(),txid_current());
  FOREACH tab IN ARRAY tables LOOP
    IF module_kind='assessment' OR tab='as_revision_requests' THEN
      EXECUTE format('DELETE FROM public.%I WHERE period_id=$1',tab) USING target_period_id;
    ELSE
      EXECUTE format('DELETE FROM public.%I WHERE request_id IN(SELECT id FROM public.as_revision_requests WHERE period_id=$1)',tab) USING target_period_id;
    END IF;
  END LOOP;
  EXECUTE format('DELETE FROM public.%I WHERE id=$1',parent_table) USING target_period_id;
  DELETE FROM public.test_round_cleanup_guards g WHERE g.period_id=target_period_id AND g.module_kind=delete_test_round.module_kind;
  INSERT INTO public.test_round_cleanup_audit(module_kind,period_id,title,counts,deleted_by)
    VALUES(module_kind,target_period_id,confirmation_title,preview->'counts',auth.uid());
  RETURN target_period_id;
END $$;

REVOKE ALL ON FUNCTION public.test_round_delete_allowed(text,uuid),public.guard_period_type(),public.as_revision_request_type_guard(),
  public.guard_as_publication_type(),public.seed_test_assessment_managers(),public.test_round_assessment_tables(),
  public.guard_assessment_period_link(),public.test_round_cleanup_tables(text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.test_round_cleanup_preview(text,uuid),public.delete_test_round(text,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.test_round_cleanup_preview(text,uuid),public.delete_test_round(text,uuid,text,text) TO authenticated;
CREATE FUNCTION public.prepare_test_assessment(target_period_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE p public.assessment_periods%ROWTYPE; actor public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO actor FROM public.profiles WHERE id=auth.uid();
  IF actor.role IS DISTINCT FROM 'user' OR nullif(btrim(actor.display_name),'') IS NULL THEN
    RAISE EXCEPTION 'Only the authenticated employee can prepare own test snapshots' USING ERRCODE='42501';
  END IF;
  SELECT * INTO p FROM public.assessment_periods WHERE id=target_period_id FOR SHARE;
  IF p.period_type IS DISTINCT FROM 'test' THEN RAISE EXCEPTION 'Only test assessments are supported'; END IF;
  IF NOT public.is_self_period_writable(target_period_id) THEN RETURN; END IF;
  INSERT INTO public.assessment_task_snapshots(period_id,employee_id,task_id,task_name,parent_id,weight,progress,calculated_progress,progress_summary,status,priority,work_type)
    SELECT p.id,actor.display_name,t.id,t.name,t.parent_id,coalesce(t.weight,0),coalesce(t.progress,0),t.calculated_progress,t.progress_summary,t.status,t.priority,t.work_type
    FROM public.tasks t WHERE t.assignee=actor.display_name AND t.as_archived_at IS NULL
      AND t.counts_toward_assessment IS DISTINCT FROM false AND coalesce(t.task_source,'as_original')<>'user_added'
    ON CONFLICT(period_id,employee_id,task_id) DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION public.prepare_test_assessment(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_test_assessment(uuid) TO authenticated;
COMMIT;

