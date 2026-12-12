/* 长安远程启动硬上限回归：保活取 token 与车辆接口都挂起时，
   7 秒内必须撤加载遮罩，并用本地缓存车辆先进入界面。
   运行：node tests/boot-timeout.cjs（需 tests/node_modules/jsdom）。 */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const APP = path.join(__dirname, '..');
const APP_SRC = fs.readFileSync(path.join(APP, 'public', 'app.js'), 'utf8');
const TV_SRC = fs.readFileSync(path.join(APP, 'public', 'tokenvault.js'), 'utf8');
const HTML_SRC = fs.readFileSync(path.join(APP, 'public', 'index.html'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond });
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  <-- ' + (extra || '')}`);
}

async function main() {
  check('fnCall 带 5 秒超时', /AbortSignal\.timeout\(5e3\)/.test(APP_SRC));
  check('tokenvault post 默认 4 秒超时', /timeoutMs \|\| 4000/.test(TV_SRC));
  check('tokenvault upload 2 秒超时', /post\('upload', body, 2000\)/.test(TV_SRC));

  const calls = [];
  const dom = new JSDOM(HTML_SRC, { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom;
  if (typeof window.AbortSignal.timeout !== 'function') {
    window.AbortSignal.timeout = (ms) => { const c = new window.AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };
  }
  const ls = window.localStorage;
  ls.setItem('changan_token', 'AT-LOCAL');
  ls.setItem('changan_refresh', 'RT-LOCAL');
  ls.setItem('changan_token_exp', String(Date.now() + 3600e3));
  ls.setItem('changan_phone', '13800000000');
  ls.setItem('changan_vault_on', '1');
  ls.setItem('changan_vault_secret', '88'.repeat(32));
  ls.setItem('changan_vault_uploaded_rt', 'RT-LOCAL');
  ls.setItem('changan_vault_prompted', '1');
  ls.setItem('changan_cars_cache', JSON.stringify({
    carId: 'cached-car',
    cars: [{ carId: 'cached-car', carName: '缓存逸动', seriesCode: 'c236' }],
  }));

  window.fetch = async function fetch(url, opts = {}) {
    const u = String(url);
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ url: u, body, at: Date.now() });
    if (u.indexOf('/admin/api/token-vault/') !== -1) return new Promise(() => {});
    if (u.indexOf('/api/changan') !== -1 && body && body.action === 'cars') return new Promise(() => {});
    if (u.indexOf('/admin/api/splash') !== -1) {
      return { ok: true, status: 200, json: async () => ({ enabled: false, duration: 1, ad: null }) };
    }
    if (u.indexOf('/Api') !== -1) {
      return { ok: true, status: 200, json: async () => ({ Time: 0, Status: body && body.Status, Msg: 'ok', Data: {} }) };
    }
    if (u.indexOf('/admin/api/') !== -1) return { ok: true, status: 200, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  window.open = () => null;
  window.scrollTo = () => {};
  window.Changan3D = { setModel: () => {}, setCarState: () => {}, setVisible: () => {}, reset: () => {} };

  const started = Date.now();
  window.eval(APP_SRC);
  window.eval(TV_SRC);
  await sleep(500);
  const doc = window.document;
  check('车辆与保活请求并行发出',
    calls.some((c) => c.url.indexOf('/api/changan') !== -1 && c.body && c.body.action === 'cars') &&
    calls.some((c) => c.url.indexOf('/admin/api/token-vault/token') !== -1),
    calls.map((c) => c.url).join('|'));
  check('硬上限前加载遮罩仍在', !doc.getElementById('busyOverlay').classList.contains('hidden'));

  const remain = 7600 - (Date.now() - started);
  if (remain > 0) await sleep(remain);
  check('7 秒硬上限撤加载遮罩', doc.getElementById('busyOverlay').classList.contains('hidden'));
  check('超时后用缓存车辆进界面', !doc.getElementById('app').classList.contains('hidden') &&
    window.CA.st.carId === 'cached-car' && window.CA.st.cars.length === 1,
    'carId=' + window.CA.st.carId + ' cars=' + window.CA.st.cars.length);
  check('缓存车名已渲染', doc.getElementById('carName').textContent === '缓存逸动', doc.getElementById('carName').textContent);
  dom.window.close();

  const bad = results.filter((r) => !r.ok);
  console.log(`\n总计：${results.length - bad.length}/${results.length} 通过`);
  if (bad.length) { console.log('失败：' + bad.map((r) => r.name).join('；')); process.exitCode = 1; }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
