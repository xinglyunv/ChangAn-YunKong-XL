/* 增量更新启动加载器（2.1.9）：启动时拉服务端清单，清单里版本比包内新的
   文件走服务端，其余走包内本地；拉不到清单、超时 3 秒、离线时全部走本地，
   不阻塞启动。单个服务端文件加载失败时回退到本地文件再继续。
   单个脚本加载 5 秒没回也算失败：<script> 标签本身没有超时，国内网络下
   wwd（Cloudflare 免费版、无中国节点）的请求可能连上但数据一直不来，
   没超时整个加载链会永远卡住、App 一直停在加载页——2026-12-11 凌晨
   国内用户冷启动卡死就是这么来的。超时后同样回退本地文件。
   清单里的服务端地址已改走 jsDelivr（国内有节点），见 deploy.py。
   包内版本：改了哪个文件就把 BUNDLED 里对应数字 +1；deploy.py 按这张表
   生成服务端清单（manifest.json）。版本号与下载站原有 ?v= 序列保持一致
   （features209=217、tokenvault=2、userlog=1）。 */
(function () {
  var MANIFEST = 'https://wwd.yxmama.com/app-update/manifest.json';
  var TIMEOUT = 3000;
  var SCRIPT_TIMEOUT = 5000;
  var BUNDLED = { viewer3d: 3, tokenvault: 2, app: 2, features209: 217, direct: 1, userlog: 1 };
  var FILES = [{ k: 'viewer3d', f: 'viewer3d.js', src: 'viewer3d.js' }, { k: 'tokenvault', f: 'tokenvault.js', src: 'tokenvault.js' }, { k: 'app', f: 'app.js', src: 'app.js' }, { k: 'features209', f: 'features209.js', src: 'features209.js' }, { k: 'direct', f: 'changan-direct.js', src: 'changan-direct.js' }, { k: 'userlog', f: 'userlog.js', src: 'userlog.js' }];
  var started = false;
  function loadScript(src, done) {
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
  function loadChain(list, i) {
    if (i >= list.length) return;
    var it = list[i];
    var next = function () { loadChain(list, i + 1); };
    if (it.server) {
      loadScript(it.server, function (ok) {
        if (ok) next();
        else loadScript(it.src, function () { next(); });
      });
    } else {
      loadScript(it.src, function () { next(); });
    }
  }
  function localList() {
    return FILES.map(function (f) { return { src: f.src }; });
  }
  function resolve(m) {
    return FILES.map(function (f) {
      var e = m && m.files && m.files[f.f];
      if (e && typeof e.v === 'number' && e.v > (BUNDLED[f.k] || 0) && typeof e.url === 'string' && e.url) {
        return { src: f.src, server: e.url };
      }
      return { src: f.src };
    });
  }
  function start(list) {
    if (started) return;
    started = true;
    loadChain(list, 0);
  }
  var timer = setTimeout(function () { start(localList()); }, TIMEOUT);
  try {
    if (typeof fetch === 'function') {
      fetch(MANIFEST, { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (m) {
        clearTimeout(timer);
        start(resolve(m));
      }).catch(function () {
        clearTimeout(timer);
        start(localList());
      });
    } else {
      clearTimeout(timer);
      start(localList());
    }
  } catch (e) {
    clearTimeout(timer);
    start(localList());
  }
})();
