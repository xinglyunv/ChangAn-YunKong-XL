/* 1.0.8 回归：Node 跑真实 public/app.js + public/index.html。
   A 部分：从 app.js 源码抽取纯函数（车型归一化 / 车门车窗精确映射 / 首页布局存取 / 3D 开关），
   覆盖 5a 字段归一化、5b 开窗不开门复现、布局存取、开关读写。
   B 部分：jsdom 真实启动 App（fetch 全 mock），覆盖登录上报契约、3D 开关显隐、
   首页编辑（删除/上移/加回/恢复默认）、设置页进出。
   运行：node tests/app-108.cjs（需 tests/node_modules/jsdom）。 */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const APP = path.join(__dirname, '..');
const APP_SRC = fs.readFileSync(path.join(APP, 'public', 'app.js'), 'utf8');
const HTML_SRC = fs.readFileSync(path.join(APP, 'public', 'index.html'), 'utf8');
// 启动页是第二批才发的功能：app.js 里没 spBoot 时跳过启动页用例（第二批恢复后自动跑回）
const HAS_SPLASH = APP_SRC.includes('function spBoot');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond });
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  <-- ' + (extra || '')}`);
}

/* ---------- A：纯函数抽取 ---------- */
function extractFn(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i === -1) throw new Error('not found: ' + name);
  let d = src.indexOf('{', i), n = 0;
  for (let j = d; j < src.length; j++) {
    if (src[j] === '{') n++;
    if (src[j] === '}') { n--; if (n === 0) return src.slice(i, j + 1); }
  }
  throw new Error('unbalanced: ' + name);
}
function extractVar(src, name) {
  const i = src.indexOf('var ' + name + ' =');
  if (i === -1) throw new Error('not found: ' + name);
  let d = src.indexOf('{', i), n = 0;
  for (let j = d; j < src.length; j++) {
    if (src[j] === '{') n++;
    if (src[j] === '}') { n--; if (n === 0) return src.slice(i, j + 1) + ';'; }
  }
  throw new Error('unbalanced: ' + name);
}
function fakeStore(initial) {
  const m = new Map(Object.entries(initial || {}));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    _dump: () => Object.fromEntries(m),
  };
}
function buildPure(store) {
  // 2.1.8：bodyVal 已合并进 getField（第 3 参数 skipWin=true 即旧 isDoor 防护），此处不再抽取 bodyVal。
  const names = ['flatten', 'pick', 'getField', 'numVal', 'isOpen', 'detectModelKey', 'carModelKeyOf', 'sn', 'readBody', 'normalizeHomeLayout', 'loadHomeLayout', 'saveHomeLayout', 'show3dEnabled'];
  const vars = ['BODY_FIELDS', 'HOME_BLOCKS', 'SERIES_CODE_FIELDS', 'CAR_MODEL_KEYS'];
  const prelude = 'var L = __store; var LS = { layout: "changan_home_layout", show3d: "changan_show3d" };\nvar ST = String, OB = "object", JS = JSON.stringify;\n';
  const body = vars.map((v) => extractVar(APP_SRC, v)).join('\n') + '\n' +
    names.map((n) => extractFn(APP_SRC, n)).join('\n') +
    '\nreturn { ' + names.join(', ') + ' };';
  return new Function('__store', prelude + body)(store);
}

// 1.0.7 旧版 readBody（pick 子串匹配）：只放进测试当对照，证明旧逻辑确实会错
function legacyReadBody(flat) {
  function pick2(needles) {
    const keys = Object.keys(flat);
    for (const n of needles) for (const k of keys) if (k.indexOf(n) !== -1) return flat[k];
    return undefined;
  }
  function isOpen2(v) {
    if (v === true || v === 1) return true;
    if (v === false || v === 0) return false;
    const s = String(v).toLowerCase();
    return s === 'open' || s === 'opened' || s === 'on' || s === '1' || s === 'true' || s.indexOf('开') !== -1;
  }
  function st(needles) { const v = pick2(needles); return v === undefined ? 0 : (isOpen2(v) ? 1 : 0); }
  return {
    doorFL: st(['frontleftdoor', 'leftfrontdoor', 'driverdoor', 'lfdoor']),
    winFL: st(['frontleftwindow', 'leftfrontwindow', 'driverwindow', 'flwindow']),
  };
}

function partA() {
  console.log('== A 纯函数：车型 / 车门车窗 / 布局 / 3D 开关 ==');
  const store = fakeStore({});
  const F = buildPure(store);

  // 5a：字段归一化（只认 series 码精确值，seriesName 永远不读）
  check('5a seriesCode=C281 认出 c281', F.carModelKeyOf({ carId: 'x', seriesCode: 'C281' }) === 'c281');
  check('5a seriesCode=c281_p 认出 c281_p', F.carModelKeyOf({ seriesCode: 'c281_p' }) === 'c281_p');
  check('5a seriesCode=EADO 不猜，返回 null（外层默认 c236）', F.carModelKeyOf({ seriesCode: 'EADO' }) === null);
  check('5a 只有 seriesName=C211逸动PLUS 时不猜，返回 null', F.carModelKeyOf({ seriesName: 'C211逸动PLUS' }) === null);
  check('5a 字段叫 series、值是精确码时认出', F.carModelKeyOf({ series: 'C589' }) === 'c589');
  check('5a 字段叫 carSeriesCode 时认出', F.carModelKeyOf({ carSeriesCode: 'S311MCA' }) === 's311mca');
  check('5a 码嵌在 series 对象里时认出', F.carModelKeyOf({ series: { seriesCode: 'CD569' } }) === 'cd569');
  check('5a 码嵌在 carInfo 对象里时认出', F.carModelKeyOf({ carInfo: { seriesCode: 'S202' } }) === 's202');
  check('5a 空对象/无车返回 null', F.carModelKeyOf({}) === null && F.carModelKeyOf(null) === null);

  // 5b：开窗不开门（门窗一体字段 frontLeftDoorWindow=1，门本身 frontLeftDoor=0）
  const winOnly = { frontleftdoorwindow: 1, frontleftdoor: 0, frontrightdoor: 0, rearleftdoor: 0, rearrightdoor: 0 };
  const winOnlyRev = { frontleftdoor: 0, frontleftdoorwindow: 1, frontrightdoor: 0, rearleftdoor: 0, rearrightdoor: 0 };
  const legacy1 = legacyReadBody(winOnly), legacy2 = legacyReadBody(winOnlyRev);
  check('5b 对照：旧逻辑只开窗时门被误认（doorFL=1）', legacy1.doorFL === 1 && legacy1.winFL === 0,
    JSON.stringify(legacy1));
  check('5b 对照：旧逻辑结果随字段顺序变', legacy1.doorFL !== legacy2.doorFL,
    JSON.stringify(legacy1) + ' vs ' + JSON.stringify(legacy2));
  const b1 = F.readBody(winOnly), b2 = F.readBody(winOnlyRev);
  check('5b 只开窗：门关窗开（doorFL=0, winFL=1），与字段顺序无关',
    b1.doorFL === 0 && b1.winFL === 1 && b2.doorFL === 0 && b2.winFL === 1, JSON.stringify(b1) + ' / ' + JSON.stringify(b2));
  const doorOnly = F.readBody({ frontleftdoor: 1, frontleftdoorwindow: 0 });
  check('5b 只开门：门开窗关', doorOnly.doorFL === 1 && doorOnly.winFL === 0, JSON.stringify(doorOnly));
  const both = F.readBody({ frontleftdoor: 1, frontleftdoorwindow: 1 });
  check('5b 门窗都开：两个都为 1', both.doorFL === 1 && both.winFL === 1, JSON.stringify(both));
  const rear = F.readBody({ rearleftdoorwindow: 1, rearleftdoor: 0, rearrightdoorwindow: 0, rearrightdoor: 1 });
  check('5b 后排一体字段：左后窗开、右后门开', rear.winBL === 1 && rear.doorBL === 0 && rear.winBR === 0 && rear.doorBR === 1, JSON.stringify(rear));
  const sun = F.readBody({ sunroof: 1, luggagedoor: 1 });
  check('5b 天窗/后备箱精确匹配', sun.sunroof === 1 && sun.trunk === 1, JSON.stringify(sun));
  check('5b 后备箱 trunk=0 时为关', F.readBody({ trunk: 0 }).trunk === 0);
  const nested = F.readBody({ 'car.frontleftdoorwindow': 1, 'car.frontleftdoor': 0 });
  check('5b 嵌套扁平 key（car. 前缀）同样精确匹配', nested.winFL === 1 && nested.doorFL === 0, JSON.stringify(nested));
  // 2.1.8：getField(flat, names, skipWin=true) 即旧 bodyVal 的门防护——含 window 的 key 跳过
  check('5b getField skipWin：window 前缀的门 key 被跳过', F.getField({ 'window.frontleftdoor': 1 }, ['frontleftdoor'], true) === undefined);
  check('5b getField 无 skipWin 时同一 key 正常命中', F.getField({ 'window.frontleftdoor': 1 }, ['frontleftdoor']) === 1);
  // 2.1.8：readBody 缺失返回 null（未获取），不再与 0（已关）混成一个值
  check('5b readBody 缺失字段返回 null 而不是 0', F.readBody({}).doorFL === null && F.readBody({}).winFL === null && F.readBody({}).sunroof === null);

  // 首页布局存取
  const dflt = F.loadHomeLayout();
  check('布局 默认全可见、默认顺序', dflt.actions.join(',') === 'unlock,start,lock,slit,sunroof,air' &&
    dflt.minis.join(',') === 'tire,oil,temp' && dflt.duos.join(',') === 'loc,trip', JSON.stringify(dflt));
  const hidden = { v: 1, actions: ['unlock', 'start', 'slit', 'sunroof', 'air'], minis: ['tire', 'temp'], duos: ['loc', 'trip'],
    hidden: { actions: ['lock'], minis: ['oil'], duos: [] } };
  F.saveHomeLayout(hidden);
  const loaded = F.loadHomeLayout();
  check('布局 删除后持久化：删掉的不复活', loaded.actions.indexOf('lock') === -1 && loaded.minis.indexOf('oil') === -1 &&
    loaded.hidden.actions.indexOf('lock') !== -1, JSON.stringify(loaded));
  const added = JSON.parse(JSON.stringify(loaded));
  added.hidden.actions = [];
  added.actions.push('lock');
  F.saveHomeLayout(added);
  check('布局 加回后出现在末尾', F.loadHomeLayout().actions.join(',') === 'unlock,start,slit,sunroof,air,lock');
  const moved = { v: 1, actions: ['unlock', 'start', 'lock', 'slit', 'sunroof', 'air'], minis: ['oil', 'tire', 'temp'], duos: ['trip', 'loc'],
    hidden: { actions: [], minis: [], duos: [] } };
  F.saveHomeLayout(moved);
  const loaded2 = F.loadHomeLayout();
  check('布局 排序持久化', loaded2.minis.join(',') === 'oil,tire,temp' && loaded2.duos.join(',') === 'trip,loc');
  F.saveHomeLayout({ v: 1, actions: ['unlock', 'nope', 'unlock', 'lock'], minis: [], duos: [], hidden: { actions: [], minis: [], duos: [] } });
  const cleaned = F.loadHomeLayout();
  check('布局 非法 id 丢弃、重复去重、缺的补回末尾',
    cleaned.actions.join(',') === 'unlock,lock,start,slit,sunroof,air', JSON.stringify(cleaned.actions));
  // 热修：脏数据——同一项又在可见又在隐藏时以隐藏为准、不复活
  F.saveHomeLayout({ v: 1, actions: ['unlock', 'start', 'lock', 'slit', 'sunroof', 'air'], minis: ['tire', 'oil', 'temp'], duos: ['loc', 'trip'],
    hidden: { actions: ['lock'], minis: [], duos: [] } });
  const deghost = F.loadHomeLayout();
  check('布局 脏数据：可见与隐藏重叠时以隐藏为准、不复活',
    deghost.actions.indexOf('lock') === -1 && deghost.hidden.actions.indexOf('lock') !== -1, JSON.stringify(deghost));

  // 热修：油量条灰色（静态检查 styles.css）
  const CSS_SRC = fs.readFileSync(path.join(APP, 'public', 'styles.css'), 'utf8');
  const barRule = (CSS_SRC.match(/\.nb-bar i \{[^}]*\}/) || [''])[0];
  check('油量条 填充用中性灰变量 --fuel（深色 #8e8e93 / 浅色 #6e6e73）',
    /--fuel: #8e8e93/.test(CSS_SRC) && /--fuel: #6e6e73/.test(CSS_SRC) && barRule.indexOf('var(--fuel)') !== -1, barRule);
  check('油量条 填充不再用蓝色（无 accent-2、无蓝光晕）',
    barRule.indexOf('accent-2') === -1 && barRule.indexOf('91, 139, 255') === -1, barRule);

  // 3D 开关读写
  check('3D 开关 默认开', F.show3dEnabled() === true);
  store.setItem('changan_show3d', '0');
  check("3D 开关 '0' 为关", F.show3dEnabled() === false);
  store.setItem('changan_show3d', '1');
  check("3D 开关 '1' 为开", F.show3dEnabled() === true);
}

/* ---------- B：jsdom 真实启动 ---------- */
function makeFetch(env) {
  return async function fetch(url, opts = {}) {
    const u = String(url);
    const body = opts.body ? JSON.parse(opts.body) : null;
    env.calls.push({ url: u, body });
    if (u.indexOf('/Api') !== -1) {
      const b = body || {};
      return { ok: true, status: 200, json: async () => ({ Time: 0, Status: b.Status || 0, Msg: 'ok', Data: {} }) };
    }
    if (u.indexOf('/admin/api/app-login') !== -1) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (u.indexOf('/admin/api/splash') !== -1) {
      return { ok: true, status: 200, json: async () => env.splash };
    }
    if (u.indexOf('/admin/api/') !== -1 && u.indexOf('/api/changan') === -1) {
      return { ok: true, status: 200, json: async () => ({}) };
    }
    if (u.indexOf('/api/changan') !== -1) {
      const a = (body || {}).action;
      if (a === 'cars') return { ok: true, status: 200, json: async () => ({ ok: true, cars: [{ carId: 'c1', carName: '逸动', seriesCode: 'C236', seriesName: '', plateNo: '京A12345', vin: 'VIN1' }] }) };
      if (a === 'status') return { ok: true, status: 200, json: async () => ({ ok: true, data: { remainingfuel: 60, fuelleftover: 30, remainedoilmile: 400, fuelconsumption100km: 7.5, lftyrepressure: 240, rftyrepressure: 242, lrtyrepressure: 238, rrtyrepressure: 241, environmentaltemp: 12, totalmileage: 12345, enginestatus: 0 } }) };
      if (a === 'location') return { ok: true, status: 200, json: async () => ({ ok: true, data: { address: '测试地址', longitude: 116.4, latitude: 39.9, speed: 0, updatetime: '2026-12-07 10:00:00' } }) };
      if (a === 'trips') return { ok: true, status: 200, json: async () => ({ ok: true, trips: [] }) };
      if (a === 'history') return { ok: true, status: 200, json: async () => ({ ok: true, list: [] }) };
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    throw new Error('unexpected fetch: ' + u);
  };
}

async function boot(preset, splashCfg) {
  const env = { calls: [], model: [], visible: [], opened: [], splash: splashCfg || { enabled: true, duration: 3, ad: null } };
  const dom = new JSDOM(HTML_SRC, { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom;
  if (typeof window.AbortSignal.timeout !== 'function') {
    window.AbortSignal.timeout = (ms) => { const c = new window.AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };
  }
  window.fetch = makeFetch(env);
  window.open = (u) => { env.opened.push(u); return null; };
  window.Changan3D = {
    setModel: (k) => { env.model.push(k); },
    setCarState: () => {},
    setVisible: (on) => { env.visible.push(on); },
    reset: () => {},
  };
  const ls = window.localStorage;
  ls.setItem('changan_token', 'CT-TEST');
  ls.setItem('changan_refresh', 'CR-TEST');
  ls.setItem('changan_phone', '13800000000');
  Object.entries(preset || {}).forEach(([k, v]) => ls.setItem(k, v));
  window.eval(APP_SRC);
  const t0 = Date.now();
  while (Date.now() - t0 < 5000) {
    if (!window.document.getElementById('app').classList.contains('hidden')) break;
    await sleep(100);
  }
  await sleep(300);
  return {
    env, dom, window, document: window.document, ls,
    visible: (id) => { const el = window.document.getElementById(id); return !!el && !el.classList.contains('hidden'); },
    text: (id) => { const el = window.document.getElementById(id); return el ? el.textContent : null; },
    close: () => dom.window.close(),
  };
}

async function partB() {
  console.log('== B jsdom 启动：上报 / 3D 开关 / 编辑 / 设置页 ==');
  // 上报契约 + 默认布局
  {
    const t = await boot({});
    check('上报 进首页', t.visible('app'));
    const reps = t.env.calls.filter((c) => c.url.indexOf('/admin/api/app-login') !== -1);
    check('上报 只报一次', reps.length === 1, 'calls=' + reps.length);
    const b = reps[0] && reps[0].body;
    check('上报 体正确（phone/carId/deviceId/appVersion）',
      !!b && b.phone === '13800000000' && b.carId === 'c1' && typeof b.deviceId === 'string' && b.deviceId.length > 0 && b.appVersion === '2.2.0',
      JSON.stringify(b));
    const leaked = t.env.calls.filter((c) => c.url.indexOf('app-login') === -1 &&
      (c.url.indexOf('13800000000') !== -1 || JSON.stringify(c.body || {}).indexOf('13800000000') !== -1));
    check('上报 手机号只出现在上报接口，不进其他请求', leaked.length === 0, 'leaked=' + leaked.length);
    check('布局 默认顺序：解锁在操作卡第一排第一位',
      t.document.querySelector('#nbCard .nb-row').firstElementChild.id === 'unlockBtn');
    check('布局 默认小卡顺序 胎压/油耗/温度',
      Array.from(t.document.querySelector('.nb-mini').children).map((e) => e.id).join(',') === 'statTire,statOil,statTemp');
    check('编辑按钮在顶栏刷新按钮旁', !!t.document.querySelector('#nbTop #editHomeBtn') && !!t.document.querySelector('#nbTop #refreshBtn'));
    check('设置入口在我的页', !!t.document.getElementById('settingsRow'));
    t.close();
  }
  // 3D 开关：关着启动隐藏舞台，再打开恢复
  {
    const t = await boot({ changan_show3d: '0' });
    check('3D 关着启动：舞台隐藏', !t.visible('stage'));
    check('3D 关着启动：viewer 收到 setVisible(false)', t.env.visible.indexOf(false) !== -1, JSON.stringify(t.env.visible));
    t.document.getElementById('settingsRow').click();
    await sleep(200);
    check('3D 设置页开关显示“关”', t.text('show3dBtn') === '关');
    t.document.getElementById('show3dBtn').click();
    await sleep(200);
    check('3D 点开后舞台恢复显示', t.visible('stage'));
    check('3D 点开后开关显示“开”', t.text('show3dBtn') === '开');
    check('3D 点开后 viewer 收到 setVisible(true)', t.env.visible.indexOf(true) !== -1);
    t.document.getElementById('settingsBackBtn').click();
    await sleep(200);
    check('设置页返回我的', !t.document.querySelector('[data-pane="settings"]').classList.contains('hidden') === false &&
      !t.document.querySelector('[data-pane="mine"]').classList.contains('hidden'));
    t.close();
  }
  // 编辑模式：删除 / 上移 / 加回 / 恢复默认
  {
    const t = await boot({});
    t.document.getElementById('editHomeBtn').click();
    await sleep(200);
    check('编辑模式：出现删除/上下移控件', t.document.querySelectorAll('.ed-ctl').length >= 10,
      'ed-ctl=' + t.document.querySelectorAll('.ed-ctl').length);
    const tireCtl = t.document.getElementById('statTire').querySelector('.ed-ctl');
    tireCtl.querySelector('.ed-btn').click(); // × 删除胎压
    await sleep(200);
    check('编辑 删除胎压后小卡隐藏', t.document.getElementById('statTire').style.display === 'none');
    const saved = JSON.parse(t.ls.getItem('changan_home_layout') || '{}');
    check('编辑 删除后布局已存 localStorage', (saved.hidden || {}).minis && saved.hidden.minis.indexOf('tire') !== -1, JSON.stringify(saved));
    check('编辑 添加栏出现被删的胎压', !t.document.getElementById('addBar').classList.contains('hidden') &&
      t.document.getElementById('addList').textContent.indexOf('胎压') !== -1);
    const oilCtl = t.document.getElementById('statOil').querySelector('.ed-ctl');
    oilCtl.querySelectorAll('.ed-btn')[1].click(); // ↑ 上移油耗
    await sleep(200);
    check('编辑 上移油耗后顺序变为 油耗/温度',
      Array.from(t.document.querySelector('.nb-mini').children).filter((e) => e.style.display !== 'none').map((e) => e.id).join(',') === 'statOil,statTemp',
      Array.from(t.document.querySelector('.nb-mini').children).map((e) => e.id).join(','));
    t.document.querySelector('#addList .add-item').click(); // 加回胎压
    await sleep(200);
    check('编辑 加回胎压后小卡恢复显示', t.document.getElementById('statTire').style.display !== 'none');
    t.document.getElementById('settingsRow').click();
    await sleep(200);
    check('编辑 设置页可见', !t.document.querySelector('[data-pane="settings"]').classList.contains('hidden'));
    t.document.getElementById('resetLayoutBtn').click();
    await sleep(200);
    check('恢复默认：布局 key 已清', t.ls.getItem('changan_home_layout') === null);
    check('恢复默认：小卡回到 胎压/油耗/温度',
      Array.from(t.document.querySelector('.nb-mini').children).map((e) => e.id).join(',') === 'statTire,statOil,statTemp');
    t.close();
  }
  // 热修：我的页车辆在设置上面（启动页是第二批，HAS_SPLASH 为假时跳过）
  {
    const t = await boot({});
    const hds = Array.from(t.document.querySelectorAll('[data-pane="mine"] .set-hd')).map((e) => e.textContent);
    check('我的页 车辆在设置上面', hds.indexOf('车辆') !== -1 && hds.indexOf('车辆') < hds.indexOf('设置'), hds.join(','));
    if (HAS_SPLASH) {
      check('启动页 启动时显示', !t.document.getElementById('splash').classList.contains('hidden'));
      check('启动页 跳过按钮显示倒计时 3 s', t.text('splashSkip') === '跳过 3 s', t.text('splashSkip'));
      check('启动页 默认无广告时广告位隐藏', t.document.getElementById('splashAd').classList.contains('hidden'));
      check('启动页 显示长安远程与副标题', t.document.querySelector('.sp-name').textContent === '长安远程' &&
        t.document.querySelector('.sp-sub').textContent === '免费远程控车');
      t.document.getElementById('splash').click(); // 点任意处跳过
      await sleep(100);
      check('启动页 点任意处跳过', t.document.getElementById('splash').classList.contains('hidden'));
    }
    t.close();
  }
  if (HAS_SPLASH) {
    const t = await boot({});
    t.document.getElementById('splashSkip').click();
    await sleep(100);
    check('启动页 点跳过按钮进首页', t.document.getElementById('splash').classList.contains('hidden'));
    t.close();
  }
  if (HAS_SPLASH) {
    const t = await boot({});
    await sleep(3800);
    check('启动页 倒计时到自动进首页', t.document.getElementById('splash').classList.contains('hidden'));
    t.close();
  }
  if (HAS_SPLASH) {
    const t = await boot({ 'changan_splash_cfg': JSON.stringify({ enabled: false, duration: 3, ad: null }) }, { enabled: false, duration: 3, ad: null });
    await sleep(500);
    check('启动页 后台关掉后不显示', t.document.getElementById('splash').classList.contains('hidden'));
    t.close();
  }
  if (HAS_SPLASH) {
    const t = await boot({ 'changan_splash_cfg': JSON.stringify({ enabled: true, duration: 5, ad: null }) }, { enabled: true, duration: 5, ad: null });
    check('启动页 后台配 5 秒：跳过显示 5 s', t.text('splashSkip') === '跳过 5 s', t.text('splashSkip'));
    t.close();
  }
  if (HAS_SPLASH) {
    // 用户思路：本次用存的 3 秒进，后台拉到 5 秒存下来，下次用 5 秒
    const t = await boot({ 'changan_splash_cfg': JSON.stringify({ enabled: true, duration: 3, ad: null }) }, { enabled: true, duration: 5, ad: null });
    check('启动页 本次用存的时长进', t.text('splashSkip') === '跳过 3 s', t.text('splashSkip'));
    const saved = JSON.parse(t.ls.getItem('changan_splash_cfg') || '{}');
    check('启动页 后台拉到的新时长存下来', saved.duration === 5, JSON.stringify(saved));
    t.close();
  }
  if (HAS_SPLASH) {
    const t = await boot({ 'changan_splash_cfg': JSON.stringify({ enabled: true, duration: 5, ad: { image: 'https://wwd.yxmama.com/ads/a.jpg', link: 'https://example.com/x' } }) }, { enabled: true, duration: 5, ad: { image: 'https://wwd.yxmama.com/ads/a.jpg', link: 'https://example.com/x' } });
    check('启动页 有启用广告时广告位显示', !t.document.getElementById('splashAd').classList.contains('hidden'));
    check('启动页 广告图地址正确', t.document.getElementById('splashAdImg').getAttribute('src') === 'https://wwd.yxmama.com/ads/a.jpg');
    t.document.getElementById('splashAdImg').click();
    await sleep(100);
    check('启动页 点广告跳链接', t.env.opened.indexOf('https://example.com/x') !== -1, JSON.stringify(t.env.opened));
    check('启动页 点广告不跳过启动页', !t.document.getElementById('splash').classList.contains('hidden'));
    t.close();
  }
  // 热修：删除动作回归（1.0.8 动作只重排不隐藏的 bug）
  {
    const t = await boot({});
    t.document.getElementById('editHomeBtn').click();
    await sleep(200);
    // 先删第二排三个（不碰第一排）：分割线应消失
    for (const id of ['slitBtn', 'sunroofBtn', 'airPageBtn']) {
      t.document.getElementById(id).querySelector('.ed-ctl .ed-btn').click();
      await sleep(150);
    }
    check('删除 先删第二排：分割线隐藏',
      t.document.querySelector('#nbCard .nb-div').style.display === 'none');
    check('删除 先删第二排：三个按钮都隐藏',
      ['slitBtn', 'sunroofBtn', 'airPageBtn'].every((id) => t.document.getElementById(id).style.display === 'none'));
    // 再删锁车
    t.document.getElementById('lockBtn').querySelector('.ed-ctl .ed-btn').click();
    await sleep(200);
    check('删除 锁车按钮立即隐藏', t.document.getElementById('lockBtn').style.display === 'none');
    const saved = JSON.parse(t.ls.getItem('changan_home_layout') || '{}');
    check('删除 锁车已记入 hidden', (saved.hidden || {}).actions && saved.hidden.actions.indexOf('lock') !== -1);
    check('删除 添加栏出现锁车', t.document.getElementById('addList').textContent.indexOf('锁车') !== -1);
    const savedLayout = t.ls.getItem('changan_home_layout'); // 此时可见只剩 解锁/滑动启动，用于重载对照
    // 删光全部动作：整张大卡隐藏
    for (const id of ['unlockBtn', 'slideStart']) {
      const c = t.document.getElementById(id).querySelector('.ed-ctl');
      if (c) { c.querySelector('.ed-btn').click(); await sleep(150); }
    }
    check('删除 删光动作后大卡隐藏', t.document.getElementById('nbCard').style.display === 'none');
    // 加回一个
    t.document.querySelector('#addList .add-item').click();
    await sleep(200);
    check('删除 加回后大卡恢复显示', t.document.getElementById('nbCard').style.display !== 'none');
    t.close();
    // 重载：已删的仍隐藏
    const t2 = await boot({ changan_home_layout: savedLayout });
    check('删除 重载后锁车仍隐藏', t2.document.getElementById('lockBtn').style.display === 'none');
    check('删除 重载后解锁仍显示', t2.document.getElementById('unlockBtn').style.display !== 'none');
    t2.close();
  }
  // 热修：油量入场动画 + % ⇄ L 切换过渡
  {
    const t = await boot({});
    await sleep(800); // 等启动时的入场动画播完
    check('油量 入场动画播完：条到 60%、数字 60',
      t.document.getElementById('sFuelBar').style.width === '60%' && t.text('sFuel') === '60',
      'bar=' + t.document.getElementById('sFuelBar').style.width + ' num=' + t.text('sFuel'));
    // 切到别的页再回首页，重新播入场动画
    t.document.querySelector('#tabbar button[data-tab="mine"]').click();
    await sleep(200);
    t.document.querySelector('#tabbar button[data-tab="status"]').click();
    await sleep(300);
    const mid = parseFloat(t.text('sFuel'));
    check('油量 再进首页：数字从 0 往上数（中途值在 0~60 之间）', !isNaN(mid) && mid > 0 && mid < 60, 'mid=' + t.text('sFuel'));
    await sleep(700);
    check('油量 再进首页：动画结束回到 60', t.text('sFuel') === '60' &&
      t.document.getElementById('sFuelBar').style.width === '60%');
    // % ⇄ L 切换顺滑过渡
    t.document.getElementById('fuelNumBtn').click();
    await sleep(250);
    const mid2 = parseFloat(t.text('sFuel'));
    check('油量 切换 %→L：数字顺滑过渡（中途值在 30~60 之间）', !isNaN(mid2) && mid2 > 30 && mid2 < 60, 'mid=' + t.text('sFuel'));
    await sleep(700);
    check('油量 切换 %→L：结束为 30 L', t.text('sFuel') === '30' && t.text('sFuelUnit') === 'L',
      'num=' + t.text('sFuel') + ' unit=' + t.text('sFuelUnit'));
    t.document.getElementById('fuelNumBtn').click();
    await sleep(800);
    check('油量 切换 L→%：回到 60 %', t.text('sFuel') === '60' && t.text('sFuelUnit') === '%');
    t.close();
  }
}

async function main() {
  partA();
  await partB();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n总计：${results.length - failed.length}/${results.length} 通过`);
  if (failed.length) failed.forEach((r) => console.log(`  失败：${r.name}`));
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
