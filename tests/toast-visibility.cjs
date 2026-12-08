/* 2.1.3 回归：toast 必须真的可见。根因：toast() 只加 show（改透明度），从不去掉
   #toast 上的 hidden；而 .hidden 是 display:none !important，所以 toast 永远不渲染，
   全 App 的失败提示都看不见（1.0.8 同样坏）。
   覆盖：点“获取验证码”手机号为空 → toast 显示（无 hidden、有 show、display 非 none）；
   2600ms 后自动隐藏（有 hidden、无 show）。
   运行：node tests/toast-visibility.cjs（需 tests/node_modules/jsdom）。 */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require(path.join(__dirname, 'node_modules', 'jsdom'));

const APP = path.join(__dirname, '..');
const APP_SRC = fs.readFileSync(path.join(APP, 'public', 'app.js'), 'utf8');
const F209_SRC = fs.readFileSync(path.join(APP, 'public', 'features209.js'), 'utf8');
const HTML_SRC = fs.readFileSync(path.join(APP, 'public', 'index.html'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond });
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  <-- ' + (extra || '')}`);
}

function makeFetch(env) {
  return async function fetch(url, opts = {}) {
    const u = String(url);
    const body = opts.body ? JSON.parse(opts.body) : null;
    env.calls.push({ url: u, body });
    if (u.indexOf('/admin/api/splash') !== -1) return { ok: true, status: 200, json: async () => ({ enabled: false, duration: 1, ad: null }) };
    if (u.indexOf('/admin/api/') !== -1) return { ok: true, status: 200, json: async () => ({}) };
    if (u.indexOf('/api/changan') !== -1) return { ok: true, status: 200, json: async () => ({ ok: true }) };
    throw new Error('unexpected fetch: ' + u);
  };
}

(async function main() {
  const env = { calls: [] };
  const dom = new JSDOM(HTML_SRC, { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom;
  const doc = window.document;
  if (typeof window.AbortSignal.timeout !== 'function') {
    window.AbortSignal.timeout = (ms) => { const c = new window.AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };
  }
  window.fetch = makeFetch(env);
  window.open = () => null;
  window.Changan3D = { setModel: () => {}, setCarState: () => {}, setVisible: () => {}, reset: () => {} };
  window.eval(APP_SRC);
  window.eval(F209_SRC);
  await sleep(400);

  const toast = doc.getElementById('toast');
  const btn = doc.getElementById('sendCodeBtn');
  const phone = doc.getElementById('phoneInput');
  check('toast 元素存在', !!toast);
  check('初始态带 hidden', toast.classList.contains('hidden'));

  // 手机号为空点获取验证码 → toast('请输入 11 位手机号')
  phone.value = '';
  btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await sleep(100);
  check('toast 显示时去掉 hidden', !toast.classList.contains('hidden'), 'class=' + toast.className);
  check('toast 显示时带 show', toast.classList.contains('show'), 'class=' + toast.className);
  check('toast 文案正确', toast.textContent.indexOf('11 位手机号') !== -1, JSON.stringify(toast.textContent));
  const disp = window.getComputedStyle(toast).display;
  check('toast 显示时 display 不是 none', disp !== 'none', 'display=' + disp);

  // 2600ms 后自动隐藏
  await sleep(2800);
  check('2600ms 后 toast 重新隐藏（带 hidden）', toast.classList.contains('hidden'), 'class=' + toast.className);
  check('2600ms 后 toast 去掉 show', !toast.classList.contains('show'), 'class=' + toast.className);

  const failed = results.filter((r) => !r.ok);
  console.log(failed.length === 0 ? 'toast-visibility: ALL PASS' : `toast-visibility: ${failed.length} FAIL`);
  dom.window.close();
  process.exit(failed.length === 0 ? 0 : 1);
})().catch((e) => { console.error('TEST ERROR', e); process.exit(2); });
