/* 控车超时回归：Node 跑真实 public/changan-direct.js + public/features209.js，
   jsdom 提供 DOM，CapacitorHttp 桩成可编程假长安服务，CAULOG 用真实 userlog.js。
   覆盖：控车整体超时 30 秒内失败（不再拖 193 秒）；指令已下发但确认超时
   返回“已下发”不报硬失败；控车小步（PIN/公钥/下发/轮询）都进日志；
   oprec 两次失败就快速返回 null；oprec/history 失败日志带返回码与原文片段；
   日志里没有 PIN/token 明文；默认总时限 20 秒/30 秒（防漂移）。
   测试时限用钩子调小（900/1200ms），只验证“到时限就停”的机制；
   生产默认值另有断言兜底。
   运行：node tests/control-timeout.cjs（需 tests/node_modules/jsdom）。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');
const { generateKeyPairSync } = require('node:crypto');

const APP = path.join(__dirname, '..');
const DIRECT_SRC = fs.readFileSync(path.join(APP, 'public', 'changan-direct.js'), 'utf8');
const LOG_SRC = fs.readFileSync(path.join(APP, 'public', 'userlog.js'), 'utf8');
const F209_SRC = fs.readFileSync(path.join(APP, 'public', 'features209.js'), 'utf8');
const HTML_SRC = fs.readFileSync(path.join(APP, 'public', 'index.html'), 'utf8');

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond });
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  <-- ' + (extra || '')}`);
}

// 真 RSA 公钥（SPKI DER base64），供 security/key 接口返回，rsaEncrypt 才能跑通
const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PUB_B64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');

const PIN = '987654';
const TOKEN = 'AT-SECRET-XYZ';
const RT = 'RT-SECRET-ABC';

/* ---------- 假长安服务（控车链路） ----------
   hang = 2500ms 后才回（比测试时限长、比单步 15 秒短，模拟服务端/车端拖住不回）。 */
function makeFakeCtrl(cfg) {
  cfg = cfg || {};
  const s = { pinCalls: 0, keyCalls: 0, exCalls: 0, pollCalls: 0, refreshCount: 0, oprecCalls: 0, historyCalls: 0 };
  function json(obj) { return { status: 200, data: JSON.stringify(obj) }; }
  function text(t) { return { status: 200, data: t }; }
  function after(ms, v) { return new Promise((r) => setTimeout(() => r(v), ms)); }
  function mode(m) { return m === 'hang' ? 2500 : 0; }
  async function request(o) {
    const u = new URL(o.url);
    const p = u.pathname;
    if (p === '/app2/api/control/createPinVerifyCode') {
      s.pinCalls++;
      if (cfg.pin === 'fail') return json({ code: 100, msg: 'PIN 获取失败' });
      return after(mode(cfg.pin), json({ code: 0, data: 'PINCODE-FAKE-987' }));
    }
    if (p === '/app2/api/v2/security/key') {
      s.keyCalls++;
      return after(mode(cfg.key), json({ code: 0, data: PUB_B64 }));
    }
    if (p === '/app2/api/v3/control/execute') {
      s.exCalls++;
      return after(mode(cfg.execute), json({ code: 0, data: { taskId: 'TASK1' } }));
    }
    if (p === '/api/car/getControlInfo') {
      s.pollCalls++;
      const m = cfg.poll || 'pending';
      if (m === 'hang') return after(2500, json({ code: 0, data: { handleStatus: 'running' } }));
      if (m === 'completed') {
        if (s.pollCalls >= 2) return json({ code: 0, data: { handleStatus: 'Completed' } });
        return json({ code: 0, data: { handleStatus: 'running' } });
      }
      if (m === 'failed') return json({ code: 0, data: { handleStatus: 'Failed', handleStatusDesc: '车端拒绝' } });
      return json({ code: 0, data: { handleStatus: 'running' } });
    }
    if (p === '/appserver/api/remotecontrol/operation/getOperationByToken') {
      s.oprecCalls++;
      if (cfg.oprec === 'nonjson') return text('502 Bad Gateway <html>proxy error</html>');
      if (cfg.oprec === 'fail') return json({ code: 500, msg: '服务器错误' });
      return json({ code: 0, data: [] });
    }
    if (p === '/appserver/api/car/getControlActionHistory') {
      s.historyCalls++;
      if (cfg.history === 'fail') return json({ code: 500, msg: '服务器错误' });
      return json({ code: 0, data: [] });
    }
    if (u.hostname === 'm.iov.changan.com.cn' && p.endsWith('/refresh_token')) {
      s.refreshCount++;
      return json({ code: 10001, msg: 'refresh_token invalid' });
    }
    return json({ code: -1, msg: 'unknown url ' + o.url });
  }
  return { state: s, request };
}

/* ---------- 起一个干净的 jsdom + 真实 userlog.js + 真实 changan-direct.js ---------- */
function bootDirect(fake) {
  const html = '<!DOCTYPE html><html><body>' +
    '<div id="toast" class="toast hidden"></div>' +
    '<button id="exportLogBtn">导出</button>' +
    '<button id="clearLogBtn">清空</button></body></html>';
  const dom = new JSDOM(html, { url: 'https://localhost/' });
  const w = dom.window;
  w.Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => 'android',
    Plugins: {
      CapacitorHttp: { request: (o) => fake.request(o) },
      Preferences: { get: async () => ({}), set: async () => ({}), remove: async () => ({}) },
    },
  };
  try { w.crypto = require('node:crypto').webcrypto; } catch (e) {}
  w.CA = {
    v: '2.1.5',
    st: { phone: '138****8000', token: TOKEN, carId: 'CAR1', cars: [{ carId: 'CAR1', seriesCode: 'C211' }] },
    key: (c) => (c && c.seriesCode) || '',
  };
  const sandbox = {
    window: w,
    localStorage: w.localStorage,
    document: w.document,
    navigator: w.navigator,
    File: w.File,
    atob: w.atob.bind(w),
    btoa: w.btoa.bind(w),
    TextEncoder,
    URLSearchParams,
    fetch: typeof fetch === 'function' ? fetch : w.fetch.bind(w),
    setTimeout, clearTimeout, Promise, BigInt, JSON, Math, Date, console,
  };
  vm.createContext(sandbox);
  vm.runInContext(LOG_SRC, sandbox);
  vm.runInContext(DIRECT_SRC, sandbox);
  return { dom, w, direct: w.ChanganDirect, log: w.CAULOG, ls: w.localStorage };
}
function seed(env) {
  env.ls.setItem('changan_token', TOKEN);
  env.ls.setItem('changan_refresh', RT);
  env.ls.removeItem('changan_token_exp');
}
function logText(env) { return env.log.exportText(); }

/* ---------- 起一个干净的 jsdom + 真实 index.html + 真实 features209.js ---------- */
function bootF209(scenario) {
  const dom = new JSDOM(HTML_SRC, { url: 'https://localhost/' });
  const w = dom.window;
  const calls = { control: 0, oprec: 0 };
  async function mockCall(action, extra, opts) {
    if (action === 'control') {
      calls.control++;
      if (scenario.control === 'hang') return new Promise(() => {});
      if (scenario.control === 'ok') return { ok: true, result: '已下发', taskId: 'T1' };
      return { ok: false, message: '执行失败' };
    }
    if (action === 'oprec') {
      calls.oprec++;
      if (scenario.oprec === 'hang') return new Promise(() => {});
      if (scenario.oprec === 'fail') return { ok: false, message: '操作记录读取失败' };
      if (scenario.oprec === 'completed') {
        return { ok: true, list: [{ tboxCmd: 'LockDoor', cmdSendTime: new Date().toISOString(), handleStatus: 'Completed' }] };
      }
      return { ok: true, list: [] };
    }
    return { ok: false, message: '未知' };
  }
  w.CA = {
    st: { carId: 'CAR1', phone: '138****8000', token: 'AT-X', cars: [], statusData: null, airOn: false, locked: null },
    key: () => '',
    rs: () => {}, rf: () => {}, ta: () => {}, ap: async () => null, pane: () => {},
    call: mockCall,
  };
  w.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {} };
  const sandbox = {
    window: w,
    localStorage: w.localStorage,
    document: w.document,
    navigator: w.navigator,
    atob: w.atob.bind(w),
    btoa: w.btoa.bind(w),
    TextEncoder,
    URLSearchParams,
    fetch: typeof fetch === 'function' ? fetch : w.fetch.bind(w),
    setTimeout, clearTimeout, Promise, BigInt, JSON, Math, Date, console,
  };
  vm.createContext(sandbox);
  vm.runInContext(F209_SRC, sandbox);
  return { dom, w, f209: w.CA209, calls };
}

async function main() {
  // T1 PIN 挂起：900ms 内超时失败，不再拖 193 秒；不重试、不走代理
  {
    const fake = makeFakeCtrl({ pin: 'hang' });
    const env = bootDirect(fake);
    seed(env);
    env.direct._testSetCtrlDeadline(900);
    const t0 = Date.now();
    const r = await env.direct('control', { carId: 'CAR1', cmd: 'LockDoor', pin: PIN });
    const ms = Date.now() - t0;
    check('T1 PIN 挂起时 900ms 级超时失败', !r.ok && r.message === '控制超时，请检查网络后重试' && ms < 5000, JSON.stringify(r).slice(0, 120) + ' ms=' + ms);
    check('T1 超时不带 net（不走代理重试）', !r.net, 'net=' + r.net);
    check('T1 超时不重试整单', fake.state.pinCalls === 1 && fake.state.refreshCount === 0, 'pinCalls=' + fake.state.pinCalls + ' refresh=' + fake.state.refreshCount);
  }
  // T2 下发成功但轮询挂起：返回“已下发”软处理，不报硬失败
  {
    const fake = makeFakeCtrl({ poll: 'hang' });
    const env = bootDirect(fake);
    seed(env);
    env.direct._testSetCtrlDeadline(900);
    const t0 = Date.now();
    const r = await env.direct('control', { carId: 'CAR1', cmd: 'LockDoor', pin: PIN });
    const ms = Date.now() - t0;
    check('T2 轮询挂起时返回已下发（软处理）', r.ok && r.result === '已下发' && r.taskId === 'TASK1' && ms < 5000, JSON.stringify(r).slice(0, 120) + ' ms=' + ms);
  }
  // T3 正常控车成功，小步都进日志，且没有 PIN/token 明文
  {
    const fake = makeFakeCtrl({ poll: 'completed' });
    const env = bootDirect(fake);
    seed(env);
    const r = await env.direct('control', { carId: 'CAR1', cmd: 'LockDoor', pin: PIN });
    const txt = logText(env);
    check('T3 正常控车成功', r.ok && r.result === '成功', JSON.stringify(r).slice(0, 120));
    check('T3 小步都进日志（pin/key/execute/poll）', /pin ok \d+ms/.test(txt) && /key ok \d+ms/.test(txt) && /execute ok \d+ms/.test(txt) && /poll 1 \S+ \d+ms/.test(txt) && /poll 2 Completed \d+ms/.test(txt), txt.slice(-600));
    check('T3 日志里没有 PIN/token/pinVerifyCode 明文', !txt.includes(PIN) && !txt.includes(TOKEN) && !txt.includes(RT) && !txt.includes('PINCODE-FAKE-987'), txt.slice(-600));
  }
  // T4 轮询返回 Failed：硬失败保留
  {
    const fake = makeFakeCtrl({ poll: 'failed' });
    const env = bootDirect(fake);
    seed(env);
    const r = await env.direct('control', { carId: 'CAR1', cmd: 'LockDoor', pin: PIN });
    check('T4 轮询 Failed 时报执行失败', !r.ok && /车端拒绝/.test(r.message || ''), JSON.stringify(r).slice(0, 120));
  }
  // T5a oprec 非 JSON：日志记 code 与原文片段
  {
    const fake = makeFakeCtrl({ oprec: 'nonjson' });
    const env = bootDirect(fake);
    seed(env);
    const r = await env.direct('oprec', { carId: 'CAR1' });
    const txt = logText(env);
    check('T5a oprec 非 JSON 时失败', !r.ok, JSON.stringify(r).slice(0, 120));
    check('T5a 日志记 code 与原文片段', /oprec fail code=-1/.test(txt) && /502 Bad Gateway/.test(txt), txt.slice(-400));
  }
  // T5b history 失败：日志记返回码
  {
    const fake = makeFakeCtrl({ history: 'fail' });
    const env = bootDirect(fake);
    seed(env);
    const r = await env.direct('history', { carId: 'CAR1', page: 0, pageSize: 20 });
    const txt = logText(env);
    check('T5b history 失败时失败', !r.ok, JSON.stringify(r).slice(0, 120));
    check('T5b 日志记返回码', /history fail code=500/.test(txt), txt.slice(-400));
  }
  // T6 默认总时限防漂移
  {
    const fake = makeFakeCtrl({});
    const env = bootDirect(fake);
    check('T6 控车单步总时限默认 20 秒', env.direct._testGetCtrlDeadline() === 20000, 'deadline=' + env.direct._testGetCtrlDeadline());
    const f = bootF209({});
    check('T6 整单总时限默认 30 秒', f.f209._testGetCtrlTotal() === 30000, 'total=' + f.f209._testGetCtrlTotal());
  }
  // T7 oprec 两次失败就返回 null，不拖 15 秒
  {
    const env = bootF209({ oprec: 'fail' });
    const t0 = Date.now();
    const r = await env.f209.waitRecord('LockDoor', Date.now());
    const ms = Date.now() - t0;
    check('T7 oprec 两次失败就返回 null', r === null && ms < 3000 && env.calls.oprec === 2, 'r=' + r + ' ms=' + ms + ' calls=' + env.calls.oprec);
  }
  // T8 oprec 挂起且有 deadline：返回 timeout，不拖时间
  {
    const env = bootF209({ oprec: 'hang' });
    const t0 = Date.now();
    const r = await env.f209.waitRecord('LockDoor', Date.now(), Date.now() + 1200);
    const ms = Date.now() - t0;
    check('T8 oprec 挂起时按 deadline 返回 timeout', r === 'timeout' && ms < 3000, 'r=' + r + ' ms=' + ms);
  }
  // T9 wrapControl 整单超时：control 挂起时 1200ms 级失败
  {
    const env = bootF209({ control: 'hang' });
    env.f209._testSetCtrlTotal(1200);
    const t0 = Date.now();
    const r = await env.f209.wrapCall('control', { carId: 'CAR1', cmd: 'LockDoor', pin: PIN }, {});
    const ms = Date.now() - t0;
    check('T9 整单 control 挂起时按总时限失败', r && !r.ok && r.message === '控制超时，请检查网络后重试' && ms < 5000, JSON.stringify(r).slice(0, 120) + ' ms=' + ms);
  }
  // T10 wrapControl 正常：control 已下发 + oprec Completed → verdict 成功
  {
    const env = bootF209({ control: 'ok', oprec: 'completed' });
    const r = await env.f209.wrapCall('control', { carId: 'CAR1', cmd: 'LockDoor', pin: PIN }, {});
    check('T10 已下发 + oprec Completed → verdict 成功', r && r.ok && r._verdict === '成功' && r._verdictOk === true, JSON.stringify(r).slice(0, 160));
  }
  // T11 wrapControl：control 已下发 + oprec 失败 → 仍返回已下发，不崩
  {
    const env = bootF209({ control: 'ok', oprec: 'fail' });
    const r = await env.f209.wrapCall('control', { carId: 'CAR1', cmd: 'LockDoor', pin: PIN }, {});
    check('T11 已下发 + oprec 失败 → 仍返回已下发', r && r.ok && r.result === '已下发', JSON.stringify(r).slice(0, 160));
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
