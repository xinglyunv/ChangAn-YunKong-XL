/* 长安远程 · 服务端代保活客户端（public/tokenvault.js）
   2.1.7：App 登录半小时掉线，客户端保活（2.1.4）在真机上无效。
   解决办法：refresh token 加密存在咱们服务器上，服务器定时刷新，
   App 打开时从服务器取新鲜 access token。用户已同意凭证加密存服务器。
   外链模块：deploy.py 把 <script src="tokenvault.js"> 改写成
   https://wwd.yxmama.com/tokenvault.js?v=1（发版前先传同版本 minified 副本到
   下载服务器）；原生 cap sync 读本地文件。暴露 window.CATV。
   接口：POST https://wwa.yxmama.com/admin/api/token-vault/{upload,token,delete}
   安全：设备密钥只存本地（localStorage + Preferences 镜像），发往服务器的
   永远是密钥的 SHA-256，不发原文；日志只记有无、成败、返回码，
   token、PIN、验证码原文绝不进日志。 */
   /* 2.1.8：启动时从 Preferences 回读开关/密钥/设备码（localStorage 被清后
   设置页开关误显示“关”的根因）；fresh 前本地 RT 变过先回传服务器；
   服务端返回的新 RT 写回本地（access + RT + 过期时间一起存）。 */
(function () {
  'use strict';
  var BASE = 'https://wwa.yxmama.com/admin/api/token-vault/';
  var K_ON = 'changan_vault_on', K_SEC = 'changan_vault_secret', K_DEV = 'changan_device_id';
  var K_TOK = 'changan_token', K_RT = 'changan_refresh', K_EXP = 'changan_token_exp';
  var K_UP = 'changan_vault_uploaded_rt'; /* 上次成功上传到服务器的 RT：本地 RT 与它不同时说明轮换过，需先回传 */

  function prefs() { try { var P = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Preferences; return (P && P.get && P.set) ? P : null; } catch (e) { return null; } }
  function prefsSet(k, v) { var P = prefs(); if (!P) return; try { P.set({ key: k, value: String(v) }).catch(function () {}); } catch (e) {} }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); prefsSet(k, v); } catch (e) {} }
  function log(m) { try { if (window.CAULOG) window.CAULOG.log('auth', m); } catch (e) {} }

  /* ---------- 纯 JS SHA-256（同步）：不依赖 WebCrypto，老 WebView 也能用 ----------
     只用来算设备密钥的哈希：服务器存哈希、比对哈希，密钥原文不出设备。 */
  function sha256hex(s) {
    function rr(v, n) { return (v >>> n) | (v << (32 - n)); }
    var K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var u = unescape(encodeURIComponent(s)), l = u.length, bytes = new Array(l), i;
    for (i = 0; i < l; i++) bytes[i] = u.charCodeAt(i);
    var bitLen = l * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    bytes.push(0, 0, 0, 0, (bitLen >>> 24) & 255, (bitLen >>> 16) & 255, (bitLen >>> 8) & 255, bitLen & 255);
    var w = new Array(64), off, t;
    for (off = 0; off < bytes.length; off += 64) {
      for (t = 0; t < 16; t++) w[t] = (bytes[off + t * 4] << 24) | (bytes[off + t * 4 + 1] << 16) | (bytes[off + t * 4 + 2] << 8) | bytes[off + t * 4 + 3];
      for (t = 16; t < 64; t++) {
        var s0 = rr(w[t - 15], 7) ^ rr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        var s1 = rr(w[t - 2], 17) ^ rr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (t = 0; t < 64; t++) {
        var S1 = rr(e, 6) ^ rr(e, 11) ^ rr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K[t] + w[t]) | 0;
        var S0 = rr(a, 2) ^ rr(a, 13) ^ rr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    var out = '', j, k;
    for (j = 0; j < 8; j++) for (k = 3; k >= 0; k--) out += ('0' + ((H[j] >>> (k * 8)) & 255).toString(16)).slice(-2);
    return out;
  }

  function randHex(n) {
    var b = new Uint8Array(n), c = window.crypto || window.msCrypto, i;
    try { if (c && c.getRandomValues) c.getRandomValues(b); else throw new Error('no rng'); }
    catch (e) { for (i = 0; i < n; i++) b[i] = Math.floor(Math.random() * 256); }
    var s = '';
    for (i = 0; i < n; i++) s += ('0' + b[i].toString(16)).slice(-2);
    return s;
  }

  /* deviceId 与 app.js deviceId() 同格式（'web-' + 随机 + 时间戳），共用同一键。 */
  function deviceId() {
    var id = lsGet(K_DEV);
    if (!id) { id = 'web-' + Math.random().toString(36).slice(2) + Date.now().toString(36); lsSet(K_DEV, id); }
    return id;
  }
  function secretHash() { var s = lsGet(K_SEC); return s ? sha256hex(s) : ''; }
  function on() { return lsGet(K_ON) === '1'; }

  /* 启动时 Preferences 回读（2.1.8 问题 1）：WebView localStorage 被系统清掉后，
     开关/密钥/设备码还在 Preferences 里（iOS 落 UserDefaults），读回来镜像到
     localStorage，否则设置页开关会误显示“关”。异步回读，不阻塞启动；localStorage
     已有值时不动。 */
  (function restoreVaultPrefs() {
    try {
      if (lsGet(K_ON) !== null && lsGet(K_SEC) !== null && lsGet(K_DEV) !== null) return;
      var P = prefs();
      if (!P) return;
      [K_ON, K_SEC, K_DEV].forEach(function (k) {
        if (lsGet(k) !== null) return;
        P.get({ key: k }).then(function (r) {
          if (r && r.value) { try { localStorage.setItem(k, r.value); } catch (e) {} }
        }).catch(function () {});
      });
    } catch (e) {}
  })();

  function post(path, body, timeoutMs) {
    var ctrl = null, timer = null;
    try {
      if (window.AbortController) { ctrl = new AbortController(); timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, timeoutMs || 4000); }
    } catch (e) {}
    var opts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    if (ctrl) opts.signal = ctrl.signal;
    return fetch(BASE + path, opts).then(function (r) {
      if (timer) clearTimeout(timer);
      return r.json().catch(function () { return null; }).then(function (j) {
        if (j && typeof j === 'object') return j;
        return { ok: false, error: 'network', status: r.status };
      });
    }).catch(function () { if (timer) clearTimeout(timer); return { ok: false, error: 'network' }; });
  }

  function saveFresh(r) {
    var exp = r.expiresIn || 0;
    try { localStorage.setItem(K_TOK, r.accessToken); prefsSet(K_TOK, r.accessToken); } catch (e) {}
    // 服务端轮换后会回新 RT：只存 access 的话，下次本地还拿旧 RT 刷，
    // 旧 RT 已被服务端轮换作废，必死。新 RT 是服务端刚发的、服务端一定有，
    // 顺手记为“已上传”，下次 fresh 不用再传。
    if (r.refreshToken) { try { localStorage.setItem(K_RT, r.refreshToken); prefsSet(K_RT, r.refreshToken); localStorage.setItem(K_UP, r.refreshToken); prefsSet(K_UP, r.refreshToken); } catch (e) {} }
    if (exp > 0) { try { var v = String(Date.now() + exp * 1000); localStorage.setItem(K_EXP, v); prefsSet(K_EXP, v); } catch (e) {} }
  }
  function tokenBody() {
    return { deviceId: deviceId(), secret: secretHash() };
  }
  async function fetchToken() {
    var r = await post('token', tokenBody());
    if (r && r.ok && r.accessToken) { saveFresh(r); return { token: r.accessToken, expiresIn: r.expiresIn || 0, refreshToken: r.refreshToken || null }; }
    if (r && r.dead) return { dead: true };
    if (r && r.error && r.error !== 'network') return { fail: true, error: r.error };
    return { offline: true };
  }

  /* ---------- 对外 ---------- */
  var inflight = null;
  function fresh() {
    if (inflight) return inflight;
    var p = doFresh();
    inflight = p;
    var clear = function () { if (inflight === p) inflight = null; };
    p.then(clear, clear);
    return p;
  }
  async function doFresh() {
    if (!lsGet(K_SEC)) { log('vault 取 token offline'); return { offline: true }; }
    // 本地 RT 变过（新登录/本地刷出新 RT）但还没传过服务器：先传再取，
    // 否则服务器拿旧 RT 刷新，旧 RT 可能已被新登录作废。
    if (on()) {
      var cur = lsGet(K_RT) || '';
      // 本地 RT 是新的（校验/重登刚换的）但还没传上服务器时，上传失败
      // 绝不能再去 fetchToken：服务器存的还是旧凭证链，取回来会把本地
      // 新凭证覆盖回旧的，冷启动又撞校验、控车又发不出去（2.3.5 修）。
      // 上传不成功就报 offline，本地新凭证原样保留，下次再传。
      if (cur && cur !== lsGet(K_UP)) {
        var up = await doUpload().catch(function () { return false; });
        if (!up) { log('vault 新凭证上传失败，保留本地不取旧凭证'); return { offline: true }; }
      }
    }
    var r = await fetchToken();
    if (r.token) { log('vault 取 token ok'); return r; }
    if (r.dead) { log('vault 取 token dead'); return { dead: true }; }
    if (r.fail && r.error === 'no_vault') {
      // 服务器上没这台设备：把当前凭证传上去再取一次（换机/清数据后自愈）。
      if (await doUpload()) {
        var r2 = await fetchToken();
        if (r2.token) { log('vault 取 token ok'); return r2; }
        if (r2.dead) { log('vault 取 token dead'); return { dead: true }; }
      }
      log('vault 取 token offline');
      return { offline: true };
    }
    if (r.fail) log('vault 取 token fail');
    else log('vault 取 token offline');
    return { offline: true };
  }

  async function doUpload() {
    try {
      var rt = lsGet(K_RT);
      if (!rt) return false;
      var sec = lsGet(K_SEC);
      if (!sec) return false;
      var exp = 0;
      try { var v = parseInt(lsGet(K_EXP) || '', 10); if (v) exp = Math.max(0, Math.floor((v - Date.now()) / 1000)); } catch (e) {}
      var body = { deviceId: deviceId(), secret: secretHash(), refreshToken: rt };
      var at = lsGet(K_TOK);
      if (at) body.accessToken = at;
      if (exp > 0) body.expiresIn = exp;
      // 6 秒：wwa 走 CDN 时 2 秒经常不够，上传超时误判会让服务器一直
      // 存着旧凭证链。上传是凭证交接，值得多等。
      var r = await post('upload', body, 6000);
      var ok = !!(r && r.ok);
      if (ok && lsGet(K_RT) === rt) { try { localStorage.setItem(K_UP, rt); prefsSet(K_UP, rt); } catch (e) {} }
      log(ok ? 'vault 上传 ok' : 'vault 上传 fail');
      return ok;
    } catch (e) { return false; }
  }
  function uploadCurrent() {
    if (!on()) return Promise.resolve(false);
    return doUpload();
  }

  async function remove() {
    try {
      var sec = lsGet(K_SEC);
      if (!sec) return false;
      await post('delete', tokenBody());
      return true;
    } catch (e) { return false; }
  }

  async function enable() {
    try {
      var sec = lsGet(K_SEC);
      if (!sec) { sec = randHex(32); lsSet(K_SEC, sec); }
      if (!await doUpload()) return { ok: false, reason: 'offline' };
      lsSet(K_ON, '1');
      var f = await fresh();
      if (f && f.dead) {
        await remove();
        lsSet(K_ON, '0');
        log('vault 关闭');
        return { ok: false, reason: 'dead' };
      }
      if (!f || !f.token) {
        lsSet(K_ON, '0');
        log('vault 关闭');
        return { ok: false, reason: 'offline' };
      }
      log('vault 开启');
      return { ok: true };
    } catch (e) { return { ok: false, reason: 'offline' }; }
  }

  var disableP = null;
  function disable() {
    if (disableP) return disableP;
    if (!on()) return Promise.resolve({ ok: true });
    // 开关先清掉再删服务器凭证：调用方（启动 dead 回落）紧接着就要走本地刷新，
    // 等 /delete 往返回来才清开关会把本地刷新也挡住。
    lsSet(K_ON, '0');
    var p = remove().catch(function () {}).then(function () {
      log('vault 关闭');
      return { ok: true };
    });
    disableP = p;
    var clear = function () { if (disableP === p) disableP = null; };
    p.then(clear, clear);
    return p;
  }

  function toast(m) {
    try {
      var t = document.getElementById('toast');
      if (!t) return;
      t.style.color = '#fff'; t.style.background = 'rgba(28,30,36,.96)'; t.textContent = m;
      t.classList.remove('hidden'); t.classList.add('show');
      setTimeout(function () { t.classList.remove('show'); t.classList.add('hidden'); }, 2600);
    } catch (e) {}
  }

  /* ---------- 首次登录弹窗：只弹一次 ----------
     2.1.7 新装/更新后第一次登录成功（或已登录用户第一次打开 App）时弹：
     refreshToken 是长安账号登录凭证，能开锁、启动、定位车，不能悄悄
     默认开，必须让用户自己点一下头。点哪个按钮都只弹这一次。
     复用 App 现成的 confirmModal 样式，不发明新样式；不阻塞登录与首页，
     用户不点也能正常用 App。 */
  function maybePrompt() {
    try {
      if (lsGet('changan_vault_prompted') === '1') return false;
      if (!lsGet(K_TOK)) return false;
      lsSet('changan_vault_prompted', '1');
      if (on()) return false;
      var modal = document.getElementById('confirmModal');
      var title = document.getElementById('confirmTitle');
      var text = document.getElementById('confirmText');
      var ok = document.getElementById('confirmOk');
      var cancel = document.getElementById('confirmCancel');
      if (!modal || !title || !text || !ok || !cancel) return false;
      if (!modal.classList.contains('hidden')) return false;
      title.textContent = '开启服务端保活？';
      text.textContent = '把登录凭证加密存在服务器上，服务器定时帮你刷新，App 关多久都不会掉登录。关闭后服务器会删除凭证。';
      ok.textContent = '开启保活';
      cancel.textContent = '暂不开启';
      modal.classList.remove('hidden');
      ok.onclick = function () {
        modal.classList.add('hidden');
        enable().then(function (r) {
          if (r && r.ok) toast('服务端保活已开启');
          else if (r && r.reason === 'dead') toast('登录已过期，请重新登录一次');
          else toast('服务器暂时连不上，稍后再试');
        });
      };
      cancel.onclick = function () { modal.classList.add('hidden'); };
      return true;
    } catch (e) { return false; }
  }

  var riskReported = false;
  // 撞长安风控时上报：服务端暂停该设备保活刷新（香港 IP 定时刷新像异地
  // 登录，继续刷只会加重风控），校验通过后 uploadCurrent 上传新凭证自动恢复。
  function reportRisk() {
    if (riskReported || !on()) return;
    riskReported = true;
    post('risk', tokenBody()).catch(function () {});
  }

  window.CATV = { on: on, enable: enable, disable: disable, fresh: fresh, uploadCurrent: uploadCurrent, remove: remove, maybePrompt: maybePrompt, reportRisk: reportRisk };
})();
