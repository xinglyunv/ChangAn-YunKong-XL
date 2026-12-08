/* 飞鸟快验 + 管理后台真实联调：跑真实 public/app.js，对真实部署的服务器测，不用 mock。
   飞鸟 /Api 与管理后台 /admin/api 全部走真服务器；只有长安 /api/changan 用本地桩
   （只为让 App 走到首页，长安不在本次联调范围）。
   用法：node tests/feiniao-live.cjs [--offline]
     飞鸟走 https://wws.yxmama.com/Api，管理后台走 https://wwa.yxmama.com/admin/api
     --offline：全部 fetch 抛错，验断网 fail-open（不断网时不加）
   盐不进本文件：App 发的 Api 值就是 shipped 表里的，服务端验；本文件只用表做反查日志。
   账号 test0001（密码 test0001）是飞鸟种子演示账号；测试卡号只在服务端 DB，无从得知，
   UseKa 只能验到业务层（Api 哈希被接受，报“卡号不存在”），成功兑换测不了。
   运行：node tests/feiniao-live.cjs（需 tests/node_modules/jsdom） */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const vm = require('vm');

const APP = path.join(__dirname, '..');
const FEINIAO_BASE = 'https://wws.yxmama.com';
const ADMIN_BASE = 'https://wwa.yxmama.com';
let offline = process.argv.includes('--offline');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 从 shipped app.js 反查 Api 哈希 → 方法名（只用于日志不断言盐） */
const appSrcAll = fs.readFileSync(path.join(APP, 'public/app.js'), 'utf8');
const apiTable = {};
const mApi = appSrcAll.match(/var FN_API\s*=\s*\{([^}]*)\};/);
if (mApi) mApi[1].split(',').forEach((kv) => { const m2 = kv.match(/\s*(\w+):\s*'([0-9a-f]{32})'/); if (m2) apiTable[m2[2]] = m2[1]; });
const apiName = (hash) => apiTable[hash] || ('?' + String(hash).slice(0, 8));

const calls = { feiniao: [], admin: [], changan: [] };

async function realJson(url, opts) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(15000) });
  return r.json();
}

async function routingFetch(url, opts = {}) {
  const u = String(url);
  if (offline) throw new Error('network down');
  if (u.startsWith(FEINIAO_BASE + '/Api')) {
    const j = await realJson(u, opts);
    let name = '?';
    try { name = apiName(JSON.parse(opts.body || '{}').Api); } catch (e) {}
    calls.feiniao.push(name + ':' + j.Status);
    return { ok: true, status: 200, json: async () => j };
  }
  if (u.startsWith(ADMIN_BASE + '/admin/api/')) {
    const p = u.slice((ADMIN_BASE + '/admin/api/').length);
    const j = await realJson(u, opts);
    calls.admin.push(p);
    return { ok: true, status: 200, json: async () => j };
  }
  if (u.includes('/api/changan')) {
    let body = {};
    try { body = JSON.parse(opts.body || '{}'); } catch (e) {}
    calls.changan.push(body.action);
    const ok = (d) => ({ ok: true, ...d });
    let data;
    switch (body.action) {
      case 'cars': data = ok({ cars: [{ carId: 'c1', carName: '逸动', seriesCode: 'C236', plateNo: '京A12345', vin: 'VIN1234567890' }] }); break;
      case 'status': data = ok({ data: { remainingfuel: 60, fuelleftover: 30, remainedoilmile: 400, fuelconsumption100km: 7.5, lftyrepressure: 240, rftyrepressure: 242, lrtyrepressure: 238, rrtyrepressure: 241, environmentaltemp: 12, totalmileage: 12345, enginestatus: 0 } }); break;
      case 'location': data = ok({ data: { address: '测试地址', longitude: 116.4, latitude: 39.9, speed: 0, updatetime: '2026-12-07 10:00:00' } }); break;
      case 'trips': data = ok({ trips: [] }); break;
      case 'history': data = ok({ list: [] }); break;
      case 'refresh': data = ok({ token: 'CT-NEW', refreshToken: 'CR-NEW' }); break;
      default: data = ok({});
    }
    return { ok: true, status: 200, json: async () => data };
  }
  throw new Error('unexpected fetch: ' + u);
}

async function boot() {
  const html = fs.readFileSync(path.join(APP, 'public/index.html'), 'utf8');
  const dom = new JSDOM(html, { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom;
  if (typeof window.AbortSignal.timeout !== 'function') {
    window.AbortSignal.timeout = (ms) => { const c = new window.AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };
  }
  window.fetch = routingFetch;
  window.open = () => {};
  const ls = window.localStorage;
  ls.setItem('changan_token', 'CT-TEST');
  ls.setItem('changan_refresh', 'CR-TEST');
  ls.setItem('changan_phone', '13800000000');
  window.eval(fs.readFileSync(path.join(APP, 'public/changan-direct.js'), 'utf8'));
  window.eval(appSrcAll);
  await sleep(50);
  return {
    dom, window, document: window.document, ls, sleep,
    visible: (id) => { const el = window.document.getElementById(id); return !!el && !el.classList.contains('hidden'); },
    text: (id) => { const el = window.document.getElementById(id); return el ? el.textContent : null; },
    close: () => dom.window.close(),
  };
}

async function waitFor(fn, timeout = 20000, step = 200) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { if (fn()) return true; await sleep(step); }
  return fn();
}

const results = [];
function check(group, name, cond, extra) {
  results.push({ group, name, ok: !!cond });
  console.log(`  ${cond ? 'PASS' : 'FAIL'} [${group}] ${name}${extra !== undefined ? ' — ' + extra : ''}`);
}

/* 原文抽取 shipped app.js 的飞鸟段（deviceId 起，至“字段宽容解析”节前）配 stub 跑，直接调 fnCall。
   边界按内容找，不写死行号——app.js 一改行号就变，写死行号切口会切进下一个函数。 */
function loadSegment() {
  const lines = appSrcAll.split('\n');
  const start = lines.findIndex((l) => l.includes('function deviceId()'));
  const end = lines.findIndex((l, i) => i > start && l.includes('字段宽容解析'));
  if (start < 0 || end < 0) throw new Error('飞鸟段抽取失败：找不到边界');
  const seg = lines.slice(start, end).join('\n');
  if (!seg.includes("var FN_APPID = '10001'") || !seg.includes('db1d2c62e5d810dd865ee1aba3db4d02')) {
    throw new Error('飞鸟段抽取失败：没找到 shipped 的 AppId/MD5');
  }
  const store = new Map();
  const L = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const sandbox = {
    L, M: Math, fetch: routingFetch, console, setTimeout, clearTimeout, setInterval, clearInterval,
    Date, JSON, Object, Array, Math, AbortSignal, URL,
    $: () => null, show: () => {}, hide: () => {}, setText: () => {}, toast: () => {},
    showGate: () => {}, enterApp: () => {}, renderGateContact: () => {},
    loadLocation: () => {}, loadTrips: () => {}, showPane: () => {},
    state: { token: 'CT-TEST', contact: '', donateQr: {}, qq: null, letters: [], pop: null },
    VERSION: '1.0.5',
    LS: { device: 'changan_device_id', fntok: 'changan_fntoken', fnka: 'changan_fnka' },
    document: { getElementById: () => null }, window: {}, location: {},
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(seg, sandbox);
  return { api: sandbox, ls: L };
}

async function main() {
  console.log(`== 真实联调：飞鸟 ${FEINIAO_BASE}，管理后台 ${ADMIN_BASE}，offline=${offline} ==`);
  if (offline) {
    const t = await boot();
    await sleep(1500);
    check('off', '断网不出现登录页', !t.visible('loginPage'));
    check('off', '断网不进首页', !t.visible('app'));
    check('off', '断网无卡密页', !t.visible('gatePage'));
    const span = t.document.querySelector('#busyOverlay span');
    check('off', '启动屏=网络不可用，正在重试', span && span.textContent === '网络不可用，正在重试');
    check('off', 'token 保留', t.ls.getItem('changan_token') === 'CT-TEST');
    offline = false;
    await waitFor(() => t.visible('app'), 25000);
    check('off', '网络恢复后自动进首页', t.visible('app'));
    check('off', '恢复后登录页仍隐藏', !t.visible('loginPage'));
    t.close();
  } else {
    const t = await boot();
    await waitFor(() => t.visible('app'), 25000);
    check('boot', '进首页（app 可见）', t.visible('app'));
    check('boot', '登录页隐藏', !t.visible('loginPage'));
    check('boot', '无卡密页（免费模式）', !t.visible('gatePage'));
    check('boot', '车辆已加载', t.text('carName') === '逸动');
    check('boot', '无公告不弹弹窗', !t.visible('thanksModal'));
    check('boot', 'QQ 群入口隐藏（未配置）', !t.visible('qqRow'));
    check('boot', '联系方式未设置（云变量未配）', t.text('gateContactText') === '联系方式未设置');
    check('boot', '无新版本不弹更新提示', !t.visible('updateModal'));
    // 真实网络下 fnInit 还在跑：等 Token 落盘、管理后台 version 取完再断言自启调用
    await waitFor(() => !!t.ls.getItem('changan_fntoken') && calls.admin.includes('version'), 25000);
    // 云变量是 fnVars 串行取 4 个（不 await），真机网络下比 version 慢：等它出现再断言
    await waitFor(() => calls.feiniao.some((c) => c.startsWith('GetAppPublicData:')), 25000);
    await sleep(500);
    check('boot', '飞鸟 Token 已取（32 位大写字母+数字）', /^[A-Z0-9]{32}$/.test(t.ls.getItem('changan_fntoken') || ''));
    check('boot', '自启调过 GetToken', calls.feiniao.some((c) => c.startsWith('GetToken:')));
    check('boot', '自启调过 GetAppPublicData', calls.feiniao.some((c) => c.startsWith('GetAppPublicData:')));
    check('boot', '调过管理后台 config/announcements/version/qq-group', ['config', 'announcements', 'version', 'qq-group'].every((p) => calls.admin.includes(p)), 'admin=' + calls.admin.join(','));
    console.log('  自启飞鸟调用：' + calls.feiniao.join(', '));
    t.close();

    console.log('== 飞鸟 /Api 序列（原文抽取的 fnCall） ==');
    const { api } = loadSegment();
    check('md5', 'shipped md5 实现正确（abc 向量）', api.md5('abc') === '900150983cd24fb0d6963f7d28e17f72');
    let r = await api.fnCall('GetToken');
    check('api', 'GetToken 成功', r.ok, JSON.stringify(r).slice(0, 120));
    r = await api.fnCall('UserLogin', { UserOrKa: 'test0001', PassWord: 'test0001', Key: api.md5(api.deviceId()), Tab: '', AppVer: '1.0.5' });
    check('api', 'UserLogin 账号 test0001 成功', r.ok && r.data && r.data.User === 'test0001', JSON.stringify(r.data || r).slice(0, 160));
    r = await api.fnCall('HeartBeat');
    check('api', 'HeartBeat 已登录 Status=1', r.ok && r.data && r.data.Status === 1, JSON.stringify(r.data || r).slice(0, 120));
    r = await api.fnCall('GetAppUserInfo');
    check('api', 'GetAppUserInfo 取到 test0001', r.ok && r.data && r.data.User === 'test0001', 'VipTime=' + ((r.data || {}).VipTime || ''));
    r = await api.fnCall('GetAppGongGao');
    check('api', 'GetAppGongGao 取到公告', r.ok && r.data && !!r.data.AppGongGao, JSON.stringify(r.data || r).slice(0, 120));
    r = await api.fnCall('GetAppVersion');
    check('api', 'GetAppVersion 成功', r.ok, JSON.stringify(r.data || r).slice(0, 120));
    r = await api.fnCall('GetUserIP');
    check('api', 'GetUserIP 成功', r.ok && r.data && !!r.data.IP, JSON.stringify(r.data || r).slice(0, 120));
    r = await api.fnCall('UseKa', { Ka: 'test0001' });
    check('api', 'UseKa 调通（Api 被接受；test0001 不是卡号，业务报卡号不存在）', !r.ok && r.code === 200 && /卡号不存在/.test(r.msg || ''), 'code=' + r.code + ' msg=' + r.msg);
    // 卡密模式须用全新 Token 测：旧 Token 已是 test0001 的登录态，服务端会报“已登陆”
    r = await api.fnCall('GetToken');
    check('api', '新 Token 已取（供卡密模式测试）', r.ok);
    r = await api.fnCall('UserLogin', { UserOrKa: 'test0001', PassWord: '', Key: api.md5(api.deviceId()), Tab: '', AppVer: '1.0.5' });
    check('api', '卡密模式空密码登录被拒（202 用户名或密码错误，App 会原样提示）', !r.ok && r.code === 202, 'code=' + r.code + ' msg=' + r.msg);
    r = await api.fnCall('LogOut');
    check('api', 'LogOut 成功', r.ok, JSON.stringify(r).slice(0, 120));
    const hbBefore = calls.feiniao.filter((c) => c === 'HeartBeat:109').length;
    r = await api.fnCall('HeartBeat');
    // 登出后心跳先报 109，fnCall 按设计重取 Token 自愈再调一次：最终 ok 且 Status=1（未登录态）
    check('api', '登出后心跳见过 109 且自愈（重取 Token 后 Status=1）', r.ok && r.data && r.data.Status === 1 && calls.feiniao.filter((c) => c === 'HeartBeat:109').length > hbBefore, JSON.stringify(r.data || r).slice(0, 120));
  }

  const groups = {};
  results.forEach((x) => { groups[x.group] = groups[x.group] || { pass: 0, total: 0 }; groups[x.group].total++; if (x.ok) groups[x.group].pass++; });
  console.log('\n== 汇总 ==');
  Object.keys(groups).sort().forEach((g) => console.log(`  ${g}: ${groups[g].pass}/${groups[g].total}`));
  const failed = results.filter((x) => !x.ok);
  console.log(`总计：${results.length - failed.length}/${results.length} 通过`);
  if (failed.length) { console.log('失败项：'); failed.forEach((x) => console.log(`  [${x.group}] ${x.name}`)); }
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
