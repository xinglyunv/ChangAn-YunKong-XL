/* 长安远程登录保活回归（跨链）：Node 跑真实 public/changan-direct.js，
   再用与 public/app.js cc() 同构的精简复刻 + 与 api/changan.js 同构的
   代理桩，复现“半小时不开就掉登录”。
   覆盖：
   - R1 30 分钟后重开（access token 已过期、refresh token 有效 → 仍保持登录）
   - R2 原生刷新成功后回落代理：代理必须拿到已刷新的 token，不能拿旧 refresh
       token 再刷一次（只消费一次 refresh token），且不得触发 sessionExpired
   - R3 原生与代理并发刷新：只消费一次 refresh token，无人被踢回登录
   - R4 刷新网络失败：token 保留、不回登录页；代理不返回“请重新登录”
   运行：node tests/login-keepalive.cjs（需 tests/node_modules/jsdom）。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');

const APP = path.join(__dirname, '..');
const DIRECT_SRC = fs.readFileSync(path.join(APP, 'public', 'changan-direct.js'), 'utf8');

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond });
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  <-- ' + (extra || '')}`);
}

/* ---------- 假长安服务：access token 有效期 1800 秒（30 分钟，贴合用户反馈） ---------- */
function makeFake(opts) {
  opts = opts || {};
  const s = {
    validAT: opts.validAT || 'AT-GOOD',
    validRT: opts.validRT || 'RT0',
    rotate: opts.rotate !== false, // 默认轮换 refresh_token（一次性）
    failRefresh: opts.failRefresh || null, // 'network'
    failDataNet: opts.failDataNet || null, // 某 action 的数据接口抛网络错，如 'status'
    failDataNetOnce: !!opts.failDataNetOnce,
    dataNetFailed: false,
    refreshCount: 0,
    refreshRTs: [],
    log: [],
    seq: 0,
    atN: 0, rtN: 0,
  };
  function json(obj) { return { status: 200, data: JSON.stringify(obj) }; }
  function issue() {
    s.atN++; s.rtN++;
    const t = { at: 'AT' + s.atN, rt: 'RT' + s.rtN };
    return t;
  }
  function dataResp(u) {
    const tok = u.searchParams.get('token');
    if (tok !== s.validAT) return { code: 2, msg: 'token expired' };
    return { code: 0, data: {} };
  }
  async function request(o) {
    const u = new URL(o.url);
    const p = u.pathname;
    if (u.hostname === 'm.iov.changan.com.cn' && p.endsWith('/refresh_token')) {
      const rt = u.searchParams.get('refresh_token');
      s.refreshCount++;
      s.refreshRTs.push(rt);
      s.log.push({ kind: 'refresh', rt, seq: ++s.seq });
      if (s.failRefresh === 'network') throw new Error('Network request failed');
      if (rt !== s.validRT) return json({ code: 10001, msg: 'refresh_token invalid' });
      const t = issue();
      s.validAT = t.at;
      if (s.rotate) s.validRT = t.rt;
      return json({ code: 0, data: { access_token: t.at, refresh_token: t.rt, expires_in: 1800 } });
    }
    if (u.hostname === 'incallapi.changan.com.cn' && p === '/app2/api/oauth2login/token/stageOne') {
      s.validAT = 'AT0'; s.validRT = 'RT0';
      return json({ code: 0, data: { access_token: 'AT0', refresh_token: 'RT0', expires_in: 1800 } });
    }
    // 数据接口：按 action 映射路径
    const dataPaths = {
      '/app2/api/user/cars': 'cars',
      '/app2/api/car/data': 'status',
      '/appserver/api/cardata/getCarLocation': 'location',
      '/app2/api/driving': 'trips',
    };
    if (u.hostname === 'incallapi.changan.com.cn' && dataPaths[p]) {
      const action = dataPaths[p];
      if (s.failDataNet === action && (!s.failDataNetOnce || !s.dataNetFailed)) {
        s.dataNetFailed = true;
        s.log.push({ kind: 'data-net-fail', action, seq: ++s.seq });
        throw new Error('Network request failed');
      }
      const r = dataResp(u);
      s.log.push({ kind: 'data', action, seq: ++s.seq });
      if (action === 'cars' || action === 'trips') return json({ code: r.code, msg: r.msg, data: [] });
      return json({ code: r.code, msg: r.msg, data: {} });
    }
    return json({ code: -1, msg: 'unknown url ' + o.url });
  }
  return { state: s, request };
}

/* ---------- 代理桩：与 api/changan.js withRefresh 同构（反应式、无单飞锁） ---------- */
function makeProxy(fake) {
  const s = fake.state;
  function isExpired(j) {
    if (!j) return false;
    if (j.code === 2 || j.code === '2') return true;
    const m = String(j.msg || j.message || '');
    return /token/i.test(m) && /(expir|invalid|已过期|失效)/i.test(m);
  }
  async function refreshToken(rt) {
    const o = { url: 'https://m.iov.changan.com.cn/cac/api/v1/oauth2/refresh_token?client_id=x&refresh_token=' + encodeURIComponent(rt) + '&grant_type=refresh_token' };
    const r = await fake.request(o);
    return JSON.parse(r.data);
  }
  async function withRefresh(fn, token, rtValue) {
    let j = await fn(token);
    if (j && isExpired(j) && rtValue) {
      let r = null, rNet = false;
      try { r = await refreshToken(rtValue); } catch (e) { rNet = true; }
      if (r && r.code === -1) rNet = true;
      if (rNet) return { code: -1, msg: '网络请求失败', _netErr: true };
      if (r && r.code === 0 && r.data && r.data.access_token) {
        const nt = r.data.access_token;
        j = await fn(nt);
        if (j) j._newToken = nt;
        if (r.data.refresh_token) j._newRefreshToken = r.data.refresh_token;
      }
    }
    if (j && isExpired(j)) {
      j = Object.assign({}, j, { code: 2, msg: '登录已过期，请重新登录' });
      delete j._newToken;
      delete j._newRefreshToken;
    }
    return j;
  }
  // action -> 代理内调的长安接口
  function fnFor(action, body) {
    if (action === 'cars') return (t) => fake.request({ url: 'https://incallapi.changan.com.cn/app2/api/user/cars?type=0&token=' + encodeURIComponent(t || '') }).then((r) => JSON.parse(r.data));
    if (action === 'status') return (t) => fake.request({ url: 'https://incallapi.changan.com.cn/app2/api/car/data?carId=C1&token=' + encodeURIComponent(t || '') }).then((r) => JSON.parse(r.data));
    if (action === 'location') return (t) => fake.request({ url: 'https://incallapi.changan.com.cn/appserver/api/cardata/getCarLocation?carId=C1&token=' + encodeURIComponent(t || '') }).then((r) => JSON.parse(r.data));
    if (action === 'trips') return (t) => fake.request({ url: 'https://incallapi.changan.com.cn/app2/api/driving?carId=C1&token=' + encodeURIComponent(t || '') }).then((r) => JSON.parse(r.data));
    return null;
  }
  async function call(body) {
    const action = body.action;
    if (action === 'refresh') {
      const j = await refreshToken(body.refreshToken || '');
      if (j.code !== 0 || !j.data || !j.data.access_token) return { ok: false, message: (j.data && j.data.msg) || j.msg || '刷新 token 失败', raw: j };
      return { ok: true, token: j.data.access_token, refreshToken: j.data.refresh_token || body.refreshToken, expiresIn: j.data.expires_in || 0 };
    }
    const fn = fnFor(action, body);
    if (!fn) return { ok: false, message: '未知 action' };
    const j = await withRefresh(fn, body.token, body.refreshToken);
    if (j.code !== 0) return { ok: false, message: j.msg || '读取失败', raw: j };
    return { ok: true, data: j.data || null, cars: j.data || [], newToken: j._newToken, newRefreshToken: j._newRefreshToken };
  }
  return { call };
}

/* ---------- cc() 复刻：与 public/app.js cc() 同构（原生→代理回落、applyNewTokens、sessionExpired）
   注意：改 app.js cc() 时必须同步改这里，否则跨链测试测的是旧逻辑。 ---------- */
function makeCc(env, proxy) {
  const ls = env.ls;
  const S = {
    token: ls.getItem('changan_token') || '',
    refreshToken: ls.getItem('changan_refresh') || '',
  };
  const st = { reloginCalled: 0 };
  function saveTokens(token, refresh) {
    if (token) { S.token = token; ls.setItem('changan_token', token); }
    if (refresh) { S.refreshToken = refresh; ls.setItem('changan_refresh', refresh); }
  }
  function applyNewTokens(res) {
    if (res && (res.newToken || res.newRefreshToken)) saveTokens(res.newToken || null, res.newRefreshToken || null);
  }
  // 与 app.js syncS() 同构：原生调用后从本地存储同步内存态
  function syncS() {
    const t = ls.getItem('changan_token'), r = ls.getItem('changan_refresh');
    if (t) S.token = t;
    if (r) S.refreshToken = r;
  }
  function wipeLogin() {
    ['changan_token', 'changan_refresh', 'changan_phone', 'changan_token_exp'].forEach((k) => ls.removeItem(k));
  }
  function sessionExpired() {
    st.reloginCalled++;
    wipeLogin();
    S.token = ''; S.refreshToken = '';
  }
  let rF = null;
  function refreshTokensH5() {
    if (rF) return rF;
    const p = proxy.call({ action: 'refresh', refreshToken: S.refreshToken })
      .then((j) => { if (j.ok && j.token) { saveTokens(j.token, j.refreshToken); return true; } return false; })
      .catch(() => false);
    rF = p;
    const c = () => { if (rF === p) rF = null; };
    p.then(c, c);
    return p;
  }
  async function cc(action, extra, opts) {
    opts = opts || {};
    if (env.direct) {
      const d = await env.direct(action, extra || {});
      syncS();
      if (d && !d.net) { applyNewTokens(d); if (d.relogin) sessionExpired(); return d; }
    }
    const body = Object.assign({ action }, extra || {});
    if (S.token) body.token = S.token;
    if (S.refreshToken && action !== 'sendCode' && action !== 'login') body.refreshToken = S.refreshToken;
    let res;
    try { res = await proxy.call(body); }
    catch (e) { throw new Error('网络请求失败'); }
    applyNewTokens(res);
    if (action === 'refresh' && res.ok && res.token) saveTokens(res.token, res.refreshToken);
    if (!res.ok && /网络请求失败|Network|timeout|fetch failed/i.test(res.message || '')) res.net = true;
    if (!res.ok && !opts._retried && S.refreshToken && !/请重新登录/.test(res.message || '') && /过期|失效|token|invalid|expired|登录/i.test(res.message || '')) {
      if (await refreshTokensH5()) return cc(action, extra, { _retried: true });
    }
    if (!res.ok && /请重新登录/.test(res.message || '')) {
      syncS();
      if (!opts._retried && S.refreshToken && S.refreshToken !== body.refreshToken) return cc(action, extra, { _retried: true });
      try { sessionExpired(); } catch (e) {}
    }
    return res;
  }
  return { cc, S, st, saveTokens };
}

/* ---------- 启动 jsdom + 真实 changan-direct.js ---------- */
function boot(fake) {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'https://localhost/' });
  const w = dom.window;
  w.Capacitor = {
    isNativePlatform: () => true,
    Plugins: { CapacitorHttp: { request: (o) => fake.request(o) } },
  };
  const sandbox = {
    window: w,
    localStorage: w.localStorage,
    document: w.document,
    atob: w.atob.bind(w),
    btoa: w.btoa.bind(w),
    TextEncoder,
    URLSearchParams,
    fetch: typeof fetch === 'function' ? fetch : w.fetch.bind(w),
    setTimeout, clearTimeout, Promise, BigInt, JSON, Math, Date, console,
  };
  vm.createContext(sandbox);
  vm.runInContext(DIRECT_SRC, sandbox);
  return { dom, w, direct: w.ChanganDirect, ls: w.localStorage };
}
function seed(env, token, refresh, expMs) {
  env.ls.setItem('changan_token', token);
  env.ls.setItem('changan_refresh', refresh);
  if (expMs !== undefined) env.ls.setItem('changan_token_exp', String(expMs));
  else env.ls.removeItem('changan_token_exp');
}

async function main() {
  // D0 防漂移：真实 app.js 源码必须包含跨链修复的关键点，否则复刻测的是旧逻辑
  {
    const appSrc = fs.readFileSync(path.join(APP, 'public', 'app.js'), 'utf8');
    check('D0 app.js 原生调用后同步内存态', /await C\(action, extra\); syncS\(\)/.test(appSrc), 'missing syncS after native call');
    check('D0 app.js 判死刑前排除原生刚刷出的新凭证', /S\.refreshToken !== body\.refreshToken/.test(appSrc), 'missing fresh-RT guard');
    check('D0 app.js 启动车辆与保活并行', /var carsP = loadCars\(\);\s*bootFresh\(carsP\);/.test(appSrc), 'missing parallel bootFresh/loadCars');
    check('D0 app.js 退出登录清 Preferences', /wipeLogin\(\) \{[^}]*P\.remove\(\{ key: k \}\)/.test(appSrc), 'missing prefs removal in wipeLogin');
    const dirSrc = DIRECT_SRC;
    check('D0 原生主动刷新带回新凭证', /pTk = tk; pRt = rt/.test(dirSrc), 'missing proactive token propagation');
    check('D0 原生反应式刷新前重读本地 RT', /var curTk = getToken\(\), curRt = getRefresh\(\)/.test(dirSrc), 'missing re-read before reactive refresh');
    check('D0 原生 Preferences 镜像', /prefsSet\(LS_TOKEN, token\)/.test(dirSrc), 'missing prefs mirror');
  }
  // R1 30 分钟后重开：access token 已过期（1800s 有效期）、refresh token 有效 → 仍保持登录
  {
    const fake = makeFake({ validAT: 'AT-GOOD', validRT: 'RT0', rotate: true });
    const env = boot(fake);
    seed(env, 'AT-STALE', 'RT0', Date.now() - 30 * 60 * 1000); // 30 分钟前已过期
    const proxy = makeProxy(fake);
    const { cc, S, st } = makeCc(env, proxy);
    const r = await cc('cars', {});
    check('R1 30 分钟后重开仍保持登录', r.ok && st.reloginCalled === 0, JSON.stringify(r).slice(0, 160));
    check('R1 重开后新 token 已保存', env.ls.getItem('changan_token') === 'AT1' && env.ls.getItem('changan_refresh') === 'RT1', env.ls.getItem('changan_token') + '/' + env.ls.getItem('changan_refresh'));
    check('R1 内存态与本地存储一致', S.token === 'AT1' && S.refreshToken === 'RT1', S.token + '/' + S.refreshToken);
  }
  // R2 原生刷新成功、随后数据接口网络失败回落代理：代理必须拿到已刷新的 token，
  // 只消费一次 refresh token，且不得触发 sessionExpired（复现“半小时不开就掉登录”）
  {
    const fake = makeFake({ validAT: 'AT-GOOD', validRT: 'RT0', rotate: true, failDataNet: 'status', failDataNetOnce: true });
    const env = boot(fake);
    seed(env, 'AT-STALE', 'RT0', Date.now() - 30 * 60 * 1000);
    const proxy = makeProxy(fake);
    const { cc, st } = makeCc(env, proxy);
    const r = await cc('status', { carId: 'C1' });
    check('R2 原生刷完回落代理仍成功', r.ok && st.reloginCalled === 0, JSON.stringify(r).slice(0, 200));
    check('R2 只消费一次 refresh token', fake.state.refreshCount === 1, 'refreshCount=' + fake.state.refreshCount + ' rts=' + JSON.stringify(fake.state.refreshRTs));
    check('R2 登录未被清掉', !!env.ls.getItem('changan_token') && !!env.ls.getItem('changan_refresh'), env.ls.getItem('changan_token') + '/' + env.ls.getItem('changan_refresh'));
  }
  // R3 原生与代理并发刷新：只消费一次 refresh token，无人被踢回登录
  {
    const fake = makeFake({ validAT: 'AT-GOOD', validRT: 'RT0', rotate: true, failDataNet: 'location', failDataNetOnce: true });
    const env = boot(fake);
    seed(env, 'AT-STALE', 'RT0', Date.now() - 30 * 60 * 1000);
    const proxy = makeProxy(fake);
    const { cc, st } = makeCc(env, proxy);
    const [a, b, c] = await Promise.all([
      cc('status', { carId: 'C1' }),
      cc('location', { carId: 'C1' }),
      cc('trips', { carId: 'C1', startDate: '2026-12-09', endDate: '2026-12-09' }),
    ]);
    check('R3 并发三路调用全部成功', a.ok && b.ok && c.ok, JSON.stringify([a.ok, b.ok, c.ok, a.relogin, b.relogin, c.relogin]));
    check('R3 跨链只消费一次 refresh token', fake.state.refreshCount === 1, 'refreshCount=' + fake.state.refreshCount + ' rts=' + JSON.stringify(fake.state.refreshRTs));
    check('R3 并发无人被踢回登录', st.reloginCalled === 0, 'reloginCalled=' + st.reloginCalled);
  }
  // R4 刷新网络失败：token 保留、不回登录页；代理不返回“请重新登录”
  {
    const fake = makeFake({ validAT: 'AT-GOOD', validRT: 'RT0', rotate: true, failRefresh: 'network' });
    const env = boot(fake);
    seed(env, 'AT-STALE', 'RT0', Date.now() - 30 * 60 * 1000);
    const proxy = makeProxy(fake);
    const { cc, st } = makeCc(env, proxy);
    let r;
    try { r = await cc('status', { carId: 'C1' }); } catch (e) { r = { ok: false, message: e.message }; }
    check('R4 刷新断网不回登录页', st.reloginCalled === 0, JSON.stringify(r).slice(0, 160));
    check('R4 断网后旧 token 还在', env.ls.getItem('changan_token') === 'AT-STALE' && env.ls.getItem('changan_refresh') === 'RT0', env.ls.getItem('changan_token') + '/' + env.ls.getItem('changan_refresh'));
    check('R4 断网返回网络错误而非“请重新登录”', !/请重新登录/.test((r && r.message) || ''), (r && r.message) || '');
  }
  // R5 refresh_token 真死才回登录页（保留行为：原生与代理都认死）
  {
    const fake = makeFake({ validAT: 'AT-GOOD', validRT: 'RT0', rotate: true });
    const env = boot(fake);
    seed(env, 'AT-STALE', 'RT-DEAD', Date.now() - 30 * 60 * 1000);
    const proxy = makeProxy(fake);
    const { cc, st } = makeCc(env, proxy);
    const r = await cc('status', { carId: 'C1' });
    check('R5 refresh_token 真死才回登录页', st.reloginCalled === 1 && !r.ok, JSON.stringify(r).slice(0, 160));
  }
  // R6 代理直调：token 已过期且刷新网络失败 → 代理返回网络错误，不返回“请重新登录”
  {
    const fake = makeFake({ validAT: 'AT-GOOD', validRT: 'RT0', rotate: true, failRefresh: 'network' });
    const proxy = makeProxy(fake);
    const r = await proxy.call({ action: 'status', carId: 'C1', token: 'AT-STALE', refreshToken: 'RT0' });
    check('R6 代理刷新断网返回网络错误', !r.ok && /网络请求失败/.test(r.message || '') && !/请重新登录/.test(r.message || ''), JSON.stringify(r).slice(0, 160));
  }
  // R7 真实 api/changan.js 模块：同样场景走真实代理代码，不只测复刻
  {
    const fake = makeFake({ validAT: 'AT-GOOD', validRT: 'RT0', rotate: true, failRefresh: 'network' });
    const handler = require(path.join(APP, 'api', 'changan.js'));
    const realFetch = global.fetch;
    global.fetch = async (url, opts) => {
      const r = await fake.request({ url, method: (opts && opts.method) || 'GET', headers: (opts && opts.headers) || {}, body: (opts && opts.body) || '' });
      return { status: r.status, text: async () => r.data };
    };
    try {
      const out = await new Promise((resolve) => {
        const res = {
          setHeader() {},
          status(code) { this._code = code; return this; },
          json(obj) { resolve(obj); },
          end() { resolve({}); },
        };
        handler({ method: 'POST', body: { action: 'status', carId: 'C1', token: 'AT-STALE', refreshToken: 'RT0' } }, res);
      });
      check('R7 真实代理刷新断网返回网络错误', out && !out.ok && /网络请求失败/.test(out.message || '') && !/请重新登录/.test(out.message || ''), JSON.stringify(out).slice(0, 200));
    } finally {
      global.fetch = realFetch;
    }
    // 真实代理 + 真死 RT：仍返回“请重新登录”（保留行为）
    const fake2 = makeFake({ validAT: 'AT-GOOD', validRT: 'RT0', rotate: true });
    const realFetch2 = global.fetch;
    global.fetch = async (url, opts) => {
      const r = await fake2.request({ url, method: (opts && opts.method) || 'GET', headers: (opts && opts.headers) || {}, body: (opts && opts.body) || '' });
      return { status: r.status, text: async () => r.data };
    };
    try {
      const out2 = await new Promise((resolve) => {
        const res = {
          setHeader() {},
          status(code) { this._code = code; return this; },
          json(obj) { resolve(obj); },
          end() { resolve({}); },
        };
        handler({ method: 'POST', body: { action: 'status', carId: 'C1', token: 'AT-STALE', refreshToken: 'RT-DEAD' } }, res);
      });
      check('R7b 真实代理 refresh_token 真死才返回“请重新登录”', out2 && !out2.ok && /请重新登录/.test(out2.message || ''), JSON.stringify(out2).slice(0, 200));
    } finally {
      global.fetch = realFetch2;
    }
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
