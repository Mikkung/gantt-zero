// Run against the local dev server. Every backend request is mocked; no Supabase data is read/written.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ids, profiles, makeWorkspace } = require('./fixtures/as-revision-ui.cjs');
require('@next/env').loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
const { chromium } = require(process.env.PLAYWRIGHT_PATH || path.join(process.env.TEMP, 'gantt-zero-browser-tests/node_modules/playwright'));
const baseUrl = process.env.AS_REVISION_TEST_URL || 'http://localhost:3001';
const backend = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin;
const storageKey = 'sb-' + new URL(backend).hostname.split('.')[0] + '-auth-token';
const output = path.resolve('artifacts/as-revision-ux');
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || path.join(process.env.LOCALAPPDATA, 'ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-win64/chrome-headless-shell.exe');

async function main() {
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({ executablePath, headless: true });
  const results = [];
  try {
    async function scenario(role, mode = {}) {
      const profile = profiles.find(profile => profile.role === role);
      let workspace = makeWorkspace({ overall: !!mode.overall, status: role === 'manager' ? 'submitted' : 'returned' });
      workspace.can_edit = role === 'user'; workspace.can_review = role === 'manager';
      const testPeriod = mode.setup ? { ...workspace.period, status: 'draft', revision: 0 } : workspace.period;
      const production = { ...testPeriod, id: ids.production, title: 'Production AS 2026', period_type: 'production', status: 'open' };
      const periods = [testPeriod, production];
      let requests = mode.setup ? [] : [workspace.request, { ...workspace.request, id: '50000000-0000-0000-0000-000000000002', period_id: ids.production, status: 'submitted' }];
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'th-TH', timezoneId: 'Asia/Bangkok' });
      const errors = [], calls = [], violations = [];
      const user = { id: profile.id, email: profile.email, aud: 'authenticated', role: 'authenticated', app_metadata: { provider: 'email' }, user_metadata: {} };
      const encode = data => Buffer.from(JSON.stringify(data)).toString('base64url');
      const token = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600, role: 'authenticated' }) + '.fixture';
      await context.addInitScript(({ key, user, token }) => localStorage.setItem(key, JSON.stringify({ access_token: token, refresh_token: 'fixture-refresh', expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: 'bearer', user })), { key: storageKey, user, token });
      await context.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin === new URL(baseUrl).origin) return route.continue();
        if (url.origin !== backend) { violations.push('Unexpected network: ' + url.origin); return route.abort(); }
        const headers = { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS' };
        const send = (body, status = 200) => route.fulfill({ status, headers, body: JSON.stringify(body) });
        if (request.method() === 'OPTIONS') return send({});
        if (url.pathname.endsWith('/auth/v1/user')) return send(user);
        if (url.pathname.endsWith('/auth/v1/token')) return send({ user, access_token: token, refresh_token: 'fixture-refresh', expires_in: 3600, token_type: 'bearer' });
        const table = url.pathname.split('/').at(-1);
        if (url.pathname.includes('/rest/v1/rpc/')) {
          const args = request.postDataJSON() || {}; calls.push({ name: table, args });
          if (table === 'as_revision_workspace') return send(workspace);
          if (table === 'as_revision_employee_inbox_metadata') return send({ has_periods: true, periods, request_editability: { [workspace.request.id]: workspace.can_edit }, own_request_count: requests.length, server_now: new Date().toISOString() });
          if (table === 'as_revision_save_draft') {
            workspace.items = workspace.items.map(item => ({ ...item, ...args.item_changes.find(change => change.id === item.id) }));
            workspace.request.draft_revision++; return send(workspace.request);
          }
          if (table === 'as_revision_submit') {
            assert.equal(args.comparison_confirmed, true); workspace.request.status = 'submitted'; workspace.can_edit = false; return send(workspace.request);
          }
          if (table === 'as_revision_review') {
            if (args.review_action === 'approve') workspace.items.find(item => item.id === args.target_item_id).review_status = 'approved';
            if (args.review_action === 'return') workspace.request.status = 'returned';
            return send(workspace.request);
          }
          if (table === 'as_revision_set_period_status') {
            testPeriod.status = args.new_status; testPeriod.revision++;
            requests = [workspace.request, { ...workspace.request, id: '50000000-0000-0000-0000-000000000003', employee_id: 'Staff B' }];
            return send(testPeriod);
          }
          violations.push('Unexpected RPC: ' + table); return send({ message: 'Unexpected fixture RPC' }, 400);
        }
        if (request.method() !== 'GET') { violations.push('Unexpected backend write: ' + table); return send({ message: 'Fixture denies direct writes' }, 403); }
        if (table === 'profiles') {
          let rows = role === 'admin' ? profiles : role === 'manager' ? profiles.filter(p => p.id === profile.id || p.role === 'user') : [profile];
          const filter = url.searchParams.get('id');
          if (filter?.startsWith('eq.')) rows = rows.filter(p => p.id === filter.slice(3));
          if (filter?.startsWith('in.')) rows = rows.filter(p => filter.includes(p.id));
          return send((request.headers().accept || '').includes('vnd.pgrst.object') ? rows[0] || null : rows);
        }
        if (table === 'as_revision_periods') return send(periods);
        if (table === 'as_revision_requests') return send(requests);
        if (table === 'as_revision_items') return send(workspace.items);
        if (table === 'teams') return send([{ id: ids.team, name: 'ISE Operations' }]);
        violations.push('Unexpected table: ' + table); return send([]);
      });
      const page = await context.newPage();
      page.on('pageerror', error => errors.push(error.message));
      page.on('dialog', dialog => dialog.accept());
      return { context, page, calls, workspace, testPeriod, errors, violations, async close() {
        assert.deepEqual(errors, []); assert.deepEqual(violations, []); await context.close();
      } };
    }
    async function screenshot(page, name) {
      const file = name + '.png'; await page.screenshot({ path: path.join(output, file) });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false, name + ' page overflow');
      results.push(file);
    }

    const admin = await scenario('admin', { setup: true });
    await admin.page.goto(baseUrl + '/admin/as-revisions/' + ids.period);
    await admin.page.getByRole('heading', { name: 'Selected Period', exact: true }).waitFor();
    const selectedRow = admin.page.locator('tr[aria-current="true"]'); await selectedRow.waitFor();
    assert.match(await selectedRow.innerText(), /AS Revision 2026 Practice/);
    assert.equal(await admin.page.locator('.test-round-notice').count(), 1);
    assert.equal(await admin.page.getByRole('combobox', { name: 'Period Type', exact: true }).inputValue(), 'test');
    await screenshot(admin.page, 'admin-selected-test-desktop');
    await admin.page.getByRole('button', { name: 'Open period', exact: true }).click();
    await admin.page.getByRole('button', { name: 'Close editing', exact: true }).waitFor();
    assert.ok(admin.calls.some(call => call.name === 'as_revision_set_period_status'));
    await admin.page.setViewportSize({ width: 390, height: 844 });
    await screenshot(admin.page, 'admin-selected-test-mobile'); await admin.close();

    const reviewer = await scenario('manager');
    await reviewer.page.goto(baseUrl + '/manager/as-revisions');
    await reviewer.page.getByRole('combobox', { name: 'Period Type', exact: true }).waitFor();
    for (const [label, width] of [['desktop',1440],['tablet',834],['mobile',390]]) {
      await reviewer.page.setViewportSize({ width, height: 1000 });
      const selectors = ['Period Type','Employee','Status','Period','Team'];
      const boxes=[];
      for (const name of selectors) boxes.push(await reviewer.page.getByRole(name === 'Employee' ? 'textbox' : 'combobox', { name, exact: true }).boundingBox());
      if (width > 1050) {
        assert.ok(Math.abs(boxes[0].y-boxes[1].y)<1 && Math.abs(boxes[1].y-boxes[2].y)<1);
        assert.ok(Math.abs(boxes[3].y-boxes[4].y)<1 && boxes[3].y>boxes[0].y);
      } else if (width > 760) assert.ok(Math.abs(boxes[0].y-boxes[1].y)<1 && boxes[2].y>boxes[0].y);
      else assert.ok(boxes.every((box,index)=>index===0||box.y>boxes[index-1].y));
      assert.ok(boxes.every(box=>Math.abs(box.height-boxes[0].height)<1));
      await screenshot(reviewer.page, 'review-filters-'+label);
    }
    await reviewer.page.getByRole('combobox', { name: 'Period Type', exact: true }).selectOption('test');
    await reviewer.page.getByRole('link', { name: 'Open', exact: true }).first().click();
    await reviewer.page.getByRole('button', { name: 'Approve AS job', exact: true }).first().waitFor();
    const approval = reviewer.page.waitForResponse(response=>response.url().endsWith('/rpc/as_revision_review'));
    await reviewer.page.getByRole('button', { name: 'Approve AS job', exact: true }).first().click();
    await approval;
    assert.ok(reviewer.calls.some(call=>call.name==='as_revision_review'&&call.args.review_action==='approve'&&call.args.expected_version===2));
    await reviewer.close();

    const employee = await scenario('user');
    await employee.page.goto(baseUrl + '/employee/as-revisions');
    await employee.page.getByRole('link', { name: 'Continue Editing', exact: true }).waitFor();
    assert.equal(await employee.page.getByLabel('Period Type', { exact: true }).count(), 0);
    assert.equal(await employee.page.getByLabel('Employee', { exact: true }).count(), 0);
    await employee.page.getByRole('link', { name: 'Continue Editing', exact: true }).click();
    await employee.page.getByRole('heading', { name: 'Returned for Revision', exact: true }).waitFor();
    const a = employee.page.locator('[data-revision-task="'+employee.workspace.items[0].source_task_id+'"]');
    const b = employee.page.locator('[data-revision-task="'+employee.workspace.items[1].source_task_id+'"]');
    assert.equal(await b.getByText('Task return reason', { exact: true }).count(),1);
    assert.equal(await a.getByText('Task return reason', { exact: true }).count(),0);
    assert.equal(await a.getByLabel('Job name', { exact: true }).first().isDisabled(),true);
    assert.equal(await b.getByLabel('Job name', { exact: true }).isDisabled(),false);
    await screenshot(employee.page, 'employee-returned-desktop');
    await employee.page.getByRole('link', { name: employee.workspace.items[1].business.name, exact:true }).click();
    assert.equal(await b.locator(':scope > details').getAttribute('open'),'');
    await employee.page.setViewportSize({width:390,height:844});
    await b.screenshot({ path:path.join(output,'employee-returned-task-mobile.png') }); results.push('employee-returned-task-mobile.png');
    await b.getByRole('textbox', { name:'Description', exact:true }).fill('แก้ไขรายละเอียดตามข้อเสนอแนะ');
    const save=employee.page.getByRole('button',{name:'Save Draft',exact:true});await save.click();
    await employee.page.getByText('Draft saved.',{exact:true}).waitFor();
    assert.ok(employee.calls.some(call=>call.name==='as_revision_save_draft'));
    await employee.page.getByRole('link',{name:'Review Changes',exact:true}).click();
    await employee.page.getByRole('heading',{name:'Original vs Revised AS',exact:true}).waitFor();
    await employee.page.getByRole('button',{name:'Resubmit for Approval',exact:true}).waitFor();
    assert.equal(await employee.page.getByRole('button',{name:'Resubmit for Approval',exact:true}).isDisabled(),true);
    await employee.page.getByRole('checkbox',{name:'I have reviewed the original and revised AS comparison.'}).check();
    await employee.page.setViewportSize({width:1440,height:1000});
    await screenshot(employee.page,'employee-comparison-desktop');
    const submission=employee.page.waitForResponse(response=>response.url().endsWith('/rpc/as_revision_submit'));
    await employee.page.getByRole('button',{name:'Resubmit for Approval',exact:true}).click();
    await submission;
    assert.ok(employee.calls.some(call=>call.name==='as_revision_submit'&&call.args.comparison_confirmed===true));
    await employee.close();

    const overall=await scenario('user',{overall:true});
    await overall.page.goto(baseUrl+'/employee/as-revisions/'+ids.request);
    await overall.page.getByText('Overall return reason',{exact:true}).waitFor();
    assert.equal(await overall.page.getByText('Overall return applies to this task',{exact:true}).count(),3);
    await overall.page.setViewportSize({width:390,height:844});await screenshot(overall.page,'employee-overall-return-mobile');
    await overall.page.getByRole('combobox',{name:'Version',exact:true}).selectOption(ids.v1);
    assert.equal(await overall.page.getByRole('heading',{name:'Returned for Revision',exact:true}).count(),0);
    assert.equal(await overall.page.getByText('OLD feedback: add supporting evidence',{exact:true}).count(),1);
    await overall.close();
    fs.writeFileSync(path.join(output,'browser-results.json'),JSON.stringify({passed:true,screenshots:results,viewports:[1440,834,390],backend:'mocked; production requests blocked'},null,2));
    console.log(JSON.stringify({passed:true,screenshots:results,output}));
  } finally { await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
