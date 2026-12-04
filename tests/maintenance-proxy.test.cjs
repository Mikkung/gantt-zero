const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function loadProxy(value) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync('proxy.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  vm.runInNewContext(code, {
    exports,
    process: { env: value === undefined ? {} : { MAINTENANCE_MODE: value } },
    require(name) {
      assert.equal(name, 'next/server');
      return { NextResponse: {
        next: () => ({ action: 'next' }),
        redirect: url => ({ action: 'redirect', location: url.toString() }),
      } };
    },
  });
  return exports.proxy;
}

function request(path) {
  const url = new URL(path, 'http://localhost:3000');
  return { nextUrl: { pathname: url.pathname, clone: () => new URL(url) } };
}

test('maintenance false or unset never redirects normal app routes', () => {
  for (const value of [undefined, 'false', '']) {
    const proxy = loadProxy(value);
    for (const path of ['/', '/login', '/dashboard', '/tasks', '/employee/assessment'])
      assert.equal(proxy(request(path)).action, 'next', `${value}: ${path}`);
  }
});

test('maintenance true redirects app routes and removes query parameters', () => {
  const proxy = loadProxy('true');
  for (const path of ['/', '/login', '/dashboard', '/tasks?filter=all', '/admin/as-revisions']) {
    const result = proxy(request(path));
    assert.equal(result.action, 'redirect');
    assert.equal(result.location, 'http://localhost:3000/maintenance');
  }
});

test('maintenance page, APIs and static assets remain accessible with maintenance enabled', () => {
  const proxy = loadProxy('true');
  for (const path of ['/maintenance', '/_next/static/app.js', '/favicon.ico', '/images/logo.png',
    '/assets/font.woff2', '/robots.txt', '/api/assessment/ai-summary'])
    assert.equal(proxy(request(path)).action, 'next', path);
  assert.equal(proxy(request('/maintenance-settings')).action, 'redirect');
});
