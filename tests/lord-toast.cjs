/* Lordicon 成功对勾 toast 接线验证：Node + jsdom 跑真实 public/app.js + features209.js。
   覆盖：成功 toast → 注入 @lordicon/element 脚本 → 脚本 onload 后插入 lord-icon（src 为自托管 JSON）；
   脚本 onerror → 静默无图标不报错；URL 为空 → 不加载不显示；失败文案 toast → 不触发。
   jsdom 不执行外链脚本，所以脚本 onload/onerror 由测试手动触发，模拟 CDN 加载成功/失败。
   运行：node tests/lord-toast.cjs（需 tests/node_modules/jsdom）。 */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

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
    if (u.indexOf('/Api') !== -1) return { ok: true, status: 200, json: async () => ({ Time: 0, Status: 0, Msg: 'ok', Data: {} }) };
    if (u.indexOf('/admin/api/splash') !== -1) return { ok: true, status: 200, json: async () => ({ enabled: true, duration: 3, ad: null }) };
    if (u.indexOf('/admin/api/') !== -1) return { ok: true, status: 200, json: async () => ({}) };
    if (u.indexOf('/api/changan') !== -1) {
      const a = (body || {}).action;
      if (a === 'cars') return { ok: true, status: 200, json: async () => ({ ok: true, cars: [{ carId: 'c1', carName: '逸动', seriesCode: 'C236', seriesName: '', plateNo: '京A12345', vin: 'VIN1' }] }) };
      if (a === 'status') return { ok: true, status: 200, json: async () => ({ ok: true, data: { remainingfuel: 60, fuelleftover: 30, remainedoilmile: 400, fuelconsumption100km: 7.5, lftyrepressure: 240, rftyrepressure: 242, lrtyrepressure: 238, rrtyrepressure: 241, environmentaltemp: 12, totalmileage: 12345, enginestatus: 0, vehicletemperature: 13, updatetime: '2026-12-08 10:00:00' } }) };
      if (a === 'location') return { ok: true, status: 200, json: async () => ({ ok: true, data: { address: '测试地址', longitude: 116.4, latitude: 39.9, speed: 0, updatetime: '2026-12-07 10:00:00' } }) };
      if (a === 'trips') return { ok: true, status: 200, json: async () => ({ ok: true, trips: [] }) };
      if (a === 'oprec') return { ok: true, status: 200, json: async () => ({ ok: true, list: [] }) };
      if (a === 'pano') return { ok: true, status: 200, json: async () => ({ ok: true, data: [] }) };
      if (a === 'login') return { ok: true, status: 200, json: async () => ({ ok: true, token: 'T1', refreshToken: 'R1' }) };
      if (a === 'sendCode') return { ok: true, status: 200, json: async () => ({ ok: true }) };
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    throw new Error('unexpected fetch: ' + u);
  };
}

async function boot(f209src) {
  const env = { calls: [] };
  const dom = new JSDOM(HTML_SRC, { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom;
  if (typeof window.AbortSignal.timeout !== 'function') {
    window.AbortSignal.timeout = (ms) => { const c = new window.AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };
  }
  window.fetch = makeFetch(env);
  window.open = () => null;
  window.Changan3D = { setModel: () => {}, setCarState: () => {}, setVisible: () => {}, reset: () => {} };
  window.eval(APP_SRC);
  window.eval(f209src);
  await sleep(400);
  return { env, dom, window, document: window.document, close: () => dom.window.close() };
}

function showToast(doc, msg) {
  const t = doc.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  return t;
}
function lordScript(doc) {
  return doc.querySelector('script[src*="lordicon"]');
}

(async function main() {
  // A. URL 已填：成功 toast → 注入脚本 → onload 后插入 lord-icon
  const a = await boot(F209_SRC);
  let t = showToast(a.document, '操作成功');
  await sleep(150);
  const sc = lordScript(a.document);
  check('成功 toast 注入 lordicon 脚本', !!sc && sc.src.indexOf('cdn.jsdelivr.net/npm/@lordicon/element@3') !== -1, sc ? sc.src : '无脚本');
  check('脚本 onload 前无 lord-icon', !t.querySelector('lord-icon'));
  sc.onload();
  await sleep(150);
  const ic = t.querySelector('lord-icon');
  check('onload 后插入 lord-icon', !!ic);
  check('lord-icon src 为自托管 JSON', !!ic && ic.getAttribute('src') === 'https://wwd.yxmama.com/lord-check.json', ic ? ic.getAttribute('src') : '无图标');
  check('lord-icon trigger=in', !!ic && ic.getAttribute('trigger') === 'in');
  a.close();

  // B. 脚本加载失败：onerror → 静默无图标，不抛错
  const b = await boot(F209_SRC);
  t = showToast(b.document, '已开启');
  await sleep(150);
  const scB = lordScript(b.document);
  check('失败路径也有脚本注入', !!scB);
  scB.onerror();
  await sleep(150);
  check('onerror 后无 lord-icon', !t.querySelector('lord-icon'));
  b.close();

  // C. URL 为空（禁用）：成功 toast → 什么都不加载
  const emptySrc = F209_SRC.replace(
    "var LORD_CHECK_URL = 'https://wwd.yxmama.com/lord-check.json'",
    "var LORD_CHECK_URL = ''");
  check('禁用版源码替换成功', emptySrc !== F209_SRC);
  const c = await boot(emptySrc);
  t = showToast(c.document, '操作成功');
  await sleep(150);
  check('URL 为空时不注入脚本', !lordScript(c.document));
  check('URL 为空时无 lord-icon', !t.querySelector('lord-icon'));
  c.close();

  // D. 失败文案 toast 不触发
  const d = await boot(F209_SRC);
  t = showToast(d.document, '操作失败');
  await sleep(150);
  check('失败文案不注入脚本', !lordScript(d.document));
  check('失败文案无 lord-icon', !t.querySelector('lord-icon'));
  d.close();

  const bad = results.filter((r) => !r.ok);
  console.log(`\nlord-toast: ${results.length - bad.length}/${results.length} 通过`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error('lord-toast 异常:', e); process.exit(1); });
