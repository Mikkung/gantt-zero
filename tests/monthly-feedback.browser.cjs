// Local UI tests only. All backend traffic is intercepted; no production data is used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('@next/env').loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
const { chromium } = require(process.env.PLAYWRIGHT_PATH || path.join(process.env.TEMP, 'gantt-zero-browser-tests/node_modules/playwright'));
const baseUrl = process.env.MONTHLY_FEEDBACK_TEST_URL || 'http://localhost:3001';
const backend = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin;
const storageKey = 'sb-' + new URL(backend).hostname.split('.')[0] + '-auth-token';
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || path.join(process.env.LOCALAPPDATA, 'ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-win64/chrome-headless-shell.exe');
const output = path.resolve('artifacts/monthly-feedback');
const employeeId = '10000000-0000-0000-0000-000000000002';
const rows = [
  { review_id: 'new', period_id: 'new-period', period_name: 'Monthly Progress Review - January 2027', year: 2027, month: 1, reviewer_name: 'Manager A', reviewed_at: '2027-02-01T03:00:00Z',
    review_comment: 'ดำเนินงานได้ตามแผนและประสานงานได้ดี\nเดือนถัดไปขอให้สรุปผลลัพธ์ของงานให้ชัดเจน พร้อมวางแผนส่งมอบงานล่วงหน้า' },
  { review_id: 'blank', period_id: 'december', period_name: 'December Review', year: 2026, month: 12, reviewer_name: null, reviewed_at: '2027-01-03T03:00:00Z', review_comment: null },
  { review_id: 'old', period_id: 'october', period_name: 'October Review', year: 2026, month: 10, reviewer_name: 'Administrator', reviewed_at: '2026-11-01T03:00:00Z', review_comment: 'ขอบคุณสำหรับความตั้งใจในการทำงาน' },
];

async function main() {
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({ executablePath, headless: true });
  const screenshots = [];
  try {
    async function scenario({ role = 'user', empty = false, errorOnce = false } = {}) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'th-TH', timezoneId: 'Asia/Bangkok', serviceWorkers: 'block' });
      const errors = [], violations = [], calls = [];
      const user = { id: employeeId, email: 'employee@example.test', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} };
      const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
      const token = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode({ sub: user.id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 }) + '.fixture';
      await context.addInitScript(({ key, user, token }) => localStorage.setItem(key, JSON.stringify({ access_token: token, refresh_token: 'fixture', expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: 'bearer', user })), { key: storageKey, user, token });
      await context.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin === new URL(baseUrl).origin) return route.continue();
        if (url.origin !== backend) { violations.push('Unexpected external request'); return route.abort(); }
        const headers = { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
        const send = (body, status = 200) => route.fulfill({ status, headers, body: JSON.stringify(body) });
        if (request.method() === 'OPTIONS') return send({});
        if (url.pathname.endsWith('/auth/v1/user')) return send(user);
        if (url.pathname.endsWith('/auth/v1/token')) return send({ user, access_token: token, refresh_token: 'fixture', expires_in: 3600, token_type: 'bearer' });
        if (url.pathname.endsWith('/rest/v1/profiles') && request.method() === 'GET') {
          assert.equal(url.searchParams.get('id'), 'eq.' + employeeId);
          return send({ id: employeeId, role, display_name: 'Staff A' });
        }
        if (url.pathname.endsWith('/rpc/get_my_monthly_review_feedback')) {
          const args = request.postDataJSON() || {}; assert.deepEqual(args, {}); calls.push(args);
          if (errorOnce) { errorOnce = false; return send({ code: 'PGRST202', message: 'Fixture missing RPC' }, 404); }
          return send(empty ? [] : rows);
        }
        violations.push('Unexpected backend endpoint: ' + url.pathname); return route.abort();
      });
      const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
      await page.goto(baseUrl + '/employee/monthly-reviews');
      return { page, calls, async close() { assert.deepEqual(errors, []); assert.deepEqual(violations, []); await context.close(); } };
    }
    async function shot(page, name) {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await page.screenshot({ path: path.join(output, name + '.png'), fullPage: true }); screenshots.push(name + '.png');
    }
    const feedback = await scenario();
    await feedback.page.getByRole('heading', { name: rows[0].period_name, exact: true }).waitFor();
    assert.equal(await feedback.page.locator('article').count(), 3);
    assert.equal(await feedback.page.locator('article').first().getByText(rows[0].review_comment, { exact: true }).count(), 1);
    await feedback.page.getByText('ตรวจทานแล้ว โดยไม่มีความคิดเห็นเพิ่มเติม', { exact: true }).waitFor();
    assert.equal(await feedback.page.locator('textarea,input,form').count(), 0);
    await shot(feedback.page, 'employee-feedback-desktop');
    for (const [width, name] of [[834, 'tablet'], [390, 'mobile']]) {
      await feedback.page.setViewportSize({ width, height: 844 }); await shot(feedback.page, 'employee-feedback-' + name);
    }
    await feedback.page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await feedback.page.getByRole('heading', { name: rows[0].period_name, exact: true }).waitFor();
    assert.equal(feedback.calls.length, 2); await feedback.close();
    const empty = await scenario({ empty: true });
    await empty.page.getByText('ยังไม่มีความคิดเห็นรายเดือนที่ตรวจทานแล้ว', { exact: true }).waitFor(); await shot(empty.page, 'employee-feedback-empty'); await empty.close();
    const failed = await scenario({ errorOnce: true });
    await failed.page.getByRole('alert').waitFor(); await shot(failed.page, 'employee-feedback-error');
    await failed.page.getByRole('button', { name: 'ลองอีกครั้ง', exact: true }).click();
    await failed.page.getByRole('heading', { name: rows[0].period_name, exact: true }).waitFor(); await failed.close();
    const manager = await scenario({ role: 'manager' });
    await manager.page.getByText('คุณไม่มีสิทธิ์เข้าถึงหน้านี้', { exact: true }).waitFor();
    assert.equal(manager.calls.length, 0); await manager.close();
    fs.writeFileSync(path.join(output, 'browser-results.json'), JSON.stringify({ passed: true, screenshots, viewports: [1440,834,390], backend: 'mocked; no production calls' }, null, 2));
    console.log(JSON.stringify({ passed: true, screenshots, output }));
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
