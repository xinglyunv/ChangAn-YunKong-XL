/* 账户安全校验流程回归：长安接口回「存在账户安全，请输入校验码」时，
   不再只 toast 原文，而是弹短信校验框：发码 → 输入 → 重新登录换凭证 →
   自动重试原请求。取消时原请求不执行、提示人话。
   运行：node tests/verify-flow.cjs（需 tests/node_modules/jsdom）。 */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require(path.join(__dirname, 'node_modules', 'jsdom'));

const APP = path.join(__dirname, '..');
const APP_SRC = fs.readFileSync(path.join(APP, 'public', 'app.js'), 'utf8');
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
    const json = (o) => ({ ok: true, status: 200, json: async () => o });
    if (u.indexOf('/admin/api/splash') !== -1) return json({ enabled: false, duration: 1, ad: null });
    if (u.indexOf('/api/changan') !== -1) {
      const a = body && body.action;
      env.actions.push(a);
      if (a === 'cars') {
        env.carsN++;
        if (env.carsN === 1) return json({ ok: false, message: '存在账户安全，请输入校验码' });
        return json({ ok: true, cars: [{ carId: 'car1', name: '我的爱车', model: 'C236' }] });
      }
      if (a === 'sendCode') return json({ ok: true, message: '' });
      if (a === 'login') {
        if (body.code === '123456') return json({ ok: true, token: 'new-token', refreshToken: 'new-rt', expiresIn: 3600 });
        return json({ ok: false, message: '验证码错误' });
      }
      if (a === 'status') return json({ ok: true, data: {} });
      return json({ ok: true });
    }
    if (u.indexOf('/admin/api/') !== -1) return json({});
    return json({});
  };
}

(async function main() {
  const env = { calls: [], actions: [], carsN: 0 };
  const dom = new JSDOM(HTML_SRC, { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom;
  const doc = window.document;
  if (typeof window.AbortSignal.timeout !== 'function') {
    window.AbortSignal.timeout = (ms) => { const c = new window.AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };
  }
  window.fetch = makeFetch(env);
  window.open = () => null;
  window.Changan3D = { setModel: () => {}, setCarState: () => {}, setVisible: () => {}, reset: () => {} };
  window.localStorage.setItem('changan_token', 'old-token');
  window.localStorage.setItem('changan_refresh', 'old-rt');
  window.localStorage.setItem('changan_phone', '13800000000');
  window.eval(APP_SRC);
  await sleep(600);

  const modal = doc.getElementById('verifyModal');
  check('撞校验码后弹出校验框', modal && !modal.classList.contains('hidden'));
  check('文案是人话且带脱敏手机号', modal && /账户安全校验/.test(modal.textContent) && modal.textContent.indexOf('138****0000') !== -1, modal && modal.textContent.slice(0, 120));
  check('完整手机号不出现在弹窗里', modal && modal.textContent.indexOf('13800000000') === -1);

  // 点发送校验码
  doc.getElementById('verifySendBtn').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await sleep(200);
  check('调了发码接口', env.actions.indexOf('sendCode') !== -1, env.actions.join(','));

  // 填错码 → 报错不关框
  const inp = doc.getElementById('verifyInput');
  inp.value = '000000';
  doc.getElementById('verifyOk').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await sleep(200);
  check('填错码留在弹窗报错', !modal.classList.contains('hidden') && /验证码错误/.test(doc.getElementById('verifyErr').textContent));

  // 填对码 → 重新登录 + 自动重试 cars
  inp.value = '123456';
  doc.getElementById('verifyOk').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await sleep(600);
  check('校验通过后弹窗关闭', modal.classList.contains('hidden'));
  check('新凭证已保存', window.localStorage.getItem('changan_token') === 'new-token');
  check('原请求自动重试成功（cars 调了两次）', env.carsN === 2, 'carsN=' + env.carsN);
  check('重试后进主界面', !doc.getElementById('app').classList.contains('hidden'));

  const fails = results.filter((r) => !r.ok).length;
  console.log(fails ? `\n${fails} FAIL` : `\nALL PASS (${results.length})`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
