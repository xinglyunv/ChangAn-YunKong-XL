/* 长安登录保活回归：Node 跑真实 public/changan-direct.js，jsdom 提供 DOM，
   CapacitorHttp 桩成可编程假长安服务（支持 refresh_token 轮换、网络失败等）。
   覆盖：过期后刷新续命、并发三路调用只刷一次（单飞）、刷新成功但重试被拒
   时新 refresh_token 不丢失、快过期主动刷新、空调换 open_token 时轮换的
   refresh_token 要保存、refresh_token 真死才回登录页、刷新时断网不踢回登录。
   运行：node tests/changan-refresh.cjs（需 tests/node_modules/jsdom）。 */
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

/* ---------- 假长安服务 ---------- */
function makeFake(opts) {
  opts = opts || {};
  const s = {
    validAT: opts.validAT || 'AT-GOOD',
    validRT: opts.validRT || 'RT0',
    rotate: !!opts.rotate,
    rejectNewATOnce: !!opts.rejectNewATOnce,
    openRotate: !!opts.openRotate,
    failRefresh: opts.failRefresh || null, // 'network'
    refreshCount: 0,
    log: [],
    seq: 0,
    atN: 0, rtN: 0,
    newestAT: null, newATRejected: false,
  };
  function json(obj) { return { status: 200, data: JSON.stringify(obj) }; }
  function issue() {
    s.atN++; s.rtN++;
    const t = { at: 'AT' + s.atN, rt: 'RT' + s.rtN };
    s.newestAT = t.at; s.newATRejected = false;
    return t;
  }
  function dataResp(u) {
    const tok = u.searchParams.get('token');
    if (tok !== s.validAT) return { code: 2, msg: 'token expired' };
    if (s.rejectNewATOnce && tok === s.newestAT && !s.newATRejected) {
      s.newATRejected = true;
      return { code: 2, msg: 'token expired' };
    }
    return { code: 0, data: {} };
  }
  async function request(o) {
    const u = new URL(o.url);
    const p = u.pathname;
    if (u.hostname === 'm.iov.changan.com.cn' && p.endsWith('/refresh_token')) {
      const rt = u.searchParams.get('refresh_token');
      s.refreshCount++;
      s.log.push({ kind: 'refresh', rt, seq: ++s.seq });
      if (s.failRefresh === 'network') throw new Error('Network request failed');
      if (rt !== s.validRT) return json({ code: 10001, msg: 'refresh_token invalid' });
      const t = issue();
      s.validAT = t.at;
      if (s.rotate) s.validRT = t.rt;
      return json({ code: 0, data: { access_token: t.at, refresh_token: t.rt, expires_in: 3600 } });
    }
    if (u.hostname === 'incallapi.changan.com.cn' && p === '/app2/api/oauth2login/token/stageOne') {
      s.validAT = 'AT0'; s.validRT = 'RT0';
      return json({ code: 0, data: { access_token: 'AT0', refresh_token: 'RT0', expires_in: 3600 } });
    }
    if (u.hostname === 'incallapi.changan.com.cn' && (p === '/app2/api/user/cars' || p === '/app2/api/car/data' || p === '/app2/api/driving')) {
      const r = dataResp(u);
      s.log.push({ kind: 'data', path: p, seq: ++s.seq });
      if (p === '/app2/api/driving' || p === '/app2/api/user/cars') return json({ code: r.code, msg: r.msg, data: [] });
      return json({ code: r.code, msg: r.msg, data: {} });
    }
    if (u.hostname === 'incallapi.changan.com.cn' && p === '/appserver/api/cardata/getCarLocation') {
      const r = dataResp(u);
      s.log.push({ kind: 'data', path: p, seq: ++s.seq });
      return json({ code: r.code, msg: r.msg, data: {} });
    }
    if (u.hostname === 'open.iov.changan.com.cn' && p === '/oauth/token') {
      const body = new URLSearchParams(o.data || '');
      const rt = body.get('refresh_token');
      s.log.push({ kind: 'openToken', rt, seq: ++s.seq });
      const out = { open_token: 'OT1', access_token: 'AT-OPEN', expires_in: 3600 };
      if (s.openRotate) { out.refresh_token = 'RT9'; s.validRT = 'RT9'; }
      return json(out);
    }
    if (u.hostname === 'open.iov.changan.com.cn' && p.indexOf('/open/car-control/') !== -1) {
      return json({ code: 0, data: {} });
    }
    return json({ code: -1, msg: 'unknown url ' + o.url });
  }
  return { state: s, request };
}

/* ---------- 每个场景起一个干净的 jsdom + 新加载的 changan-direct.js ----------
   注意：jsdom 的 window.eval 里解析不到 window 自引用，改用 vm 沙箱：
   window 指向 jsdom 窗口，localStorage 等裸标识也挂进沙箱。 */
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
  // S0 登录记录过期时间
  {
    const fake = makeFake({});
    const env = boot(fake);
    const r = await env.direct('login', { phone: '13800000000', code: '1234' });
    const exp = parseInt(env.ls.getItem('changan_token_exp') || '0', 10);
    check('S0 登录后记录 token 过期时间', r.ok && exp > Date.now() + 3500e3 && exp < Date.now() + 3700e3, 'exp=' + exp);
  }
  // S1 过期后刷新续命（基线）
  {
    const fake = makeFake({ validAT: 'AT-GOOD', validRT: 'RT0', rotate: true });
    const env = boot(fake);
    seed(env, 'AT-STALE', 'RT0');
    const r = await env.direct('status', { carId: 'C1' });
    check('S1 过期后刷新一次即恢复', r.ok && !r.relogin && fake.state.refreshCount === 1, JSON.stringify(r).slice(0, 120));
    check('S1 新 token 已保存', env.ls.getItem('changan_token') === 'AT1' && env.ls.getItem('changan_refresh') === 'RT1', env.ls.getItem('changan_token') + '/' + env.ls.getItem('changan_refresh'));
  }
  // S2 并发三路 + refresh_token 轮换：只刷一次，谁也不被踢回登录
  {
    const fake = makeFake({ validAT: 'AT-GOOD', validRT: 'RT0', rotate: true });
    const env = boot(fake);
    seed(env, 'AT-STALE', 'RT0');
    const [a, b, c] = await Promise.all([
      env.direct('status', { carId: 'C1' }),
      env.direct('location', { carId: 'C1' }),
      env.direct('trips', { carId: 'C1', startDate: '2026-12-07', endDate: '2026-12-07' }),
    ]);
    check('S2 并发三路调用全部成功', a.ok && b.ok && c.ok, JSON.stringify([a.ok, b.ok, c.ok, a.relogin, b.relogin, c.relogin]));
    check('S2 并发只刷一次 token', fake.state.refreshCount === 1, 'refreshCount=' + fake.state.refreshCount);
    check('S2 并发无人被踢回登录', !a.relogin && !b.relogin && !c.relogin, JSON.stringify([a.relogin, b.relogin, c.relogin]));
  }
  // S3 刷新成功但重试被拒：新 refresh_token 不能丢，下次调用要能恢复
  {
    const fake = makeFake({ validAT: 'AT-GOOD', validRT: 'RT0', rotate: true, rejectNewATOnce: true });
    const env = boot(fake);
    seed(env, 'AT-STALE', 'RT0');
    const r1 = await env.direct('status', { carId: 'C1' });
    check('S3 刷新成功但重试被拒时不踢回登录', !r1.relogin, JSON.stringify(r1).slice(0, 120));
    check('S3 新 refresh_token 已保存（没丢）', env.ls.getItem('changan_refresh') === 'RT1', env.ls.getItem('changan_refresh'));
    const r2 = await env.direct('status', { carId: 'C1' });
    check('S3 下一次调用能用新 token 恢复', r2.ok && !r2.relogin, JSON.stringify(r2).slice(0, 120));
  }
  // S4 快过期主动刷新；S4b 没到过期不提前刷
  {
    const fake = makeFake({ validAT: 'AT-GOOD', validRT: 'RT0', rotate: true });
    const env = boot(fake);
    seed(env, 'AT-GOOD', 'RT0', Date.now() + 5 * 60 * 1000);
    const r = await env.direct('status', { carId: 'C1' });
    check('S4 快过期先主动刷新再调接口', r.ok && fake.state.refreshCount === 1 && fake.state.log[0].kind === 'refresh', 'log=' + JSON.stringify(fake.state.log));
    check('S4 主动刷新后用新 token 调接口', env.ls.getItem('changan_token') === 'AT1', env.ls.getItem('changan_token'));
  }
  {
    const fake = makeFake({ validAT: 'AT-GOOD', validRT: 'RT0', rotate: true });
    const env = boot(fake);
    seed(env, 'AT-GOOD', 'RT0', Date.now() + 2 * 3600 * 1000);
    const r = await env.direct('status', { carId: 'C1' });
    check('S4b 没到过期不提前刷新', r.ok && fake.state.refreshCount === 0, 'refreshCount=' + fake.state.refreshCount);
  }
  // S5 空调换 open_token 时轮换的 refresh_token 要保存
  {
    const fake = makeFake({ validAT: 'AT-GOOD', validRT: 'RT0', rotate: false, openRotate: true });
    const env = boot(fake);
    seed(env, 'AT-GOOD', 'RT0');
    const r = await env.direct('air', { carId: 'C1', open: true });
    check('S5 空调换 open_token 成功', r.ok, JSON.stringify(r).slice(0, 120));
    check('S5 换 token 时轮换的 refresh_token 已保存', env.ls.getItem('changan_refresh') === 'RT9', env.ls.getItem('changan_refresh'));
    seed(env, 'AT-STALE', env.ls.getItem('changan_refresh'));
    const r2 = await env.direct('status', { carId: 'C1' });
    check('S5 之后用新 refresh_token 还能续命', r2.ok && !r2.relogin, JSON.stringify(r2).slice(0, 120));
  }
  // S6 refresh_token 真死才回登录页（保留行为）
  {
    const fake = makeFake({ validAT: 'AT-GOOD', validRT: 'RT0', rotate: true });
    const env = boot(fake);
    seed(env, 'AT-STALE', 'RT-DEAD');
    const r = await env.direct('status', { carId: 'C1' });
    check('S6 refresh_token 真死才回登录页', r.relogin === true, JSON.stringify(r).slice(0, 120));
  }
  // S7 刷新时断网：不踢回登录，旧 token 还在
  {
    const fake = makeFake({ validAT: 'AT-GOOD', validRT: 'RT0', rotate: true, failRefresh: 'network' });
    const env = boot(fake);
    seed(env, 'AT-STALE', 'RT0');
    const r = await env.direct('status', { carId: 'C1' });
    check('S7 刷新时断网不踢回登录', !r.relogin && r.net === true, JSON.stringify(r).slice(0, 160));
    check('S7 断网后旧 token 还在', env.ls.getItem('changan_token') === 'AT-STALE' && env.ls.getItem('changan_refresh') === 'RT0', env.ls.getItem('changan_token') + '/' + env.ls.getItem('changan_refresh'));
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
