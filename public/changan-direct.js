/* 长安远程 · App 直连模块（public/changan-direct.js）
   只在 Capacitor 原生环境生效：把 api/changan.js 的服务端逻辑搬到前端，
   直连长安官方接口，不再经过 Vercel 代理。H5 不部署本文件（不在 deploy.py
   清单里），H5 继续走 /api/changan 代理。
   注意：client_id 与开放网关 Basic 凭证随 App 包下发、可被解包提取，
   用户已明确接受该风险。
   RSA-OAEP 加密优先用 WebCrypto，subtle 不可用时用内置纯 JS 实现兜底。 */
(function () {
  'use strict';
  function isNative() { return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()); }
  if (!isNative()) return;

  var INCALL = 'https://incallapi.changan.com.cn';
  var MIOV = 'https://m.iov.changan.com.cn';
  var OPEN = 'https://open.iov.changan.com.cn';
  var MIOV_CLIENT_ID = '2c918082632162010163388048d60158';
  var OPEN_CLIENT_ID = 'b235afd313004785bfde580c188c47bb';
  var OPEN_BASIC = 'Basic YjIzNWFmZDMxMzAwNDc4NQ==';
  var LS_TOKEN = 'changan_token';
  var LS_REFRESH = 'changan_refresh';
  var H_INCALL = {
    'Accept': 'application/json, text/plain, */*',
    'vcs-app-id': 'inCall',
    'X-Requested-With': 'cn.com.changan.cvim',
    'User-Agent': 'okhttp/4.12.0'
  };
  var ALLOWED = ['LockDoor', 'UnLockDoor', 'OpenWindow', 'CloseWindow', 'WindowSlit', 'SkyWindowLiftUp', 'OpenDormer', 'CloseDormer', 'RemoteSearchCar', 'OpenEngine', 'CloseEngine', 'FlashLight', 'photograph'];

  function getToken() { try { return localStorage.getItem(LS_TOKEN) || ''; } catch (e) { return ''; } }
  function getRefresh() { try { return localStorage.getItem(LS_REFRESH) || ''; } catch (e) { return ''; } }
  /* token 存到 Capacitor Preferences（iOS 落 UserDefaults），防 WebView localStorage
     被系统清掉。localStorage 仍是主存（同步读写、热路径不改）；Preferences 只做
     镜像备份 + 启动恢复。插件不存在时静默回落到只用 localStorage。 */
  function prefsPlugin() {
    try { var P = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Preferences; return (P && P.get && P.set) ? P : null; } catch (e) { return null; }
  }
  function prefsSet(k, v) {
    var P = prefsPlugin();
    if (!P) return;
    try { P.set({ key: k, value: String(v) }).catch(function () {}); } catch (e) {}
  }
  function prefsClear(k) {
    var P = prefsPlugin();
    if (!P) return;
    try { if (P.remove) P.remove({ key: k }).catch(function () {}); else P.set({ key: k, value: '' }).catch(function () {}); } catch (e) {}
  }
  var prefsRestored = false;
  async function prefsRestore() {
    if (prefsRestored) return;
    prefsRestored = true;
    var P = prefsPlugin();
    if (!P) return;
    try {
      if (getToken()) return; // 本地已有，不用恢复
      var r = await P.get({ key: LS_TOKEN });
      if (r && r.value) {
        saveTokens(r.value, null);
        var r2 = await P.get({ key: LS_REFRESH });
        if (r2 && r2.value) saveTokens(null, r2.value);
        var r3 = await P.get({ key: LS_EXP });
        if (r3 && r3.value) { try { localStorage.setItem(LS_EXP, r3.value); } catch (e) {} }
      }
    } catch (e) {}
  }
  function saveTokens(token, refresh) {
    try {
      if (token) { localStorage.setItem(LS_TOKEN, token); prefsSet(LS_TOKEN, token); }
      if (refresh) { localStorage.setItem(LS_REFRESH, refresh); prefsSet(LS_REFRESH, refresh); }
    } catch (e) {}
  }
  function ok(data) { var r = { ok: true }; for (var k in data) r[k] = data[k]; return r; }
  function fail(message, extra) { var r = { ok: false, message: message }; if (extra) for (var k in extra) r[k] = extra[k]; if (extra && extra.raw && extra.raw.relogin) r.relogin = true; return r; }
  function form(obj) { return new URLSearchParams(obj).toString(); }
  function parseJson(text) { try { return JSON.parse(text); } catch (e) { return { code: -1, msg: '非 JSON 响应', raw: String(text).slice(0, 500) }; } }

  /* 诊断日志小口：只记步骤名、成败、耗时与安全的状态枚举；PIN、pinVerifyCode、
     RSA 密文、token 绝不进日志。内容先经 CAULOG.scrub 脱敏再记。 */
  function ulog(cat, msg) {
    try {
      var U = window.CAULOG;
      if (!U || !U.log) return;
      var m = msg;
      if (U.scrub) { try { m = U.scrub(m); } catch (e) {} }
      U.log(cat, m);
    } catch (e) {}
  }
  /* 操作记录失败的诊断详情：返回码 + 报错原文 + 非 JSON 时的前 100 字。
     只记进日志，不改给用户的提示文案。 */
  function failDetail(j) {
    var s = 'code=' + ((j && j.code !== undefined && j.code !== null) ? j.code : '?');
    var m = (j && (j.msg || j.message)) || '';
    if (m) s += ' ' + m;
    if (j && j.code === -1 && j.raw) s += ' raw=' + String(j.raw).slice(0, 100);
    return s;
  }

  /* ---------- HTTP：优先 CapacitorHttp 原生请求（无 CORS），不可用时用 fetch ----------
     超时保护：CapacitorHttp 在真机上可能永远不返回（登录页“获取验证码”点了没反应
     就是这么卡死的），15 秒没回就当失败，让上层改走代理或报错，绝不无限等。 */
  var HTTP_TIMEOUT = 15000;
  function withTimeout(p, ms) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var t = setTimeout(function () { if (!done) { done = true; reject(new Error('请求超时')); } }, ms);
      p.then(function (v) { if (!done) { done = true; clearTimeout(t); resolve(v); } },
             function (e) { if (!done) { done = true; clearTimeout(t); reject(e); } });
    });
  }
  function httpRaw(url, opts) {
    opts = opts || {};
    var H = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp;
    if (H && H.request) {
      var o = { url: url, method: opts.method || 'GET', headers: opts.headers || {}, responseType: 'text' };
      if (opts.body !== undefined) o.data = opts.body;
      return withTimeout(H.request(o), HTTP_TIMEOUT).then(function (r) {
        if (!r.status) throw new Error('网络请求失败');
        var t = (typeof r.data === 'string') ? r.data : JSON.stringify(r.data == null ? '' : r.data);
        return { status: r.status, text: t };
      });
    }
    var ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { try { ctl.abort(); } catch (e) {} }, HTTP_TIMEOUT) : null;
    return fetch(url, { method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body, signal: ctl ? ctl.signal : undefined }).then(function (r) {
      if (timer) clearTimeout(timer);
      return r.text().then(function (t) { return { status: r.status, text: t }; });
    }, function (e) { if (timer) clearTimeout(timer); throw e; });
  }
  function mergeHeaders(extra) {
    var h = {};
    for (var k in H_INCALL) h[k] = H_INCALL[k];
    if (extra) for (var k2 in extra) h[k2] = extra[k2];
    return h;
  }
  async function postForm(url, body, extraHeaders) {
    var r = await httpRaw(url, { method: 'POST', headers: mergeHeaders(Object.assign({ 'Content-Type': 'application/x-www-form-urlencoded' }, extraHeaders || {})), body: (typeof body === 'string') ? body : form(body) });
    return parseJson(r.text);
  }
  async function getJson(url, extraHeaders) {
    var r = await httpRaw(url, { method: 'GET', headers: mergeHeaders(extraHeaders) });
    return parseJson(r.text);
  }

  /* ---------- token 过期：code==2（数字或字符串）或 msg 含 token+过期/失效 ---------- */
  function isExpired(j) {
    if (!j) return false;
    if (j.code === 2 || j.code === '2') return true;
    var m = String(j.msg || j.message || '');
    return /token/i.test(m) && /(expir|invalid|已过期|失效)/i.test(m);
  }
  function looksExpired(m) { return /token/i.test(m || '') && /(expir|invalid|已过期|失效)/i.test(m || ''); }
  async function refreshToken(rt) {
    var url = MIOV + '/cac/api/v1/oauth2/refresh_token?client_id=' + MIOV_CLIENT_ID + '&refresh_token=' + encodeURIComponent(rt) + '&grant_type=refresh_token';
    var j = await getJson(url);
    /* 该端点回扁平 OAuth 格式 {status_code,message,access_token,expires_in,
       refresh_token}，没有 code/data 包裹（2026-12-11 实测）。旧代码按
       {code:0,data:{}} 认，刷新次次成功却被当失败丢弃，半小时必掉登录。
       这里统一归一成 {code:0,data:{...}}，调用方不用改。 */
    if (j && !j.data && typeof j.access_token === 'string' && j.access_token) {
      return { code: 0, msg: j.message || '', data: { access_token: j.access_token, refresh_token: j.refresh_token || null, expires_in: Number(j.expires_in) || 0 } };
    }
    if (j && !j.data && (j.status_code !== undefined || j.message)) {
      var dead = String(j.status_code) === '40007' || /不合法|失效|过期|invalid|expired/i.test(j.message || '');
      return { code: dead ? 2 : (j.status_code || -1), msg: j.message || '' };
    }
    return j;
  }
  /* token 过期时间：登录/刷新返回的 expires_in 换算成绝对时间戳存起来，
     没它就没法提前刷新，只能等 code==2 再抢刷。 */
  var LS_EXP = 'changan_token_exp';
  function saveExpiry(sec) {
    try { if (sec && sec > 0) { var v = String(Date.now() + sec * 1000); localStorage.setItem(LS_EXP, v); prefsSet(LS_EXP, v); } } catch (e) {}
  }
  function isNearExpiry() {
    try {
      var v = parseInt(localStorage.getItem(LS_EXP) || '', 10);
      return !!v && Date.now() > v - 600000; // 10 分钟内过期就算快过期
    } catch (e) { return false; }
  }
  /* 2.1.7 服务端代保活开着时，本地绝不刷新：服务器定时刷同一个
     refresh_token，本地再刷会互相作废。开关只读 localStorage 标记，
     tokenvault.js 没加载到时标记一定是关的，按原来逻辑走。 */
  function vaultOn() { try { return localStorage.getItem('changan_vault_on') === '1'; } catch (e) { return false; } }
  /* 刷新单飞：并发调用共享同一次刷新。旧 refresh_token 一旦被消费就失效，
     多路并行各刷一次会互相作废，只剩一个能活——启动时车况/定位/行程三路
     并行正好撞上这个坑，表现为“打开 App 没多久就得重登”。 */
  var refreshInflight = null;
  function refreshShared(rt) {
    if (refreshInflight) return refreshInflight;
    var p = refreshToken(rt).then(function (r) {
      if (r && r.code === 0 && r.data && r.data.access_token) {
        // 刷新一成功立刻存新 token，别等重试——重试被拒时再存就晚了，
        // 旧 refresh_token 已作废、新 refresh_token 又没存下，会话就彻底丢了。
        saveTokens(r.data.access_token, r.data.refresh_token || null);
        saveExpiry(r.data.expires_in);
        if (window.CAULOG) window.CAULOG.log('auth', 'refresh ok');
      } else {
        if (window.CAULOG) window.CAULOG.log('auth', 'refresh fail code=' + (r && r.code));
      }
      return r;
    }, function (e) {
      if (window.CAULOG) window.CAULOG.log('auth', 'refresh fail 网络');
      return { code: -1, msg: (e && e.message) || '网络请求失败', _netErr: true };
    });
    refreshInflight = p;
    p.then(function () { if (refreshInflight === p) refreshInflight = null; }, function () { if (refreshInflight === p) refreshInflight = null; });
    return p;
  }
  async function withRefresh(fn, token, refreshTokenValue) {
    var tk = token, rt = refreshTokenValue, pTk = null, pRt = null;
    // vault 开着：过期响应原样返回，app.js cc0 去走 vault 取 token 重试，
    // 这里绝不本地刷新（主动与反应式都跳过）。
    if (vaultOn()) return fn(tk);
    // 快过期先主动刷新（单飞），别等到 code==2 再抢刷
    if (tk && rt && isNearExpiry()) {
      var r0 = await refreshShared(rt);
      if (r0 && r0.code === 0 && r0.data && r0.data.access_token) {
        tk = r0.data.access_token;
        if (r0.data.refresh_token) rt = r0.data.refresh_token;
        pTk = tk; pRt = rt; // 主动刷新的新凭证要带回上层，否则内存态还拿着已作废的旧 RT
      }
      // 主动刷新失败/断网：继续用旧 token 调接口，由下面的 reactive 逻辑处理
    }
    var j = await fn(tk);
    if (j && isExpired(j) && rt) {
      // 并发调用可能已刷出新凭证：先读本地最新值，别拿已作废的旧 RT 再刷一次
      var curTk = getToken(), curRt = getRefresh();
      if (curTk && curTk !== tk) {
        var j2 = await fn(curTk);
        if (j2 && !isExpired(j2)) {
          j2._newToken = curTk;
          if (curRt) j2._newRefreshToken = curRt;
          return j2;
        }
        j = j2;
      }
      if (curRt) rt = curRt;
      var r = await refreshShared(rt);
      if (r && r._netErr) throw new Error('网络请求失败');
      if (r && r.code === 0 && r.data && r.data.access_token) {
        j = await fn(r.data.access_token);
        if (j && !isExpired(j)) {
          j._newToken = r.data.access_token;
          if (r.data.refresh_token) j._newRefreshToken = r.data.refresh_token;
        }
        // 刷新成功但重试仍过期：不踢回登录（多半是服务端瞬时问题），新 token
        // 已经保存，下次调用会再试；只有刷新本身失败才算会话死亡。
        return j;
      }
      // 反应式刷新被拒：主动刷新的旧值已被更新的刷新取代，别再带回
      pTk = null; pRt = null;
    }
    if (j && isExpired(j)) {
      // 最后一道防线：并发刷新可能刚存了新凭证，再试一次新 token，别急着判死刑
      var curTk2 = getToken();
      if (curTk2 && curTk2 !== tk) {
        var j3 = await fn(curTk2);
        if (j3 && !isExpired(j3)) {
          j3._newToken = curTk2;
          var curRt2 = getRefresh();
          if (curRt2) j3._newRefreshToken = curRt2;
          return j3;
        }
      }
      if (window.CAULOG) window.CAULOG.log('auth', '登录过期需重登');
      j = Object.assign({}, j, { code: 2, msg: '登录已过期，请重新登录', relogin: true });
      delete j._newToken;
      delete j._newRefreshToken;
    }
    if (pTk && j && !j._newToken) { j._newToken = pTk; if (pRt) j._newRefreshToken = pRt; }
    return j;
  }
  async function getOpenToken(rt) {
    var r = await httpRaw(OPEN + '/oauth/token', {
      method: 'POST',
      headers: { 'Authorization': OPEN_BASIC, 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Dart/3.6 (dart:io)' },
      body: form({ grant_type: 'refresh_token', refresh_token: rt, client_id: OPEN_CLIENT_ID, client_secret: '' })
    });
    var j = parseJson(r.text);
    // 换 open_token 也可能轮换 refresh_token：不保存就等于丢了新凭证，
    // 下次 access_token 过期再刷旧的就刷不动，直接回登录页。
    var nrt = j.refresh_token || (j.data && j.data.refresh_token);
    if (nrt) {
      saveTokens(null, nrt);
      /* 开放网关换 token 轮换了 RT：保活开着时立刻回传服务器，
         否则服务器队列拿旧 RT 刷会被拒。开关关着时 uploadCurrent 是 no-op。 */
      try { if (window.CATV) window.CATV.uploadCurrent(); } catch (e) {}
    }
    return j;
  }

  /* ---------- base64 / DER / SHA-256 / RSA-OAEP（纯 JS 兜底） ---------- */
  function b64ToBytes(b64) {
    var bin = atob(String(b64).replace(/\s/g, ''));
    var u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  function bytesToB64(bytes) {
    var bin = '';
    for (var i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    return btoa(bin);
  }
  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
  var SHA_K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  function sha256(msg) {
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var l = msg.length;
    var paddedLen = (((l + 9 + 63) >> 6) << 6);
    var m = new Uint8Array(paddedLen);
    m.set(msg);
    m[l] = 0x80;
    var bl = l * 8;
    m[paddedLen - 1] = bl & 255; m[paddedLen - 2] = (bl >>> 8) & 255; m[paddedLen - 3] = (bl >>> 16) & 255; m[paddedLen - 4] = (bl >>> 24) & 255;
    var w = new Array(64);
    for (var off = 0; off < paddedLen; off += 64) {
      for (var t = 0; t < 16; t++) w[t] = (m[off + t * 4] << 24) | (m[off + t * 4 + 1] << 16) | (m[off + t * 4 + 2] << 8) | m[off + t * 4 + 3];
      for (t = 16; t < 64; t++) {
        var s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        var s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (t = 0; t < 64; t++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ ((~e) & g);
        var temp1 = (h + S1 + ch + SHA_K[t] + w[t]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + temp1) | 0; d = c; c = b; b = a; a = (temp1 + temp2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    var out = new Uint8Array(32);
    for (var i = 0; i < 8; i++) { out[i * 4] = (H[i] >>> 24) & 255; out[i * 4 + 1] = (H[i] >>> 16) & 255; out[i * 4 + 2] = (H[i] >>> 8) & 255; out[i * 4 + 3] = H[i] & 255; }
    return out;
  }
  function mgf1(seed, len) {
    var out = new Uint8Array(len);
    var counter = 0, done = 0;
    while (done < len) {
      var c = new Uint8Array(4);
      c[0] = (counter >>> 24) & 255; c[1] = (counter >>> 16) & 255; c[2] = (counter >>> 8) & 255; c[3] = counter & 255;
      var input = new Uint8Array(seed.length + 4);
      input.set(seed); input.set(c, seed.length);
      var h = sha256(input);
      var take = Math.min(h.length, len - done);
      out.set(h.subarray(0, take), done);
      done += take; counter++;
    }
    return out;
  }
  function xorBytes(a, b) { var o = new Uint8Array(a.length); for (var i = 0; i < a.length; i++) o[i] = a[i] ^ b[i]; return o; }
  function derRead(buf, off) {
    var tag = buf[off++];
    var len = buf[off++];
    if (len & 0x80) { var n = len & 0x7f; len = 0; for (var i = 0; i < n; i++) len = (len << 8) | buf[off++]; }
    return { tag: tag, head: off, end: off + len };
  }
  function bytesToBigInt(bytes) {
    var hex = '';
    for (var i = 0; i < bytes.length; i++) hex += ('0' + bytes[i].toString(16)).slice(-2);
    return BigInt('0x' + (hex || '0'));
  }
  function derBigInt(buf, node) { return bytesToBigInt(buf.subarray(node.head, node.end)); }
  function modPow(base, exp, mod) {
    var r = 1n, b = base % mod, e = exp;
    while (e > 0n) { if (e & 1n) r = (r * b) % mod; e >>= 1n; b = (b * b) % mod; }
    return r;
  }
  function rsaEncryptJs(pubB64, plaintext) {
    var buf = b64ToBytes(pubB64);
    var outer = derRead(buf, 0);
    var p = outer.head;
    var alg = derRead(buf, p); p = alg.end;
    var bitStr = derRead(buf, p);
    var rsaSeq = derRead(buf, bitStr.head + 1);
    var q = rsaSeq.head;
    var modNode = derRead(buf, q); q = modNode.end;
    var expNode = derRead(buf, q);
    var n = derBigInt(buf, modNode), e = derBigInt(buf, expNode);
    var k = Math.ceil(n.toString(2).length / 8);
    var mBytes = new TextEncoder().encode(plaintext);
    var hLen = 32;
    if (mBytes.length > k - 2 * hLen - 2) throw new Error('加密数据过长');
    var lHash = sha256(new Uint8Array(0));
    var db = new Uint8Array(k - hLen - 1);
    db.set(lHash, 0);
    db[k - hLen - 1 - mBytes.length - 1] = 1;
    db.set(mBytes, k - hLen - 1 - mBytes.length);
    var seed = new Uint8Array(hLen);
    (window.crypto || {}).getRandomValues ? window.crypto.getRandomValues(seed) : seed.fill(1);
    var maskedDB = xorBytes(db, mgf1(seed, k - hLen - 1));
    var maskedSeed = xorBytes(seed, mgf1(maskedDB, hLen));
    var em = new Uint8Array(k);
    em[0] = 0; em.set(maskedSeed, 1); em.set(maskedDB, 1 + hLen);
    var m = bytesToBigInt(em);
    var c = modPow(m, e, n);
    var hex = c.toString(16);
    if (hex.length % 2) hex = '0' + hex;
    var cb = new Uint8Array(hex.length / 2);
    for (var i = 0; i < cb.length; i++) cb[i] = parseInt(hex.substr(i * 2, 2), 16);
    var cBytes = new Uint8Array(k);
    cBytes.set(cb, k - cb.length);
    return bytesToB64(cBytes);
  }
  async function rsaEncrypt(pubB64, plaintext) {
    var subtle = window.crypto && window.crypto.subtle;
    if (subtle) {
      try {
        var key = await subtle.importKey('spki', b64ToBytes(pubB64), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
        var ct = await subtle.encrypt({ name: 'RSA-OAEP' }, key, new TextEncoder().encode(plaintext));
        return bytesToB64(new Uint8Array(ct));
      } catch (e) { /* 掉到纯 JS 实现 */ }
    }
    return rsaEncryptJs(pubB64, plaintext);
  }

  /* ---------- 控车总时限：PIN+公钥+下发+轮询全程最多 20 秒 ----------
     wrapControl 再留约 10 秒给操作记录轮询，整单 30 秒封顶。单步 15 秒
     超时是兜底，总时限才是给用户的承诺。超时分两种：指令还没下发成功
     是真失败，报“控制超时，请检查网络后重试”，不走代理重试（别重复下发）；
     已拿到 taskId 说明指令已下发，轮询超时只返回“已下发”，由操作记录
     确认，别报成硬失败。 */
  var CTRL_DEADLINE_MS = 20000;
  var CTRL_TIMEOUT_MSG = '控制超时，请检查网络后重试';
  function ctrlTimeout() { var e = new Error(CTRL_TIMEOUT_MSG); e._ctrlTimeout = true; return e; }
  function isCtrlTimeout(e) { return !!e && (e._ctrlTimeout === true || e.message === '请求超时' || e.name === 'AbortError' || /abort/i.test(e.message || '')); }
  function raceCtrl(p, deadline) {
    var left = deadline - Date.now();
    if (left <= 0) return Promise.reject(ctrlTimeout());
    return new Promise(function (resolve, reject) {
      var done = false;
      var t = setTimeout(function () { if (!done) { done = true; reject(ctrlTimeout()); } }, left);
      p.then(function (v) { if (!done) { done = true; clearTimeout(t); resolve(v); } },
             function (e) { if (!done) { done = true; clearTimeout(t); reject(e); } });
    });
  }

  /* ---------- 控车 v3：PIN 验证码 -> 公钥 -> RSA 加密 -> execute -> 轮询 ---------- */
  async function controlExecute(p) {
    var deadline = Date.now() + CTRL_DEADLINE_MS;
    var t1 = Date.now(), pinRes, keyRes, ex;
    try { pinRes = await raceCtrl(postForm(INCALL + '/app2/api/control/createPinVerifyCode', form({ token: p.token })), deadline); }
    catch (e) { ulog('ctrl', 'direct pin fail ' + (Date.now() - t1) + 'ms' + (isCtrlTimeout(e) ? ' 超时' : '') + ' ' + (e && e.message || '')); throw isCtrlTimeout(e) ? ctrlTimeout() : e; }
    ulog('ctrl', 'direct pin ' + (pinRes.code === 0 ? 'ok' : 'fail ' + failDetail(pinRes)) + ' ' + (Date.now() - t1) + 'ms');
    if (pinRes.code !== 0) throw new Error(pinRes.msg || 'PIN 获取失败');
    var pinVerifyCode = (typeof pinRes.data === 'string') ? pinRes.data : (pinRes.data && pinRes.data.pinVerifyCode) || '';
    var t2 = Date.now();
    try { keyRes = await raceCtrl(getJson(INCALL + '/app2/api/v2/security/key?carId=' + encodeURIComponent(p.carId) + '&moblie=&token=' + encodeURIComponent(p.token)), deadline); }
    catch (e) { ulog('ctrl', 'direct key fail ' + (Date.now() - t2) + 'ms' + (isCtrlTimeout(e) ? ' 超时' : '') + ' ' + (e && e.message || '')); throw isCtrlTimeout(e) ? ctrlTimeout() : e; }
    ulog('ctrl', 'direct key ' + (keyRes.code === 0 ? 'ok' : 'fail ' + failDetail(keyRes)) + ' ' + (Date.now() - t2) + 'ms');
    if (keyRes.code !== 0) throw new Error(keyRes.msg || '公钥获取失败');
    var pubB64 = (typeof keyRes.data === 'string') ? keyRes.data : (keyRes.data && (keyRes.data.publicKey || keyRes.data.key)) || '';
    if (!pubB64) throw new Error('公钥获取失败');
    var pl = { pinVerifyCode: pinVerifyCode, cmd: p.cmd, type: p.cmd, pin: p.pin, wifiPassword: '' };
    if (typeof p.temp === 'number' && p.temp >= 18 && p.temp <= 32) pl.temperature = p.temp;
    var payload = JSON.stringify(pl);
    var s = await rsaEncrypt(pubB64, payload);
    var t3 = Date.now();
    try { ex = await raceCtrl(postForm(INCALL + '/app2/api/v3/control/execute', form({ carId: p.carId, token: p.token, isNev: '0', s: s })), deadline); }
    catch (e) {
      // execute 超时（15 秒无响应/总时限到）：请求已发出、响应未知，是中间态不是硬失败，
      // 回“已下发”由操作记录确认；只有请求根本没发出去（网络层错误）才抛给上层走代理重试。
      ulog('ctrl', 'direct execute fail ' + (Date.now() - t3) + 'ms' + (isCtrlTimeout(e) ? ' 超时' : '') + ' ' + (e && e.message || ''));
      if (isCtrlTimeout(e)) return { result: '已下发', _uncertain: true };
      throw e;
    }
    ulog('ctrl', 'direct execute ' + (ex.code === 0 ? 'ok' : 'fail ' + failDetail(ex)) + ' ' + (Date.now() - t3) + 'ms taskId=' + ((ex.data && ex.data.taskId) ? '有' : '无'));
    if (ex.code !== 0) throw new Error((ex.data && ex.data.msg) || ex.msg || '指令发送失败');
    var taskId = ex.data && ex.data.taskId;
    if (!taskId) return { result: '已下发' };
    for (var i = 0; i < 8; i++) {
      if (Date.now() >= deadline) { ulog('ctrl', 'direct poll 超时已下发'); return { result: '已下发', taskId: taskId, _uncertain: true }; }
      await new Promise(function (r) { setTimeout(r, 500); });
      if (Date.now() >= deadline) { ulog('ctrl', 'direct poll 超时已下发'); return { result: '已下发', taskId: taskId, _uncertain: true }; }
      var tp = Date.now(), info;
      try { info = await raceCtrl(postForm(INCALL + '/api/car/getControlInfo', form({ token: p.token, carId: p.carId, id: taskId, isNev: '0' })), deadline); }
      catch (e) {
        if (isCtrlTimeout(e)) { ulog('ctrl', 'direct poll ' + (i + 1) + ' 超时已下发 ' + (Date.now() - tp) + 'ms'); return { result: '已下发', taskId: taskId, _uncertain: true }; }
        ulog('ctrl', 'direct poll ' + (i + 1) + ' fail ' + (Date.now() - tp) + 'ms ' + (e && e.message || ''));
        continue;
      }
      if (info.code === 0 && info.data) {
        var st = info.data.handleStatus;
        ulog('ctrl', 'direct poll ' + (i + 1) + ' ' + (st || '无状态') + ' ' + (Date.now() - tp) + 'ms');
        if (st === 'Completed') return { result: '成功', taskId: taskId };
        if (st === 'Failed') throw new Error(info.data.handleStatusDesc || '执行失败');
      } else {
        ulog('ctrl', 'direct poll ' + (i + 1) + ' fail code=' + info.code + ' ' + (Date.now() - tp) + 'ms');
      }
    }
    ulog('ctrl', 'direct poll 8 轮未回执已下发');
    return { result: '已下发', taskId: taskId, _uncertain: true };
  }
  async function controlWithRetry(p, refresh) {
    try {
      return await controlExecute(p);
    } catch (e) {
      if (refresh && looksExpired(e.message || '')) {
        if (vaultOn()) throw e; // vault 开着不本地刷，过期由 app.js cc0 走 vault 重试
        var r = await refreshShared(refresh); // 单飞共享，refreshShared 里已存新 token
        if (r && r.code === 0 && r.data && r.data.access_token) {
          return await controlExecute({ token: r.data.access_token, carId: p.carId, cmd: p.cmd, pin: p.pin, temp: p.temp });
        }
      }
      throw e;
    }
  }

  /* ---------- action 分发：返回体与 /api/changan 代理同形 ---------- */
  async function direct(action, extra) {
    extra = extra || {};
    await prefsRestore(); // localStorage 被清过时，从 Preferences 恢复凭证
    var token = getToken(), refresh = getRefresh();
    try {
      switch (action) {
        case 'sendCode': {
          if (!/^1\d{10}$/.test(extra.phone || '')) return fail('手机号格式不对');
          var j0 = await postForm(INCALL + '/api/sms/sendAuthcode', form({ phone: extra.phone }));
          return { ok: j0.code === 0, message: j0.msg || '', raw: j0 };
        }
        case 'login': {
          if (!/^1\d{10}$/.test(extra.phone || '') || !/^\d{4,6}$/.test(extra.code || '')) return fail('手机号或验证码格式不对');
          var j1 = await postForm(INCALL + '/app2/api/oauth2login/token/stageOne', form({ mobile: extra.phone, vercode: extra.code }));
          if (j1.code !== 0 || !j1.data || !j1.data.access_token) return fail((j1.data && j1.data.msg) || j1.msg || '登录失败', { raw: j1 });
          saveTokens(j1.data.access_token, j1.data.refresh_token || '');
          saveExpiry(j1.data.expires_in);
          return ok({ token: j1.data.access_token, refreshToken: j1.data.refresh_token || '', expiresIn: j1.data.expires_in || 0, phone: extra.phone });
        }
        case 'refresh': {
          if (vaultOn()) return fail('服务端保活已开启，本地刷新已停用');
          var j2 = await refreshShared(extra.refreshToken || refresh);
          if (j2.code !== 0 || !j2.data || !j2.data.access_token) return fail((j2.data && j2.data.msg) || j2.msg || '刷新 token 失败', { raw: j2 });
          saveTokens(j2.data.access_token, j2.data.refresh_token || refresh);
          return ok({ token: j2.data.access_token, refreshToken: j2.data.refresh_token || refresh, expiresIn: j2.data.expires_in || 0 });
        }
        case 'cars': {
          var j3 = await withRefresh(function (t) { return getJson(INCALL + '/app2/api/user/cars?type=0&token=' + encodeURIComponent(t || '')); }, token, refresh);
          if (j3.code !== 0) return fail(j3.msg || '车辆列表读取失败', { raw: j3 });
          return ok({ cars: j3.data || [], newToken: j3._newToken, newRefreshToken: j3._newRefreshToken });
        }
        case 'status': {
          var j4 = await withRefresh(function (t) { return postForm(INCALL + '/app2/api/car/data?carId=' + encodeURIComponent(extra.carId || '') + '&ErrorAutoProjectile=false&toast=false&keys=*&isNev=0&token=' + encodeURIComponent(t || ''), ''); }, token, refresh);
          if (j4.code !== 0) return fail(j4.msg || '车况读取失败', { raw: j4 });
          return ok({ data: j4.data || null, newToken: j4._newToken, newRefreshToken: j4._newRefreshToken });
        }
        case 'location': {
          var j5 = await withRefresh(function (t) { return postForm(INCALL + '/appserver/api/cardata/getCarLocation?carId=' + encodeURIComponent(extra.carId || '') + '&mapType=AMap&loading=false&ErrorAutoProjectile=false&token=' + encodeURIComponent(t || ''), ''); }, token, refresh);
          if (j5.code !== 0) return fail(j5.msg || '定位失败', { raw: j5 });
          return ok({ data: j5.data || null, newToken: j5._newToken, newRefreshToken: j5._newRefreshToken });
        }
        case 'trips': {
          var j6 = await withRefresh(function (t) { return getJson(INCALL + '/app2/api/driving?carId=' + encodeURIComponent(extra.carId || '') + '&startDate=' + encodeURIComponent(extra.startDate || '') + '&endDate=' + encodeURIComponent(extra.endDate || '') + '&loading=false&toast=false&ErrorAutoProjectile=false&token=' + encodeURIComponent(t || '')); }, token, refresh);
          if (j6.code !== 0) return fail(j6.msg || '行程读取失败', { raw: j6 });
          var d6 = j6.data;
          return ok({ trips: Array.isArray(d6) ? d6 : (d6 && d6.list) || [], newToken: j6._newToken, newRefreshToken: j6._newRefreshToken });
        }
        case 'track': {
          var j7 = await withRefresh(function (t) { return postForm(INCALL + '/appserver/api/cardata/historyTrackFromDayTableByDate?carId=' + encodeURIComponent(extra.carId || '') + '&startDate=' + encodeURIComponent(extra.startDate || '') + '&endDate=' + encodeURIComponent(extra.endDate || '') + '&loading=false&toast=false&ErrorAutoProjectile=false&token=' + encodeURIComponent(t || ''), ''); }, token, refresh);
          if (j7.code !== 0) return fail(j7.msg || '轨迹读取失败', { raw: j7 });
          return ok({ data: j7.data || null, newToken: j7._newToken, newRefreshToken: j7._newRefreshToken });
        }
        case 'history': {
          var page = extra.page || 0, pageSize = extra.pageSize || 20;
          var now = new Date();
          var fmt = function (d) { return d.toISOString().slice(0, 19).replace(/:/g, '%3A').replace('T', '+'); };
          var endTime = fmt(now);
          var start = new Date(now.getTime() - 30 * 24 * 3600 * 1000);
          var startTime = fmt(start);
          var j8 = await withRefresh(function (t) { return getJson(INCALL + '/appserver/api/car/getControlActionHistory?carId=' + encodeURIComponent(extra.carId || '') + '&pageSize=' + pageSize + '&page=' + page + '&startTime=' + startTime + '&endTime=' + endTime + '&loading=false&toast=false&ErrorAutoProjectile=false&token=' + encodeURIComponent(t || '')); }, token, refresh);
          if (j8.code !== 0) { ulog('call', 'history fail ' + failDetail(j8)); return fail(j8.msg || '操作记录读取失败', { raw: j8 }); }
          var d8 = j8.data;
          return ok({ list: Array.isArray(d8) ? d8 : (d8 && d8.list) || [], newToken: j8._newToken, newRefreshToken: j8._newRefreshToken });
        }
        case 'control': {
          if (ALLOWED.indexOf(extra.cmd) === -1) return fail('不支持的指令');
          if (!extra.carId) return fail('未绑定车辆，请先登录');
          if (!/^\d{4,8}$/.test(extra.pin || '')) return fail('请先输入车辆 PIN 码');
          var r9 = await controlWithRetry({ token: token, carId: extra.carId, cmd: extra.cmd, pin: extra.pin }, refresh);
          return ok(r9);
        }
        case 'controlStatus': {
          var j10 = await withRefresh(function (t) { return postForm(INCALL + '/api/car/getControlInfo', form({ token: t, carId: extra.carId, id: extra.taskId, isNev: '0' })); }, token, refresh);
          if (j10.code !== 0 || !j10.data) return fail(j10.msg || '状态查询失败', { raw: j10 });
          return ok({ handleStatus: j10.data.handleStatus || '', desc: j10.data.handleStatusDesc || '' });
        }
        case 'air': {
          var cmd = extra.open ? 'openAir' : 'closeAir';
          var tmp = (typeof extra.temp === 'number' && extra.temp >= 18 && extra.temp <= 32) ? extra.temp : null;
          if (extra.channel === 'official') {
            if (!extra.carId) return fail('未绑定车辆，请先登录');
            if (!/^\d{4,8}$/.test(extra.pin || '')) return fail('请先输入车辆 PIN 码');
            var ra = await controlWithRetry({ token: token, carId: extra.carId, cmd: cmd, pin: extra.pin, temp: tmp }, refresh);
            return ok(ra);
          }
          var ot = await getOpenToken(refresh);
          var openToken = ot.open_token || (ot.data && ot.data.open_token) || '';
          if (!openToken) return fail((ot.data && ot.data.msg) || ot.msg || '换取 open_token 失败', { raw: ot });
          var rr = await httpRaw(OPEN + '/openc-apigw/vrtm-agent/api/v2/open/car-control/', {
            method: 'POST',
            headers: { 'x-vcs-nonce': 'WYYL', 'x-vcs-timestamp': String(Math.floor(Date.now() / 1000)), 'x-vcs-user-access-token': openToken, 'Content-Type': 'application/json; charset=utf-8', 'User-Agent': 'okhttp/3.10.0' },
            body: JSON.stringify({ carId: extra.carId, mapArgsJson: tmp === null ? '{}' : JSON.stringify({ temperature: tmp }), senderType: 'APP', cmd: cmd })
          });
          var jj = parseJson(rr.text);
          if (jj.code !== 0 && jj.code !== undefined) return fail(jj.msg || '空调指令失败', { raw: jj });
          return ok({ result: '已下发', raw: jj });
        }
        case 'oprec': {
          var j11 = await withRefresh(function (t) { return getJson(INCALL + '/appserver/api/remotecontrol/operation/getOperationByToken?token=' + encodeURIComponent(t || '')); }, token, refresh);
          if (j11.code !== 0) { ulog('call', 'oprec fail ' + failDetail(j11)); return fail(j11.msg || '操作记录读取失败', { raw: j11 }); }
          var d11 = j11.data;
          return ok({ list: Array.isArray(d11) ? d11 : (d11 && d11.list) || [], newToken: j11._newToken, newRefreshToken: j11._newRefreshToken });
        }
        case 'pano': {
          // 2.1.8：参数按原版查询串对齐——pageIndex=0&pageSize=40&carId&fileType=1&
          // ErrorAutoProjectile=false&token&isNev=0&deviceId=固定值；去掉 userId 与随机 deviceId。方法保持 POST。
          var j12 = await withRefresh(function (t) { return postForm(INCALL + '/appserver/api/file/getMediaFilesByUserIdAndCarId', form({ pageIndex: 0, pageSize: 40, carId: extra.carId || '', fileType: 1, ErrorAutoProjectile: false, token: t || '', isNev: 0, deviceId: '00000000-4627-0c29-ffff-ffffef05ac4a' })); }, token, refresh);
          if (j12.code !== 0) return fail(j12.msg || '全景照片读取失败', { raw: j12 });
          return ok({ data: j12.data || null, newToken: j12._newToken, newRefreshToken: j12._newRefreshToken });
        }
        default:
          return fail('未知 action');
      }
    } catch (e) {
      var m = e.message || '请求失败';
      if (looksExpired(m)) return fail('登录已过期，请重新登录', { relogin: true });
      // 控车定时超时是已定论的失败：不定 net，app.js 不再改走代理重试，
      // 避免重复下发同一条指令，也避免再拖 15 秒。
      if (e && e._ctrlTimeout) return fail(m);
      // 只有真正的网络层错误才标 net（app.js 才改走代理重试）：PIN/公钥/
      // 指令发送失败、poll 回 Failed 都是业务错，原样返回，绝不重复下发。
      if (/网络请求失败|请求超时|fetch failed|Failed to fetch|Network request failed|aborted/i.test(m) || (e && e.name === 'AbortError')) return fail(m, { net: true });
      return fail(m);
    }
  }

  window.ChanganDirect = direct;

  /* 测试用：覆盖控车总时限（毫秒）与读取当前值，生产代码不调用。 */
  direct._testSetCtrlDeadline = function (ms) { if (ms > 0) CTRL_DEADLINE_MS = ms; };
  direct._testGetCtrlDeadline = function () { return CTRL_DEADLINE_MS; };
})();
