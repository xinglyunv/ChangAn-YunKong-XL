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
      if (a === 'sendCode') {
        env.sendN = (env.sendN || 0) + 1;
        if (env.sendMode === 'hang') return new Promise(() => {});
        if (env.sendMode === 'fail-first' && env.sendN === 1) return json({ ok: false, message: '网络请求失败' });
        if (env.sendMode === 'limit') return json({ ok: false, message: '发送验证码次数达到当日上限' });
        return json({ ok: true, message: '' });
      }
      if (a === 'login') {
        if (body.code === '123456') return json({ ok: true, token: 'new-token', refreshToken: 'new-rt', expiresIn: 3600 });
        return json({ ok: false, message: '验证码错误' });
      }
      if (a === 'status') return json({ ok: true, data: {} });
      if (a === 'control') {
        env.ctrlN = (env.ctrlN || 0) + 1;
        if (env.ctrlMode === 'verdict' && env.ctrlN === 1) return json({ ok: true, result: '已下发', _verdict: '存在账户安全，请输入校验码', _verdictOk: false });
        return json({ ok: true, result: '成功' });
      }
      return json({ ok: true });
    }
    if (u.indexOf('/admin/api/') !== -1) return json({});
    return json({});
  };
}

(async function main() {
  const env = { calls: [], actions: [], carsN: 0, sendMode: 'fail-first' };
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
  // 死锁回归：全局加载遮罩 z90 盖弹窗 z80 时点不了。弹窗打开期间遮罩必须撤、层级抬高。
  check('弹窗打开时全局加载遮罩已撤', doc.getElementById('busyOverlay').classList.contains('hidden'));
  check('弹窗层级高于加载遮罩', Number(modal.style.zIndex) > 90, modal.style.zIndex);

  // 点发送校验码：第一次网络失败 → 人话错误 + 按钮恢复可重试
  doc.getElementById('verifySendBtn').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await sleep(200);
  check('调了发码接口', env.actions.indexOf('sendCode') !== -1, env.actions.join(','));
  check('发码失败显示人话错误', /发送失败，检查网络后重试/.test(doc.getElementById('verifyErr').textContent), doc.getElementById('verifyErr').textContent);
  check('发码失败后进60秒冷却防烧额度', doc.getElementById('verifySendBtn').disabled && /s 后重发/.test(doc.getElementById('verifySendBtn').textContent));
  // 冷却期内点发送不重复发码（防烧短信额度）
  doc.getElementById('verifySendBtn').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await sleep(200);
  check('冷却期内不重复发码', env.sendN === 1, 'sendN=' + env.sendN);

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

  // 场景二：发码请求挂住永不返回 → 10 秒超时报错、按钮恢复、遮罩不挡弹窗
  const env2 = { calls: [], actions: [], carsN: 0, sendMode: 'hang' };
  const dom2 = new JSDOM(HTML_SRC, { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'outside-only' });
  const w2 = dom2.window, d2 = w2.document;
  if (typeof w2.AbortSignal.timeout !== 'function') {
    w2.AbortSignal.timeout = (ms) => { const c = new w2.AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };
  }
  w2.fetch = makeFetch(env2);
  w2.open = () => null;
  w2.Changan3D = { setModel: () => {}, setCarState: () => {}, setVisible: () => {}, reset: () => {} };
  w2.localStorage.setItem('changan_token', 'old-token');
  w2.localStorage.setItem('changan_refresh', 'old-rt');
  w2.localStorage.setItem('changan_phone', '13800000000');
  w2.eval(APP_SRC);
  await sleep(600);
  const modal2 = d2.getElementById('verifyModal');
  check('超时场景弹窗弹出且遮罩已撤', modal2 && !modal2.classList.contains('hidden') && d2.getElementById('busyOverlay').classList.contains('hidden'));
  d2.getElementById('verifySendBtn').dispatchEvent(new w2.MouseEvent('click', { bubbles: true }));
  await sleep(300);
  check('发码中按钮禁用防重复点', d2.getElementById('verifySendBtn').disabled);
  await sleep(10200);
  check('发码超时显示人话错误', /发送失败，检查网络后重试/.test(d2.getElementById('verifyErr').textContent), d2.getElementById('verifyErr').textContent);
  check('发码超时后进冷却防重复发', d2.getElementById('verifySendBtn').disabled && /s 后重发/.test(d2.getElementById('verifySendBtn').textContent));
  check('超时后弹窗仍在、遮罩未挡', !modal2.classList.contains('hidden') && d2.getElementById('busyOverlay').classList.contains('hidden'));


  // 场景三：控车下发 ok 但操作记录回执 _verdict 是校验文案 → 也必须弹窗+重试
  const env3 = { calls: [], actions: [], carsN: 99, ctrlN: 0, ctrlMode: 'verdict' };
  const dom3 = new JSDOM(HTML_SRC, { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'outside-only' });
  const w3 = dom3.window, d3 = w3.document;
  if (typeof w3.AbortSignal.timeout !== 'function') {
    w3.AbortSignal.timeout = (ms) => { const c = new w3.AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };
  }
  w3.fetch = makeFetch(env3);
  w3.open = () => null;
  w3.Changan3D = { setModel: () => {}, setCarState: () => {}, setVisible: () => {}, reset: () => {} };
  w3.localStorage.setItem('changan_token', 'old-token');
  w3.localStorage.setItem('changan_refresh', 'old-rt');
  w3.localStorage.setItem('changan_phone', '13800000000');
  w3.eval(APP_SRC);
  await sleep(600);
  const ctrlP = w3.CA.call('control', { carId: 'car1', cmd: 'WindowSlit', pin: '1234' });
  await sleep(400);
  const modal3 = d3.getElementById('verifyModal');
  check('回执校验文案也弹出校验框', modal3 && !modal3.classList.contains('hidden'));
  d3.getElementById('verifyInput').value = '123456';
  d3.getElementById('verifyOk').dispatchEvent(new w3.MouseEvent('click', { bubbles: true }));
  const ctrlRes = await ctrlP;
  check('校验后控车自动重试成功', ctrlRes && ctrlRes.ok && env3.ctrlN === 2, JSON.stringify(ctrlRes) + ' ctrlN=' + env3.ctrlN);
  check('toast 内联白字（旧样式缓存也不黑底黑字）', /rgb\(255, 255, 255\)|#fff/i.test(d3.getElementById('toast').style.color), d3.getElementById('toast').style.color);


  // 场景四：短信当日上限 → 人话指引 + 发送按钮禁用 + 不重复发码
  const env4 = { calls: [], actions: [], carsN: 0, sendMode: 'limit' };
  const dom4 = new JSDOM(HTML_SRC, { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'outside-only' });
  const w4 = dom4.window, d4 = w4.document;
  if (typeof w4.AbortSignal.timeout !== 'function') {
    w4.AbortSignal.timeout = (ms) => { const c = new w4.AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };
  }
  w4.fetch = makeFetch(env4);
  w4.open = () => null;
  w4.Changan3D = { setModel: () => {}, setCarState: () => {}, setVisible: () => {}, reset: () => {} };
  w4.localStorage.setItem('changan_token', 'old-token');
  w4.localStorage.setItem('changan_refresh', 'old-rt');
  w4.localStorage.setItem('changan_phone', '13800000000');
  w4.eval(APP_SRC);
  await sleep(600);
  d4.getElementById('verifySendBtn').dispatchEvent(new w4.MouseEvent('click', { bubbles: true }));
  await sleep(300);
  check('上限时给人话指引', /今天短信验证码已发满了/.test(d4.getElementById('verifyErr').textContent) && /官方长安汽车 App/.test(d4.getElementById('verifyErr').textContent), d4.getElementById('verifyErr').textContent);
  check('上限后发送按钮禁用', d4.getElementById('verifySendBtn').disabled && /今日已达上限/.test(d4.getElementById('verifySendBtn').textContent));
  d4.getElementById('verifySendBtn').dispatchEvent(new w4.MouseEvent('click', { bubbles: true }));
  await sleep(200);
  check('上限后不重复发码', env4.sendN === 1, 'sendN=' + env4.sendN);

  const fails = results.filter((r) => !r.ok).length;
  console.log(fails ? `\n${fails} FAIL` : `\nALL PASS (${results.length})`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
