/* 增量更新启动加载器（2.1.9 首版，2.2.0 起本地缓存优先）：
   启动不等网络：先用本地缓存（上次后台下好的新版）或包内版立刻进界面，
   清单与新文件全部放后台下载，下次启动生效。清单拉不到、超时、离线
   都不影响启动，永不白屏。
   热更新名单：6 个 JS + index.html + styles.css。加载器本身不能热更新
   自己（自举问题），改加载器仍须发包；index 壳从缓存替换 body 前先校验
   关键节点齐全，校验不过就用包内版；styles 从缓存以 <style> 覆盖包内版。
   缓存 JS 执行后用标记位验活：执行中途抛错（标记没置上）就清掉该缓存
   并回退包内文件继续加载链。
   单个包内脚本加载 5 秒没回也算失败并继续下一步：<script> 标签本身没有
   超时，国内网络下请求可能连上但数据一直不来，没超时加载链会永远卡住
   （2026-12-11 凌晨冷启动卡死就是这么来的）。
   清单与文件都走码云（用户定：运行时连接一律码云，GitHub 只放开源仓库）：
   固定 update 发版的附件，地址不变、原地替换；附件最终响应带
   Access-Control-Allow-Origin: *（2026-12-11 实测），fetch 可跨域读。
   码云清单拉不到时回退 wwd 上的同一份清单兜底（过渡期保留，见汇报）。
   包内版本：改了哪个文件就把 BUNDLED 里对应数字 +1；deploy.py 按这张表
   生成服务端清单（manifest.json）。版本号与下载站原有 ?v= 序列保持一致
   （features209=217、tokenvault=2、userlog=1）。 */
(function () {
  var MANIFEST = 'https://gitee.com/xinglyunx/ChangAn-YunKong-XL/releases/download/update/manifest.json';
  var MANIFEST_FALLBACK = 'https://wwd.yxmama.com/app-update/manifest.json';
  var SCRIPT_TIMEOUT = 5000;
  var FETCH_TIMEOUT = 8000;
  var CACHE_KEY = 'ca_upd_cache_v1';
  var BUNDLED = { viewer3d: 3, tokenvault: 2, app: 3, features209: 218, direct: 2, userlog: 1, html: 2, css: 1 };
  var FILES = [{ k: 'viewer3d', f: 'viewer3d.js', src: 'viewer3d.js', t: 'js' }, { k: 'tokenvault', f: 'tokenvault.js', src: 'tokenvault.js', t: 'js' }, { k: 'app', f: 'app.js', src: 'app.js', t: 'js' }, { k: 'features209', f: 'features209.js', src: 'features209.js', t: 'js' }, { k: 'direct', f: 'changan-direct.js', src: 'changan-direct.js', t: 'js' }, { k: 'userlog', f: 'userlog.js', src: 'userlog.js', t: 'js' }, { k: 'html', f: 'index.html', src: 'index.html', t: 'html' }, { k: 'css', f: 'styles.css', src: 'styles.css', t: 'css' }];

  function readCache() {
    try {
      var c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (c && c.files && typeof c.files === 'object') return c;
    } catch (e) {}
    return { files: {} };
  }
  function writeCache(c) {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch (e) {}
  }
  var cache = readCache();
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

  /* 缓存的 styles.css：以 <style> 追加到 head 末尾，同权重下后者胜出，
     覆盖包内 <link> 的旧样式。 */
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

  /* 缓存的 index.html：只取 body 内容（剥掉全部 script 标签，避免 vendor
     与加载器重复执行），关键节点齐全才替换；此时 app.js 还没加载、没人
     绑事件，替换是安全的。校验不过清缓存、用包内壳。 */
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

  /* 缓存代码内联执行：末尾拼标记位，执行完标记没置上说明中途抛错，
     返回 false 让调用方清缓存回退包内版。 */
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

  /* 后台更新：拉清单 → 与包内/缓存版本比对 → 只下变了的文件（并行）→
     校验后写缓存，下次启动生效。任何一步失败都静默，绝不影响本次启动。 */
  function fetchText(url) {
    var opts = { cache: 'no-store' };
    try { if (window.AbortSignal && AbortSignal.timeout) opts.signal = AbortSignal.timeout(FETCH_TIMEOUT); } catch (e) {}
    return fetch(url, opts).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status);
      return r.text();
    });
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
  function backgroundUpdate() {
    if (typeof fetch !== 'function') return;
    fetchText(MANIFEST).catch(function () { return fetchText(MANIFEST_FALLBACK); }).then(function (txt) {
      var m = JSON.parse(txt);
      var jobs = [];
      FILES.forEach(function (f) {
        var e = m && m.files && m.files[f.f];
        if (!e || typeof e.v !== 'number' || typeof e.url !== 'string' || !e.url) return;
        var have = Math.max(BUNDLED[f.k] || 0, (cache.files[f.f] && cache.files[f.f].v) || 0);
        if (e.v <= have) return;
        jobs.push(fetchText(e.url).then(function (code) {
          if (!validCode(f, code)) return;
          cache.files[f.f] = { v: e.v, code: code };
          writeCache(cache);
        }).catch(function () {}));
      });
      return Promise.all(jobs);
    }).catch(function () {});
  }

  applyCachedCss();
  applyCachedHtml();
  loadChain(FILES.filter(function (f) { return f.t === 'js'; }), 0);
  try { backgroundUpdate(); } catch (e) {}
})();
