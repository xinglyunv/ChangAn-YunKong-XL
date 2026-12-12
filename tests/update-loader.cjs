/* 长安远程增量更新启动加载器回归（2.3.0 设备级控制版）：Node vm 跑真实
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
   - L11 服务端 update=true + Ed25519 验签通过 → 下载切换、pending 待 ready
   - L12 manifest 篡改（签名对不上）→ 拒绝，不下载不回退老清单
   - L13 文件 SHA256 不一致 → 整包拒绝，current 不动
   - L14 新版试过没 ready → 下次启动回滚 previous 并上报
   - L15 全离线 → 包内版启动，设备 UUID 生成并持久化
   - L16 服务端 update=false → 不回退老清单（黑名单/灰度有效）
   运行：node tests/update-loader.cjs。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const nodeCrypto = require('crypto');

const APP = path.join(__dirname, '..');
const LOADER_SRC = fs.readFileSync(path.join(APP, 'public', 'update-loader.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LOCAL = ['viewer3d.js', 'tokenvault.js', 'app.js', 'features209.js', 'changan-direct.js', 'userlog.js', 'fuel-maintenance.js'];
const GITEE = 'https://gitee.com/xinglyunx/ChangAn-YunKong-XL/releases/download/update/';
const MANIFEST_URL = GITEE + 'manifest.json';
const FALLBACK_URL = 'https://wwd.yxmama.com/app-update/manifest.json';
const API = 'https://wwa.yxmama.com/admin/api/update';
const EMBEDDED_PUBKEY = 'MCowBQYDK2VwAyEAEzK9mUxq5zeHsj83DREiuhsVYJwDAgx4T2ikhzLyqtE=';

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond });
  console.log(`  ${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  <-- ' + (extra || '')}`);
}

function manifest(files) {
  const base = {
    'viewer3d.js': 4, 'tokenvault.js': 4, 'app.js': 6, 'features209.js': 220,
    'changan-direct.js': 3, 'userlog.js': 2, 'fuel-maintenance.js': 1, 'index.html': 3, 'styles.css': 2,
  };
  const out = { version: '2.3.0', files: {} };
  for (const f of Object.keys(base)) {
    out.files[f] = { v: (files && files[f]) || base[f], url: GITEE + f };
  }
  return JSON.stringify(out);
}

/* routes: url -> {text}|{json} | 'reject' | 'hang'。cache: 初始缓存对象或 null。
   opts: {store: 预置 localStorage, pubkey: 替换内嵌公钥（验签测试）} */
function boot(routes, cache, opts) {
  const appended = [];
  const store = Object.assign({}, (opts && opts.store) || {});
  if (cache) store.ca_upd_cache_v1 = JSON.stringify(cache);
  const fetched = [];
  const calls = [];
  const body = { _html: 'BUNDLED', set innerHTML(v) { this._html = v; }, get innerHTML() { return this._html; } };
  const ctx = vm.createContext({
    console, setTimeout, clearTimeout,
    crypto: nodeCrypto.webcrypto, TextEncoder, atob, btoa, AbortSignal,
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    },
    fetch: (url, fopts) => {
      fetched.push(url);
      calls.push({ url, method: (fopts && fopts.method) || 'GET', body: fopts && fopts.body ? JSON.parse(fopts.body) : null });
      const r = routes[url];
      if (r === 'hang') return new Promise(() => {});
      if (r === 'reject' || r === undefined) return Promise.reject(new Error('net'));
      const text = r.json !== undefined ? JSON.stringify(r.json) : r.text;
      return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(text), json: () => Promise.resolve(JSON.parse(text)) });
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
  const src = opts && opts.pubkey ? LOADER_SRC.replace(EMBEDDED_PUBKEY, opts.pubkey) : LOADER_SRC;
  vm.runInContext(src, ctx);
  return { appended, store, fetched, calls, body, ctx };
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
    const srcs = await pump(b, 7);
    check('L1 全部包内、顺序不变', JSON.stringify(srcs) === JSON.stringify(LOCAL), JSON.stringify(srcs));
  }

  console.log('== L2 缓存 app.js 新版 → 内联执行 ==');
  {
    const cache = { files: { 'app.js': { v: 7, code: 'window.__app_from_cache=3;' } } };
    const b = boot({ [MANIFEST_URL]: 'reject', [FALLBACK_URL]: 'reject' }, cache);
    const srcs = await pump(b, 6);
    check('L2 不再下包内 app.js', JSON.stringify(srcs) === JSON.stringify(LOCAL.filter((f) => f !== 'app.js')), JSON.stringify(srcs));
    check('L2 缓存代码已执行', b.ctx.__app_from_cache === 3);
  }

  console.log('== L3 缓存 app.js 抛错 → 清缓存回退包内 ==');
  {
    const cache = { files: { 'app.js': { v: 7, code: 'throw new Error("boom");' } } };
    const b = boot({ [MANIFEST_URL]: 'reject', [FALLBACK_URL]: 'reject' }, cache);
    const srcs = await pump(b, 7);
    check('L3 回退包内 app.js 且链走完', JSON.stringify(srcs) === JSON.stringify(LOCAL), JSON.stringify(srcs));
    check('L3 坏缓存已清', !JSON.parse(b.store.ca_upd_cache_v1).files['app.js']);
  }

  console.log('== L4 清单新版 → 后台下载写缓存，本次不执行 ==');
  {
    const routes = {
      [MANIFEST_URL]: { text: manifest({ 'features209.js': 221 }) },
      [GITEE + 'features209.js']: { text: 'window.__feat_new=221;' },
    };
    const b = boot(routes, null);
    const srcs = await pump(b, 7);
    await sleep(50);
    check('L4 本次仍走包内版', JSON.stringify(srcs) === JSON.stringify(LOCAL));
    check('L4 新版未在本次执行', b.ctx.__feat_new === undefined);
    const c = JSON.parse(b.store.ca_upd_cache_v1 || '{"files":{}}');
    check('L4 新版已写缓存', c.files['features209.js'] && c.files['features209.js'].v === 221);
    check('L4 只下载变了的文件', b.fetched.filter((u) => u !== MANIFEST_URL && u.indexOf(API) !== 0).length === 1, JSON.stringify(b.fetched));
  }

  console.log('== L5 清单不新 → 不下载 ==');
  {
    const b = boot({ [MANIFEST_URL]: { text: manifest(null) } }, null);
    await pump(b, 7);
    await sleep(50);
    check('L5 除清单外无下载', b.fetched.filter((u) => u.indexOf(API) !== 0).length === 1, JSON.stringify(b.fetched));
  }

  console.log('== L6 清单两处失败 → 照常启动 ==');
  {
    const b = boot({ [MANIFEST_URL]: 'reject', [FALLBACK_URL]: 'reject' }, null);
    const srcs = await pump(b, 7);
    check('L6 全部包内', JSON.stringify(srcs) === JSON.stringify(LOCAL));
  }

  console.log('== L7 缓存 styles/index ==');
  {
    const html = '<html><head></head><body><div id="splash"></div><div id="loginPage"></div>' +
      '<div id="app"></div><div id="gatePage"></div><script src="vendor/three.min.js"></script></body></html>';
    const cache = { files: {
      'styles.css': { v: 3, code: '.x{color:red}' },
      'index.html': { v: 4, code: html },
    } };
    const b = boot({ [MANIFEST_URL]: 'reject', [FALLBACK_URL]: 'reject' }, cache);
    await pump(b, 7);
    const st = b.appended.find((e) => e.id === 'ca-hot-css');
    check('L7 缓存样式已注入', !!st && st.textContent.indexOf('color:red') !== -1);
    check('L7 body 已替换且 script 已剥', b.body.innerHTML.indexOf('id="app"') !== -1 && b.body.innerHTML.indexOf('<script') === -1, b.body.innerHTML.slice(0, 80));
  }
  {
    const cache = { files: { 'index.html': { v: 4, code: '<body><div>坏壳</div></body>' } } };
    const b = boot({ [MANIFEST_URL]: 'reject', [FALLBACK_URL]: 'reject' }, cache);
    await pump(b, 7);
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
    for (let i = 0; i < 900 && seen.length < 7; i++) {
      await sleep(10);
      const srcs = b.appended.filter((e) => e.src);
      while (fired < srcs.length) {
        const el = srcs[fired++];
        seen.push(el.src);
        if (el.src !== 'viewer3d.js' && el.onload) el.onload();
      }
    }
    const dt = Date.now() - t0;
    check('L8 超时后链继续走完', seen.length === 7, JSON.stringify(seen));
    check('L8 超时约 5 秒', dt >= 4900 && dt < 8000, 'dt=' + dt);
  }

  console.log('== L9 下载到坏 JS → 不写缓存 ==');
  {
    const routes = {
      [MANIFEST_URL]: { text: manifest({ 'app.js': 9 }) },
      [GITEE + 'app.js']: { text: 'var = broken syntax here;;;' },
    };
    const b = boot(routes, null);
    await pump(b, 7);
    await sleep(50);
    const c = JSON.parse(b.store.ca_upd_cache_v1 || '{"files":{}}');
    check('L9 坏 JS 未进缓存', !c.files['app.js']);
  }

  console.log('== L10 码云清单失败 → wwd 兜底 ==');
  {
    const routes = {
      [MANIFEST_URL]: 'reject',
      [FALLBACK_URL]: { text: manifest({ 'userlog.js': 3 }) },
      [GITEE + 'userlog.js']: { text: 'window.__ul_new_version=2;' },
    };
    const b = boot(routes, null);
    await pump(b, 7);
    await sleep(50);
    const c = JSON.parse(b.store.ca_upd_cache_v1 || '{"files":{}}');
    check('L10 兜底清单生效并下载', !!(c.files['userlog.js'] && c.files['userlog.js'].v === 3), JSON.stringify(b.fetched));
  }


  /* ---------- 设备级控制：签名 / SHA / 回滚 / 离线 ---------- */
  const kp = nodeCrypto.generateKeyPairSync('ed25519');
  const pubB64 = kp.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const canonical = (v) => {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  };
  const sha = (t) => nodeCrypto.createHash('sha256').update(t).digest('hex');
  function signedManifest(code, shaOverride) {
    const m = { version: '2.3.1', files: { 'app.js': { v: 7, url: GITEE + 'app.js', sha256: shaOverride || sha(code) } } };
    m.signature = nodeCrypto.sign(null, Buffer.from(canonical(m)), kp.privateKey).toString('base64');
    return m;
  }
  const serverRoutes = (manifestObj, code) => ({
    [API + '/device/register']: { json: { deviceToken: 'tok-test' } },
    [API + '/check']: { json: { update: true, manifest: manifestObj } },
    [API + '/report']: { json: { ok: true } },
    [GITEE + 'app.js']: { text: code },
  });

  console.log('== L11 服务端验签通过 → 下载切换 ==');
  {
    const code = 'window.__app_new_version=7;';
    const b = boot(serverRoutes(signedManifest(code), code), null, { pubkey: pubB64 });
    await pump(b, 7);
    await sleep(150);
    const c = JSON.parse(b.store.ca_upd_cache_v1 || '{"files":{}}');
    check('L11 新版已切换进 current', !!(c.files['app.js'] && c.files['app.js'].v === 7), JSON.stringify(b.fetched));
    const st = JSON.parse(b.store.ca_upd_state_v1 || '{}');
    check('L11 pending 待 ready 握手', !!(st.pending && st.pending.hotVersion === '2.3.1' && st.pending.attempted === false));
    check('L11 注册+check 字段齐全', (() => {
      const reg = b.calls.find((x) => x.url === API + '/device/register');
      const chk = b.calls.find((x) => x.url === API + '/check');
      return reg && chk && reg.body.deviceId && chk.body.deviceToken === 'tok-test'
        && chk.body.appVersion === '2.3.0' && chk.body.loaderVersion === '2.0.0' && chk.body.channel === 'stable';
    })(), JSON.stringify(b.calls));
    check('L11 设备 UUID 已持久化', !!b.store.changan_device_id);
    b.ctx.__caUpdateReady();
    const st2 = JSON.parse(b.store.ca_upd_state_v1 || '{}');
    check('L11 ready 握手清 pending', !st2.pending && st2.readyHotVersion === '2.3.1');
  }

  console.log('== L12 manifest 篡改 → 拒绝 ==');
  {
    const code = 'window.__app_new_version=7;';
    const m = signedManifest(code);
    m.files['app.js'].v = 99; // 签名后篡改
    const b = boot(serverRoutes(m, code), null, { pubkey: pubB64 });
    await pump(b, 7);
    await sleep(150);
    check('L12 篡改后不下载文件', !b.fetched.includes(GITEE + 'app.js'), JSON.stringify(b.fetched));
    check('L12 不回退老清单', !b.fetched.includes(MANIFEST_URL));
    check('L12 已上报 verify_failed', b.calls.some((x) => x.url === API + '/report' && x.body.event === 'verify_failed'));
  }

  console.log('== L13 SHA256 不一致 → 整包拒绝 ==');
  {
    const code = 'window.__app_new_version=7;';
    const m = signedManifest(code, sha('别的代码'));
    const b = boot(serverRoutes(m, code), null, { pubkey: pubB64 });
    await pump(b, 7);
    await sleep(150);
    const c = JSON.parse(b.store.ca_upd_cache_v1 || '{"files":{}}');
    check('L13 SHA 不一致不进 current', !c.files['app.js']);
    check('L13 已上报 sha_mismatch', b.calls.some((x) => x.url === API + '/report' && x.body.event === 'sha_mismatch'));
  }

  console.log('== L14 新版没 ready → 回滚 previous ==');
  {
    const store = {
      changan_device_id: 'dev-rollback-1', changan_device_token: 'tok-test',
      ca_upd_state_v1: JSON.stringify({ hotVersion: '2.3.1', pending: { hotVersion: '2.3.1', attempted: true } }),
      ca_upd_prev_v1: JSON.stringify({ files: { 'app.js': { v: 7, code: 'window.__app_prev=1;' } }, hotVersion: '2.3.0' }),
    };
    const cache = { files: { 'app.js': { v: 8, code: 'window.__app_bad=1;' } } };
    const b = boot({ [API + '/check']: { json: { update: false } }, [API + '/report']: { json: { ok: true } } }, cache, { store });
    const srcs = await pump(b, 6);
    await sleep(100);
    check('L14 回滚后执行 previous 版', b.ctx.__app_prev === 1 && b.ctx.__app_bad === undefined);
    check('L14 回滚版不下包内 app.js', !srcs.includes('app.js'), JSON.stringify(srcs));
    check('L14 已上报 rollback', b.calls.some((x) => x.url === API + '/report' && x.body.event === 'rollback'));
    const st = JSON.parse(b.store.ca_upd_state_v1 || '{}');
    check('L14 pending 已清', !st.pending);
  }

  console.log('== L15 全离线 → 包内版 + UUID 持久化 ==');
  {
    const b = boot({}, null);
    const srcs = await pump(b, 7);
    await sleep(50);
    check('L15 离线全部包内', JSON.stringify(srcs) === JSON.stringify(LOCAL));
    check('L15 设备 UUID 已生成', /^[0-9a-f-]{36}$/.test(b.store.changan_device_id || ''), b.store.changan_device_id);
  }

  console.log('== L16 update=false → 不回退老清单 ==');
  {
    const store = { changan_device_id: 'dev-1', changan_device_token: 'tok-test' };
    const b = boot({ [API + '/check']: { json: { update: false } } }, null, { store });
    await pump(b, 7);
    await sleep(100);
    check('L16 未拉老清单', !b.fetched.includes(MANIFEST_URL) && !b.fetched.includes(FALLBACK_URL), JSON.stringify(b.fetched));
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
