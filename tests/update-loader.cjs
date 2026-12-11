/* 长安远程增量更新启动加载器回归（2.2.0 缓存优先版）：Node vm 跑真实
   public/update-loader.js，假 document/fetch/localStorage，覆盖：
   - L1 无缓存 + 清单挂起 → 立刻走包内版，不等网络
   - L2 缓存里 app.js 新版 → 内联执行缓存，不再下包内 app.js，顺序不变
   - L3 缓存 app.js 执行抛错 → 清缓存并回退包内 app.js
   - L4 清单有新版 → 后台下载写缓存，本次启动不执行新版
   - L5 清单版本不比包内/缓存新 → 不下载任何文件
   - L6 清单两处都拉不到 → 包内版照常启动，不崩
   - L7 缓存 styles/index 生效（style 覆盖、body 替换且剥 script）；
        坏 index 缓存被清、body 不动
   - L8 包内脚本加载挂起 → 5 秒超时后继续加载链
   - L9 后台下载到语法坏的 JS → 不写缓存
   - L10 码云清单失败 → 回退 wwd 清单并完成后台下载
   运行：node tests/update-loader.cjs。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP = path.join(__dirname, '..');
const LOADER_SRC = fs.readFileSync(path.join(APP, 'public', 'update-loader.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LOCAL = ['viewer3d.js', 'tokenvault.js', 'app.js', 'features209.js', 'changan-direct.js', 'userlog.js'];
const GITEE = 'https://gitee.com/xinglyunx/ChangAn-YunKong-XL/releases/download/update/';
const MANIFEST_URL = GITEE + 'manifest.json';
const FALLBACK_URL = 'https://wwd.yxmama.com/app-update/manifest.json';

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond });
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  <-- ' + (extra || '')}`);
}

function manifest(files) {
  const base = {
    'viewer3d.js': 3, 'tokenvault.js': 2, 'app.js': 3, 'features209.js': 218,
    'changan-direct.js': 2, 'userlog.js': 1, 'index.html': 2, 'styles.css': 1,
  };
  const out = { version: '2.2.0', files: {} };
  for (const f of Object.keys(base)) {
    out.files[f] = { v: (files && files[f]) || base[f], url: GITEE + f };
  }
  return JSON.stringify(out);
}

/* routes: url -> {text} | 'reject' | 'hang'。cache: 初始缓存对象或 null。 */
function boot(routes, cache) {
  const appended = [];
  const store = {};
  if (cache) store.ca_upd_cache_v1 = JSON.stringify(cache);
  const fetched = [];
  const body = { _html: 'BUNDLED', set innerHTML(v) { this._html = v; }, get innerHTML() { return this._html; } };
  const ctx = vm.createContext({
    console, setTimeout, clearTimeout,
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    },
    fetch: (url) => {
      fetched.push(url);
      const r = routes[url];
      if (r === 'hang') return new Promise(() => {});
      if (r === 'reject' || r === undefined) return Promise.reject(new Error('net'));
      return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(r.text) });
    },
  });
  ctx.window = ctx;
  ctx.document = {
    body,
    createElement: () => ({ async: true, src: '', textContent: '', id: '', onload: null, onerror: null, parentNode: null }),
    head: {
      appendChild: (el) => {
        appended.push(el);
        if (el.textContent) {
          try { vm.runInContext(el.textContent, ctx); } catch (e) { /* 浏览器里内联脚本抛错只记日志 */ }
        }
      },
    },
  };
  vm.runInContext(LOADER_SRC, ctx);
  return { appended, store, fetched, body, ctx };
}

/* 依次触发已 append 的 src 脚本 onload，直到期望数量。 */
async function pump(booted, expectSrcCount) {
  let fired = 0;
  for (let i = 0; i < 800; i++) {
    await sleep(10);
    const srcs = booted.appended.filter((e) => e.src);
    while (fired < srcs.length) { const el = srcs[fired++]; el.onload && el.onload(); }
    if (srcs.length >= expectSrcCount) return srcs.map((e) => e.src);
  }
  throw new Error('chain stuck, srcs=' + booted.appended.filter((e) => e.src).length);
}

async function main() {
  console.log('== L1 无缓存 + 清单挂起 → 立刻包内版 ==');
  {
    const b = boot({ [MANIFEST_URL]: 'hang', [FALLBACK_URL]: 'hang' }, null);
    check('L1 同步就开始加载包内版', b.appended.filter((e) => e.src).length >= 1);
    const srcs = await pump(b, 6);
    check('L1 全部包内、顺序不变', JSON.stringify(srcs) === JSON.stringify(LOCAL), JSON.stringify(srcs));
  }

  console.log('== L2 缓存 app.js 新版 → 内联执行 ==');
  {
    const cache = { files: { 'app.js': { v: 4, code: 'window.__app_from_cache=3;' } } };
    const b = boot({ [MANIFEST_URL]: 'reject', [FALLBACK_URL]: 'reject' }, cache);
    const srcs = await pump(b, 5);
    check('L2 不再下包内 app.js', JSON.stringify(srcs) === JSON.stringify(LOCAL.filter((f) => f !== 'app.js')), JSON.stringify(srcs));
    check('L2 缓存代码已执行', b.ctx.__app_from_cache === 3);
  }

  console.log('== L3 缓存 app.js 抛错 → 清缓存回退包内 ==');
  {
    const cache = { files: { 'app.js': { v: 4, code: 'throw new Error("boom");' } } };
    const b = boot({ [MANIFEST_URL]: 'reject', [FALLBACK_URL]: 'reject' }, cache);
    const srcs = await pump(b, 6);
    check('L3 回退包内 app.js 且链走完', JSON.stringify(srcs) === JSON.stringify(LOCAL), JSON.stringify(srcs));
    check('L3 坏缓存已清', !JSON.parse(b.store.ca_upd_cache_v1).files['app.js']);
  }

  console.log('== L4 清单新版 → 后台下载写缓存，本次不执行 ==');
  {
    const routes = {
      [MANIFEST_URL]: { text: manifest({ 'features209.js': 219 }) },
      [GITEE + 'features209.js']: { text: 'window.__feat_new=219;' },
    };
    const b = boot(routes, null);
    const srcs = await pump(b, 6);
    await sleep(50);
    check('L4 本次仍走包内版', JSON.stringify(srcs) === JSON.stringify(LOCAL));
    check('L4 新版未在本次执行', b.ctx.__feat_new === undefined);
    const c = JSON.parse(b.store.ca_upd_cache_v1 || '{"files":{}}');
    check('L4 新版已写缓存', c.files['features209.js'] && c.files['features209.js'].v === 219);
    check('L4 只下载变了的文件', b.fetched.filter((u) => u !== MANIFEST_URL).length === 1, JSON.stringify(b.fetched));
  }

  console.log('== L5 清单不新 → 不下载 ==');
  {
    const b = boot({ [MANIFEST_URL]: { text: manifest(null) } }, null);
    await pump(b, 6);
    await sleep(50);
    check('L5 除清单外无下载', b.fetched.length === 1, JSON.stringify(b.fetched));
  }

  console.log('== L6 清单两处失败 → 照常启动 ==');
  {
    const b = boot({ [MANIFEST_URL]: 'reject', [FALLBACK_URL]: 'reject' }, null);
    const srcs = await pump(b, 6);
    check('L6 全部包内', JSON.stringify(srcs) === JSON.stringify(LOCAL));
  }

  console.log('== L7 缓存 styles/index ==');
  {
    const html = '<html><head></head><body><div id="splash"></div><div id="loginPage"></div>' +
      '<div id="app"></div><div id="gatePage"></div><script src="vendor/three.min.js"></script></body></html>';
    const cache = { files: {
      'styles.css': { v: 2, code: '.x{color:red}' },
      'index.html': { v: 3, code: html },
    } };
    const b = boot({ [MANIFEST_URL]: 'reject', [FALLBACK_URL]: 'reject' }, cache);
    await pump(b, 6);
    const st = b.appended.find((e) => e.id === 'ca-hot-css');
    check('L7 缓存样式已注入', !!st && st.textContent.indexOf('color:red') !== -1);
    check('L7 body 已替换且 script 已剥', b.body.innerHTML.indexOf('id="app"') !== -1 && b.body.innerHTML.indexOf('<script') === -1, b.body.innerHTML.slice(0, 80));
  }
  {
    const cache = { files: { 'index.html': { v: 3, code: '<body><div>坏壳</div></body>' } } };
    const b = boot({ [MANIFEST_URL]: 'reject', [FALLBACK_URL]: 'reject' }, cache);
    await pump(b, 6);
    check('L7 坏壳不替换 body', b.body.innerHTML === 'BUNDLED');
    check('L7 坏壳缓存已清', !JSON.parse(b.store.ca_upd_cache_v1).files['index.html']);
  }

  console.log('== L8 包内脚本挂起 → 5 秒超时继续 ==');
  {
    const b = boot({ [MANIFEST_URL]: 'reject', [FALLBACK_URL]: 'reject' }, null);
    const t0 = Date.now();
    // 第一个脚本 viewer3d.js 不触发 onload，其余正常
    let fired = 0;
    const seen = [];
    for (let i = 0; i < 900 && seen.length < 6; i++) {
      await sleep(10);
      const srcs = b.appended.filter((e) => e.src);
      while (fired < srcs.length) {
        const el = srcs[fired++];
        seen.push(el.src);
        if (el.src !== 'viewer3d.js' && el.onload) el.onload();
      }
    }
    const dt = Date.now() - t0;
    check('L8 超时后链继续走完', seen.length === 6, JSON.stringify(seen));
    check('L8 超时约 5 秒', dt >= 4900 && dt < 8000, 'dt=' + dt);
  }

  console.log('== L9 下载到坏 JS → 不写缓存 ==');
  {
    const routes = {
      [MANIFEST_URL]: { text: manifest({ 'app.js': 9 }) },
      [GITEE + 'app.js']: { text: 'var = broken syntax here;;;' },
    };
    const b = boot(routes, null);
    await pump(b, 6);
    await sleep(50);
    const c = JSON.parse(b.store.ca_upd_cache_v1 || '{"files":{}}');
    check('L9 坏 JS 未进缓存', !c.files['app.js']);
  }

  console.log('== L10 码云清单失败 → wwd 兜底 ==');
  {
    const routes = {
      [MANIFEST_URL]: 'reject',
      [FALLBACK_URL]: { text: manifest({ 'userlog.js': 2 }) },
      [GITEE + 'userlog.js']: { text: 'window.__ul_new_version=2;' },
    };
    const b = boot(routes, null);
    await pump(b, 6);
    await sleep(50);
    const c = JSON.parse(b.store.ca_upd_cache_v1 || '{"files":{}}');
    check('L10 兜底清单生效并下载', !!(c.files['userlog.js'] && c.files['userlog.js'].v === 2), JSON.stringify(b.fetched));
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
