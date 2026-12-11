/* 飞鸟快验接入沙箱测试：Node vm 跑真实 public/app.js + public/changan-direct.js，
   jsdom 提供 DOM，fetch 全部 mock（飞鸟 /Api、管理后台 /admin/api、长安 /api/changan）。
   不部署、不提交、不打 IPA。运行：node tests/feiniao-harness.cjs（需 tests/node_modules/jsdom）。
   飞鸟 mock 按源码核实的协议实现：Api=MD5(方法名+盐，盐走 FN_SALT 环境变量）、成功 Status 回显请求随机数、
   Token 走 Token 请求头、106/109=Token 失效、210=未登录、203 版本不可用、202 登录失败。 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { JSDOM } = require('jsdom');

const APP = path.join(__dirname, '..');
const FN_BASE = 'https://xinglyun.mooo.com';
const APPID = 'test-app-1';
// 盐走环境变量 FN_SALT（默认测试盐）：跑真实表时传真实盐，盐不落盘、不进仓库。
const SALT = process.env.FN_SALT || 'fn-test-salt';
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const METHODS = ['GetToken', 'UserLogin', 'HeartBeat', 'UseKa', 'GetAppPublicData', 'GetPublicData', 'GetAppUserInfo', 'IsLogin', 'LogOut'];
const randUp = (n) => Array.from({ length: n }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[Math.floor(Math.random() * 26)]).join('');
const randStr = (n) => Array.from({ length: n }, () => 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 62)]).join('');

/* ---------- mock 服务端状态（跨 boot 共享，模拟真实服务端） ---------- */
function createServer() {
  return {
    tokens: new Map(), // token -> {user:{name,vipTime,key}|null, status:1|2}
    cards: {
      'TEST-CARD-001': { name: 'TEST-CARD-001', frozen: false, used: false },
      'FROZEN-CARD': { name: 'FROZEN-CARD', frozen: true, used: false },
      'USED-CARD': { name: 'USED-CARD', frozen: false, used: true },
    },
    vars: {
      donate_qrcode_wechat: 'https://example.com/wx.png',
      donate_qrcode_alipay: 'https://example.com/ali.png',
      donate_enabled: 'true',
      contact_info: '微信：test123',
    },
    vipVars: new Set(),
    appVers: ['1.0.2', '1.0.3', '1.0.4', '1.0.5', '1.0.6', '1.0.7', '1.0.8'],
  };
}

/* ---------- mock 飞鸟 /Api ---------- */
function feiniao(env, url, opts) {
  const now = Math.floor(Date.now() / 1000);
  const ok = (st, data) => ({ Time: now, Status: st, Msg: 'ok', ...(data !== undefined && data !== null ? { Data: data } : {}) });
  const fail = (code, msg) => ({ Time: now, Status: code, Msg: msg });
  const q = new URL(url);
  if (q.searchParams.get('AppId') !== APPID) return fail(101, 'AppId错误');
  let body;
  try { body = JSON.parse(opts.body || '{}'); } catch (e) { return fail(102, '参数错误'); }
  if (!body.Time || Math.abs(now - body.Time) > 600) return fail(104, '封包超时');
  if (!body.Status || body.Status < 10000) return fail(105, '状态码错误');
  const method = METHODS.find((m) => md5(m + SALT) === body.Api);
  if (!method) return fail(103, 'API名称加密错误');
  env.calls.feiniao.push(method); // 能进表即 Api MD5 校验通过
  const tok = (opts.headers && opts.headers.Token) || '';
  const t = tok ? env.server.tokens.get(tok) : null;
  if (method === 'GetToken') {
    const token = randUp(32);
    env.server.tokens.set(token, { user: null, status: 1 });
    return ok(body.Status, { Token: token, CryptoKeyAes: randStr(24), IP: '1.2.3.4' });
  }
  if (method === 'GetPublicData') {
    const v = env.server.vars[body.Name];
    if (v === undefined) return fail(200, '变量不存在');
    return ok(body.Status, { [body.Name]: v, QueueCount: 0 });
  }
  if (tok) {
    if (!t) return fail(106, 'Token无效');
    if (t.status !== 1) return fail(109, 'Token已注销');
  }
  switch (method) {
    case 'UserLogin': {
      if (!t) return fail(106, 'Token无效'); // 登录须先 GetToken
      if (!env.server.appVers.includes(body.AppVer)) return fail(203, '当前版本不可用,请更新最新版本');
      if (t.user) return fail(200, '已登陆,无需重复登陆');
      if (String(body.Key || '').length > 191) return fail(200, '绑定信息长度不能超过191');
      const ka = env.server.cards[body.UserOrKa];
      if (!ka) return fail(202, '卡号不存在');
      if (ka.frozen) return fail(202, '卡号已冻结');
      t.user = { name: ka.name, vipTime: now + 30 * 86400, key: body.Key };
      return ok(body.Status, { User: ka.name, VipTime: t.user.vipTime, Key: body.Key, OutUser: 0, UserClassMark: 0, UserClassName: '未分类', VipNumber: 0, LoginTime: now, LoginIp: '1.2.3.4', RegisterTime: now, NewAppUser: true, AgentUid: 0 });
    }
    case 'HeartBeat': {
      if (env.hb106once) { env.hb106once = false; return fail(106, 'Token无效'); }
      if (!t || !t.user) return ok(body.Status, { Status: 1 });
      return ok(body.Status, { Status: t.user.vipTime > now ? 1 : 3 });
    }
    case 'GetAppPublicData': {
      const v = env.server.vars[body.Name];
      if (v === undefined) return fail(200, '变量不存在,请到后台应用编辑,添加专属变量');
      if (env.server.vipVars.has(body.Name) && (!t || !t.user)) return fail(210, '未登录,请先操作登录');
      return ok(body.Status, { [body.Name]: v });
    }
    case 'GetAppUserInfo': {
      if (!t || !t.user) return fail(210, '未登录,请先操作登录');
      return ok(body.Status, { Id: 1, Uid: 1, User: t.user.name, Key: t.user.key, VipTime: t.user.vipTime, VipNumber: 0, Status: 1, MaxOnline: 1, AgentUid: 0, LoginTime: now, LoginIp: '1.2.3.4', RegisterTime: now, UserClassId: 0, UserClassName: '未分类', UserClassMark: 0, UserClassWeight: 0 });
    }
    case 'IsLogin':
      return (t && t.user) ? ok(body.Status) : fail(210, '未登录,请先操作登录');
    case 'LogOut':
      if (t) { t.status = 2; t.user = null; }
      return ok(body.Status);
    case 'UseKa': {
      const ka = env.server.cards[body.Ka];
      if (!ka) return fail(200, '卡号不存在');
      if (ka.used) return fail(200, '卡号已被使用');
      ka.used = true;
      return ok(body.Status, { InviteUser: !!body.InviteUser });
    }
    default:
      return fail(103, method + ',API不存在');
  }
}

/* ---------- mock 管理后台 ---------- */
function adminApi(env, url) {
  const p = url.slice((FN_BASE + '/admin/api/').length);
  env.calls.admin.push(p);
  if (p === 'config') return { login_mode: env.loginMode, heartbeat_interval: env.heartbeat, app_id: APPID, announcements_enabled: env.annEnabled !== false };
  if (p === 'announcements') return { announcements: env.announcements };
  if (p === 'version') return { latest_version: env.version, minimum_version: '1.0.0', download_url: 'https://example.com/app.ipa', notes: '', force_update: false };
  if (p === 'thanks') return env.thanks === undefined ? { code: '<b>感谢 A</b><p>感谢 B</p>' } : env.thanks;
  if (p === 'qq-group') return env.qq === undefined ? { group_number: '123456789', join_url: 'https://qm.qq.com/test-join', label: 'QQ交流群' } : env.qq;
  if (p === 'donate-list') return { list: env.donations ?? [{ name: 'A', amount: '6', time: '2026-12-07 10:00' }, { name: 'B', amount: '18', time: '2026-12-07 09:00' }] };
  throw new Error('unknown admin api ' + p);
}

/* ---------- mock 长安 /api/changan ---------- */
function changanApi(env, opts) {
  let body = {};
  try { body = JSON.parse(opts.body || '{}'); } catch (e) {}
  env.calls.changan.push(body.action);
  if (env.changan === 'down') throw new Error('network down');
  switch (body.action) {
    case 'cars':
      if (env.changan === 'relogin') return { ok: false, message: '请重新登录' };
      return { ok: true, cars: [{ carId: 'c1', carName: '逸动', seriesCode: env.carSeriesCode === undefined ? 'C236' : env.carSeriesCode, seriesName: env.carSeriesName || '', plateNo: '京A12345', vin: 'VIN1234567890' }] };
    case 'status':
      if (env.statusFail) return { ok: false, message: '车况读取失败' };
      return { ok: true, data: env.statusData || { remainingfuel: 60, fuelleftover: 30, remainedoilmile: 400, fuelconsumption100km: 7.5, lftyrepressure: 240, rftyrepressure: 242, lrtyrepressure: 238, rrtyrepressure: 241, environmentaltemp: 12, totalmileage: 12345, enginestatus: 0 } };
    case 'location':
      return { ok: true, data: { address: '测试地址', longitude: 116.4, latitude: 39.9, speed: 0, updatetime: '2026-12-07 10:00:00' } };
    case 'trips': return { ok: true, trips: [] };
    case 'history': return { ok: true, list: [] };
    case 'refresh': return { ok: true, token: 'CT-NEW', refreshToken: 'CR-NEW' };
    default: return { ok: true };
  }
}

function makeFetch(env) {
  return async function fetch(url, opts = {}) {
    env.calls.fetch.push(String(url));
    if (env.netDown) throw new Error('network down');
    const u = String(url);
    const data = u.startsWith(FN_BASE + '/Api') ? feiniao(env, u, opts)
      : u.startsWith(FN_BASE + '/admin/api/') ? adminApi(env, u)
      : u.includes('/api/changan') ? changanApi(env, opts)
      : (() => { throw new Error('unexpected fetch: ' + u); })();
    return { ok: true, status: 200, json: async () => data };
  };
}

/* ---------- 启动一次 App ---------- */
async function boot(opts = {}) {
  const env = {
    server: opts.server || createServer(),
    loginMode: opts.loginMode || 'free',
    heartbeat: opts.heartbeat !== undefined ? opts.heartbeat : 30,
    version: opts.version || '1.0.2',
    announcements: opts.announcements !== undefined ? opts.announcements : [{ id: 1, title: '测试公告', content: '公告内容', created_at: '2026-12-07' }],
    annEnabled: opts.annEnabled,
    changan: opts.changan || 'ok',
    netDown: !!opts.netDown,
    hb106once: !!opts.hb106once,
    carSeriesCode: opts.carSeriesCode,
    carSeriesName: opts.carSeriesName,
    statusData: opts.statusData,
    statusFail: !!opts.statusFail,
    thanks: opts.thanks,
    qq: opts.qq,
    opened: null,
    calls: { fetch: [], feiniao: [], admin: [], changan: [], model: [], carState: [] },
  };
  const html = fs.readFileSync(path.join(APP, 'public/index.html'), 'utf8');
  const dom = new JSDOM(html, { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom;
  if (typeof window.AbortSignal.timeout !== 'function') {
    window.AbortSignal.timeout = (ms) => { const c = new window.AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };
  }
  window.fetch = makeFetch(env);
  window.open = (u) => { env.opened = u; };
  // 3D 查看器不在 harness 里跑：桩一个 Changan3D，记录 setModel / setCarState 的调用
  window.Changan3D = {
    setModel: (k) => { env.calls.model.push(k); },
    setCarState: (s) => { env.calls.carState.push(s); },
    reset: () => { env.calls.carState.push({ reset: true }); },
  };
  const ls = window.localStorage;
  if (opts.presetToken !== false) {
    ls.setItem('changan_token', opts.token || 'CT-TEST');
    ls.setItem('changan_refresh', 'CR-TEST');
    ls.setItem('changan_phone', '13800000000');
  }
  if (opts.presetFn) {
    ls.setItem('changan_fntoken', opts.presetFn.tok);
    ls.setItem('changan_fnka', opts.presetFn.ka);
  }
  // 注意：不用 vm.runInContext（jsdom 对象在 vm 上下文里过不了 brand 检查），用 window.eval 跑。
  window.eval(fs.readFileSync(path.join(APP, 'public/changan-direct.js'), 'utf8'));
  const appSrc = fs.readFileSync(path.join(APP, 'public/app.js'), 'utf8')
    .replace(/var FN_APPID\s*=\s*'[^']*';/, `var FN_APPID = '${APPID}';`)
    .replace(/var FN_BASE\s*=\s*'[^']*';/, `var FN_BASE = '${FN_BASE}';`)
    .replace(/var ADMIN_BASE\s*=\s*'[^']*';/, `var ADMIN_BASE = '${FN_BASE}';`);
  if (!appSrc.includes(`FN_APPID = '${APPID}'`)) throw new Error('FN_APPID 注入失败');
  if (!appSrc.includes(`FN_BASE = '${FN_BASE}'`)) throw new Error('FN_BASE 注入失败');
  if (!appSrc.includes(`ADMIN_BASE = '${FN_BASE}'`)) throw new Error('ADMIN_BASE 注入失败');
  window.eval(appSrc);
  await sleep(50);
  return {
    env, dom, window, document: window.document, ls, sleep,
    visible: (id) => { const el = window.document.getElementById(id); return !!el && !el.classList.contains('hidden'); },
    text: (id) => { const el = window.document.getElementById(id); return el ? el.textContent : null; },
    close: () => dom.window.close(),
  };
}

async function waitFor(fn, timeout = 5000, step = 100) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { if (fn()) return true; await sleep(step); }
  return fn();
}

/* ---------- 断言 ---------- */
const results = [];
function check(group, name, cond) {
  results.push({ group, name, ok: !!cond });
  console.log(`  ${cond ? 'PASS' : 'FAIL'} [${group}] ${name}`);
}

async function main() {
  console.log('== ① 免费模式可达 ==');
  {
    const t = await boot({ heartbeat: 1 });
    await waitFor(() => t.visible('app'), 5000);
    check('1-free', '进首页（app 可见）', t.visible('app'));
    check('1-free', '登录页隐藏', !t.visible('loginPage'));
    check('1-free', '无卡密页', !t.visible('gatePage'));
    await waitFor(() => t.visible('thanksModal'), 5000);
    check('1-free', '无类型公告默认走弹窗弹出', t.visible('thanksModal'));
    check('1-free', '弹窗标题/内容正确', t.text('thanksTitle') === '测试公告' && (t.text('thanksText') || '').includes('公告内容'));
    check('1-free', '弹窗无链接时只有“我知道了”', t.visible('thanksClose') && !t.visible('thanksGo') && t.text('thanksClose') === '我知道了');
    check('1-free', '旧公告横幅已去掉', !t.document.getElementById('announceBar'));
    check('1-free', '云变量 contact 取到', t.text('gateContactText') === '微信：test123');
    check('1-free', '捐赠区按云变量显示', t.visible('donateSection'));
    await waitFor(() => (t.text('donateList') || '').includes('A'), 5000);
    check('1-free', '捐赠榜按时间倒序显示', (t.text('donateList') || '').indexOf('A') !== -1 && (t.text('donateList') || '').indexOf('A') < (t.text('donateList') || '').indexOf('B'));
    check('1-free', '无更新提示（最新=当前）', !t.visible('updateModal'));
    check('1-free', '飞鸟 Token 已取（32 位大写）', /^[A-Z]{32}$/.test(t.ls.getItem('changan_fntoken') || ''));
    check('1-free', '调过 GetToken/GetAppPublicData（Api MD5 已验）', t.env.calls.feiniao.includes('GetToken') && t.env.calls.feiniao.includes('GetAppPublicData'));
    check('1-free', '调过管理后台 config/announcements/version/qq-group', ['config', 'announcements', 'version', 'qq-group'].every((p) => t.env.calls.admin.includes(p)));
    check('1-free', '车辆已加载', t.text('carName') === '逸动');
    t.close();
  }

  console.log('== ② 不可达（断网） ==');
  {
    const t = await boot({ netDown: true });
    await sleep(1200);
    check('2-offline', '不出现登录页', !t.visible('loginPage'));
    check('2-offline', '不进首页', !t.visible('app'));
    check('2-offline', '无卡密页', !t.visible('gatePage'));
    const span = t.document.querySelector('#busyOverlay span');
    check('2-offline', '启动屏=网络不可用，正在重试', span && span.textContent === '网络不可用，正在重试');
    check('2-offline', 'toast=网络不可用，正在重试', t.text('toast') === '网络不可用，正在重试');
    check('2-offline', 'token 保留', t.ls.getItem('changan_token') === 'CT-TEST');
    t.env.netDown = false;
    await waitFor(() => t.visible('app'), 9000);
    check('2-offline', '网络恢复后自动进首页', t.visible('app'));
    check('2-offline', '恢复后登录页仍隐藏', !t.visible('loginPage'));
    t.close();
  }

  console.log('== ③ token 真过期（长安） ==');
  {
    const t = await boot({ changan: 'relogin' });
    await waitFor(() => t.visible('loginPage'), 5000);
    check('3-expired', '干净回登录页', t.visible('loginPage'));
    check('3-expired', 'token 已清除', t.ls.getItem('changan_token') === null);
    check('3-expired', 'refresh 已清除', t.ls.getItem('changan_refresh') === null);
    check('3-expired', '不在首页', !t.visible('app'));
    check('3-expired', '无卡密页', !t.visible('gatePage'));
    check('3-expired', '过期提示 toast', (t.text('toast') || '').includes('登录已过期'));
    const n1 = t.env.calls.changan.filter((a) => a === 'cars').length;
    await sleep(6000);
    const n2 = t.env.calls.changan.filter((a) => a === 'cars').length;
    check('3-expired', '无重试死循环（6 秒内 cars 调用不再涨）', n2 === n1);
    t.close();
  }

  console.log('== ④ card_only 模式 ==');
  {
    const server = createServer();
    const t = await boot({ server, loginMode: 'card_only', heartbeat: 30 });
    await waitFor(() => t.visible('gatePage'), 5000);
    check('4-card', '出卡密页', t.visible('gatePage'));
    check('4-card', '不在首页', !t.visible('app'));
    check('4-card', '登录页隐藏', !t.visible('loginPage'));
    const input = t.document.getElementById('gateInput');
    input.value = 'BAD-CARD';
    t.document.getElementById('gateBtn').click();
    await waitFor(() => t.visible('gateErr'), 3000);
    check('4-card', '错卡有真实原因提示', (t.text('gateErr') || '').includes('卡号不存在'));
    check('4-card', '错卡后仍在卡密页', t.visible('gatePage'));
    input.value = 'TEST-CARD-001';
    t.document.getElementById('gateBtn').click();
    await waitFor(() => t.visible('app'), 5000);
    check('4-card', '卡密登录成功进首页', t.visible('app'));
    check('4-card', '卡密页隐藏', !t.visible('gatePage'));
    check('4-card', '卡密已保存', t.ls.getItem('changan_fnka') === 'TEST-CARD-001');
    const savedTok = t.ls.getItem('changan_fntoken');
    t.close();
    // 已存卡密 + 有效 Token：直接进首页，不出卡密页
    const t2 = await boot({ server, loginMode: 'card_only', heartbeat: 30, presetFn: { tok: savedTok, ka: 'TEST-CARD-001' } });
    await waitFor(() => t2.visible('app'), 5000);
    check('4-card', '已存卡密+Token 直接进首页', t2.visible('app'));
    check('4-card', '已存卡密不弹卡密页', !t2.visible('gatePage'));
    t2.close();
  }

  console.log('== ⑤ 心跳与版本 ==');
  {
    const t = await boot({ heartbeat: 1, hb106once: true });
    await waitFor(() => t.visible('app'), 5000);
    await sleep(3500);
    const hb = t.env.calls.feiniao.filter((m) => m === 'HeartBeat').length;
    const gt = t.env.calls.feiniao.filter((m) => m === 'GetToken').length;
    check('5-hb', '心跳持续调用', hb >= 2);
    check('5-hb', '心跳 106 后重取 Token 自愈', gt >= 2 && hb >= 2);
    t.close();
    const t2 = await boot({ version: '1.0.9' });
    await waitFor(() => t2.visible('updateModal'), 5000);
    check('5-ver', '有新版本弹更新提示', t2.visible('updateModal'));
    check('5-ver', '更新文案含新版本号', (t2.text('updateText') || '').includes('1.0.9'));
    check('5-ver', '我的页版本行显示新版本', (t2.text('latestVer') || '').includes('1.0.9'));
    t2.close();
    const t3 = await boot({ version: '1.0.2' });
    await waitFor(() => t3.visible('app'), 5000);
    await sleep(500);
    check('5-ver', '无新版本不弹更新提示', !t3.visible('updateModal'));
    t3.close();
  }

  console.log('== ⑥ 刷新按钮与回前台 ==');
  {
    const t = await boot({ heartbeat: 30 });
    await waitFor(() => t.visible('app'), 5000);
    if (t.visible('thanksModal')) { t.document.getElementById('thanksClose').click(); await sleep(200); }
    check('6-refresh', '刷新按钮在右上顶栏内', !!t.document.querySelector('#nbTop #refreshBtn'));
    const n0 = t.env.calls.changan.length;
    const s0 = t.env.calls.changan.filter((a) => a === 'status').length;
    t.document.getElementById('refreshBtn').click();
    await sleep(800);
    check('6-refresh', '点按重拉车况/定位/行程', t.env.calls.changan.length > n0);
    check('6-refresh', '车况被重拉', t.env.calls.changan.filter((a) => a === 'status').length > s0);
    // 回前台：切后台超 5 分钟回来静默刷车况+定位
    Object.defineProperty(t.document, 'hidden', { value: true, configurable: true });
    t.document.dispatchEvent(new t.window.Event('visibilitychange'));
    await sleep(200);
    const n1 = t.env.calls.changan.length;
    await sleep(200);
    check('6-refresh', '刚切后台回来不立即刷', t.env.calls.changan.length === n1);
    const realWinNow = t.window.Date.now.bind(t.window.Date);
    t.window.Date.now = () => realWinNow() + 6 * 60 * 1000; // App 跑在 jsdom 上下文，改 window.Date 才生效
    Object.defineProperty(t.document, 'hidden', { value: false, configurable: true });
    t.document.dispatchEvent(new t.window.Event('visibilitychange'));
    await sleep(800);
    t.window.Date.now = realWinNow;
    check('6-refresh', '切后台超 5 分钟回来静默刷车况+定位', t.env.calls.changan.length > n1);
    t.close();
  }

  console.log('== ⑦ 鸣谢页面（自定义 HTML code） ==');
  {
    const t = await boot({ heartbeat: 30 });
    await waitFor(() => t.visible('app'), 5000);
    check('7-thanks', '启动时不取 thanks（点开时再取）', !t.env.calls.admin.includes('thanks'));
    if (t.visible('thanksModal')) { t.document.getElementById('thanksClose').click(); await sleep(200); }
    t.document.getElementById('thanksRow').click();
    await waitFor(() => t.visible('thanksModal'), 3000);
    check('7-thanks', '点开后弹鸣谢页', t.visible('thanksModal'));
    check('7-thanks', '标题为鸣谢开发者', t.text('thanksTitle') === '鸣谢开发者');
    check('7-thanks', 'code 渲染为 HTML（b 元素在）', !!t.document.querySelector('#thanksText b') && (t.text('thanksText') || '').includes('感谢 A'));
    check('7-thanks', 'code 内容完整', (t.text('thanksText') || '').includes('感谢 B'));
    check('7-thanks', '点开后取过 thanks', t.env.calls.admin.includes('thanks'));
    t.close();
    const t2 = await boot({ heartbeat: 30, thanks: null });
    await waitFor(() => t2.visible('app'), 5000);
    if (t2.visible('thanksModal')) { t2.document.getElementById('thanksClose').click(); await sleep(200); }
    t2.document.getElementById('thanksRow').click();
    await waitFor(() => t2.visible('thanksModal'), 3000);
    check('7-thanks', '取不到时显示“暂无内容”', t2.text('thanksText') === '暂无内容');
    check('7-thanks', '取不到时仍能打开、不空白崩溃', t2.visible('thanksModal'));
    t2.close();
    const t3 = await boot({ heartbeat: 30, thanks: { code: '' } });
    await waitFor(() => t3.visible('app'), 5000);
    if (t3.visible('thanksModal')) { t3.document.getElementById('thanksClose').click(); await sleep(200); }
    t3.document.getElementById('thanksRow').click();
    await waitFor(() => t3.visible('thanksModal'), 3000);
    check('7-thanks', '空 code 显示“暂无内容”', t3.text('thanksText') === '暂无内容');
    t3.close();
  }

  console.log('== ⑧ QQ 群（我的>关于整条入口点按跳转） ==');
  {
    const t = await boot({ heartbeat: 30 });
    await waitFor(() => t.visible('app'), 5000);
    check('8-qq', '启动时取过 qq-group', t.env.calls.admin.includes('qq-group'));
    t.document.querySelector('[data-tab="mine"]').click();
    await sleep(200);
    check('8-qq', '我的页已切出', !t.document.querySelector('[data-pane="mine"]').classList.contains('hidden'));
    check('8-qq', '入口在关于区内', t.document.querySelector('[data-pane="mine"]').contains(t.document.getElementById('qqRow')));
    check('8-qq', '入口不在首页', !t.document.querySelector('[data-pane="status"]').contains(t.document.getElementById('qqRow')));
    check('8-qq', '入口可见', t.visible('qqRow'));
    check('8-qq', '入口显示群号', t.text('qqNum') === '123456789');
    check('8-qq', '入口标签为 QQ交流群', t.text('qqLab') === 'QQ交流群');
    t.document.getElementById('qqRow').click();
    await sleep(200);
    check('8-qq', '点整条入口跳转加群链接', t.env.opened === 'https://qm.qq.com/test-join');
    t.close();
    const t2 = await boot({ heartbeat: 30, qq: null });
    await waitFor(() => t2.visible('app'), 5000);
    t2.document.querySelector('[data-tab="mine"]').click();
    await sleep(200);
    check('8-qq', '取不到时隐藏入口、不留死链', !t2.visible('qqRow'));
    t2.close();
  }

  console.log('== ⑨ 弹窗公告与消息中心 ==');
  {
    const t = await boot({ heartbeat: 30, announcements: [
      { id: 1, type: 'popup', title: '弹窗旧', content: '旧内容', created_at: '2026-12-07' },
      { id: 2, type: 'popup', title: '弹窗新', content: '新内容', created_at: '2026-12-08' },
      { id: 3, type: 'letter', title: '站内信一', content: '信件内容一', created_at: '2026-12-07' },
      { id: 4, type: 'letter', title: '站内信二', content: '信件内容二', created_at: '2026-12-08' },
    ] });
    await waitFor(() => t.visible('app'), 5000);
    await waitFor(() => t.visible('thanksModal'), 5000);
    check('9-msg', '多条弹窗只弹最新一条', t.text('thanksTitle') === '弹窗新');
    check('9-msg', '弹窗内容正确', (t.text('thanksText') || '').includes('新内容'));
    check('9-msg', '旧公告横幅已去掉', !t.document.getElementById('announceBar'));
    t.document.getElementById('thanksClose').click();
    await sleep(200);
    check('9-msg', '弹窗可关闭', !t.visible('thanksModal'));
    t.document.querySelector('#tabbar button[data-tab="status"]').click();
    await sleep(500);
    check('9-msg', '关闭后进首页不再重复弹出', !t.visible('thanksModal'));
    t.document.querySelector('#tabbar button[data-tab="mine"]').click();
    await sleep(200);
    check('9-msg', '消息中心入口在我的页', !!t.document.getElementById('msgsRow') && !t.document.querySelector('[data-pane="mine"]').classList.contains('hidden'));
    t.document.getElementById('msgsRow').click();
    await sleep(200);
    check('9-msg', '进消息中心页', !t.document.querySelector('[data-pane="msgs"]').classList.contains('hidden'));
    var rows = t.document.querySelectorAll('#msgList .set-row');
    check('9-msg', '消息中心列出 2 条站内信', rows.length === 2);
    check('9-msg', '站内信标题正确', (t.document.getElementById('msgList').textContent || '').includes('站内信一') && (t.document.getElementById('msgList').textContent || '').includes('站内信二'));
    check('9-msg', '弹窗公告不进消息中心', !(t.document.getElementById('msgList').textContent || '').includes('弹窗'));
    rows[0].click();
    await waitFor(() => t.visible('thanksModal'), 3000);
    check('9-msg', '点站内信看内容', t.text('thanksTitle') === '站内信一' && (t.text('thanksText') || '').includes('信件内容一'));
    t.close();
    const t2 = await boot({ heartbeat: 30, announcements: [{ id: 1, type: 'popup', title: '只有弹窗', content: '弹窗内容', created_at: '2026-12-08' }] });
    await waitFor(() => t2.visible('app'), 5000);
    t2.document.querySelector('#tabbar button[data-tab="mine"]').click();
    await sleep(200);
    t2.document.getElementById('msgsRow').click();
    await sleep(200);
    check('9-msg', '无站内信时显示暂无消息', (t2.text('msgList') || '').includes('暂无消息'));
    t2.close();
    const t3 = await boot({ heartbeat: 30, announcements: [] });
    await waitFor(() => t3.visible('app'), 5000);
    await sleep(500);
    check('9-msg', '无公告时不弹弹窗', !t3.visible('thanksModal'));
    t3.close();
  }

  console.log('== ⑩ 弹窗按钮（链接/强制跳转） ==');
  {
    const t = await boot({ heartbeat: 30, announcements: [{ id: 1, type: 'popup', title: '带链接', content: '看详情', link: 'https://example.com/detail', force_redirect: false, created_at: '2026-12-08' }] });
    await waitFor(() => t.visible('thanksModal'), 5000);
    check('10-btn', '有链接不强制：双按钮', t.visible('thanksClose') && t.text('thanksClose') === '我知道了' && t.visible('thanksGo') && t.text('thanksGo') === '前往');
    check('10-btn', '双按钮时只一个主按钮（“前往”蓝，“我知道了” plain）', !t.document.getElementById('thanksClose').classList.contains('ok') && t.document.getElementById('thanksGo').classList.contains('ok'));
    t.document.getElementById('thanksGo').click();
    await sleep(200);
    check('10-btn', '点“前往”跳转公告链接', t.env.opened === 'https://example.com/detail');
    check('10-btn', '点“前往”后弹窗关闭', !t.visible('thanksModal'));
    t.close();
    const t2 = await boot({ heartbeat: 30, announcements: [{ id: 1, type: 'popup', title: '强制', content: '必须看', link: 'https://example.com/force', force_redirect: true, created_at: '2026-12-08' }] });
    await waitFor(() => t2.visible('thanksModal'), 5000);
    check('10-btn', '强制跳转：只有“前往”，无“我知道了”', t2.visible('thanksGo') && t2.text('thanksGo') === '前往' && !t2.visible('thanksClose'));
    t2.document.getElementById('thanksGo').click();
    await sleep(200);
    check('10-btn', '强制弹窗点“前往”跳转', t2.env.opened === 'https://example.com/force');
    t2.close();
    const t3 = await boot({ heartbeat: 30, announcements: [{ id: 1, type: 'popup', title: '强制无链接', content: '无处可跳', force_redirect: true, created_at: '2026-12-08' }] });
    await waitFor(() => t3.visible('thanksModal'), 5000);
    check('10-btn', '强制但无链接：兜底显示“我知道了”，不困住用户', t3.visible('thanksClose') && t3.text('thanksClose') === '我知道了' && !t3.visible('thanksGo'));
    check('10-btn', '单个按钮时是主按钮（蓝）', t3.document.getElementById('thanksClose').classList.contains('ok'));
    t3.close();
  }

  console.log('== ⑪ 车型固定 C236（seriesCode 精确匹配） ==');
  {
    // 默认：seriesCode C236 → 只选 c236
    const t = await boot({ heartbeat: 30 });
    await waitFor(() => t.visible('app'), 5000);
    check('11-model', 'seriesCode C236 只选 c236', t.env.calls.model.length > 0 && t.env.calls.model.every((k) => k === 'c236'));
    t.close();
    // seriesCode 缺失、seriesName 带 C211 前缀：以前会前缀猜成 c211，现在必须还是 c236
    const t2 = await boot({ heartbeat: 30, carSeriesCode: null, carSeriesName: 'C211逸动PLUS' });
    await waitFor(() => t2.visible('app'), 5000);
    check('11-model', 'seriesCode 缺失时不拿 seriesName 猜车型', t2.env.calls.model.length > 0 && t2.env.calls.model.every((k) => k === 'c236'));
    t2.close();
    // seriesCode 不是精确已知码：仍是 c236，不猜
    const t3 = await boot({ heartbeat: 30, carSeriesCode: 'EADO' });
    await waitFor(() => t3.visible('app'), 5000);
    check('11-model', 'seriesCode 不是精确已知码时默认 c236', t3.env.calls.model.length > 0 && t3.env.calls.model.every((k) => k === 'c236'));
    t3.close();
  }

  console.log('== ⑫ 轮胎只按真实车速转（精确 speed 字段） ==');
  {
    const baseStatus = { remainingfuel: 60, fuelleftover: 30, remainedoilmile: 400, fuelconsumption100km: 7.5, lftyrepressure: 240, rftyrepressure: 242, lrtyrepressure: 238, rrtyrepressure: 241, environmentaltemp: 12, totalmileage: 12345, enginestatus: 0 };
    // gpsSpeed 45 在前、speed 0 在后：以前子串 pick 会取 45 让轮胎空转，现在只认 speed=0，不转
    const t = await boot({ heartbeat: 30, statusData: Object.assign({}, baseStatus, { gpsSpeed: 45, speed: 0 }) });
    await waitFor(() => t.visible('app'), 5000);
    const last = t.env.calls.carState[t.env.calls.carState.length - 1] || {};
    check('12-wheels', 'gpsSpeed 陈旧值不触发行驶（speed=0 时不转）', last.driving === false && last.speedKmh === 0);
    t.close();
    // speed=60：行驶、速度 60
    const t2 = await boot({ heartbeat: 30, statusData: Object.assign({}, baseStatus, { speed: 60 }) });
    await waitFor(() => t2.visible('app'), 5000);
    const last2 = t2.env.calls.carState[t2.env.calls.carState.length - 1] || {};
    check('12-wheels', 'speed=60 时行驶、速度 60', last2.driving === true && last2.speedKmh === 60);
    // 车况读失败：行驶状态清零，不拿旧速度空转
    t2.env.statusFail = true;
    t2.document.getElementById('refreshBtn').click();
    await sleep(800);
    const last3 = t2.env.calls.carState[t2.env.calls.carState.length - 1] || {};
    check('12-wheels', '车况读失败后行驶清零', last3.driving === false && last3.speedKmh === 0);
    t2.close();
  }

  console.log('== ⑬ 状态显示（2.1.8：着火看转速、锁分极性、窗/天窗缺失显示未获取） ==');
  {
    const base = { remainingfuel: 60, fuelleftover: 30, remainedoilmile: 400, fuelconsumption100km: 7.5, lftyrepressure: 240, rftyrepressure: 242, lrtyrepressure: 238, rrtyrepressure: 241, environmentaltemp: 12, totalmileage: 12345 };
    const hsOf = (t) => t.text('hsRow') || '';
    // engineStatus:2 + engineSpeed:850 单采样 → 未获取（证据不足）；转速波动 850→872 → 运行中
    const t1 = await boot({ heartbeat: 30, statusData: Object.assign({}, base, { enginestatus: 2, enginespeed: 850 }) });
    await waitFor(() => t1.visible('app'), 5000);
    await sleep(300);
    check('13-eng', '2+850rpm 单采样 → 未获取（不误报）', hsOf(t1).indexOf('发动机 未获取') !== -1, hsOf(t1));
    t1.window.CA.rs(Object.assign({}, base, { enginestatus: 2, enginespeed: 872 }));
    await sleep(200);
    check('13-eng', '转速波动 850→872 → 运行中（滑钮文案滑动熄火）', t1.text('slideLabel') === '滑动熄火', t1.text('slideLabel'));
    check('13-eng', '转速波动 → 首页状态行发动机运行中', hsOf(t1).indexOf('发动机 运行中') !== -1, hsOf(t1));
    check('13-eng', '转速波动 → 控车页发动机运行中', t1.text('cs-OpenEngine') === '发动机运行中', t1.text('cs-OpenEngine'));
    t1.close();
    // engineStatus:2 + engineSpeed:695 → 已熄火（695 是熄火残值）
    const t2 = await boot({ heartbeat: 30, statusData: Object.assign({}, base, { enginestatus: 2, enginespeed: 695 }) });
    await waitFor(() => t2.visible('app'), 5000);
    await sleep(300);
    check('13-eng', '2+695rpm → 已熄火（695 是熄火残值）', t2.text('slideLabel') === '滑动启动车辆' && hsOf(t2).indexOf('发动机 已熄火') !== -1, t2.text('slideLabel') + ' | ' + hsOf(t2));
    check('13-eng', '2+695rpm → 控车页发动机已熄火', t2.text('cs-OpenEngine') === '发动机已熄火', t2.text('cs-OpenEngine'));
    t2.close();
    // engineStatus:1 + engineSpeed:0 → 已熄火
    const t3 = await boot({ heartbeat: 30, statusData: Object.assign({}, base, { enginestatus: 1, enginespeed: 0 }) });
    await waitFor(() => t3.visible('app'), 5000);
    await sleep(300);
    check('13-eng', '1+0rpm → 已熄火', t3.text('slideLabel') === '滑动启动车辆' && hsOf(t3).indexOf('发动机 已熄火') !== -1, t3.text('slideLabel') + ' | ' + hsOf(t3));
    t3.close();
    // engineStatus:2 + 无 engineSpeed → 未获取（2.1.9：status==2 不可靠，缺转速不猜）
    const t4 = await boot({ heartbeat: 30, statusData: Object.assign({}, base, { enginestatus: 2 }) });
    await waitFor(() => t4.visible('app'), 5000);
    await sleep(300);
    check('13-eng', '2+无转速 → 未获取', t4.text('slideLabel') === '滑动启动车辆' && hsOf(t4).indexOf('发动机 未获取') !== -1, t4.text('slideLabel') + ' | ' + hsOf(t4));
    check('13-eng', '2+无转速 → 控车页未获取', t4.text('cs-OpenEngine') === '未获取', t4.text('cs-OpenEngine'));
    t4.close();
    // 无 engineStatus 字段 → 未获取（不猜）
    const t5 = await boot({ heartbeat: 30, statusData: Object.assign({}, base) });
    await waitFor(() => t5.visible('app'), 5000);
    await sleep(300);
    check('13-eng', '无发动机字段 → 未获取', hsOf(t5).indexOf('发动机 未获取') !== -1, hsOf(t5));
    check('13-eng', '无发动机字段 → 控车页未获取', t5.text('cs-OpenEngine') === '未获取', t5.text('cs-OpenEngine'));
    t5.close();
    // driverDoorLock:1 → 未锁（doorlock 家族 1=已解锁）
    const t6 = await boot({ heartbeat: 30, statusData: Object.assign({}, base, { enginestatus: 0, driverdoorlock: 1 }) });
    await waitFor(() => t6.visible('app'), 5000);
    await sleep(300);
    check('13-lock', 'driverDoorLock:1 → 未锁', hsOf(t6).indexOf('锁 未锁') !== -1, hsOf(t6));
    check('13-lock', '未锁时解锁按钮禁用、锁车按钮可用', t6.document.getElementById('unlockBtn').disabled === true && t6.document.getElementById('lockBtn').disabled === false);
    t6.close();
    // locked:1 → 已锁（locked 家族极性相反）
    const t7 = await boot({ heartbeat: 30, statusData: Object.assign({}, base, { enginestatus: 0, locked: 1 }) });
    await waitFor(() => t7.visible('app'), 5000);
    await sleep(300);
    check('13-lock', 'locked:1 → 已锁', hsOf(t7).indexOf('锁 已锁') !== -1, hsOf(t7));
    check('13-lock', '已锁时锁车按钮禁用、解锁按钮可用', t7.document.getElementById('lockBtn').disabled === true && t7.document.getElementById('unlockBtn').disabled === false);
    t7.close();
    // 无任何锁字段 → 未获取
    const t8 = await boot({ heartbeat: 30, statusData: Object.assign({}, base, { enginestatus: 0 }) });
    await waitFor(() => t8.visible('app'), 5000);
    await sleep(300);
    check('13-lock', '无任何锁字段 → 未获取', hsOf(t8).indexOf('锁 未获取') !== -1, hsOf(t8));
    check('13-lock', '窗/天窗全缺失 → 未获取', hsOf(t8).indexOf('车窗 未获取') !== -1 && hsOf(t8).indexOf('天窗 未获取') !== -1, hsOf(t8));
    check('13-lock', '门全缺失 → 未获取', hsOf(t8).indexOf('门 未获取') !== -1, hsOf(t8));
    t8.close();
    // 天窗枚举 2 → 全开；门开一扇 → 有门开着
    const t9 = await boot({ heartbeat: 30, statusData: Object.assign({}, base, { enginestatus: 0, skywindowsstatus: 2, frontleftdoor: 1 }) });
    await waitFor(() => t9.visible('app'), 5000);
    await sleep(300);
    check('13-body', '天窗枚举 2 → 全开', hsOf(t9).indexOf('天窗 全开') !== -1 && t9.text('cs-OpenDormer') === '天窗全开', hsOf(t9) + ' | ' + t9.text('cs-OpenDormer'));
    check('13-body', '左前门开 → 门有门开着', hsOf(t9).indexOf('门 有门开着') !== -1, hsOf(t9));
    t9.close();
    // 控车页：车况新鲜时进页不重拉；超过 5 分钟未刷新进页重拉
    const t10 = await boot({ heartbeat: 30 });
    await waitFor(() => t10.visible('app'), 5000);
    await sleep(300);
    const s0 = t10.env.calls.changan.filter((a) => a === 'status').length;
    t10.document.querySelector('#tabbar button[data-tab="control"]').click();
    await sleep(500);
    check('13-ctl', '控车页：车况新鲜时进页不重拉', t10.env.calls.changan.filter((a) => a === 'status').length === s0, 'before=' + s0 + ' after=' + t10.env.calls.changan.filter((a) => a === 'status').length);
    t10.window.CA.st.statusAt = Date.now() - 6 * 60 * 1000;
    t10.document.querySelector('#tabbar button[data-tab="control"]').click();
    await waitFor(() => t10.env.calls.changan.filter((a) => a === 'status').length > s0, 5000);
    check('13-ctl', '控车页：车况超 5 分钟未刷新进页重拉', t10.env.calls.changan.filter((a) => a === 'status').length > s0);
    t10.close();
  }

  console.log('== ⑭ 发动机新鲜度门（2.1.9 热修：原版 online + 转速冻结两道） ==');
  {
    const base = { remainingfuel: 60, fuelleftover: 30, remainedoilmile: 400, fuelconsumption100km: 7.5, lftyrepressure: 240, rftyrepressure: 242, lrtyrepressure: 238, rrtyrepressure: 241, environmentaltemp: 12, totalmileage: 12345 };
    const hsOf = (t) => t.text('hsRow') || '';
    const now = Date.now();
    // 转速 850 + online false → 未获取
    const a1 = await boot({ heartbeat: 30, statusData: Object.assign({}, base, { enginestatus: 2, enginespeed: 850, online: 0 }) });
    await waitFor(() => a1.visible('app'), 5000);
    await sleep(300);
    check('14-fresh', '850rpm + online=0 → 未获取', hsOf(a1).indexOf('发动机 未获取') !== -1, hsOf(a1));
    a1.close();
    // 转速 850 + 数据时间 2 小时前 → 未获取
    const a2 = await boot({ heartbeat: 30, statusData: Object.assign({}, base, { enginestatus: 2, enginespeed: 850, updatetime: now - 2 * 3600 * 1000 }) });
    await waitFor(() => a2.visible('app'), 5000);
    await sleep(300);
    check('14-fresh', '850rpm + 数据时间 2 小时前 → 未获取', hsOf(a2).indexOf('发动机 未获取') !== -1, hsOf(a2));
    a2.close();
    // 转速 850 + online true 单采样 → 未获取（online 不再单独算新鲜/运行证据）；波动后运行中
    const a3 = await boot({ heartbeat: 30, statusData: Object.assign({}, base, { enginestatus: 2, enginespeed: 850, online: 1 }) });
    await waitFor(() => a3.visible('app'), 5000);
    await sleep(300);
    check('14-fresh', '850rpm + online=1 单采样 → 未获取', hsOf(a3).indexOf('发动机 未获取') !== -1, hsOf(a3));
    a3.window.CA.rs(Object.assign({}, base, { enginestatus: 2, enginespeed: 868, online: 1 }));
    await sleep(200);
    check('14-fresh', '850→868 波动 + online=1 → 运行中', hsOf(a3).indexOf('发动机 运行中') !== -1, hsOf(a3));
    a3.close();
    // 转速 850 + 数据时间 1 分钟前单采样 → 未获取；下一采样波动 → 运行中
    const a4 = await boot({ heartbeat: 30, statusData: Object.assign({}, base, { enginestatus: 2, enginespeed: 850, updatetime: now - 60 * 1000 }) });
    await waitFor(() => a4.visible('app'), 5000);
    await sleep(300);
    check('14-fresh', '850rpm + 数据时间 1 分钟前单采样 → 未获取', hsOf(a4).indexOf('发动机 未获取') !== -1, hsOf(a4));
    a4.window.CA.rs(Object.assign({}, base, { enginestatus: 2, enginespeed: 866, updatetime: now }));
    await sleep(200);
    check('14-fresh', '850→866 波动 → 运行中', hsOf(a4).indexOf('发动机 运行中') !== -1, hsOf(a4));
    a4.close();
    // 转速 0 + offline → 已熄火（转速<=0 不查新鲜度）
    const a5 = await boot({ heartbeat: 30, statusData: Object.assign({}, base, { enginestatus: 2, enginespeed: 0, online: 0 }) });
    await waitFor(() => a5.visible('app'), 5000);
    await sleep(300);
    check('14-fresh', '0rpm + online=0 → 已熄火', hsOf(a5).indexOf('发动机 已熄火') !== -1, hsOf(a5));
    a5.close();
    // 控车下发后转速冻结：记 850 → 重读 852（差 2 转）判冻结未获取 → 重读 900（差 50 转）恢复运行中
    const a6 = await boot({ heartbeat: 30, statusData: Object.assign({}, base, { enginestatus: 2, enginespeed: 850 }) });
    await waitFor(() => a6.visible('app'), 5000);
    await sleep(300);
    check('14-stale', '下发前 850rpm 单采样 → 未获取', hsOf(a6).indexOf('发动机 未获取') !== -1, hsOf(a6));
    a6.window.CA._testMarkOpRpm();
    a6.window.CA.rs(Object.assign({}, base, { enginestatus: 2, enginespeed: 852 }));
    await sleep(200);
    check('14-stale', '下发后转速 852（冻结） → 未获取', hsOf(a6).indexOf('发动机 未获取') !== -1, hsOf(a6));
    a6.window.CA.rs(Object.assign({}, base, { enginestatus: 2, enginespeed: 900 }));
    await sleep(200);
    check('14-stale', '转速变到 900（真数据） → 恢复运行中', hsOf(a6).indexOf('发动机 运行中') !== -1, hsOf(a6));
    a6.close();
  }

  console.log('== ⑮ 发动机三修（冻结残值一票否决 / 单采样不误报） ==');
  {
    const base = { remainingfuel: 60, fuelleftover: 30, remainedoilmile: 400, fuelconsumption100km: 7.5, lftyrepressure: 240, rftyrepressure: 242, lrtyrepressure: 238, rrtyrepressure: 241, environmentaltemp: 12, totalmileage: 12345 };
    const hsOf = (t) => t.text('hsRow') || '';
    const now = Date.now();
    // 熄火冻结：status 卡 2、转速冻 850、online=1、数据时间持续刷新，跨度 3 分钟纹丝不动 → 已熄火
    const b1 = await boot({ heartbeat: 30, statusData: Object.assign({}, base, { enginestatus: 2, enginespeed: 850, online: 1, speed: 0, updatetime: now - 180000 }) });
    await waitFor(() => b1.visible('app'), 5000);
    await sleep(300);
    check('15-eng', '冻结 850 首采样 → 未获取（不误报运行中）', hsOf(b1).indexOf('发动机 未获取') !== -1, hsOf(b1));
    b1.window.CA.rs(Object.assign({}, base, { enginestatus: 2, enginespeed: 850, online: 1, speed: 0, updatetime: now }));
    await sleep(200);
    check('15-eng', '转速冻 850 跨 3 分钟 → 已熄火（一票否决）', hsOf(b1).indexOf('发动机 已熄火') !== -1, hsOf(b1));
    b1.close();
    // online=1 但数据时间 2 小时前 → 未获取（online 不再放行旧数据）
    const b2 = await boot({ heartbeat: 30, statusData: Object.assign({}, base, { enginestatus: 2, enginespeed: 850, online: 1, updatetime: now - 2 * 3600 * 1000 }) });
    await waitFor(() => b2.visible('app'), 5000);
    await sleep(300);
    check('15-eng', 'online=1 + 数据 2 小时前 → 未获取', hsOf(b2).indexOf('发动机 未获取') !== -1, hsOf(b2));
    b2.close();
    // 行驶：车速>0 + 转速 2200 → 运行中（单采样即可）
    const b3 = await boot({ heartbeat: 30, statusData: Object.assign({}, base, { enginestatus: 2, enginespeed: 2200, speed: 60, online: 1, updatetime: now }) });
    await waitFor(() => b3.visible('app'), 5000);
    await sleep(300);
    check('15-eng', '车速 60 + 2200rpm → 运行中', hsOf(b3).indexOf('发动机 运行中') !== -1, hsOf(b3));
    b3.close();
    // 真怠速波动：830→858→841 → 运行中
    const b4 = await boot({ heartbeat: 30, statusData: Object.assign({}, base, { enginestatus: 2, enginespeed: 830, speed: 0, online: 1, updatetime: now - 60000 }) });
    await waitFor(() => b4.visible('app'), 5000);
    await sleep(300);
    b4.window.CA.rs(Object.assign({}, base, { enginestatus: 2, enginespeed: 858, speed: 0, online: 1, updatetime: now }));
    await sleep(200);
    check('15-eng', '真怠速波动 830→858 → 运行中', hsOf(b4).indexOf('发动机 运行中') !== -1, hsOf(b4));
    b4.close();
  }

  const groups = {};
  results.forEach((r) => { groups[r.group] = groups[r.group] || { pass: 0, total: 0 }; groups[r.group].total++; if (r.ok) groups[r.group].pass++; });
  console.log('\n== 汇总 ==');
  Object.keys(groups).sort().forEach((g) => console.log(`  ${g}: ${groups[g].pass}/${groups[g].total}`));
  const failed = results.filter((r) => !r.ok);
  console.log(`总计：${results.length - failed.length}/${results.length} 通过`);
  if (failed.length) { console.log('失败项：'); failed.forEach((r) => console.log(`  [${r.group}] ${r.name}`)); }
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
