/* 用户诊断日志回归：Node 跑真实 public/userlog.js，jsdom 提供 DOM，
   Capacitor Preferences 桩成可捕获的假插件。
   覆盖：脱敏（token/验证码/VIN/手机号/坐标/密码绝不进日志原文）、
   缓冲区上限（300 条 / 约 100KB，超了丢最旧的）、导出文本可读
   （带时间戳和分类）、启动信息不带敏感值、清空、持久化与 Preferences 镜像。
   运行：node tests/user-log.cjs（需 tests/node_modules/jsdom）。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');

const APP = path.join(__dirname, '..');
const LOG_SRC = fs.readFileSync(path.join(APP, 'public', 'userlog.js'), 'utf8');

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond });
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  <-- ' + (extra || '')}`);
}

/* ---------- 起一个干净的 jsdom + 新加载的 userlog.js ---------- */
function boot(opts) {
  opts = opts || {};
  const html = '<!DOCTYPE html><html><body>' +
    '<div id="toast" class="toast hidden"></div>' +
    '<button id="exportLogBtn">导出</button>' +
    '<button id="clearLogBtn">清空</button></body></html>';
  const dom = new JSDOM(html, { url: 'https://localhost/' });
  const w = dom.window;
  // 假 CA 状态：带敏感值，断言日志里绝不能出现原文
  w.CA = {
    v: '2.1.4',
    st: {
      phone: '13812345678',
      token: 'SECRET-TOKEN-XYZ',
      refreshToken: 'SECRET-RT-ABC',
      carId: 'CAR001',
      cars: [{ carId: 'CAR001', seriesCode: 'C236' }],
    },
    key: function (c) { return (c && c.seriesCode) || ''; },
  };
  const prefCalls = { get: [], set: [] };
  const prefValue = opts.prefValue || null;
  w.Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => 'ios',
    Plugins: {
      Preferences: {
        get: async (o) => { prefCalls.get.push(o.key); return prefValue ? { value: prefValue } : {}; },
        set: async (o) => { prefCalls.set.push(o.key); return {}; },
        remove: async (o) => { prefCalls.set.push('rm:' + o.key); return {}; },
      },
    },
  };
  const sandbox = {
    window: w,
    localStorage: w.localStorage,
    document: w.document,
    navigator: w.navigator,
    File: w.File,
    setTimeout, clearTimeout, Promise, JSON, Math, Date, console,
  };
  vm.createContext(sandbox);
  vm.runInContext(LOG_SRC, sandbox);
  return { dom, w, log: w.CAULOG, ls: w.localStorage, prefCalls };
}

async function main() {
  // T1 token 类字段值绝不进日志
  {
    const env = boot();
    const out = env.log.scrub({ access_token: 'SECRET123', refresh_token: 'RT-XYZ', secret: 'S3CR3T' });
    const s = JSON.stringify(out);
    check('T1 token/secret 字段值被脱敏', !/SECRET123|RT-XYZ|S3CR3T/.test(s) && /已脱敏/.test(s), s);
  }
  // T2 短信验证码被脱敏，接口返回码保留
  {
    const env = boot();
    const a = env.log.scrub({ code: '123456' });
    const b = env.log.scrub({ code: 2 });
    const c = env.log.scrub({ code: '2' });
    check('T2 6 位验证码被脱敏', JSON.stringify(a).indexOf('123456') === -1 && /已脱敏/.test(JSON.stringify(a)), JSON.stringify(a));
    check('T2 接口返回码 2 保留', b.code === 2 && c.code === '2', JSON.stringify(b) + JSON.stringify(c));
  }
  // T3 手机号打码
  {
    const env = boot();
    const out = env.log.scrub('手机号 13812345678 打来');
    check('T3 手机号打码 138****5678', !/13812345678/.test(out) && /138\*\*\*\*5678/.test(out), out);
  }
  // T4 VIN 打码
  {
    const env = boot();
    const out = env.log.scrub('VIN LSVNV1332N2186789 查车');
    check('T4 VIN 打码不留原文', !/LSVNV1332N2186789/.test(out) && /LSV\*\*\*\*6789/.test(out), out);
  }
  // T5 坐标被略去
  {
    const env = boot();
    const out = env.log.scrub({ gcjLat: 39.9042, gcjLng: 116.4074, addr: '北京' });
    const s = JSON.stringify(out);
    check('T5 经纬度被略去', !/39\.9042|116\.4074/.test(s) && /坐标已略/.test(s) && /北京/.test(s), s);
  }
  // T6 密码/PIN 被脱敏
  {
    const env = boot();
    const out = env.log.scrub({ password: 'p@ssw0rd', pin: '1234', PassWord: 'x' });
    const s = JSON.stringify(out);
    check('T6 密码/PIN 被脱敏', !/p@ssw0rd|1234/.test(s) && /已脱敏/.test(s), s);
  }
  // T7 调用记录记动作/耗时/返回码
  {
    const env = boot();
    env.log.clear();
    env.log.call('cars', 123, { ok: true, code: 0 });
    env.log.call('cars', 50, { ok: false, code: 2, message: 'token expired' });
    const t = env.log.exportText();
    check('T7 调用记动作耗时返回码', /cars 123ms ok code=0/.test(t) && /cars 50ms fail code=2/.test(t) && /token expired/.test(t), t.slice(0, 400));
  }
  // T8 调用返回里的 token 形值被脱敏
  {
    const env = boot();
    env.log.clear();
    env.log.call('login', 10, { ok: false, message: 'token=abc123secret&refresh_token=RT999' });
    const t = env.log.exportText();
    check('T8 返回报文里的 token 值被脱敏', !/abc123secret|RT999/.test(t) && /已脱敏/.test(t), t.slice(0, 400));
  }
  // T9 300 条上限，超了丢最旧的
  {
    const env = boot();
    env.log.clear();
    for (let i = 0; i < 350; i++) env.log.log('call', '第' + i + '条');
    const n = env.log.count();
    const t = env.log.exportText();
    check('T9 超 300 条丢最旧', n <= 300 && !/第0条/.test(t) && /第349条/.test(t), 'count=' + n);
  }
  // T10 约 100KB 上限
  {
    const env = boot();
    env.log.clear();
    const big = 'x'.repeat(500);
    for (let i = 0; i < 300; i++) env.log.log('call', big + i);
    const raw = env.ls.getItem('changan_userlog') || '';
    check('T10 约 100KB 上限', raw.length <= 102400 + 2048 && env.log.count() < 300, 'bytes=' + raw.length + ' count=' + env.log.count());
  }
  // T11 导出文本可读：标题、时间戳、分类
  {
    const env = boot();
    env.log.clear();
    env.log.log('boot', '启动测试');
    env.log.call('cars', 5, { ok: true, code: 0 });
    const t = env.log.exportText();
    check('T11 导出带标题时间戳分类', /长安远程诊断日志/.test(t) && /\[\d\d-\d\d \d\d:\d\d:\d\d\]\[boot\]/.test(t) && /\[\d\d-\d\d \d\d:\d\d:\d\d\]\[call\]/.test(t), t.slice(0, 300));
  }
  // T12 启动信息不带敏感原文
  {
    const env = boot();
    const t = env.log.exportText();
    check('T12 启动不带 token 原文与完整手机号', !/SECRET-TOKEN-XYZ|SECRET-RT-ABC|13812345678/.test(t) && /138\*\*\*\*5678/.test(t) && /v2\.1\.4/.test(t) && /ios/.test(t), t.slice(0, 500));
  }
  // T13 清空
  {
    const env = boot();
    env.log.log('call', '待清空的记录 SECRET-MARK');
    env.log.clear();
    const t = env.log.exportText();
    check('T13 清空后旧记录消失', !/SECRET-MARK/.test(t) && /日志已清空/.test(t), t.slice(0, 300));
  }
  // T14 持久化：写 localStorage，Preferences 镜像被调
  {
    const env = boot();
    env.log.clear();
    env.log.log('call', '持久化测试');
    const raw = env.ls.getItem('changan_userlog') || '';
    check('T14 写 localStorage', /持久化测试/.test(raw), raw.slice(0, 200));
    check('T14 Preferences 镜像被调', env.prefCalls.set.indexOf('changan_userlog') !== -1, JSON.stringify(env.prefCalls.set));
  }
  // T14b 重启恢复：种好数据再加载模块
  {
    const seed = JSON.stringify([{ t: Date.now(), c: 'call', m: '重启前记录' }]);
    const dom = new JSDOM('<!DOCTYPE html><html><body><div id="toast" class="toast hidden"></div></body></html>', { url: 'https://localhost/' });
    const w = dom.window;
    w.CA = { v: '2.1.4', st: {}, key: function () { return ''; } };
    w.localStorage.setItem('changan_userlog', seed);
    const sandbox = {
      window: w, localStorage: w.localStorage, document: w.document,
      navigator: w.navigator, File: w.File,
      setTimeout, clearTimeout, Promise, JSON, Math, Date, console,
    };
    vm.createContext(sandbox);
    vm.runInContext(LOG_SRC, sandbox);
    const t = w.CAULOG.exportText();
    check('T14b 重启后读到旧日志', /重启前记录/.test(t), t.slice(0, 300));
  }
  // T15 导出按钮与清空按钮已接线（点清空真的清）
  {
    const env = boot();
    env.log.log('call', '按钮测试记录');
    const btn = env.w.document.getElementById('clearLogBtn');
    btn.click();
    const t = env.log.exportText();
    check('T15 清空按钮已接线', !/按钮测试记录/.test(t), t.slice(0, 200));
  }
  // T16 localStorage 为空时 Preferences 旧记录异步回来，与已记的启动记录合并，不覆盖
  {
    const old = JSON.stringify([{ t: Date.now() - 60000, c: 'call', m: '上次启动的旧记录' }]);
    const env = boot({ prefValue: old });
    // 等 Preferences.get 的 .then 微任务跑完（合并 + 写回）
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    const t = env.log.exportText();
    check('T16 Preferences 旧记录合并且启动记录不丢', /上次启动的旧记录/.test(t) && /启动/.test(t), t.slice(0, 400));
  }

  const bad = results.filter((r) => !r.ok);
  console.log(`\n总计：${results.length - bad.length}/${results.length} 通过`);
  if (bad.length) { console.log('失败：' + bad.map((r) => r.name).join('；')); process.exitCode = 1; }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
