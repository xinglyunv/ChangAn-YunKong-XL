/* 增量更新启动加载器 v2（随 2.3.0 包，loaderVersion 2.0.0）：
   启动不等网络：先用本地缓存（上次后台下好的新版）或包内版立刻进界面，
   更新检查全部放后台，下次启动生效。离线、超时、服务端不可达都不影响
   启动，永不白屏；7 秒硬上限在 app.js，本文件不阻塞冷启动。
   设备级控制：首次启动生成设备 UUID 存 Capacitor Preferences（无
   Capacitor 时 localStorage 兜底），后台向管理后台注册拿 deviceToken，
   再 POST check 汇报版本，服务端先比版本再查设备权限，客户端只执行
   决策：update=false 继续用当前版（不回退老清单，黑名单/灰度才有效）；
   update=true 用返回的 manifest 下载。服务端不可达才回退码云固定清单
   老流程，保证不断更。
   安全：manifest 带 Ed25519 签名（公钥内嵌，签名覆盖去掉 signature 后
   键排序规范化 JSON），每文件 SHA256 校验，不一致拒绝整包。WebView
   不支持 Ed25519 时降级为只验 SHA256 并上报记录（见汇报）。
   原子切换：新文件先写 staging，全部校验通过才切 current 并保留
   previous；新版首次启动 app.js 跑通后写 ready 标记，下次启动发现
   上版试过却没 ready 就回滚 previous 并上报。下载/校验/切换/回滚
   都上报 report。老缓存 ca_upd_cache_v1 格式不变，直接兼容。
   热更新名单：7 个 JS（含加油/保养 fuel-maintenance.js，老安装靠热更新拿到）
   + index.html + styles.css。加载器本身不能热更新
   自己（自举问题），改加载器仍须发包；index 壳从缓存替换 body 前先校验
   关键节点齐全，校验不过就用包内版；styles 从缓存以 <style> 覆盖包内版。
   缓存 JS 执行后用标记位验活：执行中途抛错（标记没置上）就清掉该缓存
   并回退包内文件继续加载链。单个包内脚本加载 5 秒没回也算失败并继续
   下一步（<script> 标签本身没有超时，国内网络下可能卡死加载链）。
   包内版本：改了哪个文件就把 BUNDLED 里对应数字 +1，且必须大于已推送
   的热更新版本，否则旧缓存会盖住新包（2.3.0 已按此抬齐）。 */
(function () {
  var LOADER_VERSION = '2.0.0';
  var APP_VERSION = '2.3.0';
  var API = 'https://wwa.yxmama.com/admin/api/update';
  var MANIFEST = 'https://gitee.com/xinglyunx/ChangAn-YunKong-XL/releases/download/update/manifest.json';
  var MANIFEST_FALLBACK = 'https://wwd.yxmama.com/app-update/manifest.json';
  /* Ed25519 公钥（SPKI DER base64），私钥只在发布端，见 docs/update-public-key.txt */
  var PUBKEY_SPKI_B64 = 'MCowBQYDK2VwAyEAEzK9mUxq5zeHsj83DREiuhsVYJwDAgx4T2ikhzLyqtE=';
  var SCRIPT_TIMEOUT = 5000;
  var FETCH_TIMEOUT = 8000;
  var CACHE_KEY = 'ca_upd_cache_v1';       // current：{files:{名:{v,code}}}
  var PREV_KEY = 'ca_upd_prev_v1';         // previous 快照（回滚用）
  var STAGING_KEY = 'ca_upd_staging_v1';   // staging 暂存（校验全过才切）
  var STATE_KEY = 'ca_upd_state_v1';       // {hotVersion,pending:{hotVersion,attempted},readyHotVersion}
  var DEVICE_KEY = 'changan_device_id'; // 与 app.js/tokenvault/加油保养共用同一设备身份
  var TOKEN_KEY = 'changan_device_token';
  var BUNDLED = { viewer3d: 4, tokenvault: 4, app: 6, features209: 220, direct: 3, userlog: 2, fuel: 1, html: 3, css: 2 };
  var FILES = [{ k: 'viewer3d', f: 'viewer3d.js', src: 'viewer3d.js', t: 'js' }, { k: 'tokenvault', f: 'tokenvault.js', src: 'tokenvault.js', t: 'js' }, { k: 'app', f: 'app.js', src: 'app.js', t: 'js' }, { k: 'features209', f: 'features209.js', src: 'features209.js', t: 'js' }, { k: 'direct', f: 'changan-direct.js', src: 'changan-direct.js', t: 'js' }, { k: 'userlog', f: 'userlog.js', src: 'userlog.js', t: 'js' }, { k: 'fuel', f: 'fuel-maintenance.js', src: 'fuel-maintenance.js', t: 'js' }, { k: 'html', f: 'index.html', src: 'index.html', t: 'html' }, { k: 'css', f: 'styles.css', src: 'styles.css', t: 'css' }];

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function readJSON(k, dft) {
    try { var v = JSON.parse(lsGet(k) || 'null'); if (v && typeof v === 'object') return v; } catch (e) {}
    return dft;
  }
  function readCache() {
    var c = readJSON(CACHE_KEY, null);
    if (c && c.files && typeof c.files === 'object') return c;
    return { files: {} };
  }
  function writeCache(c) { lsSet(CACHE_KEY, JSON.stringify(c)); }
  var cache = readCache();
  var state = readJSON(STATE_KEY, {});
  function writeState() { lsSet(STATE_KEY, JSON.stringify(state)); }

  /* ---------- 启动健康握手与回滚（同步、本地，不等网络） ---------- */
  var rolledBack = null;
  if (state.pending && state.pending.hotVersion) {
    if (state.readyHotVersion === state.pending.hotVersion) {
      delete state.pending; writeState(); // 上版已确认健康
    } else if (state.pending.attempted) {
      // 上次启动试过新版却没写 ready：回滚 previous，本次就用回滚版
      var prev = readJSON(PREV_KEY, null);
      cache = (prev && prev.files) ? prev : { files: {} };
      writeCache(cache);
      rolledBack = state.pending.hotVersion;
      state.hotVersion = (prev && prev.hotVersion) || state.hotVersion;
      delete state.pending; writeState();
      lsDel(STAGING_KEY);
    } else {
      state.pending.attempted = true; writeState(); // 本次是新版第一次启动，给它机会写 ready
    }
  }
  /* app.js 启动成功后调用：确认当前热更新版本健康 */
  window.__caUpdateReady = function () {
    if (state.pending && state.pending.hotVersion) {
      state.readyHotVersion = state.pending.hotVersion;
      delete state.pending; writeState();
    } else if (state.hotVersion) {
      state.readyHotVersion = state.hotVersion; writeState();
    }
  };

  /* 本次启动只认启动瞬间已有的缓存：后台刚下好的新版不许半路插队执行，
     统一等下次启动，避免同一启动里新旧文件混搭。 */
  var execFiles = JSON.parse(JSON.stringify(cache.files));
  function cachedNewer(f) {
    var e = execFiles[f.f];
    if (e && typeof e.v === 'number' && e.v > (BUNDLED[f.k] || 0) && typeof e.code === 'string' && e.code) return e;
    return null;
  }
  function dropCache(fname) {
    delete execFiles[fname];
    if (cache.files[fname]) { delete cache.files[fname]; writeCache(cache); }
  }

  /* 缓存的 styles.css：以 <style> 追加到 head 末尾，同权重下后者胜出 */
  function applyCachedCss() {
    for (var i = 0; i < FILES.length; i++) {
      var f = FILES[i];
      if (f.t !== 'css') continue;
      var e = cachedNewer(f);
      if (!e) return;
      try {
        var st = document.createElement('style');
        st.id = 'ca-hot-css';
        st.textContent = e.code;
        document.head.appendChild(st);
      } catch (err) { dropCache(f.f); }
      return;
    }
  }

  /* 缓存的 index.html：只取 body 内容（剥掉全部 script 标签），关键节点
     齐全才替换；此时 app.js 还没加载、没人绑事件，替换是安全的。 */
  function applyCachedHtml() {
    for (var i = 0; i < FILES.length; i++) {
      var f = FILES[i];
      if (f.t !== 'html') continue;
      var e = cachedNewer(f);
      if (!e) return;
      try {
        var m = e.code.match(/<body[^>]*>([\s\S]*)<\/body>/i);
        var body = m ? m[1] : '';
        body = body.replace(/<script[\s\S]*?<\/script>/gi, '');
        var need = ['id="splash"', 'id="loginPage"', 'id="app"', 'id="gatePage"'];
        for (var j = 0; j < need.length; j++) {
          if (body.indexOf(need[j]) === -1 && body.indexOf(need[j].replace(/"/g, "'")) === -1) throw new Error('shell check');
        }
        document.body.innerHTML = body;
      } catch (err) { dropCache(f.f); }
      return;
    }
  }

  function loadSrc(src, done) {
    var s = document.createElement('script');
    var settled = false;
    var timer = setTimeout(function () {
      if (settled) return;
      settled = true;
      try { if (s.parentNode) s.parentNode.removeChild(s); } catch (e) {}
      done(false);
    }, SCRIPT_TIMEOUT);
    s.async = false;
    s.onload = function () { if (settled) return; settled = true; clearTimeout(timer); done(true); };
    s.onerror = function () { if (settled) return; settled = true; clearTimeout(timer); done(false); };
    s.src = src;
    document.head.appendChild(s);
  }

  /* 缓存代码内联执行：末尾拼标记位，执行完标记没置上说明中途抛错 */
  function runCached(f, code) {
    var mark = '__ca_ok_' + f.k;
    try { delete window[mark]; } catch (e) { window[mark] = undefined; }
    var s = document.createElement('script');
    s.textContent = code + '\n;window.' + mark + '=1;';
    document.head.appendChild(s);
    return window[mark] === 1;
  }

  function loadChain(list, i) {
    if (i >= list.length) return;
    var f = list[i];
    var next = function () { loadChain(list, i + 1); };
    var e = cachedNewer(f);
    if (e && runCached(f, e.code)) { next(); return; }
    if (e) dropCache(f.f);
    loadSrc(f.src, function () { next(); });
  }

  /* ---------- 设备身份 ---------- */
  function genUUID() {
    try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) {}
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }
  function prefs() {
    try {
      var cap = window.Capacitor;
      if (cap && cap.Plugins && cap.Plugins.Preferences) return cap.Plugins.Preferences;
    } catch (e) {}
    return null;
  }
  /* 设备 ID：Capacitor Preferences 为准（清 WebView 缓存也不丢），localStorage 镜像兜底 */
  function deviceId() {
    var id = lsGet(DEVICE_KEY);
    if (!id) { id = genUUID(); lsSet(DEVICE_KEY, id); }
    var p = prefs();
    if (p) {
      p.get({ key: DEVICE_KEY }).then(function (r) {
        if (r && r.value) { if (r.value !== id) lsSet(DEVICE_KEY, r.value); }
        else p.set({ key: DEVICE_KEY, value: id }).catch(function () {});
      }).catch(function () {});
    }
    return id;
  }
  function platform() {
    try {
      var cap = window.Capacitor;
      if (cap && cap.getPlatform) return cap.getPlatform();
    } catch (e) {}
    return 'web';
  }
  function userId() {
    return lsGet('changan_user_id') || lsGet('userId') || undefined;
  }
  function hotVersion() {
    if (state.hotVersion) return state.hotVersion;
    var max = 0;
    FILES.forEach(function (f) {
      var e = cache.files[f.f];
      if (e && typeof e.v === 'number') max = Math.max(max, e.v);
    });
    return max ? ('hot-' + max) : APP_VERSION;
  }

  /* ---------- 网络与上报（全后台，失败静默） ---------- */
  function fetchOpts(method, body) {
    var opts = { cache: 'no-store' };
    if (method) opts.method = method;
    if (body !== undefined) {
      opts.headers = { 'Content-Type': 'application/json' };
      opts.body = JSON.stringify(body);
    }
    try { if (window.AbortSignal && AbortSignal.timeout) opts.signal = AbortSignal.timeout(FETCH_TIMEOUT); } catch (e) {}
    return opts;
  }
  function fetchText(url) {
    return fetch(url, fetchOpts()).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status);
      return r.text();
    });
  }
  function postJSON(url, body) {
    return fetch(url, fetchOpts('POST', body)).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json().catch(function () { return {}; });
    });
  }
  var device = { id: null, token: lsGet(TOKEN_KEY) || null };
  function report(event, detail) {
    if (!device.id || typeof fetch !== 'function') return;
    postJSON(API + '/report', {
      deviceId: device.id, deviceToken: device.token || undefined,
      event: event, detail: detail || undefined,
      platform: platform(), appVersion: APP_VERSION,
      hotVersion: hotVersion(), loaderVersion: LOADER_VERSION
    }).catch(function () {});
  }

  /* ---------- 验签与哈希 ---------- */
  function canonical(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    var keys = Object.keys(v).sort();
    return '{' + keys.map(function (k) { return JSON.stringify(k) + ':' + canonical(v[k]); }).join(',') + '}';
  }
  function b64ToBytes(b64) {
    var bin = atob(b64), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function subtle() {
    try { return (window.crypto && crypto.subtle) || null; } catch (e) { return null; }
  }
  /* 返回 Promise<'ok'|'bad'|'unsupported'>：unsupported 时降级只验 SHA256 并上报 */
  function verifyManifest(manifest) {
    var sub = subtle();
    if (!manifest || typeof manifest.signature !== 'string' || !manifest.signature) return Promise.resolve('bad');
    if (!sub || typeof TextEncoder === 'undefined') return Promise.resolve('unsupported');
    var copy = {};
    Object.keys(manifest).forEach(function (k) { if (k !== 'signature') copy[k] = manifest[k]; });
    var data = new TextEncoder().encode(canonical(copy));
    return sub.importKey('spki', b64ToBytes(PUBKEY_SPKI_B64), { name: 'Ed25519' }, false, ['verify'])
      .then(function (key) { return sub.verify({ name: 'Ed25519' }, key, b64ToBytes(manifest.signature), data); })
      .then(function (ok) { return ok ? 'ok' : 'bad'; })
      .catch(function () { return 'unsupported'; }); // 老 WebView 不认 Ed25519 算法名
  }
  function sha256Hex(text) {
    var sub = subtle();
    if (!sub || typeof TextEncoder === 'undefined') return Promise.resolve(null);
    return sub.digest('SHA-256', new TextEncoder().encode(text)).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (b) {
        return ('0' + b.toString(16)).slice(-2);
      }).join('');
    }).catch(function () { return null; });
  }

  function validCode(f, code) {
    if (!code || code.length < 20) return false;
    if (f.t === 'js') {
      try { new Function(code); } catch (e) { return false; }
    } else if (f.t === 'html') {
      if (code.indexOf('id="app"') === -1 && code.indexOf("id='app'") === -1) return false;
    } else if (f.t === 'css') {
      if (code.indexOf('{') === -1) return false;
    }
    return true;
  }

  /* 下载 manifest 里比现有新的文件 → staging → 全校验过才原子切换。
     任一文件下载/校验失败：整包放弃，current 不动，上报。 */
  function applyManifest(manifest, source) {
    var files = (manifest && manifest.files) || {};
    var jobs = [];
    var staged = {};
    FILES.forEach(function (f) {
      var e = files[f.f];
      if (!e || typeof e.v !== 'number' || typeof e.url !== 'string' || !e.url) return;
      var have = Math.max(BUNDLED[f.k] || 0, (cache.files[f.f] && cache.files[f.f].v) || 0);
      if (e.v <= have) return;
      jobs.push({ f: f, e: e });
    });
    if (!jobs.length) return Promise.resolve(false);
    var chain = Promise.all(jobs.map(function (job) {
        return fetchText(job.e.url).then(function (code) {
          if (!validCode(job.f, code)) throw new Error('invalid:' + job.f.f);
          if (job.e.sha256) {
            return sha256Hex(code).then(function (hex) {
              if (!hex || hex !== String(job.e.sha256).toLowerCase()) {
                report('sha_mismatch', job.f.f);
                throw new Error('sha:' + job.f.f);
              }
              staged[job.f.f] = { v: job.e.v, code: code };
            });
          }
          staged[job.f.f] = { v: job.e.v, code: code };
        });
    }));
    return chain.then(function () {
      var newHot = String(manifest.version || manifest.hotVersion || ('hot-' + Math.max.apply(null, jobs.map(function (j) { return j.e.v; }))));
      /* staging 先落盘，再切 current；previous 保留切换前快照供回滚 */
      var merged = { files: {}, hotVersion: newHot };
      Object.keys(cache.files).forEach(function (k) { merged.files[k] = cache.files[k]; });
      Object.keys(staged).forEach(function (k) { merged.files[k] = staged[k]; });
      lsSet(STAGING_KEY, JSON.stringify(merged));
      lsSet(PREV_KEY, JSON.stringify({ files: cache.files, hotVersion: state.hotVersion || null }));
      cache = { files: merged.files };
      writeCache(cache);
      lsDel(STAGING_KEY);
      state.hotVersion = newHot;
      state.pending = { hotVersion: newHot, attempted: false };
      delete state.readyHotVersion;
      writeState();
      report('switched', source + ':' + newHot);
      return true;
    }).catch(function (err) {
      lsDel(STAGING_KEY);
      report('download_failed', String(err && err.message || err));
      return false;
    });
  }

  /* 老流程：码云固定清单（无签名，带 sha256 就验），服务端不可达时兜底 */
  function legacyUpdate() {
    return fetchText(MANIFEST).catch(function () { return fetchText(MANIFEST_FALLBACK); })
      .then(function (txt) { return applyManifest(JSON.parse(txt), 'legacy'); })
      .catch(function () { return false; });
  }

  /* 新流程：注册 → check → 执行决策。服务端不可达（网络/非 2xx）才回退老清单；
     服务端明确 update=false 时不回退（黑名单/灰度/指定设备才拦得住）。 */
  function serverUpdate() {
    device.id = deviceId();
    var register = device.token ? Promise.resolve() :
      postJSON(API + '/device/register', {
        deviceId: device.id, platform: platform(), appVersion: APP_VERSION,
        hotVersion: hotVersion(), loaderVersion: LOADER_VERSION, channel: 'stable', userId: userId()
      }).then(function (r) {
        var tok = r && (r.deviceToken || r.token);
        if (tok) { device.token = tok; lsSet(TOKEN_KEY, tok); }
      });
    return register.then(function () {
      return postJSON(API + '/check', {
        deviceId: device.id, deviceToken: device.token || undefined,
        platform: platform(), appVersion: APP_VERSION,
        hotVersion: hotVersion(), loaderVersion: LOADER_VERSION,
        channel: 'stable', userId: userId()
      });
    }).then(function (r) {
      if (!r || r.update !== true) return false; // 无新版/无权限：继续用当前版
      var manifest = r.manifest || r;
      return verifyManifest(manifest).then(function (verdict) {
        if (verdict === 'bad') { report('verify_failed', String(manifest.version || '')); return false; }
        if (verdict === 'unsupported') report('signature_unsupported', String(manifest.version || ''));
        return applyManifest(manifest, 'server');
      });
    });
  }

  function backgroundUpdate() {
    if (typeof fetch !== 'function') return;
    device.id = deviceId();
    if (rolledBack) report('rollback', rolledBack);
    serverUpdate().catch(function () { return legacyUpdate(); }).catch(function () {});
  }

  window.__caUpdate = {
    loaderVersion: LOADER_VERSION, appVersion: APP_VERSION,
    deviceId: function () { return device.id || deviceId(); },
    hotVersion: hotVersion,
    _testCanonical: canonical, _testVerify: verifyManifest, _testSha256: sha256Hex
  };

  applyCachedCss();
  applyCachedHtml();
  loadChain(FILES.filter(function (f) { return f.t === 'js'; }), 0);
  try { backgroundUpdate(); } catch (e) {}
})();
