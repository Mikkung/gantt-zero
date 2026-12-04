const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
function loadTs(filename, overrides={}, cache=new Map()) {
  const file=path.resolve(filename); if(cache.has(file))return cache.get(file).exports;
  const mod=new Module(file,module);cache.set(file,mod);mod.filename=file;mod.paths=module.paths;
  mod.require=name=>{
    if(Object.hasOwn(overrides,name))return overrides[name];
    if(name.endsWith('.css'))return {__esModule:true,default:new Proxy({},{get:(_,key)=>String(key)})};
    if(name.startsWith('.')){const target=path.resolve(path.dirname(file),name);return loadTs(target+(['.ts','.tsx'].find(extension=>fs.existsSync(target+extension))??'.ts'),overrides,cache);}
    return require(name);
  };
  mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,file);
  return mod.exports;
}
const ids={admin:'10000000-0000-0000-0000-000000000001',user:'10000000-0000-0000-0000-000000000002',manager:'10000000-0000-0000-0000-000000000003',other:'10000000-0000-0000-0000-000000000004',
  team:'20000000-0000-0000-0000-000000000001',otherTeam:'20000000-0000-0000-0000-000000000002',a:'30000000-0000-0000-0000-000000000001',b:'30000000-0000-0000-0000-000000000002',c:'30000000-0000-0000-0000-000000000003',added:'30000000-0000-0000-0000-000000000004',excluded:'30000000-0000-0000-0000-000000000005',otherTask:'30000000-0000-0000-0000-000000000006'};
const migration=name=>fs.readFileSync('supabase/migrations/'+name,'utf8');
async function fixture(stage=1, draftTaskSupport=true, originalExclusion=true, operationalEditing=true, businessFields=true) {
  const {PGlite}=require(process.env.MONTHLY_REVIEW_PGLITE_PATH);const db=new PGlite();
  await db.exec(`CREATE ROLE authenticated;CREATE ROLE anon;CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE TABLE teams(id uuid PRIMARY KEY,name text);INSERT INTO teams VALUES('${ids.team}','Team A'),('${ids.otherTeam}','Team B');
    CREATE TABLE profiles(id uuid PRIMARY KEY,email text,display_name text,role text,team_id uuid REFERENCES teams(id));
    INSERT INTO profiles VALUES('${ids.admin}','admin@test','Admin','admin',NULL),('${ids.user}','staff@test','Staff A','user','${ids.team}'),('${ids.manager}','manager@test','Manager','manager','${ids.team}'),('${ids.other}','other@test','Staff B','user','${ids.otherTeam}');
    CREATE FUNCTION is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT role='admin' FROM profiles WHERE id=auth.uid() $$;
    CREATE FUNCTION is_user() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT role='user' FROM profiles WHERE id=auth.uid() $$;
    CREATE FUNCTION current_employee_key() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT display_name FROM profiles WHERE id=auth.uid() $$;
    CREATE TABLE tasks(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL,description text,start_date date,end_date date,status text DEFAULT 'To Do',priority text DEFAULT 'Medium',progress numeric DEFAULT 0,progress_summary text,assignee text,team_id uuid,parent_id uuid REFERENCES tasks(id),is_recurring boolean DEFAULT false,recurring_type text DEFAULT 'none',recurring_interval integer,recurring_unit text,dependencies text,work_type text,output text,frequency_count numeric,frequency_unit text,time_per_occurrence_minutes numeric,weight numeric DEFAULT 0,calculated_progress numeric,task_source text DEFAULT 'as_original',counts_toward_assessment boolean DEFAULT true,include_in_ai_summary boolean DEFAULT true,created_at timestamptz DEFAULT now());
    INSERT INTO tasks(id,name,assignee,team_id,weight,progress) VALUES('${ids.a}','AS A','Staff A','${ids.team}',100,25),('${ids.b}','AS B','Staff A','${ids.team}',40,50),('${ids.c}','AS C','Staff A','${ids.team}',60,80),('${ids.otherTask}','Other AS','Staff B','${ids.otherTeam}',100,20);
    UPDATE tasks SET parent_id='${ids.a}' WHERE id IN('${ids.b}','${ids.c}');
    ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;GRANT ALL ON tasks TO authenticated;
    CREATE POLICY task_admin ON tasks FOR ALL TO authenticated USING(is_admin()) WITH CHECK(is_admin());
    CREATE POLICY task_user_select ON tasks FOR SELECT TO authenticated USING(assignee=current_employee_key());
    CREATE TABLE assessment_task_snapshots(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),task_id uuid,weight numeric);
    GRANT SELECT ON assessment_task_snapshots TO authenticated;
    INSERT INTO assessment_task_snapshots(task_id,weight) VALUES('${ids.b}',40),('${ids.c}',60);
  `);
  await db.exec(migration('20261012000000_add_user_added_progress_weight.sql'));
  await db.exec(migration('20261014000000_add_user_added_auto_weighting.sql'));
  await db.exec(migration('20261014010000_persist_existing_user_added_weight_balance.sql'));
  await db.exec(`INSERT INTO tasks(id,name,assignee,team_id,parent_id,task_source,weight,counts_toward_assessment,include_in_ai_summary,user_added_weight,progress,output,frequency_unit)
    VALUES('${ids.added}','Added work','Staff A','${ids.team}','${ids.b}','user_added',0,false,true,50,100,'Deliverable','academic_year'),('${ids.excluded}','Historical added','Staff A','${ids.team}','${ids.b}','user_added',0,false,true,50,0,'Old','semester');`);
  await db.exec(migration('20261022000000_as_revision_foundation.sql'));
  if(stage>=2)await db.exec(migration('20261022010000_as_revision_submission.sql'));
  if(stage>=3)await db.exec(migration('20261022020000_as_revision_publication.sql'));
  if(stage>=3)await db.exec(migration('20261026000000_as_revision_skip_inactive_profiles.sql'));
  if(stage>=3)await db.exec(migration('20261026010000_as_revision_delete_empty_period.sql'));
  if(stage>=3&&draftTaskSupport)await db.exec(migration('20261026020000_as_revision_task_selection_and_new_tasks.sql'));
  if(stage>=3&&draftTaskSupport)await db.exec(migration('20261026030000_as_revision_delete_unpublished_period.sql'));
  if(stage>=3&&draftTaskSupport&&originalExclusion)await db.exec(migration('20261026040000_as_revision_original_task_exclusion.sql'));
  if(stage>=3&&draftTaskSupport&&originalExclusion&&operationalEditing)await db.exec(migration('20261030000000_allow_own_as_original_operational_edits.sql'));
  if(stage>=3&&draftTaskSupport&&originalExclusion&&operationalEditing&&businessFields)await db.exec(migration('20261110000000_as_revision_business_fields.sql'));
  const login=async id=>{await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('SET ROLE authenticated');};
  const rpc=async(name,args)=> (await db.query(`SELECT to_jsonb(${name}(${args.map((_,i)=>'$'+(i+1)).join(',')})) AS result`,args)).rows[0].result;
  await login(ids.admin);
  const period=await rpc('as_revision_save_period',[null,JSON.stringify({title:'AS 2027',year:2027,cycle:'Annual',starts_at:'2020-01-01T00:00:00Z',ends_at:'2099-01-01T00:00:00Z',eligible_profile_ids:[ids.user,ids.other],eligible_team_ids:[]}),0]);
  return {db,login,rpc,period};
}
test('AS operational editing reproduces zero-row restrictive-policy behavior and returns one owned row through the checked RPC',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc}=await fixture(3,true,true,false);
  try{
    await login(ids.user);
    const policy=(await db.query("SELECT permissive FROM pg_policies WHERE policyname='user_added_tasks_update_guard'")).rows[0];assert.equal(policy.permissive,'RESTRICTIVE');
    assert.equal((await db.query('UPDATE tasks SET description=$1 WHERE id=$2 RETURNING *',['Before fix',ids.a])).rows.length,0);
    await db.exec('RESET ROLE');await db.exec(migration('20261030000000_allow_own_as_original_operational_edits.sql'));
    const before=(await db.query('SELECT * FROM tasks WHERE id=$1',[ids.a])).rows[0];
    const snapshots=(await db.query('SELECT * FROM assessment_task_snapshots ORDER BY id')).rows;
    await login(ids.user);
    const changes={description:'Scope\n\nProgress update',progress_summary:'Scope\n\nProgress update',start_date:'2026-10-01',end_date:'2026-11-30',output:'Report',frequency_count:2.5,frequency_unit:'semester',priority:'High',status:'In Progress',progress:35};
    const saved=await rpc('update_own_as_original_task',[ids.a,JSON.stringify(changes)]);
    assert.equal(saved.id,ids.a);for(const [key,value] of Object.entries(changes))assert.equal(saved[key],value,key);
    const after=(await db.query('SELECT * FROM tasks WHERE id=$1',[ids.a])).rows[0];
    const allowed=new Set(Object.keys(changes));for(const key of Object.keys(before))if(!allowed.has(key))assert.deepEqual(after[key],before[key],key);
    assert.deepEqual((await db.query('SELECT * FROM assessment_task_snapshots ORDER BY id')).rows,snapshots);
    await rpc('update_own_as_original_task',[ids.a,JSON.stringify({priority:'Low'})]);
    const later=await rpc('update_own_as_original_task',[ids.a,JSON.stringify({description:'Edited again'})]);
    assert.equal(later.priority,'Low');assert.equal(later.progress,35);assert.equal(later.output,'Report');
    for(const bad of [{progress:101},{progress:-1},{progress:'10'},{frequency_count:-1},{frequency_count:'2'},{frequency_unit:'week'},{priority:'Urgent'},{status:'Todo'},{start_date:'10/11/26'},{end_date:'2026-02-30'},{start_date:'2027-01-01',end_date:'2026-01-01'},{description:{unexpected:true}},{}])
      await assert.rejects(rpc('update_own_as_original_task',[ids.a,JSON.stringify(bad)]));
    await assert.rejects(rpc('update_own_as_original_task',['99999999-0000-0000-0000-000000000001','{"description":"Missing"}']),/not found/);
    await assert.rejects(rpc('update_own_as_original_task',[ids.otherTask,'{"description":"Not mine"}']),/only your own/);
    await assert.rejects(rpc('update_own_as_original_task',[ids.added,'{"description":"Wrong flow"}']),/only for original/);
  }finally{await db.close();}
});

test('AS operational editing rejects protected fields and direct policy bypass while retaining admin, user-added and publication permissions',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3);
  try{
    await db.exec('RESET ROLE');await db.exec('CREATE POLICY legacy_permissive_update_test ON tasks FOR UPDATE TO authenticated USING(true) WITH CHECK(true)');
    await login(ids.user);
    for(const change of [{name:'Rename'},{weight:99},{assignee:'Staff B'},{team_id:ids.otherTeam},{parent_id:ids.b},{task_source:'user_added'},{counts_toward_assessment:false},{include_in_ai_summary:false},{work_type:'other'},{time_per_occurrence_minutes:100},{dependencies:ids.c},{is_recurring:true},{recurring_type:'weekly'},{user_added_weight:50},{user_added_weight_is_manual:true},{updated_at:'2026-10-01'},{id:ids.b},{as_archived_at:'2026-10-01'}])
      await assert.rejects(rpc('update_own_as_original_task',[ids.a,JSON.stringify(change)]),/Protected or unknown/);
    for(const change of ["name='Bypass'","weight=99","assignee='Staff B'","task_source='user_added'","description='Even allowed fields use RPC'"])
      assert.equal((await db.query(`UPDATE tasks SET ${change} WHERE id=$1 RETURNING id`,[ids.a])).rows.length,0);
    await db.exec('RESET ROLE');
    await db.exec(`CREATE FUNCTION test_unsafe_as_update(task_id uuid) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ UPDATE public.tasks SET name='Definer bypass' WHERE id=task_id $$; GRANT EXECUTE ON FUNCTION test_unsafe_as_update(uuid) TO authenticated;`);
    await login(ids.user);await assert.rejects(rpc('test_unsafe_as_update',[ids.a]),/Protected AS fields/);
    assert.equal((await db.query("UPDATE tasks SET description='Other employee' WHERE id=$1 RETURNING id",[ids.otherTask])).rows.length,0);
    const added=await rpc('update_user_added_task',[ids.added,'{"name":"User-added still editable","description":"Own supporting notes","progress_summary":"Own supporting notes","user_added_weight":70}']);
    assert.equal(added.name,'User-added still editable');assert.equal(added.weight,0);assert.equal(added.user_added_weight,70);
    await login(ids.manager);await assert.rejects(rpc('update_own_as_original_task',[ids.a,'{"description":"Manager edit"}']),/Only authenticated users/);
    assert.equal((await db.query("UPDATE tasks SET description='Manager direct' WHERE id=$1 RETURNING id",[ids.a])).rows.length,0);
    await db.exec('RESET ROLE; SET ROLE anon');await assert.rejects(rpc('update_own_as_original_task',[ids.a,'{"progress":10}']),/permission denied/);
    await login(ids.admin);await db.query("UPDATE tasks SET name='Admin renamed AS',weight=80,work_type='strategic' WHERE id=$1",[ids.a]);
    const original=(await db.query('SELECT * FROM tasks WHERE id=$1',[ids.a])).rows[0];assert.equal(original.name,'Admin renamed AS');assert.equal(Number(original.weight),80);
    await assert.rejects(rpc('update_own_as_original_task',[ids.a,'{"progress":10}']),/Only authenticated users/);
    // Legitimate approved publication still passes the new trigger's private exemption.
    await rpc('as_revision_set_period_status',[period.id,'open',0]);
    const request=(await db.query("SELECT * FROM as_revision_requests WHERE employee_id='Staff A'")).rows[0];
    await login(ids.user);await rpc('as_revision_submit',[request.id,0,true]);await login(ids.manager);
    const workspace=await rpc('as_revision_workspace',[request.id]);
    for(const item of workspace.items.filter(item=>item.kind==='original'))await rpc('as_revision_review',[request.id,item.id,'approve','',1]);
    assert.equal((await rpc('as_revision_workspace',[request.id])).request.status,'published');
  }finally{await db.close();}
});

test('AS operational editing reports suppressed updates and archived rows instead of returning empty successful objects',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc}=await fixture(3);
  try{
    await db.exec(`RESET ROLE; CREATE FUNCTION suppress_as_update_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.description='Suppress update' THEN RETURN NULL; END IF; RETURN NEW; END $$;
      CREATE TRIGGER a_suppress_as_update BEFORE UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION suppress_as_update_test();`);
    await login(ids.user);await assert.rejects(rpc('update_own_as_original_task',[ids.a,'{"description":"Suppress update"}']),/was not updated/);
    assert.equal((await db.query('SELECT description FROM tasks WHERE id=$1',[ids.a])).rows[0].description,null);
    await db.exec("RESET ROLE;SELECT set_config('request.jwt.claim.sub','',false)");
    await db.query('UPDATE tasks SET as_archived_at=now() WHERE id=$1',[ids.c]);
    await db.query('UPDATE tasks SET task_source=NULL WHERE id=$1',[ids.a]);
    await login(ids.user);await assert.rejects(rpc('update_own_as_original_task',[ids.c,'{"progress":10}']),/Archived/);
    const legacy=await rpc('update_own_as_original_task',[ids.a,'{"description":"Legacy AS still owned"}']);
    assert.equal(legacy.description,'Legacy AS still owned');assert.equal(legacy.task_source,null);
  }finally{await db.close();}
});

test('milestone 1: foundation authorization, immutable baseline and separate revision window',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture();
  try {
    const before=(await db.query('SELECT * FROM tasks ORDER BY id')).rows;
    await login(ids.manager);await assert.rejects(rpc('as_revision_set_period_status',[period.id,'open',0]),/Only admins/);
    await login(ids.admin);const opened=await rpc('as_revision_set_period_status',[period.id,'open',0]);assert.equal(opened.status,'open');
    assert.deepEqual((await db.query('SELECT * FROM tasks ORDER BY id')).rows,before);
    const requests=(await db.query('SELECT * FROM as_revision_requests ORDER BY employee_id')).rows;
    assert.equal(requests.length,2);const request=requests.find(row=>row.employee_id==='Staff A');
    await login(ids.user);
    assert.equal((await db.query('SELECT * FROM as_revision_requests')).rows.length,1);
    assert.equal((await db.query('SELECT * FROM as_revision_periods')).rows.length,1);
    const workspace=await rpc('as_revision_workspace',[request.id]);assert.equal(workspace.can_edit,true);assert.equal(workspace.can_review,false);
    assert.equal(workspace.items.length,5);assert.equal(workspace.items.find(row=>row.source_task_id===ids.added).business.output,'Deliverable');
    await assert.rejects(db.query("UPDATE as_revision_items SET business='{}' WHERE request_id=$1",[request.id]),/permission denied/);
    await assert.rejects(rpc('as_revision_workspace',[requests.find(row=>row.employee_id==='Staff B').id]),/access denied/);
    await login(ids.manager);assert.equal((await db.query('SELECT * FROM as_revision_requests')).rows.length,1);
    assert.equal((await rpc('as_revision_workspace',[request.id])).can_review,true);
    await assert.rejects(rpc('as_revision_workspace',[requests.find(row=>row.employee_id==='Staff B').id]),/access denied/);
    await login(ids.admin);await rpc('as_revision_set_period_status',[period.id,'closed',opened.revision]);
    await login(ids.user);assert.equal((await rpc('as_revision_workspace',[request.id])).can_edit,false);
    await db.exec('RESET ROLE;SET ROLE anon');await assert.rejects(rpc('as_revision_workspace',[request.id]),/permission denied/);
  }finally{await db.close();}
});
test('milestone 2: owner-only drafts, effective totals, comparison and immutable submission',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(2);
  try {
    await rpc('as_revision_set_period_status',[period.id,'open',0]);
    const request=(await db.query("SELECT * FROM as_revision_requests WHERE employee_id='Staff A'")).rows[0];
    const before=(await db.query('SELECT * FROM tasks ORDER BY id')).rows;
    await login(ids.user);let workspace=await rpc('as_revision_workspace',[request.id]);
    const items=workspace.items.map(item=>({...item,business:{...item.business}}));
    const added=items.find(item=>item.source_task_id===ids.added);added.action='promote';added.business.weight=40;added.business.name='Promoted official job';
    const helpers=loadTs('utils/asRevision.ts',{'./supabase':{supabase:{}}});
    const valid=helpers.validateRevision(items,workspace.request.baseline);assert.deepEqual(valid.errors,[]);assert.equal(valid.total,100);assert.equal(valid.before,100);
    assert.ok(helpers.revisionDifferences(added).some(([key])=>key==='name'));
    await login(ids.other);await assert.rejects(rpc('as_revision_save_draft',[request.id,0,JSON.stringify(items)]),/Only the owner/);
    await login(ids.user);
    const saved=await rpc('as_revision_save_draft',[request.id,0,JSON.stringify(items)]);assert.equal(saved.draft_revision,1);
    await assert.rejects(rpc('as_revision_save_draft',[request.id,0,JSON.stringify(items)]),/Draft changed/);
    await assert.rejects(rpc('as_revision_submit',[request.id,1,false]),/Confirm/);
    const submitted=await rpc('as_revision_submit',[request.id,1,true]);assert.equal(submitted.current_version,1);assert.equal(submitted.status,'submitted');
    const version=(await rpc('as_revision_workspace',[request.id])).versions[0];assert.equal(version.items.find(item=>item.id===added.id).business.weight,40);
    await assert.rejects(rpc('as_revision_save_draft',[request.id,submitted.draft_revision,JSON.stringify(items)]),/Only the owner/);
    await assert.rejects(db.query("UPDATE as_revision_versions SET items='[]' WHERE id=$1",[version.id]),/permission denied/);
    await login(ids.admin);assert.deepEqual((await db.query('SELECT * FROM tasks ORDER BY id')).rows,before);
    await db.exec('RESET ROLE');await assert.rejects(db.query("UPDATE as_revision_versions SET items='[]' WHERE id=$1",[version.id]),/append-only/);
  }finally{await db.close();}
});
module.exports={fixture,ids,loadTs};

async function safeRoundFixture(){
  const f=await fixture(3);const {db}=f;
  // This is a new in-memory PostgreSQL database, never the app's Supabase database.
  await db.exec('RESET ROLE; DROP TABLE assessment_task_snapshots');
  for(const name of ['20260713010000_add_phase2_self_evaluation.sql','20260714000000_add_phase22_scoring_and_submission_status.sql',
    '20260714010000_add_phase3_manager_evaluations.sql','20260714020000_add_phase31_manager_return_workflow.sql',
    '20260714030000_add_phase4_peer_reviews.sql','20260714040000_add_phase41_manager_evaluation_assignments.sql',
    '20260714050000_add_phase5_assessment_ai_summaries.sql','20260715000000_phase7_security_rls.sql','20260805000000_add_peer_feedback_assignments.sql'])await db.exec(migration(name));
  await db.exec(`GRANT USAGE ON SCHEMA auth TO authenticated,anon; GRANT SELECT ON profiles,teams TO authenticated;
    GRANT ALL ON assessment_periods,attribute_criteria,assessment_task_snapshots,task_self_evaluations,attribute_self_evaluations,
    self_evaluation_submissions,task_manager_evaluations,attribute_manager_evaluations,manager_evaluation_submissions,
    manager_evaluation_assignments,peer_review_imports,peer_review_results,peer_review_summaries,assessment_ai_summaries,
    peer_feedback_assignments,peer_feedback_period_settings TO authenticated;`);
  await db.exec(migration('20261201000000_safe_test_rounds.sql'));
  await db.exec(migration('20261204000000_as_revision_employee_inbox_metadata.sql'));
  await f.login(ids.admin);return f;
}

test('employee AS inbox metadata diagnoses periods without leaking AS data and keeps test requests visible through the complete workflow',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await safeRoundFixture();
  try{
    await rpc('as_revision_delete_period',[period.id,0]);
    await login(ids.user);let inbox=await rpc('as_revision_employee_inbox_metadata',[]);
    assert.equal(inbox.has_periods,false);assert.deepEqual(inbox.periods,[]);assert.equal(inbox.own_request_count,0);
    await login(ids.admin);
    const configuration={title:'Employee Test Visibility',year:2027,cycle:'Annual',starts_at:'2020-01-01',ends_at:'2099-01-01',period_type:'test'};
    const testPeriod=await rpc('as_revision_save_period',[null,JSON.stringify(configuration),0]);
    const onlyOther=await rpc('as_revision_save_period',[null,JSON.stringify({...configuration,title:'Private production eligibility',period_type:'production',eligible_profile_ids:[ids.other]}),0]);
    await login(ids.user);inbox=await rpc('as_revision_employee_inbox_metadata',[]);
    assert.equal(inbox.has_periods,true);assert.equal(inbox.periods.length,1);assert.equal(inbox.periods[0].status,'draft');assert.equal(inbox.periods[0].initialized,false);
    assert.equal(inbox.periods.some(p=>p.id===onlyOther.id),false);
    assert.equal((await db.query('SELECT * FROM as_revision_periods')).rows.length,0); // Draft metadata does not broaden table RLS.
    assert.deepEqual(Object.keys(inbox.periods[0]).sort(),['id','title','year','cycle','period_type','status','starts_at','ends_at','initialized'].sort());
    const noAsProfile='10000000-0000-0000-0000-000000000005';
    await db.exec('RESET ROLE');await db.query("INSERT INTO profiles(id,email,display_name,role,team_id) VALUES($1,'no-as@test','Active without AS','user',$2)",[noAsProfile,ids.team]);
    await login(ids.admin);let opened=await rpc('as_revision_set_period_status',[testPeriod.id,'open',0]);
    const originals=(await db.query('SELECT * FROM tasks ORDER BY id')).rows;
    const allRequests=(await db.query('SELECT * FROM as_revision_requests WHERE period_id=$1',[testPeriod.id])).rows;assert.equal(allRequests.length,2);
    const own=allRequests.find(row=>row.employee_profile_id===ids.user),other=allRequests.find(row=>row.employee_profile_id===ids.other);
    await login(noAsProfile);const uncaptured=await rpc('as_revision_employee_inbox_metadata',[]);
    assert.equal(uncaptured.own_request_count,0);assert.deepEqual(uncaptured.request_editability,{});
    assert.equal(uncaptured.periods.find(p=>p.id===testPeriod.id).initialized,true);
    assert.equal((await db.query('SELECT * FROM as_revision_requests')).rows.length,0);
    await login(ids.user);inbox=await rpc('as_revision_employee_inbox_metadata',[]);
    assert.equal(inbox.own_request_count,1);assert.deepEqual(Object.keys(inbox.request_editability),[own.id]);assert.equal(inbox.request_editability[own.id],true);
    assert.equal(inbox.periods[0].initialized,true);
    assert.equal(JSON.stringify(inbox).includes(other.id),false);assert.equal(JSON.stringify(inbox).includes('Staff B'),false);assert.equal(JSON.stringify(inbox).includes('baseline'),false);
    assert.deepEqual((await db.query('SELECT id FROM as_revision_requests')).rows.map(row=>row.id),[own.id]);
    await assert.rejects(rpc('as_revision_workspace',[other.id]),/access denied/);
    const before=(await rpc('as_revision_workspace',[own.id])).request.baseline;
    await rpc('as_revision_employee_inbox_metadata',[]);await rpc('as_revision_employee_inbox_metadata',[]);
    await login(ids.admin);opened=await rpc('as_revision_set_period_status',[testPeriod.id,'open',opened.revision]);
    assert.equal((await db.query('SELECT * FROM as_revision_requests WHERE period_id=$1',[testPeriod.id])).rows.length,2);
    const future=await rpc('as_revision_save_period',[testPeriod.id,JSON.stringify({...configuration,starts_at:'2098-01-01'}),opened.revision]);
    await login(ids.user);assert.equal((await rpc('as_revision_employee_inbox_metadata',[])).request_editability[own.id],false);
    assert.equal((await db.query('SELECT * FROM as_revision_requests')).rows.length,1);
    await login(ids.admin);const expired=await rpc('as_revision_save_period',[testPeriod.id,JSON.stringify({...configuration,starts_at:'2000-01-01',ends_at:'2001-01-01'}),future.revision]);
    await login(ids.user);assert.equal((await rpc('as_revision_employee_inbox_metadata',[])).request_editability[own.id],false);
    await assert.rejects(rpc('as_revision_submit',[own.id,0,true]),/authorized revision window/);
    await login(ids.admin);const active=await rpc('as_revision_save_period',[testPeriod.id,JSON.stringify(configuration),expired.revision]);
    const closed=await rpc('as_revision_set_period_status',[testPeriod.id,'closed',active.revision]);
    await login(ids.user);assert.equal((await rpc('as_revision_employee_inbox_metadata',[])).request_editability[own.id],false);
    assert.equal((await rpc('as_revision_workspace',[own.id])).can_edit,false);
    await login(ids.admin);await rpc('as_revision_set_period_status',[testPeriod.id,'open',closed.revision]);
    await login(ids.user);let workspace=await rpc('as_revision_workspace',[own.id]);assert.deepEqual(workspace.request.baseline,before);
    workspace.items.find(item=>item.source_task_id===ids.b).business.description='Own test draft preserved on reload';
    const saved=await rpc('as_revision_save_draft',[own.id,0,JSON.stringify(workspace.items)]);
    assert.equal((await rpc('as_revision_workspace',[own.id])).items.find(item=>item.source_task_id===ids.b).business.description,'Own test draft preserved on reload');
    await rpc('as_revision_submit',[own.id,saved.draft_revision,true]);assert.equal((await rpc('as_revision_employee_inbox_metadata',[])).request_editability[own.id],false);
    await login(ids.manager);await assert.rejects(rpc('as_revision_employee_inbox_metadata',[]),/Only authenticated employees/);
    await rpc('as_revision_review',[own.id,null,'return','Practice correction',1]);
    await login(ids.user);inbox=await rpc('as_revision_employee_inbox_metadata',[]);assert.equal(inbox.request_editability[own.id],true);
    workspace=await rpc('as_revision_workspace',[own.id]);await rpc('as_revision_submit',[own.id,workspace.request.draft_revision,true]);
    await login(ids.manager);for(const item of workspace.items.filter(item=>item.kind==='original'))await rpc('as_revision_review',[own.id,item.id,'approve','',2]);
    await login(ids.user);inbox=await rpc('as_revision_employee_inbox_metadata',[]);assert.equal(inbox.own_request_count,1);assert.equal(inbox.request_editability[own.id],false);
    assert.equal((await db.query('SELECT status FROM as_revision_requests')).rows[0].status,'published_test');
    await login(ids.admin);assert.deepEqual((await db.query('SELECT * FROM tasks ORDER BY id')).rows,originals);
    await assert.rejects(rpc('as_revision_employee_inbox_metadata',[]),/Only authenticated employees/);
    await db.exec('RESET ROLE; SET ROLE anon');await assert.rejects(rpc('as_revision_employee_inbox_metadata',[]),/permission denied/);
  }finally{await db.close();}
});

test('safe-round cleanup refuses unknown cascade dependencies, rolls assessment writes back and rejects cross-period sources',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc}=await safeRoundFixture();
  try{
    const prod=(await db.query("INSERT INTO assessment_periods(title,status) VALUES('Legacy default','self_open') RETURNING *")).rows[0];
    assert.equal(prod.period_type,'production');
    const p=(await db.query("INSERT INTO assessment_periods(title,status,period_type) VALUES('Protected practice','self_open','test') RETURNING *")).rows[0];
    const snapshot=(await db.query("INSERT INTO assessment_task_snapshots(period_id,employee_id,task_id,task_name,weight) VALUES($1,'Staff A',$2,'Official',40) RETURNING id",[prod.id,ids.b])).rows[0].id;
    await assert.rejects(db.query("INSERT INTO assessment_ai_summaries(period_id,employee_id,summary_scope,source_snapshot_ids) VALUES($1,'Staff A','employee_workload',$2)",[p.id,[snapshot]]),/same test period/);
    await assert.rejects(db.query("INSERT INTO task_self_evaluations(period_id,employee_id,task_id,self_progress_score) VALUES($1,'Staff A',$2,4)",[p.id,ids.otherTask]),/belong to the employee/);
    await assert.rejects(db.query("INSERT INTO peer_feedback_period_settings(period_id,default_form_url) VALUES($1,'https://example.test')",[p.id]),/production only/);
    await login(ids.user);await rpc('prepare_test_assessment',[p.id]);
    await db.query("INSERT INTO task_self_evaluations(period_id,employee_id,task_id,self_progress_score) VALUES($1,'Staff A',$2,4)",[p.id,ids.b]);
    await login(ids.admin);await db.query("UPDATE assessment_periods SET status='completed' WHERE id=$1",[p.id]);
    await db.exec('RESET ROLE; CREATE TABLE unknown_test_dependent(id uuid,period_id uuid REFERENCES assessment_periods(id) ON DELETE CASCADE)');
    await db.query('INSERT INTO unknown_test_dependent VALUES(gen_random_uuid(),$1)',[p.id]);
    await login(ids.admin);let preview=await rpc('test_round_cleanup_preview',['assessment',p.id]);
    assert.equal(preview.can_delete,false);assert.match(preview.blocked_reason,/Unreviewed cleanup dependency/);
    await assert.rejects(rpc('delete_test_round',['assessment',p.id,p.title,preview.contents_token]),/Unreviewed/);
    await db.exec('RESET ROLE; DROP TABLE unknown_test_dependent');
    await login(ids.admin);preview=await rpc('test_round_cleanup_preview',['assessment',p.id]);assert.equal(preview.can_delete,true);
    await db.exec(`RESET ROLE; CREATE FUNCTION block_test_snapshot_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Snapshot cleanup failed'; END $$;
      CREATE TRIGGER block_test_snapshot_cleanup BEFORE DELETE ON assessment_task_snapshots FOR EACH ROW EXECUTE FUNCTION block_test_snapshot_cleanup();`);
    await login(ids.admin);await assert.rejects(rpc('delete_test_round',['assessment',p.id,p.title,preview.contents_token]),/Snapshot cleanup failed/);
    assert.equal((await db.query('SELECT * FROM task_self_evaluations WHERE period_id=$1',[p.id])).rows.length,1);
    assert.equal((await db.query('SELECT * FROM assessment_task_snapshots WHERE period_id=$1',[p.id])).rows.length,3);
    assert.equal((await db.query('SELECT * FROM test_round_cleanup_audit')).rows.length,0);
    await db.exec('RESET ROLE; DROP TRIGGER block_test_snapshot_cleanup ON assessment_task_snapshots');
    await login(ids.manager);await assert.rejects(rpc('delete_test_round',['assessment',p.id,p.title,preview.contents_token]),/Only admins/);
    await login(ids.admin);await rpc('delete_test_round',['assessment',p.id,p.title,preview.contents_token]);
    assert.equal((await db.query('SELECT * FROM assessment_task_snapshots WHERE period_id=$1',[prod.id])).rows.length,1);
  }finally{await db.close();}
});

test('safe AS test rounds coexist with production, simulate full approvals without task writes, and clean up atomically',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await safeRoundFixture();
  try{
    assert.equal((await db.query('SELECT period_type FROM as_revision_periods WHERE id=$1',[period.id])).rows[0].period_type,'production');
    const tasksBefore=(await db.query('SELECT * FROM tasks ORDER BY id')).rows;
    const config={title:'Practice AS',year:2027,cycle:'Practice',starts_at:'2020-01-01',ends_at:'2099-01-01',period_type:'test'};
    const testPeriod=await rpc('as_revision_save_period',[null,JSON.stringify(config),0]);
    const second=await rpc('as_revision_save_period',[null,JSON.stringify({...config,title:'Other test'}),0]);
    await rpc('as_revision_set_period_status',[testPeriod.id,'open',0]);
    await rpc('as_revision_set_period_status',[period.id,'open',0]);
    await rpc('as_revision_set_period_status',[second.id,'open',0]);
    await assert.rejects(db.query("UPDATE as_revision_periods SET period_type='production' WHERE id=$1",[testPeriod.id]),/immutable|permission denied/);
    await assert.rejects(rpc('as_revision_save_period',[testPeriod.id,JSON.stringify({...config,period_type:'production'}),1]),/immutable/);
    const request=(await db.query("SELECT * FROM as_revision_requests WHERE period_id=$1 AND employee_id='Staff A'",[testPeriod.id])).rows[0];
    const outsideRequest=(await db.query("SELECT id FROM as_revision_requests WHERE period_id=$1 AND employee_id='Staff B'",[testPeriod.id])).rows[0];
    assert.equal(request.period_type,'test');assert.equal((await db.query('SELECT * FROM as_revision_requests')).rows.length,6);
    await login(ids.user);const proposalDraft=await rpc('as_revision_add_task',[request.id,0,'New official TEST AS',null,true]);
    let workspace=await rpc('as_revision_workspace',[request.id]);
    workspace.items.find(item=>item.source_task_id===ids.b).business.name='Revised only in TEST';
    workspace.items.find(item=>item.source_task_id===ids.c).action='exclude';
    const promoted=workspace.items.find(item=>item.source_task_id===ids.added);promoted.action='promote';promoted.business.weight=40;
    const proposal=workspace.items.find(item=>item.is_new);proposal.business.weight=60;
    let saved=await rpc('as_revision_save_draft',[request.id,proposalDraft.draft_revision,JSON.stringify(workspace.items)]);
    await rpc('as_revision_submit',[request.id,saved.draft_revision,true]);
    await login(ids.other);await assert.rejects(rpc('as_revision_workspace',[request.id]),/access denied/);
    await login(ids.manager);await assert.rejects(rpc('as_revision_workspace',[outsideRequest.id]),/access denied/);
    await assert.rejects(rpc('as_revision_review',[outsideRequest.id,null,'return','Out of team',1]),/authorized non-self/);
    await rpc('as_revision_review',[request.id,null,'return','Practice return',1]);
    await login(ids.user);workspace=await rpc('as_revision_workspace',[request.id]);
    saved=await rpc('as_revision_save_draft',[request.id,workspace.request.draft_revision,JSON.stringify(workspace.items)]);
    await rpc('as_revision_submit',[request.id,saved.draft_revision,true]);
    await login(ids.manager);const originals=workspace.items.filter(item=>item.kind==='original'||item.action==='promote');
    for(const item of originals.slice(0,-1))await rpc('as_revision_review',[request.id,item.id,'approve','',2]);
    const final=originals.at(-1);
    const approvals=await Promise.all([rpc('as_revision_review',[request.id,final.id,'approve','Final',2]),rpc('as_revision_review',[request.id,final.id,'approve','Retry',2])]);
    assert.ok(approvals.every(row=>row.status==='published_test'));
    workspace=await rpc('as_revision_workspace',[request.id]);assert.match(workspace.publication.effective_version,/^TEST-/);
    assert.equal(workspace.publication.published_tasks.find(task=>task.id===ids.b).name,'Revised only in TEST');
    assert.equal(workspace.publication.published_tasks.find(task=>task.id===ids.added).task_source,'as_original');
    assert.ok(workspace.publication.published_tasks.find(task=>task.id===ids.c).as_archived_at);
    await login(ids.admin);assert.deepEqual((await db.query('SELECT * FROM tasks ORDER BY id')).rows,tasksBefore);
    assert.equal((await db.query('SELECT * FROM as_revision_publications')).rows.length,0);
    assert.equal((await db.query('SELECT * FROM tasks WHERE id=$1',[proposal.source_task_id])).rows.length,0);
    await db.exec('RESET ROLE');await assert.rejects(rpc('as_revision_publish_production_internal',[request.id,2]),/rejects test/);
    await login(ids.admin);await assert.rejects(rpc('delete_test_round',['as_revision',period.id,period.title,'bad']),/Production/);
    await rpc('as_revision_set_period_status',[testPeriod.id,'closed',1]);
    let preview=await rpc('test_round_cleanup_preview',['as_revision',testPeriod.id]);assert.equal(preview.can_delete,true);
    assert.equal(preview.counts.as_revision_test_publications,1);assert.equal(preview.counts.submissions,2);
    await login(ids.user);await assert.rejects(rpc('delete_test_round',['as_revision',testPeriod.id,testPeriod.title,preview.contents_token]),/Only admins/);
    await login(ids.admin);await assert.rejects(rpc('delete_test_round',['as_revision',testPeriod.id,'Wrong',preview.contents_token]),/exact period/);
    await assert.rejects(db.query('DELETE FROM as_revision_periods WHERE id=$1',[testPeriod.id]),/permission denied|confirmed/);
    await login(ids.manager);await rpc('as_revision_review',[request.id,null,'comment','Changes preview token',2]);
    await login(ids.admin);await assert.rejects(rpc('delete_test_round',['as_revision',testPeriod.id,testPeriod.title,preview.contents_token]),/preview again/);
    preview=await rpc('test_round_cleanup_preview',['as_revision',testPeriod.id]);
    await db.exec(`RESET ROLE; CREATE FUNCTION reject_test_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Test dependency fails'; END $$;
      CREATE TRIGGER reject_test_cleanup BEFORE DELETE ON as_revision_test_publications FOR EACH ROW EXECUTE FUNCTION reject_test_cleanup();`);
    await login(ids.admin);await assert.rejects(rpc('delete_test_round',['as_revision',testPeriod.id,testPeriod.title,preview.contents_token]),/dependency fails/);
    assert.equal((await db.query('SELECT * FROM as_revision_test_publications WHERE request_id=$1',[request.id])).rows.length,1);
    assert.ok((await db.query('SELECT * FROM as_revision_reviews WHERE request_id=$1',[request.id])).rows.length>0);
    await db.exec('RESET ROLE; DROP TRIGGER reject_test_cleanup ON as_revision_test_publications');
    await login(ids.admin);await rpc('delete_test_round',['as_revision',testPeriod.id,testPeriod.title,preview.contents_token]);
    assert.equal((await db.query('SELECT * FROM as_revision_periods WHERE id=$1',[testPeriod.id])).rows.length,0);
    assert.equal((await db.query('SELECT * FROM as_revision_periods WHERE id=$1',[second.id])).rows.length,1);
    assert.deepEqual((await db.query('SELECT * FROM tasks ORDER BY id')).rows,tasksBefore);
    assert.equal((await db.query('SELECT * FROM test_round_cleanup_audit')).rows.length,1);
    const real=(await db.query("SELECT * FROM as_revision_requests WHERE period_id=$1 AND employee_id='Staff A'",[period.id])).rows[0];
    await login(ids.user);await rpc('as_revision_submit',[real.id,0,true]);await login(ids.manager);
    const production=await rpc('as_revision_workspace',[real.id]);
    for(const item of production.items.filter(item=>item.kind==='original'))await rpc('as_revision_review',[real.id,item.id,'approve','',1]);
    assert.equal((await rpc('as_revision_workspace',[real.id])).request.status,'published');
  }finally{await db.close();}
});

test('safe assessment test rounds retain RLS and scoring inputs, isolate submissions/peer/AI, and clean only completed test data',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc}=await safeRoundFixture();
  try{
    const create=async(title,type='production')=>(await db.query("INSERT INTO assessment_periods(title,period_type,status) VALUES($1,$2,'self_open') RETURNING *",[title,type])).rows[0];
    const prod=await create('Official'),testPeriod=await create('Practice evaluation','test'),other=await create('Other practice','test');
    const tasksBefore=(await db.query('SELECT * FROM tasks ORDER BY id')).rows;
    assert.equal((await db.query('SELECT * FROM manager_evaluation_assignments WHERE period_id=$1',[prod.id])).rows.length,0);
    const assignments=(await db.query('SELECT * FROM manager_evaluation_assignments WHERE period_id=$1',[testPeriod.id])).rows;
    assert.equal(assignments.length,1);assert.equal(assignments[0].employee_id,'Staff A');assert.equal(assignments[0].evaluator_id,ids.manager);
    await assert.rejects(db.query("UPDATE assessment_periods SET period_type='production' WHERE id=$1",[testPeriod.id]),/immutable/);
    await assert.rejects(db.query('INSERT INTO manager_evaluation_assignments(period_id,employee_id,evaluator_id) VALUES($1,$2,$3)',[testPeriod.id,'Staff B',ids.manager]),/within the employee team/);
    await db.query('INSERT INTO assessment_task_snapshots(period_id,employee_id,task_id,task_name,weight) VALUES($1,$2,$3,$4,40)',[prod.id,'Staff A',ids.b,'Official AS']);
    await db.query('INSERT INTO task_self_evaluations(period_id,employee_id,task_id,self_progress_score) VALUES($1,$2,$3,3)',[prod.id,'Staff A',ids.b]);
    const official=(await db.query('SELECT * FROM task_self_evaluations WHERE period_id=$1',[prod.id])).rows;
    const criterion=(await db.query('SELECT id FROM attribute_criteria ORDER BY id LIMIT 1')).rows[0].id;
    await login(ids.user);await rpc('prepare_test_assessment',[testPeriod.id]);
    assert.equal((await db.query('SELECT * FROM assessment_task_snapshots WHERE period_id=$1',[testPeriod.id])).rows.length,3);
    await assert.rejects(rpc('prepare_test_assessment',[prod.id]),/Only test/);
    await db.query('INSERT INTO task_self_evaluations(period_id,employee_id,task_id,self_progress_score,evidence_url) VALUES($1,$2,$3,5,$4)',[testPeriod.id,'Staff A',ids.b,'https://example.test/evidence']);
    await db.query('INSERT INTO attribute_self_evaluations(period_id,employee_id,criterion_id,self_score) VALUES($1,$2,$3,4)',[testPeriod.id,'Staff A',criterion]);
    await db.query("INSERT INTO self_evaluation_submissions(period_id,employee_id,status,submitted_at) VALUES($1,'Staff A','submitted',now())",[testPeriod.id]);
    await login(ids.admin);await db.query("UPDATE self_evaluation_submissions SET status='returned',return_reason='Practice correction',returned_at=now() WHERE period_id=$1",[testPeriod.id]);
    await login(ids.user);await db.query('UPDATE task_self_evaluations SET self_progress_score=4 WHERE period_id=$1',[testPeriod.id]);
    await db.query("UPDATE self_evaluation_submissions SET status='submitted',resubmitted_at=now() WHERE period_id=$1",[testPeriod.id]);
    await assert.rejects(db.query('UPDATE task_self_evaluations SET period_id=$1 WHERE period_id=$2',[other.id,testPeriod.id]),/immutable|policy/);
    await login(ids.admin);await db.query("UPDATE assessment_periods SET status='manager_open' WHERE id=$1",[testPeriod.id]);
    await login(ids.manager);await db.query('INSERT INTO task_manager_evaluations(period_id,employee_id,evaluator_id,task_id,manager_progress_score) VALUES($1,$2,$3,$4,4)',[testPeriod.id,'Staff A',ids.manager,ids.b]);
    await db.query('INSERT INTO attribute_manager_evaluations(period_id,employee_id,evaluator_id,criterion_id,manager_score) VALUES($1,$2,$3,$4,5)',[testPeriod.id,'Staff A',ids.manager,criterion]);
    await db.query("INSERT INTO manager_evaluation_submissions(period_id,employee_id,evaluator_id,status,submitted_at) VALUES($1,'Staff A',$2,'submitted',now())",[testPeriod.id,ids.manager]);
    await assert.rejects(db.query('INSERT INTO task_manager_evaluations(period_id,employee_id,evaluator_id,task_id,manager_progress_score) VALUES($1,$2,$3,$4,4)',[testPeriod.id,'Staff B',ids.manager,ids.otherTask]),/policy/);
    await db.query("INSERT INTO assessment_ai_summaries(period_id,employee_id,summary_scope,summary_text,generated_by) VALUES($1,'Staff A','employee_workload','TEST summary',$2)",[testPeriod.id,ids.manager]);
    await login(ids.admin);const imported=(await db.query('INSERT INTO peer_review_imports(period_id) VALUES($1) RETURNING id',[testPeriod.id])).rows[0].id;
    await db.query("INSERT INTO peer_review_results(import_id,period_id,employee_name,employee_id,overall_score) VALUES($1,$2,'Staff A','Staff A',4)",[imported,testPeriod.id]);
    await db.query("INSERT INTO peer_review_summaries(period_id,employee_id,employee_name,reviewer_count,avg_overall_score) VALUES($1,'Staff A','Staff A',1,4)",[testPeriod.id]);
    await assert.rejects(db.query("INSERT INTO peer_review_results(import_id,period_id,employee_name) VALUES($1,$2,'Wrong period')",[imported,other.id]),/same period/);
    await db.query("INSERT INTO assessment_ai_summaries(period_id,employee_id,summary_scope,summary_text) VALUES($1,'Staff A','employee_workload','Other TEST summary')",[other.id]);
    await db.query("UPDATE assessment_periods SET status='completed' WHERE id=$1",[testPeriod.id]);
    const preview=await rpc('test_round_cleanup_preview',['assessment',testPeriod.id]);assert.equal(preview.can_delete,true);
    assert.equal(preview.counts.task_self_evaluations,1);assert.equal(preview.counts.assessment_task_snapshots,3);assert.equal(preview.counts.assessment_ai_summaries,1);
    await assert.rejects(rpc('test_round_cleanup_preview',['assessment',prod.id]),/Production/);
    await rpc('delete_test_round',['assessment',testPeriod.id,testPeriod.title,preview.contents_token]);
    assert.deepEqual((await db.query('SELECT * FROM task_self_evaluations WHERE period_id=$1',[prod.id])).rows,official);
    assert.equal((await db.query('SELECT * FROM assessment_task_snapshots WHERE period_id=$1',[prod.id])).rows.length,1);
    assert.equal((await db.query('SELECT * FROM assessment_ai_summaries WHERE period_id=$1',[other.id])).rows.length,1);
    assert.deepEqual((await db.query('SELECT * FROM tasks ORDER BY id')).rows,tasksBefore);
  }finally{await db.close();}
});

test('AS business fields survive reload, partial return, resubmission, promotion and atomic publication',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3);
  try{
    await db.query("UPDATE tasks SET time_per_occurrence_minutes=45,quantity_unit='document',frequency_count=20,frequency_unit='year',expected_quality='Original quality',service_recipients='Original recipients' WHERE id=$1",[ids.b]);
    await rpc('as_revision_set_period_status',[period.id,'open',0]);
    const request=(await db.query("SELECT * FROM as_revision_requests WHERE employee_id='Staff A'")).rows[0];
    const snapshots=(await db.query('SELECT * FROM assessment_task_snapshots ORDER BY id')).rows;
    await login(ids.user);
    const created=await rpc('as_revision_add_task',[request.id,0,'New official proposal',null,true]);
    let workspace=await rpc('as_revision_workspace',[request.id]);
    const b=workspace.items.find(item=>item.source_task_id===ids.b);
    assert.equal(b.original_business.quantity_unit,'document');assert.equal(b.original_business.frequency_unit,'year');
    assert.equal(b.original_business.time_per_occurrence_minutes,45);
    const quality='ถูกต้องครบถ้วน\nส่งมอบภายในกำหนด';
    const recipients='บุคลากรภายใน\nหน่วยงานภายนอก';
    Object.assign(b.business,{quantity_unit:'occurrence',expected_quality:quality,service_recipients:recipients});
    const promoted=workspace.items.find(item=>item.source_task_id===ids.added);promoted.action='promote';
    Object.assign(promoted.business,{weight:40,quantity_unit:'document',expected_quality:quality,service_recipients:recipients});
    const proposal=workspace.items.find(item=>item.is_new);
    Object.assign(proposal.business,{weight:20,quantity_unit:'person',expected_quality:quality,service_recipients:recipients});
    workspace.items.find(item=>item.source_task_id===ids.c).business.weight=40;
    let saved=await rpc('as_revision_save_draft',[request.id,created.draft_revision,JSON.stringify(workspace.items)]);
    workspace=await rpc('as_revision_workspace',[request.id]);
    const reloaded=workspace.items.find(item=>item.id===b.id);
    assert.equal(reloaded.business.quantity_unit,'occurrence');assert.equal(reloaded.business.frequency_unit,'year');
    assert.equal(reloaded.business.expected_quality,quality);assert.equal(reloaded.business.service_recipients,recipients);
    const helpers=loadTs('utils/asRevision.ts',{'./supabase':{supabase:{}}});
    assert.deepEqual(helpers.validateRevision(workspace.items,workspace.request.baseline).errors,[]);
    for(const field of ['quantity_unit','expected_quality','service_recipients'])assert.ok(helpers.revisionDifferences(reloaded).some(([key])=>key===field));
    await rpc('as_revision_submit',[request.id,saved.draft_revision,true]);
    const version1=(await rpc('as_revision_workspace',[request.id])).versions[0];
    await login(ids.manager);await rpc('as_revision_review',[request.id,workspace.items.find(item=>item.source_task_id===ids.a).id,'approve','',1]);
    await rpc('as_revision_review',[request.id,b.id,'return','Please clarify quality',1]);
    await login(ids.user);workspace=await rpc('as_revision_workspace',[request.id]);
    workspace.items.find(item=>item.id===b.id).business.expected_quality=quality+'\nตรวจทานก่อนส่ง';
    saved=await rpc('as_revision_save_draft',[request.id,workspace.request.draft_revision,JSON.stringify(workspace.items)]);
    await rpc('as_revision_submit',[request.id,saved.draft_revision,true]);
    workspace=await rpc('as_revision_workspace',[request.id]);
    assert.deepEqual(workspace.versions.find(version=>version.version_no===1),version1);
    assert.equal(workspace.items.find(item=>item.id===b.id).business.service_recipients,recipients);
    await login(ids.manager);
    for(const item of workspace.items.filter(item=>item.kind==='original'||item.action==='promote'))await rpc('as_revision_review',[request.id,item.id,'approve','Approved',2]);
    assert.equal((await rpc('as_revision_workspace',[request.id])).request.status,'published');
    await login(ids.admin);
    for(const item of workspace.items.filter(item=>item.id===b.id||item.id===promoted.id||item.id===proposal.id)){
      const live=(await db.query('SELECT * FROM tasks WHERE id=$1',[item.source_task_id])).rows[0];
      for(const field of ['quantity_unit','expected_quality','service_recipients'])assert.equal(live[field],item.business[field]);
      assert.equal(live.task_source,'as_original');
    }
    const liveB=(await db.query('SELECT * FROM tasks WHERE id=$1',[ids.b])).rows[0];
    assert.equal(Number(liveB.time_per_occurrence_minutes),45);assert.equal(Number(liveB.weight),40);
    assert.equal(liveB.as_business_history.at(-1).configuration.business.expected_quality,'Original quality');
    const publication=(await db.query('SELECT * FROM as_revision_publications WHERE request_id=$1',[request.id])).rows[0];
    assert.equal(publication.published_tasks.find(task=>task.id===ids.b).quantity_unit,'occurrence');
    assert.equal(publication.previous_tasks.find(task=>task.id===ids.b).quantity_unit,'document');
    assert.deepEqual((await db.query('SELECT * FROM assessment_task_snapshots ORDER BY id')).rows,snapshots);
  }finally{await db.close();}
});

test('AS business migration preserves old submitted versions, legacy partial returns and hidden time values',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3,true,true,true,false);
  try{
    await db.query('UPDATE tasks SET time_per_occurrence_minutes=90 WHERE id=$1',[ids.b]);
    await rpc('as_revision_set_period_status',[period.id,'open',0]);
    const request=(await db.query("SELECT * FROM as_revision_requests WHERE employee_id='Staff A'")).rows[0];
    await login(ids.user);await rpc('as_revision_submit',[request.id,0,true]);
    const before=await rpc('as_revision_workspace',[request.id]);
    await login(ids.admin);const otherRequest=(await db.query("SELECT * FROM as_revision_requests WHERE employee_id='Staff B'")).rows[0];
    await login(ids.other);await rpc('as_revision_submit',[otherRequest.id,0,true]);
    const otherBefore=await rpc('as_revision_workspace',[otherRequest.id]);
    await db.exec('RESET ROLE');await db.exec(migration('20261110000000_as_revision_business_fields.sql'));
    await login(ids.user);let workspace=await rpc('as_revision_workspace',[request.id]);
    assert.deepEqual(workspace,before);
    assert.equal(Object.hasOwn(workspace.items[0].business,'quantity_unit'),false);
    // An already-submitted legacy version can publish directly, without resubmission/backfill.
    await login(ids.admin);await rpc('as_revision_review',[otherRequest.id,otherBefore.items[0].id,'approve','',1]);
    const otherPublished=await rpc('as_revision_workspace',[otherRequest.id]);
    assert.equal(otherPublished.request.status,'published');assert.deepEqual(otherPublished.versions,otherBefore.versions);
    assert.equal((await db.query('SELECT quantity_unit FROM tasks WHERE id=$1',[ids.otherTask])).rows[0].quantity_unit,null);
    await login(ids.manager);const b=workspace.items.find(item=>item.source_task_id===ids.b);
    await rpc('as_revision_review',[request.id,b.id,'return','New quality details',1]);
    await login(ids.user);workspace=await rpc('as_revision_workspace',[request.id]);
    const changes=structuredClone(workspace.items);
    const edited=changes.find(item=>item.id===b.id);edited.business.expected_quality='รายละเอียดเพิ่มเติม\nตรวจสอบครบถ้วน';
    delete edited.business.time_per_occurrence_minutes;
    const saved=await rpc('as_revision_save_draft',[request.id,workspace.request.draft_revision,JSON.stringify(changes)]);
    workspace=await rpc('as_revision_workspace',[request.id]);
    assert.equal(workspace.items.find(item=>item.id===b.id).business.time_per_occurrence_minutes,90);
    assert.deepEqual(workspace.versions,before.versions);assert.deepEqual(workspace.request.baseline,before.request.baseline);
    await rpc('as_revision_submit',[request.id,saved.draft_revision,true]);
    await login(ids.manager);
    for(const item of workspace.items.filter(item=>item.kind==='original'))await rpc('as_revision_review',[request.id,item.id,'approve','',2]);
    await login(ids.admin);const live=(await db.query('SELECT * FROM tasks WHERE id=$1',[ids.b])).rows[0];
    assert.equal(Number(live.time_per_occurrence_minutes),90);assert.equal(live.quantity_unit,null);
    assert.equal(live.expected_quality,edited.business.expected_quality);
    assert.deepEqual((await rpc('as_revision_workspace',[request.id])).versions.find(version=>version.version_no===1),before.versions[0]);
  }finally{await db.close();}
});

test('AS business validation, late task selection, protected updates and fingerprint conflicts remain enforced',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3);
  try{
    await rpc('as_revision_set_period_status',[period.id,'open',0]);
    const request=(await db.query("SELECT * FROM as_revision_requests WHERE employee_id='Staff A'")).rows[0];
    await login(ids.user);const late=await rpc('create_user_added_tasks',[JSON.stringify([{name:'Late activity',parent_id:ids.b}])]);
    await login(ids.admin);await db.query("UPDATE tasks SET quantity_unit='person',expected_quality='Late quality',service_recipients='Late recipients' WHERE id=$1",[late.id]);
    await login(ids.user);let workspace=await rpc('as_revision_workspace',[request.id]);
    assert.equal(workspace.available_user_added_tasks[0].quantity_unit,'person');
    let saved=await rpc('as_revision_sync_added_tasks',[request.id,0]);
    workspace=await rpc('as_revision_workspace',[request.id]);
    const lateItem=workspace.items.find(item=>item.source_task_id===late.id);lateItem.action='keep';
    assert.equal(lateItem.original_business.expected_quality,'Late quality');assert.equal(lateItem.business.service_recipients,'Late recipients');
    for(const change of [{quantity_unit:'year'},{quantity_unit:''},{quantity_unit:4},{expected_quality:{}},{service_recipients:[]},{time_per_occurrence_minutes:999}]){
      const invalid=structuredClone(workspace.items);Object.assign(invalid.find(item=>item.source_task_id===ids.b).business,change);
      await assert.rejects(rpc('as_revision_save_draft',[request.id,saved.draft_revision,JSON.stringify(invalid)]),/quantity unit|must be text|retained read-only/i);
    }
    for(const field of ['quantity_unit','expected_quality','service_recipients']){
      await assert.rejects(rpc('update_own_as_original_task',[ids.b,JSON.stringify({[field]:'person'})]),/Protected or unknown/);
      assert.equal((await db.query(`UPDATE tasks SET ${field}='person' WHERE id=$1 RETURNING id`,[ids.b])).rows.length,0);
    }
    await db.exec('RESET ROLE');
    await db.exec(`CREATE FUNCTION test_unsafe_new_as_field(task_id uuid) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ UPDATE public.tasks SET expected_quality='Bypass' WHERE id=task_id $$;
      GRANT EXECUTE ON FUNCTION test_unsafe_new_as_field(uuid) TO authenticated;`);
    await login(ids.user);await assert.rejects(rpc('test_unsafe_new_as_field',[ids.b]),/Protected AS fields/);
    await login(ids.other);await assert.rejects(rpc('as_revision_save_draft',[request.id,saved.draft_revision,JSON.stringify(workspace.items)]),/Only the owner/);
    await login(ids.manager);await assert.rejects(rpc('as_revision_save_draft',[request.id,saved.draft_revision,JSON.stringify(workspace.items)]),/Only the owner/);
    await login(ids.user);saved=await rpc('as_revision_save_draft',[request.id,saved.draft_revision,JSON.stringify(workspace.items)]);
    await rpc('as_revision_submit',[request.id,saved.draft_revision,true]);
    await login(ids.admin);await db.query("UPDATE tasks SET expected_quality='Concurrent admin change' WHERE id=$1",[ids.b]);
    await assert.rejects(db.query("UPDATE tasks SET quantity_unit='unsupported' WHERE id=$1",[ids.b]),/tasks_quantity_unit_check/);
    await login(ids.manager);const originals=workspace.items.filter(item=>item.kind==='original');
    for(const item of originals.slice(0,-1))await rpc('as_revision_review',[request.id,item.id,'approve','',1]);
    await assert.rejects(rpc('as_revision_review',[request.id,originals.at(-1).id,'approve','',1]),/business\/ownership\/hierarchy conflict/);
    assert.equal((await rpc('as_revision_workspace',[request.id])).publication,null);
    await login(ids.admin);await db.query('UPDATE tasks SET expected_quality=NULL WHERE id=$1',[ids.b]);
    await login(ids.manager);await rpc('as_revision_review',[request.id,originals.at(-1).id,'approve','',1]);
    await login(ids.admin);const kept=(await db.query('SELECT * FROM tasks WHERE id=$1',[late.id])).rows[0];
    assert.equal(kept.task_source,'user_added');assert.equal(Number(kept.weight),0);assert.equal(kept.quantity_unit,'person');
  }finally{await db.close();}
});

test('upgrading existing submitted revisions backfills immutable sources and preserves versions/live tasks/FK retention',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3,false);
  try{
    await rpc('as_revision_set_period_status',[period.id,'open',0]);const request=(await db.query("SELECT * FROM as_revision_requests WHERE employee_id='Staff A'")).rows[0];
    await login(ids.user);await rpc('as_revision_submit',[request.id,0,true]);const oldWorkspace=await rpc('as_revision_workspace',[request.id]);
    await login(ids.admin);await db.query("UPDATE tasks SET name='Live change after baseline' WHERE id=$1",[ids.added]);
    const before=(await db.query('SELECT * FROM tasks ORDER BY id')).rows;
    await db.exec('RESET ROLE');await db.exec(migration('20261026020000_as_revision_task_selection_and_new_tasks.sql'));
    await login(ids.user);const upgraded=await rpc('as_revision_workspace',[request.id]);assert.deepEqual(upgraded.request.baseline,oldWorkspace.request.baseline);assert.deepEqual(upgraded.versions,oldWorkspace.versions);
    const item=upgraded.items.find(row=>row.source_task_id===ids.added);assert.equal(item.is_new,false);assert.equal(item.existing_task_id,ids.added);assert.equal(item.source_snapshot.name,'Added work');
    await login(ids.admin);assert.deepEqual((await db.query('SELECT * FROM tasks ORDER BY id')).rows,before);
    await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.sub','',false)");await assert.rejects(db.query('DELETE FROM tasks WHERE id=$1',[ids.added]),/foreign key/);
  }finally{await db.close();}
});

test('new revision proposals and late added selections remain draft-only, publish once and never enter old assessments',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3);
  try{
    await rpc('as_revision_set_period_status',[period.id,'open',0]);
    const request=(await db.query("SELECT * FROM as_revision_requests WHERE employee_id='Staff A'")).rows[0];
    await login(ids.user);
    const late=await rpc('create_user_added_tasks',[JSON.stringify([{name:'Created after opening',parent_id:ids.b,progress:20}])]);
    let workspace=await rpc('as_revision_workspace',[request.id]);
    assert.equal(workspace.available_user_added_tasks.length,1);assert.equal(workspace.available_user_added_tasks[0].id,late.id);
    const synced=await rpc('as_revision_sync_added_tasks',[request.id,0]);assert.equal(synced.draft_revision,1);
    assert.equal((await rpc('as_revision_sync_added_tasks',[request.id,1])).draft_revision,1);
    await assert.rejects(rpc('as_revision_add_task',[request.id,0,'Stale',null,true]),/Draft changed/);
    await assert.rejects(rpc('as_revision_add_task',[request.id,1,'Wrong parent',ids.otherTask,false]),/own revision/);
    await assert.rejects(rpc('as_revision_add_task',[request.id,1,'Missing parent',null,false]),/own revision/);
    await login(ids.admin);const tasksBefore=(await db.query('SELECT * FROM tasks ORDER BY id')).rows;
    await login(ids.user);
    let saved=await rpc('as_revision_add_task',[request.id,1,'New official AS',null,true]);
    saved=await rpc('as_revision_add_task',[request.id,saved.draft_revision,'New supporting work',ids.b,false]);
    saved=await rpc('as_revision_add_task',[request.id,saved.draft_revision,'Not carried forward',null,true]);
    workspace=await rpc('as_revision_workspace',[request.id]);assert.deepEqual(workspace.request.baseline,request.baseline);
    const proposal=workspace.items.find(item=>item.business.name==='New official AS');
    const supporting=workspace.items.find(item=>item.business.name==='New supporting work');
    const excluded=workspace.items.find(item=>item.business.name==='Not carried forward');
    assert.equal(proposal.is_new,true);assert.equal(proposal.existing_task_id,null);assert.deepEqual(proposal.original_business,{});
    proposal.business.weight=20;workspace.items.find(item=>item.source_task_id===ids.c).business.weight=40;
    workspace.items.find(item=>item.source_task_id===late.id).action='keep';
    workspace.items.find(item=>item.source_task_id===ids.added).action='keep';excluded.action='exclude';
    const validation=loadTs('utils/asRevision.ts',{'./supabase':{supabase:{}}}).validateRevision(workspace.items,workspace.request.baseline);assert.deepEqual(validation.errors,[]);assert.equal(validation.total,100);
    saved=await rpc('as_revision_save_draft',[request.id,saved.draft_revision,JSON.stringify(workspace.items)]);
    await rpc('as_revision_submit',[request.id,saved.draft_revision,true]);
    await assert.rejects(rpc('as_revision_add_task',[request.id,saved.draft_revision,'Locked',null,true]),/Only the owner/);
    await login(ids.admin);assert.deepEqual((await db.query('SELECT * FROM tasks ORDER BY id')).rows,tasksBefore);
    await login(ids.manager);const required=workspace.items.filter(item=>['original','promote'].includes(item.action));
    for(const item of required.slice(0,-1))await rpc('as_revision_review',[request.id,item.id,'approve','Approved',1]);
    await login(ids.admin);await db.query("INSERT INTO tasks(id,name,assignee,weight) VALUES($1,'Conflicting planned ID','Staff B',0)",[proposal.source_task_id]);
    await login(ids.manager);await assert.rejects(rpc('as_revision_review',[request.id,required.at(-1).id,'approve','Final',1]),/planned new task ID/);
    assert.equal((await rpc('as_revision_workspace',[request.id])).publication,null);
    await login(ids.admin);assert.equal((await db.query('SELECT * FROM tasks WHERE id=$1',[supporting.source_task_id])).rows.length,0);
    await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.sub','',false)");await db.query('DELETE FROM tasks WHERE id=$1',[proposal.source_task_id]);
    await login(ids.manager);await rpc('as_revision_review',[request.id,required.at(-1).id,'approve','Final',1]);
    workspace=await rpc('as_revision_workspace',[request.id]);assert.equal(workspace.request.status,'published');
    await login(ids.admin);const tasksAfter=(await db.query('SELECT * FROM tasks ORDER BY id')).rows;
    assert.equal(tasksAfter.length,tasksBefore.length+2);assert.equal(tasksAfter.some(task=>task.id===excluded.source_task_id),false);
    const official=tasksAfter.find(task=>task.id===proposal.source_task_id);assert.equal(official.task_source,'as_original');assert.equal(Number(official.weight),20);assert.equal(official.counts_toward_assessment,true);assert.equal(Number(official.progress),0);assert.equal(official.status,'To Do');
    const activity=tasksAfter.find(task=>task.id===supporting.source_task_id);assert.equal(activity.task_source,'user_added');assert.equal(Number(activity.weight),0);assert.equal(activity.counts_toward_assessment,false);assert.equal(activity.include_in_ai_summary,true);assert.equal(activity.parent_id,ids.b);assert.equal(activity.assignee,'Staff A');
    assert.equal(workspace.items.find(item=>item.id===proposal.id).existing_task_id,official.id);
    const history=loadTs('utils/asRevisionHistory.ts');
    const oldTasks=history.tasksAtAssessmentPeriod(tasksAfter,{self_start_at:new Date(Date.parse(workspace.publication.published_at)-1000).toISOString()});
    assert.equal(oldTasks.some(task=>task.id===official.id||task.id===activity.id),false);assert.equal(Number(oldTasks.find(task=>task.id===ids.c).weight),60);
    assert.equal(history.tasksAtAssessmentPeriod([official],{self_start_at:new Date(Date.parse(workspace.publication.published_at)+1000).toISOString()}).length,1);
    assert.deepEqual((await db.query('SELECT task_id,weight FROM assessment_task_snapshots ORDER BY task_id')).rows,[{task_id:ids.b,weight:'40'},{task_id:ids.c,weight:'60'}]);
    await rpc('as_revision_publish',[request.id,1]);assert.equal((await db.query('SELECT * FROM tasks')).rows.length,tasksAfter.length);
    await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.sub','',false)");
    await assert.rejects(db.query('DELETE FROM tasks WHERE id=$1',[official.id]),/foreign key/);
  }finally{await db.close();}
});

test('draft additions enforce ownership, window and whole-return scope while submitted versions remain immutable',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3);
  try{
    const opened=await rpc('as_revision_set_period_status',[period.id,'open',0]);const request=(await db.query("SELECT * FROM as_revision_requests WHERE employee_id='Staff A'")).rows[0];
    for(const actor of [ids.other,ids.manager,ids.admin]){await login(actor);await assert.rejects(rpc('as_revision_add_task',[request.id,0,'Not mine',null,true]),/Only the owner/);await assert.rejects(rpc('as_revision_sync_added_tasks',[request.id,0]),/Only the owner/);}
    await db.exec('RESET ROLE;SET ROLE anon');await assert.rejects(rpc('as_revision_add_task',[request.id,0,'Anonymous',null,true]),/permission denied/);
    await login(ids.user);await rpc('as_revision_submit',[request.id,0,true]);
    let workspace=await rpc('as_revision_workspace',[request.id]);const version=workspace.versions[0];
    await login(ids.manager);await rpc('as_revision_review',[request.id,workspace.items[0].id,'return','Correct this item',1]);
    await login(ids.user);workspace=await rpc('as_revision_workspace',[request.id]);
    await assert.rejects(rpc('as_revision_add_task',[request.id,workspace.request.draft_revision,'Partial scope',null,true]),/whole configuration/);
    await login(ids.user);await rpc('as_revision_submit',[request.id,workspace.request.draft_revision,true]);
    await login(ids.manager);await rpc('as_revision_review',[request.id,null,'return','Rework full AS',2]);
    await login(ids.admin);await rpc('as_revision_set_period_status',[period.id,'closed',opened.revision]);
    await login(ids.user);workspace=await rpc('as_revision_workspace',[request.id]);await assert.rejects(rpc('as_revision_add_task',[request.id,workspace.request.draft_revision,'Closed window',null,true]),/Only the owner/);
    await login(ids.admin);await rpc('as_revision_admin_exception',[request.id,'extend','Allow new job','2099-01-01']);
    await login(ids.user);workspace=await rpc('as_revision_workspace',[request.id]);await rpc('as_revision_add_task',[request.id,workspace.request.draft_revision,'Allowed after return',null,true]);
    workspace=await rpc('as_revision_workspace',[request.id]);assert.deepEqual(workspace.versions.find(row=>row.version_no===1),version);assert.equal(workspace.items.find(item=>item.business.name==='Allowed after return').review_status,'returned');
  }finally{await db.close();}
});

test('period deletion eligibility rejects open periods and every existing request, including cancelled history',()=>{
  const {canDeleteRevisionPeriod}=loadTs('utils/asRevision.ts',{'./supabase':{supabase:{}}});
  assert.equal(canDeleteRevisionPeriod({id:'p',status:'draft'},[]),true);
  assert.equal(canDeleteRevisionPeriod({id:'p',status:'closed'},[{period_id:'other'}]),true);
  assert.equal(canDeleteRevisionPeriod({id:'p',status:'open'},[]),false);
  assert.equal(canDeleteRevisionPeriod({id:'p',status:'draft'},[{period_id:'p',status:'cancelled'}]),false);
});

test('admin deletion is version-checked, serialized with opening, and never deletes revision/task history',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3);
  try {
    const tasksBefore=(await db.query('SELECT * FROM tasks ORDER BY id')).rows;
    for(const user of [ids.user,ids.manager]){await login(user);await assert.rejects(rpc('as_revision_delete_period',[period.id,0]),/Only admins/);}
    await db.exec('RESET ROLE;SET ROLE anon');await assert.rejects(rpc('as_revision_delete_period',[period.id,0]),/permission denied/);
    await login(ids.admin);await assert.rejects(db.query('DELETE FROM as_revision_periods WHERE id=$1',[period.id]),/permission denied/);
    await assert.rejects(rpc('as_revision_delete_period',[period.id,null]),/Period changed/);
    const changed=await rpc('as_revision_save_period',[period.id,JSON.stringify({...period,title:'Updated title'}),0]);
    await assert.rejects(rpc('as_revision_delete_period',[period.id,0]),/Period changed/);
    assert.equal(await rpc('as_revision_delete_period',[period.id,changed.revision]),period.id);
    await assert.rejects(rpc('as_revision_delete_period',[period.id,changed.revision]),/Period not found/);
    const next=await rpc('as_revision_save_period',[null,JSON.stringify({...period,title:'Keep history'}),0]);
    const opened=await rpc('as_revision_set_period_status',[next.id,'open',0]);
    const requests=(await db.query('SELECT * FROM as_revision_requests ORDER BY id')).rows;
    const items=(await db.query('SELECT * FROM as_revision_items ORDER BY id')).rows;
    await assert.rejects(rpc('as_revision_delete_period',[next.id,opened.revision]),/Cannot delete/);
    const closed=await rpc('as_revision_set_period_status',[next.id,'closed',opened.revision]);
    for(const request of requests)await rpc('as_revision_admin_exception',[request.id,'cancel','No longer needed',null]);
    await assert.rejects(rpc('as_revision_delete_period',[next.id,closed.revision]),/Cannot delete/);
    assert.deepEqual((await db.query('SELECT * FROM tasks ORDER BY id')).rows,tasksBefore);
    assert.deepEqual((await db.query('SELECT * FROM as_revision_items ORDER BY id')).rows,items);
    assert.equal((await db.query('SELECT * FROM as_revision_requests')).rows.length,requests.length);
    const empty=await rpc('as_revision_save_period',[null,JSON.stringify({...period,title:'Empty closed'}),0]);
    const emptyClosed=await rpc('as_revision_set_period_status',[empty.id,'closed',0]);
    assert.equal(await rpc('as_revision_delete_period',[empty.id,emptyClosed.revision]),empty.id);
  }finally{await db.close();}
});

test('closed unpublished cleanup deletes only its revision tree and releases employee eligibility without touching tasks or assessments',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3);
  try{
    await rpc('as_revision_set_period_status',[period.id,'open',0]);
    const requests=(await db.query('SELECT * FROM as_revision_requests ORDER BY id')).rows;
    const employee=requests.find(row=>row.employee_id==='Staff A');const other=requests.find(row=>row.employee_id==='Staff B');
    await login(ids.user);await rpc('as_revision_add_task',[employee.id,0,'Draft only activity',ids.b,false]);
    await rpc('as_revision_submit',[employee.id,1,true]);
    await login(ids.admin);await rpc('as_revision_review',[employee.id,null,'return','Test correction',1]);
    await login(ids.user);let workspace=await rpc('as_revision_workspace',[employee.id]);
    await rpc('as_revision_submit',[employee.id,workspace.request.draft_revision,true]);
    await login(ids.admin);await rpc('as_revision_admin_exception',[other.id,'cancel','Move to separate test period',null]);
    const separate=await rpc('as_revision_save_period',[null,JSON.stringify({...period,title:'Keep this period',eligible_profile_ids:[ids.other]}),0]);
    await rpc('as_revision_set_period_status',[separate.id,'open',0]);
    const unrelatedRequests=(await db.query('SELECT * FROM as_revision_requests WHERE period_id=$1 ORDER BY id',[separate.id])).rows;
    const unrelatedItems=(await db.query('SELECT * FROM as_revision_items WHERE request_id=$1 ORDER BY id',[unrelatedRequests[0].id])).rows;
    const tasksBefore=(await db.query('SELECT * FROM tasks ORDER BY id')).rows;
    const snapshotsBefore=(await db.query('SELECT * FROM assessment_task_snapshots ORDER BY id')).rows;
    await db.exec(`RESET ROLE; CREATE TABLE task_self_evaluations(id integer PRIMARY KEY,answer jsonb);
      INSERT INTO task_self_evaluations VALUES(1,'{"score":5}');
      CREATE TABLE attribute_self_evaluations(id integer PRIMARY KEY,answer jsonb);
      INSERT INTO attribute_self_evaluations VALUES(1,'{"score":4}');
      CREATE TABLE self_evaluation_submissions(id integer PRIMARY KEY,status text);
      INSERT INTO self_evaluation_submissions VALUES(1,'submitted');`);
    await login(ids.admin);
    const closed=await rpc('as_revision_set_period_status',[period.id,'closed',1]);
    const preview=await rpc('as_revision_period_deletion_preview',[period.id]);
    assert.equal(preview.can_delete,true);assert.equal(preview.counts.employees,2);
    assert.equal(preview.counts.submitted,1);assert.equal(preview.counts.cancelled,1);assert.equal(preview.counts.versions,2);
    assert.ok(preview.counts.reviews>=4);assert.equal(preview.counts.publications,0);
    assert.equal(await rpc('as_revision_delete_unpublished_period',[period.id,closed.revision,period.title,preview.contents_token]),period.id);
    for(const table of ['as_revision_requests','as_revision_items','as_revision_versions','as_revision_reviews']){
      const rows=(await db.query(`SELECT * FROM ${table} ORDER BY id`)).rows;
      assert.equal(rows.some(row=>row.period_id===period.id||requests.some(request=>request.id===row.request_id)),false,table);
    }
    assert.deepEqual((await db.query('SELECT * FROM as_revision_requests WHERE period_id=$1 ORDER BY id',[separate.id])).rows,unrelatedRequests);
    assert.deepEqual((await db.query('SELECT * FROM as_revision_items WHERE request_id=$1 ORDER BY id',[unrelatedRequests[0].id])).rows,unrelatedItems);
    assert.deepEqual((await db.query('SELECT * FROM tasks ORDER BY id')).rows,tasksBefore);
    assert.deepEqual((await db.query('SELECT * FROM assessment_task_snapshots ORDER BY id')).rows,snapshotsBefore);
    await db.exec('RESET ROLE');assert.equal((await db.query('SELECT count(*)::int AS n FROM as_revision_deletion_guards')).rows[0].n,0);
    assert.deepEqual((await db.query('SELECT * FROM task_self_evaluations')).rows,[{id:1,answer:{score:5}}]);
    assert.deepEqual((await db.query('SELECT * FROM attribute_self_evaluations')).rows,[{id:1,answer:{score:4}}]);
    assert.deepEqual((await db.query('SELECT * FROM self_evaluation_submissions')).rows,[{id:1,status:'submitted'}]);
    await login(ids.admin);
    const fresh=await rpc('as_revision_save_period',[null,JSON.stringify({...period,title:'Fresh employee baseline',eligible_profile_ids:[ids.user]}),0]);
    await rpc('as_revision_set_period_status',[fresh.id,'open',0]);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM as_revision_requests WHERE period_id=$1',[fresh.id])).rows[0].n,1);
    await assert.rejects(rpc('as_revision_delete_unpublished_period',[period.id,closed.revision,period.title,preview.contents_token]),/Period not found/);
  }finally{await db.close();}
});

test('cleanup requires admin, a closed period, exact title and a current preview; append-only/client permissions stay intact',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3);
  try{
    for(const user of [ids.user,ids.manager]){
      await login(user);await assert.rejects(rpc('as_revision_period_deletion_preview',[period.id]),/Only admins/);
      await assert.rejects(rpc('as_revision_delete_unpublished_period',[period.id,0,period.title,'fake']),/Only admins/);
    }
    await db.exec('RESET ROLE;SET ROLE anon');
    await assert.rejects(rpc('as_revision_period_deletion_preview',[period.id]),/permission denied/);
    await assert.rejects(rpc('as_revision_delete_unpublished_period',[period.id,0,period.title,'fake']),/permission denied/);
    await login(ids.admin);let preview=await rpc('as_revision_period_deletion_preview',[period.id]);
    assert.equal(preview.can_delete,false);assert.match(preview.blocked_reason,/Close/);
    await rpc('as_revision_set_period_status',[period.id,'open',0]);
    const request=(await db.query("SELECT * FROM as_revision_requests WHERE employee_id='Staff A'")).rows[0];
    await login(ids.user);await rpc('as_revision_submit',[request.id,0,true]);
    await login(ids.admin);preview=await rpc('as_revision_period_deletion_preview',[period.id]);
    await assert.rejects(rpc('as_revision_delete_unpublished_period',[period.id,1,period.title,preview.contents_token]),/Close/);
    const closed=await rpc('as_revision_set_period_status',[period.id,'closed',1]);preview=await rpc('as_revision_period_deletion_preview',[period.id]);
    await assert.rejects(rpc('as_revision_delete_unpublished_period',[period.id,null,period.title,preview.contents_token]),/Period changed/);
    await assert.rejects(rpc('as_revision_delete_unpublished_period',[period.id,closed.revision,'Wrong title',preview.contents_token]),/exact period title/);
    await assert.rejects(rpc('as_revision_delete_unpublished_period',[period.id,closed.revision,period.title,null]),/Revision data changed/);
    await assert.rejects(db.query('INSERT INTO as_revision_deletion_guards VALUES($1,txid_current(),$2)',[period.id,ids.admin]),/permission denied/);
    for(const table of ['as_revision_versions','as_revision_reviews','as_revision_items','as_revision_requests'])await assert.rejects(db.query(`DELETE FROM ${table}`),/permission denied/);
    await db.exec('RESET ROLE');
    for(const table of ['as_revision_versions','as_revision_reviews']){
      await assert.rejects(db.query(`DELETE FROM ${table} WHERE request_id=$1`,[request.id]),/append-only/);
      await assert.rejects(db.query(`UPDATE ${table} SET request_id=request_id WHERE request_id=$1`,[request.id]),/append-only/);
    }
    await login(ids.admin);
    // Comments do not bump period.revision or request.draft_revision, but must invalidate the preview.
    await rpc('as_revision_review',[request.id,null,'comment','Added after preview',1]);
    await assert.rejects(rpc('as_revision_delete_unpublished_period',[period.id,closed.revision,period.title,preview.contents_token]),/Revision data changed/);
    preview=await rpc('as_revision_period_deletion_preview',[period.id]);
    const item=(await rpc('as_revision_workspace',[request.id])).items.find(row=>row.action==='original');
    await rpc('as_revision_review',[request.id,item.id,'approve','Partial approval',1]);
    await assert.rejects(rpc('as_revision_delete_unpublished_period',[period.id,closed.revision,period.title,preview.contents_token]),/Revision data changed/);
    preview=await rpc('as_revision_period_deletion_preview',[period.id]);
    await rpc('as_revision_set_period_status',[period.id,'open',closed.revision]);
    await assert.rejects(rpc('as_revision_delete_unpublished_period',[period.id,closed.revision,period.title,preview.contents_token]),/Period changed/);
  }finally{await db.close();}
});

test('cleanup never removes a mixed period after one employee publishes, even with misleading request status',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3);
  try{
    await rpc('as_revision_set_period_status',[period.id,'open',0]);
    const request=(await db.query("SELECT * FROM as_revision_requests WHERE employee_id='Staff A'")).rows[0];
    await login(ids.user);await rpc('as_revision_submit',[request.id,0,true]);
    await login(ids.admin);const closed=await rpc('as_revision_set_period_status',[period.id,'closed',1]);
    const before=await rpc('as_revision_period_deletion_preview',[period.id]);assert.equal(before.can_delete,true);
    const workspace=await rpc('as_revision_workspace',[request.id]);
    for(const item of workspace.items.filter(item=>item.action==='original'))await rpc('as_revision_review',[request.id,item.id,'approve','',1]);
    let preview=await rpc('as_revision_period_deletion_preview',[period.id]);
    assert.equal(preview.can_delete,false);assert.equal(preview.counts.published,1);assert.equal(preview.counts.publications,1);
    const tasks=(await db.query('SELECT * FROM tasks ORDER BY id')).rows;
    await assert.rejects(rpc('as_revision_delete_unpublished_period',[period.id,closed.revision,period.title,before.contents_token]),/published/);
    await db.exec('RESET ROLE');await assert.rejects(db.query('DELETE FROM as_revision_publications WHERE request_id=$1',[request.id]),/append-only/);
    await db.query("UPDATE as_revision_requests SET status='cancelled',published_at=NULL,published_by=NULL WHERE id=$1",[request.id]);
    await login(ids.admin);preview=await rpc('as_revision_period_deletion_preview',[period.id]);
    assert.equal(preview.can_delete,false);assert.equal(preview.counts.publications,1);
    await assert.rejects(rpc('as_revision_delete_unpublished_period',[period.id,closed.revision,period.title,preview.contents_token]),/publication history/);
    assert.deepEqual((await db.query('SELECT * FROM tasks ORDER BY id')).rows,tasks);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM as_revision_requests WHERE period_id=$1',[period.id])).rows[0].n,2);
  }finally{await db.close();}
});

test('cleanup refuses linked live tasks and rolls back all history deletions if any dependency blocks it',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3);
  try{
    await rpc('as_revision_set_period_status',[period.id,'open',0]);
    const request=(await db.query("SELECT * FROM as_revision_requests WHERE employee_id='Staff A'")).rows[0];
    await login(ids.user);await rpc('as_revision_submit',[request.id,0,true]);await login(ids.admin);
    const closed=await rpc('as_revision_set_period_status',[period.id,'closed',1]);
    await db.exec("RESET ROLE;SELECT set_config('request.jwt.claim.sub','',false)");
    await db.query('UPDATE tasks SET as_revision_request_id=$1 WHERE id=$2',[request.id,ids.a]);
    await login(ids.admin);let preview=await rpc('as_revision_period_deletion_preview',[period.id]);
    assert.equal(preview.can_delete,false);assert.match(preview.blocked_reason,/live tasks/);
    await assert.rejects(rpc('as_revision_delete_unpublished_period',[period.id,closed.revision,period.title,preview.contents_token]),/live tasks/);
    await db.exec("RESET ROLE;SELECT set_config('request.jwt.claim.sub','',false)");
    await db.query('UPDATE tasks SET as_revision_request_id=NULL WHERE id=$1',[ids.a]);
    await db.exec('CREATE TABLE cleanup_dependency_test(request_id uuid REFERENCES as_revision_requests(id))');
    await db.query('INSERT INTO cleanup_dependency_test VALUES($1)',[request.id]);
    const tables=['as_revision_periods','as_revision_requests','as_revision_items','as_revision_versions','as_revision_reviews','tasks','assessment_task_snapshots'];
    const before={};for(const table of tables)before[table]=(await db.query(`SELECT * FROM ${table} ORDER BY id`)).rows;
    await login(ids.admin);preview=await rpc('as_revision_period_deletion_preview',[period.id]);assert.equal(preview.can_delete,true);
    await assert.rejects(rpc('as_revision_delete_unpublished_period',[period.id,closed.revision,period.title,preview.contents_token]),/foreign key/);
    await db.exec('RESET ROLE');
    for(const table of tables)assert.deepEqual((await db.query(`SELECT * FROM ${table} ORDER BY id`)).rows,before[table],table);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM as_revision_deletion_guards')).rows[0].n,0);
    await assert.rejects(db.query('DELETE FROM as_revision_versions WHERE request_id=$1',[request.id]),/append-only/);
    await db.exec('DROP TABLE cleanup_dependency_test');await login(ids.admin);
    preview=await rpc('as_revision_period_deletion_preview',[period.id]);
    assert.equal(await rpc('as_revision_delete_unpublished_period',[period.id,closed.revision,period.title,preview.contents_token]),period.id);
  }finally{await db.close();}
});

test('AS revision employee choices exclude inactive users but retain legacy/null activation flags',()=>{
  const {isEligibleRevisionEmployee}=loadTs('utils/asRevision.ts',{'./supabase':{supabase:{}}});
  for(const flag of [undefined,null,true])assert.equal(isEligibleRevisionEmployee({role:'user',is_active:flag}),true);
  assert.equal(isEligibleRevisionEmployee({role:'user',is_active:false}),false);
  for(const role of ['admin','manager'])assert.equal(isEligibleRevisionEmployee({role,is_active:true}),false);
  assert.match(fs.readFileSync('components/as-revisions/AsRevision.tsx','utf8'),/setPeople\(u\.filter\(isEligibleRevisionEmployee\)\)/);
});

test('opening skips inactive employees for team and explicit eligibility, including stale saved choices',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3);
  try{
    await db.exec('RESET ROLE');
    await db.exec('ALTER TABLE profiles ADD COLUMN is_active boolean DEFAULT true');
    await db.query('UPDATE profiles SET is_active=false WHERE id=$1',[ids.other]);
    await db.query("INSERT INTO profiles(id,display_name,role,team_id,is_active) VALUES('10000000-0000-0000-0000-000000000005','Inactive without AS','user',$1,false)",[ids.team]);
    // No task for this explicitly selected inactive employee: opening previously failed here.
    const config={...period,eligible_profile_ids:[ids.other,'10000000-0000-0000-0000-000000000005'],eligible_team_ids:[ids.team]};
    await login(ids.admin);const saved=await rpc('as_revision_save_period',[period.id,JSON.stringify(config),period.revision]);
    const before=(await db.query('SELECT * FROM tasks ORDER BY id')).rows;
    await login(ids.manager);await assert.rejects(rpc('as_revision_set_period_status',[period.id,'open',saved.revision]),/Only admins/);
    await login(ids.admin);const opened=await rpc('as_revision_set_period_status',[period.id,'open',saved.revision]);
    assert.equal(opened.status,'open');
    const requests=(await db.query('SELECT * FROM as_revision_requests')).rows;assert.equal(requests.length,1);assert.equal(requests[0].employee_profile_id,ids.user);
    assert.deepEqual((await db.query('SELECT * FROM tasks ORDER BY id')).rows,before);
    const baseline=requests[0].baseline;
    await db.exec('RESET ROLE');await db.query('UPDATE profiles SET is_active=false WHERE id=$1',[ids.user]);await login(ids.admin);
    const closed=await rpc('as_revision_set_period_status',[period.id,'closed',opened.revision]);
    await rpc('as_revision_set_period_status',[period.id,'open',closed.revision]);
    assert.deepEqual((await db.query('SELECT baseline FROM as_revision_requests')).rows,[{baseline}]);
  }finally{await db.close();}
});

test('opening still rejects active employees without AS and rolls back when no active employee remains',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3);
  try{
    await db.exec('RESET ROLE');await db.exec('ALTER TABLE profiles ADD COLUMN is_active boolean');
    await db.query("INSERT INTO profiles(id,display_name,role,team_id,is_active) VALUES('10000000-0000-0000-0000-000000000005','Active without AS','user',$1,true)",[ids.team]);
    await login(ids.admin);
    const config={...period,eligible_profile_ids:[],eligible_team_ids:[ids.team]};
    const saved=await rpc('as_revision_save_period',[period.id,JSON.stringify(config),period.revision]);
    await assert.rejects(rpc('as_revision_set_period_status',[period.id,'open',saved.revision]),/Active without AS has no original AS jobs/);
    assert.equal((await db.query('SELECT * FROM as_revision_requests')).rows.length,0);
    await db.exec('RESET ROLE');await db.exec("UPDATE profiles SET is_active=false WHERE role='user'");await login(ids.admin);
    await assert.rejects(rpc('as_revision_set_period_status',[period.id,'open',saved.revision]),/No active eligible employees/);
    const unchanged=(await db.query('SELECT status,revision FROM as_revision_periods WHERE id=$1',[period.id])).rows[0];assert.equal(unchanged.status,'draft');assert.equal(unchanged.revision,saved.revision);
    await db.exec('RESET ROLE');await db.query('UPDATE profiles SET is_active=NULL WHERE id=$1',[ids.user]);await login(ids.admin);
    await rpc('as_revision_set_period_status',[period.id,'open',saved.revision]);
    assert.equal((await db.query('SELECT employee_profile_id FROM as_revision_requests')).rows[0].employee_profile_id,ids.user);
  }finally{await db.close();}
});

test('revision feedback respects current version, return scope and immutable history',()=>{
  const {makeWorkspace,ids:fixtureIds}=require('./fixtures/as-revision-ui.cjs');
  const helpers=loadTs('utils/asRevisionFeedback.ts');
  const workspace=makeWorkspace();const before=structuredClone(workspace);
  const feedback=helpers.currentRevisionFeedback(workspace);
  assert.deepEqual(feedback.returnedItems.map(item=>item.id),[workspace.items[1].id]);
  assert.equal(feedback.overallReturn,undefined);
  assert.equal(feedback.itemReturns.get(workspace.items[1].id).id,'event-5');
  assert.equal(feedback.itemReturns.has(workspace.items[0].id),false);
  assert.equal(feedback.overallComment.id,'event-4');
  const timeline=helpers.revisionReviewTimeline(workspace);
  assert.deepEqual(timeline.map(entry=>entry.id),['event-1','event-2','event-3','event-4','event-5','event-6']);
  assert.equal(timeline[1].version.version_no,1);
  assert.deepEqual(workspace,before);
  workspace.reviews.push({...workspace.reviews[4],id:'legacy',version_id:null,comment:'Unlinked return',created_at:'2026-12-04T10:00:00Z'});
  assert.equal(helpers.currentRevisionFeedback(workspace).itemReturns.get(workspace.items[1].id).id,'event-5');
  assert.equal(helpers.revisionReviewTimeline(workspace).at(-1).version,undefined);
  workspace.versions.find(version=>version.id===fixtureIds.v2).items[1].business.name='Name at submission';
  workspace.items[1].business.name='Unsaved rename';
  assert.equal(helpers.revisionReviewTimeline(workspace).find(entry=>entry.id==='event-5').item.business.name,'Name at submission');
  workspace.request.status='submitted';
  assert.equal(helpers.currentRevisionFeedback(workspace).returnedItems.length,0);
  assert.equal(helpers.currentRevisionFeedback(workspace).itemReturns.size,0);
  workspace.request.current_version=3;
  assert.equal(helpers.currentRevisionFeedback(workspace).overallComment,undefined);
});

test('overall and task returns use latest matching scope; ordinary comments never imply return',()=>{
  const {makeWorkspace}=require('./fixtures/as-revision-ui.cjs');
  const helpers=loadTs('utils/asRevisionFeedback.ts');const workspace=makeWorkspace({overall:true});
  let feedback=helpers.currentRevisionFeedback(workspace);
  assert.equal(feedback.returnedItems.length,3);assert.equal(feedback.overallReturn.id,'event-5');
  assert.ok([...feedback.itemReturns.values()].every(event=>event.id==='event-5'));
  workspace.reviews.push({...workspace.reviews[4],id:'new-specific',item_id:workspace.items[1].id,created_at:'2026-12-04T10:00:00Z'});
  feedback=helpers.currentRevisionFeedback(workspace);
  assert.equal(feedback.itemReturns.get(workspace.items[1].id).id,'new-specific');
  assert.equal(feedback.itemReturns.get(workspace.items[0].id).id,'event-5');
  workspace.items[0].review_status='approved';
  assert.equal(helpers.currentRevisionFeedback(workspace).itemReturns.has(workspace.items[0].id),false);
  workspace.request.status='submitted';workspace.reviews=workspace.reviews.filter(event=>event.action==='comment');
  feedback=helpers.currentRevisionFeedback(workspace);assert.equal(feedback.returnedItems.length,0);assert.equal(feedback.overallReturn,undefined);
  const noEvents={...workspace,reviews:[]};
  assert.equal(helpers.revisionReviewTimeline(noEvents).length,2);
  assert.equal(helpers.revisionActionLabel('publish',true),'Test AS simulated');
  assert.equal(helpers.revisionActionLabel('publish',false),'AS published');
});

test('return widgets render reasons, timestamps, permitted names, links and complete chronological history',()=>{
  const {makeWorkspace,ids:fixtureIds}=require('./fixtures/as-revision-ui.cjs');
  const workspace=makeWorkspace();const widgets=loadTs('components/as-revisions/RevisionFeedback.tsx');
  const {renderToStaticMarkup}=require('react-dom/server');
  let chosen;const summary=widgets.ReturnedSummary({workspace,names:{},onTask:item=>chosen=item});
  const html=renderToStaticMarkup(summary);
  assert.match(html,/Returned for Revision/);assert.match(html,/1<!-- --> งานที่ต้องแก้ไข|1<\/strong> งานที่ต้องแก้ไข/);
  assert.doesNotMatch(html,/OLD feedback/);
  const link=uiElements(summary).find(node=>node.type==='a');let prevented=false;
  link.props.onClick({preventDefault(){prevented=true;}});
  assert.ok(prevented);assert.equal(chosen.id,workspace.items[1].id);assert.equal(link.props.href,'#'+widgets.revisionTaskAnchor(chosen.id));
  const reason=renderToStaticMarkup(widgets.TaskReturnFeedback({event:workspace.reviews[4],names:{[fixtureIds.manager]:'Manager A'}}));
  assert.match(reason,/Task return reason/);assert.match(reason,/Manager A/);assert.match(reason,/datetime="2026-12-03T09:00:00Z"/i);
  const history=renderToStaticMarkup(widgets.RevisionHistory({workspace,names:{}}));
  assert.match(history,/OLD feedback/);assert.match(history,/Previous version/);assert.match(history,/Name unavailable/);
  assert.match(history,/Task:/);assert.match(history,/Overall/);assert.match(history,/Comment added/);
  assert.ok(history.indexOf('OLD feedback')<history.indexOf('ความคิดเห็นเพิ่มเติม'));
  assert.match(renderToStaticMarkup(widgets.TaskReturnFeedback({names:{},returned:true})),/No version-linked return reason/);
});

function uiHarness(workspace,profile,props,options={}){
  const slots=[];let cursor=0;let effects=[];const calls=[];const routes=[];const queries=[];
  const hooks={useState(initial){const index=cursor++;if(!slots[index])slots[index]={value:typeof initial==='function'?initial():initial};return [slots[index].value,value=>{slots[index].value=typeof value==='function'?value(slots[index].value):value;}];},
    useEffect(fn,deps){const index=cursor++;if(!slots[index]||deps.some((value,i)=>value!==slots[index].deps[i])){slots[index]={deps};effects.push(fn);}}};
  const client={auth:{getUser:async()=>({data:{user:{id:profile.id}}})},from(table){const filters={};return {select(){return this;},eq(key,value){filters[key]=value;return this;},in(key,values){filters[key]=values;return this;},order(){return this;},range(){return this;},maybeSingle:async()=>({data:profile}),then(resolve){queries.push({table,filters});return Promise.resolve(options.queryErrors?.[table]?{error:{message:options.queryErrors[table]}}:{data:options.rows?.[table]??[]}).then(resolve);}};},
    async rpc(name,args){calls.push({name,args});if(name==='as_revision_save_draft'){workspace.items=workspace.items.map(item=>({...item,...args.item_changes.find(change=>change.id===item.id)}));workspace.request.draft_revision++;}
      if(name==='as_revision_employee_inbox_metadata'){
        if(options.metadataError)return {error:{message:options.metadataError}};
        const periods=options.rows?.as_revision_periods??[];
        const own=(options.rows?.as_revision_requests??[]).filter(request=>request.employee_profile_id===profile.id);
        return {data:options.inboxMetadata??{has_periods:periods.length>0,periods,request_editability:Object.fromEntries(own.map(request=>[request.id,true])),own_request_count:own.length,server_now:'2026-12-04T00:00:00Z'}};
      }
      if(name==='as_revision_add_task'){workspace.items.push({id:'new-proposal',request_id:workspace.request.id,source_task_id:'new-planned-id',parent_task_id:args.target_parent_id,kind:'user_added',action:args.make_official?'promote':'keep',is_new:true,original_business:{},business:{name:args.job_name,weight:0,start_date:null,end_date:null,is_recurring:false,priority:'Medium'},review_status:'pending'});workspace.request.draft_revision++;}
      if(name==='as_revision_sync_added_tasks'){for(const {id,parent_id,...business} of workspace.available_user_added_tasks??[])workspace.items.push({id:id+'-item',source_task_id:id,parent_task_id:parent_id,kind:'user_added',action:'exclude',original_business:business,business,review_status:'pending'});workspace.available_user_added_tasks=[];workspace.request.draft_revision++;}
      if(name==='as_revision_delete_period')return options.deleteError?{error:{message:options.deleteError}}:{data:args.target_period_id};
      if(name==='as_revision_period_deletion_preview')return options.previewError?{error:{message:options.previewError}}:{data:structuredClone(options.deletionPreview)};
      if(name==='as_revision_delete_unpublished_period')return options.cleanupError?{error:{message:options.cleanupError}}:{data:args.target_period_id};
      return {data:name==='as_revision_workspace'?structuredClone(workspace):workspace.request};}};
  const router={replace(path){routes.push(path);},push(path){routes.push(path);}};
  const Component=loadTs('components/as-revisions/AsRevision.tsx',{react:{...require('react'),...hooks},'next/link':{__esModule:true,default:props=>require('react').createElement('a',props)},'next/navigation':{useParams:()=>options.params??({request_id:workspace.request.id}),useRouter:()=>router},'../../utils/supabase':{supabase:client},'../utils/supabase':{supabase:client},'./supabase':{supabase:client}})[options.component??'RevisionWorkspacePage'];
  return {calls,routes,queries,render(){cursor=0;const tree=Component(props);const pending=effects;effects=[];pending.forEach(effect=>effect());return tree;}};
}
function uiElements(tree){if(!tree||typeof tree!=='object')return [];if(Array.isArray(tree))return tree.flatMap(uiElements);return [tree,...uiElements(tree.props?.children)];}
function uiText(tree){return tree==null||typeof tree==='boolean'?'':typeof tree!=='object'?String(tree):Array.isArray(tree)?tree.map(uiText).join(''):uiText(tree.props?.children);}
function uiButton(tree,label){return uiElements(tree).find(node=>node.type==='button'&&uiText(node)===label);}
async function settleUi(harness){let tree;for(let i=0;i<8;i++){tree=harness.render();await new Promise(resolve=>setImmediate(resolve));}return tree;}

test('period setup defaults to All Rounds and always retains the selected Test period with one notice',async()=>{
  const {makeWorkspace,profiles}=require('./fixtures/as-revision-ui.cjs');const workspace=makeWorkspace();
  const admin=profiles.find(profile=>profile.role==='admin');
  const draft={...workspace.period,status:'draft'};
  const rows={as_revision_periods:[draft,{...draft,id:'prod',title:'Production',period_type:'production'}],as_revision_requests:[]};
  const list=uiHarness({},admin,{}, {component:'RevisionPeriods',params:{},rows});let tree=await settleUi(list);
  const typeSelect=()=>uiElements(tree).find(node=>node.type==='label'&&uiText(node).startsWith('Period Type')).props.children.find(child=>child?.type==='select');
  assert.equal(typeSelect().props.value,'all');
  assert.equal(uiElements(tree).filter(node=>node.type==='tr'&&node.props.children?.some?.(child=>child?.type==='td')).length,2);
  const detail=uiHarness({},admin,{}, {component:'RevisionPeriods',params:{period_id:draft.id},rows});tree=await settleUi(detail);
  assert.equal(typeSelect().props.value,'test');assert.match(uiText(tree),/Selected Period/);
  assert.equal(uiElements(tree).filter(node=>node.type?.name==='TestRoundNotice'&&node.props.period?.period_type==='test').length,1);
  assert.match(uiText(tree),/เปิดรอบเพื่อบันทึกฐานงาน AS/);
  typeSelect().props.onChange({target:{value:'production'}});tree=detail.render();
  assert.ok(uiElements(tree).some(node=>node.type==='tr'&&node.props['aria-current']==='true'&&uiText(node).includes(draft.title)));
  const employeeTable=uiElements(tree).find(node=>node.type?.name==='RequestTable');
  assert.match(employeeTable.props.emptyMessage,/Open this period to capture/);
  const opened=uiHarness({},admin,{}, {component:'RevisionPeriods',params:{period_id:draft.id},rows:{...rows,as_revision_periods:[{...draft,status:'open'}],as_revision_requests:[workspace.request]}});
  assert.match(uiText(await settleUi(opened)),/Employees \/ requests1/);
});

test('returned workspace keeps other scopes locked, jumps to the correct task and hides actionable feedback on old versions',async()=>{
  const {makeWorkspace,profiles,ids:fixtureIds}=require('./fixtures/as-revision-ui.cjs');
  const workspace=makeWorkspace();const user=profiles.find(profile=>profile.role==='user');
  const oldDocument=global.document;const actions=[];
  global.document={getElementById(id){actions.push(id);return {querySelector(selector){actions.push(selector);return {setAttribute(...args){actions.push(args);}};},scrollIntoView(){actions.push('scroll');},focus(){actions.push('focus');}};}};
  try{
    const harness=uiHarness(workspace,user,{}, {rows:{profiles:[user]}});let tree=await settleUi(harness);
    const task=id=>uiElements(tree).find(node=>node.type==='article'&&node.props['data-revision-task']===id);
    const fields=node=>uiElements(node).filter(child=>child.type==='input'&&child.props.required);
    assert.ok(fields(task(workspace.items[0].source_task_id)).every(input=>input.props.disabled));
    assert.equal(fields(task(workspace.items[1].source_task_id))[0].props.disabled,false);
    assert.equal(uiElements(task(workspace.items[1].source_task_id)).filter(node=>node.type?.name==='TaskReturnFeedback').length,1);
    const summary=uiElements(tree).find(node=>node.type?.name==='ReturnedSummary');
    assert.ok(summary);summary.props.onTask(workspace.items[1]);
    assert.deepEqual(actions,['revision-job-'+workspace.items[1].id,':scope > details',['open',''],'scroll','focus']);
    assert.ok(harness.queries.some(query=>query.table==='profiles'&&Array.isArray(query.filters.id)));
    const version=uiElements(tree).find(node=>node.type==='label'&&uiText(node).startsWith('Version'));
    uiElements(version).find(node=>node.type==='select').props.onChange({target:{value:fixtureIds.v1}});tree=harness.render();
    assert.equal(uiElements(tree).some(node=>node.type?.name==='ReturnedSummary'||node.type?.name==='TaskReturnFeedback'),false);
    assert.ok(uiElements(tree).some(node=>node.type?.name==='RevisionHistory'));
    assert.equal(uiElements(tree).some(node=>node.type==='input'&&node.props.required&&!node.props.disabled),false);
  }finally{global.document=oldDocument;}
});

test('test-round helpers keep default selection official, mark exports and AI, and leave scoring formulas unchanged',()=>{
  const h=loadTs('utils/periodType.ts');
  const production={id:'official',title:'Official',status:'self_open',self_start_at:'2020-01-01'};
  const practice={...production,id:'practice',title:'Practice',period_type:'test',self_start_at:'2026-01-01'};
  assert.deepEqual(h.periodsOfType([production,practice]),[production]);assert.deepEqual(h.periodsOfType([production,practice],'test'),[practice]);
  const assessment=loadTs('utils/assessment.ts');assert.equal(assessment.getCurrentAssessmentPeriod([practice,production]).id,'official');
  assert.equal(assessment.getCurrentAssessmentPeriod([practice]),null);
  assert.deepEqual(h.assessmentExportMetadata(production),{period_title:'Official'});
  assert.match(h.assessmentExportMetadata(practice).period_title,/TEST/);assert.equal(h.assessmentExportMetadata(practice).period_type,'test');
  assert.equal(h.assessmentExportFilename(production),'assessment_summary_official.csv');assert.equal(h.assessmentExportFilename(practice),'TEST_assessment_summary_practice.csv');
  const ai=loadTs('utils/aiSummary.ts');const args={period:production,employeeId:'Staff A',snapshots:[],taskEvaluations:[],supplementaryTasks:[],summaryScope:'employee_workload'};
  assert.doesNotMatch(ai.buildAiSummaryPrompt(args),/TEST ROUND/);assert.match(ai.buildAiSummaryPrompt({...args,period:practice}),/TEST ROUND.*not an official/);
  const scoring=loadTs('utils/scoring.ts');const task={id:'task',name:'AS',weight:100,counts_toward_assessment:true,task_source:'as_original'};
  const answers=[{task_id:'task',self_progress_score:4}];
  const officialScore=scoring.calculateTotalWorkloadContribution(answers,[task],{...production,workload_factor:0.7});
  assert.ok(officialScore>0);
  assert.equal(officialScore,scoring.calculateTotalWorkloadContribution(answers,[task],{...practice,workload_factor:0.7}));
  const ui=loadTs('components/PeriodType.tsx');assert.equal(ui.TestRoundNotice({period:production}),null);
  assert.match(uiText(ui.TestRoundNotice({period:practice})),/TEST/);
  let chosen;const selector=ui.PeriodTypeSelector({value:'production',onChange:value=>chosen=value});
  const options=uiElements(selector).filter(node=>node.type==='input');assert.equal(options.length,2);
  options.find(node=>node.props.value==='test').props.onChange();assert.equal(chosen,'test');
  assert.equal(ui.PeriodTypeSelector({value:'test',disabled:true,onChange(){}}).props.disabled,true);
});

test('Admin/Manager AS inbox retains type, employee, status and team filters; test setup needs no user selection',async()=>{
  const previousWindow=global.window;global.window={addEventListener(){},removeEventListener(){}};
  try{
    const production={id:'production',title:'Production',year:2027,cycle:'Annual',status:'open'};
    const practice={...production,id:'test',title:'Practice',period_type:'test'};
    const rows={as_revision_periods:[production,practice],as_revision_requests:[{id:'prod-request',period_id:'production',employee_id:'Staff A',status:'draft'},{id:'test-request',period_id:'test',employee_id:'Staff A',status:'draft'}]};
    for(const role of ['admin','manager']){
      const harness=uiHarness({}, {id:role==='admin'?ids.admin:ids.manager,role}, {review:true}, {component:'RevisionRequests',params:{},rows});
      let tree=await settleUi(harness);
      const base=role==='admin'?'/admin/as-revisions/reviews/':'/manager/as-revisions/';
      const requestTable=()=>{const table=uiElements(tree).find(node=>node.type?.name==='RequestTable');return table.type(table.props);};
      assert.ok(uiElements(requestTable()).some(node=>node.props?.href===base+'prod-request'));
      assert.equal(uiElements(requestTable()).some(node=>node.props?.href===base+'test-request'),false);
      for(const label of ['Employee','Status','Team'])assert.ok(uiElements(tree).some(node=>node.type==='label'&&uiText(node).startsWith(label)));
      const filter=uiElements(tree).find(node=>node.type?.name==='PeriodTypeFilter');assert.equal(filter.props.value,'production');
      filter.props.onChange('test');tree=harness.render();
      assert.ok(uiElements(requestTable()).some(node=>node.props?.href===base+'test-request'));
      assert.equal(uiElements(requestTable()).some(node=>node.props?.href===base+'prod-request'),false);
      assert.match(uiText(requestTable()),/\[TEST\] Practice/);
      const employee=uiElements(tree).find(node=>node.type==='label'&&uiText(node).startsWith('Employee'));
      uiElements(employee).find(node=>node.type==='input').props.onChange({target:{value:'Missing employee'}});tree=harness.render();
      assert.match(uiText(requestTable()),/No records match the selected review filters/);
    }
    const setup=uiHarness({}, {id:ids.admin,role:'admin'}, {}, {component:'RevisionPeriods',params:{},rows:{}});
    let tree=await settleUi(setup);uiButton(tree,'Create revision period').props.onClick();tree=setup.render();
    const selector=uiElements(tree).find(node=>node.type?.name==='PeriodTypeSelector');assert.equal(selector.props.disabled,false);
    selector.props.onChange('test');tree=setup.render();
    assert.equal(uiText(tree).includes('Eligible employees'),false);assert.equal(uiText(tree).includes('Eligible teams'),false);
    assert.ok(uiElements(tree).some(node=>node.type?.name==='TestRoundNotice'&&node.props.period?.period_type==='test'));
  }finally{global.window=previousWindow;}
});

test('employee AS inbox automatically shows own Test and Production requests, without type/employee/team/status filters',async()=>{
  const previousWindow=global.window;global.window={addEventListener(){},removeEventListener(){}};
  try{
    const period={id:'prod',title:'Production',status:'open',starts_at:'2020-01-01',ends_at:'2099-01-01',initialized:true};
    const practice={...period,id:'test',title:'Practice',period_type:'test'};
    const own=id=>({id:id+'-request',period_id:id,employee_profile_id:ids.user,employee_id:'Staff A',status:'draft',edit_until:null});
    const rows={as_revision_periods:[period,practice],as_revision_requests:[own('prod'),own('test'),{...own('test'),id:'not-mine',employee_profile_id:ids.other,employee_id:'Staff B'}]};
    const harness=uiHarness({}, {id:ids.user,role:'user'}, {}, {component:'RevisionRequests',params:{},rows});let tree=await settleUi(harness);
    const table=()=>{const node=uiElements(tree).find(node=>node.type?.name==='EmployeeRequestTable');return node.type(node.props);};
    const links=()=>uiElements(table()).filter(node=>node.props?.href);
    assert.deepEqual(links().map(node=>node.props.href),['/employee/as-revisions/prod-request','/employee/as-revisions/test-request']);
    assert.ok(links().every(node=>uiText(node)==='Continue Editing'));
    assert.equal(uiElements(tree).some(node=>node.type?.name==='PeriodTypeFilter'),false);
    for(const label of ['Employee','Team','Status'])assert.equal(uiElements(tree).some(node=>node.type==='label'&&uiText(node).startsWith(label)),false);
    assert.ok(uiElements(table()).some(node=>node.type?.name==='RevisionBadge'&&node.props.status==='TEST'));
    assert.equal(uiText(table()).includes('Staff B'),false);assert.equal(harness.queries.some(query=>['teams','as_revision_items'].includes(query.table)),false);
    assert.ok(harness.queries.filter(query=>query.table==='as_revision_requests').every(query=>query.filters.employee_profile_id===ids.user));
    assert.equal(harness.calls.some(call=>call.name==='as_revision_set_period_status'),false);
    for(let count=0;count<2;count++){uiButton(tree,'Refresh').props.onClick();tree=await settleUi(harness);assert.equal(links().length,2);}
    const periodLabel=uiElements(tree).find(node=>node.type==='label'&&uiText(node).startsWith('Period'));
    uiElements(periodLabel).find(node=>node.type==='select').props.onChange({target:{value:'test'}});tree=harness.render();
    assert.deepEqual(links().map(node=>node.props.href),['/employee/as-revisions/test-request']);
    const onlyTest=uiHarness({}, {id:ids.user,role:'user'}, {}, {component:'RevisionRequests',params:{},rows:{as_revision_periods:[practice],as_revision_requests:[own('test')]}});
    const testTree=await settleUi(onlyTest);assert.ok(uiElements(testTree).some(node=>node.type?.name==='EmployeeRequestTable'));
    assert.equal(uiElements(testTree).some(node=>node.type==='select'),false);
  }finally{global.window=previousWindow;}
});

test('employee AS inbox distinguishes capture states, filter misses, API errors and zero-row RLS failures',async()=>{
  const previousWindow=global.window;global.window={addEventListener(){},removeEventListener(){}};
  try{
    const base={id:'test',title:'Practice',period_type:'test',status:'draft',starts_at:'2020-01-01',ends_at:'2099-01-01',initialized:false};
    const metadata=(periods,has=true,count=0)=>({has_periods:has,periods,own_request_count:count,request_editability:{},server_now:'2026-12-04T00:00:00Z'});
    const options={component:'RevisionRequests',params:{},rows:{as_revision_requests:[]}};
    for(const [m,message] of [[metadata([],false),/ยังไม่มีรอบ AS Revision ที่สร้างขึ้น/],[metadata([]),/คุณได้รับสิทธิ์/],
      [metadata([base]),/ยังไม่ได้เปิดใช้งาน/],[metadata([{...base,status:'open',initialized:true}]),/เปิดรอบแล้ว แต่ยังไม่มี request/],
      [metadata([{...base,status:'closed',initialized:true}]),/รอบนี้ปิดแล้ว/]]){
      const harness=uiHarness({}, {id:ids.user,role:'user'}, {}, {...options,inboxMetadata:m});
      assert.match(uiText(await settleUi(harness)),message);
    }
    for(const errorOptions of [{queryErrors:{as_revision_requests:'Request SELECT RLS denied'}},
      {metadataError:'Metadata API failed'}, {inboxMetadata:metadata([base],true,1)}]){
      const harness=uiHarness({}, {id:ids.user,role:'user'}, {}, {...options,...errorOptions});const tree=await settleUi(harness);
      assert.ok(uiElements(tree).some(node=>node.props?.role==='alert'));assert.doesNotMatch(uiText(tree),/ยังไม่มีร่าง|No AS revisions available/);
    }
    const own={id:'own',period_id:'test',employee_profile_id:ids.user,employee_id:'Staff A',status:'submitted'};
    const pending={...base,id:'pending',title:'Pending period'};
    const h=uiHarness({}, {id:ids.user,role:'user'}, {}, {...options,rows:{as_revision_periods:[base,pending],as_revision_requests:[own]}});
    let tree=await settleUi(h);uiElements(tree).find(node=>node.type==='select').props.onChange({target:{value:'pending'}});tree=h.render();
    assert.match(uiText(tree),/No records match the selected period/);assert.match(uiText(tree),/ยังไม่ได้เปิดใช้งาน/);
  }finally{global.window=previousWindow;}
});

test('employee editing availability preserves read-only requests and explicit admin extensions',async()=>{
  const helper=loadTs('utils/asRevision.ts',{'./supabase':{supabase:{}}});const now=new Date('2026-12-04T00:00:00Z');
  const period={status:'open',starts_at:'2026-01-01',ends_at:'2027-01-01'};
  const request={status:'draft',can_edit:true,edit_until:null};
  assert.equal(helper.revisionEditingAvailability(request,period,now).editable,true);
  for(const status of ['submitted','published_test','published','cancelled'])assert.equal(helper.revisionEditingAvailability({...request,status},period,now).editable,false);
  assert.match(helper.revisionEditingAvailability({...request,can_edit:false},{...period,status:'closed'},now).label,/closed/);
  assert.match(helper.revisionEditingAvailability({...request,can_edit:false},{...period,starts_at:'2098-01-01'},now).label,/has not started/);
  assert.match(helper.revisionEditingAvailability({...request,can_edit:false},{...period,ends_at:'2025-01-01'},now).label,/ended/);
  assert.equal(helper.revisionEditingAvailability({...request,can_edit:false},period,now).editable,false);
  assert.equal(helper.revisionEditingAvailability({...request,edit_until:'2026-12-05'}, {...period,status:'closed'},now).editable,true);
  assert.equal(helper.revisionEditingAvailability({...request,can_edit:false,edit_until:'2026-12-05'},period,now).editable,false);
  const previousWindow=global.window;global.window={addEventListener(){},removeEventListener(){}};
  try{
    const periods=[{...period,id:'closed',title:'Closed Test',period_type:'test',status:'closed',initialized:true},
      {...period,id:'past',title:'Past Test',period_type:'test',ends_at:'2025-01-01',initialized:true},
      {...period,id:'submitted',title:'Submitted Test',period_type:'test',initialized:true},
      {...period,id:'published',title:'Published Test',period_type:'test',initialized:true}];
    const requests=periods.map(p=>({id:p.id,period_id:p.id,employee_profile_id:ids.user,employee_id:'Staff A',status:p.id==='submitted'?'submitted':p.id==='published'?'published_test':'draft'}));
    const h=uiHarness({}, {id:ids.user,role:'user'}, {}, {component:'RevisionRequests',params:{},rows:{as_revision_periods:periods,as_revision_requests:requests},
      inboxMetadata:{has_periods:true,periods,own_request_count:4,request_editability:{},server_now:now.toISOString()}});
    const tree=await settleUi(h);const node=uiElements(tree).find(n=>n.type?.name==='EmployeeRequestTable');const table=node.type(node.props);
    assert.equal(uiElements(table).filter(n=>n.props?.href).length,4);assert.ok(uiElements(table).filter(n=>n.props?.href).every(n=>uiText(n)==='View'));
    assert.match(uiText(table),/closed/);assert.match(uiText(table),/ended/);assert.match(uiText(table),/submitted/);assert.match(uiText(table),/published test/);
  }finally{global.window=previousWindow;}
});

test('test cleanup UI requires preview and exact title, and clears stale confirmation on errors',async()=>{
  let slots=[],cursor=0;const calls=[];let fail=false,deleted=0;
  const hooks={useState(initial){const index=cursor++;if(!slots[index])slots[index]={value:initial};return [slots[index].value,value=>slots[index].value=typeof value==='function'?value(slots[index].value):value];}};
  const client={async rpc(name,args){calls.push({name,args});if(name==='test_round_cleanup_preview')return {data:{title:'Practice',counts:{drafts:1},contents_token:'token',can_delete:true}};return fail?{error:{message:'Test data changed; preview again'}}:{data:'period'};}};
  const Component=loadTs('components/TestRoundCleanup.tsx',{react:{...require('react'),...hooks},'../utils/supabase':{supabase:client}}).default;
  const render=()=>{cursor=0;return Component({kind:'assessment',periodId:'period',onDeleted(){deleted++;}});};
  let tree=render();assert.equal(uiButton(tree,'Delete Test Round permanently'),undefined);
  await uiButton(tree,'Preview test cleanup').props.onClick();tree=render();assert.equal(uiButton(tree,'Delete Test Round permanently').props.disabled,true);
  uiElements(tree).find(node=>node.type==='input').props.onChange({target:{value:'Wrong'}});tree=render();
  await uiElements(tree).find(node=>node.type==='form').props.onSubmit({preventDefault(){}});assert.equal(calls.length,1);
  uiElements(tree).find(node=>node.type==='input').props.onChange({target:{value:'Practice'}});tree=render();fail=true;
  await uiElements(tree).find(node=>node.type==='form').props.onSubmit({preventDefault(){}});tree=render();assert.match(uiText(tree),/preview again/);assert.equal(deleted,0);
  assert.equal(uiButton(tree,'Delete Test Round permanently'),undefined);fail=false;
  await uiButton(tree,'Preview test cleanup').props.onClick();tree=render();uiElements(tree).find(node=>node.type==='input').props.onChange({target:{value:'Practice'}});tree=render();
  await uiElements(tree).find(node=>node.type==='form').props.onSubmit({preventDefault(){}});assert.equal(deleted,1);
  assert.deepEqual(calls.at(-1).args,{module_kind:'assessment',target_period_id:'period',confirmation_title:'Practice',expected_contents_token:'token'});
});

test('AS business form separates quantity and period units, saves Thai multiline text and highlights comparison changes',async()=>{
  const task={id:'task',name:'Original AS',weight:100,task_source:'as_original',time_per_occurrence_minutes:60,frequency_count:20,frequency_unit:'year'};
  const item={id:'item',source_task_id:'task',request_id:'request',parent_task_id:null,kind:'original',action:'original',business:{...task},original_business:{...task},review_status:'pending'};
  const workspace={request:{id:'request',employee_id:'Staff A',baseline:[task],status:'draft',draft_revision:0,current_version:0},period:{title:'Annual AS',weight_target:100},items:[item],versions:[],reviews:[],publication:null,can_edit:true,can_review:false};
  const harness=uiHarness(workspace,{id:ids.user,role:'user'},{});let tree=await settleUi(harness);
  const control=(label,type)=>uiElements(uiElements(tree).find(node=>node.type==='label'&&uiText(node).startsWith(label))).find(node=>node.type===type);
  assert.equal(uiElements(tree).some(node=>node.type==='label'&&uiText(node).includes('Time per occurrence')),false);
  assert.equal(control('หน่วยของปริมาณงาน','select').props.value,'');
  assert.deepEqual(uiElements(control('หน่วยของปริมาณงาน','select')).filter(node=>node.type==='option').map(node=>node.props.value),['','document','occurrence','person']);
  control('หน่วยของปริมาณงาน','select').props.onChange({target:{value:'document'}});tree=harness.render();
  assert.equal(control('Frequency unit','select').props.value,'year');
  control('Frequency unit','select').props.onChange({target:{value:'semester'}});tree=harness.render();
  assert.equal(control('หน่วยของปริมาณงาน','select').props.value,'document');
  const quality='ข้อมูลถูกต้อง\nส่งตามกำหนด';const recipients='นักศึกษา\nหน่วยงานภายใน';
  const qualityField=control('คุณภาพที่คาดหวัง','textarea');assert.equal(qualityField.props.rows,3);assert.match(qualityField.props.placeholder,/เกณฑ์คุณภาพ/);
  qualityField.props.onChange({target:{value:quality}});tree=harness.render();
  control('บุคคล/หน่วยงานที่รับบริการ','textarea').props.onChange({target:{value:recipients}});tree=harness.render();
  await uiButton(tree,'Save Draft').props.onClick();tree=harness.render();
  const saved=harness.calls.find(call=>call.name==='as_revision_save_draft').args.item_changes[0].business;
  assert.equal(saved.quantity_unit,'document');assert.equal(saved.frequency_unit,'semester');assert.equal(saved.time_per_occurrence_minutes,60);
  assert.equal(saved.expected_quality,quality);assert.equal(saved.service_recipients,recipients);
  assert.equal(control('คุณภาพที่คาดหวัง','textarea').props.value,quality);
  const compare=uiHarness(workspace,{id:ids.user,role:'user'},{compare:true});const comparison=await settleUi(compare);
  for(const [label,value] of [['หน่วยของปริมาณงาน','ฉบับ'],['คุณภาพที่คาดหวัง (Expected Quality)',quality],['บุคคล/หน่วยงานที่รับบริการ (Service Recipients)',recipients]]){
    const entries=uiElements(comparison).filter(node=>node.type==='div'&&uiElements(node).some(child=>child.type==='dt'&&uiText(child)===label)&&uiElements(node).filter(child=>child.type==='dt').length===1);
    assert.equal(entries.length,2);assert.equal(entries[0].props.className,'changed');assert.equal(entries[1].props.className,'changed');
    assert.equal(uiText(uiElements(entries[0]).find(node=>node.type==='dd')),'-');
    assert.equal(uiText(uiElements(entries[1]).find(node=>node.type==='dd')),value);
  }
  const helpers=loadTs('utils/asRevision.ts',{'./supabase':{supabase:{}}});
  assert.equal(helpers.revisionFieldValue('quantity_unit',{}),'-');
  assert.equal(helpers.revisionFieldValue('quantity_unit',{quantity_unit:'person'}),'คน');
  const legacy={...item,business:{...item.original_business,quantity_unit:null,expected_quality:null,service_recipients:null}};
  assert.deepEqual(helpers.revisionDifferences(legacy),[]);
  assert.deepEqual(helpers.validateRevision([legacy],[task]).errors,[]);
  for(const change of [{quantity_unit:'year'},{quantity_unit:''},{expected_quality:[]},{service_recipients:{}}])
    assert.ok(helpers.validateRevision([{...legacy,business:{...legacy.business,...change}}],[task]).errors.length>0);
});

test('employee selection checkboxes are visible and new task creation uses revision RPCs only',async()=>{
  const task={id:'as',name:'Original AS',weight:100,task_source:'as_original'};
  const original={id:'original',source_task_id:'as',kind:'original',action:'original',parent_task_id:null,original_business:task,business:task,review_status:'pending'};
  const added={id:'added',source_task_id:'activity',kind:'user_added',action:'exclude',parent_task_id:'as',original_business:{name:'Existing activity',weight:0},business:{name:'Existing activity',weight:0},review_status:'pending'};
  const workspace={request:{id:'request',baseline:[task],employee_id:'Staff A',status:'draft',draft_revision:0,current_version:0},period:{title:'Annual',weight_target:100},items:[original,added],versions:[],reviews:[],publication:null,can_edit:true,can_review:false,available_user_added_tasks:[{id:'late',parent_id:'as',name:'Late activity',weight:0}]};
  const harness=uiHarness(workspace,{id:ids.user,role:'user'},{});let tree=await settleUi(harness);
  const label=uiElements(tree).find(node=>node.type==='label'&&uiText(node).trim()==='Existing activity');assert.ok(label);
  const checkbox=uiElements(label).find(node=>node.type==='input');assert.equal(checkbox.props.disabled,false);assert.equal(checkbox.props.checked,false);
  checkbox.props.onChange({target:{checked:true}});tree=harness.render();assert.equal(uiButton(tree,'Refresh user-added tasks').props.disabled,true);
  await uiButton(tree,'Save Draft').props.onClick();tree=harness.render();assert.equal(harness.calls.find(call=>call.name==='as_revision_save_draft').args.item_changes.find(item=>item.id==='added').action,'keep');
  await uiButton(tree,'Refresh user-added tasks').props.onClick();tree=harness.render();assert.ok(uiElements(tree).some(node=>node.type==='label'&&uiText(node).trim()==='Late activity'));
  uiButton(tree,'Add new task').props.onClick();tree=harness.render();
  const nameLabel=uiElements(tree).find(node=>node.type==='label'&&uiText(node).startsWith('New task name'));uiElements(nameLabel).find(node=>node.type==='input').props.onChange({target:{value:'Proposed AS job'}});tree=harness.render();
  const form=uiElements(tree).find(node=>node.type==='form'&&uiText(node).includes('Add to revision draft'));assert.ok(form);form.props.onSubmit({preventDefault(){}});tree=await settleUi(harness);
  const call=harness.calls.find(call=>call.name==='as_revision_add_task');assert.equal(call.args.job_name,'Proposed AS job');assert.equal(call.args.make_official,true);assert.equal(call.args.target_parent_id,null);
  assert.ok(uiText(tree).includes('Proposed AS job'));assert.ok(uiText(tree).includes('ยังไม่เผยแพร่เข้า Task Tracking'));
  const empty=uiHarness({...workspace,items:[original],available_user_added_tasks:[]},{id:ids.user,role:'user'},{});assert.match(uiText(await settleUi(empty)),/ยังไม่มีงาน user-added ที่จับเข้าร่าง/);
  const review=uiHarness({...workspace,can_edit:false,can_review:true},{id:ids.manager,role:'manager'},{review:true});tree=await settleUi(review);assert.equal(uiButton(tree,'Add new task'),undefined);
});

function hierarchyWorkspace(){
  const item=(id,name,weight,parent=null,extra={})=>({id,source_task_id:id+'-task',kind:'original',action:'original',parent_task_id:parent,original_business:{name,weight},business:{name,weight},review_status:'pending',...extra});
  const first=item('first','1.1 Original AS',50);
  const second=item('second','1.2 Original AS',30);
  const proposal=item('proposal','1.3 New AS',70,null,{kind:'user_added',action:'promote',is_new:true,original_business:{}});
  const supporting=item('supporting','1.1.1 Supporting activity',0,first.source_task_id,{kind:'user_added',action:'keep'});
  return {request:{id:'request',baseline:[{id:first.source_task_id,name:first.business.name,weight:60,task_source:'as_original'},{id:second.source_task_id,name:second.business.name,weight:40,task_source:'as_original'}],employee_id:'Staff A',status:'draft',draft_revision:0,current_version:0},period:{title:'Annual',weight_target:100},items:[first,second,proposal,supporting],versions:[],reviews:[],publication:null,can_edit:true,can_review:false,available_user_added_tasks:[]};
}

test('original AS exclusion removes whole branches from totals without losing saved child choices or cross-period scope',()=>{
  const helpers=loadTs('utils/asRevision.ts',{'./supabase':{supabase:{}}});
  const workspace=hierarchyWorkspace();const [parent,other,proposal,activity]=workspace.items;
  parent.action='exclude';
  assert.equal(helpers.validateRevision(workspace.items,workspace.request.baseline).total,100);
  assert.deepEqual(helpers.revisionTasks(workspace.items).map(task=>task.id),[other.source_task_id,proposal.source_task_id]);
  assert.equal(helpers.effectiveRevisionAction(activity,workspace.items),'exclude');assert.equal(activity.action,'keep');
  assert.equal(parent.business.weight,50);assert.equal(helpers.requiresRevisionApproval(parent,workspace.items),true);
  assert.equal(helpers.requiresRevisionApproval(activity,workspace.items),false);
  parent.action='original';assert.equal(helpers.effectiveRevisionAction(activity,workspace.items),'keep');assert.equal(helpers.validateRevision(workspace.items,workspace.request.baseline).total,150);
  activity.action='exclude';parent.action='exclude';parent.action='original';assert.equal(helpers.effectiveRevisionAction(activity,workspace.items),'exclude');
  const child={...parent,id:'child',source_task_id:'child-task',parent_task_id:parent.source_task_id,action:'original',business:{name:'Nested AS',weight:25}};
  proposal.parent_task_id=child.source_task_id;parent.action='exclude';workspace.items.push(child);
  assert.equal(helpers.validateRevision(workspace.items,workspace.request.baseline).total,30);
  assert.equal(helpers.requiresRevisionApproval(child,workspace.items),true);assert.equal(helpers.requiresRevisionApproval(proposal,workspace.items),false);
  assert.equal(helpers.revisionBranch(parent,workspace.items).length,4);
  parent.request_id='old-period';child.request_id='new-period';assert.equal(helpers.excludedRevisionAncestor(child,workspace.items),null);
});

test('original AS exclusion upgrades existing submissions, preserves restore values and requires removal approval before archiving a branch',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3,true,false);
  try{
    await rpc('as_revision_set_period_status',[period.id,'open',0]);
    const request=(await db.query("SELECT * FROM as_revision_requests WHERE employee_id='Staff A'")).rows[0];
    await login(ids.user);await rpc('as_revision_submit',[request.id,0,true]);
    const oldVersion=(await rpc('as_revision_workspace',[request.id])).versions[0];
    await db.exec('RESET ROLE');await db.exec(migration('20261026040000_as_revision_original_task_exclusion.sql'));
    await login(ids.admin);await rpc('as_revision_review',[request.id,null,'return','Allow branch removal',1]);
    await login(ids.user);let workspace=await rpc('as_revision_workspace',[request.id]);
    await rpc('as_revision_add_task',[request.id,workspace.request.draft_revision,'Excluded draft activity',ids.b,false]);
    workspace=await rpc('as_revision_workspace',[request.id]);
    const branch=workspace.items.find(item=>item.source_task_id===ids.b);const sibling=workspace.items.find(item=>item.source_task_id===ids.c);
    const added=workspace.items.find(item=>item.source_task_id===ids.added);added.action='promote';added.business.weight=40;
    const planned=workspace.items.find(item=>item.is_new);
    branch.action='exclude';sibling.business.weight=100;
    const tasksBefore=(await db.query('SELECT * FROM tasks ORDER BY id')).rows;
    const snapshots=(await db.query('SELECT * FROM assessment_task_snapshots ORDER BY id')).rows;
    let saved=await rpc('as_revision_save_draft',[request.id,workspace.request.draft_revision,JSON.stringify(workspace.items)]);
    let loaded=await rpc('as_revision_workspace',[request.id]);assert.equal(loaded.items.find(item=>item.id===branch.id).business.weight,40);
    assert.equal(loaded.items.find(item=>item.id===added.id).action,'promote');assert.equal(loaded.items.find(item=>item.id===added.id).business.weight,40);
    branch.action='original';sibling.business.weight=60;
    saved=await rpc('as_revision_save_draft',[request.id,saved.draft_revision,JSON.stringify(workspace.items)]);
    const helpers=loadTs('utils/asRevision.ts',{'./supabase':{supabase:{}}});assert.equal(helpers.validateRevision((await rpc('as_revision_workspace',[request.id])).items,request.baseline).total,100);
    branch.action='exclude';sibling.business.weight=100;
    saved=await rpc('as_revision_save_draft',[request.id,saved.draft_revision,JSON.stringify(workspace.items)]);
    await rpc('as_revision_submit',[request.id,saved.draft_revision,true]);loaded=await rpc('as_revision_workspace',[request.id]);
    assert.deepEqual(loaded.versions.find(version=>version.version_no===1),oldVersion);
    assert.equal(loaded.versions[0].items.find(item=>item.id===branch.id).action,'exclude');
    assert.equal(loaded.versions[0].items.find(item=>item.id===added.id).action,'promote');
    assert.deepEqual((await db.query('SELECT * FROM tasks ORDER BY id')).rows,tasksBefore);
    await login(ids.manager);
    for(const item of loaded.items.filter(item=>item.kind==='original'&&item.id!==branch.id))await rpc('as_revision_review',[request.id,item.id,'approve','Keep this job',2]);
    assert.equal((await rpc('as_revision_workspace',[request.id])).request.status,'submitted');
    await assert.rejects(rpc('as_revision_publish',[request.id,2]),/removal.*approved/);
    await login(ids.admin);
    assert.deepEqual((await db.query('SELECT * FROM tasks ORDER BY id')).rows.filter(task=>task.assignee==='Staff A'),tasksBefore.filter(task=>task.assignee==='Staff A'));
    await login(ids.manager);
    await assert.rejects(rpc('as_revision_review',[request.id,added.id,'approve','',2]),/official AS job or removal/);
    assert.equal((await rpc('as_revision_review',[request.id,branch.id,'approve','Approve removal of obsolete job',2])).status,'published');
    await login(ids.admin);const after=(await db.query('SELECT * FROM tasks ORDER BY id')).rows;
    for(const id of [ids.b,ids.added,ids.excluded]){
      const row=after.find(task=>task.id===id);const before=tasksBefore.find(task=>task.id===id);
      assert.ok(row.as_archived_at);assert.equal(row.weight,before.weight);assert.equal(row.progress,before.progress);assert.equal(row.status,before.status);assert.equal(row.parent_id,before.parent_id);
    }
    assert.equal(after.find(task=>task.id===ids.a).as_archived_at,null);assert.equal(Number(after.find(task=>task.id===ids.c).weight),100);
    assert.equal(after.some(task=>task.id===planned.source_task_id),false);
    assert.deepEqual((await db.query('SELECT * FROM assessment_task_snapshots ORDER BY id')).rows,snapshots);
    const history=loadTs('utils/asRevisionHistory.ts');
    const historic=history.tasksAtAssessmentPeriod(after,{self_start_at:'2000-01-01'});
    const beforeWeights=loadTs('utils/taskProgress.ts').calculateEffectiveWeightTotal(tasksBefore.filter(task=>task.assignee==='Staff A'));
    assert.equal(loadTs('utils/taskProgress.ts').calculateEffectiveWeightTotal(historic.filter(task=>task.assignee==='Staff A')),beforeWeights);
    assert.ok(historic.some(task=>task.id===ids.b&&task.as_archived_at===null));
    assert.equal((await rpc('as_revision_publish',[request.id,2])).status,'published');
    assert.equal((await db.query('SELECT count(*)::int AS n FROM as_revision_publications WHERE request_id=$1',[request.id])).rows[0].n,1);
  }finally{await db.close();}
});

test('original AS exclusion enforces ownership, returned branch scope, excluded-parent creation and complete replacement totals',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3);
  try{
    await rpc('as_revision_set_period_status',[period.id,'open',0]);
    const request=(await db.query("SELECT * FROM as_revision_requests WHERE employee_id='Staff A'")).rows[0];
    await login(ids.user);await rpc('as_revision_submit',[request.id,0,true]);await login(ids.manager);
    let workspace=await rpc('as_revision_workspace',[request.id]);const root=workspace.items.find(item=>item.source_task_id===ids.a);
    await rpc('as_revision_review',[request.id,root.id,'return','Only root text may change',1]);
    await login(ids.user);workspace=await rpc('as_revision_workspace',[request.id]);workspace.items.find(item=>item.id===root.id).action='exclude';
    await assert.rejects(rpc('as_revision_save_draft',[request.id,workspace.request.draft_revision,JSON.stringify(workspace.items)]),/whole branch/);
    assert.equal((await rpc('as_revision_workspace',[request.id])).items.find(item=>item.id===root.id).action,'original');
    await login(ids.manager);await rpc('as_revision_review',[request.id,null,'comment','Need full return',1]);
    // Resubmit unchanged so the reviewer can return the whole next version.
    await login(ids.user);workspace=await rpc('as_revision_workspace',[request.id]);
    await rpc('as_revision_submit',[request.id,workspace.request.draft_revision,true]);
    await login(ids.manager);await rpc('as_revision_review',[request.id,null,'return','Return full branch',2]);
    await login(ids.user);workspace=await rpc('as_revision_workspace',[request.id]);workspace.items.find(item=>item.id===root.id).action='exclude';
    let saved=await rpc('as_revision_save_draft',[request.id,workspace.request.draft_revision,JSON.stringify(workspace.items)]);
    await assert.rejects(rpc('as_revision_submit',[request.id,saved.draft_revision,true]),/currently 0/);
    for(const parent of [ids.a,ids.b])await assert.rejects(rpc('as_revision_add_task',[request.id,saved.draft_revision,'Invalid child',parent,false]),/included existing AS parent/);
    await login(ids.other);await assert.rejects(rpc('as_revision_save_draft',[request.id,saved.draft_revision,JSON.stringify(workspace.items)]),/Only the owner/);
    await assert.rejects(db.query("UPDATE as_revision_items SET action='exclude' WHERE id=$1",[root.id]),/permission denied/);
    await login(ids.user);await rpc('as_revision_add_task',[request.id,saved.draft_revision,'Replacement AS',null,true]);
    workspace=await rpc('as_revision_workspace',[request.id]);const replacement=workspace.items.find(item=>item.is_new);replacement.business.weight=100;
    saved=await rpc('as_revision_save_draft',[request.id,workspace.request.draft_revision,JSON.stringify(workspace.items)]);
    await rpc('as_revision_submit',[request.id,saved.draft_revision,true]);await login(ids.manager);
    await rpc('as_revision_review',[request.id,root.id,'return','Only root text may change',3]);
    await login(ids.user);let partial=await rpc('as_revision_workspace',[request.id]);partial.items.find(item=>item.id===root.id).action='original';
    await assert.rejects(rpc('as_revision_save_draft',[request.id,partial.request.draft_revision,JSON.stringify(partial.items)]),/whole branch/);
    await rpc('as_revision_submit',[request.id,partial.request.draft_revision,true]);await login(ids.manager);
    await rpc('as_revision_review',[request.id,replacement.id,'approve','New official job',4]);
    assert.equal((await rpc('as_revision_workspace',[request.id])).request.status,'submitted');
    for(const item of workspace.items.filter(item=>item.kind==='original'))await rpc('as_revision_review',[request.id,item.id,'approve','Approve old AS removal',4]);
    await login(ids.admin);const active=(await db.query("SELECT * FROM tasks WHERE assignee='Staff A' AND as_archived_at IS NULL")).rows;
    assert.equal(active.length,1);assert.equal(active[0].id,replacement.source_task_id);assert.equal(Number(active[0].weight),100);assert.equal(active[0].parent_id,null);
  }finally{await db.close();}
});

test('original AS exclusion still checks live source conflicts and rolls back the final removal approval',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3);
  try{
    await rpc('as_revision_set_period_status',[period.id,'open',0]);const request=(await db.query("SELECT * FROM as_revision_requests WHERE employee_id='Staff A'")).rows[0];
    await login(ids.user);const workspace=await rpc('as_revision_workspace',[request.id]);
    const branch=workspace.items.find(item=>item.source_task_id===ids.b);branch.action='exclude';workspace.items.find(item=>item.source_task_id===ids.c).business.weight=100;
    const saved=await rpc('as_revision_save_draft',[request.id,0,JSON.stringify(workspace.items)]);await rpc('as_revision_submit',[request.id,saved.draft_revision,true]);
    await login(ids.admin);await db.query('UPDATE tasks SET weight=41 WHERE id=$1',[ids.b]);
    for(const item of workspace.items.filter(item=>item.kind==='original'&&item.id!==branch.id))await rpc('as_revision_review',[request.id,item.id,'approve','',1]);
    await assert.rejects(rpc('as_revision_review',[request.id,branch.id,'approve','Removal',1]),/conflict/);
    const after=await rpc('as_revision_workspace',[request.id]);assert.equal(after.items.find(item=>item.id===branch.id).review_status,'pending');
    assert.equal(after.request.status,'submitted');assert.equal(after.publication,null);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM tasks WHERE as_archived_at IS NOT NULL')).rows[0].n,0);
    await db.query('UPDATE tasks SET weight=40 WHERE id=$1',[ids.b]);assert.equal((await rpc('as_revision_review',[request.id,branch.id,'approve','Removal',1])).status,'published');
  }finally{await db.close();}
});

test('revision weight ledger explains 50 + 30 + 70 = 150 without counting supporting activities',()=>{
  const {revisionWeightBreakdown,validateRevision}=loadTs('utils/asRevision.ts',{'./supabase':{supabase:{}}});
  const workspace=hierarchyWorkspace();
  const rows=revisionWeightBreakdown(workspace.items,workspace.request.baseline);
  assert.deepEqual(rows.map(row=>row.effectiveWeight),[50,30,70]);
  const validation=validateRevision(workspace.items,workspace.request.baseline);
  assert.equal(validation.before,100);assert.equal(validation.total,150);assert.match(validation.errors[0],/currently 150/);
  assert.equal(rows.flatMap(row=>row.contributions).some(row=>row.taskId==='supporting-task'),false);
  workspace.items[2].business.weight=20;
  assert.equal(validateRevision(workspace.items,workspace.request.baseline).total,100);
  assert.deepEqual(validateRevision(workspace.items,workspace.request.baseline).errors,[]);
});

test('revision ledger uses nested official child weights instead of double counting parents and rejects unsafe trees',()=>{
  const {revisionWeightBreakdown,validateRevision}=loadTs('utils/asRevision.ts',{'./supabase':{supabase:{}}});
  const workspace=hierarchyWorkspace();const [first,second,proposal,supporting]=workspace.items;
  first.business.weight=100;second.parent_task_id=first.source_task_id;second.business.weight=60;
  proposal.parent_task_id=second.source_task_id;proposal.business.weight=20;
  const rows=revisionWeightBreakdown(workspace.items);
  assert.equal(rows.length,1);assert.equal(rows[0].storedWeight,100);assert.equal(rows[0].effectiveWeight,20);
  assert.equal(rows[0].usesChildWeights,true);assert.deepEqual(rows[0].contributions.map(row=>row.taskId),[proposal.source_task_id]);
  assert.equal(validateRevision(workspace.items,[]).total,20);
  proposal.action='keep';proposal.business.weight=0;
  assert.equal(revisionWeightBreakdown(workspace.items)[0].effectiveWeight,60);
  proposal.action='exclude';assert.equal(revisionWeightBreakdown(workspace.items)[0].effectiveWeight,60);
  first.parent_task_id=second.source_task_id;assert.deepEqual(revisionWeightBreakdown(workspace.items),[]);
  first.parent_task_id=null;supporting.source_task_id=first.source_task_id;assert.deepEqual(revisionWeightBreakdown(workspace.items),[]);
});

test('database submission agrees with the visible 150% ledger and accepts 100% after an explicit weight correction',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3);
  try{
    await rpc('as_revision_set_period_status',[period.id,'open',0]);
    const request=(await db.query("SELECT * FROM as_revision_requests WHERE employee_id='Staff A'")).rows[0];
    await login(ids.user);let workspace=await rpc('as_revision_workspace',[request.id]);
    await rpc('as_revision_add_task',[request.id,workspace.request.draft_revision,'New root AS',null,true]);
    workspace=await rpc('as_revision_workspace',[request.id]);
    for(const item of workspace.items){
      if(item.source_task_id===ids.b)item.business.weight=50;
      if(item.source_task_id===ids.c)item.business.weight=30;
      if(item.is_new)item.business.weight=70;
      if(item.kind==='user_added'&&!item.is_new){item.action='keep';item.business.weight=0;}
    }
    const helpers=loadTs('utils/asRevision.ts',{'./supabase':{supabase:{}}});
    // The fixture has a 100% AS container above the 50/30 jobs; do not add it again.
    assert.equal(helpers.validateRevision(workspace.items,workspace.request.baseline).total,150);
    assert.equal(helpers.revisionWeightBreakdown(workspace.items).reduce((sum,row)=>sum+row.effectiveWeight,0),150);
    let saved=await rpc('as_revision_save_draft',[request.id,workspace.request.draft_revision,JSON.stringify(workspace.items)]);
    await assert.rejects(rpc('as_revision_submit',[request.id,saved.draft_revision,true]),/150/);
    workspace.items.find(item=>item.is_new).business.weight=20;
    saved=await rpc('as_revision_save_draft',[request.id,saved.draft_revision,JSON.stringify(workspace.items)]);
    assert.equal((await rpc('as_revision_submit',[request.id,saved.draft_revision,true])).status,'submitted');
    assert.equal((await db.query('SELECT count(*)::int AS count FROM tasks WHERE name=$1',['New root AS'])).rows[0].count,0);
  }finally{await db.close();}
});

test('revision UI nests activities under their AS parent and shows new official roots in the same workspace with live totals',async()=>{
  const workspace=hierarchyWorkspace();const harness=uiHarness(workspace,{id:ids.user,role:'user'},{});
  let tree=await settleUi(harness);
  const parent=uiElements(tree).find(node=>node.props?.['data-revision-task']==='first-task');
  const supporting=uiElements(parent).find(node=>node.props?.['data-revision-task']==='supporting-task');assert.ok(supporting);
  assert.equal(uiElements(parent).some(node=>node.props?.['data-revision-task']==='second-task'),false);
  assert.equal(uiElements(parent).some(node=>node.props?.['data-revision-task']==='proposal-task'),false);
  assert.match(uiText(supporting),/Official 0%/);
  assert.equal(uiElements(supporting).some(node=>node.type==='input'&&node.props.type==='number'),true); // Frequency/time fields remain editable.
  assert.equal(uiElements(supporting).some(node=>node.type==='label'&&uiText(node).startsWith('Official weight')),false);
  assert.match(uiText(tree),/เกินเป้าหมาย 50%/);assert.match(uiText(tree),/150%/);
  assert.equal(uiText(tree).includes('New tasks in this revision'),false);assert.equal(uiText(tree).includes('Select Existing User-added Tasks'),false);
  const proposal=uiElements(tree).find(node=>node.props?.['data-revision-task']==='proposal-task');assert.ok(proposal);
  const weight=uiElements(proposal).find(node=>node.type==='input'&&node.props.value===70);weight.props.onChange({target:{value:'20'}});tree=harness.render();
  assert.match(uiText(tree),/ครบตามเป้าหมาย/);assert.equal(uiText(tree).includes('currently 150'),false);
  assert.equal(uiElements(parent).find(node=>node.props?.['aria-label']==='เพิ่มงานย่อยใต้: 1.1 Original AS').props.disabled,false);
  assert.equal(uiElements(tree).find(node=>node.props?.['aria-label']==='เพิ่มงานย่อยใต้: 1.1 Original AS').props.disabled,true);
  await uiButton(tree,'Save Draft').props.onClick();
  const changes=harness.calls.find(call=>call.name==='as_revision_save_draft').args.item_changes;
  assert.equal(changes.find(item=>item.id==='proposal').business.weight,20);assert.equal(changes.find(item=>item.id==='supporting').business.weight,0);
});

test('parent add action defaults to a supporting task under the clicked original and keeps return scopes locked',async()=>{
  const workspace=hierarchyWorkspace();const harness=uiHarness(workspace,{id:ids.user,role:'user'},{});
  let tree=await settleUi(harness);uiElements(tree).find(node=>node.props?.['aria-label']==='เพิ่มงานย่อยใต้: 1.1 Original AS').props.onClick();tree=harness.render();
  const form=uiElements(tree).find(node=>node.type==='form');assert.match(uiText(form),/เพิ่มงานใต้: 1.1 Original AS/);
  const parent=uiElements(form).find(node=>node.type==='select'&&node.props.value==='first-task');assert.ok(parent);
  const type=uiElements(form).find(node=>node.type==='select'&&node.props.value==='supporting');assert.ok(type);
  const name=uiElements(form).find(node=>node.type==='input');name.props.onChange({target:{value:'New supporting activity'}});tree=harness.render();
  uiElements(tree).find(node=>node.type==='form').props.onSubmit({preventDefault(){}});tree=await settleUi(harness);
  const call=harness.calls.find(call=>call.name==='as_revision_add_task');assert.equal(call.args.target_parent_id,'first-task');assert.equal(call.args.make_official,false);
  const parentJob=uiElements(tree).find(node=>node.props?.['data-revision-task']==='first-task');assert.match(uiText(parentJob),/New supporting activity/);
  const returned=hierarchyWorkspace();returned.request.status='returned';returned.items[0].review_status='returned';
  const locked=uiHarness(returned,{id:ids.user,role:'user'},{});tree=await settleUi(locked);
  assert.equal(uiElements(tree).find(node=>node.props?.['aria-label']==='เพิ่มงานย่อยใต้: 1.1 Original AS'),undefined);assert.equal(uiButton(tree,'Add new task').props.disabled,true);
  const compare=uiHarness(hierarchyWorkspace(),{id:ids.user,role:'user'},{compare:true});tree=await settleUi(compare);
  assert.match(uiText(tree),/เกินเป้าหมาย 50%/);assert.equal(uiButton(tree,'Submit for Approval').props.disabled,true);
});

test('original AS exclusion UI confirms branch removal, preserves saved child choices and restores them after Save Draft',async()=>{
  const previous=global.confirm;const prompts=[];
  try{
    const workspace=hierarchyWorkspace();const harness=uiHarness(workspace,{id:ids.user,role:'user'},{});let tree=await settleUi(harness);
    const job=()=>uiElements(tree).find(node=>node.props?.['data-revision-task']==='first-task');
    const checkbox=()=>uiElements(job()).find(node=>node.type==='label'&&uiText(node)===' รวมงานนี้ใน AS รอบใหม่').props.children[0];
    assert.equal(checkbox().props.checked,true);
    global.confirm=()=>false;checkbox().props.onChange({target:{checked:false}});tree=harness.render();assert.equal(checkbox().props.checked,true);
    global.confirm=message=>{prompts.push(message);return true;};checkbox().props.onChange({target:{checked:false}});tree=harness.render();
    assert.match(prompts[0],/งานย่อย 1 รายการ/);assert.equal(checkbox().props.checked,false);assert.equal(checkbox().props.disabled,false);
    assert.match(uiText(job()),/เสนอเอาออก/);assert.match(uiText(tree),/ครบตามเป้าหมาย/);
    const support=uiElements(job()).find(node=>node.props?.['data-revision-task']==='supporting-task');
    const supportCheckbox=uiElements(support).find(node=>node.type==='input'&&node.props.type==='checkbox');assert.equal(supportCheckbox.props.checked,false);assert.equal(supportCheckbox.props.disabled,true);
    assert.equal(uiElements(job()).some(node=>node.props?.['aria-label']==='เพิ่มงานย่อยใต้: 1.1 Original AS'),false);
    await uiButton(tree,'Save Draft').props.onClick();tree=harness.render();
    const saved=harness.calls.find(call=>call.name==='as_revision_save_draft').args.item_changes;
    assert.equal(saved.find(item=>item.id==='first').action,'exclude');assert.equal(saved.find(item=>item.id==='first').business.weight,50);
    assert.equal(saved.find(item=>item.id==='supporting').action,'keep');
    checkbox().props.onChange({target:{checked:true}});tree=harness.render();
    assert.equal(checkbox().props.checked,true);assert.match(uiText(tree),/เกินเป้าหมาย 50%/);
    const restored=uiElements(job()).find(node=>node.props?.['data-revision-task']==='supporting-task');
    assert.equal(uiElements(restored).find(node=>node.type==='input'&&node.props.type==='checkbox').props.checked,true);
    const returned=hierarchyWorkspace();returned.request.status='returned';returned.items[0].review_status='returned';
    const locked=uiHarness(returned,{id:ids.user,role:'user'},{});const lockedTree=await settleUi(locked);
    const parent=uiElements(lockedTree).find(node=>node.props?.['data-revision-task']==='first-task');
    assert.equal(uiElements(parent).find(node=>node.type==='input'&&node.props.type==='checkbox').props.disabled,true);
  }finally{global.confirm=previous;}
});

test('original AS exclusion comparison and review show removal approvals, inherited exclusions and retained weights',async()=>{
  const previous=global.confirm;const prompts=[];
  try{
    const workspace=hierarchyWorkspace();workspace.items[0].action='exclude';
    workspace.items.push({id:'child-as',source_task_id:'child-as-task',kind:'original',parent_task_id:'first-task',action:'original',business:{name:'Nested AS',weight:50},original_business:{name:'Nested AS',weight:50},review_status:'pending'});
    const comparison=uiHarness(workspace,{id:ids.user,role:'user'},{compare:true});let tree=await settleUi(comparison);
    assert.match(uiText(tree),/เสนอเอางาน AS ออก/);assert.match(uiText(tree),/0% counted \/ retained weight 50%/);
    assert.match(uiText(tree),/พร้อม parent: 1.1 Original AS/);assert.match(uiText(tree),/ครบตามเป้าหมาย/);
    workspace.can_edit=false;workspace.can_review=true;workspace.request.status='submitted';workspace.request.current_version=1;
    const reviewer=uiHarness(workspace,{id:ids.manager,role:'manager'},{review:true});tree=await settleUi(reviewer);
    const buttons=uiElements(tree).filter(node=>node.type==='button'&&uiText(node)==='Approve AS removal');assert.equal(buttons.length,2);
    global.confirm=message=>{prompts.push(message);return true;};await buttons[0].props.onClick();
    assert.match(prompts[0],/Approve removal/);assert.equal(reviewer.calls.find(call=>call.name==='as_revision_review').args.target_item_id,'first');
    assert.equal(uiButton(tree,'Save Draft'),undefined);
  }finally{global.confirm=previous;}
});

test('pre-creation history excludes new tasks from all earlier assessment windows across later publications',()=>{
  const {tasksAtAssessmentPeriod}=loadTs('utils/asRevisionHistory.ts');
  const task={id:'new',name:'Latest AS',weight:30,task_source:'as_original',as_business_history:[
    {replaced_at:'2027-01-01',configuration:null},
    {replaced_at:'2028-01-01',configuration:{business:{name:'First AS',weight:20},as_archived_at:null}},
  ]};
  assert.deepEqual(tasksAtAssessmentPeriod([task],{self_start_at:'2026-01-01'}),[]);
  assert.equal(tasksAtAssessmentPeriod([task],{self_start_at:'2027-06-01'})[0].weight,20);
  assert.equal(tasksAtAssessmentPeriod([task],{self_start_at:'2028-06-01'})[0].weight,30);
  assert.deepEqual(tasksAtAssessmentPeriod([task],{}),[]);
});

test('period UI confirms deletion, disables history rows, redirects detail and preserves rows on server errors',async()=>{
  const previousConfirm=global.confirm;const prompts=[];
  const empty={id:'empty',title:'Unused annual period',year:2026,cycle:'Annual',starts_at:'2026-01-01',ends_at:'2026-12-31',status:'draft',revision:2,eligible_team_ids:[],eligible_profile_ids:[]};
  const captured={...empty,id:'captured',title:'Historical period',status:'closed'};
  const options={component:'RevisionPeriods',params:{period_id:empty.id},rows:{as_revision_periods:[empty,captured],as_revision_requests:[{id:'request',period_id:captured.id}],profiles:[],teams:[],as_revision_items:[]}};
  const admin={id:ids.admin,role:'admin',display_name:'Admin'};
  try{
    const harness=uiHarness({},admin,{},options);let tree=await settleUi(harness);
    const buttons=uiElements(tree).filter(node=>node.type==='button'&&uiText(node)==='Delete period');
    assert.equal(buttons.length,3);assert.equal(buttons[0].props.disabled,false);assert.equal(buttons[2].props.disabled,true);
    global.confirm=()=>false;await buttons[0].props.onClick();assert.equal(harness.calls.length,0);
    global.confirm=message=>{prompts.push(message);return true;};await buttons[0].props.onClick();tree=harness.render();
    assert.match(prompts[0],/Unused annual period/);assert.match(prompts[0],/cannot be undone/);
    assert.deepEqual(harness.calls[0],{name:'as_revision_delete_period',args:{target_period_id:empty.id,expected_revision:2}});
    assert.deepEqual(harness.routes,['/admin/as-revisions']);assert.equal(uiText(tree).includes(empty.title),false);assert.match(uiText(tree),/period deleted/);
    const failed=uiHarness({},admin,{},{...options,deleteError:'Period changed; reload before deleting'});tree=await settleUi(failed);
    await uiButton(tree,'Delete period').props.onClick();tree=failed.render();assert.match(uiText(tree),/Period changed/);assert.ok(uiText(tree).includes(empty.title));assert.deepEqual(failed.routes,[]);
    for(const role of ['manager','user']){const denied=uiHarness({},{id:ids.user,role},{},options);tree=await settleUi(denied);assert.equal(uiButton(tree,'Delete period'),undefined);}
  }finally{global.confirm=previousConfirm;}
});

function deletionUiOptions(overrides={}){
  const period={id:'test-period',title:'AS test period',status:'closed',revision:2,year:2026,cycle:'Annual',starts_at:'2026-01-01',ends_at:'2026-12-31',eligible_team_ids:[],eligible_profile_ids:[]};
  return {component:'RevisionPeriods',params:{period_id:period.id},rows:{as_revision_periods:[period],as_revision_requests:[{id:'employee-request',period_id:period.id,employee_id:'Staff A',status:'submitted',current_version:1}],as_revision_items:[{id:'item',request_id:'employee-request',action:'original',review_status:'pending'}],profiles:[],teams:[]},deletionPreview:{period_id:period.id,title:period.title,revision:2,contents_token:'server-preview-token',can_delete:true,blocked_reason:null,counts:{employees:1,drafts:0,submitted:1,returned:0,approved:0,cancelled:0,published:0,items:1,versions:1,reviews:1,publications:0}},...overrides};
}

test('admin cleanup UI previews scoped counts, requires the exact title, supports cancellation and redirects only on success',async()=>{
  const options=deletionUiOptions();const harness=uiHarness({},{id:ids.admin,role:'admin'},{},options);
  let tree=await settleUi(harness);assert.ok(uiButton(tree,'ตรวจสอบข้อมูลก่อนลบ'));assert.equal(uiButton(tree,'ลบ Period และข้อมูล Revision ทั้งหมด'),undefined);
  await uiButton(tree,'ตรวจสอบข้อมูลก่อนลบ').props.onClick();tree=harness.render();
  const form=uiElements(tree).find(node=>node.type==='form'&&uiText(node).includes('พิมพ์ชื่อ Period เพื่อยืนยัน'));
  assert.ok(form);assert.match(uiText(form),/พนักงาน \/ Revision1/);assert.match(uiText(tree),/งานจริงและข้อมูลประเมินจะไม่ถูกลบ/);
  assert.equal(uiButton(tree,'ลบ Period และข้อมูล Revision ทั้งหมด').props.disabled,true);
  const input=uiElements(form).find(node=>node.type==='input');assert.equal(input.props.value,'');
  input.props.onChange({target:{value:'Wrong name'}});tree=harness.render();
  assert.equal(uiButton(tree,'ลบ Period และข้อมูล Revision ทั้งหมด').props.disabled,true);
  await uiElements(tree).find(node=>node.type==='form'&&uiText(node).includes('พิมพ์ชื่อ Period เพื่อยืนยัน')).props.onSubmit({preventDefault(){}});
  assert.equal(harness.calls.some(call=>call.name==='as_revision_delete_unpublished_period'),false);
  uiButton(tree,'Cancel deletion').props.onClick();tree=harness.render();assert.equal(uiButton(tree,'ลบ Period และข้อมูล Revision ทั้งหมด'),undefined);
  await uiButton(tree,'ตรวจสอบข้อมูลก่อนลบ').props.onClick();tree=harness.render();
  let confirmation=uiElements(tree).find(node=>node.type==='label'&&uiText(node).startsWith('พิมพ์ชื่อ Period เพื่อยืนยัน'));
  uiElements(confirmation).find(node=>node.type==='input').props.onChange({target:{value:options.deletionPreview.title}});tree=harness.render();
  assert.equal(uiButton(tree,'ลบ Period และข้อมูล Revision ทั้งหมด').props.disabled,false);
  await uiElements(tree).find(node=>node.type==='form'&&uiText(node).includes('พิมพ์ชื่อ Period เพื่อยืนยัน')).props.onSubmit({preventDefault(){}});tree=harness.render();
  const call=harness.calls.find(call=>call.name==='as_revision_delete_unpublished_period');
  assert.deepEqual(call.args,{target_period_id:'test-period',expected_revision:2,confirmation_title:'AS test period',expected_contents_token:'server-preview-token'});
  assert.deepEqual(harness.routes,['/admin/as-revisions']);assert.match(uiText(tree),/period deleted/);
  assert.equal(uiText(tree).includes('Staff A'),false);assert.equal(uiText(tree).includes('AS test period'),false);
});

test('cleanup UI blocks unauthorized/open/published scopes and forces a new preview after server errors',async()=>{
  for(const role of ['user','manager']){
    const harness=uiHarness({},{id:ids.user,role},{},deletionUiOptions());const tree=await settleUi(harness);
    assert.equal(uiButton(tree,'ตรวจสอบข้อมูลก่อนลบ'),undefined);
  }
  for(const status of ['open','draft']){
    const options=deletionUiOptions();options.rows.as_revision_periods[0].status=status;
    const harness=uiHarness({},{id:ids.admin,role:'admin'},{},options);let tree=await settleUi(harness);
    assert.equal(uiButton(tree,'ตรวจสอบข้อมูลก่อนลบ').props.disabled,true);
    await uiButton(tree,'ตรวจสอบข้อมูลก่อนลบ').props.onClick();assert.equal(harness.calls.length,0);
  }
  const published=deletionUiOptions();published.rows.as_revision_requests[0].status='published';
  const publishedHarness=uiHarness({},{id:ids.admin,role:'admin'},{},published);let tree=await settleUi(publishedHarness);
  assert.equal(uiButton(tree,'ตรวจสอบข้อมูลก่อนลบ').props.disabled,true);assert.match(uiText(tree),/Published แล้ว/);
  const blocked=deletionUiOptions();blocked.deletionPreview.can_delete=false;blocked.deletionPreview.blocked_reason='Cannot delete a period with publication history';
  const blockedHarness=uiHarness({},{id:ids.admin,role:'admin'},{},blocked);tree=await settleUi(blockedHarness);
  await uiButton(tree,'ตรวจสอบข้อมูลก่อนลบ').props.onClick();tree=blockedHarness.render();
  assert.match(uiText(tree),/publication history/);assert.equal(uiButton(tree,'ลบ Period และข้อมูล Revision ทั้งหมด').props.disabled,true);
  const options=deletionUiOptions({cleanupError:'Revision data changed; preview again before deleting'});
  const failed=uiHarness({},{id:ids.admin,role:'admin'},{},options);tree=await settleUi(failed);
  await uiButton(tree,'ตรวจสอบข้อมูลก่อนลบ').props.onClick();tree=failed.render();
  const form=uiElements(tree).find(node=>node.type==='form'&&uiText(node).includes('พิมพ์ชื่อ Period เพื่อยืนยัน'));
  uiElements(form).find(node=>node.type==='input').props.onChange({target:{value:options.deletionPreview.title}});tree=failed.render();
  await uiElements(tree).find(node=>node.type==='form'&&uiText(node).includes('พิมพ์ชื่อ Period เพื่อยืนยัน')).props.onSubmit({preventDefault(){}});tree=failed.render();
  assert.match(uiText(tree),/Revision data changed/);assert.ok(uiText(tree).includes('AS test period'));
  const requestTable=uiElements(tree).find(node=>node.type?.name==='RequestTable');assert.equal(requestTable.props.requests[0].employee_id,'Staff A');assert.deepEqual(failed.routes,[]);
  assert.equal(uiButton(tree,'ลบ Period และข้อมูล Revision ทั้งหมด'),undefined);
  assert.ok(uiButton(tree,'ตรวจสอบข้อมูลก่อนลบ'));
});

test('employee UI saves drafts only through RPC and gates submission on comparison confirmation',async()=>{
  const task={id:'task',name:'AS job',weight:100,progress:20,task_source:'as_original'};
  const item={id:'item',request_id:'request',source_task_id:task.id,parent_task_id:null,kind:'original',action:'original',original_business:{name:task.name,weight:100},business:{name:task.name,weight:100},review_status:'pending'};
  const workspace={request:{id:'request',employee_id:'Staff A',baseline:[task],status:'draft',draft_revision:0,current_version:0},period:{title:'Annual AS',weight_target:100},items:[item],versions:[],reviews:[],publication:null,can_edit:true,can_review:false};
  const harness=uiHarness(workspace,{id:ids.user,display_name:'Staff A',role:'user'},{});let tree=await settleUi(harness);
  const name=uiElements(tree).find(node=>node.type==='input'&&node.props.value===task.name);assert.ok(name);assert.equal(name.props.disabled,false);
  name.props.onChange({target:{value:'Revised AS job'}});tree=harness.render();assert.equal(uiButton(tree,'Save Draft').props.disabled,false);
  await uiButton(tree,'Save Draft').props.onClick();tree=harness.render();assert.match(uiText(tree),/Draft saved/);
  const saved=harness.calls.find(call=>call.name==='as_revision_save_draft');assert.equal(saved.args.item_changes[0].business.name,'Revised AS job');
  assert.equal(saved.args.expected_draft_revision,0);
  const compare=uiHarness(workspace,{id:ids.user,display_name:'Staff A',role:'user'},{compare:true});tree=await settleUi(compare);
  assert.equal(uiButton(tree,'Submit for Approval').props.disabled,true);
  uiElements(tree).find(node=>node.type==='input'&&node.props.type==='checkbox').props.onChange({target:{checked:true}});tree=compare.render();
  assert.equal(uiButton(tree,'Submit for Approval').props.disabled,false);await uiButton(tree,'Submit for Approval').props.onClick();
  assert.equal(compare.calls.find(call=>call.name==='as_revision_submit').args.comparison_confirmed,true);
  assert.equal(uiButton(tree,'Approve AS job'),undefined);
});

test('review UI uses version-checked job approvals and requires a return reason',async()=>{
  const previousConfirm=global.confirm;global.confirm=()=>true;
  try{
    const task={id:'task',name:'AS job',weight:100,task_source:'as_original'};
    const item={id:'item',source_task_id:'task',parent_task_id:null,kind:'original',action:'original',business:{name:task.name,weight:100},original_business:{name:task.name,weight:100},review_status:'pending'};
    const workspace={request:{id:'request',employee_id:'Staff A',baseline:[task],status:'submitted',draft_revision:1,current_version:2},period:{title:'Annual AS',weight_target:100},items:[item],versions:[],reviews:[],publication:null,can_edit:false,can_review:true};
    const harness=uiHarness(workspace,{id:ids.manager,role:'manager',display_name:'Manager'},{review:true});let tree=await settleUi(harness);
    assert.equal(uiButton(tree,'Return for Revision').props.disabled,true);assert.equal(uiButton(tree,'Save Draft'),undefined);
    await uiButton(tree,'Approve AS job').props.onClick();
    const approved=harness.calls.find(call=>call.name==='as_revision_review');assert.equal(approved.args.target_item_id,'item');assert.equal(approved.args.expected_version,2);
    tree=harness.render();uiElements(tree).find(node=>node.type==='textarea').props.onChange({target:{value:'Please clarify workload'}});tree=harness.render();
    assert.equal(uiButton(tree,'Return for Revision').props.disabled,false);await uiButton(tree,'Return for Revision').props.onClick();
    assert.equal(harness.calls.at(-2).args.review_comment,'Please clarify workload');
  }finally{global.confirm=previousConfirm;}
});

test('comparison covers every supported field, archived tracking is excluded and assessment configuration is period-stable',()=>{
  const helpers=loadTs('utils/asRevision.ts',{'./supabase':{supabase:{}}});
  const business={name:'Old AS',weight:100};
  const item={id:'i',source_task_id:'root',parent_task_id:null,kind:'original',action:'original',original_business:business,business:{...business}};
  for(const [field] of helpers.REVISION_FIELDS){const changed={...item,business:{...business,[field]:'changed'}};assert.ok(helpers.revisionDifferences(changed).some(([key])=>key===field),field);}
  const history=loadTs('utils/asRevisionHistory.ts');const tracking=loadTs('utils/userAddedProgress.ts');
  const oldTask={id:'added',name:'Supporting activity',parent_id:'root',weight:0,task_source:'user_added',counts_toward_assessment:false,include_in_ai_summary:true,as_archived_at:null,progress:70,user_added_weight:65,user_added_weight_is_manual:true};
  const promoted={...oldTask,name:'New AS',task_source:'as_original',weight:100,counts_toward_assessment:true,
    as_business_history:[{replaced_at:'2027-01-01T00:00:00Z',configuration:{business:{name:oldTask.name,weight:0},task_source:'user_added',counts_toward_assessment:false,as_archived_at:null}}]};
  const archived={...oldTask,id:'archived',as_archived_at:'2027-01-01T00:00:00Z',as_business_history:[{replaced_at:'2027-01-01T00:00:00Z',configuration:{business:{name:oldTask.name,weight:0},task_source:'user_added',counts_toward_assessment:false,as_archived_at:null}}]};
  const old=history.tasksAtAssessmentPeriod([promoted,archived],{self_start_at:'2026-01-01'});
  assert.equal(old.length,2);assert.equal(old[0].task_source,'user_added');assert.equal(old[0].weight,0);
  assert.equal(old[0].progress,70);assert.equal(old[0].user_added_weight_is_manual,true);
  assert.equal(loadTs('utils/evaluationTasks.ts').getEvaluableTasks(old).length,0);
  const current=history.tasksAtAssessmentPeriod([promoted,archived],{self_start_at:'2027-02-01'});
  assert.equal(current.length,1);assert.equal(current[0].weight,100);
  assert.equal(tracking.getTrackingTaskContext([promoted,archived]).length,1);
  assert.equal(tracking.calculateAutoUserAddedWeights([oldTask,archived]).weights.archived,undefined);
});

test('milestone 3: serialized duplicate approvals publish exactly once; live membership drift blocks publication',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3);
  try{
    await rpc('as_revision_set_period_status',[period.id,'open',0]);const request=(await db.query("SELECT * FROM as_revision_requests WHERE employee_id='Staff A'")).rows[0];
    await login(ids.user);await rpc('as_revision_submit',[request.id,0,true]);
    await login(ids.admin);
    const inserted=(await db.query("INSERT INTO tasks(name,assignee,team_id,parent_id,task_source,weight,counts_toward_assessment,include_in_ai_summary) VALUES('New activity','Staff A',$1,$2,'user_added',0,false,true) RETURNING id",[ids.team,ids.b])).rows[0];
    await login(ids.manager);const workspace=await rpc('as_revision_workspace',[request.id]);const required=workspace.items.filter(item=>item.action==='original');
    for(const item of required.slice(0,-1))await rpc('as_revision_review',[request.id,item.id,'approve','',1]);
    await assert.rejects(rpc('as_revision_review',[request.id,required.at(-1).id,'approve','',1]),/membership changed/);
    await login(ids.admin);await db.query('DELETE FROM tasks WHERE id=$1',[inserted.id]);
    await login(ids.manager);
    const results=await Promise.all([rpc('as_revision_review',[request.id,required.at(-1).id,'approve','First',1]),rpc('as_revision_review',[request.id,required.at(-1).id,'approve','Retry',1])]);
    assert.ok(results.every(result=>result.status==='published'));
    const after=await rpc('as_revision_workspace',[request.id]);assert.equal(after.reviews.filter(event=>event.action==='publish').length,1);
    assert.equal(after.reviews.filter(event=>event.action==='approve'&&event.item_id===required.at(-1).id).length,1);
  }finally{await db.close();}
});

test('milestone 3: per-employee atomic publication, promotion, archive, idempotence and scoped security',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3);
  try {
    await rpc('as_revision_set_period_status',[period.id,'open',0]);
    const requests=(await db.query('SELECT * FROM as_revision_requests')).rows;
    const request=requests.find(row=>row.employee_id==='Staff A');
    const original=(await db.query('SELECT * FROM tasks ORDER BY id')).rows;
    await login(ids.user);let workspace=await rpc('as_revision_workspace',[request.id]);
    const items=workspace.items.map(item=>({...item,business:{...item.business}}));
    const added=items.find(item=>item.source_task_id===ids.added);added.action='promote';added.business.weight=40;
    added.business.name='Approved promotion';
    await rpc('as_revision_save_draft',[request.id,0,JSON.stringify(items)]);
    await rpc('as_revision_submit',[request.id,1,true]);
    await assert.rejects(rpc('as_revision_review',[request.id,items[0].id,'approve','',1]),/non-self reviewer/);
    await assert.rejects(rpc('as_revision_publish_internal',[request.id,1]),/permission denied/);
    await assert.rejects(db.query('INSERT INTO as_revision_write_guards VALUES($1,txid_current(),auth.uid())',[request.id]),/permission denied/);
    await login(ids.manager);
    await assert.rejects(rpc('as_revision_review',[requests.find(row=>row.employee_id==='Staff B').id,null,'comment','Forbidden',0]),/non-self reviewer/);
    await assert.rejects(rpc('as_revision_review',[request.id,null,'return','',1]),/return reason/);
    await assert.rejects(rpc('as_revision_review',[request.id,items[0].id,'approve','',null]),/version changed/);
    const required=items.filter(item=>['original','promote'].includes(item.action));
    for(const item of required.slice(0,-1))await rpc('as_revision_review',[request.id,item.id,'approve','Checked',1]);
    await login(ids.admin);assert.deepEqual((await db.query('SELECT * FROM tasks ORDER BY id')).rows,original);
    await login(ids.manager);
    const published=await rpc('as_revision_review',[request.id,required.at(-1).id,'approve','Final approval',1]);
    assert.equal(published.status,'published');
    await login(ids.admin);
    const after=(await db.query('SELECT * FROM tasks ORDER BY id')).rows;
    assert.equal(after.length,original.length);
    const promoted=after.find(row=>row.id===ids.added);assert.equal(promoted.task_source,'as_original');assert.equal(promoted.weight,'40');assert.equal(promoted.counts_toward_assessment,true);
    assert.equal(promoted.progress,'100');assert.equal(promoted.user_added_weight,'50');
    const archived=after.find(row=>row.id===ids.excluded);assert.ok(archived.as_archived_at);assert.equal(archived.name,'Historical added');
    assert.equal((await db.query('SELECT status FROM as_revision_requests WHERE employee_id=$1',['Staff B'])).rows[0].status,'draft');
    assert.deepEqual((await db.query('SELECT task_id,weight FROM assessment_task_snapshots ORDER BY task_id')).rows,[{task_id:ids.b,weight:'40'},{task_id:ids.c,weight:'60'}]);
    for(const row of after)assert.equal(row.progress,original.find(task=>task.id===row.id).progress);
    await db.exec('RESET ROLE');assert.equal(Number((await db.query('SELECT count(*) AS count FROM as_revision_write_guards')).rows[0].count),0);
    await db.exec(fs.readFileSync('docs/as-revision-postcheck.sql','utf8'));await login(ids.admin);
    await rpc('as_revision_publish',[request.id,1]);await rpc('as_revision_review',[request.id,required[0].id,'approve','Retry',1]);
    assert.equal((await db.query('SELECT * FROM as_revision_publications')).rows.length,1);
    await assert.rejects(db.query("UPDATE tasks SET as_archived_at=NULL WHERE id=$1",[ids.excluded]),/Archived tasks/);
    await assert.rejects(db.query("UPDATE tasks SET as_business_history='[]' WHERE id=$1",[ids.a]),/lifecycle metadata/);
  }finally{await db.close();}
});

test('milestone 3: scoped returns, immutable resubmissions, closed-window extension and conflict rollback',{skip:!process.env.MONTHLY_REVIEW_PGLITE_PATH},async()=>{
  const {db,login,rpc,period}=await fixture(3);
  try {
    const opened=await rpc('as_revision_set_period_status',[period.id,'open',0]);
    const request=(await db.query("SELECT * FROM as_revision_requests WHERE employee_id='Staff A'")).rows[0];
    await login(ids.user);let workspace=await rpc('as_revision_workspace',[request.id]);
    const kept=workspace.items.find(item=>item.source_task_id===ids.added);kept.action='keep';
    await rpc('as_revision_save_draft',[request.id,0,JSON.stringify(workspace.items)]);await rpc('as_revision_submit',[request.id,1,true]);
    await login(ids.admin);await rpc('as_revision_set_period_status',[period.id,'closed',opened.revision]);
    await login(ids.manager);
    const b=workspace.items.find(item=>item.source_task_id===ids.b);
    await rpc('as_revision_review',[request.id,b.id,'approve','',1]);
    await rpc('as_revision_review',[request.id,b.id,'return','Please revise output',1]);
    await login(ids.user);workspace=await rpc('as_revision_workspace',[request.id]);assert.equal(workspace.can_edit,false);
    await assert.rejects(rpc('as_revision_save_draft',[request.id,workspace.request.draft_revision,JSON.stringify(workspace.items)]),/Only the owner/);
    await login(ids.admin);await rpc('as_revision_admin_exception',[request.id,'extend','Allow requested correction','2099-01-01T00:00:00Z']);
    await login(ids.user);workspace=await rpc('as_revision_workspace',[request.id]);assert.equal(workspace.can_edit,true);
    const illegal=structuredClone(workspace.items);illegal.find(item=>item.source_task_id===ids.c).business.name='Not returned';
    await assert.rejects(rpc('as_revision_save_draft',[request.id,workspace.request.draft_revision,JSON.stringify(illegal)]),/Only returned/);
    workspace.items.find(item=>item.id===b.id).business.output='Corrected deliverable';
    const saved=await rpc('as_revision_save_draft',[request.id,workspace.request.draft_revision,JSON.stringify(workspace.items)]);
    await rpc('as_revision_submit',[request.id,saved.draft_revision,true]);
    workspace=await rpc('as_revision_workspace',[request.id]);assert.equal(workspace.versions.length,2);assert.ok(workspace.items.every(item=>item.review_status==='pending'));
    assert.notEqual(workspace.versions.find(row=>row.version_no===1).items.find(item=>item.id===b.id).business.output,'Corrected deliverable');
    await login(ids.admin);await db.query('UPDATE tasks SET name=$1 WHERE id=$2',['Concurrent live edit',ids.c]);
    await login(ids.manager);const required=workspace.items.filter(item=>item.action==='original');
    for(const item of required.slice(0,-1))await rpc('as_revision_review',[request.id,item.id,'approve','',2]);
    await assert.rejects(rpc('as_revision_review',[request.id,required.at(-1).id,'approve','',2]),/business\/ownership\/hierarchy conflict/);
    workspace=await rpc('as_revision_workspace',[request.id]);assert.equal(workspace.request.status,'submitted');assert.equal(workspace.publication,null);
    assert.equal(workspace.items.find(item=>item.id===required.at(-1).id).review_status,'pending');
    await login(ids.admin);await db.query('UPDATE tasks SET name=$1 WHERE id=$2',['AS C',ids.c]);
    await login(ids.manager);await rpc('as_revision_review',[request.id,required.at(-1).id,'approve','',2]);
    await login(ids.admin);assert.equal(Number((await db.query('SELECT user_added_weight FROM tasks WHERE id=$1',[ids.added])).rows[0].user_added_weight),100);
    const rebalanced=(await db.query('SELECT * FROM rebalance_user_added_task_weights($1,false)',[ids.b])).rows;assert.equal(rebalanced.length,1);
  }finally{await db.close();}
});
