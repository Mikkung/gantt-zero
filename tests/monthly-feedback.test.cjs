const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

function loadTs(filename, overrides = {}, cache = new Map()) {
  const file = path.resolve(filename);
  if (cache.has(file)) return cache.get(file).exports;
  const mod = new Module(file, module); cache.set(file, mod); mod.filename = file; mod.paths = module.paths;
  mod.require = name => {
    if (Object.hasOwn(overrides, name)) return overrides[name];
    if (name.endsWith('.css')) return { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) };
    if (name.startsWith('.')) {
      const target = path.resolve(path.dirname(file), name);
      return loadTs(target + ['.ts', '.tsx'].find(extension => fs.existsSync(target + extension)), overrides, cache);
    }
    return require(name);
  };
  mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText, file);
  return mod.exports;
}
const review = (year, month, comment = 'Management feedback') => ({ review_id: year + '-' + month, period_id: year + '-' + month,
  period_name: 'Monthly review ' + month, year, month, reviewer_name: 'Manager A', review_comment: comment, reviewed_at: '2026-12-04T00:00:00Z' });
const elements = node => !node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(elements) : [node, ...elements(node.props?.children)];
const text = node => node == null || typeof node === 'boolean' ? '' : typeof node !== 'object' ? String(node) : Array.isArray(node) ? node.map(text).join('') : text(node.props?.children);
function markup(tree) { return require('react-dom/server').renderToStaticMarkup(tree); }

test('monthly feedback loader accepts no employee identity, paginates, orders history and reports RPC errors', async () => {
  const calls = [];
  const client = { rpc(...args) {
    const call = { args, order: [] }; calls.push(call);
    return { order(key, options) { call.order.push([key, options]); return this; }, async range(start, end) {
      call.range = [start, end]; return { data: start === 0 ? Array.from({ length: 500 }, (_, i) => ({ ...review(2026, 1), review_id: 'old-' + i })) : [review(2027, 1)] };
    } };
  } };
  const helpers = loadTs('utils/monthlyReviewFeedback.ts', { './supabase': { supabase: client } });
  const rows = await helpers.loadMyMonthlyReviewFeedback();
  assert.equal(rows.length, 501); assert.equal(rows[0].year, 2027);
  assert.deepEqual(calls.map(call => call.args), [['get_my_monthly_review_feedback'], ['get_my_monthly_review_feedback']]);
  assert.deepEqual(calls.map(call => call.range), [[0,499],[500,999]]);
  const input = [review(2026, 12), review(2027, 1), review(2026, 1)]; const original = structuredClone(input);
  assert.deepEqual(helpers.sortMonthlyFeedback(input).map(row => row.review_id), ['2027-1', '2026-12', '2026-1']); assert.deepEqual(input, original);
  assert.match(helpers.monthlyFeedbackError({ code: 'PGRST202', message: 'Missing RPC' }), /migration/);
  const failed = loadTs('utils/monthlyReviewFeedback.ts', { './supabase': { supabase: { rpc() { return { order() { return this; }, async range() { return { error: { message: 'Network failed' } }; } }; } } } });
  await assert.rejects(failed.loadMyMonthlyReviewFeedback(), error => error.message === 'Network failed');
});

function harness({ profile = { id: 'user-id', role: 'user', display_name: 'Staff A' }, user = { id: 'user-id' }, authError = null, rows = [], error = null, deferred = null } = {}) {
  const slots = []; let cursor = 0, effects = [], authCallback;
  const calls = [], routes = [];
  const hooks = {
    useState(initial) { const i = cursor++; slots[i] ??= { value: initial }; return [slots[i].value, value => { slots[i].value = typeof value === 'function' ? value(slots[i].value) : value; }]; },
    useRef(initial) { const i = cursor++; return slots[i] ??= { current: initial }; },
    useEffect(fn, deps) { const i = cursor++; if (!slots[i] || deps.some((value, index) => slots[i].deps[index] !== value)) { slots[i]?.cleanup?.(); slots[i] = { deps }; effects.push(() => { slots[i].cleanup = fn(); }); } },
  };
  const client = { auth: { getUser: async () => ({ data: { user }, error: authError }), onAuthStateChange(callback) { authCallback = callback; return { data: { subscription: { unsubscribe() {} } } }; } },
    from(table) { assert.equal(table, 'profiles'); return { select() { return this; }, eq(key, value) { calls.push({ table, key, value }); return this; }, maybeSingle: async () => ({ data: profile }) }; },
    rpc(...args) { calls.push({ args }); return { order() { return this; }, async range() { if (deferred) await deferred; return { data: rows, error }; } }; },
  };
  const router = { replace(route) { routes.push(route); } };
  const Component = loadTs('components/monthly-reviews/MyMonthlyFeedback.tsx', {
    react: { ...require('react'), ...hooks }, 'next/navigation': { useRouter: () => router },
    'next/link': { __esModule: true, default: props => require('react').createElement('a', props) },
    '../../utils/supabase': { supabase: client }, './supabase': { supabase: client },
  }).default;
  return { calls, routes, event(name) { authCallback(name); }, render() { cursor = 0; const tree = Component(); const queued = effects; effects = []; queued.forEach(run => run()); return tree; } };
}
async function settle(h) { let tree; for (let i = 0; i < 8; i++) { tree = h.render(); await new Promise(resolve => setImmediate(resolve)); } return tree; }

test('employee monthly page is read-only, latest first, preserves multiline notes and handles blank feedback', async () => {
  const h = harness({ rows: [review(2026, 1, '   '), { ...review(2027, 1, 'First line\nSecond line'), reviewer_name: null }] });
  assert.match(text(h.render()), /กำลังโหลด/);
  const tree = await settle(h); const html = markup(tree);
  assert.match(html, /My Monthly Feedback/); assert.match(html, /First line\nSecond line/);
  assert.match(html, /ไม่มีความคิดเห็นเพิ่มเติม/); assert.match(html, /ไม่ระบุผู้ตรวจทาน/);
  assert.ok(html.indexOf('2027-01') < html.indexOf('2026-01'));
  assert.match(html, /ประวัติความคิดเห็นรายเดือน/);
  assert.equal(elements(tree).some(node => ['input', 'textarea', 'form'].includes(node.type)), false);
  assert.doesNotMatch(html, /Mark as reviewed|Save comment/);
  assert.equal(h.calls.filter(call => call.args).length, 1);
  assert.ok(h.calls.some(call => call.table === 'profiles' && call.key === 'id' && call.value === 'user-id'));
});

test('employee monthly page separates empty/error/unauthorized states and does not query feedback for managers', async () => {
  assert.match(markup(await settle(harness())), /ยังไม่มีความคิดเห็นรายเดือนที่ตรวจทานแล้ว/);
  const failed = markup(await settle(harness({ error: { message: 'RPC failed' } })));
  assert.match(failed, /role="alert"/); assert.match(failed, /ลองอีกครั้ง/); assert.doesNotMatch(failed, /ยังไม่มีความคิดเห็น/);
  for (const role of ['admin', 'manager']) {
    const h = harness({ profile: { id: 'user-id', role } });
    assert.match(markup(await settle(h)), /คุณไม่มีสิทธิ์/); assert.equal(h.calls.some(call => call.args), false);
  }
  const anonymous = harness({ user: null }); await settle(anonymous);
  assert.deepEqual(anonymous.routes, ['/login']); assert.equal(anonymous.calls.length, 0);
  const missingSession = harness({ user: null, authError: { name: 'AuthSessionMissingError', message: 'Auth session missing!' } });
  await settle(missingSession); assert.deepEqual(missingSession.routes, ['/login']); assert.equal(missingSession.calls.length, 0);
});

test('sign-out clears feedback and ignores a previous account response still in flight', async () => {
  let resolve; const deferred = new Promise(done => { resolve = done; });
  const h = harness({ rows: [review(2027, 1, 'Private A')], deferred });
  await settle(h); h.event('SIGNED_OUT'); resolve();
  const html = markup(await settle(h));
  assert.doesNotMatch(html, /Private A/); assert.deepEqual(h.routes, ['/login']);
  const loaded = harness({ rows: [review(2027, 1, 'Private A')] });
  assert.match(markup(await settle(loaded)), /Private A/);
  loaded.event('SIGNED_OUT'); assert.doesNotMatch(markup(loaded.render()), /Private A/);
});

test('AppShell shows a single My Monthly Feedback link only for role=user', () => {
  const hooks = { ...require('react'), useState: initial => [initial, () => {}], useEffect() {} };
  const Shell = loadTs('components/AppShell.tsx', { react: hooks, '../utils/supabase': { supabase: {} } }).AppShell;
  const props = { activeView: 'list', teams: [], users: [], activeTaskSourceFilter: 'all' };
  for (const role of ['user', 'manager', 'admin', null]) {
    const tree = Shell({ ...props, currentProfile: role ? { role, display_name: 'Staff' } : null });
    const links = elements(tree).filter(node => node.props?.href === '/employee/monthly-reviews');
    assert.equal(links.length, role === 'user' ? 1 : 0);
    if (links.length) assert.equal(text(links[0]), 'My Monthly Feedback');
  }
});
