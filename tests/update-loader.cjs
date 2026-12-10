/* 长安远程 2.1.9 增量更新启动加载器回归：Node vm 跑真实
   public/update-loader.js，假 document/fetch，覆盖：
   - L1 清单里 app.js 新版本 → 只 app.js 走服务端，其余走本地，顺序不变
   - L2 清单拉不到（fetch 拒绝）→ 全部走本地，不阻塞
   - L3 清单挂起 → 3 秒超时后全部走本地
   - L4 服务端文件加载失败 → 该文件回退本地，其余继续
   - L5 清单 JSON 损坏 → 全部走本地
   - L6 清单版本与包内相同 → 全部走本地
   - L7 服务端文件加载挂起（onload/onerror 都不触发）→ 5 秒超时后回退本地
   运行：node tests/update-loader.cjs。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP = path.join(__dirname, '..');
const LOADER_SRC = fs.readFileSync(path.join(APP, 'public', 'update-loader.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond });
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  <-- ' + (extra || '')}`);
}

const LOCAL = ['viewer3d.js', 'tokenvault.js', 'app.js', 'features209.js', 'changan-direct.js', 'userlog.js'];
const APP_SERVER = 'https://wwd.yxmama.com/app-update/app.js?v=3';
const MANIFEST_NEW_APP = {
  version: '2.1.9',
  files: {
    'viewer3d.js': { v: 3, url: 'https://wwd.yxmama.com/app-update/viewer3d.js?v=3' },
    'tokenvault.js': { v: 2, url: 'https://wwd.yxmama.com/app-update/tokenvault.js?v=2' },
    'app.js': { v: 3, url: APP_SERVER },
    'features209.js': { v: 217, url: 'https://wwd.yxmama.com/app-update/features209.js?v=217' },
    'changan-direct.js': { v: 1, url: 'https://wwd.yxmama.com/app-update/changan-direct.js?v=1' },
    'userlog.js': { v: 1, url: 'https://wwd.yxmama.com/app-update/userlog.js?v=1' },
  },
};

/* 在 vm 里跑 loader：假 document 只记录 append 的 script，fetch 由 mode 控制。 */
function bootLoader(mode) {
  const appended = [];
  const fakeDoc = {
    createElement: () => ({ async: true, src: '', onload: null, onerror: null }),
    head: { appendChild: (el) => { appended.push(el); } },
  };
  const ctx = vm.createContext({
    document: fakeDoc,
    setTimeout, clearTimeout, console,
    __mode: mode,
    __manifest: MANIFEST_NEW_APP,
  });
  const setup = `
    function fetch(url, opts) {
      if (__mode === 'reject') return Promise.reject(new Error('Network request failed'));
      if (__mode === 'hang') return new Promise(function () {});
      if (__mode === 'badjson') return Promise.resolve({ json: function () { return Promise.reject(new Error('bad json')); } });
      return Promise.resolve({ json: function () { return Promise.resolve(__manifest); } });
    }
  `;
  vm.runInContext(setup, ctx);
  vm.runInContext(LOADER_SRC, ctx);
  return { appended, ctx };
}

/* 依次触发已 append 脚本的 onload/onerror，直到 6 个都加载完。fire(el) 返回 'ok'|'err'。 */
async function pumpAll(appended, fire) {
  let fired = 0;
  for (let i = 0; i < 600; i++) {
    await sleep(10);
    while (fired < appended.length) {
      const el = appended[fired++];
      if (fire(el) === 'err') el.onerror && el.onerror();
      else el.onload && el.onload();
    }
    if (appended.length >= 6) return appended.map((e) => e.src);
  }
  throw new Error('loader did not append 6 scripts, got ' + appended.length);
}

async function main() {
  console.log('== L1 清单 app.js 新版本 → 只 app.js 走服务端 ==');
  {
    const { appended } = bootLoader('ok');
    const srcs = await pumpAll(appended, () => 'ok');
    const expect = ['viewer3d.js', 'tokenvault.js', APP_SERVER, 'features209.js', 'changan-direct.js', 'userlog.js'];
    check('L1 顺序与地址正确', JSON.stringify(srcs) === JSON.stringify(expect), JSON.stringify(srcs));
  }

  console.log('== L2 清单拉不到 → 全部走本地 ==');
  {
    const { appended } = bootLoader('reject');
    const srcs = await pumpAll(appended, () => 'ok');
    check('L2 全部本地', JSON.stringify(srcs) === JSON.stringify(LOCAL), JSON.stringify(srcs));
  }

  console.log('== L3 清单挂起 → 3 秒超时后全部走本地 ==');
  {
    const t0 = Date.now();
    const { appended } = bootLoader('hang');
    await sleep(500);
    check('L3 500ms 内不阻塞、不加载', appended.length === 0, 'appended=' + appended.length);
    const srcs = await pumpAll(appended, () => 'ok');
    const dt = Date.now() - t0;
    check('L3 超时后全部本地', JSON.stringify(srcs) === JSON.stringify(LOCAL), JSON.stringify(srcs));
    check('L3 超时约 3 秒', dt >= 2900 && dt < 6000, 'dt=' + dt);
  }

  console.log('== L4 服务端文件加载失败 → 回退本地 ==');
  {
    const { appended } = bootLoader('ok');
    const srcs = await pumpAll(appended, (el) => (el.src === APP_SERVER ? 'err' : 'ok'));
    const expect = ['viewer3d.js', 'tokenvault.js', APP_SERVER, 'app.js', 'features209.js', 'changan-direct.js', 'userlog.js'];
    check('L4 app.js 服务端失败后回退本地并继续', JSON.stringify(srcs) === JSON.stringify(expect), JSON.stringify(srcs));
  }

  console.log('== L5 清单 JSON 损坏 → 全部走本地 ==');
  {
    const { appended } = bootLoader('badjson');
    const srcs = await pumpAll(appended, () => 'ok');
    check('L5 全部本地', JSON.stringify(srcs) === JSON.stringify(LOCAL), JSON.stringify(srcs));
  }

  console.log('== L6 清单版本与包内相同 → 全部走本地 ==');
  {
    const appended = [];
    const manifestSame = JSON.parse(JSON.stringify(MANIFEST_NEW_APP));
    manifestSame.files['app.js'].v = 2; // 与包内 BUNDLED app=2 相同 → 全部走本地
    const ctx = vm.createContext({
      document: { createElement: () => ({ async: true, src: '', onload: null, onerror: null }), head: { appendChild: (el) => { appended.push(el); } } },
      setTimeout, clearTimeout, console,
      __manifest: manifestSame,
    });
    vm.runInContext('function fetch(url, opts) { return Promise.resolve({ json: function () { return Promise.resolve(__manifest); } }); }', ctx);
    vm.runInContext(LOADER_SRC, ctx);
    const srcs = await pumpAll(appended, () => 'ok');
    check('L6 全部本地', JSON.stringify(srcs) === JSON.stringify(LOCAL), JSON.stringify(srcs));
  }

  console.log('== L7 服务端文件加载挂起 → 5 秒超时后回退本地 ==');
  {
    const t0 = Date.now();
    const { appended } = bootLoader('ok');
    // 只放行本地脚本，服务端 app.js 那个 el 永远不触发 onload/onerror（模拟 hang）
    let fired = 0;
    for (let i = 0; i < 1200; i++) {
      await sleep(10);
      while (fired < appended.length) {
        const el = appended[fired++];
        if (el.src === APP_SERVER) continue; // hang：不触发
        el.onload && el.onload();
      }
      if (appended.length >= 7) break; // 6 个 + 1 个回退
    }
    const dt = Date.now() - t0;
    const srcs = appended.map((e) => e.src);
    const expect = ['viewer3d.js', 'tokenvault.js', APP_SERVER, 'app.js', 'features209.js', 'changan-direct.js', 'userlog.js'];
    check('L7 挂起的服务端文件超时回退本地并继续', JSON.stringify(srcs) === JSON.stringify(expect), JSON.stringify(srcs));
    check('L7 超时约 5 秒', dt >= 4900 && dt < 9000, 'dt=' + dt);
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nupdate-loader: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length) { process.exitCode = 1; }
}

main().catch((e) => { console.error(e); process.exit(1); });
