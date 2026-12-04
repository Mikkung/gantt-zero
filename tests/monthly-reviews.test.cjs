const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

function loadHelpers(client = {}) {
  const filename = path.resolve('utils/monthlyReviews.ts');
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = module.paths;
  mod.require = name => name === './supabase' ? { supabase: client } : require(name);
  mod._compile(compiled, filename);
  return mod.exports;
}

test('monthly review access uses real roles and current employee teams', () => {
  const { canAccessMonthlyReviews, canReviewEmployee, monthlyReviewHref } = loadHelpers();
  const employee = { role: 'user', team_id: 'team-a' };
  assert.equal(canAccessMonthlyReviews({ role: 'user' }, 'manager'), false);
  assert.equal(canAccessMonthlyReviews({ role: 'manager' }, 'admin'), false);
  assert.equal(canAccessMonthlyReviews({ role: 'admin' }, 'manager'), true);
  assert.equal(canReviewEmployee({ role: 'admin' }, employee), true);
  assert.equal(canReviewEmployee({ role: 'manager', team_id: 'team-a' }, employee), true);
  assert.equal(canReviewEmployee({ role: 'manager', team_id: 'team-b' }, employee), false);
  assert.equal(canReviewEmployee({ role: 'manager', team_id: null }, { role: 'user', team_id: null }), false);
  assert.equal(canReviewEmployee({ role: 'user', team_id: 'team-a' }, employee), false);
  assert.equal(monthlyReviewHref('manager', 'period', 'ชื่อ / name'), '/manager/monthly-reviews/period/' + encodeURIComponent('ชื่อ / name'));
});

test('monthly queries paginate and retain employee filters', async () => {
  const calls = [];
  const client = { from(table) {
    let offset;
    const filters = {};
    const query = {
      select() { return this; }, order() { return this; },
      range(start) { offset = start; return this; },
      eq(key, value) { filters[key] = value; return this; },
      then(resolve) {
        calls.push({ table, offset, filters });
        return Promise.resolve({ data: Array.from({ length: offset === 0 ? 500 : 1 }, (_, i) => ({ id: offset + i })), error: null }).then(resolve);
      },
    };
    return query;
  } };
  const { loadMonthlyRows } = loadHelpers(client);
  const rows = await loadMonthlyRows('tasks', { assignee: 'Reviewer A' });
  assert.equal(rows.length, 501);
  assert.deepEqual(calls.map(call => call.offset), [0, 500]);
  assert.ok(calls.every(call => call.filters.assignee === 'Reviewer A'));
});

const pglitePath = process.env.MONTHLY_REVIEW_PGLITE_PATH;
test('migration enforces monthly review persistence and role boundaries', { skip: !pglitePath }, async t => {
  const { PGlite } = require(pglitePath);
  const db = new PGlite();
  const ids = {
    admin: '10000000-0000-0000-0000-000000000001',
    manager: '10000000-0000-0000-0000-000000000002',
    employee: '10000000-0000-0000-0000-000000000003',
    outsider: '10000000-0000-0000-0000-000000000004',
    noTeam: '10000000-0000-0000-0000-000000000005',
    invalidRole: '10000000-0000-0000-0000-000000000006',
  };
  let periodId;
  async function login(id, role = 'authenticated') {
    await db.exec('RESET ROLE');
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [id ?? '']);
    await db.exec(`SET ROLE ${role}`);
  }
  const save = (employee, mark, comment = 'Monthly comment') => db.query(
    'SELECT * FROM public.save_monthly_progress_review($1, $2, $3, $4)', [periodId, employee, comment, mark],
  );
  try {
    await db.exec(`
      CREATE ROLE authenticated;
      CREATE ROLE anon;
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
        $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      GRANT USAGE ON SCHEMA auth TO authenticated, anon;
      CREATE TABLE public.profiles (id uuid PRIMARY KEY, display_name text UNIQUE, role text, team_id uuid);
      CREATE TABLE public.tasks (id uuid PRIMARY KEY, name text, assignee text, progress int, weight numeric);
      INSERT INTO public.profiles VALUES
        ('${ids.admin}', 'Admin', 'admin', NULL),
        ('${ids.manager}', 'Manager A', 'manager', '20000000-0000-0000-0000-000000000001'),
        ('${ids.employee}', 'Employee A', 'user', '20000000-0000-0000-0000-000000000001'),
        ('${ids.outsider}', 'Employee B', 'user', '20000000-0000-0000-0000-000000000002'),
        ('${ids.noTeam}', 'Manager no team', 'manager', NULL),
        ('${ids.invalidRole}', 'Invalid role', NULL, NULL);
      INSERT INTO public.tasks VALUES ('30000000-0000-0000-0000-000000000001', 'Task', 'Employee A', 42, 10);
      CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
        $$ SELECT role = 'admin' FROM public.profiles WHERE id = auth.uid() $$;
      CREATE FUNCTION public.is_manager() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
        $$ SELECT role = 'manager' FROM public.profiles WHERE id = auth.uid() $$;
      CREATE FUNCTION public.can_manager_view_team_employee(employee text) RETURNS boolean
        LANGUAGE sql STABLE SECURITY DEFINER AS $$
          SELECT EXISTS (SELECT 1 FROM public.profiles actor JOIN public.profiles target
            ON target.team_id = actor.team_id WHERE actor.id = auth.uid() AND actor.role = 'manager'
            AND target.role = 'user' AND target.display_name = employee) $$;
      CREATE FUNCTION public.set_updated_at() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$;
    `);
    await db.exec(fs.readFileSync(path.resolve('supabase/migrations/20261007000000_add_monthly_progress_reviews.sql'), 'utf8'));

    await t.test('admin creates a period; duplicate months and invalid months are rejected', async () => {
      await login(ids.admin);
      const result = await db.query("INSERT INTO monthly_review_periods(name, year, month, created_by) VALUES ('October', 2026, 10, $1) RETURNING *", [ids.admin]);
      periodId = result.rows[0].id;
      await assert.rejects(db.query("INSERT INTO monthly_review_periods(name, year, month) VALUES ('Duplicate', 2026, 10)"), /unique/i);
      await assert.rejects(db.query("INSERT INTO monthly_review_periods(name, year, month) VALUES ('Invalid', 2026, 13)"), /check/i);
    });
    await t.test('manager saves comment, marks reviewed, and status persists on later comment save', async () => {
      await login(ids.manager);
      const draft = (await save('Employee A', false)).rows[0];
      assert.equal(draft.review_status, 'not_reviewed');
      assert.equal(draft.reviewer_id, ids.manager);
      assert.equal(draft.team_id, '20000000-0000-0000-0000-000000000001');
      const reviewed = (await save('Employee A', true, 'Reviewed comment')).rows[0];
      assert.equal(reviewed.review_status, 'reviewed');
      assert.ok(reviewed.reviewed_at);
      const edited = (await save('Employee A', false, 'Updated comment')).rows[0];
      assert.equal(edited.review_status, 'reviewed');
      assert.deepEqual(edited.reviewed_at, reviewed.reviewed_at);
      const reload = await db.query('SELECT * FROM monthly_progress_reviews WHERE period_id = $1', [periodId]);
      assert.equal(reload.rows[0].review_comment, 'Updated comment');
      assert.equal(reload.rows.length, 1);
    });
    await t.test('manager cannot write another team, create a period, or bypass the RPC', async () => {
      await login(ids.manager);
      await assert.rejects(save('Employee B', true), /not available/i);
      await assert.rejects(db.query("INSERT INTO monthly_review_periods(name, year, month) VALUES ('November', 2026, 11)"), /row-level security/i);
      await assert.rejects(db.query("UPDATE monthly_progress_reviews SET review_status = 'not_reviewed'"), /permission denied/i);
      await login(ids.noTeam);
      await assert.rejects(save('Employee A', true), /not available/i);
    });
    await t.test('admin reviews any team; managers read only their team', async () => {
      await login(ids.admin);
      await save('Employee B', true);
      assert.equal((await db.query('SELECT * FROM monthly_progress_reviews')).rows.length, 2);
      await login(ids.manager);
      const rows = (await db.query('SELECT * FROM monthly_progress_reviews')).rows;
      assert.equal(rows.length, 1);
      assert.equal(rows[0].employee_id, 'Employee A');
    });
    await t.test('user, invalid role and anonymous cannot review', async () => {
      await login(ids.employee);
      assert.equal((await db.query('SELECT * FROM monthly_review_periods')).rows.length, 0);
      assert.equal((await db.query('SELECT * FROM monthly_progress_reviews')).rows.length, 0);
      await assert.rejects(save('Employee A', true), /Only admins and managers/i);
      await login(ids.invalidRole);
      await assert.rejects(save('Employee A', true), /Only admins and managers/i);
      await login(null, 'anon');
      await assert.rejects(save('Employee A', true), /permission denied/i);
    });
    await t.test('closed periods reject saves; reopen enables save; task fields stay intact', async () => {
      await login(ids.admin);
      await db.query("UPDATE monthly_review_periods SET status = 'closed' WHERE id = $1", [periodId]);
      await assert.rejects(save('Employee A', false), /period is closed/i);
      await login(ids.manager);
      await assert.rejects(save('Employee A', true), /period is closed/i);
      await login(ids.admin);
      await db.query("UPDATE monthly_review_periods SET status = 'open' WHERE id = $1", [periodId]);
      await save('Employee A', false, 'After reopening');
      await login(null);
      await db.exec('RESET ROLE');
      const task = (await db.query('SELECT * FROM tasks')).rows[0];
      assert.equal(task.progress, 42);
      assert.equal(Number(task.weight), 10);
    });
    await t.test('employee feedback migration is additive and releases historical reviewed feedback only', async () => {
      const policies = (await db.query("SELECT * FROM pg_policies WHERE tablename IN ('monthly_review_periods','monthly_progress_reviews') ORDER BY tablename,policyname")).rows;
      const writer = (await db.query("SELECT pg_get_functiondef('public.save_monthly_progress_review(uuid,text,text,boolean)'::regprocedure) AS definition")).rows;
      await db.exec(fs.readFileSync('supabase/migrations/20261204010000_employee_monthly_review_feedback.sql', 'utf8'));
      assert.deepEqual((await db.query("SELECT * FROM pg_policies WHERE tablename IN ('monthly_review_periods','monthly_progress_reviews') ORDER BY tablename,policyname")).rows, policies);
      assert.deepEqual((await db.query("SELECT pg_get_functiondef('public.save_monthly_progress_review(uuid,text,text,boolean)'::regprocedure) AS definition")).rows, writer);
      const fn = (await db.query("SELECT prosecdef,provolatile,proconfig,pronargs FROM pg_proc WHERE oid='public.get_my_monthly_review_feedback()'::regprocedure")).rows[0];
      assert.equal(fn.prosecdef, true); assert.equal(fn.provolatile, 's'); assert.equal(fn.pronargs, 0);
      assert.ok(fn.proconfig.some(value => value === 'search_path=""'));
      // Simulate self-only profile RLS: the RPC may reveal just the associated reviewer's name.
      await db.exec('ALTER TABLE profiles ENABLE ROW LEVEL SECURITY; GRANT SELECT ON profiles TO authenticated; CREATE POLICY profile_self ON profiles FOR SELECT TO authenticated USING (id=auth.uid())');
      await login(ids.employee);
      const historical = (await db.query('SELECT * FROM public.get_my_monthly_review_feedback()')).rows;
      assert.equal(historical.length, 1); assert.equal(historical[0].period_name, 'October');
      assert.equal(historical[0].review_comment, 'After reopening'); assert.equal(historical[0].reviewer_name, 'Admin');
      assert.deepEqual((await db.query('SELECT display_name FROM profiles')).rows, [{ display_name: 'Employee A' }]);
      assert.equal((await db.query('SELECT * FROM monthly_progress_reviews')).rows.length, 0);
      assert.equal((await db.query('SELECT * FROM monthly_review_periods')).rows.length, 0);
    });
    await t.test('admin and manager drafts stay private; Reviewed releases only the authenticated employee comment', async () => {
      await login(ids.admin);
      periodId = (await db.query("INSERT INTO monthly_review_periods(name,year,month) VALUES('January',2027,1) RETURNING id")).rows[0].id;
      await save('Employee A', false, 'Private admin draft'); await save('Employee B', false, 'Private other employee draft');
      await login(ids.employee);
      assert.equal((await db.query('SELECT * FROM get_my_monthly_review_feedback()')).rows.length, 1);
      await login(ids.manager); await save('Employee A', false, 'Private manager draft');
      await login(ids.employee);
      assert.equal((await db.query('SELECT * FROM get_my_monthly_review_feedback()')).rows.some(row => row.period_id === periodId), false);
      await login(ids.manager); await save('Employee A', true, 'Manager reviewed A');
      await login(ids.admin); await save('Employee B', true, 'Admin reviewed B');
      await login(ids.employee);
      const a = (await db.query('SELECT * FROM get_my_monthly_review_feedback()')).rows;
      assert.equal(a.length, 2); assert.equal(a[0].review_comment, 'Manager reviewed A'); assert.equal(a[0].reviewer_name, 'Manager A');
      assert.ok(a.every(row => row.review_comment !== 'Admin reviewed B'));
      await assert.rejects(db.query('SELECT * FROM get_my_monthly_review_feedback($1)', ['Employee B']), /does not exist/);
      await login(ids.outsider);
      const b = (await db.query('SELECT * FROM get_my_monthly_review_feedback()')).rows;
      assert.equal(b[0].review_comment, 'Admin reviewed B'); assert.equal(b[0].reviewer_name, 'Admin');
      assert.ok(b.every(row => row.review_comment !== 'Manager reviewed A'));
    });
    await t.test('closed and blank reviewed feedback stays visible in descending month order without resubmission', async () => {
      await login(ids.admin);
      const january = periodId;
      periodId = (await db.query("INSERT INTO monthly_review_periods(name,year,month) VALUES('December',2026,12) RETURNING id")).rows[0].id;
      await save('Employee A', true, '   ');
      await db.query("UPDATE monthly_review_periods SET status='closed'");
      await login(ids.employee);
      const rows = (await db.query('SELECT * FROM get_my_monthly_review_feedback()')).rows;
      assert.deepEqual(rows.map(row => [row.year,row.month]), [[2027,1],[2026,12],[2026,10]]);
      assert.equal(rows[1].review_comment, null); assert.ok(rows.every(row => row.reviewed_at));
      await login(ids.manager);
      await assert.rejects(save('Employee A', true), /period is closed/i);
      await assert.rejects(save('Employee B', true), /not available/i);
      assert.ok((await db.query('SELECT * FROM monthly_progress_reviews')).rows.every(row => row.employee_id === 'Employee A'));
      await login(ids.admin);
      assert.equal((await db.query('SELECT * FROM monthly_progress_reviews')).rows.length, 5);
      await db.exec('RESET ROLE');
      await db.query('UPDATE monthly_progress_reviews SET reviewer_id=NULL WHERE period_id=$1 AND employee_id=$2', [periodId,'Employee A']);
      await login(ids.employee);
      assert.equal((await db.query('SELECT * FROM get_my_monthly_review_feedback()')).rows.find(row=>row.period_id===periodId).reviewer_name, null);
      periodId = january;
    });
    await t.test('employee feedback RPC denies anonymous, missing profile and non-user roles; employee writes remain denied', async () => {
      for (const id of [ids.admin, ids.manager, ids.invalidRole, '10000000-0000-0000-0000-000000000099']) {
        await login(id); await assert.rejects(db.query('SELECT * FROM get_my_monthly_review_feedback()'), /Employee profile required/);
      }
      await login(null);
      await assert.rejects(db.query('SELECT * FROM get_my_monthly_review_feedback()'), /Authentication required/);
      await login(ids.employee, 'anon');
      await assert.rejects(db.query('SELECT * FROM get_my_monthly_review_feedback()'), /permission denied/);
      await login(ids.employee);
      await assert.rejects(save('Employee A', true, 'Cannot write'), /Only admins and managers/);
      await assert.rejects(db.query("UPDATE monthly_progress_reviews SET review_comment='Cannot write'"), /permission denied/);
      await assert.rejects(db.query("INSERT INTO monthly_progress_reviews(period_id,employee_id) VALUES($1,'Employee A')", [periodId]), /permission denied/);
      await assert.rejects(db.query('DELETE FROM monthly_progress_reviews'), /permission denied/);
      // An attacker-created unqualified relation must not shadow the real public tables.
      await db.exec("CREATE TEMP TABLE monthly_progress_reviews(review_comment text); INSERT INTO pg_temp.monthly_progress_reviews VALUES('Spoofed')");
      assert.equal((await db.query('SELECT * FROM public.get_my_monthly_review_feedback()')).rows.some(row=>row.review_comment==='Spoofed'), false);
      await db.exec('RESET ROLE');
      const task = (await db.query('SELECT * FROM tasks')).rows[0];
      assert.equal(task.progress, 42); assert.equal(Number(task.weight), 10);
    });
  } finally { await db.close(); }
});
