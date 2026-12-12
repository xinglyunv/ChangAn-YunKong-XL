/* 加油记录 + 保养提醒（fuel-maintenance.js）测试：Node + jsdom。
   覆盖：表单金额/升数/单价互算、满箱法油耗统计与趋势、保养状态色判定、
   空状态不编假数据、接口失败未获取+重试、设备注册共用键与请求头、
   新增加油提交、保养打卡提交、首页提醒条只在临近/到期显示、入口存在。
   运行：node tests/fuel-maintenance.cjs（需 tests/node_modules/jsdom）。 */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const APP = path.join(__dirname, '..');
const FM_SRC = fs.readFileSync(path.join(APP, 'public', 'fuel-maintenance.js'), 'utf8');
const HTML_SRC = fs.readFileSync(path.join(APP, 'public', 'index.html'), 'utf8');
const APP_SRC = fs.readFileSync(path.join(APP, 'public', 'app.js'), 'utf8');
const F209_SRC = fs.readFileSync(path.join(APP, 'public', 'features209.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond });
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  <-- ' + (extra || '')}`);
}

function boot(mode) {
  const calls = [];
  const dom = new JSDOM(HTML_SRC, { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom;
  if (typeof window.AbortSignal.timeout !== 'function') {
    window.AbortSignal.timeout = (ms) => { const c = new window.AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };
  }
  window.CA = {
    st: { carId: 'car-1', statusData: { totalodometer: 20000, fuelleftover: 20 } },
    v: '2.2.0',
    pane: () => {},
  };
  window.fetch = async function (url, opts = {}) {
    const u = String(url);
    calls.push({ url: u, method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body ? JSON.parse(opts.body) : null });
    const json = (obj, ok = true, status = 200) => ({ ok, status, text: async () => JSON.stringify(obj) });
    if (u.includes('/admin/api/update/device/register')) return json({ deviceToken: 'tok-1' });
    if (mode === 'fail') return json({ message: '服务暂不可用' }, false, 500);
    if (u.includes('/admin/api/fuel')) {
      if ((opts.method || 'GET') === 'GET') {
        return json(mode === 'empty' ? { records: [], stats: {} } : {
          records: [
            { id: 1, date: '2026-11-01', odometer: 19000, amount: 300, liters: 40, fullTank: true, note: '' },
            { id: 2, date: '2026-12-01', odometer: 19500, amount: 262.5, liters: 35, fullTank: true, note: '测试站' },
            { id: 3, date: '2026-12-10', odometer: 20000, amount: 270, liters: 36, fullTank: true, note: '' },
          ],
          stats: {},
        });
      }
      return json({ ok: true, id: 9 });
    }
    if (u.includes('/admin/api/maintenance')) {
      if ((opts.method || 'GET') === 'GET') {
        return json(mode === 'empty' ? { items: [], records: [] } : {
          items: [
            { id: 'm1', name: '机油', intervalKm: 5000, intervalMonths: 6, lastOdometer: 15500, lastDate: '2026-06-01', remainKm: 500, remainDays: 20, status: '' },
            { id: 'm2', name: '空气滤芯', intervalKm: 10000, intervalMonths: 12, lastOdometer: 10000, lastDate: '2025-12-01', remainKm: 0, remainDays: -3, status: '' },
            { id: 'm3', name: '火花塞', intervalKm: 30000, intervalMonths: 36, lastOdometer: 0, lastDate: '', remainKm: 10000, remainDays: 900, status: 'ok' },
          ],
          records: [{ id: 'r1', itemId: 'm1', name: '机油', date: '2026-06-01', odometer: 15500, cost: 400, note: '' }],
        });
      }
      return json({ ok: true });
    }
    throw new Error('unexpected fetch: ' + u);
  };
  window.eval(FM_SRC);
  return { dom, window, document: window.document, calls, close: () => dom.window.close() };
}

(async function main() {
  /* ---- 静态：入口与钩子 ---- */
  check('首页有加油/保养入口卡', HTML_SRC.includes('data-goto="fuel"') && HTML_SRC.includes('data-goto="maintenance"'));
  check('index 有两页容器与脚本引用', HTML_SRC.includes('data-pane="fuel"') && HTML_SRC.includes('data-pane="maintenance"') && HTML_SRC.includes('src="fuel-maintenance.js"'));
  check('app.js 只有懒加载钩子', APP_SRC.includes('fmHook(name)') && APP_SRC.includes("'fuel-maintenance.js'"));
  check('功能页有两行入口', F209_SRC.includes("['fuel', '加油记录'") && F209_SRC.includes("['maintenance', '保养提醒'"));

  /* ---- 纯计算 ---- */
  const env = boot('data');
  const T = env.window.CAFM._test;
  check('金额+单价算升数', T.calcFuel({ amount: 300, unitPrice: 7.5, liters: '' }, 'amount').liters === 40);
  check('升数+单价算金额', T.calcFuel({ liters: 40, unitPrice: 7.5, amount: '' }, 'liters').amount === 300);
  check('改单价按金额重算升数', T.calcFuel({ amount: 300, liters: 40, unitPrice: 6 }, 'unitPrice').liters === 50);
  check('无单价时由金额/升数反推', T.calcFuel({ amount: 300, liters: 40, unitPrice: '' }, 'liters').unitPrice === 7.5);
  const stats = T.computeStats([
    { date: '2026-11-01', odometer: 19000, amount: 300, liters: 40, fullTank: true },
    { date: '2026-12-01', odometer: 19500, amount: 262.5, liters: 35, fullTank: true },
    { date: '2026-12-10', odometer: 20000, amount: 270, liters: 36, fullTank: true },
  ], new Date(2026, 11, 12));
  check('满箱法平均油耗 7.1', stats.avgConsumption === 7.1, JSON.stringify(stats));
  check('每公里成本', stats.costPerKm === 0.833, JSON.stringify(stats));
  check('本月花费只算当月', stats.monthCost === 532.5, JSON.stringify(stats));
  check('趋势两点', stats.trend.length === 2 && stats.trend[0].value === 7 && stats.trend[1].value === 7.2, JSON.stringify(stats.trend));
  check('保养状态判定', T.maintStatus({ remainKm: 500, remainDays: 20 }) === 'warn'
    && T.maintStatus({ remainKm: 0 }) === 'due'
    && T.maintStatus({ remainKm: 9000, remainDays: 800 }) === 'ok'
    && T.maintStatus({}) === 'unknown'
    && T.maintStatus({ status: 'overdue', remainKm: 9000 }) === 'due');
  check('保养总费用', T.maintTotal([{ cost: 400 }, { cost: 99.5 }, { cost: 'x' }]) === 499.5);
  check('字段别名容错', (() => { const r = T.normFuel({ _id: 5, fuelDate: '2026/12/01', mileage: '12,345', cost: 300, volume: 40, isFull: 1 }); return r.id === 5 && r.date === '2026-12-01' && r.odometer === 12345 && r.fullTank === true && r.unitPrice === 7.5; })());

  /* ---- 加载与渲染（有数据） ---- */
  await T.loadAll(true);
  const doc = env.document;
  const fuelHtml = doc.getElementById('fmFuelRoot').innerHTML;
  check('统计卡渲染', fuelHtml.includes('平均油耗') && fuelHtml.includes('7.1') && fuelHtml.includes('本月花费'));
  check('趋势图渲染 SVG', fuelHtml.includes('<svg') && fuelHtml.includes('polyline'));
  check('养车成本合计（加油832.5+保养400）', fuelHtml.includes('养车成本') && fuelHtml.includes('¥1232.50'), fuelHtml.slice(0, 400));
  check('记录列表含满箱标记与单价', fuelHtml.includes('满箱') && fuelHtml.includes('单价 7.5'));
  const maintHtml = doc.getElementById('fmMaintRoot').innerHTML;
  check('保养列表状态色与剩余', maintHtml.includes('st-warn') && maintHtml.includes('st-due') && maintHtml.includes('st-ok') && maintHtml.includes('还剩 500 km'));
  const alert = doc.getElementById('fmMaintAlert');
  check('首页提醒条临近/到期显示', !alert.classList.contains('hidden') && alert.textContent.includes('保养提醒') && alert.textContent.includes('已到期'));
  const reg = env.calls.find((c) => c.url.includes('/update/device/register'));
  check('设备注册字段齐全', !!reg && !!reg.body.deviceId && reg.body.platform === 'web' && reg.body.appVersion === '2.2.0' && 'loaderVersion' in reg.body && 'hotVersion' in reg.body, JSON.stringify(reg && reg.body));
  check('deviceId 共用键 changan_device_id', env.window.localStorage.getItem('changan_device_id') === reg.body.deviceId);
  const fuelGet = env.calls.find((c) => c.url.includes('/admin/api/fuel?'));
  check('请求头带设备凭证且 carId 正确', fuelGet.headers['X-Device-Id'] === reg.body.deviceId && fuelGet.headers['X-Device-Token'] === 'tok-1' && fuelGet.url.includes('carId=car-1'));
  const maintGet = env.calls.find((c) => c.url.includes('/admin/api/maintenance?'));
  check('保养请求带当前里程', maintGet.url.includes('odometer=20000'), maintGet.url);

  /* ---- 新增加油：表单自动带里程/油量提示，填金额自动算升数并提交 ---- */
  doc.querySelector('[data-fm-add]').click();
  check('表单带出当前里程', doc.getElementById('fmFOdo').value === '20000');
  check('表单提示当前油量与满箱估算', doc.getElementById('fmFuelRoot').textContent.includes('当前油量约 20 L'));
  check('单价带出上次记录', doc.getElementById('fmFPrice').value === '7.5');
  const amt = doc.getElementById('fmFAmount');
  amt.value = '375';
  amt.dispatchEvent(new env.window.Event('input', { bubbles: true }));
  check('填金额自动算升数 50', doc.getElementById('fmFLiters').value === '50', doc.getElementById('fmFLiters').value);
  doc.querySelector('[data-fm-save]').click();
  await sleep(50);
  const post = env.calls.filter((c) => c.url.includes('/admin/api/fuel') && c.method === 'POST').pop();
  check('新增提交字段正确', !!post && post.body.carId === 'car-1' && post.body.odometer === 20000 && post.body.amount === 375 && post.body.liters === 50 && post.body.fullTank === true, JSON.stringify(post && post.body));

  /* ---- 保养打卡提交 ---- */
  doc.querySelector('[data-fm-check="m1"]').click();
  check('打卡表单带出里程', doc.getElementById('fmMOdo').value === '20000');
  doc.getElementById('fmMCost').value = '450';
  doc.querySelector('[data-fm-msave-check]').click();
  await sleep(50);
  const checkPost = env.calls.filter((c) => c.url.includes('/admin/api/maintenance') && c.method === 'POST').pop();
  check('打卡提交字段正确', !!checkPost && checkPost.body.itemId === 'm1' && checkPost.body.odometer === 20000 && checkPost.body.cost === 450, JSON.stringify(checkPost && checkPost.body));
  env.close();

  /* ---- 空状态 ---- */
  const empty = boot('empty');
  await empty.window.CAFM._test.loadAll(true);
  const eDoc = empty.document;
  check('加油空状态不编假数据', eDoc.getElementById('fmFuelRoot').textContent.includes('暂无加油记录'));
  check('保养空状态', eDoc.getElementById('fmMaintRoot').textContent.includes('暂无保养项目'));
  check('无临近/到期时提醒条不占位', eDoc.getElementById('fmMaintAlert').classList.contains('hidden'));
  empty.close();

  /* ---- 接口失败兜底 ---- */
  const fail = boot('fail');
  await fail.window.CAFM._test.loadAll(true);
  const fDoc = fail.document;
  check('加油接口失败显示未获取+重试', fDoc.getElementById('fmFuelRoot').textContent.includes('未获取') && !!fDoc.querySelector('#fmFuelRoot [data-fm-retry]'));
  check('保养接口失败显示未获取+重试', fDoc.getElementById('fmMaintRoot').textContent.includes('未获取') && !!fDoc.querySelector('#fmMaintRoot [data-fm-retry]'));
  check('失败时提醒条不显示', fDoc.getElementById('fmMaintAlert').classList.contains('hidden'));
  fail.close();

  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
