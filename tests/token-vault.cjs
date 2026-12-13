/* 长安远程 2.1.7 服务端代保活（token vault）回归：Node 跑真实
   public/tokenvault.js（CATV 单元）+ 真实 public/app.js /
   changan-direct.js / features209.js / userlog.js / index.html（jsdom 集成）。
   覆盖：
   - V1 开关开启流程：上传带哈希密钥、开关置开、立即取 token 验证成功
   - V2 上传失败 → 开关保持关，reason offline
   - V3 取 token 报 dead → 清开关、调 /delete，reason dead
   - V4 取 token 连不上 → 开关保持关，reason offline
   - V5 fresh() 内存单飞：并发调用共享同一次请求
   - V6 /token 报 no_vault → 先上传再重试一次
   - V7 fresh() 报 dead / V8 连不上 → 不动本地 token
   - V9 uploadCurrent：关着 no-op，开着上传
   - V10 disable：调 /delete、清开关
   - V11 首次登录弹窗：只弹一次、开/暂不开两路、弹过不再弹
   - V12 密钥只发哈希：body 里无原文密钥，日志里无 token/密钥原文
   - I1 原生 code==2：vault 取新重试，本地零刷新
   - I2 vault 连不上：用本地 token 顶着，不清登录
   - I3 vault 报 dead：提示重登、清登录
   - I4 vault 关着：本地刷新照常（回归）
   - I5 H5 反应式：vault 重试，refreshTokensH5 没被调到
   - I6 登录成功后上传 + 首次登录弹窗点“开启保活”
   - I7 已登录用户更新后首次打开弹一次
   - I8 设置页开关：开/关、未登录点它提示先登录
   - I9 退出登录：服务器凭证被删、开关清掉
   运行：node tests/token-vault.cjs（需 tests/node_modules/jsdom）。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { JSDOM } = require('jsdom');

const APP = path.join(__dirname, '..');
const TV_SRC = fs.readFileSync(path.join(APP, 'public', 'tokenvault.js'), 'utf8');
const APP_SRC = fs.readFileSync(path.join(APP, 'public', 'app.js'), 'utf8');
const F209_SRC = fs.readFileSync(path.join(APP, 'public', 'features209.js'), 'utf8');
const DIRECT_SRC = fs.readFileSync(path.join(APP, 'public', 'changan-direct.js'), 'utf8');
const USERLOG_SRC = fs.readFileSync(path.join(APP, 'public', 'userlog.js'), 'utf8');
const HTML_SRC = fs.readFileSync(path.join(APP, 'public', 'index.html'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond });
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  <-- ' + (extra || '')}`);
}
function sha(s) { return crypto.createHash('sha256').update(s).digest('hex'); }

/* ---------- 假 vault 服务 ---------- */
function makeVaultFake(opts) {
  opts = opts || {};
  const s = {
    calls: [], mode: opts.mode || 'ok', uploadFail: !!opts.uploadFail,
    noVaultOnce: !!opts.noVaultOnce, tokenAt: opts.tokenAt || 'AT-VAULT',
    tokenAtFn: opts.tokenAtFn || null, tokenRetried: false, tokenCalls: 0,
    tokenRT: opts.tokenRT || null,
  };
  async function fetch(url, o) {
    const u = String(url);
    const body = o && o.body ? JSON.parse(o.body) : null;
    s.calls.push({ url: u, body });
    const seg = (u.split('/token-vault/')[1] || '').split('?')[0];
    if (s.mode === 'offline') throw new Error('Network request failed');
    if (seg === 'upload') {
      if (s.uploadFail) throw new Error('Network request failed');
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (seg === 'token') {
      s.tokenCalls++;
      if (s.noVaultOnce && !s.tokenRetried) {
        s.tokenRetried = true;
        return { ok: false, status: 404, json: async () => ({ ok: false, error: 'no_vault' }) };
      }
      if (s.mode === 'dead') return { ok: true, status: 200, json: async () => ({ ok: false, dead: true }) };
      const at = s.tokenAtFn ? s.tokenAtFn() : s.tokenAt;
      return { ok: true, status: 200, json: async () => ({ ok: true, accessToken: at, expiresIn: 1800, refreshToken: s.tokenRT }) };
    }
    if (seg === 'delete') return { ok: true, status: 200, json: async () => ({ ok: true }) };
    throw new Error('unexpected vault url ' + u);
  }
  return { state: s, fetch };
}
function vaultCalls(vault, seg) {
  return vault.state.calls.filter((c) => c.url.indexOf('/token-vault/' + seg) !== -1);
}

/* ---------- Part A：CATV 单元 ---------- */
function bootUnit(vaultOpts) {
  const dom = new JSDOM('<!DOCTYPE html><html><body>' +
    '<div id="toast" class="toast hidden"></div>' +
    '<div class="modal hidden" id="confirmModal"><div class="cf-card">' +
    '<div class="cf-t" id="confirmTitle"></div><div class="cf-d" id="confirmText"></div>' +
    '<div class="cf-btns"><button class="cf-btn" id="confirmCancel">取消</button>' +
    '<button class="cf-btn ok" id="confirmOk">执行</button></div></div></div></body></html>',
    { url: 'https://localhost/' });
  const w = dom.window;
  const vault = makeVaultFake(vaultOpts || {});
  const logs = [];
  w.CAULOG = { log: (cat, msg) => logs.push(cat + ':' + msg) };
  const sandbox = {
    window: w, localStorage: w.localStorage, document: w.document,
    navigator: w.navigator, fetch: vault.fetch,
    setTimeout, clearTimeout, Promise, JSON, Math, Date, console,
    AbortController: w.AbortController, Uint8Array,
  };
  vm.createContext(sandbox);
  vm.runInContext(TV_SRC, sandbox);
  return { dom, w, vault, logs, ls: w.localStorage, catv: w.CATV, close: () => dom.window.close() };
}
function seedUnit(env, opts) {
  opts = opts || {};
  env.ls.setItem('changan_token', opts.token || 'AT-OLD');
  env.ls.setItem('changan_refresh', opts.refresh || 'RT-OLD');
  env.ls.setItem('changan_token_exp', String(Date.now() + 3600e3));
  if (opts.deviceId) env.ls.setItem('changan_device_id', opts.deviceId);
  if (opts.secret) env.ls.setItem('changan_vault_secret', opts.secret);
  if (opts.on) env.ls.setItem('changan_vault_on', '1');
}

/* ---------- Part B：集成 ---------- */
function makeChanganFake() {
  const s = { validAT: 'AT-GOOD', validRT: 'RT0', refreshCount: 0, refreshRTs: [], carsCalls: 0, statusCalls: 0, atN: 0, rtN: 0 };
  function json(obj) { return { status: 200, data: JSON.stringify(obj) }; }
  async function request(o) {
    const u = new URL(o.url);
    const p = u.pathname;
    if (u.hostname === 'm.iov.changan.com.cn' && p.endsWith('/refresh_token')) {
      const rt = u.searchParams.get('refresh_token');
      s.refreshCount++; s.refreshRTs.push(rt);
      if (rt !== s.validRT) return json({ code: 10001, msg: 'refresh_token invalid' });
      s.atN++; s.rtN++;
      const at = 'AT' + s.atN, rt2 = 'RT' + s.rtN;
      s.validAT = at; s.validRT = rt2;
      return json({ code: 0, data: { access_token: at, refresh_token: rt2, expires_in: 1800 } });
    }
    if (u.hostname === 'incallapi.changan.com.cn' && p === '/app2/api/oauth2login/token/stageOne') {
      s.validAT = 'AT0'; s.validRT = 'RT0';
      return json({ code: 0, data: { access_token: 'AT0', refresh_token: 'RT0', expires_in: 1800 } });
    }
    if (u.hostname === 'incallapi.changan.com.cn') {
      // token 位置与真实服务一致：GET 在 query，POST 在 form 体里（pano/控车等）；
      // 只认 query 会把所有 POST 都判过期，误触发刷新。
      let tok = u.searchParams.get('token');
      if (!tok && o.data) { try { tok = new URLSearchParams(o.data).get('token'); } catch (e) {} }
      if (p === '/app2/api/user/cars') s.carsCalls++;
      if (p === '/app2/api/car/data') s.statusCalls++;
      if (tok !== s.validAT) return json({ code: 2, msg: 'token expired' });
      if (p === '/app2/api/user/cars') return json({ code: 0, data: [{ carId: 'c1', carName: '逸动', seriesCode: 'C236', seriesName: '', plateNo: '京A12345', vin: 'VIN1' }] });
      return json({ code: 0, data: {} });
    }
    return json({ code: -1, msg: 'unknown url ' + o.url });
  }
  return { state: s, request };
}
function makeProxy() {
  const s = { refreshCalls: 0, statusTokens: [], carsCalls: 0 };
  async function proxy(body) {
    const a = (body || {}).action;
    if (a === 'cars') {
      s.carsCalls++;
      return { ok: true, status: 200, json: async () => ({ ok: true, cars: [{ carId: 'c1', carName: '逸动', seriesCode: 'C236', seriesName: '', plateNo: '京A12345', vin: 'VIN1' }] }) };
    }
    if (a === 'status') {
      s.statusTokens.push(body.token);
      if (body.token === 'AT-STALE') return { ok: true, status: 200, json: async () => ({ ok: false, message: 'token 已过期' }) };
      return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) };
    }
    if (a === 'refresh') {
      s.refreshCalls++;
      return { ok: true, status: 200, json: async () => ({ ok: true, token: 'AT-P', refreshToken: 'RT-P', expiresIn: 1800 }) };
    }
    if (a === 'login') return { ok: true, status: 200, json: async () => ({ ok: true, token: 'T1', refreshToken: 'R1' }) };
    if (a === 'sendCode') return { ok: true, status: 200, json: async () => ({ ok: true }) };
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  }
  return { state: s, proxy };
}
async function bootApp(opts) {
  opts = opts || {};
  const env = { calls: [] };
  env.changan = makeChanganFake();
  env.proxy = makeProxy();
  env.vault = makeVaultFake(Object.assign({}, opts.vault || {}, { tokenAtFn: () => env.changan.state.validAT }));
  const dom = new JSDOM(HTML_SRC, { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom;
  if (typeof window.AbortSignal.timeout !== 'function') {
    window.AbortSignal.timeout = (ms) => { const c = new window.AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };
  }
  window.fetch = async function fetch(url, o) {
    o = o || {};
    const u = String(url);
    const body = o.body ? JSON.parse(o.body) : null;
    env.calls.push({ url: u, body });
    if (u.indexOf('/admin/api/token-vault/') !== -1) return env.vault.fetch(url, o);
    if (u.indexOf('/Api') !== -1) return { ok: true, status: 200, json: async () => ({ Time: 0, Status: 0, Msg: 'ok', Data: {} }) };
    if (u.indexOf('/admin/api/app-login') !== -1) return { ok: true, status: 200, json: async () => ({ ok: true }) };
    if (u.indexOf('/admin/api/splash') !== -1) return { ok: true, status: 200, json: async () => ({ enabled: true, duration: 3, ad: null }) };
    if (u.indexOf('/admin/api/') !== -1 && u.indexOf('/api/changan') === -1) return { ok: true, status: 200, json: async () => ({}) };
    if (u.indexOf('/api/changan') !== -1) return env.proxy.proxy(body);
    throw new Error('unexpected fetch: ' + u);
  };
  window.open = () => null;
  window.scrollTo = () => {};
  window.Changan3D = { setModel: () => {}, setCarState: () => {}, setVisible: () => {}, reset: () => {} };
  if (opts.native !== false) {
    const prefStore = new Map();
    window.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
      Plugins: {
        CapacitorHttp: { request: (o) => env.changan.request(o) },
        Preferences: {
          get: async (o) => { const v = prefStore.get(o.key); return v === undefined ? {} : { value: v }; },
          set: async (o) => { prefStore.set(o.key, o.value); return {}; },
          remove: async (o) => { prefStore.delete(o.key); return {}; },
        },
      },
    };
  }
  if (opts.seed) {
    const ls = window.localStorage;
    if (opts.seed.token !== undefined) ls.setItem('changan_token', opts.seed.token);
    if (opts.seed.refresh !== undefined) ls.setItem('changan_refresh', opts.seed.refresh);
    if (opts.seed.exp !== undefined) ls.setItem('changan_token_exp', String(opts.seed.exp));
    if (opts.seed.deviceId) ls.setItem('changan_device_id', opts.seed.deviceId);
    if (opts.seed.secret) ls.setItem('changan_vault_secret', opts.seed.secret);
    if (opts.seed.vaultOn) ls.setItem('changan_vault_on', '1');
    if (opts.seed.prompted) ls.setItem('changan_vault_prompted', '1');
    if (opts.seed.phone) ls.setItem('changan_phone', opts.seed.phone);
  }
  window.eval(APP_SRC);
  if (opts.native !== false) window.eval(DIRECT_SRC);
  window.eval(USERLOG_SRC);
  window.eval(TV_SRC);
  window.eval(F209_SRC);
  await sleep(500);
  return { env, dom, window, document: window.document, ls: window.localStorage, close: () => dom.window.close() };
}
function vaultRow(doc) {
  const rows = Array.from(doc.querySelectorAll('[data-pane="settings"] .set-row'));
  return rows.find((r) => { const b = r.querySelector('b'); return b && b.textContent === '服务端保活登录'; }) || null;
}
function modalShown(doc) {
  const m = doc.getElementById('confirmModal');
  return !!m && !m.classList.contains('hidden');
}

async function main() {
  /* ---------- Part A ---------- */
  // V1 开启成功：上传带哈希密钥、开关置开、立即取 token 验证成功
  {
    const env = bootUnit({});
    seedUnit(env, { secret: 'aa'.repeat(32) });
    const r = await env.catv.enable();
    const ups = vaultCalls(env.vault, 'upload');
    const toks = vaultCalls(env.vault, 'token');
    check('V1 开启成功', r.ok === true && env.ls.getItem('changan_vault_on') === '1', JSON.stringify(r));
    check('V1 上传带哈希密钥', ups.length === 1 && ups[0].body.secret === sha('aa'.repeat(32)) && ups[0].body.refreshToken === 'RT-OLD', JSON.stringify(ups[0] && ups[0].body));
    check('V1 立即取 token 验证并保存', toks.length === 1 && env.ls.getItem('changan_token') === 'AT-VAULT', 'token=' + env.ls.getItem('changan_token'));
    check('V1 日志记开启/上传/取 token', env.logs.join('|').indexOf('vault 开启') !== -1 && env.logs.join('|').indexOf('vault 上传 ok') !== -1 && env.logs.join('|').indexOf('vault 取 token ok') !== -1, env.logs.join('|'));
    env.close();
  }
  // V2 上传失败 → 开关保持关
  {
    const env = bootUnit({ uploadFail: true });
    seedUnit(env, {});
    const r = await env.catv.enable();
    check('V2 上传失败开关保持关', r.ok === false && r.reason === 'offline' && env.ls.getItem('changan_vault_on') !== '1', JSON.stringify(r));
    env.close();
  }
  // V3 取 token 报 dead → 清开关、调 /delete
  {
    const env = bootUnit({ mode: 'dead' });
    seedUnit(env, {});
    const r = await env.catv.enable();
    check('V3 dead 时清开关并删凭证', r.ok === false && r.reason === 'dead' && env.ls.getItem('changan_vault_on') !== '1' && vaultCalls(env.vault, 'delete').length === 1, JSON.stringify(r));
    env.close();
  }
  // V4 取 token 连不上 → 开关保持关
  {
    const env = bootUnit({ mode: 'offline' });
    seedUnit(env, {});
    const r = await env.catv.enable();
    check('V4 offline 时开关保持关', r.ok === false && r.reason === 'offline' && env.ls.getItem('changan_vault_on') !== '1', JSON.stringify(r));
    env.close();
  }
  // V5 fresh() 单飞
  {
    const env = bootUnit({});
    seedUnit(env, { on: true, secret: 'bb'.repeat(32) });
    const [a, b] = await Promise.all([env.catv.fresh(), env.catv.fresh()]);
    check('V5 并发 fresh 共享同一次请求', a.token === 'AT-VAULT' && b.token === 'AT-VAULT' && env.vault.state.tokenCalls === 1, 'tokenCalls=' + env.vault.state.tokenCalls);
    env.close();
  }
  // V6 no_vault → 先上传再重试
  {
    const env = bootUnit({ noVaultOnce: true });
    seedUnit(env, { on: true, secret: 'cc'.repeat(32) });
    const r = await env.catv.fresh();
    // 2.1.8 起 fresh 前本地 RT 变过会先回传一次（K_UP 为空），再加 no_vault 触发的上传，共 2 次
    check('V6 no_vault 先上传再重试成功', r.token === 'AT-VAULT' && vaultCalls(env.vault, 'upload').length >= 1 && env.vault.state.tokenCalls === 2, 'tokenCalls=' + env.vault.state.tokenCalls + ' uploads=' + vaultCalls(env.vault, 'upload').length);
    env.close();
  }
  // V7 fresh dead / V8 offline 不动本地 token
  {
    const env = bootUnit({ mode: 'dead' });
    seedUnit(env, { on: true, secret: 'dd'.repeat(32) });
    const r = await env.catv.fresh();
    check('V7 fresh 报 dead', r.dead === true && env.ls.getItem('changan_token') === 'AT-OLD', JSON.stringify(r));
    env.close();
  }
  {
    const env = bootUnit({ mode: 'offline' });
    seedUnit(env, { on: true, secret: 'ee'.repeat(32) });
    const r = await env.catv.fresh();
    check('V8 fresh 连不上报 offline 且本地 token 还在', r.offline === true && env.ls.getItem('changan_token') === 'AT-OLD', JSON.stringify(r));
    env.close();
  }
  // V9 uploadCurrent：关着 no-op，开着上传
  {
    const env = bootUnit({});
    seedUnit(env, { secret: '12'.repeat(32) });
    const off = await env.catv.uploadCurrent();
    check('V9 开关关着上传 no-op', off === false && vaultCalls(env.vault, 'upload').length === 0, String(off));
    env.ls.setItem('changan_vault_on', '1');
    const on = await env.catv.uploadCurrent();
    check('V9 开关开着上传成功', on === true && vaultCalls(env.vault, 'upload').length === 1, String(on));
    env.close();
  }
  // V12 校验/重登换了新凭证但上传失败：fresh 绝不能取服务器旧凭证覆盖本地
  {
    const env = bootUnit({ uploadFail: true, tokenAt: 'AT-OLDCHAIN', tokenRT: 'RT-OLDCHAIN' });
    seedUnit(env, { on: true, secret: '34'.repeat(32), token: 'AT-NEW', refresh: 'RT-NEW' });
    env.ls.setItem('changan_vault_uploaded_rt', 'RT-OLDCHAIN');
    const r = await env.catv.fresh();
    check('V12 新凭证上传失败报 offline', r.offline === true, JSON.stringify(r));
    check('V12 不调 /token 取旧凭证', env.vault.state.tokenCalls === 0, 'tokenCalls=' + env.vault.state.tokenCalls);
    check('V12 本地新凭证原样保留', env.ls.getItem('changan_token') === 'AT-NEW' && env.ls.getItem('changan_refresh') === 'RT-NEW');
    env.close();
  }
  // V10 disable
  {
    const env = bootUnit({});
    seedUnit(env, { on: true, secret: 'ff'.repeat(32) });
    const r = await env.catv.disable();
    check('V10 关闭调 /delete 并清开关', r.ok === true && env.ls.getItem('changan_vault_on') !== '1' && vaultCalls(env.vault, 'delete').length === 1, JSON.stringify(r));
    env.close();
  }
  // V11 首次登录弹窗
  {
    const env = bootUnit({});
    const r0 = env.catv.maybePrompt();
    check('V11 未登录不弹', r0 === false && !modalShown(env.w.document), String(r0));
    seedUnit(env, {});
    const r1 = env.catv.maybePrompt();
    const doc = env.w.document;
    check('V11 首次登录弹一次', r1 === true && modalShown(doc) && env.ls.getItem('changan_vault_prompted') === '1', String(r1));
    check('V11 文案与按钮', doc.getElementById('confirmTitle').textContent === '开启服务端保活？' &&
      doc.getElementById('confirmText').textContent.indexOf('服务器定时帮你刷新') !== -1 &&
      doc.getElementById('confirmOk').textContent === '开启保活' &&
      doc.getElementById('confirmCancel').textContent === '暂不开启',
      doc.getElementById('confirmTitle').textContent + '/' + doc.getElementById('confirmOk').textContent);
    doc.getElementById('confirmOk').click();
    await sleep(200);
    check('V11 点开启保活上传并开开关', env.ls.getItem('changan_vault_on') === '1' && vaultCalls(env.vault, 'upload').length === 1 && doc.getElementById('toast').textContent === '服务端保活已开启', doc.getElementById('toast').textContent);
    check('V11 弹过一次后不再弹', env.catv.maybePrompt() === false && !modalShown(doc), String(env.catv.maybePrompt()));
    env.close();
  }
  {
    const env = bootUnit({});
    seedUnit(env, {});
    env.catv.maybePrompt();
    env.w.document.getElementById('confirmCancel').click();
    await sleep(100);
    check('V11 点暂不开启保持关闭且不再弹', env.ls.getItem('changan_vault_on') !== '1' && vaultCalls(env.vault, 'upload').length === 0 && env.catv.maybePrompt() === false && !modalShown(env.w.document), 'on=' + env.ls.getItem('changan_vault_on'));
    env.close();
  }
  // V12 密钥只发哈希、日志不含敏感原文
  {
    const env = bootUnit({});
    const secret = 'ab12'.repeat(16);
    seedUnit(env, { secret, token: 'AT-SECRET-1', refresh: 'RT-SECRET-1' });
    await env.catv.enable();
    const bodies = JSON.stringify(env.vault.state.calls.map((c) => c.body));
    const logText = env.logs.join('|');
    check('V12 body 里只有哈希没有原文密钥', bodies.indexOf(secret) === -1 && bodies.indexOf(sha(secret)) !== -1, bodies.slice(0, 200));
    check('V12 日志不含 token/密钥原文', logText.indexOf('AT-SECRET-1') === -1 && logText.indexOf('RT-SECRET-1') === -1 && logText.indexOf(secret) === -1, logText);
    env.close();
  }

  // V13 服务端返回新 RT：写回本地 + 记为已上传，下次 fresh 不再重复传
  {
    const env = bootUnit({ tokenRT: 'RT-NEW' });
    seedUnit(env, { on: true, secret: 'aa'.repeat(32) });
    env.ls.setItem('changan_vault_uploaded_rt', 'RT-OLD');
    const r = await env.catv.fresh();
    check('V13 取 token 返回新 RT', r.token === 'AT-VAULT' && r.refreshToken === 'RT-NEW', JSON.stringify(r));
    check('V13 新 RT 写回本地', env.ls.getItem('changan_refresh') === 'RT-NEW' && env.ls.getItem('changan_token') === 'AT-VAULT', 'refresh=' + env.ls.getItem('changan_refresh'));
    check('V13 新 RT 记为已上传', env.ls.getItem('changan_vault_uploaded_rt') === 'RT-NEW', 'up=' + env.ls.getItem('changan_vault_uploaded_rt'));
    check('V13 新 RT 已是最新鲜的不再重复上传', vaultCalls(env.vault, 'upload').length === 0, 'uploads=' + vaultCalls(env.vault, 'upload').length);
    env.close();
  }
  // V14 本地 RT 变过：fresh 先回传再取 token
  {
    const env = bootUnit({});
    seedUnit(env, { on: true, secret: 'bb'.repeat(32), refresh: 'RT-LOCAL-NEW' });
    env.ls.setItem('changan_vault_uploaded_rt', 'RT-OLD');
    const r = await env.catv.fresh();
    const ups = vaultCalls(env.vault, 'upload');
    check('V14 本地 RT 变过先回传', r.token === 'AT-VAULT' && ups.length === 1 && ups[0].body.refreshToken === 'RT-LOCAL-NEW', JSON.stringify(ups[0] && ups[0].body));
    check('V14 回传先于取 token', env.vault.state.calls[0].url.indexOf('/token-vault/upload') !== -1 && env.vault.state.calls[1].url.indexOf('/token-vault/token') !== -1, env.vault.state.calls.map((c) => c.url).join('|'));
    check('V14 回传后记为已上传', env.ls.getItem('changan_vault_uploaded_rt') === 'RT-LOCAL-NEW', 'up=' + env.ls.getItem('changan_vault_uploaded_rt'));
    env.close();
  }
  // V15 启动时 Preferences 回读：localStorage 被清后从 Preferences 恢复开关/密钥/设备码
  {
    const dom = new JSDOM('<!DOCTYPE html><html><body><div id="toast" class="toast hidden"></div></body></html>', { url: 'https://localhost/' });
    const w = dom.window;
    const store = new Map([['changan_vault_on', '1'], ['changan_vault_secret', 'cc'.repeat(32)], ['changan_device_id', 'dev-1']]);
    w.Capacitor = { Plugins: { Preferences: {
      get: async (o) => { const v = store.get(o.key); return v === undefined ? {} : { value: v }; },
      set: async (o) => { store.set(o.key, o.value); return {}; },
    } } };
    const vault = makeVaultFake({});
    w.CAULOG = { log: () => {} };
    const sandbox = {
      window: w, localStorage: w.localStorage, document: w.document,
      navigator: w.navigator, fetch: vault.fetch,
      setTimeout, clearTimeout, Promise, JSON, Math, Date, console,
      AbortController: w.AbortController, Uint8Array,
    };
    vm.createContext(sandbox);
    vm.runInContext(TV_SRC, sandbox);
    await sleep(200);
    check('V15 Preferences 回读开关/密钥/设备码', w.localStorage.getItem('changan_vault_on') === '1' && w.localStorage.getItem('changan_vault_secret') === 'cc'.repeat(32) && w.localStorage.getItem('changan_device_id') === 'dev-1', 'on=' + w.localStorage.getItem('changan_vault_on'));
    check('V15 回读后开关读到开', w.CATV.on() === true, String(w.CATV.on()));
    dom.window.close();
  }

  // V16 本地 RT 变过但上传失败：绝不取服务器旧凭证覆盖本地新凭证
  //（2.3.5 改口径：旧行为取回旧链，校验后冷启动又撞校验）
  {
    const env = bootUnit({ uploadFail: true });
    seedUnit(env, { on: true, secret: '77'.repeat(32), refresh: 'RT-LOCAL-NEW' });
    env.ls.setItem('changan_vault_uploaded_rt', 'RT-OLD');
    const r = await env.catv.fresh();
    check('V16 上传失败不取旧 token、本地新 RT 保留', r.offline === true && env.vault.state.tokenCalls === 0 && env.ls.getItem('changan_refresh') === 'RT-LOCAL-NEW', JSON.stringify(r));
    env.close();
  }

  /* ---------- Part B ---------- */
  // I1 原生 code==2：vault 取新重试，本地零刷新
  {
    const t = await bootApp({ seed: { token: 'AT-GOOD', refresh: 'RT0', exp: Date.now() + 3600e3, vaultOn: true, secret: '11'.repeat(32), prompted: true } });
    check('I1 启动取 token 且车已加载', t.ls.getItem('changan_token') === 'AT-GOOD' && t.window.CA.st.cars.length === 1, 'cars=' + t.window.CA.st.cars.length);
    t.ls.setItem('changan_token', 'AT-STALE');
    const r = await t.window.CA.call('status', { carId: 'c1' });
    check('I1 code==2 经 vault 重试成功', r.ok === true, JSON.stringify(r).slice(0, 120));
    check('I1 开关开着本地零刷新', t.env.changan.state.refreshCount === 0, 'refreshCount=' + t.env.changan.state.refreshCount);
    check('I1 重试后新 token 已保存', t.ls.getItem('changan_token') === 'AT-GOOD' && t.window.CA.st.token === 'AT-GOOD', t.ls.getItem('changan_token'));
    t.close();
  }
  // I2 vault 连不上：用本地 token 顶着，不清登录
  {
    const t = await bootApp({ vault: { mode: 'offline' }, seed: { token: 'AT-GOOD', refresh: 'RT0', exp: Date.now() + 3600e3, vaultOn: true, secret: '22'.repeat(32), prompted: true } });
    check('I2 启动离线仍用本地 token 加载车辆', t.window.CA.st.cars.length === 1 && t.ls.getItem('changan_token') === 'AT-GOOD', 'cars=' + t.window.CA.st.cars.length);
    t.ls.setItem('changan_token', 'AT-STALE');
    const r = await t.window.CA.call('status', { carId: 'c1' });
    check('I2 vault 离线返回原结果且不踢回登录', r.ok === false && !r.relogin && t.ls.getItem('changan_token') === 'AT-STALE' && t.window.CA.st.token === 'AT-STALE', JSON.stringify(r).slice(0, 120) + ' token=' + t.window.CA.st.token);
    check('I2 离线时本地零刷新', t.env.changan.state.refreshCount === 0, 'refreshCount=' + t.env.changan.state.refreshCount);
    t.close();
  }
  // I3 vault 报 dead：2.1.8 起启动只关保活、不清本地登录，本地刷新接管
  {
    const t = await bootApp({ vault: { mode: 'dead' }, seed: { token: 'AT-STALE', refresh: 'RT0', exp: Date.now() + 3600e3, vaultOn: true, secret: '33'.repeat(32), prompted: true } });
    check('I3 vault dead 启动只关保活', t.ls.getItem('changan_vault_on') !== '1', 'on=' + t.ls.getItem('changan_vault_on'));
    check('I3 vault dead 不清本地登录', !!t.ls.getItem('changan_token') && t.window.CA.st.token !== '', 'token=' + t.window.CA.st.token);
    check('I3 vault dead 后本地刷新接管并加载车辆', t.window.CA.st.cars.length === 1 && t.ls.getItem('changan_token') === 'AT1', 'cars=' + t.window.CA.st.cars.length + ' token=' + t.ls.getItem('changan_token'));
    check('I3 vault dead 不提示重登', t.document.getElementById('toast').textContent !== '登录已过期，请重新登录', t.document.getElementById('toast').textContent);
    check('I3 vault dead 关保活删服务器凭证', vaultCalls(t.env.vault, 'delete').length === 1, 'delete=' + vaultCalls(t.env.vault, 'delete').length);
    t.close();
  }
  // I4 vault 关着：本地刷新照常（回归）
  {
    const t = await bootApp({ seed: { token: 'AT-STALE', refresh: 'RT0', exp: Date.now() + 3600e3, prompted: true } });
    check('I4 vault 关着本地刷新一次即恢复', t.env.changan.state.refreshCount === 1 && t.ls.getItem('changan_token') === 'AT1' && t.window.CA.st.cars.length === 1, 'refreshCount=' + t.env.changan.state.refreshCount + ' token=' + t.ls.getItem('changan_token'));
    t.close();
  }
  // I5 H5 反应式：vault 重试，refreshTokensH5 没被调到
  {
    const t = await bootApp({ native: false, seed: { token: 'AT-OLD', refresh: 'RT0', exp: Date.now() + 3600e3, vaultOn: true, secret: '44'.repeat(32), prompted: true } });
    check('I5 H5 启动取 token', t.ls.getItem('changan_token') === 'AT-GOOD' && t.window.CA.st.cars.length === 1, 'token=' + t.ls.getItem('changan_token'));
    t.window.CA.st.token = 'AT-STALE';
    t.ls.setItem('changan_token', 'AT-STALE');
    const r = await t.window.CA.call('status', { carId: 'c1' });
    check('I5 H5 过期经 vault 重试成功', r.ok === true, JSON.stringify(r).slice(0, 120));
    check('I5 H5 本地刷新没被调到', t.env.proxy.state.refreshCalls === 0, 'refreshCalls=' + t.env.proxy.state.refreshCalls);
    check('I5 H5 重试后新 token 已保存', t.window.CA.st.token === 'AT-GOOD', t.window.CA.st.token);
    t.close();
  }
  // I5b H5 vault 关着：本地刷新兜底仍在
  {
    const t = await bootApp({ native: false, seed: { token: 'AT-STALE', refresh: 'RT0', exp: Date.now() + 3600e3, prompted: true } });
    t.window.CA.st.token = 'AT-STALE';
    const r = await t.window.CA.call('status', { carId: 'c1' });
    // 2 次都是合法的本地刷新：启动时 loadCars→rS 刷 1 次，上面显式 status 调用再刷 1 次
    check('I5b H5 vault 关着本地刷新兜底', r.ok === true && t.env.proxy.state.refreshCalls === 2 && t.window.CA.st.token === 'AT-P', JSON.stringify(r).slice(0, 80) + ' refreshCalls=' + t.env.proxy.state.refreshCalls);
    t.close();
  }
  // I6 登录成功后上传 + 首次登录弹窗点“开启保活”
  {
    const t = await bootApp({});
    const doc = t.document;
    doc.getElementById('phoneInput').value = '13800000000';
    doc.getElementById('codeInput').value = '1234';
    doc.getElementById('loginForm').dispatchEvent(new t.window.Event('submit', { bubbles: true, cancelable: true }));
    await sleep(600);
    check('I6 登录成功', t.ls.getItem('changan_token') === 'AT0' && t.ls.getItem('changan_refresh') === 'RT0', 'token=' + t.ls.getItem('changan_token'));
    check('I6 首次登录弹一次', modalShown(doc) && t.ls.getItem('changan_vault_prompted') === '1', 'prompted=' + t.ls.getItem('changan_vault_prompted'));
    doc.getElementById('confirmOk').click();
    await sleep(300);
    const ups = vaultCalls(t.env.vault, 'upload');
    check('I6 点开启保活上传新凭证并开开关', t.ls.getItem('changan_vault_on') === '1' && ups.length >= 1 && ups[ups.length - 1].body.refreshToken === 'RT0', JSON.stringify(ups[ups.length - 1] && ups[ups.length - 1].body));
    check('I6 开启后提示已开启', doc.getElementById('toast').textContent === '服务端保活已开启', doc.getElementById('toast').textContent);
    t.close();
  }
  // I6b 点“暂不开启”保持关闭且之后不再弹
  {
    const t = await bootApp({});
    const doc = t.document;
    doc.getElementById('phoneInput').value = '13800000000';
    doc.getElementById('codeInput').value = '1234';
    doc.getElementById('loginForm').dispatchEvent(new t.window.Event('submit', { bubbles: true, cancelable: true }));
    await sleep(600);
    doc.getElementById('confirmCancel').click();
    await sleep(100);
    check('I6b 点暂不开启保持关闭', t.ls.getItem('changan_vault_on') !== '1' && !modalShown(doc), 'on=' + t.ls.getItem('changan_vault_on'));
    check('I6b 之后不再弹', t.window.CATV.maybePrompt() === false && !modalShown(doc), String(t.window.CATV.maybePrompt()));
    t.close();
  }
  // I7 已登录用户更新后首次打开弹一次
  {
    const t = await bootApp({ seed: { token: 'AT-GOOD', refresh: 'RT0', exp: Date.now() + 3600e3, phone: '13800000000' } });
    check('I7 已登录首次打开弹一次', modalShown(t.document) && t.ls.getItem('changan_vault_prompted') === '1', 'prompted=' + t.ls.getItem('changan_vault_prompted'));
    t.document.getElementById('confirmCancel').click();
    await sleep(100);
    check('I7 弹过后不再弹', t.window.CATV.maybePrompt() === false && !modalShown(t.document), String(t.window.CATV.maybePrompt()));
    t.close();
  }
  // I8 设置页开关
  {
    const t = await bootApp({ seed: { token: 'AT-GOOD', refresh: 'RT0', exp: Date.now() + 3600e3, prompted: true } });
    const row = vaultRow(t.document);
    check('I8 设置页有保活开关行', !!row, row ? '' : 'row missing');
    const btn = row && row.querySelector('.mini-btn');
    check('I8 开关初始关', btn && btn.textContent === '关', btn && btn.textContent);
    btn.click();
    await sleep(300);
    check('I8 点开上传并显示开', t.ls.getItem('changan_vault_on') === '1' && btn.textContent === '开' && vaultCalls(t.env.vault, 'upload').length === 1, 'on=' + t.ls.getItem('changan_vault_on') + ' btn=' + btn.textContent);
    btn.click();
    await sleep(200);
    check('I8 点关删服务器凭证并显示关', t.ls.getItem('changan_vault_on') !== '1' && btn.textContent === '关' && vaultCalls(t.env.vault, 'delete').length === 1, 'on=' + t.ls.getItem('changan_vault_on') + ' btn=' + btn.textContent);
    t.close();
  }
  {
    const t = await bootApp({});
    const row = vaultRow(t.document);
    const btn = row && row.querySelector('.mini-btn');
    btn.click();
    await sleep(200);
    check('I8 未登录点开关提示先登录', t.document.getElementById('toast').textContent === '请先登录' && t.ls.getItem('changan_vault_on') !== '1', t.document.getElementById('toast').textContent);
    t.close();
  }
  // I9 退出登录清服务器凭证
  {
    const t = await bootApp({ seed: { token: 'AT-GOOD', refresh: 'RT0', exp: Date.now() + 3600e3, vaultOn: true, secret: '55'.repeat(32), prompted: true } });
    t.document.getElementById('logoutBtn2').click();
    await sleep(200);
    check('I9 退出登录删服务器凭证并清开关', vaultCalls(t.env.vault, 'delete').length === 1 && t.ls.getItem('changan_vault_on') !== '1' && !t.ls.getItem('changan_token'), 'delete=' + vaultCalls(t.env.vault, 'delete').length + ' on=' + t.ls.getItem('changan_vault_on'));
    t.close();
  }

  // I10 设置页开关重画：CA209.vaultPaint 对外暴露，打开设置页重画真实状态
  {
    const t = await bootApp({ seed: { token: 'AT-GOOD', refresh: 'RT0', exp: Date.now() + 3600e3, vaultOn: true, secret: '66'.repeat(32), prompted: true } });
    const row = vaultRow(t.document);
    const btn = row && row.querySelector('.mini-btn');
    check('I10 开关初始显示开', btn && btn.textContent === '开', btn && btn.textContent);
    check('I10 CA209 暴露 vaultPaint', typeof t.window.CA209.vaultPaint === 'function', typeof t.window.CA209.vaultPaint);
    t.ls.setItem('changan_vault_on', '0');
    t.window.CA209.vaultPaint();
    check('I10 vaultPaint 重画真实状态', btn.textContent === '关', btn.textContent);
    t.ls.setItem('changan_vault_on', '1');
    t.window.CA209.onPane('settings');
    check('I10 打开设置页重画真实状态', btn.textContent === '开', btn.textContent);
    t.close();
  }

  const bad = results.filter((r) => !r.ok);
  console.log(`\n总计：${results.length - bad.length}/${results.length} 通过`);
  if (bad.length) { console.log('失败：' + bad.map((r) => r.name).join('；')); process.exitCode = 1; }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
