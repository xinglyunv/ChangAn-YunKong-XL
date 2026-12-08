/* 长安远程 2.0.9 功能模块 —— A/B/C/布局四批共 20 项。
   外链文件：部署时 deploy.py 把 index.html 里的相对引用改写成
   https://wwd.yxmama.com/features209.js（与 viewer3d.js 同一模式），
   不占 131072 字节的部署包体；原生 IPA 经 cap sync 读本地文件。
   依赖 app.js 暴露的 window.CA 桥（state/callChangan/showPane/车型识别/
   刷新车况/渲染车况/空调开关）；app.js 不存在时静默退出，App 保持旧行为。
   注意：部署用的 JS 压缩是朴素行处理（见 deploy.py _min_js），本文件
   不用模板字符串、不在字符串里放 /* 或 //，正则里不用 //，避免被截断。 */
(function () {
  'use strict';
  var CA = window.CA;
  if (!CA || !CA.st) return;
  var L = localStorage;

  function $(id) { return document.getElementById(id); }
  function $$(s) { return document.querySelectorAll(s); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function LSget(k) { try { return L.getItem(k); } catch (e) { return null; } }
  function LSset(k, v) { try { L.setItem(k, v); } catch (e) {} }
  function setText(id, v) { var el = $(id); if (el) el.textContent = v; }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  var toastTimer = null;
  function toast(msg) {
    var t = $('toast'); if (!t) return;
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }
  function safe(fn) { try { fn(); } catch (e) {} }
  function flatten(obj, out, prefix) {
    out = out || {}; prefix = prefix || '';
    if (!obj || typeof obj !== 'object') return out;
    Object.keys(obj).forEach(function (k) {
      var v = obj[k], key = (prefix + k).toLowerCase();
      if (v && typeof v === 'object' && !Array.isArray(v)) { flatten(v, out, k + '.'); out[key] = v; }
      else out[key] = v;
    });
    return out;
  }
  function getField(flat, names) {
    var keys = Object.keys(flat);
    for (var i = 0; i < names.length; i++) {
      var n = names[i];
      for (var j = 0; j < keys.length; j++) {
        if (keys[j] === n || keys[j].slice(-(n.length + 1)) === '.' + n) return flat[keys[j]];
      }
    }
    return undefined;
  }
  function numVal(v) {
    if (v === undefined || v === null || v === '') return NaN;
    var n = parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
    return isNaN(n) ? NaN : n;
  }
  function isNative() {
    try { return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()); }
    catch (e) { return false; }
  }

  /* ---------- 注入样式：2.0.9 新增组件全部走这里，不动 styles.css ---------- */
  function buildCss() {
    var css = [
      '.data-chip{font-size:11px;color:var(--t2);padding:5px 10px;border-radius:100px;background:var(--cd);border:1px solid var(--cb);cursor:pointer;white-space:nowrap;max-width:112px;overflow:hidden;text-overflow:ellipsis;flex:none}',
      '.nb-range{cursor:pointer}',
      '.nb-quick{margin-top:10px;background:var(--cd);border:1px solid var(--cb);border-radius:28px;padding:18px 16px 16px;position:relative;backdrop-filter:blur(16px) saturate(1.3);-webkit-backdrop-filter:blur(16px) saturate(1.3);box-shadow:inset 0 1px 0 rgba(255,255,255,.14),0 6px 22px rgba(0,0,0,.2)}',
      '.nb-q-temp{font-size:17px;font-weight:700}',
      '.nb-q-btns{display:flex;justify-content:space-evenly;margin-top:18px}',
      '.nb-q-pow{width:76px;height:76px;border-radius:50%;background:var(--cd);border:1px solid var(--cb);color:var(--tx);display:grid;place-items:center;cursor:pointer}',
      '.nb-q-pow svg{width:34px;height:34px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}',
      '.nb-q-pow.on{background:rgba(36,86,230,.22);border-color:rgba(36,86,230,.5)}',
      '.nb-q-bar{display:flex;align-items:center;justify-content:space-between;margin-top:18px;background:var(--cd);border:1px solid var(--cb);border-radius:999px;padding:4px 8px}',
      '.nb-q-bar button{width:44px;height:44px;border-radius:50%;background:none;border:0;color:var(--tx);font-size:26px;cursor:pointer}',
      '.nb-q-set{font-size:26px;font-weight:700;font-variant-numeric:tabular-nums}',
      '.nb-oprec{grid-column:1/-1;position:relative;overflow:hidden;border-radius:24px;padding:12px;min-height:64px;cursor:pointer;background:var(--cd);border:1px solid var(--cb);box-shadow:inset 0 1px 0 rgba(255,255,255,.09),0 3px 12px rgba(0,0,0,.14)}',
      '.nb-oprec-hd{display:flex;align-items:center;justify-content:space-between;font-size:12.5px;color:var(--t2)}',
      '.nb-oprec-latest{font-size:13px;font-weight:600;margin-top:6px}',
      '.nb-pano{margin-top:10px;background:var(--cd);border:1px solid var(--cb);border-radius:24px;padding:12px;box-shadow:inset 0 1px 0 rgba(255,255,255,.09),0 3px 12px rgba(0,0,0,.14)}',
      '.nb-pano-hd{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:13px;font-weight:600;cursor:pointer}',
      '.nb-pano-time{font-size:11px;color:var(--t3);font-weight:400}',
      '.nb-pano-strip{display:flex;gap:8px;margin-top:10px;overflow-x:auto}',
      '.nb-pano-strip img{width:76px;height:76px;object-fit:cover;border-radius:12px;flex:none;background:var(--cd)}',
      '.nb-pano-empty{font-size:12px;color:var(--t3);padding:8px 2px}',
      '.loc-map{position:relative;height:180px;border-radius:16px;overflow:hidden;margin-top:16px;background:var(--cd);border:1px solid var(--cb)}',
      '.loc-map img.loc-tile{position:absolute;width:256px;height:256px}',
      '.loc-map-fb{display:grid;place-items:center;height:100%;font-size:12px;color:var(--t3);padding:0 16px;text-align:center}',
      '.pano-bar{display:flex;justify-content:space-between;align-items:center;margin-top:12px}',
      '.pano-time{font-size:12px;color:var(--t3)}',
      '.pano-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:10px}',
      '.pano-cell{position:relative;border-radius:12px;overflow:hidden;aspect-ratio:1;background:var(--cd);cursor:pointer}',
      '.pano-cell img{width:100%;height:100%;object-fit:cover;display:block}',
      '.pano-cell span{position:absolute;left:0;right:0;bottom:0;font-size:10px;color:#fff;background:rgba(0,0,0,.45);padding:3px 6px}',
      '.pano-empty{grid-column:1/-1;font-size:12px;color:var(--t3);padding:18px 4px;text-align:center}',
      '.pano-lb{position:fixed;inset:0;z-index:110;background:rgba(0,0,0,.92);display:flex;align-items:center;justify-content:center}',
      '.pano-lb img{max-width:100%;max-height:100%;object-fit:contain}',
      '.air-step{display:flex;align-items:center;justify-content:center;gap:16px;margin-top:14px}',
      '.air-step button{width:44px;height:44px;border-radius:50%;background:var(--cd);border:1px solid var(--cb);color:var(--tx);font-size:22px;cursor:pointer}',
      '.air-step span{font-size:30px;font-weight:700;font-variant-numeric:tabular-nums}',
      '.air-step small{font-size:14px;color:var(--t3)}',
      '.ac-hint{display:none;margin-top:12px;font-size:12px;color:var(--t2);line-height:1.7;background:var(--cd);border:1px solid var(--cb);border-radius:14px;padding:10px 12px}',
      '.ac-hint.show{display:block}',
      '.ac-hint .dim{color:var(--a2);cursor:pointer}',
      '.set-row.col{flex-direction:column;align-items:stretch}',
      '.set-row.col .seg{margin-top:10px}',
      '.set-input{flex:1;background:none;border:0;outline:0;color:var(--tx);font-size:14px;min-width:0;font-family:inherit}',
      '.set-input::placeholder{color:var(--t3)}',
      '.tank-ed{margin:0 0 8px;background:var(--cd);border:1px solid var(--cb);border-radius:15px;padding:12px}',
      '.tank-btns{display:flex;gap:8px;margin-top:10px}',
      '.model-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:12px}',
      '.model-cell{background:var(--cd);border:1px solid var(--cb);border-radius:14px;padding:12px 6px;text-align:center;cursor:pointer}',
      '.model-cell.on{border-color:rgba(36,86,230,.55);background:rgba(36,86,230,.16)}',
      '.model-cell .mc{font-size:14px;font-weight:700}',
      '.model-cell .mt{font-size:11px;color:var(--t3);margin-top:4px}',
      '.ck-label{font-size:12px;color:var(--t2);margin:14px 2px 8px}',
      '.ck-sec{font-size:12px;font-weight:700;color:var(--t2);margin:16px 2px 8px}',
      '.check-item{display:flex;align-items:center;gap:10px;background:var(--cd);border:1px solid var(--cb);border-radius:14px;padding:10px 12px;margin-bottom:8px}',
      '.check-item.best{border-color:rgba(52,208,122,.55)}',
      '.ci-name{flex:1;min-width:0}',
      '.ci-name b{display:block;font-size:13px}',
      '.ci-name span{display:block;font-size:11px;color:var(--t3);margin-top:2px}',
      '.ci-val{font-size:13px;text-align:right;white-space:nowrap}',
      '.ci-val small{font-size:11px;color:var(--t3)}',
      '.ci-use{flex:none;font-size:12px;color:var(--a2);background:none;border:1px solid var(--cb);border-radius:100px;padding:6px 12px;cursor:pointer}',
      '.check-empty{font-size:12px;color:var(--t2);line-height:1.7;padding:6px 2px}',
      '.raw-item{display:flex;justify-content:space-between;gap:10px;background:var(--cd);border:1px solid var(--cb);border-radius:12px;padding:9px 12px;margin-bottom:6px;font-size:12px}',
      '.raw-item span{color:var(--t3);word-break:break-all}',
      '.raw-item b{font-weight:600;text-align:right;word-break:break-all}',
      '#oprecFilter{flex-wrap:wrap}',
      '#oprecFilter button{flex:1 1 22%}',
      '.oprec-bar{display:flex;justify-content:flex-end;margin-top:12px}',
      '.dash-bar{display:flex;justify-content:space-between;align-items:center;margin-top:12px}',
      '.dash-status{font-size:12px;color:var(--t2)}',
      '.dash-status.err{color:var(--bad)}',
      '.dash-item{display:flex;align-items:center;gap:10px;background:var(--cd);border:1px solid var(--cb);border-radius:14px;padding:10px 12px;margin-bottom:8px}',
      '.dash-thumb{width:56px;height:42px;border-radius:8px;object-fit:cover;background:var(--cd);flex:none}',
      '.dash-info{flex:1;min-width:0}',
      '.dash-info b{display:block;font-size:12.5px;word-break:break-all}',
      '.dash-info span{font-size:11px;color:var(--t3)}',
      '.dash-more{margin-top:4px;display:none}',
      '.dash-more.show{display:block}'
    ];
    var st = document.createElement('style');
    st.textContent = css.join('\n');
    document.head.appendChild(st);
  }

  /* ---------- 数据层：C1 来源三选一 + 油箱容量（照抄岁岁长安公式） ---------- */
  function tankL() { var t = parseFloat(LSget('changan_tank_l') || '50'); return (t >= 20 && t <= 150) ? t : 50; }
  function dataSource(kind) { var v = LSget(kind === 'fuel' ? 'changan_fuel_source' : 'changan_range_source'); return (v === 'local' || v === 'liter') ? v : 'server'; }
  function srcName(key) { return key === 'local' ? '本地计算' : (key === 'liter' ? '车端升数' : '服务器'); }
  function normData(flat) {
    var fuelServer = numVal(getField(flat, ['remainingfuel']));
    var fuelLiter = numVal(getField(flat, ['fuelleftover']));
    var tank = tankL();
    return {
      fuelServer: fuelServer,
      fuelLiter: fuelLiter,
      fuelLocal: isNaN(fuelLiter) ? NaN : fuelLiter / tank * 100,
      rangeServer: numVal(getField(flat, ['remainedoilmile'])),
      per: numVal(getField(flat, ['fuelconsumption100km'])),
      tripMile: numVal(getField(flat, ['ignitecumulativemileage'])),
      tempIn: numVal(getField(flat, ['vehicletemperature'])),
      tempOut: numVal(getField(flat, ['environmentaltemp'])),
      time: getField(flat, ['updatetime', 'datatime', 'collecttime', 'timestamp', 'gpstime', 'time'])
    };
  }
  function carLiter(d) { return isNaN(d.fuelLiter) ? null : d.fuelLiter; }
  function pickFuel(d) {
    var s = dataSource('fuel');
    if (s === 'local') return d.fuelLocal;
    if (s === 'liter') {
      if (isNaN(d.fuelLiter)) return d.fuelServer;
      return Math.min(100, d.fuelLiter / tankL() * 100);
    }
    return d.fuelServer;
  }
  function localRangeFrom(liters, per) {
    if (liters === null || isNaN(liters) || liters <= 0) return null;
    if (isNaN(per) || per <= 0 || Math.abs(per - 25.5) < 0.05) return null;
    return liters / per * 100;
  }
  function pickRange(d) {
    var s = dataSource('range');
    var r = null;
    if (s === 'local') r = localRangeFrom(pickFuel(d) / 100 * tankL(), d.per);
    else if (s === 'liter') { var li = carLiter(d); if (li === null) li = pickFuel(d) / 100 * tankL(); r = localRangeFrom(li, d.per); }
    if (r === null) r = isNaN(d.rangeServer) ? null : d.rangeServer;
    return r;
  }
  function fuelRows(d) {
    var tank = tankL();
    return [
      { key: 'server', name: '服务器', pct: isNaN(d.fuelServer) ? null : d.fuelServer, liter: isNaN(d.fuelServer) ? null : d.fuelServer / 100 * tank },
      { key: 'local', name: '本地计算', pct: isNaN(d.fuelLocal) ? null : d.fuelLocal, liter: carLiter(d) },
      { key: 'liter', name: '车端升数', pct: isNaN(d.fuelLiter) ? null : Math.min(100, d.fuelLiter / tank * 100), liter: carLiter(d) }
    ];
  }
  function rangeRows(d) {
    var tank = tankL();
    var li = carLiter(d); if (li === null) li = pickFuel(d) / 100 * tank;
    return [
      { key: 'server', name: '服务器', val: isNaN(d.rangeServer) ? null : d.rangeServer },
      { key: 'local', name: '按油耗估算', val: localRangeFrom(pickFuel(d) / 100 * tank, d.per) },
      { key: 'liter', name: '按车端升数估算', val: localRangeFrom(li, d.per) }
    ];
  }
  function setDataSource(kind, key) {
    LSset(kind === 'fuel' ? 'changan_fuel_source' : 'changan_range_source', key);
    if (kind === 'fuel' && key === 'liter') CA.st.fuelMode = 'liter';
    if (CA.st.statusData) CA.rs(CA.st.statusData);
    paintSrcSegs();
  }
  function fuelSrc(flat) {
    var d = normData(flat);
    var pct = pickFuel(d);
    var mode = LSget('changan_range_mode') || 'range';
    if (mode === 'trip') return { pct: isNaN(pct) ? null : pct, r: isNaN(d.tripMile) ? null : d.tripMile, rLabel: '本次里程' };
    return { pct: isNaN(pct) ? null : pct, r: pickRange(d), rLabel: '续航里程' };
  }
  function tempDisp(flat, outV) {
    if ((LSget('changan_temp_mode') || 'out') === 'in') {
      var d = normData(flat);
      return { v: isNaN(d.tempIn) ? null : d.tempIn, label: '车内温度' };
    }
    return { v: outV, label: '车外温度' };
  }
  function parseTime(v) {
    if (v === undefined || v === null || v === '') return NaN;
    if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
    var s = String(v).trim();
    if (/^\d+$/.test(s)) { var n = parseInt(s, 10); return n < 1e12 ? n * 1000 : n; }
    return new Date(s.replace(' ', 'T')).getTime();
  }
  function fmtTimeMs(ms) {
    if (isNaN(ms)) return '--';
    var d = new Date(ms);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function onStatus(flat) {
    var d = normData(flat);
    setText('dataTimeChip', fmtTimeMs(parseTime(d.time)));
    setText('qTemp', isNaN(d.tempIn) ? '--' : String(d.tempIn));
    if (!LSget('changan_ac_temp')) {
      var at = numVal(getField(flat, ['actemp', 'airtemperature', 'acsettemp', 'settemp']));
      if (!isNaN(at) && at >= 18 && at <= 32) { LSset('changan_ac_temp', String(Math.round(at))); paintAcTemp(); }
    }
    paintQuickPow();
  }

  /* ---------- 语音播报 C3 + 空调诊断日志 B3 ---------- */
  var diagLog = [];
  function pushDiag(text) {
    var d = new Date();
    function p(n) { return (n < 10 ? '0' : '') + n; }
    diagLog.unshift(p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + ' ' + text);
    if (diagLog.length > 20) diagLog.length = 20;
  }
  function speak(t) {
    if (LSget('changan_voice') !== '1') return;
    try {
      if (!window.speechSynthesis) return;
      var u = new SpeechSynthesisUtterance(t);
      u.lang = 'zh-CN';
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }

  /* ---------- 指令拦截与操作记录轮询：B7 ---------- */
  var CMD_LABEL = { LockDoor: '锁车', UnLockDoor: '解锁', OpenWindow: '开窗', CloseWindow: '关窗', WindowSlit: '留缝', SkyWindowLiftUp: '天窗翘起', OpenDormer: '开天窗', CloseDormer: '关天窗', RemoteSearchCar: '寻车', OpenEngine: '启动', CloseEngine: '熄火', FlashLight: '闪灯', openAir: '开空调', closeAir: '关空调' };
  var REC_PENDING = /^(initialized|runing|running|sending|executing|pending|init|processing|waiting)$/i;
  var REC_CN = { RunFailure: '车端执行失败', Timeout: '车端超时未响应', Offline: '车辆离线', Failed: '车端执行失败' };
  function normCmd(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, ''); }
  function recTime(rec) {
    var v = rec.cmdSendTime || rec.sendTime || rec.time || rec.createTime || '';
    if (!v) return NaN;
    return new Date(String(v).replace(' ', 'T').replace(/\.\d+$/, '')).getTime();
  }
  function recStatus(rec) { return rec.handleStatus || rec.status || rec.state || ''; }
  function recDesc(rec) { return rec.resultDesc || rec.desc || rec.result || rec.handleStatusDesc || ''; }
  async function waitRecord(cmd, t0) {
    var target = normCmd(cmd);
    var label = CMD_LABEL[cmd] || '';
    var fails = 0;
    var end = Date.now() + 15000;
    while (Date.now() < end) {
      var res = null;
      try { res = await CA.call('oprec', { carId: CA.st.carId }); } catch (e) { res = null; }
      if (!res || !res.ok || !Array.isArray(res.list)) {
        fails++;
        if (fails >= 2) return null;
      } else {
        fails = 0;
        var hit = null;
        for (var i = 0; i < res.list.length; i++) {
          var r = res.list[i];
          var c = normCmd(r.tboxCmd || r.cmd || r.actionName || r.name || '');
          if (c === target || (label && String(r.tboxCmd || r.cmd || r.actionName || r.name || '').indexOf(label) !== -1)) { hit = r; break; }
        }
        if (hit) {
          var rt = recTime(hit);
          if (!isNaN(rt) && rt >= t0 - 5000) {
            var st = recStatus(hit), ds = recDesc(hit);
            if (st === 'Completed') return { ok: true, rec: hit };
            if (st && !REC_PENDING.test(st)) return { ok: false, reason: ds || REC_CN[st] || st, rec: hit };
          }
        }
      }
      await sleep(700);
    }
    return 'timeout';
  }
  async function wrapCall(action, extra, opts) {
    if (action === 'air') return wrapAir(extra, opts);
    if (action === 'control') return wrapControl(extra, opts);
    return undefined;
  }
  async function wrapAir(extra, opts) {
    var chan = extra.channel || acChannel();
    var temp = (typeof extra.temp === 'number' && extra.temp >= 18 && extra.temp <= 32) ? extra.temp : acTemp();
    var open = !!extra.open;
    var pin = extra.pin || null;
    if (chan === 'official' && !pin) {
      try { pin = await CA.ap(); } catch (e) { pin = null; }
      if (!pin) return { ok: false, cancelled: true };
    }
    var t0 = Date.now();
    var res;
    try { res = await CA.call('air', { carId: extra.carId, open: open, channel: chan, temp: temp, pin: pin }, { _w: 1 }); }
    catch (e) { res = { ok: false, message: e.message || '空调操作失败' }; }
    pushDiag((chan === 'official' ? '官方' : '开放') + ' · ' + (open ? '开' : '关') + ' · ' + temp + '℃ · ' + (res.ok ? (res.result || '已下发') : (res.message || '失败')));
    if (!res.ok) {
      var m = res.message || '空调操作失败';
      if (chan === 'official' && /权限|优享|开通|会员|订购/.test(m) && m.indexOf('切开放') === -1) {
        m += '；这个账号没有官方通道权限，可以切开放试试';
        res.message = m;
        setAcHint(m);
      }
      return res;
    }
    if (opts._noPoll) return res;
    var rec = await waitRecord(open ? 'openAir' : 'closeAir', t0);
    if (rec === 'timeout') { res._verdict = 'timeout'; res._verdictOk = null; setAcHint('已下发，车端未回执，去操作记录查看'); return res; }
    if (rec === null) return res;
    if (rec.ok) { res._verdict = '成功'; res._verdictOk = true; speak(open ? '空调已开启' : '空调已关闭'); }
    else { res._verdict = rec.reason; res._verdictOk = false; setAcHint('空调' + (open ? '开启' : '关闭') + '失败：' + rec.reason); speak('空调' + (open ? '开启' : '关闭') + '失败'); }
    return res;
  }
  async function wrapControl(extra, opts) {
    var cmd = extra.cmd;
    var label = CMD_LABEL[cmd] || cmd;
    var t0 = Date.now();
    var res;
    try { res = await CA.call('control', extra, { _w: 1 }); }
    catch (e) { res = { ok: false, message: e.message || '执行失败' }; }
    if (!res.ok) return res;
    var rec = await waitRecord(cmd, t0);
    if (rec === 'timeout' || rec === null) { speak(label + '已下发'); return res; }
    if (rec.ok) { res._verdict = '成功'; res._verdictOk = true; speak(label + '成功'); }
    else { res._verdict = rec.reason; res._verdictOk = false; speak(label + '失败'); }
    return res;
  }

  /* ---------- 空调 UI：B1 温度加减 / B2 通道切换 / B3 诊断 ---------- */
  function acTemp() { var t = parseInt(LSget('changan_ac_temp') || '24', 10); return (t >= 18 && t <= 32) ? t : 24; }
  function acChannel() { return LSget('changan_ac_channel') === 'official' ? 'official' : 'open'; }
  function paintAcTemp() { setText('acTemp', String(acTemp())); setText('airSetTemp', String(acTemp())); setText('qTempSet', String(acTemp())); }
  function paintQuickPow() { var on = $('qAcOn'), off = $('qAcOff'); if (on) on.classList.toggle('on', !!CA.st.airOn); if (off) off.classList.toggle('on', !CA.st.airOn); }
  var tempTimer = null;
  function stepTemp(d) {
    var t = acTemp() + d;
    if (t < 18) t = 18; if (t > 32) t = 32;
    LSset('changan_ac_temp', String(t));
    paintAcTemp();
    if (!CA.st.airOn) return;
    clearTimeout(tempTimer);
    tempTimer = setTimeout(applyAcTemp, 1200);
  }
  async function applyAcTemp() {
    if (!CA.st.carId) { toast('未绑定车辆'); return; }
    var t = acTemp();
    try {
      var res = await CA.call('air', { carId: CA.st.carId, open: true, channel: acChannel(), temp: t }, { _noPoll: 1 });
      if (res.ok) { if (res._verdictOk === false) toast('温度下发失败：' + (res._verdict || '车端执行失败')); else toast('温度已下发：' + t + '℃'); }
      else toast(res.message || '温度下发失败');
    } catch (e) { toast(e.message || '温度下发失败'); }
  }
  function setAcChannel(ch) { LSset('changan_ac_channel', ch === 'official' ? 'official' : 'open'); paintChannel(); }
  function paintChannel() {
    var seg = $('acChSeg'); if (!seg) return;
    var ch = acChannel();
    var btns = seg.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].getAttribute('data-ch') === ch);
  }
  function setAcHint(msg) {
    var el = $('acHint'); if (!el) return;
    el.innerHTML = '';
    var s = document.createElement('span'); s.textContent = msg + ' ';
    var a = document.createElement('span'); a.className = 'dim'; a.textContent = '点这里查看详细原因';
    a.addEventListener('click', function () { CA.pane('acdiag'); });
    el.appendChild(s); el.appendChild(a);
    el.classList.add('show');
  }
  function renderDiag() {
    var box = $('diagList'); if (!box) return;
    if (!diagLog.length) { box.innerHTML = '<p class="muted">暂无空调操作记录</p>'; return; }
    box.innerHTML = '';
    diagLog.forEach(function (t) {
      var div = document.createElement('div'); div.className = 'hist-item';
      var t1 = document.createElement('div'); t1.className = 't1';
      var sp = document.createElement('span'); sp.textContent = t;
      t1.appendChild(sp);
      div.appendChild(t1);
      box.appendChild(div);
    });
  }

  /* ---------- 360 全景：A6 ---------- */
  var panoCache = null;
  var panoLoading = false;
  function parsePano(data) {
    var out = [], seen = {};
    function isImg(s) { return typeof s === 'string' && (s.indexOf('http') === 0 || /\.(jpg|jpeg|png|webp)(\?|$)/i.test(s)); }
    function timeOf(o) {
      if (!o || typeof o !== 'object') return '';
      var ks = ['createTime', 'time', 'shootTime', 'uploadTime', 'captureTime'];
      for (var i = 0; i < ks.length; i++) { var v = o[ks[i]]; if (v !== undefined && v !== null && v !== '') return v; }
      return '';
    }
    function walk(node, t) {
      if (!node) return;
      if (Array.isArray(node)) { for (var i = 0; i < node.length; i++) walk(node[i], t); return; }
      if (typeof node !== 'object') return;
      var tt = timeOf(node) || t;
      var keys = Object.keys(node);
      for (var j = 0; j < keys.length; j++) {
        var k = keys[j], v = node[k];
        var kl = k.toLowerCase();
        if ((kl === 'url' || kl === 'imageurl' || kl === 'fileurl' || kl === 'mediaurl' || kl === 'photourl' || kl === 'picurl') && isImg(v)) {
          if (!seen[v]) { seen[v] = 1; out.push({ url: v, time: tt }); }
        } else if (v && typeof v === 'object') walk(v, tt);
      }
    }
    walk(data, '');
    out.sort(function (a, b) { var ta = parseTime(a.time), tb = parseTime(b.time); if (isNaN(ta)) ta = 0; if (isNaN(tb)) tb = 0; return tb - ta; });
    return out;
  }
  async function loadPhotos(force) {
    if (!force && panoCache) { renderPano(); return; }
    var grid = $('panoGrid');
    if (grid && !panoCache) grid.innerHTML = '<div class="pano-empty">正在读取照片…</div>';
    if (!CA.st.carId) { if (grid) grid.innerHTML = '<div class="pano-empty">未绑定车辆</div>'; setPanoHomeEmpty('未绑定车辆'); return; }
    if (panoLoading) return;
    panoLoading = true;
    try {
      var dev = LSget('changan_device_id') || '';
      var res = await CA.call('pano', { carId: CA.st.carId, userId: '', deviceId: dev });
      if (!res.ok) throw new Error(res.message || '全景照片读取失败');
      panoCache = parsePano(res.data);
      renderPano();
    } catch (e) {
      if (grid) grid.innerHTML = '<div class="pano-empty">' + esc(e.message || '读取失败') + '</div>';
      setPanoHomeEmpty(e.message || '读取失败');
    } finally { panoLoading = false; }
  }
  function setPanoHomeEmpty(msg) { var el = $('panoHomeGrid'); if (el) el.innerHTML = '<div class="nb-pano-empty">' + esc(msg) + '</div>'; }
  function renderPano() {
    var list = panoCache || [];
    var grid = $('panoGrid');
    if (grid) {
      grid.innerHTML = '';
      if (!list.length) { grid.innerHTML = '<div class="pano-empty">没有读到照片。车端上传到云后这里才会出现。</div>'; }
      list.forEach(function (it) {
        var cell = document.createElement('div'); cell.className = 'pano-cell';
        var img = document.createElement('img'); img.src = it.url; img.alt = '';
        img.addEventListener('click', function () { openPanoLb(it.url); });
        cell.appendChild(img);
        if (it.time) { var sp = document.createElement('span'); sp.textContent = fmtTimeMs(parseTime(it.time)); cell.appendChild(sp); }
        grid.appendChild(cell);
      });
    }
    var tm = $('panoTime');
    if (tm) tm.textContent = list.length ? ('共 ' + list.length + ' 张 · 最新 ' + fmtTimeMs(parseTime(list[0].time))) : '';
    var home = $('panoHomeGrid');
    if (home) {
      home.innerHTML = '';
      if (!list.length) { home.innerHTML = '<div class="nb-pano-empty">暂无照片</div>'; }
      list.slice(0, 4).forEach(function (it) {
        var img = document.createElement('img'); img.src = it.url; img.alt = '';
        img.addEventListener('click', function () { CA.pane('pano'); });
        home.appendChild(img);
      });
    }
    var ht = $('panoHomeTime');
    if (ht) ht.textContent = list.length ? ('最新 ' + fmtTimeMs(parseTime(list[0].time))) : '';
  }
  function openPanoLb(url) {
    var lb = $('panoLb'); if (!lb) return;
    var img = lb.querySelector('img'); if (img) img.src = url;
    lb.classList.remove('hidden');
  }

  /* ---------- 操作记录：B7 ---------- */
  var oprecCache = [];
  var oprecFilter = 'all';
  var OPREC_FILTERS = [
    ['all', '全部'], ['lock', '锁车'], ['unlock', '解锁'], ['openWin', '开窗'], ['closeWin', '关窗'],
    ['slit', '留缝'], ['sunroof', '天窗'], ['find', '寻车'], ['start', '启动'], ['stop', '熄火'],
    ['flash', '闪灯'], ['ac', '空调']
  ];
  function oprecCat(rec) {
    var c = normCmd(rec.tboxCmd || rec.cmd || rec.actionName || rec.name || '');
    if (c === 'lockdoor') return 'lock';
    if (c === 'unlockdoor') return 'unlock';
    if (c === 'openwindow') return 'openWin';
    if (c === 'closewindow') return 'closeWin';
    if (c === 'windowslit') return 'slit';
    if (c === 'opendormer' || c === 'closedormer' || c.indexOf('dormer') !== -1 || c.indexOf('window') !== -1) return 'sunroof';
    if (c === 'remotesearchcar') return 'find';
    if (c === 'openengine') return 'start';
    if (c === 'closeengine') return 'stop';
    if (c === 'flashlight') return 'flash';
    if (c === 'openair' || c === 'closeair') return 'ac';
    return 'other';
  }
  function oprecLabel(rec) {
    var c = rec.tboxCmd || rec.cmd || rec.actionName || rec.name || '';
    var key = String(c);
    if (CMD_LABEL[key]) return CMD_LABEL[key];
    var nc = normCmd(c);
    var keys = Object.keys(CMD_LABEL);
    for (var i = 0; i < keys.length; i++) if (normCmd(keys[i]) === nc) return CMD_LABEL[keys[i]];
    return key || '未知指令';
  }
  function oprecResult(rec) {
    var st = recStatus(rec);
    if (st === 'Completed') return '成功';
    if (st && REC_PENDING.test(st)) return '处理中';
    return recDesc(rec) || REC_CN[st] || st || '未知';
  }
  async function loadOprec(force) {
    if (!force && oprecCache.length) { renderOprec(); return; }
    var box = $('oprecList');
    if (box && !oprecCache.length) box.innerHTML = '<p class="muted">正在读取…</p>';
    if (!CA.st.carId) { if (box) box.innerHTML = '<p class="muted">未绑定车辆</p>'; return; }
    try {
      var res = await CA.call('oprec', { carId: CA.st.carId });
      if (!res.ok) throw new Error(res.message || '操作记录读取失败');
      oprecCache = Array.isArray(res.list) ? res.list : [];
      renderOprec();
      updateOprecCard();
    } catch (e) {
      if (box) box.innerHTML = '<p class="muted">' + esc(e.message || '读取失败') + '</p>';
    }
  }
  function renderOprec() {
    var box = $('oprecList'); if (!box) return;
    var list = oprecCache.filter(function (r) { return oprecFilter === 'all' || oprecCat(r) === oprecFilter; });
    box.innerHTML = '';
    if (!list.length) { box.innerHTML = '<p class="muted">' + (oprecCache.length ? '该分类下暂无记录' : '暂无操作记录') + '</p>'; return; }
    list.slice(0, 20).forEach(function (r) {
      var div = document.createElement('div'); div.className = 'hist-item';
      var t1 = document.createElement('div'); t1.className = 't1';
      var a = document.createElement('span'); a.textContent = oprecLabel(r);
      var b = document.createElement('span'); b.className = 'num'; b.textContent = fmtTimeMs(recTime(r));
      t1.appendChild(a); t1.appendChild(b);
      var t2 = document.createElement('div'); t2.className = 't2'; t2.textContent = oprecResult(r);
      div.appendChild(t1); div.appendChild(t2);
      box.appendChild(div);
    });
  }
  function updateOprecCard() {
    var el = $('oprecLatest'); if (!el) return;
    if (!oprecCache.length) { el.textContent = '暂无操作记录'; return; }
    var r = oprecCache[0];
    el.textContent = '最近：' + oprecLabel(r) + ' · ' + oprecResult(r) + ' · ' + fmtTimeMs(recTime(r));
  }

  /* ---------- 位置页地图瓦片：B4 ---------- */
  var TILE_HOSTS = ['webrd01', 'webrd02', 'webrd03', 'webrd04'];
  var tileFails = 0;
  function worldOf(lng, lat, z) {
    var n = 256 * Math.pow(2, z);
    var x = (lng + 180) / 360 * n;
    var y = (1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * n;
    return { x: x, y: y };
  }
  function tileUrl(host, x, y, z) { return 'https://' + host + '.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=7&x=' + x + '&y=' + y + '&z=' + z; }
  function tileFallback(msg) {
    var box = $('locMap'); if (!box) return;
    box.innerHTML = '<div class="loc-map-fb">' + esc(msg) + '</div>';
  }
  function renderTiles() {
    var box = $('locMap'); if (!box) return;
    if (!box.offsetParent) return;
    var flat = flatten(CA.st.locData || {});
    var lng = numVal(getField(flat, ['gcjlng', 'longitude', 'lng', 'lon', 'x']));
    var lat = numVal(getField(flat, ['gcjlat', 'latitude', 'lat', 'y']));
    if (isNaN(lng) || isNaN(lat) || lng === 0 || lat === 0) { tileFallback('暂无坐标，无法显示地图'); return; }
    var z = 14, w = worldOf(lng, lat, z);
    var W = box.clientWidth || 320, H = box.clientHeight || 180;
    var tx = Math.floor(w.x / 256), ty = Math.floor(w.y / 256);
    var maxT = Math.pow(2, z);
    tileFails = 0;
    box.innerHTML = '';
    for (var dx = -1; dx <= 2; dx++) {
      for (var dy = -1; dy <= 2; dy++) {
        var x = ((tx + dx) % maxT + maxT) % maxT;
        var y = ty + dy;
        if (y < 0 || y >= maxT) continue;
        (function (xx, yy) {
          var img = document.createElement('img');
          img.className = 'loc-tile';
          img.style.left = String(Math.round(xx * 256 - w.x + W / 2)) + 'px';
          img.style.top = String(Math.round(yy * 256 - w.y + H / 2)) + 'px';
          img.setAttribute('data-host', '0');
          img.src = tileUrl(TILE_HOSTS[0], xx, yy, z);
          img.addEventListener('error', function () {
            var h = parseInt(img.getAttribute('data-host') || '0', 10) + 1;
            if (h < TILE_HOSTS.length) { img.setAttribute('data-host', String(h)); img.src = tileUrl(TILE_HOSTS[h], xx, yy, z); }
            else { tileFails++; if (tileFails >= 3) tileFallback('地图瓦片加载失败，仅显示文字位置'); }
          });
          box.appendChild(img);
        })(x, y);
      }
    }
    var pin = document.createElement('div');
    pin.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-100%);color:#e5484d;z-index:2;pointer-events:none';
    pin.innerHTML = '<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11z"/><circle cx="12" cy="10" r="2.6" fill="#fff"/></svg>';
    box.appendChild(pin);
  }

  /* ---------- 停车时长：B6（按最后一次行程结束时间算） ---------- */
  function renderParked() {
    var el = $('locParked'); if (!el) return;
    var t = NaN;
    if (CA.st.lastTripEnd) t = parseTime(CA.st.lastTripEnd);
    if (isNaN(t) && CA.st.locData) {
      var flat = flatten(CA.st.locData);
      t = parseTime(getField(flat, ['gpstimestamp', 'locationtime', 'updatetime', 'gpstime', 'time', 'timestamp']));
    }
    if (isNaN(t)) { el.textContent = '--'; return; }
    var diff = Date.now() - t;
    if (diff < 0) { el.textContent = '--'; return; }
    var mins = Math.floor(diff / 60000);
    if (mins < 60) el.textContent = '已停放 ' + mins + ' 分钟';
    else el.textContent = '已停放 ' + Math.floor(mins / 60) + ' 小时 ' + (mins % 60) + ' 分钟';
  }

  /* ---------- 自定义车模：A2 ---------- */
  var MODELS = [
    { key: 'c211', code: 'C211', type: '轿车' }, { key: 'c236', code: 'C236', type: '轿车' },
    { key: 'c281', code: 'C281', type: '轿车' }, { key: 'c281_p', code: 'C281 P', type: '轿车·插混' },
    { key: 'c589', code: 'C589', type: '轿车' }, { key: 'c589_p', code: 'C589 P', type: '轿车·插混' },
    { key: 'cd569', code: 'CD569', type: 'SUV' }, { key: 's202', code: 'S202', type: 'SUV' },
    { key: 's203', code: 'S203', type: 'SUV' }, { key: 's203_p', code: 'S203 P', type: 'SUV·插混' },
    { key: 's311', code: 'S311', type: 'SUV' }, { key: 's311_p', code: 'S311 P', type: 'SUV·插混' },
    { key: 's311mca', code: 'S311MCA', type: 'SUV' }
  ];
  function currentCarObj() {
    var cars = CA.st.cars || [];
    for (var i = 0; i < cars.length; i++) if (String(cars[i].carId) === String(CA.st.carId)) return cars[i];
    return cars[0] || null;
  }
  function modelLabel(key) {
    for (var i = 0; i < MODELS.length; i++) if (MODELS[i].key === key) return MODELS[i].code + ' · ' + MODELS[i].type;
    return key;
  }
  function renderModel() {
    var grid = $('modelGrid'); if (!grid) return;
    var car = currentCarObj();
    var flat = flatten(car || {});
    var raw = getField(flat, ['seriescode', 'series', 'carseriescode', 'series_code']);
    var rawTxt = (raw === undefined || raw === null || raw === '') ? '' : String(raw);
    var autoKey = CA.key(car);
    var note = $('modelNote');
    if (note) note.textContent = rawTxt ? ('车架号识别：' + rawTxt + ' → ' + (autoKey ? modelLabel(autoKey) : '未识别（默认 C236）')) : '还没读到车型编码，请手动选择';
    var sel = LSget('changan_car_model') || 'auto';
    grid.innerHTML = '';
    function cell(value, code, type) {
      var div = document.createElement('div');
      div.className = 'model-cell' + (sel === value ? ' on' : '');
      var a = document.createElement('div'); a.className = 'mc'; a.textContent = code;
      var b = document.createElement('div'); b.className = 'mt'; b.textContent = type;
      div.appendChild(a); div.appendChild(b);
      div.addEventListener('click', function () { chooseModel(value); });
      grid.appendChild(div);
    }
    cell('auto', '自动识别', autoKey ? modelLabel(autoKey) : '未识别默认 C236');
    MODELS.forEach(function (m) { cell(m.key, m.code, m.type); });
  }
  function chooseModel(key) {
    LSset('changan_car_model', key);
    if (window.Changan3D && window.Changan3D.setModel) {
      if (key === 'auto') window.Changan3D.setModel(CA.key(currentCarObj()) || 'c236');
      else window.Changan3D.setModel(key);
    }
    toast(key === 'auto' ? '已恢复自动识别' : '已切换车模：' + modelLabel(key));
    renderModel();
  }

  /* ---------- 车况原始数据：A3 ---------- */
  function renderRaw() {
    var box = $('rawList'); if (!box) return;
    var flat = flatten(CA.st.statusData || {});
    var keys = Object.keys(flat).sort();
    box.innerHTML = '';
    if (!keys.length) { box.innerHTML = '<p class="muted">暂无车况数据，先回首页刷新</p>'; return; }
    keys.forEach(function (k) {
      var v = flat[k];
      var txt = (v && typeof v === 'object') ? JSON.stringify(v) : String(v);
      var div = document.createElement('div'); div.className = 'raw-item';
      var a = document.createElement('span'); a.textContent = k;
      var b = document.createElement('b'); b.textContent = txt;
      div.appendChild(a); div.appendChild(b);
      box.appendChild(div);
    });
  }

  /* ---------- 数据校验：C1 ---------- */
  var checkUnit = 'pct';
  function paintSrcSegs() {
    function paint(id, val) {
      var seg = $(id); if (!seg) return;
      var btns = seg.querySelectorAll('button');
      for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].getAttribute('data-v') === val);
    }
    paint('fuelSrcSeg', dataSource('fuel'));
    paint('rangeSrcSeg', dataSource('range'));
    paint('checkUnitSeg', checkUnit);
  }
  function fmtNum(n) { if (n === null || isNaN(n)) return '--'; return String(Math.round(n * 100) / 100); }
  function runCheck() {
    var out = $('checkOut'); if (!out) return;
    var tank = tankL();
    var fv = parseFloat((($('checkFuel') || {}).value || ''));
    var rv = parseFloat((($('checkRange') || {}).value || ''));
    if (isNaN(fv) || (checkUnit === 'pct' ? (fv < 0 || fv > 100) : (fv < 0 || fv > tank))) { toast(checkUnit === 'pct' ? '油量请输入 0–100%' : '油量请输入 0–' + tank + ' L'); return; }
    if (isNaN(rv) || rv < 1 || rv > 2000) { toast('续航请输入 1–2000 km'); return; }
    var d = normData(flatten(CA.st.statusData || {}));
    var fr = fuelRows(d), rr = rangeRows(d);
    var rows = [];
    for (var i = 0; i < 3; i++) {
      var f = fr[i], r = rr[i];
      var fVal = checkUnit === 'pct' ? f.pct : f.liter;
      var fDiff = (fVal === null) ? null : Math.abs(fVal - fv) / (checkUnit === 'pct' ? 100 : tank);
      var rDiff = (r.val === null) ? null : Math.abs(r.val - rv) / rv;
      var total = null;
      if (fDiff !== null || rDiff !== null) total = (fDiff === null ? 0 : fDiff) + (rDiff === null ? 0 : rDiff);
      rows.push({ key: f.key, name: f.name, fVal: fVal, rVal: r.val, fDiff: fDiff, rDiff: rDiff, total: total });
    }
    var best = -1, bestTotal = Infinity;
    rows.forEach(function (row, idx) {
      if (row.total !== null && row.total < bestTotal - 1e-9) { bestTotal = row.total; best = idx; }
    });
    out.innerHTML = '';
    rows.forEach(function (row, idx) {
      var div = document.createElement('div');
      div.className = 'check-item' + (idx === best ? ' best' : '');
      var nm = document.createElement('div'); nm.className = 'ci-name';
      var b = document.createElement('b'); b.textContent = row.name + (idx === best ? ' · 最接近' : '');
      var sp = document.createElement('span');
      sp.textContent = '油量差 ' + (row.fDiff === null ? '无数据' : (Math.round(row.fDiff * 1000) / 10 + '%')) + ' · 续航差 ' + (row.rDiff === null ? '无数据' : (Math.round(row.rDiff * 1000) / 10 + '%'));
      nm.appendChild(b); nm.appendChild(sp);
      var vl = document.createElement('div'); vl.className = 'ci-val';
      var v1 = document.createElement('div'); v1.textContent = (row.fVal === null ? '--' : fmtNum(row.fVal)) + (checkUnit === 'pct' ? '%' : ' L');
      var v2 = document.createElement('small'); v2.textContent = (row.rVal === null ? '--' : fmtNum(row.rVal)) + ' km';
      vl.appendChild(v1); vl.appendChild(v2);
      var use = document.createElement('button'); use.className = 'ci-use'; use.textContent = '用这个';
      use.addEventListener('click', function () {
        setDataSource('fuel', row.key);
        setDataSource('range', row.key);
        toast('已切换为：' + row.name);
        runCheck();
      });
      div.appendChild(nm); div.appendChild(vl); div.appendChild(use);
      out.appendChild(div);
    });
    var cur = document.createElement('div'); cur.className = 'check-empty';
    cur.textContent = '当前：油量 ' + srcName(dataSource('fuel')) + ' · 续航 ' + srcName(dataSource('range')) + ' · 油箱 ' + tank + ' L';
    out.appendChild(cur);
  }

  /* ---------- 行车记录仪：C6 ---------- */
  var dashState = { type: 1, page: 0 };
  var dashItems = [];
  var dashBusy = false;
  function dashParse(data) {
    var out = [];
    function one(f) {
      if (!f || typeof f !== 'object') return;
      var name = f.fileName || f.name || '';
      if (!name) return;
      out.push({ name: name, size: f.fileSize || f.size || '', time: f.createTime || f.time || '', thumb: f.thumbnailPath || f.thumbnail || f.thumb || '', path: f.filePath || f.path || f.url || '' });
    }
    function walk(node) {
      if (!node) return;
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (typeof node !== 'object') return;
      if (Array.isArray(node.file)) { node.file.forEach(one); return; }
      if (node.fileName || node.name) one(node);
      Object.keys(node).forEach(function (k) { if (k !== 'file') walk(node[k]); });
    }
    walk(data);
    return out;
  }
  function dashHotUrl(p) {
    var s = String(p || '');
    if (s.indexOf('http') === 0) return s;
    if (s.charAt(0) === '/') s = s.slice(1);
    return 'http://192.168.43.1:7788/' + s;
  }
  async function dashLoad(reset) {
    var st = $('dashStatus'), list = $('dashList');
    if (reset) { dashState.page = 0; dashItems = []; if (list) list.innerHTML = ''; }
    if (!isNative()) {
      if (st) { st.textContent = '请在 App 里使用（浏览器打不开车机热点地址）'; st.classList.add('err'); }
      if (list) list.innerHTML = '<p class="muted">H5 页面是 https，直连 http://192.168.43.1:7788 会被浏览器混合内容拦截。</p>';
      var more = $('dashMoreWrap'); if (more) more.classList.remove('show');
      return;
    }
    if (dashBusy) return;
    dashBusy = true;
    if (st) { st.textContent = '正在连接车机热点…'; st.classList.remove('err'); }
    try {
      var p = fetch('http://192.168.43.1:7788/', { method: 'GET' });
      var to = sleep(5000).then(function () { throw new Error('timeout'); });
      var r = await Promise.race([p, to]);
      var txt = await r.text();
      var j = null;
      try { j = JSON.parse(txt); } catch (e) { j = null; }
      if (!j || typeof j !== 'object') throw new Error('nolist');
      var items = dashParse(j.data !== undefined ? j.data : j);
      if (!items.length && !Array.isArray(j.data)) throw new Error('nolist');
      dashItems = dashItems.concat(items);
      dashState.page++;
      if (st) st.textContent = items.length ? ('已读到 ' + dashItems.length + ' 个文件') : '没有读到文件。先确认手机热点已开、车机已连接，再点「刷新」。';
      renderDash();
    } catch (e) {
      if (st) {
        st.classList.add('err');
        st.textContent = e.message === 'nolist' ? '车机未返回文件列表，7788 接口路径待真机确认' : '连不上车机热点：先确认手机热点已开、车机已连接同一热点，再点「刷新」。';
      }
    } finally { dashBusy = false; }
  }
  function renderDash() {
    var list = $('dashList'); if (!list) return;
    list.innerHTML = '';
    if (!dashItems.length) { list.innerHTML = '<p class="muted">没有读到文件。先确认手机热点已开、车机已连接，再点「刷新」。</p>'; }
    dashItems.forEach(function (it) {
      var div = document.createElement('div'); div.className = 'dash-item';
      if (it.thumb) {
        var img = document.createElement('img'); img.className = 'dash-thumb'; img.alt = '';
        img.src = dashHotUrl(it.thumb);
        img.addEventListener('error', function () { img.style.display = 'none'; });
        div.appendChild(img);
      }
      var info = document.createElement('div'); info.className = 'dash-info';
      var b = document.createElement('b'); b.textContent = it.name;
      var sp = document.createElement('span'); sp.textContent = (it.time ? fmtTimeMs(parseTime(it.time)) + ' · ' : '') + (it.size ? String(it.size) : '');
      info.appendChild(b); info.appendChild(sp);
      var dl = document.createElement('button'); dl.className = 'ci-use'; dl.textContent = '下载';
      dl.addEventListener('click', function () { dashDownload(it, dl); });
      div.appendChild(info); div.appendChild(dl);
      list.appendChild(div);
    });
    var more = $('dashMoreWrap');
    if (more) more.classList.toggle('show', dashItems.length > 0 && dashItems.length % 15 === 0);
  }
  async function dashDownload(it, btn) {
    if (!it.path) { toast('该文件没有可下载地址'); return; }
    var url = dashHotUrl(it.path);
    if (btn) btn.textContent = '下载中…';
    try {
      var r = await fetch(url);
      if (!r.ok) throw new Error('下载失败');
      var blob = await r.blob();
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = it.name || 'dashcam';
      document.body.appendChild(a); a.click();
      setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(a.href); }, 1000);
      toast('已开始下载');
    } catch (e) { toast(e.message || '下载失败'); }
    finally { if (btn) btn.textContent = '下载'; }
  }

  /* ---------- 设置页注入：C2/C3/C4/C5/A2/C1 入口 ---------- */
  function mkSeg(id, opts, cur, onPick) {
    var seg = document.createElement('div');
    seg.className = 'seg sm'; seg.id = id;
    opts.forEach(function (o) {
      var b = document.createElement('button');
      b.setAttribute('data-v', o[0]);
      b.textContent = o[1];
      if (o[0] === cur) b.classList.add('on');
      b.addEventListener('click', function () {
        var btns = seg.querySelectorAll('button');
        for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i] === b);
        onPick(o[0]);
      });
      seg.appendChild(b);
    });
    return seg;
  }
  function mkRow(title, sub) {
    var row = document.createElement('div'); row.className = 'set-row';
    var txt = document.createElement('div'); txt.className = 'set-txt';
    var b = document.createElement('b'); b.textContent = title;
    var s = document.createElement('span'); s.textContent = sub;
    txt.appendChild(b); txt.appendChild(s);
    row.appendChild(txt);
    return row;
  }
  function mkToggle(key, defOn) {
    var btn = document.createElement('button');
    btn.className = 'mini-btn';
    function curOn() { var v = LSget(key); return v === null ? !!defOn : v === '1'; }
    function paint() { btn.textContent = curOn() ? '开' : '关'; }
    btn.addEventListener('click', function () {
      LSset(key, curOn() ? '0' : '1');
      paint();
      if (key === 'changan_pano_home') applyPanoHome();
      if (key === 'changan_dash_on') applyDashEntry();
    });
    paint();
    return btn;
  }
  function applyPanoHome() { var el = $('panoHome'); if (el) el.style.display = LSget('changan_pano_home') === '0' ? 'none' : ''; }
  function applyDashEntry() { var el = $('dashEntryRow'); if (el) el.style.display = LSget('changan_dash_on') === '0' ? 'none' : ''; }
  function injectSettings() {
    var pane = document.querySelector('[data-pane="settings"]');
    if (!pane) return;
    function hd(t) { var h = document.createElement('div'); h.className = 'set-hd'; h.textContent = t; pane.appendChild(h); }
    function list() { var l = document.createElement('div'); l.className = 'set-list'; pane.appendChild(l); return l; }
    hd('车辆');
    var l1 = list();
    var nameRow = mkRow('车辆名称', '改完首页车名立即变');
    var nameInput = document.createElement('input');
    nameInput.className = 'set-input'; nameInput.id = 'carNameInput';
    nameInput.placeholder = '输入车辆名称'; nameInput.value = LSget('changan_car_name') || '';
    nameInput.addEventListener('change', function () {
      var v = nameInput.value.trim();
      if (v) LSset('changan_car_name', v); else try { L.removeItem('changan_car_name'); } catch (e) {}
      if (CA.st.statusData) CA.rs(CA.st.statusData);
      toast(v ? '车辆名称已保存' : '已恢复接口车名');
    });
    nameRow.appendChild(nameInput);
    l1.appendChild(nameRow);
    var modelRow = mkRow('自定义车模', '手动选 13 款之一，优先于自动识别');
    var modelBtn = document.createElement('button'); modelBtn.className = 'mini-btn'; modelBtn.textContent = '选择';
    modelBtn.addEventListener('click', function () { CA.pane('model'); });
    modelRow.appendChild(modelBtn);
    l1.appendChild(modelRow);
    hd('车况与数据');
    var l2 = list();
    var fRow = mkRow('油量来源', '服务器 / 本地计算 / 车端升数');
    fRow.appendChild(mkSeg('fuelSrcSeg', [['server', '服务器'], ['local', '本地计算'], ['liter', '车端升数']], dataSource('fuel'), function (v) { setDataSource('fuel', v); }));
    l2.appendChild(fRow);
    var rRow = mkRow('续航来源', '服务器 / 按油耗估算 / 按车端升数估算');
    rRow.appendChild(mkSeg('rangeSrcSeg', [['server', '服务器'], ['local', '按油耗估算'], ['liter', '按车端升数估算']], dataSource('range'), function (v) { setDataSource('range', v); }));
    l2.appendChild(rRow);
    var tRow = mkRow('油箱容量', '默认 50 L，可改 20–150 L');
    var tBtn = document.createElement('button'); tBtn.className = 'mini-btn'; tBtn.id = 'tankValBtn'; tBtn.textContent = tankL() + ' L';
    tBtn.addEventListener('click', function () { var ed = $('tankEd'); if (ed) ed.classList.toggle('hidden'); });
    tRow.appendChild(tBtn);
    l2.appendChild(tRow);
    var tankEd = document.createElement('div'); tankEd.className = 'tank-ed hidden'; tankEd.id = 'tankEd';
    var tankInput = document.createElement('input');
    tankInput.className = 'set-input'; tankInput.id = 'tankInput'; tankInput.type = 'number'; tankInput.inputMode = 'decimal';
    tankInput.placeholder = '油箱容量（L）'; tankInput.value = String(tankL());
    tankEd.appendChild(tankInput);
    var chips = document.createElement('div'); chips.className = 'tank-btns';
    [45, 50, 53, 55, 58, 60].forEach(function (v) {
      var c = document.createElement('button'); c.className = 'mini-btn'; c.textContent = v + ' L';
      c.addEventListener('click', function () { tankInput.value = String(v); });
      chips.appendChild(c);
    });
    var saveBtn = document.createElement('button'); saveBtn.className = 'mini-btn'; saveBtn.textContent = '保存';
    saveBtn.addEventListener('click', function () {
      var v = parseFloat(tankInput.value);
      if (isNaN(v) || v < 20 || v > 150) { toast('油箱容量请输入 20–150 L'); return; }
      LSset('changan_tank_l', String(v));
      tBtn.textContent = v + ' L';
      tankEd.classList.add('hidden');
      if (CA.st.statusData) CA.rs(CA.st.statusData);
      toast('油箱容量已保存：' + v + ' L');
    });
    chips.appendChild(saveBtn);
    var rstBtn = document.createElement('button'); rstBtn.className = 'mini-btn'; rstBtn.textContent = '恢复 50 L';
    rstBtn.addEventListener('click', function () { tankInput.value = '50'; });
    chips.appendChild(rstBtn);
    tankEd.appendChild(chips);
    l2.appendChild(tankEd);
    var ckRow = mkRow('数据校验', '填仪表读数，对比三个来源');
    var ckBtn = document.createElement('button'); ckBtn.className = 'mini-btn'; ckBtn.textContent = '去校验';
    ckBtn.addEventListener('click', function () { CA.pane('datacheck'); });
    ckRow.appendChild(ckBtn);
    l2.appendChild(ckRow);
    hd('操作与反馈');
    var l3 = list();
    var cfRow = mkRow('二次确认', '执行控车指令前弹确认框');
    cfRow.appendChild(mkToggle('changan_confirm', true));
    l3.appendChild(cfRow);
    var ftRow = mkRow('失败提示', '操作失败时弹 toast 提示');
    ftRow.appendChild(mkToggle('changan_fail_toast', true));
    l3.appendChild(ftRow);
    hd('语音播报');
    var l4 = list();
    var vcRow = mkRow('语音播报', '用系统语音播报执行结果');
    vcRow.appendChild(mkToggle('changan_voice', false));
    l4.appendChild(vcRow);
    hd('首页显示');
    var l5 = list();
    var phRow = mkRow('360 全景', '首页显示 360 全景区');
    phRow.appendChild(mkToggle('changan_pano_home', true));
    l5.appendChild(phRow);
    hd('行车记录仪');
    var l6 = list();
    var dashRow = mkRow('行车记录仪', '手机热点直连车机查看视频/照片');
    dashRow.appendChild(mkToggle('changan_dash_on', true));
    l6.appendChild(dashRow);
    var dashEntry = mkRow('行车记录仪入口', '打开记录仪列表');
    dashEntry.id = 'dashEntryRow';
    var dashBtn = document.createElement('button'); dashBtn.className = 'mini-btn'; dashBtn.textContent = '打开';
    dashBtn.addEventListener('click', function () { CA.pane('dash'); });
    dashEntry.appendChild(dashBtn);
    l6.appendChild(dashEntry);
  }

  /* ---------- 首页 / 空调页 / 位置页 / 控车页 DOM ---------- */
  function buildHomeDom() {
    var nbTop = $('nbTop');
    if (nbTop) {
      var chip = document.createElement('div');
      chip.className = 'data-chip'; chip.id = 'dataTimeChip'; chip.textContent = '--';
      var tools = nbTop.querySelector('.nb-tools');
      if (tools) nbTop.insertBefore(chip, tools); else nbTop.appendChild(chip);
      var lpTimer = null, lpFired = false;
      chip.addEventListener('pointerdown', function () {
        lpFired = false;
        lpTimer = setTimeout(function () { lpFired = true; CA.pane('rawdata'); }, 600);
      });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) {
        chip.addEventListener(ev, function () { clearTimeout(lpTimer); });
      });
      chip.addEventListener('click', function () { if (!lpFired) CA.pane('rawdata'); });
    }
    var duo = document.querySelector('.nb-duo');
    if (duo) {
      var oc = document.createElement('div');
      oc.className = 'nb-oprec'; oc.id = 'oprecCard'; oc.setAttribute('data-goto', 'oprec'); oc.tabIndex = 0;
      oc.innerHTML = '<div class="nb-oprec-hd"><span>操作记录</span><span>›</span></div><div class="nb-oprec-latest" id="oprecLatest">暂无操作记录</div>';
      duo.appendChild(oc);
    }
    var addBar = $('addBar');
    var quick = document.createElement('div');
    quick.className = 'nb-quick'; quick.id = 'quickAc';
    quick.innerHTML = '<div class="nb-q-temp">车内温度 <span id="qTemp">--</span>°</div>' +
      '<div class="nb-q-btns">' +
      '<button class="nb-q-pow" id="qAcOn" aria-label="开空调"><svg viewBox="0 0 24 24"><path d="M12 3v8"/><path d="M6.3 6.5a8 8 0 1 0 11.4 0"/></svg></button>' +
      '<button class="nb-q-pow" id="qAcOff" aria-label="关空调"><svg viewBox="0 0 24 24"><path d="M12 3v8"/><path d="M6.3 6.5a8 8 0 1 0 11.4 0"/><path d="M4 4l16 16"/></svg></button>' +
      '</div>' +
      '<div class="nb-q-bar"><button id="qTempDown" aria-label="调低温度">−</button><span class="nb-q-set"><span id="qTempSet">24</span>°</span><button id="qTempUp" aria-label="调高温度">+</button></div>';
    if (addBar && addBar.parentNode) addBar.parentNode.insertBefore(quick, addBar);
    else if (duo && duo.parentNode) duo.parentNode.insertBefore(quick, duo.nextSibling);
    var pano = document.createElement('div');
    pano.className = 'nb-pano'; pano.id = 'panoHome';
    pano.innerHTML = '<div class="nb-pano-hd" id="panoHomeHd"><span>360 全景</span><span class="nb-pano-time" id="panoHomeTime"></span></div><div class="nb-pano-strip" id="panoHomeGrid"></div>';
    if (quick.parentNode) quick.parentNode.insertBefore(pano, quick.nextSibling);
    $('qAcOn').addEventListener('click', function () { CA.ta(true); });
    $('qAcOff').addEventListener('click', function () { CA.ta(false); });
    $('qTempDown').addEventListener('click', function () { stepTemp(-1); });
    $('qTempUp').addEventListener('click', function () { stepTemp(1); });
    var ph = $('panoHomeHd');
    if (ph) ph.addEventListener('click', function () { CA.pane('pano'); });
  }
  function buildAirDom() {
    var airSub = $('airSub');
    var hero = document.querySelector('.air-hero');
    if (airSub) {
      var seg = document.createElement('div');
      seg.className = 'seg'; seg.id = 'acChSeg';
      [['official', '官方'], ['open', '开放']].forEach(function (o) {
        var b = document.createElement('button');
        b.setAttribute('data-ch', o[0]); b.textContent = o[1];
        if (o[0] === acChannel()) b.classList.add('on');
        b.addEventListener('click', function () { setAcChannel(o[0]); });
        seg.appendChild(b);
      });
      airSub.parentNode.insertBefore(seg, airSub.nextSibling);
    }
    if (hero) {
      var step = document.createElement('div');
      step.className = 'air-step';
      step.innerHTML = '<button id="acTempDown" aria-label="调低温度">−</button><span><span id="acTemp">24</span><small> ℃</small></span><button id="acTempUp" aria-label="调高温度">+</button>';
      var st = hero.querySelector('.air-state');
      if (st) hero.insertBefore(step, st.nextSibling); else hero.appendChild(step);
      var hint = document.createElement('div');
      hint.className = 'ac-hint'; hint.id = 'acHint';
      hero.parentNode.insertBefore(hint, hero.nextSibling);
      var db = document.createElement('button');
      db.className = 'btn ghost'; db.id = 'acDiagBtn'; db.textContent = '空调诊断日志';
      db.addEventListener('click', function () { CA.pane('acdiag'); });
      hero.parentNode.insertBefore(db, hint.nextSibling);
      $('acTempDown').addEventListener('click', function () { stepTemp(-1); });
      $('acTempUp').addEventListener('click', function () { stepTemp(1); });
    }
  }
  function buildLocDom() {
    var addr = $('locAddr');
    if (addr) {
      var map = document.createElement('div');
      map.className = 'loc-map'; map.id = 'locMap';
      addr.parentNode.insertBefore(map, addr);
    }
    var grid = document.querySelector('.loc-grid');
    if (grid) {
      var cell = document.createElement('div');
      cell.className = 'loc-cell';
      cell.innerHTML = '<span>停车时长</span><b id="locParked">--</b>';
      grid.appendChild(cell);
    }
  }
  function buildCtlDom() {
    var tabs = $('ctlTabs');
    if (tabs) {
      var b = document.createElement('button');
      b.className = 'btn ghost'; b.id = 'ctlRecBtn'; b.textContent = '控车记录';
      b.addEventListener('click', function () { CA.pane('oprec'); });
      tabs.parentNode.insertBefore(b, tabs);
    }
  }

  /* ---------- 新 pane ---------- */
  function mkPane(name, title, sub) {
    var sec = document.createElement('section');
    sec.className = 'pane hidden'; sec.setAttribute('data-pane', name);
    var t = document.createElement('div'); t.className = 'page-title'; t.textContent = title;
    sec.appendChild(t);
    if (sub) { var s = document.createElement('div'); s.className = 'page-sub'; s.textContent = sub; sec.appendChild(s); }
    var app = $('app');
    if (app) app.appendChild(sec); else document.body.appendChild(sec);
    return sec;
  }
  function backBtn(sec, label, pane) {
    var b = document.createElement('button');
    b.className = 'btn ghost'; b.textContent = label;
    b.addEventListener('click', function () { CA.pane(pane); });
    sec.appendChild(b);
    return b;
  }
  function buildPanes() {
    var p = mkPane('pano', '360 全景', '车端上传到云的历史照片，不是实时拍照');
    var bar = document.createElement('div'); bar.className = 'pano-bar';
    var tm = document.createElement('span'); tm.className = 'pano-time'; tm.id = 'panoTime';
    var rf = document.createElement('button'); rf.className = 'mini-btn'; rf.id = 'panoRefresh'; rf.textContent = '刷新';
    rf.addEventListener('click', function () { loadPhotos(true); });
    bar.appendChild(tm); bar.appendChild(rf);
    p.appendChild(bar);
    var grid = document.createElement('div'); grid.className = 'pano-grid'; grid.id = 'panoGrid';
    p.appendChild(grid);
    backBtn(p, '返回首页', 'status');

    var o = mkPane('oprec', '操作记录', '最近 20 条远程指令');
    var fseg = mkSeg('oprecFilter', OPREC_FILTERS, 'all', function (v) { oprecFilter = v; renderOprec(); });
    o.appendChild(fseg);
    var obar = document.createElement('div'); obar.className = 'oprec-bar';
    var orf = document.createElement('button'); orf.className = 'mini-btn'; orf.id = 'oprecRefresh'; orf.textContent = '刷新';
    orf.addEventListener('click', function () { loadOprec(true); });
    obar.appendChild(orf);
    o.appendChild(obar);
    var olist = document.createElement('div'); olist.id = 'oprecList';
    o.appendChild(olist);
    backBtn(o, '返回首页', 'status');

    var r = mkPane('rawdata', '车况原始数据', '车况接口返回的原始字段');
    var rlist = document.createElement('div'); rlist.id = 'rawList';
    r.appendChild(rlist);
    backBtn(r, '返回首页', 'status');

    var m = mkPane('model', '自定义车模', '手动选择优先于自动识别');
    var note = document.createElement('div'); note.className = 'page-sub'; note.id = 'modelNote';
    m.appendChild(note);
    var mgrid = document.createElement('div'); mgrid.className = 'model-grid'; mgrid.id = 'modelGrid';
    m.appendChild(mgrid);
    backBtn(m, '返回设置', 'settings');

    var d = mkPane('datacheck', '数据校验', '填车上仪表或官方 App 的读数，对比三个来源');
    var fl = document.createElement('div'); fl.className = 'ck-label'; fl.textContent = '油量';
    d.appendChild(fl);
    var fin = document.createElement('input'); fin.className = 'set-input'; fin.id = 'checkFuel'; fin.type = 'number'; fin.inputMode = 'decimal'; fin.placeholder = '油量读数';
    d.appendChild(fin);
    var useg = mkSeg('checkUnitSeg', [['pct', '%'], ['liter', 'L']], 'pct', function (v) { checkUnit = v; });
    d.appendChild(useg);
    var rl = document.createElement('div'); rl.className = 'ck-label'; rl.textContent = '续航（km）';
    d.appendChild(rl);
    var rin = document.createElement('input'); rin.className = 'set-input'; rin.id = 'checkRange'; rin.type = 'number'; rin.inputMode = 'decimal'; rin.placeholder = '续航读数';
    d.appendChild(rin);
    var run = document.createElement('button'); run.className = 'btn'; run.id = 'checkRun'; run.textContent = '开始校验';
    run.addEventListener('click', runCheck);
    d.appendChild(run);
    var out = document.createElement('div'); out.id = 'checkOut';
    var emp = document.createElement('div'); emp.className = 'check-empty'; emp.textContent = '先填入仪表读数再点校验。';
    out.appendChild(emp);
    d.appendChild(out);
    backBtn(d, '返回设置', 'settings');

    var a = mkPane('acdiag', '空调诊断日志', '最近 20 条空调操作');
    var alist = document.createElement('div'); alist.id = 'diagList';
    a.appendChild(alist);
    backBtn(a, '返回空调', 'air');

    var dh = mkPane('dash', '行车记录仪', '手机开热点后直连车机 192.168.43.1:7788');
    var tseg = mkSeg('dashTypeSeg', [['1', '循环视频'], ['2', '紧急视频'], ['0', '图片']], '1', function (v) { dashState.type = parseInt(v, 10); dashLoad(true); });
    dh.appendChild(tseg);
    var dbar = document.createElement('div'); dbar.className = 'dash-bar';
    var dst = document.createElement('span'); dst.className = 'dash-status'; dst.id = 'dashStatus'; dst.textContent = '未连接';
    var drf = document.createElement('button'); drf.className = 'mini-btn'; drf.id = 'dashRefresh'; drf.textContent = '刷新';
    drf.addEventListener('click', function () { dashLoad(true); });
    dbar.appendChild(dst); dbar.appendChild(drf);
    dh.appendChild(dbar);
    var dlist = document.createElement('div'); dlist.id = 'dashList';
    dh.appendChild(dlist);
    var dmore = document.createElement('div'); dmore.className = 'dash-more'; dmore.id = 'dashMoreWrap';
    var dmoreBtn = document.createElement('button'); dmoreBtn.className = 'btn ghost'; dmoreBtn.id = 'dashMore'; dmoreBtn.textContent = '更多';
    dmoreBtn.addEventListener('click', function () { dashLoad(false); });
    dmore.appendChild(dmoreBtn);
    dh.appendChild(dmore);
    backBtn(dh, '返回设置', 'settings');

    var lb = document.createElement('div');
    lb.className = 'pano-lb hidden'; lb.id = 'panoLb';
    var lbImg = document.createElement('img'); lbImg.alt = '';
    lb.appendChild(lbImg);
    lb.addEventListener('click', function () { lb.classList.add('hidden'); });
    document.body.appendChild(lb);
  }

  /* ---------- 钩子：app.js 通过 window.CA209 调用 ---------- */
  function onPane(name) {
    if (name === 'pano') loadPhotos(false);
    else if (name === 'oprec') loadOprec(true);
    else if (name === 'rawdata') renderRaw();
    else if (name === 'model') renderModel();
    else if (name === 'acdiag') renderDiag();
    else if (name === 'dash') { if (!dashItems.length) dashLoad(true); }
    else if (name === 'location') { renderTiles(); renderParked(); }
    else if (name === 'air') { paintAcTemp(); paintChannel(); }
  }
  function onLoc() { renderTiles(); renderParked(); }
  function onTrips() { renderParked(); }
  function bindHomeToggles() {
    var rc = $('rangeCard');
    if (rc) rc.addEventListener('click', function () {
      LSset('changan_range_mode', (LSget('changan_range_mode') || 'range') === 'range' ? 'trip' : 'range');
      if (CA.st.statusData) CA.rs(CA.st.statusData);
    });
    var st = $('statTemp');
    if (st) st.addEventListener('click', function () {
      LSset('changan_temp_mode', (LSget('changan_temp_mode') || 'out') === 'out' ? 'in' : 'out');
      if (CA.st.statusData) CA.rs(CA.st.statusData);
    });
  }

  /* ---------- 挂载 ---------- */
  window.CA209 = {
    wrapCall: wrapCall,
    fuelSrc: fuelSrc,
    tempDisp: tempDisp,
    onStatus: onStatus,
    onPane: onPane,
    onLoc: onLoc,
    onTrips: onTrips
  };
  function init() {
    safe(buildCss);
    safe(buildHomeDom);
    safe(buildAirDom);
    safe(buildLocDom);
    safe(buildCtlDom);
    safe(buildPanes);
    safe(injectSettings);
    safe(bindHomeToggles);
    safe(applyPanoHome);
    safe(applyDashEntry);
    safe(paintAcTemp);
    safe(paintChannel);
    safe(paintSrcSegs);
  }
  init();
})();
