/* 2.1.1 回归：原生环境 CapacitorHttp 挂起时，点“获取验证码”不能卡死。
   直连 15 秒超时后改走 /api/changan 代理；代理也挂起时 15 秒后报错并恢复按钮。
   用法：node tests/sendcode-timeout.cjs [hang|reject|hangfetch]
   hang      : CapacitorHttp.request 永远不返回（模拟真机挂起），代理正常
   reject    : CapacitorHttp.request 立刻拒绝（对照组）
   hangfetch : 直连超时后走代理，代理 fetch 也挂起（验证代理侧不会二次卡死）
   依赖：tests/node_modules/jsdom。 */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require(path.join(__dirname, 'node_modules', 'jsdom'));

const APP = path.join(__dirname, '..');
const APP_SRC = fs.readFileSync(path.join(APP, 'public', 'app.js'), 'utf8');
const F209_SRC = fs.readFileSync(path.join(APP, 'public', 'features209.js'), 'utf8');
const DIRECT_SRC = fs.readFileSync(path.join(APP, 'public', 'changan-direct.js'), 'utf8');
const HTML_SRC = fs.readFileSync(path.join(APP, 'public', 'index.html'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const mode = process.argv[2] || 'hang';

function makeFetch(env) {
  return async function fetch(url, opts = {}) {
    const u = String(url);
    const body = opts.body ? JSON.parse(opts.body) : null;
    env.calls.push({ url: u, body });
    if (u.indexOf('/admin/api/app-login') !== -1) return { ok: true, status: 200, json: async () => ({ ok: true }) };
    if (u.indexOf('/admin/api/splash') !== -1) return { ok: true, status: 200, json: async () => ({ enabled: false, duration: 1, ad: null }) };
    if (u.indexOf('/admin/api/') !== -1 && u.indexOf('/api/changan') === -1) return { ok: true, status: 200, json: async () => ({}) };
    if (u.indexOf('/api/changan') !== -1) {
      if (mode === 'hangfetch') {
        // 模拟挂起的代理请求：按 AbortSignal 中断（真 fetch 被 AbortSignal.timeout 中断时同理）
        return new Promise((_, reject) => {
          const sig = opts.signal;
          if (sig) sig.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }
      const a = (body || {}).action;
      if (a === 'sendCode') return { ok: true, status: 200, json: async () => ({ ok: true, message: '' }) };
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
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
  window.Changan3D = { setModel: () => {}, setCarState: () => {}, setVisible: () => {}, reset: () => {} };
  // 原生桩：Capacitor 存在 + isNativePlatform true + CapacitorHttp
  window.Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      CapacitorHttp: {
        request: () => {
          if (mode === 'reject') return Promise.reject(new Error('native http fail'));
          return new Promise(() => {}); // 永远不返回
        },
      },
    },
  };
  window.eval(APP_SRC);
  window.eval(F209_SRC);
  window.eval(DIRECT_SRC);
  console.log('ChanganDirect mounted:', typeof window.ChanganDirect === 'function');
  await sleep(500);
  const phone = doc.getElementById('phoneInput');
  const btn = doc.getElementById('sendCodeBtn');
  const toast = doc.getElementById('toast');
  phone.value = '13800000000';
  phone.dispatchEvent(new window.Event('input', { bubbles: true }));
  btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  console.log('t+0s  clicked. btn.disabled =', btn.disabled, '| toast =', JSON.stringify(toast ? toast.textContent : null));
  let verdict = '';
  for (let s = 1; s <= 35; s++) {
    await sleep(1000);
    const t = toast ? toast.textContent : '';
    const shown = toast ? toast.classList.contains('show') : false;
    const proxyCalls = env.calls.filter((c) => String(c.url).indexOf('/api/changan') !== -1).length;
    if (s <= 20 || s % 5 === 0 || (mode === 'hangfetch' && s >= 28 && s <= 33)) {
      console.log(`t+${s}s  btn.disabled=${btn.disabled} btn.text=${JSON.stringify(btn.textContent)} toast.show=${shown} toast=${JSON.stringify(t)} proxyCalls=${proxyCalls}`);
    }
    if (s === 3 && mode === 'hang') {
      verdict = (btn.disabled && !shown) ? 'BUG 仍在：3s 无反应' : 'OK：3s 内已有反馈';
      console.log('--- 3s 检查：' + verdict);
    }
    if (mode === 'reject' && s === 2) {
      console.log('--- 对照组：拒绝后应 toast 并走代理成功：' + (!shown ? 'FAIL 无提示' : 'toast=' + JSON.stringify(t)));
    }
    if (mode === 'hang' && s === 17) {
      const proxied = env.calls.some((c) => String(c.url).indexOf('/api/changan') !== -1 && c.body && c.body.action === 'sendCode');
      console.log('--- 17s 结论（修后应走代理发码）：proxy sendCode called=' + proxied + ' toast=' + JSON.stringify(t) + ' btn.text=' + JSON.stringify(btn.textContent));
      verdict = (proxied && shown && /已发送/.test(t)) ? 'PASS：直连超时后走代理发码成功' : 'FAIL：未走代理或未提示已发送';
    }
    if (mode === 'hangfetch' && s === 32) {
      console.log('--- 32s 结论（代理也挂应报错恢复按钮）：btn.disabled=' + btn.disabled + ' toast=' + JSON.stringify(t));
      verdict = (!btn.disabled && shown && /网络请求失败|超时/.test(t)) ? 'PASS：代理超时后报错并恢复按钮' : 'FAIL：按钮未恢复或无报错';
    }
  }
  if (verdict) console.log('VERDICT: ' + verdict);
  dom.window.close();
  process.exit(0);
})().catch((e) => { console.error('TEST ERROR', e); process.exit(1); });
