/* 用户诊断日志：本地记录 + 用户主动导出，绝不自动上传。
   外链模块：deploy.py 把 <script src="userlog.js"> 改写成
   https://wwd.yxmama.com/userlog.js?v=1（发版前先传同版本 minified 副本到
   下载服务器）；原生 cap sync 读本地文件。暴露 window.CAULOG。
   记：启动基本信息 / 加载与接口调用 / 返回码与报错 / token 刷新成败。
   脱敏：所有内容记之前先过 scrub()，token、验证码、PIN、完整手机号、
   完整 VIN、精确经纬度绝不进日志。 */
(function () {
  'use strict';
  var KEY = 'changan_userlog';
  var MAX_N = 300, MAX_B = 100 * 1024;
  var buf = [], bytes = 0, loaded = false, prefsT = 0, errGuard = false;

  function prefs() { try { var P = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Preferences; return (P && P.get && P.set) ? P : null; } catch (e) { return null; } }

  /* ---------- 脱敏 ---------- */
  var SENS_KEY = /token|secret|passw|passwd|pwd|pin|auth|otp|verif/i;
  var COORD_KEY = /lat|lng|lon|latitude|longitude/i;
  function maskPhone(s) { return String(s).replace(/1\d{10}/g, function (m) { return m.slice(0, 3) + '****' + m.slice(7); }); }
  function maskVin(s) { return String(s).replace(/[A-HJ-NPR-Z0-9]{17}/g, function (m) { return m.slice(0, 3) + '****' + m.slice(13); }); }
  function maskTokenKV(s) { return String(s).replace(/(token|refresh_token|access_token|secret)\s*[:=]\s*['"]?[^\s'",}\]]+/gi, '$1=[已脱敏]'); }
  function scrubStr(s) { s = String(s); s = maskTokenKV(s); s = maskPhone(s); s = maskVin(s); return s; }
  function scrub(v, d) {
    if (v == null) return v;
    if (typeof v === 'string') return scrubStr(v);
    if (typeof v !== 'object' || (d || 0) > 3) return v;
    if (Array.isArray(v)) return v.map(function (x) { return scrub(x, (d || 0) + 1); });
    var o = {};
    for (var k in v) {
      if (!Object.prototype.hasOwnProperty.call(v, k)) continue;
      var val = v[k];
      if (SENS_KEY.test(k)) { o[k] = '[已脱敏]'; continue; }
      if (COORD_KEY.test(k)) { o[k] = '[坐标已略]'; continue; }
      if (k === 'code' && /^\d{4,8}$/.test(String(val))) { o[k] = '[已脱敏]'; continue; }
      o[k] = scrub(val, (d || 0) + 1);
    }
    return o;
  }

  /* ---------- 缓冲与持久化（localStorage 主存 + Preferences 镜像） ---------- */
  function entrySize(e) {
    var s = e.c + e.m, n = 30;
    for (var i = 0; i < s.length; i++) n += s.charCodeAt(i) > 127 ? 3 : 1;
    return n;
  }
  function trim() {
    while (buf.length > MAX_N) { bytes -= entrySize(buf.shift()); }
    while (buf.length && bytes > MAX_B) { bytes -= entrySize(buf.shift()); }
    if (bytes < 0) bytes = 0;
  }
  function persist() {
    try {
      var s = JSON.stringify(buf);
      try { localStorage.setItem(KEY, s); } catch (e) {}
      var now = Date.now();
      if (now - prefsT > 2000) {
        prefsT = now;
        var P = prefs();
        if (P) { try { P.set({ key: KEY, value: s }).catch(function () {}); } catch (e) {} }
      }
    } catch (e) {}
  }
  function load() {
    if (loaded) return;
    loaded = true;
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) { var arr = JSON.parse(raw); if (Array.isArray(arr)) buf = arr; }
    } catch (e) { buf = []; }
    bytes = 0;
    for (var i = 0; i < buf.length; i++) bytes += entrySize(buf[i]);
    trim();
    try {
      var P = prefs();
      if (P && !buf.length) {
        P.get({ key: KEY }).then(function (r) {
          if (r && r.value) {
            try {
              var arr2 = JSON.parse(r.value);
              if (Array.isArray(arr2) && arr2.length) {
                // 合并不是覆盖：Preferences 回来的旧记录放前面，当前 buf
                //（启动时已记的 boot 等新记录）在后面，再截断、再写回。
                buf = arr2.concat(buf); bytes = 0;
                for (var j = 0; j < buf.length; j++) bytes += entrySize(buf[j]);
                trim(); persist();
              }
            } catch (e) {}
          }
        }).catch(function () {});
      }
    } catch (e) {}
  }
  function push(cat, msg) {
    load();
    var e = { t: Date.now(), c: cat, m: String(msg).slice(0, 500) };
    buf.push(e);
    bytes += entrySize(e);
    trim();
    persist();
  }

  /* ---------- 对外记录口 ---------- */
  function log(cat, msg) { push(cat, msg); }
  // res：接口返回对象，或 Error。只记动作名、耗时、成败、返回码、报错原文（已脱敏）。
  function call(action, ms, res) {
    var ok = false, code = '', msg = '';
    if (res) {
      if (res.ok === true || res.code === 0 || res.code === '0') ok = true;
      if (res.code !== undefined && res.code !== null) code = String(res.code);
      else code = ok ? '0' : '';
      msg = res.message || res.msg || '';
    } else {
      msg = '(无返回)';
    }
    var m = action + ' ' + ms + 'ms ' + (ok ? 'ok' : 'fail');
    if (code !== '') m += ' code=' + code;
    if (msg) m += ' ' + scrubStr(String(msg)).slice(0, 200);
    push('call', m);
  }
  function bootInfo() {
    var st = (window.CA && window.CA.st) || {};
    var ver = (window.CA && window.CA.v) || '?';
    var plat = 'H5';
    try {
      if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) {
        plat = (window.Capacitor.getPlatform && window.Capacitor.getPlatform()) || 'native';
      }
    } catch (e) {}
    var phone = st.phone ? scrubStr(st.phone) : '未登录';
    var tok = st.token ? '有' : '无';
    var series = '';
    try {
      var cars = st.cars || [], cur = null, i;
      for (i = 0; i < cars.length; i++) { if (String(cars[i].carId) === String(st.carId)) { cur = cars[i]; break; } }
      if (!cur && cars.length) cur = cars[0];
      if (cur && window.CA && window.CA.key) series = window.CA.key(cur) || '';
    } catch (e) {}
    var car = st.carId ? ('已绑 ' + (series ? series + ' ' : '') + st.carId) : '未绑车';
    var net = (typeof navigator !== 'undefined' && navigator.onLine === false) ? '离线' : '在线';
    var ua = '';
    try { ua = (navigator.userAgent || '').slice(0, 90); } catch (e) {}
    return 'v' + ver + ' ' + plat + ' | ' + ua + ' | 网络' + net + ' | 登录:' + phone + ' token:' + tok + ' | ' + car;
  }

  /* ---------- 导出 ---------- */
  function fmtTime(ms) {
    var d = new Date(ms);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  function exportText() {
    load();
    var L = [];
    L.push('=== 长安远程诊断日志 ===');
    try { L.push('导出: ' + new Date().toLocaleString()); } catch (e) { L.push('导出: ' + new Date().toString()); }
    L.push(bootInfo());
    L.push('--- ' + buf.length + ' 条 ---');
    for (var i = 0; i < buf.length; i++) {
      var e = buf[i];
      L.push('[' + fmtTime(e.t) + '][' + e.c + '] ' + e.m);
    }
    return L.join('\n');
  }
  function toastMsg(m) {
    try {
      var t = document.getElementById('toast');
      if (!t) return;
      t.style.color = '#fff'; t.style.background = 'rgba(28,30,36,.96)'; t.textContent = m;
      t.classList.remove('hidden'); t.classList.add('show');
      setTimeout(function () { t.classList.remove('show'); t.classList.add('hidden'); }, 2600);
    } catch (e) {}
  }
  async function share() {
    var text = exportText();
    var fname = 'changan-log-' + new Date().toISOString().slice(0, 10) + '.txt';
    try {
      if (navigator.share) {
        var file = null;
        try { file = new File([text], fname, { type: 'text/plain' }); } catch (e) {}
        if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: '长安远程诊断日志' });
          return true;
        }
        await navigator.share({ title: '长安远程诊断日志', text: text });
        return true;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return false; // 用户取消分享，不再复制
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        toastMsg('已复制，去粘贴给开发者');
        return true;
      }
    } catch (e) {}
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) { toastMsg('已复制，去粘贴给开发者'); return true; }
    } catch (e) {}
    toastMsg('导出失败，请重试');
    return false;
  }
  function clearLog() {
    buf = []; bytes = 0;
    try { localStorage.removeItem(KEY); } catch (e) {}
    try {
      var P = prefs();
      if (P) { if (P.remove) P.remove({ key: KEY }).catch(function () {}); else P.set({ key: KEY, value: '' }).catch(function () {}); }
    } catch (e) {}
    push('boot', '日志已清空');
  }

  /* ---------- 未捕获错误也记一条 ---------- */
  window.addEventListener('error', function (e) {
    if (errGuard) return;
    errGuard = true;
    try { push('err', 'JS错误: ' + scrubStr(String((e && e.message) || 'unknown')).slice(0, 200)); } catch (err) {}
    errGuard = false;
  });
  window.addEventListener('unhandledrejection', function (e) {
    if (errGuard) return;
    errGuard = true;
    try {
      var r = (e && e.reason) || 'unknown';
      push('err', 'Promise未处理: ' + scrubStr(String((r && r.message) || r)).slice(0, 200));
    } catch (err) {}
    errGuard = false;
  });

  /* ---------- 启动：记一次基本信息，接设置页按钮 ---------- */
  try {
    load();
    push('boot', 'App 启动 ' + bootInfo());
  } catch (e) {}
  try {
    var ex = document.getElementById('exportLogBtn');
    if (ex) ex.addEventListener('click', function () { share(); });
    var cl = document.getElementById('clearLogBtn');
    if (cl) cl.addEventListener('click', function () { clearLog(); toastMsg('日志已清空'); });
  } catch (e) {}

  window.CAULOG = {
    log: log, call: call, boot: bootInfo, scrub: scrub,
    exportText: exportText, share: share, clear: clearLog,
    count: function () { load(); return buf.length; }
  };
})();
