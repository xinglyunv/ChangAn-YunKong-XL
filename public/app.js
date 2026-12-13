/* 长安远程 · 免费版 — 长安直连官方接口，失败走管理后台 /admin/api/changan 代理；验证走飞鸟快验 /Api + 管理后台 /admin/api。
   不写任何密钥 / 盐；飞鸟 AppId（10001）与 Api 名 MD5 表按设计放在客户端（Api 名本就是公开的调用标识）。
   token 只存 localStorage，PIN 只存 sessionStorage。
   读接口随 body 带 refreshToken：长安返回 code==2 时代理自动刷新一次再重试，
   成功响应多带 newToken / newRefreshToken，前端收到后立即更新 localStorage。 */
(function () {
  'use strict';
  var L=localStorage,M=Math,ST=String,JS=JSON.stringify,TO=setTimeout,DN=Date.now;
  function QA(s){return document.querySelectorAll(s);}
  function QS(s){return document.querySelector(s);}
  var VERSION = '2.3.0';
  // 长安接口原生已直连（window.ChanganDirect）；直连失败走自己服务器代理
  // wwa.yxmama.com/admin/api/changan（2026-12-12 从 Vercel 迁入管理后台，
  // 彻底不用 Vercel）。H5 同样走该代理，不再依赖同源 /api。
  var API_BASE = 'https://wwa.yxmama.com/admin';
  function apiUrl(p) { return API_BASE + p; }
  var LS = { token: 'changan_token', refresh: 'changan_refresh', phone: 'changan_phone', theme: 'changan_theme', wallpaper: 'changan_wallpaper', device: 'changan_device_id', air: 'changan_air_on', fntok: 'changan_fntoken', fnka: 'changan_fnka', layout: 'changan_home_layout', show3d: 'changan_show3d', exp: 'changan_token_exp' };
  var BO='busyOverlay',TM='thanksModal',TD='tripDate',OB='object',SG=sessionStorage,HD='hidden',AJ='application/json';
  var SS = { pin: 'changan_pin' };
  // 高频字面量与 localStorage 读写收成短名：部署包 131072 字节上限，minify 不去重，
  // 重复字面量只能手写收拢。LG/LW/LR 与下面 NA/NB/LD/UD/EF 都是纯别名，不改行为。
  var NA = '未获取', NB = '未绑定车辆', LD = 'LockDoor', UD = 'UnLockDoor', EF = '执行失败';
  function LG(k) { return L.getItem(k); }
  function LW(k, v) { L.setItem(k, v); }
  function LR(k) { L.removeItem(k); }
  var ALLOWED = [LD, UD, 'OpenWindow', 'CloseWindow', 'WindowSlit', 'SkyWindowLiftUp', 'OpenDormer', 'CloseDormer', 'RemoteSearchCar', 'OpenEngine', 'CloseEngine', 'FlashLight', 'photograph'];

  var S = {
    token: LG(LS.token) || '',
    refreshToken: LG(LS.refresh) || '',
    phone: LG(LS.phone) || '',
    cars: [], carId: '', statusData: null, locData: null,
    airOn: LG(LS.air) === '1',
    seatHeat: { fl: 0, fr: 0 }, fan: 0, circ: '内循环', defFront: false, defRear: false,
    locked: null, fuelMode: 'pct', engOn: false, body: null, grown: false,
    donateQr: { wechat: '', alipay: '' }, contact: '', qq: null, letters: [], pop: null
  };

  /* ---------- 车型 → 3D 模型 ---------- */
  // 只认车辆接口返回的 series 码精确值（不分大小写）；seriesName 永远不参与匹配，
  // 更不做前缀猜——接口没给或给不出精确值时一律默认 C236（三代逸动），绝不猜成别的车型。
  // 诊断（2026-12-08）：拆包文档只写“车辆列表取 carId、车型、车牌”，没给任何字段名；
  // 代码里 carNameOf 读 carName/seriesName/seriesCode/name/model、renderMine 读
  // plateNo/plate/plateNumber、vin/vinCode——全是“可能叫这个”的宽容读取，没有一份实测
  // 抓包证明车辆对象到底长什么样。所以修法不是“把 seriesCode 改成别的名”，而是
  // 归一化：顶层或一层嵌套对象（series/carInfo/car/data/vehicle）里所有叫 series
  // 码的字段（seriesCode/series/carSeriesCode/series_code/seriescode）都认，
  // 但值仍须是 13 个已知码之一才认；seriesName 永远不读。接口真没给精确值就默认 C236。
  var CAR_MODEL_KEYS = ['c211', 'c236', 'c281', 'c281_p', 'c589', 'c589_p', 'cd569', 's202', 's203', 's203_p', 's311', 's311_p', 's311mca'];
  // 2.0.9：照抄岁岁长安 v7.8.60 的 detectModelKey（js/app.js 99-120）：
  // 三路候选——raw 的 - 变 _、raw 按 - 取首段、raw 去非字母数字，精确匹配码表；
  // 匹配不上取最长前缀（候选以码表 key 开头，key 越长越优先）；认不出返回 null（外层默认 c236）。
  // 注意与 1.0.8 旧逻辑的区别：旧逻辑两边都去掉 _ 再比，'C281P' 会认成 c281_p；
  // 他的逻辑里 'C281P' 精确对不上、只以前缀对上 c281。按他的来。
  function detectModelKey(seriesCode) {
    if (!seriesCode) return null;
    var raw = ST(seriesCode).toLowerCase().trim();
    var cands = [raw.replace(/[-_]/g, '_'), raw.split('-')[0], raw.replace(/[^a-z0-9]/g, '')];
    for (var i = 0; i < cands.length; i++) if (CAR_MODEL_KEYS.indexOf(cands[i]) !== -1) return cands[i];
    var best = null;
    for (var j = 0; j < CAR_MODEL_KEYS.length; j++) {
      for (var k = 0; k < cands.length; k++) {
        if (cands[k].indexOf(CAR_MODEL_KEYS[j]) === 0 && (!best || CAR_MODEL_KEYS[j].length > best.length)) best = CAR_MODEL_KEYS[j];
      }
    }
    return best;
  }
  var SERIES_CODE_FIELDS = ['seriescode', 'series', 'carseriescode', 'series_code'];
  function carModelKeyOf(car) {
    if (!car || typeof car !== OB) return null;
    function scan(obj) {
      if (!obj || typeof obj !== OB) return null;
      var ks = Object.keys(obj);
      for (var i = 0; i < ks.length; i++) {
        var lk = ks[i].toLowerCase().replace(/[^a-z0-9]/g, '');
        if (SERIES_CODE_FIELDS.indexOf(lk) !== -1) {
          var k = detectModelKey(obj[ks[i]]);
          if (k) return k;
        }
      }
      return null;
    }
    var k = scan(car);
    if (k) return k;
    // 一层嵌套对象：键名大小写不敏感（carInfo / CarInfo 都认）
    var nested = ['series', 'carinfo', 'car', 'data', 'vehicle'];
    var cks = Object.keys(car);
    for (var j = 0; j < nested.length; j++) {
      for (var m = 0; m < cks.length; m++) {
        if (cks[m].toLowerCase().replace(/[^a-z0-9]/g, '') !== nested[j]) continue;
        var sub = car[cks[m]];
        if (sub && typeof sub === OB) { k = scan(sub); if (k) return k; }
      }
    }
    return null;
  }
  function applyCarModel() {
    if (!window.Changan3D || !window.Changan3D.setModel) return;
    // A2：手动选的车型（设置 → 自定义车模，存 changan_car_model）优先于自动识别；'auto' 或未设时走自动识别。
    var m = null;
    try { m = LG('changan_car_model'); } catch (e) {}
    if (m && m !== 'auto' && CAR_MODEL_KEYS.indexOf(m) !== -1) { window.Changan3D.setModel(m); return; }
    var car = cC();
    if (!car) return; // 还没读到当前车就不加载任何车模，等车辆列表回来再按当前车加载一个
    var key = carModelKeyOf(car) || 'c236';
    window.Changan3D.setModel(key);
  }

  function $(id) { return document.getElementById(id); }
  // 包体精简（2.0.9，131072 字节上限）：ae = addEventListener 简写，tc = textContent 赋值简写。
  function ae(el, ev, fn, opt) { el.addEventListener(ev, fn, opt); }
  function tc(el, v) { el.textContent = v; }
  // 短标识符对照（测试抽取的函数/变量名一律未动）：S=state，HL=homeLayout，HE=homeEditing，
  // ST=String，JS=JSON.stringify，TO=setTimeout，DN=Date.now，BO/TM/TD=常用 id，OB='object'，SG=sessionStorage，HD='hidden'，AJ='application/json'，RS=md5 轮换表，LS.exp=token 过期键。
  // rF=refreshInflight，fA=fuelIntroArmed，tT=toastTimer，pZ=pullZoom，cC=currentCar，
  // rA=renderAir，sT=setText，cc=callChangan，rS=refreshStatus，sP=showPane，rHA=renderHomeActions。
  function show(el) { if (el) el.classList.remove('hidden'); }
  function hide(el) { if (el) el.classList.add('hidden'); }
  function sT(id, v) { var el = $(id); if (el) tc(el, v); }
  function esc(s) { return ST(s).replace(/[&<>\"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmt(v, unit) {
    if (v === undefined || v === null || v === '') return NA;
    if (typeof v === OB) {
      if (v.value !== undefined) return fmt(v.value, unit);
      if (Array.isArray(v)) return v.map(function (x) { return fmt(x); }).join(' / ');
      return NA;
    }
    return ST(v) + (unit || '');
  }
  function todayStr() { var d = new Date(); return d.getFullYear() + '-' + ST(d.getMonth() + 1).padStart(2, '0') + '-' + ST(d.getDate()).padStart(2, '0'); }

  var tT = null;
  function toast(msg) {
    var t = $('toast'); if (!t) return;
    t.style.color = '#fff'; t.style.background = 'rgba(28,30,36,.96)';
    tc(t, msg); show(t); t.classList.add('show');
    clearTimeout(tT);
    tT = TO(function () { t.classList.remove('show'); hide(t); }, 2600);
  }

  // C4 失败提示总开关（默认开）：操作失败的 toast 一律走这里，关掉就不弹。
  // 开关读 localStorage changan_fail_toast，'0'=关；设置页在 features209.js 里。
  function failToast(m) { if (LG('changan_fail_toast') !== '0') toast(m); }

  function saveTokens(token, refresh) {
    if (token) { S.token = token; LW(LS.token, token); prefsSet(LS.token, token); }
    if (refresh) { S.refreshToken = refresh; LW(LS.refresh, refresh); prefsSet(LS.refresh, refresh); }
    // 保活开着时凭证一变就回传服务器：登录/刷新轮换出的新 RT 不传上去，
    // 服务器还拿旧 RT 刷，旧 RT 已作废就全死。uploadCurrent 开关关着时 no-op。
    if (window.CATV) window.CATV.uploadCurrent();
  }
  function applyNewTokens(res) {
    if (res && (res.newToken || res.newRefreshToken)) saveTokens(res.newToken || null, res.newRefreshToken || null);
  }
  // 原生刷新会直接写 localStorage（成功后抛网络错时回传里没带新 token），内存态 S
  // 就会拿着已作废的旧 RT 去调代理。每次原生调用后都从本地存储同步一次 S，绝不让
  // 代理拿到已作废的 refresh token。
  function syncS() { var t = LG(LS.token), r = LG(LS.refresh); if (t) S.token = t; if (r) S.refreshToken = r; }
  // Preferences（iOS 落 UserDefaults）镜像：防 localStorage 被清。只在原生环境有插件时用。
  function prefs() { try { var P = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Preferences; return (P && P.get && P.set) ? P : null; } catch (e) { return null; } }
  function prefsSet(k, v) { var P = prefs(); if (!P) return; try { P.set({ key: k, value: ST(v) }).catch(function () {}); } catch (e) {} }
  async function restorePrefs() {
    try {
      var P = prefs(); if (!P || LG(LS.token)) return;
      var ks = [LS.token, LS.refresh, LS.exp];
      for (var i = 0; i < ks.length; i++) { var r = await P.get({ key: ks[i] }); if (r && r.value) LW(ks[i], r.value); }
      syncS();
    } catch (e) {}
  }
  function saveExp(s) { try { if (s && s > 0) { var v = ST(DN() + s * 1000); LW(LS.exp, v); prefsSet(LS.exp, v); } } catch (e) {} }
  function nearExp() { try { var v = parseInt(LG(LS.exp) || '', 10); return !!v && DN() > v - 6e5; } catch (e) { return false; } }
  // 启动/回前台先刷后调：token 已过期或快过期时，先等一次刷新完成再调接口，
  // 别让首个接口拿着过期 token 去撞，也别让并行调用各刷一次。
  // 2.1.7 服务端代保活（tokenvault.js，window.CATV）：开关开着时从服务器取
  // 新鲜 token 代替本地刷新；关着返回 false 走原来逻辑；dead=凭证已死，
  // offline=服务器连不上（调用方用本地 token 顶着，别清登录）。
  async function freshVault() {
    var V = window.CATV;
    if (!V || !V.on()) return false;
    var f = null;
    try { f = await V.fresh(); } catch (e) { return 'offline'; }
    if (f && f.dead) {
      // 保活凭证被长安明确拒绝（多半在别处登录顶掉了）：明确告诉用户怎么恢复，
      // 别只默默掉回登录页。调用方随后 disable() 关开关 + 走重登。
      toast('保活凭证已失效，重新登录后在设置里重新开启保活');
      return 'dead';
    }
    if (f && f.token) { saveTokens(f.token, f.refreshToken); return true; }
    return 'offline';
  }
  async function ensureFresh(force) {
    if (!S.token || !S.refreshToken || (!force && !nearExp())) return false;
    var before = S.token;
    try {
      if (window.ChanganDirect) { await window.ChanganDirect('refresh', {}); syncS(); }
      else await refreshTokensH5();
    } catch (e) {}
    return !!S.token && S.token !== before;
  }
  async function recoverDeadVault() {
    if (window.CATV) window.CATV.disable();
    return ensureFresh(true);
  }
  // H5 刷新单飞：并发调用共享同一次刷新，不让旧 refresh_token 被重复消费。
  // 主动刷新只做在原生模块（changan-direct.js，不在 H5 包体内）；H5 靠
  // reactive 刷新 + 单飞，反应式刷新本身已能保活。
  var rF = null;
  function refreshTokensH5() {
    // 保活开着时本地绝不刷新：服务器定时刷同一个 RT，本地再刷会互相作废。
    // 直接读 localStorage 开关——CATV 外链万一没加载到也不能本地刷。
    if (LG('changan_vault_on') === '1') return false;
    if (rF) return rF;
    var p = fetch(apiUrl('/api/changan'), { method: 'POST', headers: { 'Content-Type': AJ }, body: JS({ action: 'refresh', refreshToken: S.refreshToken }) })
      .then(function (r) { return r.json(); })
      .then(function (j) { if (window.CAULOG) window.CAULOG.log('auth', (j.ok && j.token ? 'ok' : 'fail')); if (j.ok && j.token) { saveTokens(j.token, j.refreshToken); saveExp(j.expiresIn); return true; } return false; })
      .catch(function () { return false; });
    rF = p;
    var c = function () { if (rF === p) rF = null; };
    p.then(c, c);
    return p;
  }

  // 2.0.9 功能模块（features209.js，走 https://wwd.yxmama.com 外链）挂载点：
  // 取 window.CA209 上的某项，不存在时返回 undefined，App 保持旧行为，不报错。
  function HK(n) { var f = window.CA209; return f ? f[n] : undefined; }
  // 加油/保养（fuel-maintenance.js）最小钩子：切到相关页才懒加载，不进冷启动
  // 关键路径；热更新缓存壳会剥掉 index 里的 script 标签，这里兜底补载。
  var fmLoading = false;
  function fmHook(name) {
    if (name !== 'fuel' && name !== 'maintenance' && name !== 'status') return;
    if (window.CAFM) { window.CAFM.onPane(name); return; }
    if (fmLoading) return;
    fmLoading = true;
    var s = document.createElement('script');
    s.src = 'fuel-maintenance.js';
    s.onload = function () { fmLoading = false; if (window.CAFM) window.CAFM.onPane(name); };
    s.onerror = function () { fmLoading = false; };
    document.head.appendChild(s);
  }

  /* ---------- 同源 API ---------- */
  // 直连超时兜底（2.1.1）：原生 CapacitorHttp 在真机上可能永远不返回，await 会卡死界面
  //（登录页点了“获取验证码”没反应就是这么来的：按钮 disabled、没 toast、没倒计时）。
  // 超时由 changan-direct.js 的 httpRaw 兜底（15 秒，见该文件），直连网络层失败时
  // 这里改走 /api/changan 代理；代理 15 秒没回也中断，调用方 toast 后按钮恢复可点。
  // 诊断日志：cc 是所有接口的出入口，包一层记调用与返回（动作名、耗时、成败、返回码）。
  async function cc(a, e, o) {
    var _t0 = DN(), U = window.CAULOG;
    try {
      var r = await cc0(a, e, o); if (U) U.call(a, DN() - _t0, r);
      // 长安风控校验（「存在账户安全，请输入校验码」）：不再只 toast 原文，
      // 弹短信校验框走完重新登录后自动重试原请求一次。
      if (r && needVerifyRes(r) && a !== 'sendCode' && a !== 'login' && !(o && o._verified)) {
        if (await accountVerify()) return cc(a, e, Object.assign({}, o, { _verified: true }));
        return { ok: false, message: '已取消校验，这次操作没有执行' };
      }
      // 校验完重试仍被长安要求校验：短信登录没解开账号风控，别再只
      // toast 原文，明确告诉用户去官方 App 校验一次（2.3.5）。
      if (r && needVerifyRes(r) && o && o._verified) {
        return { ok: false, message: '校验后长安仍要求校验，这次操作没有执行。先去官方长安汽车 App 登录完成一次校验，再回来重试' };
      }
      return r;
    } catch (x) {
      if (U) U.call(a, DN() - _t0, x);
      if (needVerify(x && x.message) && a !== 'sendCode' && a !== 'login' && !(o && o._verified)) {
        if (await accountVerify()) return cc(a, e, Object.assign({}, o, { _verified: true }));
        throw new Error('已取消校验，这次操作没有执行');
      }
      throw x;
    }
  }
  function needVerify(m) { return /校验码/.test(m || ''); }
  // 风控文案不只在 message：控车/空调下发成功、操作记录回执失败时在
  // _verdict（features209 waitRecord），也可能在 result/desc/raw.msg。
  // 只认失败态（!ok 或 _verdictOk===false），成功回执不误弹。
  function needVerifyRes(r) {
    if (!r || (r.ok && r._verdictOk !== false)) return false;
    return needVerify(r.message) || needVerify(r._verdict) || needVerify(r.result) ||
      needVerify(r.desc) || needVerify(r.raw && (r.raw.msg || r.raw.message));
  }
  /* 账户安全校验：长安官方接口风控要求输入校验码时触发。现有接口没有
     「带校验码重试」的参数先例（控车 pinVerifyCode 是 PIN 换的内部码，
     不是短信码），走已验证的短信登录流程：发码到登录手机号 → 输入 →
     重新登录换新凭证 → 调用方重试原请求。并发多个请求同时撞校验时
     共用同一次弹窗。手机号未知时引导去官方 App 校验或重新登录。 */
  var verifyPromise = null;
  var verifySendBusy = false, verifySendCdUntil = 0;
  var SMS_LIMIT_MSG = '今天短信验证码已发满了，明天再试；急用先去官方长安汽车 App 用密码登录完成一次校验，再回来重试';
  function smsLimitHit() { return LG('changan_sms_limit_date') === todayStr(); }
  function markSmsLimit() { LW('changan_sms_limit_date', todayStr()); }
  function isSmsLimit(m) { return /上限|次数.*满|发送.*频繁|操作频繁/.test(m || ''); }
  // 发码/校验单独超时：cc0 直连 15 秒 + 代理 15 秒最坏要等半分钟，
  // 弹窗里等不起。10 秒没回就先报错恢复按钮，底层请求回来也无害。
  function verifyTimeout(p, msg) {
    return Promise.race([p, new Promise(function (_, rej) {
      TO(function () { rej(new Error(msg)); }, 10e3);
    })]);
  }
  function accountVerify() {
    if (verifyPromise) return verifyPromise;
    if (window.CATV && window.CATV.reportRisk) window.CATV.reportRisk();
    verifyPromise = new Promise(function (resolve) {
      // 全局加载遮罩（busyOverlay，z90）比弹窗（.modal，z80）层级高：
      // 控车/空调挂着遮罩 await cc、cc 又 await 本弹窗时，遮罩盖住弹窗
      // 点不了、遮罩等弹窗结果才撤——死锁（真机「一直加载无法验证」）。
      // 开弹窗先撤遮罩、关弹窗恢复（原请求重试时转圈还在），弹窗层级
      // 再抬到遮罩之上兜底并发请求重新挂遮罩。
      var busyEl = $(BO), busyWas = busyEl && !busyEl.classList.contains(HD);
      if (busyWas) hide(busyEl);
      var done = function (v) {
        verifyPromise = null; hide(modal);
        if (busyWas) show(busyEl);
        resolve(v);
      };
      var modal = $('verifyModal');
      if (!modal) {
        modal = document.createElement('div');
        modal.className = 'modal hidden'; modal.id = 'verifyModal';
        modal.innerHTML = '<div class="cf-card">' +
          '<div class="cf-t">账户安全校验</div>' +
          '<div class="cf-d" id="verifyText"></div>' +
          '<div class="field" id="verifyField"><input id="verifyInput" type="number" inputmode="numeric" maxlength="6" placeholder="短信校验码" autocomplete="one-time-code">' +
          '<button type="button" class="mini" id="verifySendBtn">发送校验码</button></div>' +
          '<div class="cf-d" id="verifyErr" style="color:#ff8f8f"></div>' +
          '<div class="cf-btns"><button class="cf-btn" id="verifyCancel">取消</button>' +
          '<button class="cf-btn ok" id="verifyOk">校验并继续</button></div></div>';
        document.body.appendChild(modal);
      }
      modal.style.zIndex = '110';
      var phone = S.phone || '';
      var hasPhone = /^1\d{10}$/.test(phone);
      var txt = $('verifyText'), field = $('verifyField'), inp = $('verifyInput'),
        sendBtn = $('verifySendBtn'), okBtn = $('verifyOk'), err = $('verifyErr');
      tc(err, ''); inp.value = '';
      if (hasPhone) {
        tc(txt, '长安官方要求做一次账户安全校验。点「发送校验码」，把短信发到 ' +
          phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2') + ' 的校验码填进来，校验通过后会自动继续刚才的操作。');
        show(field); show(okBtn); tc(okBtn, '校验并继续');
      } else {
        tc(txt, '长安官方要求做一次账户安全校验，但本机没存登录手机号，没法发短信校验码。可以先去长安官方 App 里完成一次校验再回来，或者退出后重新登录。');
        hide(field); tc(okBtn, '退出并重新登录');
      }
      show(modal);
      var cd = 0, cdTimer = null;
      if (hasPhone && smsLimitHit()) {
        sendBtn.disabled = true; tc(sendBtn, '今日已达上限'); tc(err, SMS_LIMIT_MSG);
      } else if (hasPhone && DN() < verifySendCdUntil) {
        cd = Math.ceil((verifySendCdUntil - DN()) / 1000);
        sendBtn.disabled = true; tc(sendBtn, cd + 's 后重发');
        cdTimer = setInterval(function () {
          cd--;
          if (cd <= 0) { clearInterval(cdTimer); if (!smsLimitHit()) { sendBtn.disabled = false; tc(sendBtn, '发送校验码'); } }
          else tc(sendBtn, cd + 's 后重发');
        }, 1000);
      } else { sendBtn.disabled = false; tc(sendBtn, '发送校验码'); }
      sendBtn.onclick = async function () {
        if (cd > 0 || verifySendBusy || smsLimitHit()) return;
        verifySendBusy = true;
        sendBtn.disabled = true; tc(sendBtn, '发送中…'); tc(err, '');
        var startCd = function (sec) {
          cd = sec; verifySendCdUntil = DN() + sec * 1000;
          tc(sendBtn, cd + 's 后重发');
          clearInterval(cdTimer);
          cdTimer = setInterval(function () {
            cd--;
            if (cd <= 0) { clearInterval(cdTimer); if (!smsLimitHit()) { sendBtn.disabled = false; tc(sendBtn, '发送校验码'); } }
            else tc(sendBtn, cd + 's 后重发');
          }, 1000);
        };
        try {
          var r = await verifyTimeout(cc0('sendCode', { phone: phone }), '发送失败，检查网络后重试');
          if (!r.ok) {
            if (isSmsLimit(r.message)) { markSmsLimit(); tc(err, SMS_LIMIT_MSG); sendBtn.disabled = true; tc(sendBtn, '今日已达上限'); return; }
            tc(err, /网络|timeout|fetch/i.test(r.message || '') ? '发送失败，检查网络后重试' : (r.message || '发送失败，请稍后再试'));
            startCd(60); return;
          }
          startCd(60);
          inp.focus();
        } catch (e2) {
          if (isSmsLimit(e2 && e2.message)) { markSmsLimit(); tc(err, SMS_LIMIT_MSG); sendBtn.disabled = true; tc(sendBtn, '今日已达上限'); return; }
          tc(err, (e2 && e2.message) || '发送失败，请稍后再试'); startCd(60);
        } finally { verifySendBusy = false; }
      };
      $('verifyCancel').onclick = function () { clearInterval(cdTimer); done(false); };
      okBtn.onclick = async function () {
        if (!hasPhone) { clearInterval(cdTimer); done(false); logout(); return; }
        var code = inp.value.trim();
        if (!/^\d{4,6}$/.test(code)) { tc(err, '请输入短信校验码'); return; }
        okBtn.disabled = true; tc(okBtn, '校验中…'); tc(err, '');
        try {
          var r = await verifyTimeout(cc0('login', { phone: phone, code: code }), '校验失败，检查网络后重试');
          if (!r.ok || !r.token) { tc(err, /网络|timeout|fetch/i.test(r.message || '') ? '校验失败，检查网络后重试' : (r.message || '校验失败，请检查校验码')); return; }
          saveTokens(r.token, r.refreshToken);
          saveExp(r.expiresIn);
          // 保活开着时等新凭证传上服务器再重试原操作：不传上去，服务器
          // 队列还刷旧凭证链，冷启动取回旧凭证又撞校验（2.3.5）。
          if (window.CATV && window.CATV.on && window.CATV.on()) {
            try { await window.CATV.uploadCurrent(); } catch (e3) {}
          }
          if (window.CATV && window.CATV.maybePrompt) window.CATV.maybePrompt();
          toast('校验通过');
          clearInterval(cdTimer); done(true);
        } catch (e2) { tc(err, e2.message || '校验失败，请稍后再试'); }
        finally { okBtn.disabled = false; tc(okBtn, '校验并继续'); }
      };
    });
    return verifyPromise;
  }
  async function cc0(action, extra, opts) {
    opts = opts || {};
    // 控车/空调下发前记一次转速：下发后重读车况若转速冻结不动，发动机不认运行中。
    if (action === 'control' || action === 'air') markOpRpm();
    // 2.0.9 拦截：空调/控车指令经 features209.js 包一层（温度与通道注入、操作记录轮询、诊断日志、语音）。
    // 返回 undefined 表示不拦截，走下面原逻辑；_w 是内层直调标记，_retried 是刷新重试标记，都不再进拦截。
    if (!opts._w && !opts._retried) {
      var wk = HK('wrapCall');
      if (wk) { var wr = await wk(action, extra, opts); if (wr !== undefined) return wr; }
    }
    // 直连明确成功、或服务端给了明确业务错误（ok:false 且无 net 标记）时直接返回；
    // d 为空或 d.net（直连网络层失败：超时/断网）时改走下面代理重试。
    // 原生调用后先同步内存态：原生刷新直接写了 localStorage，S 里还是旧 RT，
    // 代理再拿旧 RT 去刷会被长安拒绝。
    if (window.ChanganDirect) { var C = window.ChanganDirect; var d = await C(action, extra); syncS(); if (d && d.net && (action === 'sendCode' || action === 'login')) return d; if (d && !d.net) { applyNewTokens(d); if (!opts._retried && !d.ok && (d.relogin || (d.raw && (d.raw.code === 2 || d.raw.code === '2')) || /过期|失效|expired|invalid/i.test(d.message || ''))) { var fv = await freshVault(); if (fv === true) return cc(action, extra, { _retried: true }); if (fv === 'dead' && await recoverDeadVault()) return cc(action, extra, { _retried: true }); if (fv === 'dead' || (!fv && d.relogin)) sessionExpired(); } else if (d.relogin) sessionExpired(); return d; } }
    var body = Object.assign({ action: action }, extra || {});
    if (S.token) body.token = S.token;
    if (S.refreshToken && action !== 'sendCode' && action !== 'login') body.refreshToken = S.refreshToken;
    var res;
    try {
      var r = await fetch(apiUrl('/api/changan'), { method: 'POST', headers: { 'Content-Type': AJ }, body: JS(body), signal: window.AbortSignal && AbortSignal.timeout ? AbortSignal.timeout(15e3) : undefined });
      res = await r.json();
    } catch (e) { throw new Error(NETERR); }
    applyNewTokens(res);
    if (action === 'refresh' && res.ok && res.token) saveTokens(res.token, res.refreshToken);
    if (!res.ok && /网络请求失败|Network|timeout|fetch failed/i.test(res.message || '')) res.net = true;
    if (!res.ok && !opts._retried && S.refreshToken && !/请重新登录/.test(res.message || '') && /过期|失效|token|invalid|expired|登录/i.test(res.message || '')) {
      var fv = await freshVault(); if (fv === true) return cc(action, extra, { _retried: true }); if (fv === 'dead' && await recoverDeadVault()) return cc(action, extra, { _retried: true }); if (fv === 'dead') sessionExpired(); else if (!fv && await refreshTokensH5()) return cc(action, extra, { _retried: true });
    }
    // 刷新也救不回来的过期才清 token 回登录页；但要先排除一种假死：原生可能刚刷出
    // 新凭证（本地已有新 RT），那是代理拿旧 RT 被拒，不是真死——用新凭证重试一次。
    if (!res.ok && /请重新登录/.test(res.message || '')) {
      syncS();
      if (!opts._retried && S.refreshToken && S.refreshToken !== body.refreshToken) return cc(action, extra, { _retried: true });
      try { sessionExpired(); } catch (e) {}
    }
    return res;
  }
  function deviceId() {
    var id = LG(LS.device);
    if (!id) { id = 'web-' + M.random().toString(36).slice(2) + DN().toString(36); LW(LS.device, id); }
    return id;
  }
  /* ---------- 登录上报（管理后台 /admin/api/app-login） ----------
     登录成功后报一次；已登录直接进 App 时由车辆列表加载成功触发；每个会话只报一次。
     5 秒超时，失败静默：不阻塞登录、不弹 toast、不重试。手机号只发这一个接口，
     不打进任何日志/console，不出现在其他任何请求里。 */
  var loginReported = false;
  function reportLogin() {
    if (loginReported || !S.phone) return;
    loginReported = true;
    try {
      var opts = {
        method: 'POST',
        headers: { 'Content-Type': AJ },
        body: JS({ phone: S.phone, carId: S.carId || '', deviceId: deviceId(), appVersion: VERSION })
      };
      if (window.AbortSignal && AbortSignal.timeout) opts.signal = AbortSignal.timeout(5e3);
      fetch(ADMIN_BASE + '/admin/api/app-login', opts).catch(function () {});
    } catch (e) {}
  }
  /* ---------- 飞鸟快验 + 管理后台（自建验证）----------
     飞鸟走 https://wws.yxmama.com（/Api → 飞鸟 18888），管理后台走 https://wwa.yxmama.com
     （/admin/api → 管理后台 3000），均为 HTTPS，无 ATS 例外；验证不通也不影响车控，fail-open。
     Api 名 = MD5(方法名+服务端盐)小写；盐只存服务端，客户端只带这张表。Token 走 Token 请求头，无 Token 调用不带头。
     成功时服务端 Status 原样回显请求随机数；106/109=Token 失效；210=未登录。 */
  var FN_BASE = 'https://wws.yxmama.com';
  var ADMIN_BASE = 'https://wwa.yxmama.com';
  // 飞鸟后台应用 AppId（10001「长安控车」，免费模式）
  var FN_APPID = '10001';
  var NETERR = '网络请求失败';
  var UC = '已下发，车端确认中，去操作记录查看'; // 控车已下发、结果未确认时的统一提示
  var FN_API = { GetToken: 'db1d2c62e5d810dd865ee1aba3db4d02', UserLogin: 'fcb2399de384a60d8c3eb3ae031b48a4', HeartBeat: '43f306edd7d1585add8a9fedf509922c', UseKa: 'b8a937969b1cc1cc4c5a3bcedd63ed2f', GetAppPublicData: 'f36bba1e2dddb45012b1f1d854d1b097', GetPublicData: '5666836384e49079842c9237d9992143', GetAppGongGao: '7e9fc667c4a7661c3f3cb75f70f0b4be', GetAppVersion: 'a20bd3442c1aebee5ca8b9c41a75ccfd', GetAppUpDataJson: '754bcdd5fadb3ce477292f8da4b1927c', NewUserInfo: '18c737074e5e7c2b01b513eadbb8c53f', GetUserIP: '20183024f74f260030a3281df43f1df8', GetAppUserInfo: '27ab747646ffcd4f63cc60d74ad52284', LogOut: 'ce4a034edb627ec8c4b6f3e61dfe550f' };
  // 紧凑 MD5：只用于把设备码算成绑定 Key（32 位 hex，≤191 字符）；盐不进客户端，Api 名不现场算。
  function md5(s) {
    var H = [1732584193, -271733879, -1732584194, 271733878], K = [], i;
    var RS = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    for (i = 0; i < 64; i++) K[i] = M.abs(M.sin(i + 1)) * 4294967296 | 0;
    function rol(v, n) { return v << n | v >>> (32 - n); }
    // 入参恒为 ASCII 设备码，不做 UTF-8 编码
    var b = s, l = b.length, m = [], j;
    for (i = 0; i < l; i++) m[i >> 2] |= b.charCodeAt(i) << ((i % 4) * 8);
    m[l >> 2] |= 0x80 << ((l % 4) * 8); m[(((l + 8) >> 6) + 1) * 16 - 2] = l * 8;
    for (var o = 0; o < m.length; o += 16) {
      var A = H.slice(), F, G;
      for (i = 0; i < 64; i++) {
        var r = i >> 4;
        if (r === 0) { F = (A[1] & A[2]) | (~A[1] & A[3]); G = i; }
        else if (r === 1) { F = (A[3] & A[1]) | (~A[3] & A[2]); G = (5 * i + 1) % 16; }
        else if (r === 2) { F = A[1] ^ A[2] ^ A[3]; G = (3 * i + 5) % 16; }
        else { F = A[2] ^ (A[1] | ~A[3]); G = (7 * i) % 16; }
        var t = A[3]; A[3] = A[2]; A[2] = A[1];
        A[1] = A[1] + rol(A[0] + F + K[i] + (m[o + G] | 0), RS[i >> 4 << 2 | i & 3]) | 0; A[0] = t;
      }
      for (j = 0; j < 4; j++) H[j] = H[j] + A[j] | 0;
    }
    var o = ''; for (j = 0; j < 4; j++) for (i = 0; i < 4; i++) o += ('0' + ((H[j] >> (i * 8)) & 255).toString(16)).slice(-2);
    return o;
  }
  var fn = { tok: '', ka: '', hb: 0, hbInt: 30, mode: '' };
  fn.tok = LG(LS.fntok) || ''; fn.ka = LG(LS.fnka) || '';
  function fnSt() { return 10000 + M.random() * 90000 | 0; }
  function fnOk(j, st) { return j && j.Status === st; }
  // 飞鸟 /Api 调用：Token 走请求头；106/109 时重取 Token 各重试一次；网络失败返回 net:true。
  async function fnCall(name, body, retried, tok) {
    if (!FN_APPID) return { ok: false, net: false, code: 0, msg: '' };
    var st = fnSt(), b = Object.assign({ Api: FN_API[name], Time: DN() / 1e3 | 0, Status: st }, body);
    var h = {}, t = tok || fn.tok;
    if (t && name !== 'GetToken') h.Token = t;
    var j;
    try {
      var opts = { method: 'POST', headers: h, body: JS(b) };
      if (window.AbortSignal && AbortSignal.timeout) opts.signal = AbortSignal.timeout(5e3);
      var r = await fetch(FN_BASE + '/Api?AppId=' + FN_APPID, opts);
      j = await r.json();
    } catch (e) { return { ok: false, net: true, code: 0, msg: NETERR }; }
    if (fnOk(j, st)) {
      if (name === 'GetToken' && j.Data && j.Data.Token) { fn.tok = j.Data.Token; try { LW(LS.fntok, fn.tok); } catch (e) {} }
      return { ok: true, data: j.Data || {} };
    }
    if ((j.Status === 106 || j.Status === 109) && !retried && name !== 'GetToken') {
      fn.tok = ''; try { LR(LS.fntok); } catch (e) {}
      if ((await fnCall('GetToken')).ok) return fnCall(name, body, true);
    }
    return { ok: false, net: false, code: j.Status || 0, msg: j.Msg || '' };
  }
  function fnHbStop() { if (fn.hb) { clearInterval(fn.hb); fn.hb = null; } }
  function fnHbStart() { fnHbStop(); fnHb(); fn.hb = setInterval(fnHb, fn.hbInt * 1e3); }
  async function fnHb() {
    if (!FN_APPID) return;
    if (!fn.tok && !(await fnCall('GetToken')).ok) return;
    var r = await fnCall('HeartBeat');
    if (!r.ok) { if (r.code === 210 && fn.mode === 'card_only') fnDrop('登录已失效'); return; }
    if (r.data && r.data.Status === 3) fnDrop('会员已到期');
  }
  function fnDrop(msg) {
    fnHbStop();
    fn.tok = ''; fn.ka = '';
    try { LR(LS.fntok); LR(LS.fnka); } catch (e) {}
    if (msg) toast(msg);
    if (S.token) showGate();
  }
  function fnBye() {
    fnHbStop();
    // 0,0 为 body/retried 占位
    if (fn.tok && FN_APPID) fnCall('LogOut', 0, 0, fn.tok);
    fn.tok = '';
    try { LR(LS.fntok); } catch (e) {}
  }
  function renderGateContact() {
    var el = $('gateContactText');
    if (el) tc(el, S.contact ? S.contact : '联系方式未设置');
  }
  // 鸣谢页：管理后台给整段自定义 HTML，App 只渲染；点开时再取，取不到/空显示“暂无内容”。
  async function openThanks() {
    var t = await fnAdmin('thanks');
    var e = $('thanksText');
    if (e) e.innerHTML = t && t.code ? t.code : '暂无内容';
    sT('thanksTitle', '鸣谢开发者');
    modalBtns('', '关闭');
    show($(TM));
  }
  // 弹窗按钮：无 link→只有“我知道了”；有 link 不强制→“我知道了”+“前往”；
  // 强制且有 link→只有“前往”；强制无 link→兜底“我知道了”，绝不困住用户。
  function modalBtns(link, label) {
    var g = $('thanksGo'), c = $('thanksClose');
    if (g) { link ? show(g) : hide(g); g.onclick = function () { window.open(link, '_blank'); hide($(TM)); }; }
    if (c) { tc(c, label); label ? show(c) : hide(c); c.classList.toggle('ok', !link); }
  }
  // 弹窗公告：只弹最新一条，同一会话只弹一次（弹出即清掉 state.pop）；复用鸣谢弹层。
  function showPopup() {
    var p = S.pop; if (!p) return; S.pop = null;
    sT('thanksTitle', p.title || '公告');
    sT('thanksText', p.content || '');
    modalBtns(p.link, p.force_redirect && p.link ? '' : '我知道了');
    show($(TM));
  }
  // 消息中心：只列站内信；点行看内容（复用鸣谢弹层）。
  function renderMsgs() {
    var b = $('msgList'); if (!b) return;
    b.innerHTML = S.letters.length ? S.letters.map(function (a, i) {
      return '<div class="set-row" data-i="' + i + '"><div class="set-txt"><b>' + esc(a.title || '通知') + '</b><span>' + esc(a.created_at || '') + '</span></div></div>';
    }).join('') : '<p class="muted">暂无消息</p>';
  }
  function showGate() {
    hide($('loginPage')); hide($('app')); hide($('tabbar')); show($('gatePage'));
    renderGateContact();
    var gi = $('gateInput'); if (gi) gi.value = '';
    var ge = $('gateErr'); if (ge) hide(ge);
  }
  function enterApp() {
    hide($('gatePage')); show($('app')); show($('tabbar'));
    sP('status'); loadLocation(false); loadTrips();
  }
  // card_only 才拦：已存卡密 + Token 有效（GetAppUserInfo）直接进；断网 fail-open 留在应用内，心跳恢复后复核。
  async function checkFnGate() {
    if (fn.mode !== 'card_only') return true;
    if (!fn.ka) return false;
    if (!fn.tok && !(await fnCall('GetToken')).ok) return true;
    var r = await fnCall('GetAppUserInfo');
    if (r.ok) { fnHbStart(); return true; }
    if (r.net) return true;
    return false;
  }
  // 卡密登录：AppType 3/4 卡号模式无密码；Key 取设备码 MD5（32 位 hex）。
  async function gateVerify() {
    var input = $('gateInput');
    var no = ((input && input.value) || '').trim().toUpperCase();
    var err = $('gateErr');
    if (err) hide(err);
    if (!no) { if (err) { tc(err, '请输入卡密'); show(err); } return; }
    var btn = $('gateBtn'); if (btn) btn.disabled = true;
    try {
      if (!fn.tok) await fnCall('GetToken'); // 登录须先有 Token 行（无 Token 调登录绑不上在线信息）
      var r = await fnCall('UserLogin', { UserOrKa: no, PassWord: '', Key: md5(deviceId()), Tab: '', AppVer: VERSION });
      // Token 已是该卡会话（重复点按）直接放行
      if (!r.ok && /已登陆/.test(r.msg || '')) r = { ok: true, data: {} };
      if (!r.ok) {
        var m = r.net ? NETERR : ('验证失败：' + (r.msg || ''));
        if (err) { tc(err, m); show(err); } else toast(m);
        return;
      }
      fn.ka = no; try { LW(LS.fnka, no); } catch (e) {}
      toast('卡密验证通过');
      fnHbStart();
      enterApp();
    } catch (e) {
      if (err) { tc(err, NETERR); show(err); } else toast(NETERR);
    } finally { if (btn) btn.disabled = false; }
  }
  /* 服务端配置化：易变配置（功能开关/超时/字段对照/指令定义）放管理后台
     /admin/api/config 的 client 段，改配置不用发包也不用热更新。启动先用
     本地缓存（没有就用内置默认）同步生效，后台拉到新配置再更新缓存，
     下次启动用新值；拉不到永远用缓存/默认，不阻塞启动。 */
  var CFG_DEF = { features: { pano360: true, dashcam: true, donate: true }, timeouts: { admin: 5000 }, fields: {}, commands: {} };
  function mergeCfg(c) {
    var d = JSON.parse(JS(CFG_DEF));
    if (!c || typeof c !== OB) return d;
    for (var k in d) if (c[k] && typeof c[k] === OB) for (var j in c[k]) d[k][j] = c[k][j];
    return d;
  }
  var CFG = mergeCfg(null), cfgCachedResp = null;
  try {
    var _cc = JSON.parse(LG('ca_client_cfg') || 'null');
    if (_cc && typeof _cc === OB) { cfgCachedResp = _cc; CFG = mergeCfg(_cc.client); }
  } catch (e) {}
  window.CA_CFG = CFG;
  function applyCfgResp(cfg) {
    if (!cfg) return;
    if (cfg.login_mode) fn.mode = cfg.login_mode;
    if (cfg.heartbeat_interval) fn.hbInt = cfg.heartbeat_interval | 0 || 30;
    CFG = mergeCfg(cfg.client);
    window.CA_CFG = CFG;
  }
  async function fnAdmin(p) {
    try {
      var r = await fetch(ADMIN_BASE + '/admin/api/' + p, { signal: AbortSignal.timeout((CFG.timeouts && CFG.timeouts.admin) || 5e3) });
      return await r.json();
    } catch (e) { return null; }
  }
  // 专属云变量：非 VIP 变量凭 Token 即可取；210（须登录）时退回公共变量。
  async function fnVars() {
    var names = ['donate_qrcode_wechat', 'donate_qrcode_alipay', 'donate_enabled', 'contact_info'], v = {};
    await Promise.all(names.map(async function (n) {
      var r = await fnCall('GetAppPublicData', { Name: n });
      if (!r.ok && r.code === 210) r = await fnCall('GetPublicData', { Name: n });
      if (r.ok && r.data) v[n] = r.data[n];
    }));
    S.donateQr.wechat = v.donate_qrcode_wechat || '';
    S.donateQr.alipay = v.donate_qrcode_alipay || '';
    S.contact = v.contact_info || '';
    var ds = $('donateSection');
    if (ds) ds.classList.toggle(HD, (v.donate_enabled + '').trim().toLowerCase() === 'false');
    var dl = await fnAdmin('donate-list'), b = $('donateList');
    if (b && dl && dl.list && dl.list.length) b.innerHTML = dl.list.map(function (r) { return '<div class="set-row"><div class="set-txt"><b>' + esc(r.name) + '</b><span>' + esc(r.amount) + '元 ' + esc(r.time) + '</span></div></div>'; }).join('');
    renderGateContact();
  }
  // 验证服务只在后台静默跑：有公告才弹横幅、有新版本才弹更新提示，其他什么都不显示。
  async function fnInit() {
    try {
      applyCfgResp(cfgCachedResp);
      // 启动请求并行发，不再串行等：config/qq/公告/版本互不依赖，
      // 公告是否展示等 config 回来再判（多发一个请求换启动时间）。
      var rs = await Promise.all([fnAdmin('config'), fnAdmin('qq-group'), fnAdmin('announcements'), fnAdmin('version')]);
      var cfg = rs[0], q = rs[1], an = rs[2], ver = rs[3];
      if (cfg) { applyCfgResp(cfg); try { LW('ca_client_cfg', JS(cfg)); } catch (e) {} }
      if (q && q.group_number && q.join_url) { S.qq = q; sT('qqLab', q.label || 'QQ交流群'); sT('qqNum', q.group_number); show($('qqRow')); }
      if (!FN_APPID) return;
      if (fn.mode === 'card_only') {
        if (S.token) checkFnGate().then(function (o) { if (!o) showGate(); });
      } else {
        await fnCall('GetToken');
        fnHbStart();
      }
      fnVars();
      if (!cfg || cfg.announcements_enabled !== false) {
        if (an && Array.isArray(an.announcements) && an.announcements.length) {
          var ls = [];
          an.announcements.forEach(function (a) { if (a.type === 'letter') ls.push(a); else S.pop = a; });
          S.letters = ls;
          if (S.token && !$('app').classList.contains(HD)) showPopup();
        }
      }
      // B8 远程停用开关：后端版本行 halted=1 时全屏停用遮罩（haltPage 在 index.html 里），挡住后面操作。
      // 契约：GET /admin/api/version 返回 { latest_version, halted: 0/1, halt_msg }；halted 缺失或为 0 时一切照旧。
      if (ver && (ver.halted === 1 || ver.halted === true || ver.halted === '1')) {
        var hm = $('haltMsg'); if (hm) tc(hm, ver.halt_msg || '当前版本已被停用，请联系管理员');
        show($('haltPage'));
      }
      if (ver && ver.latest_version && cmpVer(ver.latest_version, VERSION) > 0) {
        sT('latestVer', 'v' + VERSION + ' → v' + ver.latest_version);
        sT('updateText', '新版本 v' + ver.latest_version + '，当前 v' + VERSION);
        show($('updateModal'));
      } else sT('latestVer', 'v' + VERSION);
    } catch (e) { /* 验证服务不可用也不影响车控，静默 */ }
  }
  function cmpVer(a, b) {
    var pa = a.split('.').map(Number), pb = b.split('.').map(Number);
    for (var i = 0; i < 3; i++) { var x = pa[i] || 0, y = pb[i] || 0; if (x !== y) return x > y ? 1 : -1; }
    return 0;
  }

  /* ---------- 字段宽容解析 ---------- */
  function flatten(obj, out, prefix) {
    out = out || {}; prefix = prefix || '';
    if (!obj || typeof obj !== OB) return out;
    for (var k in obj) {
      var v = obj[k], key = (prefix + k).toLowerCase();
      if (v && typeof v === OB && !Array.isArray(v)) { flatten(v, out, prefix + k + '.'); out[key] = v; }
      else out[key] = v;
    }
    return out;
  }
  function pick(flat, needles) {
    var keys = Object.keys(flat);
    for (var i = 0; i < needles.length; i++)
      for (var j = 0; j < keys.length; j++)
        if (keys[j].indexOf(needles[i]) !== -1) return flat[keys[j]];
    return;
  }
  // 精确取字段：key 全等于目标，或以 '.' + 目标结尾（扁平化后的嵌套 key）。
  // 千万别用子串匹配取车况数据——子串会把 remainedOilMile（续航）认成油量、
  // 把 fuelConsumption100km（油耗）认成油量，这就是首页数据全错的根因。
  // 真实字段名（长安 /app2/api/car/data 原样返回，flat 的 key 已全小写）：
  // remainingfuel = 剩余油量 %；fuelleftover = 剩余油量 L；remainedoilmile = 续航 km；
  // fuelconsumption100km = 车端近期平均（别拿它当首页平均油耗，会全显示 9.1）；environmentaltemp = 车外温度 ℃；
  // lftyrepressure/rftyrepressure/lrtyrepressure/rrtyrepressure = 胎压 kPa。
  function getField(flat, names, skipWin) {
    var keys = Object.keys(flat);
    for (var i = 0; i < names.length; i++) {
      var n = names[i];
      for (var j = 0; j < keys.length; j++) {
        if (keys[j] === n || keys[j].endsWith('.' + n)) {
          // 门字段再加一道防护：含 window 的 key 一律跳过（门窗一体字段不能当门读）。
          if (skipWin && keys[j].indexOf('window') !== -1) continue;
          return flat[keys[j]];
        }
      }
    }
    return;
  }
  function numVal(v) {
    if (v === undefined || v === null || v === '') return NaN;
    return parseFloat(ST(v).replace(/[^0-9.\-]/g, ''));
  }
  function round1(n) { return M.round(n * 10) / 10; }
  function isOpen(v) {
    if (v === true || v === 1 || v === 2) return true;
    if (v === false || v === 0) return false;
    var s = ST(v).toLowerCase();
    return s === 'open' || s === 'opened' || s === 'on' || s === '1' || s === 'true' || s.indexOf('开') !== -1;
  }
  function isOn(v) {
    return v === true || v === 1 || ST(v).toLowerCase() === 'on' || ST(v) === '1' || ST(v).indexOf('开') !== -1 || ST(v).indexOf('亮') !== -1;
  }
  // 着火判定（2.1.9 热修）：只认转速，不认 engineStatus 数字本身。
  // 原版岁岁长安同款三道：(1) 转速<=0 已熄火；status==2 且转速在 695±1
  // 是熄火后卡住的残值；转速缺失返回 null（未获取，不猜）。(2) 数据不新鲜
  // 不认运行中——个别车型熄火后转速冻在熄火前的值不动，只看转速还是会误判。
  // (3) 控车下发前后转速几乎不变且状态位一直卡 2，当冻结旧值不认。
  // enginespeed 归一：>12000 / <0 / 16383 / 65535 都是车端无效值，当 0。
  // 数据时间解析与 features209.js parseTime 同款语义。
  function parseDataTime(v) {
    if (v === undefined || v === null || v === '') return NaN;
    if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
    var s = ST(v).trim();
    if (/^\d+$/.test(s)) { var n = parseInt(s, 10); return n < 1e12 ? n * 1000 : n; }
    return new Date(s.replace(' ', 'T')).getTime();
  }
  var FRESH_MS = 10 * 60 * 1000;
  // 新鲜度（2026-12-11 三修）：online 为真不再单独算新鲜——停放时车载 modem
  // 照样在线上报，旧逻辑被它穿透。online 明确为假 → 不新鲜；数据时间存在且
  // 超过 10 分钟 → 不新鲜（online 为真也不放行）；两者都没有返回 null。
  function dataTimeMs(flat) {
    return parseDataTime(getField(flat, ['updatetime', 'datatime', 'collecttime', 'timestamp', 'gpstime', 'time']));
  }
  function isFreshStatus(flat) {
    var on = getField(flat, ['online', 'isonline', 'caronline', 'vehicleonline', 'terminalonline']);
    if (on !== undefined) {
      var os = ST(on).toLowerCase();
      if (on === false || on === 0 || os === '0' || os === 'false' || os === 'off' || os === '') return false;
    }
    var ms = dataTimeMs(flat);
    if (!isNaN(ms)) return DN() - ms <= FRESH_MS;
    return on !== undefined ? true : null;
  }
  // 转速采样历史（2026-12-11 三修）：单快照转速>0 不再算运行证据——本车熄火后
  // 转速会冻在熄火前的值（不止 695 一种），status 卡 2、modem 在线、数据时间
  // 新鲜，三道旧门全被穿透。真怠速转速必然波动，冻结残值纹丝不动：跨采样
  // 比对才是证据。历史按车存 localStorage，重开 App 仍能认出冻结。
  var rpmHist = null, rpmHistCar = null;
  function rpmHistLoad() {
    if (rpmHist && rpmHistCar === S.carId) return rpmHist;
    rpmHistCar = S.carId;
    try { rpmHist = JSON.parse(LG('changan_rpm_hist_' + S.carId) || '[]'); } catch (e) { rpmHist = []; }
    if (!Array.isArray(rpmHist)) rpmHist = [];
    return rpmHist;
  }
  function rpmSample(rpm, dataMs, now) {
    var h = rpmHistLoad();
    var t = isNaN(dataMs) ? now : dataMs;
    var last = h[h.length - 1];
    // 同一渲染会调两次判定，同快照只记一次
    if (last && last.r === rpm && (last.t === t || now - last.w < 2000)) return h;
    h.push({ r: rpm, t: t, w: now });
    rpmHist = h.filter(function (x) { return x.w > now - 864e5; }).slice(-30);
    try { LW('changan_rpm_hist_' + S.carId, JSON.stringify(rpmHist)); } catch (e) { /* 存不下不影响判定 */ }
    return rpmHist;
  }
  // 控车下发前记一次转速（原版 markOpRpm 思路）：下发后重读车况时状态位
  // 仍为 2 且转速与记录值差 10 以内，判冻结旧值。
  var opRpmMark = null;
  function markOpRpm() {
    try {
      if (!S.statusData) return;
      var s = numVal(getField(flatten(S.statusData), ['enginespeed']));
      if (isNaN(s)) return;
      if (s < 0 || s > 12000 || s === 16383 || s === 65535) s = 0;
      opRpmMark = { rpm: s, at: DN() };
    } catch (e) { /* 记不到不影响控车 */ }
  }
  function engineStaleAfterOp(flat) {
    if (!opRpmMark) return false;
    var n = numVal(getField(flat, ['enginestatus', 'engine', 'remotengine', 'remoteenginestatus']));
    if (n !== 2) return false;
    var s = numVal(getField(flat, ['enginespeed']));
    if (isNaN(s)) return false;
    if (s < 0 || s > 12000 || s === 16383 || s === 65535) s = 0;
    if (M.abs(s - opRpmMark.rpm) <= 10) return true;
    opRpmMark = null;
    return false;
  }
  // 判定口径（2026-12-11 三修，宁可未获取绝不误报运行中）：
  // 运行中必须有「活证据」：车速>0，或转速在怠速带内跨采样真实波动
  // （两采样均 300~1500 转、差>15 转、间隔≤5 分钟），或转速≥1500
  // （熄火残值冻在高转速的可能性极低）。单快照怠速带转速（如 850）证据
  // 不足 → 未获取，等下一次刷新采样比对。转速纹丝不动跨度≥2 分钟且
  // 车速为 0 → 冻结残值，一票否决判已熄火。
  function engineRunning(flat) {
    var s = numVal(getField(flat, ['enginespeed']));
    if (isNaN(s)) return null;
    if (s < 0 || s > 12000 || s === 16383 || s === 65535) s = 0;
    var now = DN();
    var dms = dataTimeMs(flat);
    var hist = rpmSample(s, dms, now);
    if (s <= 0) return false;
    var n = numVal(getField(flat, ['enginestatus', 'engine', 'remotengine', 'remoteenginestatus']));
    if (n === 2 && s > 694 && s < 696) return false;
    if (engineStaleAfterOp(flat)) return null;
    if (isFreshStatus(flat) === false) return null;
    var spd = numVal(getField(flat, ['speed']));
    if (!isNaN(spd) && spd > 0) return true;
    var t = isNaN(dms) ? now : dms;
    // 冻结一票否决：从最新采样往前数，转速恒定（±1）的连续段跨度≥2 分钟
    var first = hist[hist.length - 1];
    for (var i = hist.length - 2; i >= 0; i--) {
      if (M.abs(hist[i].r - s) > 1) break;
      first = hist[i];
    }
    if (first && (now - first.w >= 120000 || t - first.t >= 120000)) return false;
    // 活证据：怠速带内真实波动
    if (s >= 300 && s <= 1500) {
      for (var j = 0; j < hist.length - 1; j++) {
        var p = hist[j];
        if (p.r >= 300 && p.r <= 1500 && M.abs(s - p.r) > 15 && t - p.t > 0 && t - p.t <= 300000 && now - p.w <= 300000) return true;
      }
      return null;
    }
    if (s >= 1500) return true;
    return null;
  }
  // 判定未获取但转速>0（证据不足）时，20 秒后自动静默重拉一次车况拿第二
  // 采样比对，5 分钟内最多一次，避免用户对着未获取干等或手动刷新。
  var engRetryAt = 0;
  function maybeEngineRetry(flat) {
    try {
      var s = numVal(getField(flat, ['enginespeed']));
      if (isNaN(s) || s <= 0 || s > 12000) return;
      if (engineRunning(flat) !== null) return;
      if (DN() - engRetryAt < 300000) return;
      engRetryAt = DN();
      TO(function () { rS(false); }, 20000);
    } catch (e) { /* 重拉失败不影响现有显示 */ }
  }

  /* ---------- 页面切换 ---------- */
  // 油量入场动画开关：进首页时置起，下一次 renderStatus 有油量数据就播一次（条与数字从 0 起）
  var fA = false;
  function sP(name) {
    QA('.pane').forEach(function (p) { p.classList.toggle(HD, p.dataset.pane !== name); });
    QA('#tabbar button').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === name); });
    var tk = HK('tabTo'); if (tk) tk(name);
    var cm = $('carMenu'); if (cm) hide(cm);
    pZ = 0; applyStageFx();
    window.scrollTo(0, 0);
    if (name === 'status') { fA = true; showPopup(); rS(false); if (window.Changan3D) TO(function () { window.dispatchEvent(new Event('resize')); }, 60); }
    // 2.1.8：进控车页时车况超过 5 分钟未刷新就静默重拉一次（statusAt 由 rS 成功时记）。
    if (name === 'control' && S.token && S.carId && DN() - (S.statusAt || 0) > 3e5) rS(false);
    if (name === 'location') loadLocation(false);
    if (name === 'trips') loadTrips();
    if (name === 'track' && trkS.pts.length) trkDraw();
    if (name === 'air') rA();
    if (name === 'mine') renderMine();
    // 2.0.9：新页（pano/oprec/rawdata/model/datacheck/acdiag/dash）进出时通知 features209.js 拉数据/渲染。
    var hp = HK('onPane'); if (hp) hp(name);
    fmHook(name);
  }
  function setLoggedIn(on) {
    hide($('gatePage'));
    if (on) { hide($('loginPage')); show($('app')); show($('tabbar')); }
    else { show($('loginPage')); hide($('app')); hide($('tabbar')); }
  }

  /* ---------- 登录 ---------- */
  var codeTimer = null;
  function startCountdown(btn) {
    var n = 60;
    btn.disabled = true; tc(btn, n + 's 后重发');
    codeTimer = setInterval(function () {
      n--;
      if (n <= 0) { clearInterval(codeTimer); btn.disabled = false; tc(btn, '获取验证码'); }
      else tc(btn, n + 's 后重发');
    }, 1000);
  }
  async function sendCode() {
    var phone = $('phoneInput').value.trim();
    if (!/^1\d{10}$/.test(phone)) { toast('请输入 11 位手机号'); return; }
    var btn = $('sendCodeBtn'); btn.disabled = true;
    try {
      var res = await cc('sendCode', { phone: phone });
      if (res.ok) { toast('验证码已发送'); startCountdown(btn); }
      else if (isSmsLimit(res.message)) { markSmsLimit(); toast(SMS_LIMIT_MSG); btn.disabled = true; tc(btn, '今日已达上限'); }
      else { toast(res.message || '发送失败'); startCountdown(btn); }
    } catch (e) { if (isSmsLimit(e && e.message)) { markSmsLimit(); toast(SMS_LIMIT_MSG); btn.disabled = true; tc(btn, '今日已达上限'); } else { toast(e.message || '发送失败'); startCountdown(btn); } }
  }
  async function doLogin() {
    var phone = $('phoneInput').value.trim();
    var code = $('codeInput').value.trim();
    if (!/^1\d{10}$/.test(phone)) { toast('请输入 11 位手机号'); return; }
    if (!/^\d{4,6}$/.test(code)) { toast('请输入短信验证码'); return; }
    var btn = $('loginBtn'); btn.disabled = true; tc(btn, '登录中…');
    try {
      var res = await cc('login', { phone: phone, code: code });
      if (!res.ok || !res.token) { toast(res.message || '登录失败'); return; }
      saveTokens(res.token, res.refreshToken);
      saveExp(res.expiresIn);
      S.phone = phone; LW(LS.phone, phone);
      toast('登录成功');
      await loadCars();
      if (window.CATV) window.CATV.maybePrompt();
    } catch (e) { toast(e.message || '登录失败'); }
    finally { btn.disabled = false; tc(btn, '登录并绑定车辆'); }
  }
  function wipeLogin() { var P = prefs(); ['changan_token', 'changan_refresh', 'changan_phone', 'changan_cars_cache', LS.exp].forEach(function (k) { LR(k); try { if (P && P.remove) P.remove({ key: k }).catch(function () {}); } catch (e) {} }); }
  function logout() {
    if (window.CATV) window.CATV.disable();
    fnBye();
    wipeLogin();
    SG.removeItem(SS.pin);
    S.token = ''; S.refreshToken = ''; S.phone = ''; S.cars = []; S.carId = ''; S.statusData = null;
    S.locked = null; rHA();
    if (window.Changan3D && window.Changan3D.reset) window.Changan3D.reset();
    setLoggedIn(false);
    toast('已退出登录');
  }
  // token 彻底过期（刷新也救不回来）：清掉旧 token，回登录页重登。
  function sessionExpired() {
    fnBye();
    wipeLogin();
    SG.removeItem(SS.pin);
    S.token = ''; S.refreshToken = ''; S.phone = ''; S.cars = []; S.carId = ''; S.statusData = null;
    S.locked = null; rHA();
    if (window.Changan3D && window.Changan3D.reset) window.Changan3D.reset();
    setLoggedIn(false);
    toast('登录已过期，请重新登录');
  }

  /* ---------- 车辆 ---------- */
  function cC() { return S.cars.find(function (c) { return ST(c.carId) === ST(S.carId); }) || S.cars[0] || null; }
  function carNameOf(c) {
    // C5：自定义车辆名（设置 → 车辆 → 车辆名称，存 changan_car_name）优先于接口返回的车名。
    var cn = null;
    try { cn = LG('changan_car_name'); } catch (e) {}
    if (cn) return cn;
    if (!c) return NB;
    return c.carName || c.seriesName || c.seriesCode || c.name || c.model || '我的车辆';
  }
  /* 启动车辆缓存：只存进界面必需的最小字段（不存车牌/VIN）。网络慢时先用
     上次成功加载的车辆进首页，loadCars 回来再以接口结果覆盖。 */
  function cacheCars() {
    try {
      LW('changan_cars_cache', JS({
        carId: S.carId || '',
        cars: S.cars.map(function (c) {
          return {
            carId: c.carId,
            carName: c.carName || '',
            seriesName: c.seriesName || '',
            seriesCode: carModelKeyOf(c) || c.seriesCode || '',
            name: c.name || '',
            model: c.model || ''
          };
        })
      }));
    } catch (e) {}
  }
  function restoreCachedCars() {
    if (S.cars.length) return;
    try {
      var c = JSON.parse(LG('changan_cars_cache') || 'null');
      if (!c || !Array.isArray(c.cars)) return;
      S.cars = c.cars.filter(function (x) { return x && x.carId; });
      if (S.cars.length) S.carId = S.cars.some(function (x) { return ST(x.carId) === ST(c.carId); }) ? c.carId : S.cars[0].carId;
    } catch (e) {}
  }
  var carsLoading = null, carsFailKind = '';
  function loadCars() {
    if (carsLoading) return carsLoading;
    var p = loadCars0();
    carsLoading = p;
    var clear = function () { if (carsLoading === p) carsLoading = null; };
    p.then(clear, clear);
    return p;
  }
  async function loadCars0() {
    try {
      var res = await cc('cars', {});
      if (!res.ok) {
        if (res.net) { carsFailKind = 'net'; netWait(); return false; }
        if (!S.token) { carsFailKind = 'auth'; endSplash(); return false; }
        carsFailKind = res.relogin || /过期|失效|expired|invalid|重新登录/i.test(res.message || '') ? 'auth' : 'other';
        toast(res.message || '车辆列表读取失败'); splashFail(); return false;
      }
      carsFailKind = '';
      netDown = false;
      S.cars = Array.isArray(res.cars) ? res.cars : [];
      setLoggedIn(true);
      if (!S.carId || !cC()) S.carId = S.cars[0] ? S.cars[0].carId : '';
      cacheCars();
      renderMine();
      applyCarModel();
      reportLogin();
      endSplash();
      if (!S.cars.length) {
        sT('carName', NB);
        S.locked = null; rHA();
        if (window.Changan3D && window.Changan3D.reset) window.Changan3D.reset();
        renderStatus(null);
        toast('账号下未绑定车辆');
      }
      // 长安登录成功后，后台自动查卡密：通过进首页，没通过跳卡密验证页。
      // 车况刷新也放后台，慢请求不能再把已进界面的用户挡在加载遮罩后。
      var ok = await checkFnGate();
      if (ok) { sP('status'); rS(true); loadLocation(false); loadTrips(); }
      else showGate();
      return true;
    } catch (e) {
      if (S.token) { carsFailKind = 'net'; netWait(); }
      else { carsFailKind = 'auth'; endSplash(); }
      return false;
    }
  }
  /* ---------- 启动网络不可用：保留登录态、后台 5 秒重试，不回登录页 ---------- */
  var netDown = false, netTimer = null;
  function netWait() {
    if (!S.token) return;
    netDown = true;
    var t = '网络不可用，正在重试';
    if (splash) {
      var b = $(BO);
      if (b) { var s = b.querySelector('span'); if (s) tc(s, t); }
    }
    toast(t);
    if (netTimer) return;
    netTimer = TO(function () { netTimer = null; if (S.token) loadCars(); }, 5e3);
  }
  function renderMine() {
    sT('minePhone', S.phone ? S.phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2') : '未登录');
    renderCarMenu();
    var box = $('carList');
    if (!S.cars.length) { box.innerHTML = '<p class="muted">未绑定车辆</p>'; return; }
    box.innerHTML = '';
    S.cars.forEach(function (c) {
      var div = document.createElement('div');
      div.className = 'set-row';
      var name = carNameOf(c);
      var plate = c.plateNo || c.plate || c.plateNumber || NA;
      var vin = c.vin || c.vinCode || NA;
      var cur = ST(c.carId) === ST(S.carId);
      div.innerHTML = '<div class="set-txt"><b></b><span>' + esc(plate) + ' · VIN ' + esc(vin) + '</span></div>' + (cur ? '<span class="mini-btn" style="color:#b8f2d2;border-color:rgba(52,208,122,.45)">当前</span>' : '');
      tc(div.querySelector('b'), name);
      ae(div, 'click', function () {
        S.carId = c.carId; renderMine(); sT('carName', name); applyCarModel(); rS(true); toast('已切换到' + name);
      });
      box.appendChild(div);
    });
  }

  /* ---------- 车况 ---------- */
  // 首页大卡片：解锁/锁车按钮状态 + 滑动启动文案 + 滑钮停在当前端
  var slideDrag = false;
  function setSlidePos(frac, animate) {
    if (slideDrag) return;
    var k = $('slideKnob'), f = $('slideFill'), t = $('slideTrack');
    if (!k || !t) return;
    var max = M.max(0, t.clientWidth - k.clientWidth);
    var x = frac * max;
    if (animate) {
      k.style.transition = 'transform .42s cubic-bezier(.22,1,.36,1)';
      if (f) f.style.transition = 'width .42s cubic-bezier(.22,1,.36,1)';
    }
    k.style.transform = 'translateX(' + x + 'px)';
    if (f) f.style.width = (52 + x) + 'px';
    if (animate) TO(function () { k.style.transition = ''; if (f) f.style.transition = ''; }, 450);
  }
  // 门锁状态：doorlock 家族 1=已解锁，0=已锁；locked / lockstatus 家族极性
  // 相反，true/1=已锁。两类 key 分开处理，不混进同一个循环；含 doorlock 的
  // key（如 driverDoorLocked）一律按 doorlock 极性读。
  function readLock(flat) {
    var keys = Object.keys(flat), found = false, unlocked = false, lk = null;
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i], v = flat[k];
      if (v === undefined || v === '' || v === null) continue;
      if (k.indexOf('doorlock') !== -1) { found = true; if (Number(v) === 1 || isOn(v)) unlocked = true; }
      else if (k.indexOf('locked') !== -1 || k.indexOf('lockstatus') !== -1) lk = v === true || Number(v) === 1 || ST(v) === 'true';
    }
    if (lk !== null) return lk;
    return found ? !unlocked : null;
  }
  function rHA() {
    // 锁状态已知时才禁用对面按钮；未知时两个都可用（点按后由服务端判），没绑车时点按提示“未绑定车辆”
    var ub = $('unlockBtn'); if (ub) ub.disabled = S.locked === false;
    var lb = $('lockBtn'); if (lb) lb.disabled = S.locked === true;
    var sl = $('slideLabel'); if (sl) tc(sl, S.engOn ? '滑动熄火' : '滑动启动车辆');
    setSlidePos(S.engOn ? 1 : 0, true);
  }

  /* ---------- 首页自定义布局（1.0.8） ----------
     可自定义：操作卡片 6 个动作（解锁/滑动启动/锁车/车窗留缝/天窗/空调页面）、
     数据小卡 3 张（胎压/油耗/温度）、duo 卡 2 张（位置/最近行程）。
     油量 hero 与 3D 舞台是核心，不参与自定义（舞台由 3D 开关控制）。
     不用拖拽：编辑模式下每块右上角 × 删除、↑/↓ 调顺序，底部“添加功能”加回已隐藏的。
     配置存 localStorage changan_home_layout：只存可见顺序 + hidden 清单；
     恢复默认 = 清掉这条 key。未绑定车辆时仍按老规则：数据位 -- /未获取、控件禁用。 */
  var HOME_BLOCKS = {
    actions: ['unlock', 'start', 'lock', 'slit', 'sunroof', 'air'],
    minis: ['tire', 'oil', 'temp'],
    duos: ['loc', 'trip'],
    quick: ['ac']
  };
  var HOME_LABELS = {
    unlock: '解锁', start: '滑动启动', lock: '锁车', slit: '车窗留缝', sunroof: '天窗', air: '空调页面',
    tire: '胎压', oil: '油耗', temp: '温度', loc: '位置', trip: '最近行程', ac: '快捷空调'
  };
  var ACTION_EL = { unlock: 'unlockBtn', start: 'slideStart', lock: 'lockBtn', slit: 'slitBtn', sunroof: 'sunroofBtn', air: 'airPageBtn' };
  var MINI_EL = { tire: 'statTire', oil: 'statOil', temp: 'statTemp' };
  var DUO_EL = { loc: 'locCard', trip: 'tripCard' };
  var QUICK_EL = { ac: 'quickAc' };
  function normalizeHomeLayout(raw) {
    raw = raw || {};
    var hid = raw.hidden || {};
    var out = { v: 1, actions: [], minis: [], duos: [], quick: [], hidden: { actions: [], minis: [], duos: [], quick: [] } };
    ['actions', 'minis', 'duos', 'quick'].forEach(function (g) {
      var h = {}, seen = {};
      (Array.isArray(hid[g]) ? hid[g] : []).forEach(function (id) { if (HOME_BLOCKS[g].indexOf(id) !== -1) h[id] = 1; });
      out.hidden[g] = Object.keys(h);
      var arr = Array.isArray(raw[g]) ? raw[g] : [];
      arr.forEach(function (id) { if (HOME_BLOCKS[g].indexOf(id) !== -1 && !h[id] && !seen[id]) { seen[id] = 1; out[g].push(id); } });
      HOME_BLOCKS[g].forEach(function (id) { if (!h[id] && !seen[id]) out[g].push(id); });
    });
    return out;
  }
  function loadHomeLayout() {
    try {
      var raw = JSON.parse(L.getItem(LS.layout) || 'null');
      if (raw) return normalizeHomeLayout(raw);
    } catch (e) {}
    return normalizeHomeLayout(null);
  }
  function saveHomeLayout(l) { try { L.setItem(LS.layout, JS(l)); } catch (e) {} }
  var HL = loadHomeLayout();
  var HE = false;
  function applyHomeLayout() {
    var card = $('nbCard');
    if (card) {
      var rows = card.querySelectorAll('.nb-row');
      var r1 = rows[0], r2 = rows[1], div = card.querySelector('.nb-div');
      var vis = [];
      HL.actions.forEach(function (id) { var el = $(ACTION_EL[id]); if (el) vis.push(el); });
      vis.forEach(function (el) { el.remove(); });
      vis.forEach(function (el, i) { (i < 3 ? r1 : r2).appendChild(el); });
      // 已删的动作必须真正隐藏：只重排可见项会把已删按钮留在原行里（1.0.8 热修）
      HOME_BLOCKS.actions.forEach(function (id) {
        var el = $(ACTION_EL[id]);
        if (el) el.style.display = HL.actions.indexOf(id) !== -1 ? '' : 'none';
      });
      if (div) div.style.display = vis.length > 3 ? '' : 'none';
      card.style.display = vis.length ? '' : 'none';
    }
    var mini = QS('.nb-mini');
    if (mini) {
      var mv = [];
      HL.minis.forEach(function (id) { var el = $(MINI_EL[id]); if (el) mv.push(el); });
      mv.forEach(function (el) { el.remove(); });
      mv.forEach(function (el) { mini.appendChild(el); });
      ['tire', 'oil', 'temp'].forEach(function (id) {
        var el = $(MINI_EL[id]); if (el) el.style.display = HL.minis.indexOf(id) !== -1 ? '' : 'none';
      });
      mini.style.display = mv.length ? '' : 'none';
    }
    var duo = QS('.nb-duo');
    if (duo) {
      var dv = [];
      HL.duos.forEach(function (id) { var el = $(DUO_EL[id]); if (el) dv.push(el); });
      dv.forEach(function (el) { el.remove(); });
      dv.forEach(function (el) { duo.appendChild(el); });
      ['loc', 'trip'].forEach(function (id) {
        var el = $(DUO_EL[id]); if (el) el.style.display = HL.duos.indexOf(id) !== -1 ? '' : 'none';
      });
      duo.style.display = dv.length ? '' : 'none';
    }
    // L2 快捷空调卡（quick 组目前只有 ac 一项）：删/加回走同一套布局体系。
    var q = $('quickAc');
    if (q) q.style.display = HL.quick.indexOf('ac') !== -1 ? '' : 'none';
    renderEditControls();
  }
  function homeMove(g, id, dir) {
    var arr = HL[g], i = arr.indexOf(id), j = i + dir;
    if (i < 0 || j < 0 || j >= arr.length) return;
    arr[i] = arr[j]; arr[j] = id;
    saveHomeLayout(HL); applyHomeLayout();
  }
  function homeRemove(g, id) {
    var arr = HL[g], i = arr.indexOf(id);
    if (i !== -1) arr.splice(i, 1);
    if (HL.hidden[g].indexOf(id) === -1) HL.hidden[g].push(id);
    saveHomeLayout(HL); applyHomeLayout();
  }
  function homeAdd(g, id) {
    var h = HL.hidden[g], i = h.indexOf(id);
    if (i !== -1) h.splice(i, 1);
    if (HL[g].indexOf(id) === -1) HL[g].push(id);
    saveHomeLayout(HL); applyHomeLayout();
  }
  function editCtl(g, id) {
    var box = document.createElement('span');
    box.className = 'ed-ctl';
    function mk(t, fn) {
      // 用 span 不用 button：.nb-act 本身就是 <button>，里面不能再嵌套 button
      var b = document.createElement('span');
      b.className = 'ed-btn'; tc(b, t);
      ae(b, 'click', function (e) { e.stopPropagation(); e.preventDefault(); fn(); });
      box.appendChild(b);
    }
    mk('×', function () { homeRemove(g, id); });
    mk('↑', function () { homeMove(g, id, -1); });
    mk('↓', function () { homeMove(g, id, 1); });
    return box;
  }
  function renderEditControls() {
    QA('.ed-ctl').forEach(function (el) { el.remove(); });
    var bar = $('addBar'), list = $('addList');
    if (!HE) { if (bar) hide(bar); return; }
    function tag(g, id, elId) {
      var el = $(elId);
      if (!el) return;
      el.appendChild(editCtl(g, id));
    }
    HL.actions.forEach(function (id) { tag('actions', id, ACTION_EL[id]); });
    HL.minis.forEach(function (id) { tag('minis', id, MINI_EL[id]); });
    HL.duos.forEach(function (id) { tag('duos', id, DUO_EL[id]); });
    HL.quick.forEach(function (id) { tag('quick', id, QUICK_EL[id]); });
    if (bar && list) {
      list.innerHTML = '';
      var anyHidden = false;
      ['actions', 'minis', 'duos', 'quick'].forEach(function (g) {
        HL.hidden[g].forEach(function (id) {
          anyHidden = true;
          var b = document.createElement('button');
          b.type = 'button'; b.className = 'add-item'; tc(b, HOME_LABELS[id] || id);
          ae(b, 'click', function () { homeAdd(g, id); });
          list.appendChild(b);
        });
      });
      bar.classList.toggle(HD, !anyHidden);
    }
    var eb = $('editHomeBtn');
    if (eb) eb.classList.add('on');
  }
  function setHomeEditing(on) {
    HE = on;
    var app = $('app');
    if (app) app.classList.toggle('editing', on);
    var eb = $('editHomeBtn');
    if (eb) eb.classList.toggle('on', on);
    renderEditControls();
  }

  /* ---------- 3D 车模开关（1.0.8，设置页） ----------
     localStorage changan_show3d：'0'=关，默认开。关闭后首页 #stage 整个隐藏
     （俯视按钮与提示一起藏），布局自然收拢不留空块；打开后恢复显示并触发一次
     resize 让画布恢复；viewer3d.js 启动时读同一开关，关着就跳过模型加载与渲染重活。 */
  function show3dEnabled() {
    try { return L.getItem(LS.show3d) !== '0'; } catch (e) { return true; }
  }
  function applyShow3d() {
    var on = show3dEnabled();
    var st = $('stage');
    if (st) st.classList.toggle(HD, !on);
    var btn = $('show3dBtn');
    if (btn) tc(btn, on ? '开' : '关');
    if (window.Changan3D && window.Changan3D.setVisible) window.Changan3D.setVisible(on);
    if (on) TO(function () { window.dispatchEvent(new Event('resize')); }, 60);
  }
  function setShow3d(on) {
    try { LW(LS.show3d, on ? '1' : '0'); } catch (e) {}
    applyShow3d();
  }
  function renderFlags(flat, has) {
    var box = $('carFlags'); if (!box) return;
    // 与 3D 共用同一份 readBody 映射，不再各写一套子串匹配
    var b = readBody(flat);
    var items = [];
    if (b.doorFL) items.push('左前门开着');
    if (b.doorBL) items.push('左后门开着');
    var w = b.winFL || b.winFR || b.winBL || b.winBR;
    if (!w) { var ws = getField(flat, WS); if (ws !== undefined) w = isOpen(ws); }
    if (w) items.push('车窗开着');
    if (b.sunroof) items.push('天窗开着');
    if (b.trunk) items.push('后备箱开着');
    if (!has || !items.length) { box.classList.add('hide'); box.innerHTML = ''; return; }
    box.classList.remove('hide');
    box.innerHTML = items.map(function (t) { return '<span class="flag">' + esc(t) + '</span>'; }).join('');
  }
  /* ---------- 数字滚轮：数值变化时滚动过渡；from 可指定从 0 开始计数 ---------- */
  var rafMap = {};
  function setNum(el, v) {
    var e = typeof el === 'string' ? $(el) : el; if (!e) return;
    if (v === null || v === undefined || isNaN(v)) { tc(e, '--'); return; }
    tc(e, ST(round1(v)));
  }
  /* ---------- 胎压小卡：大字是状态（正常/异常），不是平均数；不滚数字 ---------- */
  function setTire(st, sub) {
    var el = $('sTire'); if (el) tc(el, st === 'ok' ? '正常' : st === 'bad' ? '异常' : '--');
    var card = $('statTire');
    if (card) { card.classList.toggle('ok', st === 'ok'); card.classList.toggle('bad', st === 'bad'); }
    sT('sTireSub', sub || '胎压');
  }
  function rollNum(el, to, from) {
    var e = typeof el === 'string' ? $(el) : el; if (!e) return;
    if (to === null || to === undefined || isNaN(to)) { setNum(e, null); return; }
    var key = e.id || 'x';
    if (rafMap[key]) cancelAnimationFrame(rafMap[key]);
    var cur = from !== undefined ? from : (parseFloat(e.textContent) || 0);
    if (cur === to) { tc(e, ST(round1(to))); return; }
    var start = null;
    function step(ts) {
      if (start === null) start = ts;
      var p = M.min(1, (ts - start) / 600);
      var ez = 1 - M.pow(1 - p, 3);
      tc(e, ST(round1(cur + (to - cur) * ez)));
      if (p < 1) rafMap[key] = requestAnimationFrame(step);
      else { rafMap[key] = null; tc(e, ST(round1(to))); }
    }
    rafMap[key] = requestAnimationFrame(step);
  }
  // 油耗卡点切换：平均油耗（车端 fuelConsumption100km）/ 本次油耗（最新行程 oil，退回累计油耗），模式存 localStorage
  var OMK = 'changan_oil_mode';
  function oilMode() { return LG(OMK) === 'trip' ? 'trip' : 'avg'; }
  function oilVal() { return oilMode() === 'trip' ? (S.oilTrip != null ? S.oilTrip : S.oilCum) : S.oilAvg; }
  function renderOil(anim) {
    var trip = oilMode() === 'trip', v = oilVal();
    sT('sOilK', trip ? '本次油耗' : '平均油耗');
    var u = $('sOilUnit'); if (u) tc(u, trip ? 'L' : 'L/100km');
    if (anim) rollNum($('sOil'), v); else setNum('sOil', v);
    if (S.miniVals) S.miniVals.oil = v;
  }
  // 最新一段行程的油耗：按 endtime 取最晚一段中有油量的（刚结束的行程油耗可能还没结算，取不到就往前找）
  function tripOilOf(ts) {
    var b = null, bt = '';
    ts.forEach(function (t) {
      var f = flatten(t), e = ST(pick(f, ['endtime']) || ''), o = numVal(getField(f, ['oil']));
      if (!isNaN(o) && o > 0 && M.abs(o - 25.5) >= .05 && e >= bt) { bt = e; b = o; }
    });
    return b;
  }
  /* ---------- 油量入场动画：进首页时进度条与数字一起从 0 动到当前值，约 0.6 秒 ----------
     数字用现成的 rollNum(from=0)，条用 CSS 过渡；两者都是 0.6 秒、同一缓动，视觉上同步。
     只在 renderStatus 里用一次，直接内联在调用点，不单立函数（省包体）。 */
  function homeVisible() {
    var p = QS('[data-pane="status"]');
    return !!p && !p.classList.contains(HD);
  }
  function renderStatus(d) {
    var flat = flatten(d || {});
    var car = cC();
    sT('carName', carNameOf(car));
    var has = Object.keys(flat).length > 0;
    var odo = pick(flat, ['totalmileage', 'odometer', 'mileage', 'total']);
    renderFlags(flat, has);
    // 数据卡：长安接口真实字段名精确匹配（flat 的 key 已全小写）
    // 剩余油量 % = remainingfuel；剩余油量 L = fuelleftover；续航 km = remainedoilmile；
    // 平均油耗 = fuelConsumption100km（原版做法；25.5 是车端除零假值，显示 --）；
    // 累计油耗 = igniteCumulativeOil（本次油耗取不到行程时的兜底）；车外温度 ℃ = environmentaltemp。
    // 续航就是剩余油量算出来的，油量有值续航就该有值；油耗是独立字段，别再取油量。
    var fuelPct = numVal(getField(flat, ['remainingfuel']));
    var fuelL = numVal(getField(flat, ['fuelleftover']));
    var rangeKm = numVal(getField(flat, ['remainedoilmile']));
    var totOil = numVal(getField(flat, ['ignitecumulativeoil']));
    var tempC = numVal(getField(flat, ['environmentaltemp']));
    // 2.0.9 数据来源（C1）+ 续航点切（A4）：features209.js 按所选来源算好油量/续航值与标签，这里只代入。
    var dsf = HK('fuelSrc');
    if (dsf) { var ds = dsf(flat); if (ds) { if (ds.pct != null) fuelPct = ds.pct; if (ds.r !== undefined) rangeKm = ds.r == null ? NaN : ds.r; if (ds.rLabel) sT('rangeLabel', ds.rLabel); } }
    // 油量大数字：点切换 % ⇄ L（L 用车端升数 fuelLeftover）；取不到显示未获取，别拿别字段顶
    var fuelEl = $('sFuel'), fuelUnit = $('sFuelUnit'), fuelBar = $('sFuelBar');
    var fuelNum = null, fuelU = '%', fuelW = 0;
    if (has) {
      if (S.fuelMode === 'liter' && !isNaN(fuelL)) { fuelNum = fuelL; fuelU = 'L'; fuelW = !isNaN(fuelPct) ? M.max(0, M.min(100, fuelPct)) : 0; }
      else if (!isNaN(fuelPct)) { fuelNum = fuelPct; fuelU = '%'; fuelW = M.max(0, M.min(100, fuelPct)); }
      else if (!isNaN(fuelL)) { fuelNum = fuelL; fuelU = 'L'; fuelW = 0; }
    }
    if (fuelUnit) tc(fuelUnit, fuelU);
    if (fuelNum === null) { setNum('sFuel', null); if (fuelBar) fuelBar.style.width = '0%'; }
    else if (fA && homeVisible()) {
      rollNum(fuelEl, fuelNum, 0);
      if (fuelBar) {
        try {
          fuelBar.style.transition = 'none';
          fuelBar.style.width = '0%';
          void fuelBar.offsetWidth; // 强制重排，让 0% 落实再开过渡，否则直接跳到终值
          fuelBar.style.transition = '';
        } catch (e) { fuelBar.style.width = '0%'; }
        requestAnimationFrame(function () {
          requestAnimationFrame(function () { fuelBar.style.width = fuelW + '%'; });
        });
      }
    }
    else { rollNum(fuelEl, fuelNum); if (fuelBar) fuelBar.style.width = fuelW + '%'; }
    fA = false;
    // 续航：数字滚动；胎压/油耗/温度：进屏幕时从 0 滚动计数（数据随滚动生长）
    rollNum($('sRangeKm'), !has || isNaN(rangeKm) ? null : rangeKm);
    // 胎压小卡：一个数代表不了四条轮胎——大字只显示正常/异常（200–300 kPa 为正常），
    // 小字写四轮范围或点名异常轮胎；缺值不造假，全无值显示未获取。
    var tp = readTires(flat);
    var tpNames = ['左前', '右前', '左后', '右后'];
    var tpVals = tp.filter(function (v) { return v != null && v > 0; });
    var tpBad = [];
    tp.forEach(function (v, i) { if (v != null && v > 0 && (v < 200 || v > 300)) tpBad.push({ n: tpNames[i], v: v }); });
    var tpMissing = tp.filter(function (v) { return v == null || v <= 0; }).length;
    var tpState = null, tpSub = '胎压';
    if (has && tpVals.length) {
      if (tpBad.length) {
        tpState = 'bad';
        var badTxt = tpBad.slice(0, 2).map(function (b) { return b.n + b.v; }).join('、');
        if (tpBad.length > 2) badTxt += '等' + tpBad.length + '只';
        tpSub = badTxt + ' kPa';
      } else {
        tpState = 'ok';
        var mn = M.min.apply(null, tpVals), mx = M.max.apply(null, tpVals);
        tpSub = (mn === mx ? mn : mn + '~' + mx) + ' kPa';
        if (tpMissing) tpSub += ' 缺' + tpMissing + '只';
      }
    }
    setTire(tpState, tpSub);
    // 油耗卡：平均油耗读车端 fuelConsumption100km；本次油耗用最新行程 oil，取不到退回累计油耗；25.5 假值显示 --
    var fv = numVal(getField(flat, ['fuelconsumption100km']));
    S.oilAvg = (has && !isNaN(fv) && fv > 0 && M.abs(fv - 25.5) >= .05) ? fv : null;
    S.oilCum = (has && !isNaN(totOil) && totOil > 0 && M.abs(totOil - 25.5) >= .05) ? totOil : null;
    var tempV = !has || isNaN(tempC) ? null : tempC;
    // A5 温度点切：features209.js 按 车外/车内 模式返回值与标签。
    var dst = HK('tempDisp');
    if (dst) { var td = dst(flat, tempV); if (td) { tempV = td.v; var tmk = QS('#statTemp .nb-mk'); if (tmk) tc(tmk, td.label); } }
    S.miniVals = { oil: oilVal(), temp: tempV };
    var mini = $('statTire') ? $('statTire').closest('.nb-mini') : null;
    var miniIn = !!mini && mini.getBoundingClientRect().top < window.innerHeight && mini.getBoundingClientRect().bottom > 0;
    if (S.grown || miniIn) {
      renderOil(true); rollNum($('sTemp'), tempV);
      if (miniIn) S.grown = true;
    } else { renderOil(false); setNum('sTemp', tempV); }
    // 最近行程卡：总里程（真实字段）
    setNum('nbTripTotal', odo !== undefined && odo !== '' && !isNaN(numVal(odo)) ? numVal(odo) : null);
    // 锁状态 + 解锁/锁车按钮 + 滑动启动文案与滑钮位置
    S.locked = has ? readLock(flat) : null;
    S.engOn = engineRunning(flat) === true;
    S.body = readBody(flat);
    rHA();
    // 3D 车模实时跟随
    if (window.Changan3D && window.Changan3D.setCarState) {
      var drlV = pick(flat, ['drl', 'daytimerunninglight', 'daylight']);
      var lowV = pick(flat, ['lowbeam', 'low', 'headlight', 'light', 'lamp']);
      var highV = pick(flat, ['highbeam', 'high']);
      var hazV = pick(flat, ['hazard', 'doubleflash', 'emergency', 'hazardlight']);
      // 车速只认精确字段 speed（getField 精确匹配）：别用子串 pick——子串会把 gpsSpeed
      // 这类陈旧速度当成当前车速，服务端字段顺序一变，轮胎就时转时不转。
      var spdV = getField(flat, ['speed']);
      var spd = parseFloat(spdV);
      window.Changan3D.setCarState({
        engineOn: S.engOn,
        drl: drlV !== undefined ? isOn(drlV) : undefined,
        lowBeam: lowV !== undefined ? isOn(lowV) : false,
        highBeam: highV !== undefined ? isOn(highV) : false,
        hazard: hazV !== undefined ? isOn(hazV) : false,
        driving: !isNaN(spd) && spd > 0,
        speedKmh: isNaN(spd) ? 0 : spd,
        tirePressures: readTires(flat),
        body: S.body
      });
    }
    // 空调设定温度（只读）
    var acOn = pick(flat, ['airstatus', 'acstatus', 'airconditionstatus']);
    if (acOn !== undefined) { S.airOn = isOn(acOn); LW(LS.air, S.airOn ? '1' : '0'); rA(); }
    // 控车开关状态
    syncControlStates(flat, has);
    sT('controlSub', carNameOf(car) + (S.carId ? '' : ' · 未绑定车辆'));
    // 2.0.9：车况渲染完通知 features209.js（数据时间芯片、快捷空调卡片温度等）。
    var ho = HK('onStatus'); if (ho) ho(flat);
  }
  function readTires(flat) {
    // 胎压真实字段（kPa）：lfTyrePressure / rfTyrePressure / lrTyrePressure / rrTyrePressure。
    // 注意是 tyre（英式拼法），不是 tire；精确匹配，别用子串（子串会把状态位 0 当胎压）。
    return ['lftyrepressure', 'rftyrepressure', 'lrtyrepressure', 'rrtyrepressure'].map(function (k) { var n = numVal(getField(flat, [k])); return isNaN(n) ? null : M.round(n * 10) / 10; });
  }
  // 车门/车窗/天窗/后备箱开合（1=开，0=关），驱动 3D 模型动画
  // 精确字段名候选表（flat 的 key 已全小写）：一律精确匹配，绝不用子串 pick。
  // 根因（2026-12-08 复现证实）：旧 readBody 用 pick() 子串匹配，门窗一体字段
  // frontLeftDoorWindow 同时含 door 与 window——门候选 frontLeftDoor 是它的子串，
  // 窗候选 frontLeftWindow 又不是它的子串（中间隔着 door）。只开窗时门被误认成开
  // （doorFL=1），窗反而认不出来（winFL=0）；结果还随服务端字段顺序变。
  // 修法：门/窗/天窗/后备箱各走自己的精确候选表，窗表里明确列出一体字段名；
  // 门匹配时再加一道防护：含 window 的 key 一律跳过。
  function sn(b, s) { var o = []; b.forEach(function (x) { s.forEach(function (y) { o.push(x + y); }); }); return o; }
  var WS = ['windowstatus'];
  var BODY_FIELDS = {
    doorFL: sn(['frontleft', 'leftfront', 'driver', 'lf'], ['door']),
    doorFR: sn(['frontright', 'rightfront', 'passenger', 'rf'], ['door']),
    doorBL: sn(['rearleft', 'leftrear', 'lr'], ['door']),
    doorBR: sn(['rearright', 'rightrear', 'rr'], ['door']),
    winFL: sn(['frontleft', 'leftfront', 'driver', 'diver', 'fl'], ['window', 'doorwindow', 'windowstatus', 'doorwindowstatus']),
    winFR: sn(['frontright', 'rightfront', 'passenger', 'fr'], ['window', 'doorwindow', 'windowstatus', 'doorwindowstatus']),
    winBL: sn(['rearleft', 'leftrear', 'rl'], ['window', 'doorwindow', 'windowstatus', 'doorwindowstatus']),
    winBR: sn(['rearright', 'rightrear', 'rr'], ['window', 'doorwindow', 'windowstatus', 'doorwindowstatus']),
    sunroof: sn(['sunroof', 'skylight', 'dormer', 'skywindow', 'skywindows'], ['', 'status']),
    trunk: ['trunk', 'tailgate', 'boot', 'luggagedoor', 'trunkdoor']
  };
  // getField 的 skipWin=true 即旧 bodyVal 的 isDoor 防护：含 window 的 key
  // 一律跳过，门字段绝不能取门窗一体字段的值（精确匹配本身已不会误取，
  // 这里是多一道防线；两函数合并省包体，行为不变）。
  function readBody(flat) {
    function st(names, isDoor) {
      var v = getField(flat, names, isDoor);
      if (v === undefined) return null;
      return isOpen(v) ? 1 : 0;
    }
    return {
      doorFL: st(BODY_FIELDS.doorFL, true),
      doorFR: st(BODY_FIELDS.doorFR, true),
      doorBL: st(BODY_FIELDS.doorBL, true),
      doorBR: st(BODY_FIELDS.doorBR, true),
      winFL: st(BODY_FIELDS.winFL),
      winFR: st(BODY_FIELDS.winFR),
      winBL: st(BODY_FIELDS.winBL),
      winBR: st(BODY_FIELDS.winBR),
      sunroof: st(BODY_FIELDS.sunroof),
      trunk: st(BODY_FIELDS.trunk)
    };
  }
  function syncControlStates(flat, has) {
    var lk = readLock(flat);
    sT('cs-LockDoor', !has || lk === null ? NA : (lk ? '已锁车' : '未锁车'));
    sT('cs-UnLockDoor', !has || lk === null ? NA : (lk ? '已锁车' : '已解锁'));
    // 车窗/天窗走同一份 readBody 精确映射，不再子串 pick；只有聚合字段 windowStatus
    // 时才用它兜底（不知道是哪一扇，只知道有开合）。readBody 缺失返回 null，
    // 0=已关，null=未获取，两者不再混成一个 0。
    var bd = readBody(flat);
    var winOpen = !!(bd.winFL || bd.winFR || bd.winBL || bd.winBR);
    var winKnown = winOpen || bd.winFL !== null || bd.winFR !== null || bd.winBL !== null || bd.winBR !== null || getField(flat, WS) !== undefined;
    var winTx = !has || !winKnown ? NA : (winOpen || isOpen(getField(flat, WS)) ? '车窗已开' : '车窗已关');
    sT('cs-OpenWindow', winTx); sT('cs-CloseWindow', winTx); sT('cs-WindowSlit', winTx);
    // 天窗多值枚举：2=全开，1=翘起，0=已关（1=翘起是按枚举习惯的映射，
    // 真实字段语义待真机原始数据页核对）；缺失为 null。
    // 注意：readBody 为保 3D（viewer3d 用 ===1 判开合）把 2 归一成 1，
    // 这里直接读 bodyVal 原始值做三态映射。
    var sunV = getField(flat, BODY_FIELDS.sunroof);
    var sunT = sunV === undefined ? null : (numVal(sunV) === 2 ? '全开' : (isOpen(sunV) ? '翘起' : '已关'));
    var sunTx = !has || sunT === null ? NA : '天窗' + sunT;
    sT('cs-SkyWindowLiftUp', sunTx); sT('cs-OpenDormer', sunTx); sT('cs-CloseDormer', sunTx);
    var eng = engineRunning(flat);
    var engTx = !has || eng === null ? NA : (eng ? '发动机运行中' : '发动机已熄火');
    sT('cs-OpenEngine', engTx); sT('cs-CloseEngine', engTx);
    sT('cs-RemoteSearchCar', '待执行');
    sT('cs-FlashLight', '待执行');
    // 首页常驻状态行：锁/发动机/窗/天窗/门各一格，恒显示，缺失显示未获取，不造假数据。
    var hr = $('hsRow');
    if (hr) {
      var dOpen = !!(bd.doorFL || bd.doorFR || bd.doorBL || bd.doorBR);
      var dKnown = dOpen || bd.doorFL !== null || bd.doorFR !== null || bd.doorBL !== null || bd.doorBR !== null;
      hr.innerHTML = [['锁', !has || lk === null ? NA : (lk ? '已锁' : '未锁')], ['发动机', !has || eng === null ? NA : (eng ? '运行中' : '已熄火')], ['车窗', winTx.replace('车窗', '')], ['天窗', !has || sunT === null ? NA : sunT], ['门', !has || !dKnown ? NA : (dOpen ? '有门开着' : '已关')]].map(function (c) { return '<span class="flag">' + c[0] + ' ' + c[1] + '</span>'; }).join('');
    }
  }
  // 车况读不到时把行驶状态清零：没有新鲜数据就不认行驶，旧速度不能让轮胎一直空转。
  function resetDriving() {
    if (window.Changan3D && window.Changan3D.setCarState) window.Changan3D.setCarState({ driving: false, speedKmh: 0 });
  }
  async function rS(showToast) {
    if (!S.token || !S.carId) return;
    try {
      var res = await cc('status', { carId: S.carId });
      if (!res.ok) { resetDriving(); if (showToast) toast(res.message || '车况读取失败'); return; }
      S.statusData = res.data || null;
      S.statusAt = DN();
      renderStatus(S.statusData);
      maybeEngineRetry(flatten(S.statusData || {}));
    } catch (e) { resetDriving(); if (showToast) toast(e.message || '车况读取失败'); }
  }

  /* ---------- 控车执行（二次确认 + PIN） ---------- */
  function askConfirm(cmd, label, done) {
    // C2 二次确认总开关（默认开）：关掉则不弹确认框，直接执行。开关在设置页，features209.js 里。
    if (LG('changan_confirm') === '0') { done(true); return; }
    sT('confirmTitle', '确认' + label + '？');
    sT('confirmText', '将对车辆「' + carNameOf(cC()) + '」执行：' + label + '。');
    show($('confirmModal'));
    $('confirmOk').onclick = function () { hide($('confirmModal')); done(true); };
    $('confirmCancel').onclick = function () { hide($('confirmModal')); done(false); };
  }
  function askPinP() { return new Promise(function (r) { askPin(r); }); }
  function askPin(done) {
    var pin = SG.getItem(SS.pin);
    if (pin && /^\d{4,8}$/.test(pin)) { done(pin); return; }
    show($('pinModal')); $('pinInput').value = ''; $('pinInput').focus();
    $('pinOk').onclick = function () {
      var v = $('pinInput').value.trim();
      if (!/^\d{4,8}$/.test(v)) { toast('控车码为 4–8 位数字'); return; }
      SG.setItem(SS.pin, v); hide($('pinModal')); done(v);
    };
    $('pinCancel').onclick = function () { hide($('pinModal')); done(null); };
  }
  /* ---------- 执行环形进度：指令下发时圆环从空转到满（8 秒走 95%，完成即满） ---------- */
  var ringRaf = null;
  function ringStart() {
    var fg = QS('.ring .rg-fg'); if (!fg) return;
    ringStop();
    var t0 = performance.now();
    function tick(ts) {
      var p = M.min(.95, (ts - t0) / 8000);
      fg.style.strokeDashoffset = ST(100 - p * 100);
      if (p < .95) ringRaf = requestAnimationFrame(tick);
    }
    ringRaf = requestAnimationFrame(tick);
  }
  function ringStop() {
    if (ringRaf) { cancelAnimationFrame(ringRaf); ringRaf = null; }
    var fg = QS('.ring .rg-fg'); if (fg) fg.style.strokeDashoffset = '';
  }
  async function runControl(cmd, label, btn, after) {
    if (ALLOWED.indexOf(cmd) === -1) { toast('不支持的指令'); if (after) after(); return; }
    if (!S.carId) { toast(NB); if (after) after(); return; }
    askConfirm(cmd, label, function (ok) {
      if (!ok) { if (after) after(); return; }
      askPin(async function (pin) {
        if (!pin) { if (after) after(); return; }
        if (btn) btn.classList.add('busy');
        show($(BO)); ringStart();
        try {
          var res = await cc('control', { carId: S.carId, cmd: cmd, pin: pin });
          if (res.ok) {
            // B7：wrapCall 已按操作记录轮询出最终回执（res._verdict/_verdictOk）时直接用它；
            // 没轮询到（模块未加载/记录接口不可用）时走老的单次 controlStatus 查询兜底。
            var vd = res._verdict, vOk = res._verdictOk;
            // 已下发但结果未确认（下发超时/轮询无回执）：不报“网络请求失败”，
            // 报“已下发，车端确认中”，让用户去操作记录看最终结果。
            toast(res._uncertain ? UC : label + '：' + (vd || res.result || '已下发'));
            if(cmd===LD||cmd===UD){S.locked=cmd===LD;rHA();}
            if (res.taskId && !vd) {
              try {
                var st = await cc('controlStatus', { carId: S.carId, taskId: res.taskId });
                if (st.ok && st.handleStatus) toast(label + '：' + (st.handleStatus === 'Completed' ? '成功' : st.desc || st.handleStatus));
              } catch (e) { /* 状态查询失败不报错，指令已下发 */ }
            }
            sT('cs-' + cmd, vd ? (vOk === false ? '失败：' + vd : vd) : ('已执行：' + (res.result || '已下发')));
            if (btn) { btn.classList.add(vd && vOk === false ? 'fail' : 'done'); TO(function () { btn.classList.remove('done'); btn.classList.remove('fail'); }, 2600); }
            rS(false);
          } else if (res._uncertain) { toast(UC); }
          else {
            if (/PIN|pin|密码/i.test(res.message || '')) SG.removeItem(SS.pin);
            failToast(res.message || EF);
            sT('cs-' + cmd, EF);
            if (btn) { btn.classList.add('fail'); TO(function () { btn.classList.remove('fail'); }, 2600); }
          }
        } catch (e) { failToast(e.message || EF); }
        finally { hide($(BO)); ringStop(); if (btn) btn.classList.remove('busy'); if (after) after(); }
      });
    });
  }

  /* ---------- 位置 ---------- */
  async function loadLocation(showToast) {
    if (!S.token || !S.carId) return;
    var res = null;
    try { res = await cc('location', { carId: S.carId }); } catch (e) { res = null; }
    // 失败也走同一份字段填充：空数据 → 地址未获取、经纬度/速度/时间 --、地图按钮点按提示暂无坐标，不留旧数据
    var d = res && res.ok ? (res.data || {}) : {};
      for (var gi = 0; gi < 3 && d && typeof d === OB; gi++) {
        if (Array.isArray(d)) { d = d[0] || {}; continue; }
        var inner = d.data || d.location || d.result;
        if (inner && typeof inner === OB) { d = inner; continue; }
        break;
      }
      S.locData = d;
      var flat = flatten(d);
      var addr = pick(flat, ['address', 'addr', 'addrdsc', 'addrdesc', 'formattedaddress', 'location', 'pos']);
      var addrTxt = addr !== undefined && addr !== '' ? fmt(addr) : NA;
      sT('locAddr', addrTxt);
      sT('nbLocAddr', addrTxt);
      // 经纬度：原版轨迹取 lng/lon/x/gcjLng、lat/y/gcjLat；0,0 表示没定位
      var lng = numVal(pick(flat, ['longitude', 'lng', 'lon', 'x', 'gcjlng']));
      var lat = numVal(pick(flat, ['latitude', 'lat', 'y', 'gcjlat']));
      var hasCoord = !isNaN(lng) && !isNaN(lat) && lng !== 0 && lat !== 0 && M.abs(lng) <= 180 && M.abs(lat) <= 90;
      sT('locLng', hasCoord ? ST(M.round(lng * 100000) / 100000) : '--');
      sT('locLat', hasCoord ? ST(M.round(lat * 100000) / 100000) : '--');
      // 定位速度只认精确字段：定位接口的真实字段是 gpsSpeed，speed 只是兜底；别用子串 pick。
      var spd = numVal(getField(flat, ['gpsspeed', 'speed']));
      sT('locSpeed', isNaN(spd) ? '--' : (spd + ' km/h'));
      var tm = pick(flat, ['updatetime', 'gpstime', 'gpstimestamp', 'locationtime', 'time', 'timestamp']);
      sT('locTime', tm !== undefined && tm !== '' ? fmt(tm) : '--');
      if (res && res.ok) sT('locNote', hasCoord ? '' : '车辆未上报定位（停放状态下可能无新坐标）。');
      else sT('locNote', '定位失败：' + ((res && res.message) || NETERR) + '（位置接口暂不可用时显示未获取）');
      var btn = $('locMapBtn');
      if (hasCoord) {
        btn.onclick = function () { window.open('https://uri.amap.com/marker?position=' + lng + ',' + lat + '&name=' + encodeURIComponent('车辆位置'), '_blank'); };
      } else {
        btn.onclick = function () { toast('暂无坐标'); };
      }
    if ((!res || !res.ok) && showToast) toast((res && res.message) || NETERR);
    // 2.0.9：定位到手通知 features209.js（瓦片地图、停车时长）。
    var hl = HK('onLoc'); if (hl) hl();
  }

  /* ---------- 行程与操作记录 ---------- */
  async function loadTrips() {
    if (!S.token || !S.carId) return;
    var date = $(TD).value || todayStr();
    try {
      var res = await cc('trips', { carId: S.carId, startDate: date, endDate: date });
      renderTripList(res.ok ? (res.trips || []) : null, res.ok ? '' : (res.message || '行程读取失败'));
      if (!res.ok) toast(res.message || '行程读取失败');
    } catch (e) { renderTripList(null, e.message || '行程读取失败'); }
    try {
      var h = await cc('history', { carId: S.carId, page: 0, pageSize: 20 });
      renderHistory(h.ok ? (h.list || []) : null, h.ok ? '' : (h.message || '操作记录读取失败'));
    } catch (e) { renderHistory(null, e.message || '操作记录读取失败'); }
    // 2.0.9：行程到手通知 features209.js（停车时长取最近一次行程结束时间）。
    var ht = HK('onTrips'); if (ht) ht();
  }
  function renderTripList(trips, err) {
    var box = $('tripList');
    if (!trips) { box.innerHTML = '<p class="muted">' + esc(err || NA) + '</p>'; return; }
    if (!trips.length) { box.innerHTML = '<p class="muted">当日无行程</p>'; setNum('nbTripKm', null); S.oilTrip = null; S.lastTripEnd = null; if (oilMode() === 'trip') renderOil(S.grown); return; }
    S.oilTrip = tripOilOf(trips);
    // B6 停车时长：最近一次行程的结束时间（字符串直接比大小，格式统一为 YYYY-MM-DD HH:mm:ss）。
    var le = '';
    trips.forEach(function (t) { var e = ST(pick(flatten(t), ['endtime']) || ''); if (e > le) le = e; });
    S.lastTripEnd = le || null;
    if (oilMode() === 'trip') renderOil(S.grown);
    var f0 = flatten(trips[0]);
    var m0 = numVal(pick(f0, ['mileage', 'distance', 'mile', 'km']));
    setNum('nbTripKm', isNaN(m0) ? null : m0);
    box.innerHTML = '';
    trips.forEach(function (t) {
      var f = flatten(t);
      var time = fmt(pick(f, ['starttime', 'begintime', 'time', 'date'])) + (pick(f, ['endtime']) ? ' - ' + fmt(pick(f, ['endtime'])) : '');
      var mile = fmt(pick(f, ['mileage', 'distance', 'mile', 'km']));
      // 油耗与轨迹页用同一口径：都走 fuel100(t)（只用该段自己的 oil ÷ mileage，
      // 不读 fuelConsumption100km——那是车端总平均，每段都一样）。
      var fc = fuel100(t);
      var div = document.createElement('div');
      div.className = 'trip-item';
      div.innerHTML = '<div class="t1"><span></span><span class="num"></span></div><div class="t2"></div>';
      tc(div.querySelector('.t1 span'), time === NA ? '行程' : time);
      tc(div.querySelector('.t1 .num'), mile === NA ? '' : mile + ' km');
      tc(div.querySelector('.t2'), fc == null ? '油耗：未获取' : '油耗：' + round1(fc) + ' L/100km');
      ae(div, 'click', function () { openTrk(t); });
      box.appendChild(div);
    });
  }
  function renderHistory(list, err) {
    var box = $('historyList');
    if (!list) { box.innerHTML = '<p class="muted">' + esc(err || NA) + '</p>'; return; }
    if (!list.length) { box.innerHTML = '<p class="muted">暂无操作记录</p>'; return; }
    box.innerHTML = '';
    list.slice(0, 20).forEach(function (h) {
      var f = flatten(h);
      var name = fmt(pick(f, ['actionname', 'action', 'cmd', 'name', 'controlname']));
      var time = fmt(pick(f, ['createtime', 'time', 'actiontime', 'date']));
      var div = document.createElement('div');
      div.className = 'hist-item';
      div.innerHTML = '<div class="t1"><span></span><span class="num"></span></div>';
      tc(div.querySelector('.t1 span'), name === NA ? '操作' : name);
      tc(div.querySelector('.t1 .num'), time === NA ? '' : time);
      box.appendChild(div);
    });
  }

  /* ---------- 轨迹：轻量 canvas 画路线，不引地图 SDK ---------- */
  var trkS = { pts: [], meta: null, busy: false };
  function trkDay(t) {
    var f = flatten(t);
    var st = pick(f, ['starttime', 'begintime', 'time', 'date']);
    var s = st ? ST(st).split(' ')[0] : '';
    if (s.length === 10 && s[4] === '-') return s;
    return ($(TD) && $(TD).value) || todayStr();
  }
  function lc(o) { var m = {}; Object.keys(o).forEach(function (k) { m[k.toLowerCase()] = o[k]; }); return m; }
  function trkPts(raw) {
    var cands = [];
    (function walk(o, d) {
      if (!o || d > 4) return;
      if (Array.isArray(o)) { cands.push(o); return; }
      if (typeof o !== OB) return;
      var l = lc(o);
      ['data', 'list', 'tracklist', 'points', 'track', 'result', 'rows'].forEach(function (k) { if (l[k]) walk(l[k], d + 1); });
    })(raw, 0);
    function pn(it, keys) {
      var l = lc(it);
      for (var i = 0; i < keys.length; i++) { var v = parseFloat(l[keys[i]]); if (isFinite(v) && v !== 0) return v; }
      return null;
    }
    var best = [];
    cands.forEach(function (arr) {
      var pts = [];
      arr.forEach(function (it) {
        if (!it || typeof it !== OB) return;
        var lng = pn(it, ['lng', 'longitude', 'lon', 'x', 'gcjlng']);
        var lat = pn(it, ['lat', 'latitude', 'y', 'gcjlat']);
        if (lng == null || lat == null) return;
        pts.push([lng, lat]);
      });
      if (pts.length > best.length) best = pts;
    });
    return best;
  }
  function thin(pts, max) {
    if (pts.length <= max) return pts;
    var step = pts.length / max, out = [];
    for (var i = 0; i < pts.length; i += step) out.push(pts[M.floor(i)]);
    out.push(pts[pts.length - 1]);
    return out;
  }
  function drawTrk(ctx, pts, W, H, pad) {
    if (!pts.length) return;
    var xs = pts.map(function (p) { return p[0]; }), ys = pts.map(function (p) { return p[1]; });
    var minX = M.min.apply(null, xs), maxX = M.max.apply(null, xs);
    var minY = M.min.apply(null, ys), maxY = M.max.apply(null, ys);
    var spanX = M.max(maxX - minX, 1e-6), spanY = M.max(maxY - minY, 1e-6);
    var k = M.min((W - pad * 2) / spanX, (H - pad * 2) / spanY);
    var ox = (W - spanX * k) / 2, oy = (H - spanY * k) / 2;
    var tx = function (p) { return ox + (p[0] - minX) * k; };
    var ty = function (p) { return H - oy - (p[1] - minY) * k; };
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#007AFF'; ctx.lineWidth = 5;
    ctx.beginPath();
    pts.forEach(function (p, i) { i ? ctx.lineTo(tx(p), ty(p)) : ctx.moveTo(tx(p), ty(p)); });
    ctx.stroke();
    function dot(p, c) {
      ctx.beginPath(); ctx.arc(tx(p), ty(p), 8, 0, M.PI * 2);
      ctx.fillStyle = c; ctx.fill();
    }
    dot(pts[0], '#34C759');
    dot(pts[pts.length - 1], '#FF453A');
  }
  function trkDraw() {
    if (!trkS.pts.length) return;
    var cv = $('trackCv'); if (!cv) return;
    var dpr = window.devicePixelRatio || 1;
    var w = cv.clientWidth || 320, h = 300;
    cv.width = M.round(w * dpr); cv.height = M.round(h * dpr);
    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    drawTrk(ctx, trkS.pts, w, h, 24);
  }
  // 每段行程的百公里油耗：只用该段自己的 oil（耗油量 L）÷ mileage（里程 km）×100。
  // 千万别读 fuelConsumption100km/avgfuelconsumption——那是车端总平均，
  // 长安在每条行程记录里都塞了同一个值，所有行程都显示 9.1 的根因。
  // 车端 oil=25.5 是除零兜底的假值（原版 App 同样处理），按无数据算。
  // oil 为 0/缺失（刚结束的行程油耗还没结算）就返回 null 显示未获取，别拿总平均顶。
  function fuel100(t) {
    var f = flatten(t);
    var oil = numVal(getField(f, ['oil']));
    var mile = numVal(getField(f, ['mileage', 'distance', 'mile', 'km']));
    if (isNaN(oil) || isNaN(mile) || mile <= 0 || oil <= 0) return null;
    if (M.abs(oil - 25.5) < .05) return null;
    var v = oil / mile * 100;
    if (!(v > 0 && v < 100)) return null;
    return v;
  }
  function tripMin(t) {
    var f = flatten(t);
    var s = pick(f, ['starttime', 'begintime']);
    var e = pick(f, ['endtime']);
    if (!s || !e) return null;
    var ds = new Date(ST(s).replace(/-/g, '/'));
    var de = new Date(ST(e).replace(/-/g, '/'));
    if (isNaN(ds) || isNaN(de)) return null;
    var m = M.round((de - ds) / 60000);
    return m > 0 ? m : null;
  }
  function trkInfo(t, day) {
    var f = flatten(t);
    var mile = numVal(getField(f, ['mileage', 'distance', 'mile', 'km']));
    var fc = fuel100(t);
    var mins = tripMin(t);
    trkS.meta = { day: day, mile: (!isNaN(mile) ? round1(mile) : null), fc: fc != null ? round1(fc) : null, mins: mins };
    var box = $('trackInfo');
    if (!box) return;
    var vals = [day, (!isNaN(mile) ? round1(mile) + ' km' : NA), (fc != null ? round1(fc) + ' L/100km' : NA), (mins != null ? mins + ' 分钟' : NA)];
    var labs = ['日期', '里程', '百公里油耗', '时长'];
    box.innerHTML = vals.map(function (v, i) { return '<div class="track-cell"><b>' + v + '</b><span>' + labs[i] + '</span></div>'; }).join('');
  }
  async function openTrk(t) {
    if (trkS.busy) return;
    var day = trkDay(t);
    sP('track');
    sT('trackMeta', '读取轨迹中…');
    trkS.pts = []; trkS.meta = null;
    var cv = $('trackCv');
    if (cv) { var c = cv.getContext('2d'); c.clearRect(0, 0, cv.width, cv.height); }
    trkS.busy = true;
    try {
      var res = await cc('track', { carId: S.carId, startDate: day, endDate: day });
      if (!res.ok) throw new Error(res.message || '轨迹读取失败');
      var pts = thin(trkPts(res.data), 400);
      trkS.pts = pts;
      if (!pts.length) { sT('trackMeta', day + ' · 当天没有轨迹点'); trkInfo(t, day); return; }
      trkDraw();
      sT('trackMeta', day + ' · 轨迹点 ' + pts.length + ' 个');
      trkInfo(t, day);
    } catch (e) {
      sT('trackMeta', '读取失败：' + (e.message || e));
      trkInfo(t, day);
    } finally { trkS.busy = false; }
  }
  function shareCard(ctx, W, H) {
    var m = trkS.meta || {};
    ctx.fillStyle = '#F5F5F7'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#1D1D1F'; ctx.font = '700 44px -apple-system, sans-serif'; ctx.textAlign = 'left';
    ctx.fillText('行驶轨迹', 48, 88);
    ctx.fillStyle = '#6E6E73'; ctx.font = '400 28px -apple-system, sans-serif';
    ctx.fillText('长安远程 · ' + (m.day || ''), 48, 132);
    ctx.fillStyle = '#FFFFFF'; ctx.fillRect(48, 170, W - 96, 620);
    ctx.save(); ctx.translate(48, 170);
    drawTrk(ctx, trkS.pts, W - 96, 620, 28);
    ctx.restore();
    var rows = [
      ['日期', m.day || NA],
      ['里程', m.mile != null ? m.mile + ' km' : NA],
      ['百公里油耗', m.fc != null ? m.fc + ' L/100km' : NA],
      ['时长', m.mins != null ? m.mins + ' 分钟' : NA]
    ];
    var y = 872;
    ctx.font = '500 30px -apple-system, sans-serif';
    rows.forEach(function (r) {
      ctx.fillStyle = '#6E6E73'; ctx.textAlign = 'left';
      ctx.fillText(r[0], 48, y);
      ctx.fillStyle = '#1D1D1F'; ctx.textAlign = 'right';
      ctx.fillText(r[1], W - 48, y);
      y += 56;
    });
    ctx.fillStyle = '#8E8E93'; ctx.font = '400 24px -apple-system, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('长安远程 · 免费版', W / 2, H - 40);
  }
  function shareTrk() {
    if (!trkS.pts.length) { toast('暂无轨迹可分享'); return; }
    var m = trkS.meta || {};
    var cv = document.createElement('canvas');
    cv.width = 900; cv.height = 1200;
    shareCard(cv.getContext('2d'), cv.width, cv.height);
    cv.toBlob(function (blob) {
      if (!blob) { toast('图片生成失败'); return; }
      var name = 'track-' + (m.day || todayStr()) + '.png';
      var file = new File([blob], name, { type: 'image/png' });
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: '行驶轨迹' }).catch(function () {});
      } else {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a); a.click();
        TO(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        toast('图片已下载');
      }
    }, 'image/png');
  }

  /* ---------- 空调 ---------- */
  function rA() {
    sT('airStateText', S.airOn ? '空调运行中' : '空调已关闭');
    var btn = $('airToggleBtn');
    if (btn) { tc(btn, S.airOn ? '关闭空调' : '开启空调'); btn.classList.toggle('off', !S.airOn); }
    QA('#fanRow button').forEach(function (b) { b.classList.toggle('on', S.fan > 0 && Number(b.dataset.fan) <= S.fan); });
    QA('#circSeg button').forEach(function (b) { b.classList.toggle('on', b.dataset.circ === S.circ); });
    setSeat($('seatFL'), S.seatHeat.fl);
    setSeat($('seatFR'), S.seatHeat.fr);
    setToggleBtn($('defFront'), S.defFront);
    setToggleBtn($('defRear'), S.defRear);
  }
  function setSeat(el, v) { if (!el) return; el.classList.toggle('on', v > 0); tc(el.querySelector('span'), v === 0 ? '关' : v + ' 档'); }
  function setToggleBtn(el, on) { if (!el) return; el.classList.toggle('on', !!on); tc(el.querySelector('span'), on ? '开' : '关'); }
  async function toggleAir(force) {
    if (!S.carId) { toast(NB); return; }
    var target = force !== undefined ? force : !S.airOn;
    // 2.0.9：通道/温度/PIN 全在 features209.js 的 wrapAir 里处理（默认开放/24℃，
    // 官方通道才问 PIN）；这里只调一次 callChangan 并按轮询回执（_verdict）定状态。
    show($(BO));
    try {
      var res = await cc('air', { carId: S.carId, open: target });
      if (res.cancelled) return;
      if (res.ok) {
        if (res._verdictOk === false) { failToast((target ? '开启空调失败：' : '关闭空调失败：') + (res._verdict || '车端执行失败')); }
        else if (res._uncertain) { toast(UC); }
        else if (res._verdict === 'timeout') { toast('已下发，车端未回执，去操作记录查看'); }
        else {
          S.airOn = target; LW(LS.air, target ? '1' : '0');
          rA(); toast(target ? '空调已开启' : '空调已关闭');
          rS(false);
        }
      } else if (res._uncertain) { toast(UC); }
      else {
        var m = res.message || '空调操作失败';
        // B2：官方报权限类错误时提示切开放（wrapCall 已加过的不再重复加）。
        if (/权限|优享|开通|会员|订购/.test(m) && m.indexOf('切开放') === -1) m += '；这个账号没有官方通道权限，可以切开放试试';
        failToast(m);
      }
    } catch (e) { failToast(e.message || '空调操作失败'); }
    finally { hide($(BO)); }
  }

  /* ---------- 日夜主题：浅色 / 深色 / 跟随系统，真正换主题 ---------- */
  function applyTheme() {
    var pref = LG(LS.theme) || 'auto';
    var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
    var light = pref === 'light' || (pref === 'auto' && mq && mq.matches);
    document.documentElement.classList.toggle('lt', light);
    var mc = QS('meta[name="theme-color"]');
    if (mc) mc.setAttribute('content', light ? '#ffffff' : '#08090d');
    QA('#themeSeg button').forEach(function (b) { b.classList.toggle('on', b.dataset.theme === pref); });
  }
  function watchSystemTheme() {
    if (!window.matchMedia) return;
    var mq = window.matchMedia('(prefers-color-scheme: light)');
    var fn = function () { if ((LG(LS.theme) || 'auto') === 'auto') applyTheme(); };
    if (mq.addEventListener) ae(mq, 'change', fn);
    else if (mq.addListener) mq.addListener(fn);
  }
  function applyWallpaper() {
    var w = LG(LS.wallpaper);
    var el = $('wallpaper');
    if (!el) return;
    if (w) { el.style.backgroundImage = 'url(' + w + ')'; }
    else { el.style.backgroundImage = ''; }
  }

  /* ---------- 换车下拉（顶栏车名） ---------- */
  function renderCarMenu() {
    var m = $('carMenu'); if (!m) return;
    if (!S.cars.length) { m.innerHTML = '<button type="button" disabled>未绑定车辆</button>'; return; }
    m.innerHTML = '';
    S.cars.forEach(function (c) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = ST(c.carId) === ST(S.carId) ? 'on' : '';
      var plate = c.plateNo || c.plate || c.plateNumber || NA;
      b.innerHTML = '<span></span><small>' + esc(plate) + '</small>';
      tc(b.querySelector('span'), carNameOf(c));
      ae(b, 'click', function () {
        S.carId = c.carId; hide(m); renderCarMenu(); renderMine();
        sT('carName', carNameOf(c)); applyCarModel(); rS(true); toast('已切换到' + carNameOf(c));
      });
      m.appendChild(b);
    });
  }
  function toggleCarMenu() {
    var m = $('carMenu'); if (!m) return;
    if (m.classList.contains(HD)) { renderCarMenu(); show(m); }
    else hide(m);
  }

  /* ---------- 滑动启动车辆：双向滑块。熄火时滑到右端 → 启动；启动后钮停右端，再滑回左端 → 熄火；滑不到位/切页回弹 ---------- */
  function initSlide() {
    var track = $('slideTrack'), knob = $('slideKnob'), fill = $('slideFill');
    if (!track || !knob) return;
    var dragging = false, startX = 0, startDx = 0, dx = 0, max = 0;
    function rest() { return S.engOn ? max : 0; }
    function setPos(x) {
      knob.style.transform = 'translateX(' + x + 'px)';
      if (fill) fill.style.width = (52 + x) + 'px';
    }
    function springBack() {
      dragging = false; slideDrag = false; dx = 0;
      knob.style.transition = 'transform .42s cubic-bezier(.22,1,.36,1)';
      if (fill) fill.style.transition = 'width .42s cubic-bezier(.22,1,.36,1)';
      setPos(rest());
      TO(function () { knob.style.transition = ''; if (fill) fill.style.transition = ''; }, 450);
    }
    ae(knob, 'pointerdown', function (e) {
      if (!S.carId) { toast(NB); return; }
      dragging = true; slideDrag = true; startX = e.clientX;
      max = M.max(0, track.clientWidth - knob.clientWidth);
      startDx = S.engOn ? max : 0; dx = startDx;
      try { knob.setPointerCapture(e.pointerId); } catch (err) {}
      knob.style.transition = ''; if (fill) fill.style.transition = '';
      e.preventDefault();
    });
    ae(knob, 'pointermove', function (e) {
      if (!dragging) return;
      dx = M.max(0, M.min(max, startDx + (e.clientX - startX)));
      setPos(dx);
    });
    ae(knob, 'pointerup', function () {
      if (!dragging) return;
      var sync = function () { slideDrag = false; setSlidePos(S.engOn ? 1 : 0, true); };
      if (!S.engOn && dx >= max * .8) {
        dragging = false; slideDrag = false;
        setSlidePos(1, true);
        runControl('OpenEngine', '启动', null, sync);
      } else if (S.engOn && dx <= max * .2) {
        dragging = false; slideDrag = false;
        setSlidePos(0, true);
        runControl('CloseEngine', '熄火', null, sync);
      } else springBack();
    });
    ae(knob, 'pointercancel', function () { if (dragging) springBack(); });
    ae(document, 'visibilitychange', function () { if (document.hidden && dragging) springBack(); });
    ae(window, 'blur', function () { if (dragging) springBack(); });
  }

  /* ---------- 下拉刷新：到顶下拉拉出油量环，松手刷新；下拉时车模放大，松手回弹 ---------- */
  var pZ = 0;
  function applyStageFx() {
    var stage = $('stage'); if (!stage) return;
    var y = window.scrollY || 0;
    var ty = M.min(36, y * .16);
    var sc = (1 + pZ) * (1 - .06 * M.min(1, y / 220));
    stage.style.transform = 'translateY(' + ty + 'px) scale(' + sc + ')';
  }
  /* ---------- 下拉刷新：弹性版，逻辑在 features209.js pullFx ---------- */
  function initPull() { var f = HK('pullFx'); if (f) f(); }

  /* ---------- 滚动动效：收伞式吸顶标题，逻辑在 features209.js scrollFx ---------- */
  function initScrollFx() { var f = HK('scrollFx'); if (f) f(); }

  /* ---------- 滚动渐显：内容进屏幕时上移淡入、模糊变清晰，80ms 错开 ---------- */
  function initReveal() {
    var els = QA('.rv');
    if (!('IntersectionObserver' in window)) {
      els.forEach(function (el) { el.classList.add('in'); });
      return;
    }
    var obs = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        var el = en.target;
        el.classList.add('in');
        obs.unobserve(el);
        if (el.classList.contains('nb-mini') && !S.grown && S.miniVals) {
          S.grown = true;
          rollNum($('sOil'), S.miniVals.oil, 0);
          rollNum($('sTemp'), S.miniVals.temp, 0);
        }
      });
    }, { threshold: .15 });
    els.forEach(function (el, i) {
      el.style.transitionDelay = ((i % 6) * 80) + 'ms';
      obs.observe(el);
    });
  }

  /* ---------- 触点涟漪：点按卡片/按钮时从触点扩散一圈水波纹 ---------- */
  function initRipple() {
    ae(document, 'pointerdown', function (e) {
      var t = e.target.closest('.nb-act, .nb-loc, .nb-trip, .ctl-sq, .mini-btn, .cf-btn, .trip-item');
      if (!t) return;
      var r = t.getBoundingClientRect();
      var d = M.max(r.width, r.height) * 2.2;
      var s = document.createElement('span');
      s.className = 'rip';
      s.style.width = s.style.height = d + 'px';
      s.style.left = (e.clientX - r.left - d / 2) + 'px';
      s.style.top = (e.clientY - r.top - d / 2) + 'px';
      t.appendChild(s);
      TO(function () { if (s.parentNode) s.parentNode.removeChild(s); }, 600);
    });
  }

  /* ---------- 控车方形卡片：数据驱动生成（省包体），图标为线性 SVG 路径 ---------- */
  var CTL = [
    ['车锁', [[LD, '锁车', '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'], [UD, '解锁', '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.7-1.3"/>']]],
    ['车窗', [['OpenWindow', '打开车窗', '<rect x="5" y="4" width="14" height="16" rx="2"/><path d="M12 16v-6M9 13l3-3 3 3"/>'], ['CloseWindow', '关闭车窗', '<rect x="5" y="4" width="14" height="16" rx="2"/><path d="M12 9v6M9 12l3 3 3-3"/>'], ['WindowSlit', '车窗留缝', '<rect x="5" y="4" width="14" height="16" rx="2"/><path d="M5 10h14"/><path d="M9 7h6"/>']]],
    ['天窗', [['OpenDormer', '打开天窗', '<rect x="3" y="7" width="18" height="10" rx="3"/><path d="M3 12h9"/>'], ['CloseDormer', '关闭天窗', '<rect x="3" y="7" width="18" height="10" rx="3"/><path d="M7 12h10"/>'], ['SkyWindowLiftUp', '天窗翘起', '<rect x="3" y="9" width="18" height="8" rx="3"/><path d="M8 9l8-4"/>']]],
    ['发动机', [['OpenEngine', '远程启动', '<path d="M12 3v8"/><path d="M6.3 6.5a8 8 0 1 0 11.4 0"/>'], ['CloseEngine', '熄火', '<path d="M12 3v8"/><path d="M6.3 6.5a8 8 0 1 0 11.4 0"/><path d="M4 4l16 16"/>']]],
    ['寻车', [['RemoteSearchCar', '寻车', '<circle cx="11" cy="11" r="6"/><path d="M15.5 15.5L21 21"/><path d="M8 11h6M11 8v6"/>']]],
    ['灯光', [['FlashLight', '闪灯', '<path d="M13 2L4.5 13.5H11L9.5 22 19 10h-6.5L13 2z"/>']]]
  ];
  function buildCtlCards() {
    var sec = QS('[data-pane="control"]');
    if (!sec || sec.querySelector('.ctl-card')) return;
    CTL.forEach(function (g) {
      var card = document.createElement('div');
      card.className = 'ctl-card rv'; card.dataset.cat = g[0];
      var hd = document.createElement('div'); hd.className = 'ctl-hd'; tc(hd, g[0]);
      card.appendChild(hd);
      var grid = document.createElement('div'); grid.className = 'ctl-grid';
      g[1].forEach(function (c) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'ctl-sq'; b.dataset.cmd = c[0]; b.dataset.label = c[1]; b.tabIndex = 0;
        b.innerHTML = '<span class="ctl-sq-ico"><svg viewBox="0 0 24 24">' + c[2] + '</svg></span><b>' + c[1] + '</b><span id="cs-' + c[0] + '">' + (c[0] === 'RemoteSearchCar' || c[0] === 'FlashLight' ? '待执行' : NA) + '</span>';
        grid.appendChild(b);
      });
      card.appendChild(grid);
      if (g[0] === '灯光') {
        var note = document.createElement('div'); note.className = 'ctl-note';
        tc(note, '近光灯映射为闪灯执行；远光灯、双闪没有远程指令，只可在车内操作。');
        card.appendChild(note);
      }
      sec.appendChild(card);
    });
  }

  /* ---------- 回前台刷新：切后台超 5 分钟回来静默刷车况+定位；PIN/确认弹层打开时不刷 ---------- */
  var hidAt=0;
  async function backFg(){if(hidAt&&DN()-hidAt>3e5){hidAt=0;if(S.token&&S.carId&&!QS('.modal:not(.hidden)')){var fv=await freshVault();if(fv==='dead'){if(window.CATV)window.CATV.disable();fv=false;await ensureFresh(true);}else if(!fv)await ensureFresh();rS(false);loadLocation(false);}}}
  ae(document, 'visibilitychange',function(){if(document.hidden)hidAt=DN();else backFg()});
  ae(window, 'pageshow',backFg);
  /* ---------- 绑定 ---------- */
  function bind() {
    buildCtlCards();
    ae($('sendCodeBtn'), 'click', sendCode);
    ae($('loginForm'), 'submit', function (e) { e.preventDefault(); doLogin(); });
    QA('#tabbar button').forEach(function (b) {
      ae(b, 'click', function () { sP(b.dataset.tab); });
    });
    // 九号布局首页
    var lb2 = $('logoutBtn2'); if (lb2) ae(lb2, 'click', logout);
    ae($('fuelNumBtn'), 'click', function () {
      S.fuelMode = S.fuelMode === 'pct' ? 'liter' : 'pct';
      if (S.statusData) renderStatus(S.statusData);
    });
    ae($('statOil'), 'click', function () {
      LW(OMK, oilMode() === 'trip' ? 'avg' : 'trip');
      renderOil(true);
    });
    ae($('refreshBtn'), 'click', function () { var b = $('refreshBtn'); b.disabled = true; rS(true); loadLocation(false); loadTrips(); TO(function () { b.disabled = false; }, 1500); });
    // 启动页：右上跳过、点任意处跳过、点广告只跳链接
    var sk = $('splashSkip'); if (sk) ae(sk, 'click', function (e) { e.stopPropagation(); spEnd(); });
    var sp = $('splash');
    if (sp) ae(sp, 'click', function (e) { if (e.target && e.target.id === 'splashAdImg') return; spEnd(); });
    var sa = $('splashAdImg');
    if (sa) ae(sa, 'click', function (e) { e.stopPropagation(); if (spLink) window.open(spLink, '_blank'); });
    var eb = $('editHomeBtn'); if (eb) ae(eb, 'click', function () { setHomeEditing(!HE); });
    var sr = $('settingsRow'); if (sr) ae(sr, 'click', function () { sP('settings'); });
    var sb = $('settingsBackBtn'); if (sb) ae(sb, 'click', function () { sP('mine'); });
    var s3 = $('show3dBtn'); if (s3) ae(s3, 'click', function () { setShow3d(!show3dEnabled()); });
    var rl = $('resetLayoutBtn');
    if (rl) ae(rl, 'click', function () {
      try { LR(LS.layout); } catch (e) {}
      HL = loadHomeLayout(); applyHomeLayout(); toast('已恢复首页默认布局');
    });
    ae($('carNameBtn'), 'click', function (e) { e.stopPropagation(); toggleCarMenu(); });
    ae(document, 'click', function (e) {
      var m = $('carMenu');
      if (m && !m.classList.contains(HD) && !e.target.closest('#carMenu') && !e.target.closest('#carNameBtn')) hide(m);
    });
    // 首页大卡片：解锁 / 锁车点按执行；车窗留缝 / 天窗点按执行；空调页面跳空调页
    ae($('unlockBtn'), 'click', function () { runControl(UD, '解锁', $('unlockBtn')); });
    ae($('lockBtn'), 'click', function () { runControl(LD, '锁车', $('lockBtn')); });
    ae($('slitBtn'), 'click', function () { runControl('WindowSlit', '车窗留缝', $('slitBtn')); });
    ae($('sunroofBtn'), 'click', function () { runControl('OpenDormer', '打开天窗', $('sunroofBtn')); });
    ae($('airPageBtn'), 'click', function () { sP('air'); });
    initSlide(); initPull(); initScrollFx(); initReveal(); initRipple();
    ae($('thanksRow'), 'click', openThanks);
    ae($('thanksClose'), 'click', function () { hide($(TM)); });
    ae($('msgsRow'), 'click', function () { renderMsgs(); sP('msgs'); });
    ae($('msgBackBtn'), 'click', function () { sP('mine'); });
    ae($('msgList'), 'click', function (e) {
      var r = e.target.closest('.set-row'); if (!r) return;
      var a = S.letters[+r.dataset.i]; if (!a) return;
      sT('thanksTitle', a.title || '消息'); sT('thanksText', a.content || ''); modalBtns('', '关闭'); show($(TM));
    });
    ae($('qqRow'), 'click', function () { if (S.qq && S.qq.join_url) window.open(S.qq.join_url, '_blank'); });
    ae($('updateLater'), 'click', function () { hide($('updateModal')); });
    ae($('updateOk'), 'click', function () { hide($('updateModal')); });
    ae($('locRefreshBtn'), 'click', function () { loadLocation(true); });
    // 控车页：点整张方形卡片即执行（不是选择开关），回车/空格同样触发
    QA('.ctl-sq[data-cmd]').forEach(function (sq) {
      var go = function () { runControl(sq.dataset.cmd, sq.dataset.label || sq.dataset.cmd, sq); };
      ae(sq, 'click', go);
      ae(sq, 'keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
    QA('[data-goto]').forEach(function (c) {
      ae(c, 'click', function () { sP(c.dataset.goto); });
    });
    // 空调
    ae($('airToggleBtn'), 'click', function () { toggleAir(); });
    QA('#fanRow button').forEach(function (b) {
      ae(b, 'click', function () { S.fan = Number(b.dataset.fan); rA(); });
    });
    QA('#circSeg button').forEach(function (b) {
      ae(b, 'click', function () { S.circ = b.dataset.circ; rA(); });
    });
    [['seatFL', 'fl'], ['seatFR', 'fr']].forEach(function (pair) {
      var el = $(pair[0]);
      ae(el, 'click', function () {
        S.seatHeat[pair[1]] = (S.seatHeat[pair[1]] + 1) % 4; rA();
      });
    });
    ae($('defFront'), 'click', function () { S.defFront = !S.defFront; rA(); });
    ae($('defRear'), 'click', function () { S.defRear = !S.defRear; rA(); });
    // 行程日期
    var td = $(TD); td.value = todayStr();
    ae(td, 'change', loadTrips);
    ae($('tripPrev'), 'click', function () { shiftDate(-1); });
    ae($('tripNext'), 'click', function () { shiftDate(1); });
    // 轨迹页
    ae($('trackBackBtn'), 'click', function () { sP('trips'); });
    ae($('trackShareBtn'), 'click', shareTrk);
    // 主题与壁纸
    QA('#themeSeg button').forEach(function (b) {
      ae(b, 'click', function () { LW(LS.theme, b.dataset.theme); applyTheme(); });
    });
    ae($('wallpaperBtn'), 'click', function () { $('wallpaperInput').click(); });
    ae($('wallpaperInput'), 'change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try { LW(LS.wallpaper, rd.result); } catch (err) { toast('图片太大，存不下'); return; }
        applyWallpaper(); toast('背景已更换');
      };
      rd.readAsDataURL(f);
    });
    ae($('wallpaperResetBtn'), 'click', function () { LR(LS.wallpaper); applyWallpaper(); toast('已恢复默认背景'); });
    // 卡密验证页
    var gb = $('gateBtn'); if (gb) ae(gb, 'click', gateVerify);
    var gi = $('gateInput');
    if (gi) ae(gi, 'keydown', function (e) { if (e.key === 'Enter') gateVerify(); });
    // 捐赠
    QA('#donateAmts button').forEach(function (b) {
      ae(b, 'click', function () {
        QA('#donateAmts button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        donateAmt = b.dataset.amt;
        var custom = $('donateCustom');
        if (custom) custom.classList.toggle(HD, donateAmt !== 'custom');
      });
    });
    var db = $('donateBtn');
    if (db) ae(db, 'click', function () {
      var amt = donateAmt;
      if (amt === 'custom') {
        var v = parseFloat(($('donateAmtInput').value || '').trim());
        if (!v || v <= 0) { toast('请输入捐赠金额'); return; }
        amt = ST(M.round(v * 100) / 100);
      }
      sT('donateModalAmt', '捐赠 ' + amt + ' 元');
      renderDonateQr();
      show($('donateModal'));
    });
    QA('#paySeg button').forEach(function (b) {
      ae(b, 'click', function () {
        QA('#paySeg button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        renderDonateQr();
      });
    });
    var dc = $('donateClose'); if (dc) ae(dc, 'click', function () { hide($('donateModal')); });
  }
  /* ---------- 捐赠收款码：从云变量读地址；变量没填显示“收款码未设置” ---------- */
  var donateAmt = '6';
  function renderDonateQr() {
    var pay = QS('#paySeg button.on');
    var method = pay ? pay.dataset.pay : 'wechat';
    var url = method === 'alipay' ? S.donateQr.alipay : S.donateQr.wechat;
    var img = $('donateQrImg'), empty = $('donateQrEmpty');
    if (url) {
      if (img) { img.src = url; show(img); }
      if (empty) hide(empty);
    } else {
      if (img) hide(img);
      if (empty) { tc(empty, '收款码未设置'); show(empty); }
    }
  }
  function shiftDate(delta) {
    var d = new Date(($(TD).value || todayStr()) + 'T12:00:00');
    d.setDate(d.getDate() + delta);
    $(TD).value = d.getFullYear() + '-' + ST(d.getMonth() + 1).padStart(2, '0') + '-' + ST(d.getDate()).padStart(2, '0');
    loadTrips();
  }

  /* ---------- 启动屏：复用 busy 遮罩（全屏+旋转圆环），登录页默认隐藏，只在 JS 判定后出现 ---------- */
  var splash = 1;
  function endSplash() { if (!splash) return; splash = 0; hide($(BO)); }
  function splashFail() {
    if (!splash) return;
    var b = $(BO); show(b); tc(b, '重试'); b.onclick = function () { location.reload(); };
  }
  /* ---------- 启动页：logo 缩放淡入、标题淡入；倒计时跳过、点任意处跳过；底部广告位 ----------
     时长与开关走管理后台 /admin/api/splash（默认开、3 秒）；拉取失败用默认，不阻塞启动。
     倒计时在拉取到配置（或 600ms 超时）后开始；点广告只跳链接，不跳过启动页。 */
  var spT = null, spLeft = 0, spDone = false, spLink = '';
  function spEnd() {
    if (spDone) return; spDone = true;
    if (spT) { clearInterval(spT); spT = null; }
    var s = $('splash'); if (s) hide(s);
  }
  function spStart(total) {
    if (spDone) return;
    var s = $('splash'); if (!s) { spDone = true; return; }
    show(s);
    spLeft = total;
    var b = $('splashSkip');
    if (b) tc(b, '跳过 ' + spLeft + ' s');
    if (spT) clearInterval(spT);
    spT = setInterval(function () {
      spLeft--;
      if (spLeft <= 0) { spEnd(); return; }
      if (b) tc(b, '跳过 ' + spLeft + ' s');
    }, 1000);
  }
  function spSaved() {
    try { var c = JSON.parse(LG('changan_splash_cfg') || 'null'); if (c && typeof c === OB) return c; } catch (e) {}
    return null;
  }
  function spSave(cfg) { try { LW('changan_splash_cfg', JS(cfg)); } catch (e) {} }
  function spShowAd(ad) {
    if (!ad || !ad.image) return;
    var box = $('splashAd'), img = $('splashAdImg');
    if (box && img) {
      img.src = ad.image; spLink = ad.link || '';
      img.onerror = function () { hide(box); };
      show(box);
    }
  }
  async function spBoot() {
    var saved = spSaved();
    if (saved && saved.enabled === false) { spEnd(); return; }
    var total = (saved && saved.duration | 0) || 3;
    if (total < 1) total = 1; if (total > 10) total = 10;
    spShowAd(saved && saved.ad);
    spStart(total);
    try {
      var cfg = await fnAdmin('splash');
      if (!cfg || typeof cfg !== OB) return;
      var nd = (cfg.duration | 0) || 3;
      if (nd < 1) nd = 1; if (nd > 10) nd = 10;
      var nad = cfg.ad || null;
      var od = saved ? (saved.duration | 0) : 0, oa = saved ? JS(saved.ad || null) : '';
      if (cfg.enabled === false || nd !== od || JS(nad) !== oa) {
        spSave({ enabled: cfg.enabled !== false, duration: nd, ad: nad });
      }
    } catch (e) {}
  }
  // 2.0.9 桥：features209.js 经此调 App 内部（state / 调接口 / 切页 / 车型识别 / 刷新车况 / 空调开关）。
  try { if (window.__caUpdateReady) window.__caUpdateReady(); } catch (e) {} // 热更新健康握手：app.js 跑到这里算新版启动成功
  window.CA = { st: S, call: cc, vp: function () { return !!verifyPromise; }, pane: sP, key: carModelKeyOf, rf: rS, rs: renderStatus, ta: toggleAir, ap: askPinP, v: VERSION, _testMarkOpRpm: markOpRpm };
  /* ---------- 启动 ---------- */
  function enterCachedApp() {
    if (!splash) return;
    syncS();
    if (!S.token) { setLoggedIn(false); endSplash(); return; }
    if (carsFailKind === 'other') return;
    restoreCachedCars();
    setLoggedIn(true);
    renderMine();
    applyCarModel();
    sT('carName', carNameOf(cC()));
    endSplash();
  }
  async function bootFresh(carsP) {
    try {
      var fv = await freshVault();
      var renewed = fv === true;
      if (fv === 'dead') {
        if (window.CATV) window.CATV.disable();
        renewed = await ensureFresh(true);
      } else if (!fv) {
        renewed = await ensureFresh();
      }
      if (!renewed || !S.token) return;
      var ok = await carsP;
      if (!ok && carsFailKind === 'auth' && S.token) loadCars();
    } catch (e) {}
  }
  async function init() {
    bind();
    spBoot();
    applyHomeLayout();
    applyShow3d();
    applyTheme();
    watchSystemTheme();
    applyWallpaper();
    rA();
    fnInit();
    // 启动硬上限：无论保活、车辆还是配置请求多慢，7 秒必撤加载遮罩。
    // 已登录先用缓存车辆进界面，loadCars 在后台继续并刷新真实数据。
    TO(enterCachedApp, 7e3);
    await restorePrefs();
    if (S.token) {
      restoreCachedCars();
      var carsP = loadCars();
      bootFresh(carsP);
      if (window.CATV) window.CATV.maybePrompt();
    } else { setLoggedIn(false); endSplash(); }
  }
  if (document.readyState === 'loading') ae(document, 'DOMContentLoaded', init);
  else init();
})();
