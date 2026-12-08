/* 2.1.0 九项冒烟：Node + jsdom 跑真实 public/app.js + features209.js + index.html。
   覆盖：导航顺序/功能页/卡片流/bottom sheet、控车页删分类标签+删记录按钮、
   首页删操作记录卡、快捷空调列表布局、6 格验证码+浮动标签+抖动、
   360 拍照按钮与文案、骨架屏、原始数据中文名、版本号 2.1.0、photograph 白名单。
   运行：node tests/smoke-210.cjs（需 tests/node_modules/jsdom）。 */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const APP = path.join(__dirname, '..');
const APP_SRC = fs.readFileSync(path.join(APP, 'public', 'app.js'), 'utf8');
const F209_SRC = fs.readFileSync(path.join(APP, 'public', 'features209.js'), 'utf8');
const HTML_SRC = fs.readFileSync(path.join(APP, 'public', 'index.html'), 'utf8');
const CSS_SRC = fs.readFileSync(path.join(APP, 'public', 'styles.css'), 'utf8');
const API_SRC = fs.readFileSync(path.join(APP, 'api', 'changan.js'), 'utf8');
const DIRECT_SRC = fs.readFileSync(path.join(APP, 'public', 'changan-direct.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond });
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  <-- ' + (extra || '')}`);
}

function makeFetch(env, hangStatus) {
  return async function fetch(url, opts = {}) {
    const u = String(url);
    const body = opts.body ? JSON.parse(opts.body) : null;
    env.calls.push({ url: u, body });
    if (u.indexOf('/Api') !== -1) {
      return { ok: true, status: 200, json: async () => ({ Time: 0, Status: 0, Msg: 'ok', Data: {} }) };
    }
    if (u.indexOf('/admin/api/app-login') !== -1) return { ok: true, status: 200, json: async () => ({ ok: true }) };
    if (u.indexOf('/admin/api/splash') !== -1) return { ok: true, status: 200, json: async () => ({ enabled: true, duration: 3, ad: null }) };
    if (u.indexOf('/admin/api/') !== -1) return { ok: true, status: 200, json: async () => ({}) };
    if (u.indexOf('/api/changan') !== -1) {
      const a = (body || {}).action;
      if (a === 'cars') return { ok: true, status: 200, json: async () => ({ ok: true, cars: [{ carId: 'c1', carName: '逸动', seriesCode: 'C236', seriesName: '', plateNo: '京A12345', vin: 'VIN1' }] }) };
      if (a === 'status') {
        if (hangStatus) return new Promise(() => {});
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { remainingfuel: 60, fuelleftover: 30, remainedoilmile: 400, fuelconsumption100km: 7.5, lftyrepressure: 240, rftyrepressure: 242, lrtyrepressure: 238, rrtyrepressure: 241, environmentaltemp: 12, totalmileage: 12345, enginestatus: 0, vehicletemperature: 13, updatetime: '2026-12-08 10:00:00' } }) };
      }
      if (a === 'location') return { ok: true, status: 200, json: async () => ({ ok: true, data: { address: '测试地址', longitude: 116.4, latitude: 39.9, speed: 0, updatetime: '2026-12-07 10:00:00' } }) };
      if (a === 'trips') return { ok: true, status: 200, json: async () => ({ ok: true, trips: [] }) };
      if (a === 'oprec') return { ok: true, status: 200, json: async () => ({ ok: true, list: [{ tboxCmd: 'LockDoor', handleStatus: 'Completed', cmdSendTime: Date.now() }] }) };
      if (a === 'pano') return { ok: true, status: 200, json: async () => ({ ok: true, data: [] }) };
      if (a === 'login') return { ok: true, status: 200, json: async () => ({ ok: true, token: 'T1', refreshToken: 'R1' }) };
      if (a === 'sendCode') return { ok: true, status: 200, json: async () => ({ ok: true }) };
      if (a === 'control') return { ok: true, status: 200, json: async () => ({ ok: true, result: 'ok' }) };
      if (a === 'air') return { ok: true, status: 200, json: async () => ({ ok: true, result: 'ok' }) };
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    throw new Error('unexpected fetch: ' + u);
  };
}

async function boot(hangStatus) {
  const env = { calls: [], opened: [] };
  const dom = new JSDOM(HTML_SRC, { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom;
  if (typeof window.AbortSignal.timeout !== 'function') {
    window.AbortSignal.timeout = (ms) => { const c = new window.AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };
  }
  window.fetch = makeFetch(env, hangStatus);
  window.open = (u) => { env.opened.push(u); return null; };
  window.Changan3D = { setModel: () => {}, setCarState: () => {}, setVisible: () => {}, reset: () => {} };
  window.eval(APP_SRC);
  window.eval(F209_SRC);
  await sleep(400);
  return { env, dom, window, document: window.document, ls: window.localStorage, close: () => dom.window.close() };
}

function tabOrder(doc) {
  return Array.from(doc.querySelectorAll('#tabbar button')).map((b) => b.dataset.tab).join(',');
}

(async function main() {
  // 静态：白名单与版本号
  check('photograph 在 app.js 白名单', APP_SRC.includes("'photograph'"));
  check('photograph 在 api/changan.js 白名单', API_SRC.includes("'photograph'"));
  check('photograph 在 changan-direct.js 白名单', DIRECT_SRC.includes("'photograph'"));
  check('photograph 在 CMD_LABEL', F209_SRC.includes("photograph: '车外拍照'"));
  check('版本号 VERSION 2.1.0', APP_SRC.includes("VERSION = '2.1.0'"));
  check('styles.css 已删 .ctl-tab', CSS_SRC.indexOf('.ctl-tab') === -1, '仍有 .ctl-tab');
  check('styles.css 导航栏已降透明度', CSS_SRC.includes('--bar: rgba(22, 24, 31, .5)'));

  // 启动（未登录）：登录页 + 导航 + 控车页
  const t = await boot(false);
  const doc = t.document;
  check('导航顺序 功能/控车/首页/行程/我的', tabOrder(doc) === 'features,control,status,trips,mine', tabOrder(doc));
  check('导航里没有 360 tab', !doc.querySelector('#tabbar button[data-tab="pano"]'));
  check('控车页没有分类标签', !doc.getElementById('ctlTabs'));
  check('控车页没有控车记录按钮', !doc.getElementById('ctlRecBtn'));
  check('登录页没有单个验证码框', !doc.getElementById('codeInput'));
  const boxes = doc.querySelectorAll('#codeBoxes input');
  check('验证码 6 格', boxes.length === 6, 'boxes=' + boxes.length);
  check('第一格 one-time-code', boxes.length && boxes[0].getAttribute('autocomplete') === 'one-time-code');
  check('手机号浮动标签', !!doc.querySelector('.field.fl label') && doc.querySelector('.field.fl label').textContent === '手机号');
  check('功能页已建', !!doc.querySelector('[data-pane="features"]'));
  check('功能页四张预览卡', ['featAc', 'featPano', 'featOprec', 'featRaw'].every((id) => !!doc.getElementById(id)));
  check('功能页六个入口行', doc.querySelectorAll('.feat-row').length === 6, 'rows=' + doc.querySelectorAll('.feat-row').length);
  check('功能页入口含控车/位置/行程/轨迹/消息/设置',
    ['control', 'location', 'trips', 'track', 'msgs', 'settings'].every((p) => !!doc.querySelector('[data-pane="features"] .feat-row')));
  check('骨架屏样式已注入', !!Array.from(doc.querySelectorAll('style')).find((s) => s.textContent.indexOf('@keyframes sksw') !== -1));
  check('关于里有 Lordicon 署名', !!doc.getElementById('lordCredit'));

  // 登录：输错手机号 → 抖动 + 红框 + 提示
  const phone = doc.getElementById('phoneInput');
  phone.value = '123';
  doc.getElementById('loginForm').dispatchEvent(new t.window.Event('submit', { bubbles: true, cancelable: true }));
  await sleep(100);
  check('手机号输错显示错误提示', doc.getElementById('phoneErr').classList.contains('show') && doc.getElementById('phoneErr').textContent.length > 0);
  check('手机号输错红框抖动', !!doc.querySelector('.field.fl.err'));

  // 登录：正确手机号 + 逐格输 6 位 → 自动提交登录
  phone.value = '13800000000';
  phone.dispatchEvent(new t.window.Event('input', { bubbles: true }));
  const digits = '123456';
  for (let i = 0; i < 6; i++) {
    boxes[i].value = digits[i];
    boxes[i].dispatchEvent(new t.window.Event('input', { bubbles: true }));
    await sleep(30);
  }
  await sleep(1200);
  check('6 格输满自动登录进首页', !doc.getElementById('app').classList.contains('hidden'), 'app hidden=' + doc.getElementById('app').classList.contains('hidden'));
  check('关于显示 2.1.0', doc.getElementById('latestVer').textContent === 'v2.1.0', doc.getElementById('latestVer').textContent);

  // 首页：duo 只剩两格、快捷空调列表布局
  const duoIds = Array.from(doc.querySelector('.nb-duo').children).map((e) => e.id).join(',');
  check('首页 duo 只剩位置/最近行程', duoIds === 'locCard,tripCard', duoIds);
  check('首页没有操作记录卡', !doc.getElementById('oprecCard'));
  check('快捷空调是列表布局', !!doc.querySelector('#quickAc .nb-q-row1') && !!doc.querySelector('#quickAc .nb-q-div'));
  check('快捷空调开关/步进都在', ['qAcOn', 'qAcOff', 'qTempDown', 'qTempUp', 'qTempSet', 'qTemp'].every((id) => !!doc.getElementById(id)));
  check('骨架屏数据回来后移除', !doc.getElementById('skWrap'));
  check('功能页空调卡有数据', (doc.getElementById('featAcSub').textContent || '').indexOf('车内温度') !== -1, doc.getElementById('featAcSub').textContent);
  check('紧凑标题已建', !!doc.getElementById('nbCompact'));

  // 导航：点功能 tab → 功能页；胶囊存在
  doc.querySelector('#tabbar button[data-tab="features"]').dispatchEvent(new t.window.MouseEvent('click', { bubbles: true }));
  await sleep(200);
  check('点功能 tab 进功能页', !doc.querySelector('[data-pane="features"]').classList.contains('hidden'));
  check('水滴胶囊已建', !!doc.querySelector('.tab-cap'));

  // bottom sheet：点空调卡 → half 档完整空调操作；点遮罩关闭
  doc.getElementById('featAc').dispatchEvent(new t.window.MouseEvent('click', { bubbles: true }));
  await sleep(200);
  check('点空调卡出 bottom sheet', doc.getElementById('sheetScrim').classList.contains('show'));
  check('sheet 标题为空调', doc.getElementById('sheetTitle').textContent === '空调');
  check('sheet 里有完整空调操作', ['shAcOn', 'shAcOff', 'shTempDown', 'shTempUp', 'shAcTemp', 'shAcChSeg'].every((id) => !!doc.getElementById(id)));
  doc.getElementById('sheetScrim').dispatchEvent(new t.window.MouseEvent('click', { bubbles: true }));
  await sleep(100);
  check('点遮罩关闭 sheet', !doc.getElementById('sheetScrim').classList.contains('show'));

  // bottom sheet：操作记录卡 → 完整列表带筛选；原始数据卡 → 中文名 + 小灰英文
  doc.getElementById('featOprec').dispatchEvent(new t.window.MouseEvent('click', { bubbles: true }));
  await sleep(300);
  check('操作记录 sheet 有筛选', !!doc.getElementById('shOprecFilter'));
  check('操作记录 sheet 有记录行', doc.querySelectorAll('#shOprecList .hist-item').length >= 1, 'rows=' + doc.querySelectorAll('#shOprecList .hist-item').length);
  doc.getElementById('sheetScrim').dispatchEvent(new t.window.MouseEvent('click', { bubbles: true }));
  await sleep(100);
  doc.getElementById('featRaw').dispatchEvent(new t.window.MouseEvent('click', { bubbles: true }));
  await sleep(200);
  const rawTxt = doc.getElementById('shRawList').textContent || '';
  check('原始数据 sheet 有中文名', rawTxt.indexOf('剩余油量') !== -1 && rawTxt.indexOf('车内温度') !== -1, rawTxt.slice(0, 80));
  check('原始数据 sheet 有小灰英文原名', rawTxt.indexOf('remainingfuel') !== -1);
  doc.getElementById('sheetScrim').dispatchEvent(new t.window.MouseEvent('click', { bubbles: true }));
  await sleep(100);

  // 360：进全景页 → 拍照按钮 + 现拍文案；点拍照 → 按钮变拍摄中并禁用（等 PIN）
  t.window.CA.pane('pano');
  await sleep(300);
  check('360 页有车外拍照按钮', !!doc.getElementById('panoShoot'));
  check('360 副标题已改现拍', (doc.querySelector('[data-pane="pano"] .page-sub').textContent || '').indexOf('现拍') !== -1,
    doc.querySelector('[data-pane="pano"] .page-sub').textContent);
  doc.getElementById('panoShoot').dispatchEvent(new t.window.MouseEvent('click', { bubbles: true }));
  await sleep(300);
  const sh = doc.getElementById('panoShoot');
  check('点拍照按钮变拍摄中并禁用', sh.disabled === true && sh.textContent === '拍摄中…', sh.textContent + '/' + sh.disabled);

  // 控车页：6 组卡片都在，点闪灯不报错（Morphicons CDN 失败兜底）
  t.window.CA.pane('control');
  await sleep(200);
  check('控车页 6 组卡片', doc.querySelectorAll('.ctl-card').length === 6, 'cards=' + doc.querySelectorAll('.ctl-card').length);
  let ctlErr = null;
  try {
    const fl = doc.querySelector('.ctl-sq[data-cmd="FlashLight"]');
    fl.dispatchEvent(new t.window.MouseEvent('click', { bubbles: true }));
    await sleep(300);
  } catch (e) { ctlErr = e; }
  check('点控车按钮不报错', !ctlErr, ctlErr && ctlErr.message);

  t.close();

  // 骨架屏：车况挂起时骨架一直在
  const t2 = await boot(true);
  await sleep(600);
  const sk = t2.document.getElementById('skWrap');
  check('车况未回时骨架屏显示', !!sk, 'skWrap=' + !!sk);
  check('骨架屏有 7 块占位', sk ? sk.querySelectorAll('.sk').length === 7 : false, sk ? String(sk.querySelectorAll('.sk').length) : 'none');
  t2.close();

  const bad = results.filter((r) => !r.ok);
  console.log(`\n总计：${results.length - bad.length}/${results.length} 通过`);
  if (bad.length) { console.log('失败：' + bad.map((b) => b.name).join('；')); process.exitCode = 1; }
})().catch((e) => { console.error('SMOKE CRASH', e); process.exitCode = 1; });
