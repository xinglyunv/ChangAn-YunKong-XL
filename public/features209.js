/* 长安远程 2.1.0 功能模块 —— A/B/C/布局四批共 20 项。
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
  /* 控车整单总时限 30 秒：controlExecute 占约 20 秒，操作记录轮询占剩余约 10 秒。
     超时时以 _raceTimeout 标记拒绝，底层请求继续跑但不再等它，绝不让界面转圈几分钟。 */
  var CTRL_TOTAL_MS = 30000;
  var CTRL_TIMEOUT_MSG = '控制超时，请检查网络后重试';
  function raceMs(p, ms) {
    if (ms <= 0) { var e0 = new Error('timeout'); e0._raceTimeout = true; return Promise.reject(e0); }
    return new Promise(function (resolve, reject) {
      var done = false;
      var t = setTimeout(function () { if (!done) { done = true; var e = new Error('timeout'); e._raceTimeout = true; reject(e); } }, ms);
      p.then(function (v) { if (!done) { done = true; clearTimeout(t); resolve(v); } },
             function (e) { if (!done) { done = true; clearTimeout(t); reject(e); } });
    });
  }
  var toastTimer = null;
  function toast(msg) {
    var t = $('toast'); if (!t) return;
    t.style.color = '#fff'; t.style.background = 'rgba(28,30,36,.96)';
    t.textContent = msg; t.classList.remove('hidden'); t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }
  function safe(fn) { try { fn(); } catch (e) {} }
  function flatten(obj, out, prefix) {
    out = out || {}; prefix = prefix || '';
    if (!obj || typeof obj !== 'object') return out;
    Object.keys(obj).forEach(function (k) {
      var v = obj[k], key = (prefix + k).toLowerCase();
      if (v && typeof v === 'object' && !Array.isArray(v)) { flatten(v, out, prefix + k + '.'); out[key] = v; }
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
      '.data-chip{font-size:11px;color:var(--t2);padding:5px 10px;border-radius:100px;background:var(--cd);border:1px solid var(--cb);cursor:pointer;white-space:nowrap;max-width:96px;overflow:hidden;text-overflow:ellipsis;flex:none}',
      '.nb-range{cursor:pointer}',
      '.nb-quick{margin-top:10px;background:var(--cd);border:1px solid var(--cb);border-radius:24px;padding:10px 14px;position:relative;backdrop-filter:blur(16px) saturate(1.3);-webkit-backdrop-filter:blur(16px) saturate(1.3);box-shadow:inset 0 1px 0 rgba(255,255,255,.09),0 3px 12px rgba(0,0,0,.14)}',
      '.nb-q-row1{display:flex;align-items:center;justify-content:space-between;gap:10px}',
      '.nb-q-temp{font-size:15px;font-weight:600}',
      '.nb-q-btns{display:flex;gap:8px;flex:none}',
      '.nb-q-pow{width:40px;height:40px;border-radius:50%;background:var(--cd);border:1px solid var(--cb);color:var(--tx);display:grid;place-items:center;cursor:pointer}',
      '.nb-q-pow svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}',
      '.nb-q-pow.on{background:rgba(36,86,230,.22);border-color:rgba(36,86,230,.5)}',
      '.nb-q-div{height:1px;background:var(--cb);margin:10px 0 8px}',
      '.nb-q-bar{display:flex;align-items:center;justify-content:space-between;background:var(--cd);border:1px solid var(--cb);border-radius:999px;padding:2px 6px}',
      '.nb-q-bar button{width:36px;height:36px;border-radius:50%;background:none;border:0;color:var(--tx);font-size:22px;cursor:pointer}',
      '.nb-q-set{font-size:20px;font-weight:700;font-variant-numeric:tabular-nums}',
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
      '.pano-fail{display:grid;place-items:center;font-size:12px;color:var(--t3);padding:12px;text-align:center}',
      '.raw-diag-hd{font-size:13px;font-weight:600;margin:4px 0 8px}',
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
      '.dash-more.show{display:block}',
      '.tab-cap{position:absolute;top:6px;height:calc(100% - 12px);border-radius:999px;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.18);backdrop-filter:blur(12px) saturate(1.4);-webkit-backdrop-filter:blur(12px) saturate(1.4);box-shadow:inset 0 1px 0 rgba(255,255,255,.22);pointer-events:none;z-index:0}',
      '.lt .tab-cap{background:rgba(255,255,255,.6);border-color:rgba(0,0,0,.08);box-shadow:inset 0 1px 0 rgba(255,255,255,.75)}',
      '#tabbar button{position:relative;z-index:1}',
      '[data-pane="status"]{position:relative}',
      '.nb-compact{font-size:12px;color:var(--t2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:20vw;opacity:0;transition:opacity .2s ease;flex:none}',
      '#fuelHero{transform-origin:top center;will-change:transform,opacity;position:relative}',
      '.sk-wrap{position:absolute;top:0;left:0;right:0;z-index:5;pointer-events:none;transition:opacity .3s ease}',
      '.sk{position:relative;overflow:hidden;background:var(--cd);border:1px solid var(--cb);border-radius:24px}',
      '.sk::after{content:"";position:absolute;top:0;bottom:0;width:45%;background:linear-gradient(90deg,transparent,rgba(255,255,255,.2),transparent);animation:sksw 1.2s linear infinite}',
      '.lt .sk::after{background:linear-gradient(90deg,transparent,rgba(0,0,0,.07),transparent)}',
      '@keyframes sksw{from{transform:translateX(-130%)}to{transform:translateX(300%)}}',
      '.sk i{display:block;background:var(--cb);border-radius:8px}',
      '.sk-hero{height:132px;padding:16px;margin-top:6px}',
      '#panoShoot{margin-left:8px}',
      '.feat-card{background:var(--cd);border:1px solid var(--cb);border-radius:24px;padding:14px;margin-top:10px;cursor:pointer;box-shadow:inset 0 1px 0 rgba(255,255,255,.09),0 3px 12px rgba(0,0,0,.14)}',
      '.feat-hd{display:flex;align-items:center;justify-content:space-between;font-size:14px;font-weight:700}',
      '.feat-hd span:last-child{color:var(--t3);font-weight:400}',
      '.feat-sub{font-size:12px;color:var(--t2);margin-top:8px;line-height:1.6}',
      '.feat-sub b{color:var(--tx)}',
      '.feat-thumb{width:100%;height:120px;object-fit:cover;border-radius:14px;margin-top:10px;display:block;background:var(--cd)}',
      '.feat-sec{font-size:12px;color:var(--t3);margin:20px 2px 8px}',
      '.feat-row{display:flex;align-items:center;gap:12px;background:var(--cd);border:1px solid var(--cb);border-radius:15px;padding:12px 14px;margin-bottom:8px;cursor:pointer}',
      '.feat-ico{width:34px;height:34px;flex:none;display:grid;place-items:center;color:var(--t2)}',
      '.feat-ico svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}',
      '.feat-txt{flex:1;min-width:0}',
      '.feat-txt b{display:block;font-size:13.5px;font-weight:600}',
      '.feat-txt span{display:block;font-size:11.5px;color:var(--t3);margin-top:3px}',
      '.feat-go{color:var(--t3);font-size:17px;flex:none}',
      '.feat-2{display:flex;gap:8px;margin-top:10px}',
      '.feat-2 .feat-rec{flex:1;min-width:0;background:var(--cd);border:1px solid var(--cb);border-radius:12px;padding:8px 10px;font-size:12px;line-height:1.5}',
      '.feat-2 .feat-rec b{display:block;font-size:12.5px}',
      '.feat-2 .feat-rec span{color:var(--t3);font-size:11px}',
      '.raw-cn{color:var(--tx)}',
      '.raw-en{color:var(--t3);font-size:11px;margin-left:6px}',
      '.sheet-scrim{position:fixed;inset:0;z-index:90;background:rgba(0,0,0,.45);opacity:0;pointer-events:none;transition:opacity .25s ease}',
      '.sheet-scrim.show{opacity:1;pointer-events:auto}',
      '.sheet{position:fixed;left:50%;bottom:0;z-index:91;width:min(480px,100vw);height:92vh;height:92dvh;background:var(--panel);border:1px solid var(--cb);border-bottom:0;border-radius:24px 24px 0 0;box-shadow:0 -12px 40px rgba(0,0,0,.4);display:flex;flex-direction:column;will-change:transform;transform:translate(-50%,100%)}',
      '.sheet-grip{padding:10px 0 4px;cursor:grab;flex:none;display:grid;place-items:center;touch-action:none}',
      '.sheet-grip i{width:40px;height:5px;border-radius:99px;background:var(--cb)}',
      '.sheet-hd{display:flex;align-items:center;justify-content:space-between;padding:6px 18px 10px;flex:none;touch-action:none}',
      '.sheet-hd b{font-size:16px}',
      '.sheet-x{width:30px;height:30px;border-radius:50%;border:1px solid var(--cb);background:var(--cd);color:var(--t2);font-size:15px;cursor:pointer}',
      '.sheet-body{flex:1;overflow-y:auto;padding:0 18px 24px;-webkit-overflow-scrolling:touch;touch-action:pan-y}',
      '.sheet-body .pano-grid{margin-top:0}',
      '#toast{color:#fff!important;background:rgba(28,30,36,.96)!important}',
      '#toast lord-icon{width:20px;height:20px;flex:none;vertical-align:-4px;margin-right:6px}'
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
  var panoInitDone = false;
  function onStatus(flat) {
    var d = normData(flat);
    setText('dataTimeChip', fmtTimeMs(parseTime(d.time)));
    setText('qTemp', isNaN(d.tempIn) ? '--' : String(d.tempIn));
    // 首次登录成功后拉一次全景照片，供首页 360 区与功能卡用（只拉一次，后续靠进页/手动刷新）。
    if (!panoInitDone && CA.st.carId) { panoInitDone = true; loadPhotos(false); }
    var cpt = $('nbCompact');
    if (cpt) { var nm = ($('carName') || {}).textContent || ''; var pc = pickFuel(d); cpt.textContent = nm + (isNaN(pc) ? '' : ' · 油量 ' + Math.round(pc) + '%'); }
    if (!LSget('changan_ac_temp')) {
      var at = numVal(getField(flat, ['actemp', 'airtemperature', 'acsettemp', 'settemp']));
      if (!isNaN(at) && at >= 18 && at <= 32) { LSset('changan_ac_temp', String(Math.round(at))); paintAcTemp(); }
    }
    paintQuickPow();
    paintFeatAc();
    paintFeatRaw(flat);
    skHide();
  }

  /* ---------- 语音播报 C3 + 空调诊断日志 B3 ---------- */
  var diagLog = [];
  function pushDiag(text) {
    var d = new Date();
    function p(n) { return (n < 10 ? '0' : '') + n; }
    diagLog.unshift(p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + ' ' + text);
    if (diagLog.length > 20) diagLog.length = 20;
  }
  /* 诊断日志小口（与 changan-direct.js 同款）：只记步骤与状态枚举，不记 PIN/token。 */
  function ulog(cat, msg) {
    try {
      var U = window.CAULOG;
      if (!U || !U.log) return;
      var m = msg;
      if (U.scrub) { try { m = U.scrub(m); } catch (e) {} }
      U.log(cat, m);
    } catch (e) {}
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
  var CMD_LABEL = { LockDoor: '锁车', UnLockDoor: '解锁', OpenWindow: '开窗', CloseWindow: '关窗', WindowSlit: '留缝', SkyWindowLiftUp: '天窗翘起', OpenDormer: '开天窗', CloseDormer: '关天窗', RemoteSearchCar: '寻车', OpenEngine: '启动', CloseEngine: '熄火', FlashLight: '闪灯', openAir: '开空调', closeAir: '关空调', photograph: '车外拍照' };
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
  async function waitRecord(cmd, t0, deadline) {
    var target = normCmd(cmd);
    var label = CMD_LABEL[cmd] || '';
    var fails = 0;
    var hitLogged = false;
    var end = Date.now() + 15000;
    if (deadline && deadline < end) end = deadline;
    while (Date.now() < end) {
      var res = null;
      try { res = await raceMs(CA.call('oprec', { carId: CA.st.carId }), end - Date.now()); } catch (e) { res = null; }
      if (!res || !res.ok || !Array.isArray(res.list)) {
        fails++;
        if (fails >= 2) { ulog('ctrl', 'waitRecord ' + cmd + ' oprec 失败 ' + fails + ' 次 verdict=null'); return null; }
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
            if (cmd === 'photograph' && !hitLogged) { hitLogged = true; ulog('ctrl', 'waitRecord photograph 命中 status=' + (st || '') + ' desc=' + (ds || '')); }
            if (st === 'Completed') { ulog('ctrl', 'waitRecord ' + cmd + ' verdict=成功 oprec 失败 ' + fails + ' 次'); return { ok: true, rec: hit }; }
            if (st && !REC_PENDING.test(st)) { ulog('ctrl', 'waitRecord ' + cmd + ' verdict=失败 ' + (ds || REC_CN[st] || st) + ' oprec 失败 ' + fails + ' 次'); return { ok: false, reason: ds || REC_CN[st] || st, rec: hit }; }
          }
        }
      }
      var left = end - Date.now();
      if (left > 0) await sleep(left < 700 ? left : 700);
    }
    ulog('ctrl', 'waitRecord ' + cmd + ' oprec 失败 ' + fails + ' 次 verdict=timeout');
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
    try { res = await CA.call('air', { carId: extra.carId, open: open, channel: chan, temp: temp, pin: pin }, { _w: 1, _verified: !!(opts && opts._verified) }); }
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
    var deadline = t0 + CTRL_TOTAL_MS;
    var res;
    // 底层 promise 单独记一份结果：race 超时时它可能刚好在时限边上返回了“已下发”。
    var ctrlP = CA.call('control', extra, { _w: 1, _verified: !!(opts && opts._verified) });
    var ctrlDone = null, ctrlErr = null;
    ctrlP.then(function (r) { ctrlDone = r; }, function (e) { ctrlErr = e; });
    try {
      // 校验弹窗开着时不计控车时限：用户发码输码常超 30 秒，时限先炸会
      // 报控制超时、弹窗里校验完指令又迟到执行。弹窗关后给足整单时限。
      res = await (async function () {
        while (true) {
          if (ctrlDone) return ctrlDone;
          if (ctrlErr) throw ctrlErr;
          if (CA.vp && CA.vp()) { deadline = Date.now() + CTRL_TOTAL_MS; await sleep(200); continue; }
          if (Date.now() >= deadline) { var te = new Error('timeout'); te._raceTimeout = true; throw te; }
          await sleep(100);
        }
      })();
    }
    catch (e) {
      if (e && e._raceTimeout) {
        // race 炸了不等于指令没下发：底层 controlExecute 可能刚好在时限边上
        // 返回了“已下发”，再等最多 1.5 秒；等到了按“已下发”走操作记录确认，
        // 不报“控制超时”硬失败；等不到才是真超时。
        var gEnd = Date.now() + 1500;
        while (!ctrlDone && !ctrlErr && Date.now() < gEnd) await sleep(100);
        if (ctrlDone && ctrlDone.ok && (ctrlDone.result === '已下发' || ctrlDone._uncertain)) {
          ulog('ctrl', 'wrapControl ' + cmd + ' race 超时但底层已下发 verdict=已下发');
          res = ctrlDone;
        } else {
          ulog('ctrl', 'wrapControl ' + cmd + ' race 超时 verdict=控制超时' + (ctrlErr ? ' 底层错：' + (ctrlErr.message || '') : ''));
          res = { ok: false, message: CTRL_TIMEOUT_MSG };
        }
      } else {
        ulog('ctrl', 'wrapControl ' + cmd + ' race 失败 ' + (e && e.message || ''));
        res = { ok: false, message: (e && e.message) || '执行失败' };
      }
    }
    if (!res.ok) return res;
    var rec = await waitRecord(cmd, t0, deadline);
    if (rec === 'timeout' || rec === null) { ulog('ctrl', 'wrapControl ' + cmd + ' waitRecord verdict=' + rec); speak(label + '已下发'); return res; }
    if (rec.ok) { res._verdict = '成功'; res._verdictOk = true; ulog('ctrl', 'wrapControl ' + cmd + ' verdict=成功'); speak(label + '成功'); }
    else { res._verdict = rec.reason; res._verdictOk = false; ulog('ctrl', 'wrapControl ' + cmd + ' verdict=失败 ' + rec.reason); speak(label + '失败'); }
    return res;
  }

  /* ---------- 空调 UI：B1 温度加减 / B2 通道切换 / B3 诊断 ---------- */
  function acTemp() { var t = parseInt(LSget('changan_ac_temp') || '24', 10); return (t >= 18 && t <= 32) ? t : 24; }
  function acChannel() { return LSget('changan_ac_channel') === 'official' ? 'official' : 'open'; }
  function paintAcTemp() { setText('acTemp', String(acTemp())); setText('airSetTemp', String(acTemp())); setText('qTempSet', String(acTemp())); setText('shAcTemp', String(acTemp())); paintFeatAc(); }
  function paintQuickPow() { var on = $('qAcOn'), off = $('qAcOff'); if (on) on.classList.toggle('on', !!CA.st.airOn); if (off) off.classList.toggle('on', !CA.st.airOn); var son = $('shAcOn'), soff = $('shAcOff'); if (son) son.classList.toggle('on', !!CA.st.airOn); if (soff) soff.classList.toggle('on', !CA.st.airOn); paintFeatAc(); }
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
    var ch = acChannel();
    ['acChSeg', 'shAcChSeg'].forEach(function (id) {
      var seg = $(id); if (!seg) return;
      var btns = seg.querySelectorAll('button');
      for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].getAttribute('data-ch') === ch);
    });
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
  var panoCacheAt = 0;
  var panoLoading = false;
  // 图片 URL 只记协议+host 进诊断日志，绝不记完整 URL/query（可能含 token）。
  function panoHost(url) { try { var u = new URL(url); return u.protocol + '//' + u.host; } catch (e) { return ''; } }
  // 图片裂图兜底：先换另一类地址（缩略图↔原图）重试一次，再失败才隐藏裂图、显示“照片加载失败”。
  // 失败日志记字段名+协议+host，绝不记完整 URL/query。
  function panoErr(img, url, key) {
    ulog('pano', '图片加载失败 key=' + (key || '?') + ' ' + panoHost(url));
    img.style.display = 'none';
    var p = img.parentNode;
    if (p && !p.querySelector('.pano-fail')) {
      var s = document.createElement('span'); s.className = 'pano-fail'; s.textContent = '照片加载失败';
      if (p.id === 'panoLb') s.style.color = '#fff';
      p.appendChild(s);
    }
  }
  function panoImg(img, primary, primaryKey, fallback, fallbackKey) {
    img.dataset.panoRetry = '';
    img.onerror = function () {
      if (fallback && fallback !== primary && !img.dataset.panoRetry) {
        img.dataset.panoRetry = '1';
        ulog('pano', '图片加载失败换地址重试 key=' + (primaryKey || '?') + ' ' + panoHost(primary) + ' -> key=' + (fallbackKey || '?') + ' ' + panoHost(fallback));
        img.style.display = '';
        img.src = fallback;
        return;
      }
      panoErr(img, img.dataset.panoRetry ? fallback : primary, img.dataset.panoRetry ? fallbackKey : primaryKey);
    };
    img.src = primary;
  }
  // 一条记录 = 一张照片：缩略图字段供网格显示，原图字段供点开大图，两地址保留在同一条目。
  var PANO_THUMB_KEYS = ['thumbnail', 'thumb', 'previewurl', 'thumburl', 'thumbnailurl', 'smallurl', 'preview'];
  var PANO_FULL_KEYS = ['url', 'imageurl', 'fileurl', 'mediaurl', 'photourl', 'picurl', 'downloadurl', 'imgurl', 'bigurl', 'originalurl', 'largeurl'];
  var PANO_DIR_LABEL = { F: '前', D: '左', R: '后', P: '右' };
  function parsePano(data) {
    var out = [], seen = {};
    function timeOf(o) {
      if (!o || typeof o !== 'object') return '';
      var ks = ['createTime', 'time', 'shootTime', 'uploadTime', 'captureTime'];
      for (var i = 0; i < ks.length; i++) { var v = o[ks[i]]; if (v !== undefined && v !== null && v !== '') return v; }
      return '';
    }
    function dirOf(o) {
      var ks = ['dir', 'direction', 'camera', 'cameraType', 'position', 'side'];
      for (var i = 0; i < ks.length; i++) {
        var v = o[ks[i]];
        if (typeof v !== 'string' || !v) continue;
        var s = v.trim().toUpperCase();
        if (PANO_DIR_LABEL[s]) return s;
        if (/FRONT|FORWARD/.test(s)) return 'F';
        if (/LEFT/.test(s)) return 'D';
        if (/REAR|BACK/.test(s)) return 'R';
        if (/RIGHT/.test(s)) return 'P';
      }
      var name = o.fileName || o.filename || o.name || '';
      var m = typeof name === 'string' && name.match(/(?:^|[_\-\/])([FDRP])(?:[_\-.]|$)/i);
      return m ? m[1].toUpperCase() : '';
    }
    function walk(node, t) {
      if (!node) return;
      if (Array.isArray(node)) { for (var i = 0; i < node.length; i++) walk(node[i], t); return; }
      if (typeof node !== 'object') return;
      var tt = timeOf(node) || t;
      var keys = Object.keys(node);
      var thumb = '', thumbKey = '', full = '', fullKey = '';
      for (var j = 0; j < keys.length; j++) {
        var k = keys[j], v = node[k], kl = k.toLowerCase();
        var isThumb = PANO_THUMB_KEYS.indexOf(kl) !== -1, isFull = PANO_FULL_KEYS.indexOf(kl) !== -1;
        if ((isThumb || isFull) && typeof v === 'string' && v) {
          if (v.indexOf('http') === 0) {
            if (isThumb && !thumb) { thumb = v; thumbKey = k; }
            if (isFull && !full) { full = v; fullKey = k; }
          }
          // 无 http 前缀的值先记日志再定补全规则，不猜域名、不拼 URL。
          else if (/\.(jpg|jpeg|png|webp)(\?|$)/i.test(v)) ulog('pano', '相对路径图片值未补全 key=' + k + ' len=' + v.length);
        }
      }
      if (thumb || full) {
        var url = full || thumb, th = thumb || full;
        if (!seen[url] && !seen[th]) {
          seen[url] = 1; seen[th] = 1;
          out.push({ url: url, thumb: th, urlKey: fullKey || thumbKey, thumbKey: thumbKey || fullKey, time: tt, dir: dirOf(node) });
        }
      }
      // 嵌套结构继续递归（包装层/分组层），同地址靠 seen 去重，不会把一条记录数两遍。
      for (var n = 0; n < keys.length; n++) {
        var nv = node[keys[n]];
        if (nv && typeof nv === 'object') walk(nv, tt);
      }
    }
    walk(data, '');
    var dirOrder = { F: 0, D: 1, R: 2, P: 3 };
    out.sort(function (a, b) {
      var ta = parseTime(a.time), tb = parseTime(b.time);
      if (isNaN(ta)) ta = 0; if (isNaN(tb)) tb = 0;
      if (tb !== ta) return tb - ta;
      var da = dirOrder[a.dir] === undefined ? 9 : dirOrder[a.dir];
      var db = dirOrder[b.dir] === undefined ? 9 : dirOrder[b.dir];
      return da - db;
    });
    return out;
  }
  async function loadPhotos(force) {
    // 空数组不视为有效缓存（之前空缓存会短路粘滞，永远不再拉）；仅非空且 60 秒内才短路。
    if (!force && panoCache && panoCache.length && Date.now() - panoCacheAt < 60000) { renderPano(); return; }
    var grid = $('panoGrid');
    if (grid && !panoCache) grid.innerHTML = '<div class="pano-empty">正在读取照片…</div>';
    if (!CA.st.carId) { if (grid) grid.innerHTML = '<div class="pano-empty">未绑定车辆</div>'; setPanoHomeEmpty('未绑定车辆'); return; }
    if (panoLoading) return;
    panoLoading = true;
    try {
      var res = await CA.call('pano', { carId: CA.st.carId });
      if (!res.ok) throw new Error(res.message || '全景照片读取失败');
      var raw = res.data, rawN = Array.isArray(raw) ? raw.length : (raw && typeof raw === 'object' ? Object.keys(raw).length : 0);
      panoCache = parsePano(raw);
      panoCacheAt = Date.now();
      var first = (panoCache[0] || {}).url || '';
      ulog('pano', '取图 ok 返回条数=' + rawN + ' 解析后=' + panoCache.length + ' 首条=' + (panoHost(first) || '无'));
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
      if (!list.length) { grid.innerHTML = '<div class="pano-empty">没有读到照片。点「车外拍照」现拍一张，拍完这里就能看到。</div>'; }
      list.forEach(function (it) {
        var cell = document.createElement('div'); cell.className = 'pano-cell';
        var img = document.createElement('img'); img.alt = '';
        panoImg(img, it.thumb || it.url, it.thumbKey, it.url, it.urlKey);
        img.addEventListener('click', function () { openPanoLb(it); });
        cell.appendChild(img);
        var label = (PANO_DIR_LABEL[it.dir] ? PANO_DIR_LABEL[it.dir] + ' · ' : '') + (it.time ? fmtTimeMs(parseTime(it.time)) : '');
        if (label) { var sp = document.createElement('span'); sp.textContent = label; cell.appendChild(sp); }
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
        var img = document.createElement('img'); img.alt = '';
        panoImg(img, it.thumb || it.url, it.thumbKey, it.url, it.urlKey);
        img.addEventListener('click', function () { CA.pane('pano'); });
        home.appendChild(img);
      });
    }
    var ht = $('panoHomeTime');
    if (ht) ht.textContent = list.length ? ('最新 ' + fmtTimeMs(parseTime(list[0].time))) : '';
    paintFeatPano();
    renderSheetPano();
  }
  function openPanoLb(it) {
    var lb = $('panoLb'); if (!lb) return;
    var img = lb.querySelector('img');
    var fail = lb.querySelector('.pano-fail'); if (fail) fail.remove();
    if (img) {
      img.style.display = '';
      if (it && typeof it === 'object') panoImg(img, it.url, it.urlKey, it.thumb, it.thumbKey);
      else panoImg(img, it, '', '', '');
    }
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
  function renderOprecInto(box, filter) {
    if (!box) return;
    var list = oprecCache.filter(function (r) { return filter === 'all' || oprecCat(r) === filter; });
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
  function renderOprec() { renderOprecInto($('oprecList'), oprecFilter); renderOprecInto($('shOprecList'), shOprecFilter); }
  function updateOprecCard() { paintFeatOprec(); }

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
  var RAW_CN = { remainingfuel: '剩余油量', fuelleftover: '剩余油量（升）', remainedoilmile: '续航里程', fuelconsumption100km: '百公里油耗', ignitecumulativeoil: '点火累计油耗', ignitecumulativemileage: '点火累计里程', totalodometer: '总里程', vehicletemperature: '车内温度', environmentaltemp: '车外温度', lftyrepressure: '左前胎压', rftyrepressure: '右前胎压', lrtyrepressure: '左后胎压', rrtyrepressure: '右后胎压', enginewatertemp: '水温', batteryvoltage: '电瓶电压', airconditioningsettemperature: '空调设定温度', frontreqwindlevel: '空调风量挡位', gcjlng: '经度', gcjlat: '纬度', gpsspeed: '车速', windowstatus: '车窗状态', enginestatus: '发动机状态', enginespeed: '发动机转速', engine: '发动机状态', remotengine: '发动机状态', remoteenginestatus: '发动机状态', locked: '锁止状态', lockstatus: '锁状态', doorlockstatus: '门锁状态', diverwindow: '左前窗（diver）', skywindow: '天窗', skywindowsstatus: '天窗状态', skywindowstatus: '天窗状态', dormerstatus: '天窗状态', frontleftwindowstatus: '左前窗状态', frontrightwindowstatus: '右前窗状态', rearleftwindowstatus: '左后窗状态', rearrightwindowstatus: '右后窗状态', frontleftdoorwindowstatus: '左前窗状态', frontrightdoorwindowstatus: '右前窗状态', rearleftdoorwindowstatus: '左后窗状态', rearrightdoorwindowstatus: '右后窗状态', gear: '挡位', gearstatus: '挡位', gearposition: '挡位', parkstatus: '驻车状态', handbrake: '手刹', epb: '电子手刹', epbstatus: '电子手刹状态', parkbrake: '驻车制动', parkingbrake: '驻车制动', updatetime: '数据时间' };
  function rawRow(k, v) {
    var txt = (v && typeof v === 'object') ? JSON.stringify(v) : String(v);
    var div = document.createElement('div'); div.className = 'raw-item';
    var a = document.createElement('span');
    var cn = RAW_CN[k];
    if (cn) { var c = document.createElement('span'); c.className = 'raw-cn'; c.textContent = cn; a.appendChild(c); var e = document.createElement('span'); e.className = 'raw-en'; e.textContent = k; a.appendChild(e); }
    else a.textContent = k;
    var b = document.createElement('b'); b.textContent = txt;
    div.appendChild(a); div.appendChild(b);
    return div;
  }
  // 状态诊断（2.1.8）：原始数据页顶部逐项列出锁/发动机/窗/天窗/挡位/驻车
  // 命中的真实 key 与值、未命中的候选 key，供用户截图确认真实字段名。
  // 驻车目前全仓没有任何挡位/驻车制动/手刹/EPB 代码，岁岁长安网页层同样
  // 没有对应字段——这里只列命中情况，不编字段、不编状态。
  var DIAG_ITEMS = [
    ['锁', ['driverdoorlock', 'passengerdoorlock', 'rearleftdoorlock', 'rearrightdoorlock', 'locked', 'lockstatus', 'doorlockstatus']],
    ['发动机状态', ['enginestatus', 'engine', 'remotengine', 'remoteenginestatus']],
    ['发动机转速', ['enginespeed']],
    ['在线', ['online', 'isonline', 'caronline', 'vehicleonline', 'terminalonline']],
    ['数据时间', ['updatetime', 'datatime', 'collecttime', 'timestamp', 'gpstime', 'time']],
    ['车速', ['speed', 'gpsspeed']],
    ['电瓶电压', ['batteryvoltage']],
    ['水温', ['enginewatertemp']],
    ['点火累计里程', ['ignitecumulativemileage']],
    ['车窗', ['windowstatus', 'frontleftwindow', 'frontrightwindow', 'rearleftwindow', 'rearrightwindow', 'driverwindow', 'diverwindow', 'frontleftdoorwindow', 'frontrightdoorwindow']],
    ['天窗', ['sunroof', 'skywindow', 'skywindowsstatus', 'skywindowstatus', 'dormerstatus', 'dormer', 'skylight']],
    ['挡位', ['gear', 'gearstatus', 'gearposition', 'shiftposition']],
    ['驻车', ['parkstatus', 'park', 'parking', 'handbrake', 'epb', 'parkbrake', 'parkingbrake', 'epbstatus']]
  ];
  function diagFind(flat, cands) {
    var keys = Object.keys(flat);
    for (var i = 0; i < cands.length; i++) {
      for (var j = 0; j < keys.length; j++) {
        if (keys[j] === cands[i] || keys[j].slice(-(cands[i].length + 1)) === '.' + cands[i]) return { k: keys[j], v: flat[keys[j]] };
      }
    }
    return null;
  }
  function renderDiagInto(box, flat) {
    var hd = document.createElement('div'); hd.className = 'raw-diag-hd'; hd.textContent = '状态诊断（截图确认真实字段名）';
    box.appendChild(hd);
    DIAG_ITEMS.forEach(function (it) {
      var hit = diagFind(flat, it[1]);
      var div = document.createElement('div'); div.className = 'raw-item';
      var a = document.createElement('span'); a.textContent = it[0];
      var b = document.createElement('b');
      b.textContent = hit ? (hit.k + ' = ' + String(hit.v)) : ('未命中，候选：' + it[1].join('、'));
      div.appendChild(a); div.appendChild(b);
      box.appendChild(div);
    });
  }
  function renderRawInto(box) {
    if (!box) return;
    var flat = flatten(CA.st.statusData || {});
    var keys = Object.keys(flat).sort();
    box.innerHTML = '';
    if (!keys.length) { box.innerHTML = '<p class="muted">暂无车况数据，先回首页刷新</p>'; return; }
    renderDiagInto(box, flat);
    keys.forEach(function (k) { box.appendChild(rawRow(k, flat[k])); });
  }
  function renderRaw() { renderRawInto($('rawList')); renderRawInto($('shRawList')); }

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
  /* 保活开关重画函数：injectSettings 里赋值，CA209.vaultPaint 对外暴露，
     打开设置页（onPane('settings')）与 CATV 迟到时都会重画一次真实状态。 */
  var vaultPaintFn = null;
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
    hd('登录保活');
    var lV = list();
    var vRow = mkRow('服务端保活登录', '打开后，登录凭证会加密存在服务器上，服务器定时帮你刷新，App 关多久都不会掉登录；关闭后服务器会删掉凭证');
    var vBtn = document.createElement('button'); vBtn.className = 'mini-btn';
    function vPaint() { vBtn.textContent = (window.CATV && window.CATV.on()) ? '开' : '关'; }
    vaultPaintFn = vPaint;
    vBtn.addEventListener('click', async function () {
      var V = window.CATV;
      if (!V) { toast('保活模块未加载'); return; }
      if (V.on()) { await V.disable(); vPaint(); return; }
      if (!LSget('changan_token')) { toast('请先登录'); return; }
      var r = await V.enable();
      if (r && r.ok) { vPaint(); toast('服务端保活已开启'); }
      else if (r && r.reason === 'dead') { vPaint(); toast('登录已过期，请重新登录一次'); }
      else { vPaint(); toast('服务器暂时连不上，稍后再试'); }
    });
    vPaint();
    // CATV 是外链 tokenvault.js，CDN 慢到时首次画可能是“关”：轮询等它就绪再画一次；
    // 打开设置页时 onPane('settings') 也会重画一次真实状态。
    if (!window.CATV) {
      var vTries = 0;
      (function vRetry() {
        vPaint();
        if (!window.CATV && ++vTries < 10) setTimeout(vRetry, 250);
      })();
    }
    vRow.appendChild(vBtn);
    lV.appendChild(vRow);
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
      var cpt = document.createElement('span');
      cpt.className = 'nb-compact'; cpt.id = 'nbCompact';
      if (tools) nbTop.insertBefore(cpt, tools); else nbTop.appendChild(cpt);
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
    var addBar = $('addBar');
    var quick = document.createElement('div');
    quick.className = 'nb-quick'; quick.id = 'quickAc';
    quick.innerHTML = '<div class="nb-q-row1"><div class="nb-q-temp">车内温度 <span id="qTemp">--</span>°</div>' +
      '<div class="nb-q-btns">' +
      '<button class="nb-q-pow" id="qAcOn" aria-label="开空调"><svg viewBox="0 0 24 24"><path d="M12 3v8"/><path d="M6.3 6.5a8 8 0 1 0 11.4 0"/></svg></button>' +
      '<button class="nb-q-pow" id="qAcOff" aria-label="关空调"><svg viewBox="0 0 24 24"><path d="M12 3v8"/><path d="M6.3 6.5a8 8 0 1 0 11.4 0"/><path d="M4 4l16 16"/></svg></button>' +
      '</div></div>' +
      '<div class="nb-q-div"></div>' +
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
    var p = mkPane('pano', '360 全景', '点「车外拍照」现拍一张，拍完传上云这里就能看到');
    var bar = document.createElement('div'); bar.className = 'pano-bar';
    var tm = document.createElement('span'); tm.className = 'pano-time'; tm.id = 'panoTime';
    var sh = document.createElement('button'); sh.className = 'mini-btn'; sh.id = 'panoShoot'; sh.textContent = '车外拍照';
    sh.addEventListener('click', function () { shootPhoto(); });
    var rf = document.createElement('button'); rf.className = 'mini-btn'; rf.id = 'panoRefresh'; rf.textContent = '刷新';
    rf.addEventListener('click', function () { loadPhotos(true); });
    bar.appendChild(tm); bar.appendChild(sh); bar.appendChild(rf);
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

  /* ---------- 车外拍照：拍照指令 photograph ---------- */
  var shootBusy = false;
  var SHOOT_MS = 60000;
  async function shootPhoto() {
    var b1 = $('panoShoot'), b2 = $('shPanoShoot');
    if (shootBusy) return;
    if (!CA.st.carId) { toast('未绑定车辆'); return; }
    shootBusy = true;
    [b1, b2].forEach(function (b) { if (b) { b.disabled = true; b.textContent = '拍摄中…'; } });
    function shootDone() { shootBusy = false; [b1, b2].forEach(function (b) { if (b) { b.disabled = false; b.textContent = b === b2 ? '车外拍照' : '车外拍照'; } }); }
    var pin = null;
    try { pin = await CA.ap(); } catch (e) { pin = null; }
    if (!pin) { shootDone(); return; }
    var res = null, reason = '';
    try {
      res = await wrapControl({ carId: CA.st.carId, cmd: 'photograph', pin: pin });
      if (!res.ok) reason = res.message || '下发失败';
      else if (res._verdictOk === false) reason = res._verdict || '车端执行失败';
    } catch (e) { reason = e.message || '拍照失败'; }
    if (reason) { shootDone(); toast('拍照失败：' + reason); return; }
    var before = panoCache ? panoCache.length : 0;
    var beforeTop = (panoCache && panoCache[0]) ? String(panoCache[0].time || '') : '';
    var beforeUrl = (panoCache && panoCache[0]) ? String(panoCache[0].url || '') : '';
    ulog('pano', 'photograph verdict=已下发 轮询前条数=' + before);
    var end = Date.now() + SHOOT_MS, done = false;
    while (Date.now() < end) {
      await sleep(5000);
      try {
        var r = await CA.call('pano', { carId: CA.st.carId });
        if (r && r.ok) { panoCache = parsePano(r.data); panoCacheAt = Date.now(); renderPano(); }
      } catch (e) {}
      var list = panoCache || [];
      // 新照片判定：条数变多，或首张 URL 变化，或首张时间变化，都算新照片。
      if (list.length > before || (list.length && beforeUrl && list[0].url && list[0].url !== beforeUrl) || (list.length && beforeTop && list[0].time && String(list[0].time) !== beforeTop)) { done = true; break; }
    }
    shootDone();
    ulog('pano', 'photograph 轮询 verdict=' + (done ? '新照片' : '超时未见新照片') + ' 前=' + before + ' 后=' + (panoCache ? panoCache.length : 0));
    // 轮询 60 秒不变不是失败：指令已下发，照片稍后才传上云，提示稍后刷新查看。
    toast(done ? '已上传' : '已下发、稍后刷新查看');
  }

  /* ---------- 功能页：卡片流 + bottom sheet ---------- */
  function paintFeatAc() {
    var el = $('featAcSub'); if (!el) return;
    var d = normData(flatten(CA.st.statusData || {}));
    var t = isNaN(d.tempIn) ? '--' : String(d.tempIn);
    var st = CA.st.airOn === undefined ? '未获取' : (CA.st.airOn ? '已开启' : '已关闭');
    el.innerHTML = '车内温度 <b>' + esc(t) + '°</b> · 空调' + esc(st) + ' · 设定 <b>' + acTemp() + '℃</b>';
  }
  function paintFeatPano() {
    var sub = $('featPanoSub'), th = $('featPanoThumb');
    if (!sub) return;
    var list = panoCache || [];
    if (!list.length) { sub.textContent = '暂无照片'; if (th) th.style.display = 'none'; return; }
    sub.textContent = '共 ' + list.length + ' 张 · 最新 ' + fmtTimeMs(parseTime(list[0].time));
    if (th) { th.style.display = ''; panoImg(th, list[0].thumb || list[0].url, list[0].thumbKey, list[0].url, list[0].urlKey); }
  }
  function paintFeatOprec() {
    var box = $('featOprecList'); if (!box) return;
    box.innerHTML = '';
    if (!oprecCache.length) { box.innerHTML = '<div class="feat-rec"><b>暂无记录</b></div>'; return; }
    oprecCache.slice(0, 2).forEach(function (r) {
      var d = document.createElement('div'); d.className = 'feat-rec';
      var b = document.createElement('b'); b.textContent = oprecLabel(r);
      var s = document.createElement('span'); s.textContent = oprecResult(r) + ' · ' + fmtTimeMs(recTime(r));
      d.appendChild(b); d.appendChild(s); box.appendChild(d);
    });
  }
  function paintFeatRaw(flat) {
    var el = $('featRawSub'); if (!el) return;
    var d = normData(flat || flatten(CA.st.statusData || {}));
    if (isNaN(d.fuelServer) && isNaN(d.fuelLiter) && isNaN(d.tempIn)) { el.textContent = '暂无数据'; return; }
    var pc = pickFuel(d), rg = pickRange(d);
    el.innerHTML = '油量 <b>' + (isNaN(pc) ? '--' : Math.round(pc) + '%') + '</b> · 续航 <b>' + (rg === null || isNaN(rg) ? '--' : Math.round(rg) + 'km') + '</b> · 车内 <b>' + (isNaN(d.tempIn) ? '--' : d.tempIn + '°') + '</b>';
  }
  function buildFeatPage() {
    var sec = mkPane('features', '功能', '全部功能入口，点卡片看完整内容');
    function card(id, title, hint, subHtml) {
      var c = document.createElement('div');
      c.className = 'feat-card'; c.id = id;
      c.innerHTML = '<div class="feat-hd"><span>' + esc(title) + '</span><span>' + esc(hint) + '</span></div>' + subHtml;
      c.addEventListener('click', function () { openSheet(id); });
      sec.appendChild(c);
    }
    card('featAc', '空调', '点开操作', '<div class="feat-sub" id="featAcSub">车内温度 -- · 空调未获取 · 设定 24℃</div>');
    card('featPano', '360 全景', '点开看照片', '<img class="feat-thumb" id="featPanoThumb" alt="" style="display:none"><div class="feat-sub" id="featPanoSub">暂无照片</div>');
    card('featOprec', '操作记录', '点开看全部', '<div class="feat-2" id="featOprecList"></div>');
    card('featRaw', '车况原始数据', '点开看全部', '<div class="feat-sub" id="featRawSub">暂无数据</div>');
    var hd = document.createElement('div'); hd.className = 'feat-sec'; hd.textContent = '其他功能';
    sec.appendChild(hd);
    var rows = [
      ['control', '控车', '锁车 · 车窗 · 天窗 · 启动', '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.7-1.3"/>'],
      ['location', '车辆位置', '地图 · 停车时长', '<path d="M12 21s-7-5.5-7-11a7 7 0 0 1 14 0c0 5.5-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>'],
      ['trips', '行程', '最近行程列表', '<path d="M4 18.5c3-6 5-2 8-7s5-1 8-6"/><circle cx="4" cy="18.5" r="1.8"/><circle cx="20" cy="5.5" r="1.8"/>'],
      ['track', '轨迹', '行驶轨迹', '<path d="M3 17c4-8 6 2 9-4s6-1 9-6"/><circle cx="3" cy="17" r="1.5"/><circle cx="21" cy="7" r="1.5"/>'],
      ['msgs', '消息中心', '公告与站内信', '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>'],
      ['fuel', '加油记录', '油耗 · 养车成本', '<path d="M5 21V6a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v15"/><path d="M3 21h14"/><path d="M15 10l3 2.5V19a2 2 0 0 0 4 0v-7.5L19 8"/>'],
      ['maintenance', '保养提醒', '到期提醒 · 打卡', '<path d="M14.5 6.5a4 4 0 0 1 5.6-3.6l-3 3 1.4 2.4 3.4-.6a4 4 0 0 1-5.2 3.4L8 19.6a2 2 0 0 1-2.8-2.8l8.5-8.5a4 4 0 0 1 .8-1.8z"/>'],
      ['settings', '设置', '主题 · 车模 · 首页布局', '<circle cx="12" cy="12" r="3.2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/>']
    ];
    rows.forEach(function (r) {
      var row = document.createElement('div'); row.className = 'feat-row';
      row.innerHTML = '<div class="feat-ico"><svg viewBox="0 0 24 24">' + r[3] + '</svg></div><div class="feat-txt"><b>' + esc(r[1]) + '</b><span>' + esc(r[2]) + '</span></div><span class="feat-go">›</span>';
      row.addEventListener('click', function () { CA.pane(r[0]); });
      sec.appendChild(row);
    });
    paintFeatAc(); paintFeatPano(); paintFeatOprec(); paintFeatRaw();
  }

  /* ---------- bottom sheet：三档 peek / half / full，half 已是完整数据 ---------- */
  var sheetKind = null, sheetTY = 0, sheetDetent = 'half';
  var shOprecFilter = 'all';
  function sheetH() { return Math.round(window.innerHeight * 0.92); }
  function sheetY(det) {
    var vh = window.innerHeight, h = sheetH();
    if (det === 'full') return 0;
    if (det === 'peek') return h - Math.round(vh * 0.20);
    return h - Math.round(vh * 0.55);
  }
  function sheetMove(y, animate) {
    var s = $('sheetBox'); if (!s) return;
    sheetTY = y;
    s.style.transition = animate ? 'transform .32s cubic-bezier(.22,1,.36,1)' : 'none';
    s.style.transform = 'translate(-50%,' + Math.round(y) + 'px)';
  }
  function sheetTo(det) { sheetDetent = det; sheetMove(sheetY(det), true); }
  function sheetClose() {
    var sc = $('sheetScrim');
    sheetMove(sheetH(), true);
    if (sc) sc.classList.remove('show');
    sheetKind = null;
  }
  function openSheet(kind) {
    var sh = $('sheetBox'); if (!sh) return;
    sheetKind = kind;
    var titles = { featAc: '空调', featPano: '360 全景', featOprec: '操作记录', featRaw: '车况原始数据' };
    setText('sheetTitle', titles[kind] || '');
    buildSheetBody(kind);
    var sc = $('sheetScrim'); if (sc) sc.classList.add('show');
    sheetMove(sheetH(), false);
    requestAnimationFrame(function () { sheetTo('half'); });
  }
  function renderSheetPano() {
    var grid = $('shPanoGrid'); if (!grid) return;
    var list = panoCache || [];
    grid.innerHTML = '';
    if (!list.length) { grid.innerHTML = '<div class="pano-empty">没有读到照片。点「车外拍照」现拍一张。</div>'; return; }
    list.forEach(function (it) {
      var cell = document.createElement('div'); cell.className = 'pano-cell';
      var img = document.createElement('img'); img.alt = '';
      panoImg(img, it.thumb || it.url, it.thumbKey, it.url, it.urlKey);
      img.addEventListener('click', function () { openPanoLb(it); });
      cell.appendChild(img);
      var label = (PANO_DIR_LABEL[it.dir] ? PANO_DIR_LABEL[it.dir] + ' · ' : '') + (it.time ? fmtTimeMs(parseTime(it.time)) : '');
      if (label) { var sp = document.createElement('span'); sp.textContent = label; cell.appendChild(sp); }
      grid.appendChild(cell);
    });
  }
  function buildSheetBody(kind) {
    var body = $('sheetBody'); if (!body) return;
    body.innerHTML = '';
    body.scrollTop = 0;
    if (kind === 'featAc') {
      body.innerHTML = '<div class="feat-sub" style="margin-top:2px">车内温度 <b id="shAcTempV">--</b>° · 设定 <b id="shAcTemp2">24</b>℃</div>' +
        '<div class="nb-q-btns" style="justify-content:flex-start;margin-top:14px">' +
        '<button class="nb-q-pow" id="shAcOn" aria-label="开空调"><svg viewBox="0 0 24 24"><path d="M12 3v8"/><path d="M6.3 6.5a8 8 0 1 0 11.4 0"/></svg></button>' +
        '<button class="nb-q-pow" id="shAcOff" aria-label="关空调"><svg viewBox="0 0 24 24"><path d="M12 3v8"/><path d="M6.3 6.5a8 8 0 1 0 11.4 0"/><path d="M4 4l16 16"/></svg></button></div>' +
        '<div class="nb-q-bar" style="margin-top:14px"><button id="shTempDown" aria-label="调低温度">−</button><span class="nb-q-set"><span id="shAcTemp">24</span>°</span><button id="shTempUp" aria-label="调高温度">+</button></div>' +
        '<div class="seg" id="shAcChSeg" style="margin-top:14px"><button data-ch="official">官方</button><button data-ch="open">开放</button></div>' +
        '<button class="btn ghost" id="shAcDiag" style="margin-top:14px">空调诊断日志</button>';
      $('shAcOn').addEventListener('click', function () { CA.ta(true); });
      $('shAcOff').addEventListener('click', function () { CA.ta(false); });
      $('shTempDown').addEventListener('click', function () { stepTemp(-1); });
      $('shTempUp').addEventListener('click', function () { stepTemp(1); });
      $('shAcChSeg').querySelectorAll('button').forEach(function (b) { b.addEventListener('click', function () { setAcChannel(b.getAttribute('data-ch')); }); });
      $('shAcDiag').addEventListener('click', function () { sheetClose(); CA.pane('acdiag'); });
      var d = normData(flatten(CA.st.statusData || {}));
      setText('shAcTempV', isNaN(d.tempIn) ? '--' : String(d.tempIn));
      setText('shAcTemp2', String(acTemp()));
      paintAcTemp(); paintQuickPow(); paintChannel();
    } else if (kind === 'featPano') {
      body.innerHTML = '<div style="display:flex;gap:8px;margin-bottom:12px"><button class="mini-btn" id="shPanoShoot">车外拍照</button><button class="mini-btn" id="shPanoRf">刷新</button></div><div class="pano-grid" id="shPanoGrid"></div>';
      $('shPanoShoot').addEventListener('click', function () { shootPhoto(); });
      $('shPanoRf').addEventListener('click', function () { loadPhotos(true); });
      renderSheetPano();
      loadPhotos(false);
    } else if (kind === 'featOprec') {
      body.innerHTML = '<div id="shOprecWrap"></div><div id="shOprecList"></div>';
      var seg = mkSeg('shOprecFilter', OPREC_FILTERS, shOprecFilter, function (v) { shOprecFilter = v; renderOprecInto($('shOprecList'), v); });
      $('shOprecWrap').appendChild(seg);
      renderOprecInto($('shOprecList'), shOprecFilter);
      loadOprec(false);
    } else if (kind === 'featRaw') {
      body.innerHTML = '<div id="shRawList"></div>';
      renderRawInto($('shRawList'));
    }
  }
  function buildSheet() {
    if ($('sheetBox')) return;
    var scrim = document.createElement('div'); scrim.className = 'sheet-scrim'; scrim.id = 'sheetScrim';
    scrim.addEventListener('click', function () { sheetClose(); });
    document.body.appendChild(scrim);
    var sh = document.createElement('div'); sh.className = 'sheet'; sh.id = 'sheetBox';
    sh.innerHTML = '<div class="sheet-grip" id="sheetGrip"><i></i></div><div class="sheet-hd"><b id="sheetTitle"></b><button class="sheet-x" id="sheetX" aria-label="关闭">✕</button></div><div class="sheet-body" id="sheetBody"></div>';
    document.body.appendChild(sh);
    $('sheetX').addEventListener('click', function () { sheetClose(); });
    var startY = 0, startTY = 0, lastY = 0, lastT = 0, vel = 0, dragging = false, fromBody = false, bodyDir = 0;
    function onDown(e) {
      var body = $('sheetBody');
      var inGrip = !!(e.target.closest('#sheetGrip') || e.target.closest('.sheet-hd'));
      var inBody = !!e.target.closest('#sheetBody');
      if (inBody && !inGrip && body && body.scrollTop > 0) return;
      dragging = true; fromBody = inBody && !inGrip; bodyDir = 0;
      startY = lastY = e.clientY; startTY = sheetTY; lastT = Date.now(); vel = 0;
      sh.style.transition = 'none';
      try { sh.setPointerCapture(e.pointerId); } catch (err) {}
    }
    function onMove(e) {
      if (!dragging) return;
      var dy = e.clientY - startY;
      if (fromBody && !bodyDir && Math.abs(dy) > 4) bodyDir = dy > 0 ? 1 : -1;
      if (fromBody && bodyDir < 0) { dragging = false; return; }
      var now = Date.now();
      if (now > lastT) { vel = (e.clientY - lastY) / (now - lastT); lastY = e.clientY; lastT = now; }
      var y = startTY + dy;
      var top = sheetY('full'), bot = sheetY('peek') + 80;
      if (y < top) y = top + (y - top) * 0.3;
      if (y > bot) y = bot + (y - bot) * 0.3;
      sheetMove(y, false);
    }
    function onUp() {
      if (!dragging) return;
      dragging = false;
      var y = sheetTY, v = vel;
      var pk = sheetY('peek'), hf = sheetY('half'), fl = sheetY('full');
      if (y > pk + 55 || (v > 0.45 && y > hf)) { sheetClose(); return; }
      var det = 'half';
      if (v < -0.45) det = (y <= hf) ? 'full' : 'half';
      else if (v > 0.45) det = (y >= hf) ? 'peek' : 'half';
      else {
        var dPk = Math.abs(y - pk), dHf = Math.abs(y - hf), dFl = Math.abs(y - fl);
        det = dPk < dHf ? (dPk < dFl ? 'peek' : 'full') : (dHf < dFl ? 'half' : 'full');
      }
      sheetTo(det);
    }
    sh.addEventListener('pointerdown', onDown);
    sh.addEventListener('pointermove', onMove);
    sh.addEventListener('pointerup', onUp);
    sh.addEventListener('pointercancel', function () { if (dragging) { dragging = false; sheetTo(sheetDetent); } });
    window.addEventListener('resize', function () { if (sheetKind) sheetMove(sheetY(sheetDetent), false); });
  }

  /* ---------- 底部导航：水滴滑动胶囊 + 图标弹跳 ---------- */
  var tabCap = null, tabCur = 'status';
  function tabTo(name, instant) {
    var bar = $('tabbar'); if (!bar) return;
    var btn = bar.querySelector('button[data-tab="' + name + '"]');
    if (!tabCap) { tabCap = document.createElement('div'); tabCap.className = 'tab-cap'; bar.appendChild(tabCap); }
    if (!btn) { tabCap.style.opacity = '0'; return; }
    tabCap.style.opacity = '1';
    var br = bar.getBoundingClientRect();
    if (!br.width) return;
    var r = btn.getBoundingClientRect();
    var tx = r.left - br.left, tw = r.width;
    var cx = parseFloat(tabCap.style.left || '0'), cw = parseFloat(tabCap.style.width || tw);
    tabCur = name;
    if (instant || !tabCap.style.left) {
      tabCap.style.left = tx + 'px'; tabCap.style.width = tw + 'px';
      return;
    }
    try { tabCap.getAnimations().forEach(function (a) { a.cancel(); }); } catch (e) {}
    var span = Math.abs(tx - cx) + tw;
    var kfs = (tx >= cx) ? [
      { left: cx + 'px', width: cw + 'px' },
      { left: cx + 'px', width: span + 'px', offset: 0.55 },
      { left: tx + 'px', width: tw + 'px', offset: 1 }
    ] : [
      { left: cx + 'px', width: cw + 'px' },
      { left: tx + 'px', width: span + 'px', offset: 0.55 },
      { left: tx + 'px', width: tw + 'px', offset: 1 }
    ];
    if (tabCap.animate) {
      var anim = tabCap.animate(kfs, { duration: 400, easing: 'cubic-bezier(.3,1.4,.4,1)', fill: 'forwards' });
      anim.onfinish = function () { tabCap.style.left = tx + 'px'; tabCap.style.width = tw + 'px'; };
    } else {
      tabCap.style.left = tx + 'px'; tabCap.style.width = tw + 'px';
    }
    var svg = btn.querySelector('svg');
    if (svg && svg.animate) svg.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.25)', offset: 0.4 }, { transform: 'scale(.95)', offset: 0.7 }, { transform: 'scale(1)' }], { duration: 200, easing: 'ease-out' });
  }
  function initTabCap() {
    window.addEventListener('resize', function () { tabTo(tabCur, true); });
  }

  /* ---------- 首页收伞式吸顶标题 ---------- */
  var scrollTick = false, snapTimer = null, heroTransOff = false;
  var scrollFxStarted = false, pullFxStarted = false;
  function stageFx(y, pZ) {
    var st = $('stage'); if (!st) return;
    var ty = Math.min(36, y * 0.16);
    var sc = (1 + (pZ || 0)) * (1 - 0.06 * Math.min(1, y / 220));
    st.style.transform = 'translateY(' + ty + 'px) scale(' + sc + ')';
  }
  function statusVisible() { var sp = document.querySelector('[data-pane="status"]'); return !sp || !sp.classList.contains('hidden'); }
  function scrollFx() {
    if (scrollFxStarted) return; scrollFxStarted = true;
    var top = $('nbTop'), hero = $('fuelHero');
    if (!top || !hero) return;
    var FOLD = 220, SNAP_MIN = 40;
    function apply() {
      scrollTick = false;
      if (!statusVisible()) return;
      var y = window.scrollY || 0;
      var p = Math.min(1, y / FOLD);
      hero.style.transform = 'translateY(' + (-y * 0.12) + 'px) scale(' + (1 - 0.1 * p) + ')';
      hero.style.opacity = String(Math.max(0, 1 - 1.7 * p));
      var cpt = $('nbCompact');
      if (cpt) cpt.style.opacity = p > 0.92 ? '1' : '0';
      top.classList.toggle('scrolled', y > 24);
      stageFx(y, 0);
    }
    function onScroll() {
      if (!heroTransOff) { heroTransOff = true; hero.style.transition = 'none'; }
      if (!scrollTick) { scrollTick = true; requestAnimationFrame(apply); }
      clearTimeout(snapTimer);
      snapTimer = setTimeout(snapCheck, 130);
    }
    function snapCheck() {
      if (pulling) return;
      if (!statusVisible()) return;
      var y = window.scrollY || 0;
      if (y > SNAP_MIN && y < FOLD) window.scrollTo({ top: FOLD, behavior: 'smooth' });
      else if (y > 0 && y <= SNAP_MIN) window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('scrollend', function () { snapCheck(); });
    apply();
  }

  /* ---------- 首页弹性下拉刷新 ---------- */
  var pulling = false;
  function pullFx() {
    if (pullFxStarted) return; pullFxStarted = true;
    var pane = document.querySelector('[data-pane="status"]');
    var ind = $('pullInd'), ring = $('pullRing'), txt = $('pullTxt');
    if (!pane || !ind) return;
    var startY = 0, dy = 0, refreshing = false;
    var svg = ind.querySelector('svg');
    function springBack(ms, done) {
      var fromSec = pane.style.transform || 'translateY(0px)';
      var fromInd = ind.style.transform || 'translate(-50%,-70px)';
      if (!pane.animate || !ind.animate) { pane.style.transform = ''; ind.style.transform = ''; if (done) done(); return; }
      var a1 = pane.animate([{ transform: fromSec }, { transform: 'translateY(-6px)', offset: 0.7 }, { transform: 'translateY(0px)' }], { duration: ms, easing: 'cubic-bezier(.22,1,.36,1)' });
      var a2 = ind.animate([{ transform: fromInd }, { transform: 'translate(-50%,-76px)', offset: 0.7 }, { transform: 'translate(-50%,-70px)' }], { duration: ms, easing: 'cubic-bezier(.22,1,.36,1)' });
      a1.onfinish = function () { pane.style.transform = ''; ind.style.transform = ''; if (done) done(); };
      a2.onfinish = function () {};
    }
    pane.addEventListener('touchstart', function (e) {
      if (window.scrollY > 0 || refreshing) return;
      if (e.target.closest('#stage') || e.target.closest('#slideStart')) return;
      startY = e.touches[0].clientY; pulling = true; dy = 0;
      ind.style.transition = 'none';
    }, { passive: true });
    pane.addEventListener('touchmove', function (e) {
      if (!pulling || refreshing) return;
      dy = e.touches[0].clientY - startY;
      if (dy <= 0) {
        pane.style.transform = '';
        ind.style.transform = 'translate(-50%,-70px)';
        if (svg) svg.style.transform = '';
        if (ring) ring.style.strokeDashoffset = '100';
        stageFx(0, 0);
        return;
      }
      var p = Math.min(1, dy / 70);
      var disp = Math.min(90, Math.pow(dy, 0.5) * 9);
      pane.style.transform = 'translateY(' + disp + 'px)';
      ind.style.transform = 'translate(-50%,' + (-70 + disp) + 'px)';
      if (svg) svg.style.transform = 'rotate(' + Math.min(180, dy * 1.8) + 'deg)';
      if (ring) ring.style.strokeDashoffset = String(100 - p * 100);
      if (txt) txt.textContent = p >= 1 ? '松手刷新车况' : '下拉刷新车况';
      stageFx(0, Math.min(0.12, dy / 600));
    }, { passive: true });
    pane.addEventListener('touchend', function () {
      if (!pulling) return;
      pulling = false;
      ind.style.transition = '';
      if (svg) svg.style.transform = '';
      var stage = $('stage');
      if (stage) { stage.style.transition = 'transform .42s cubic-bezier(.22,1,.36,1)'; setTimeout(function () { stage.style.transition = ''; }, 450); }
      stageFx(0, 0);
      if (dy >= 70 && !refreshing) {
        refreshing = true;
        ind.classList.add('spin');
        if (txt) txt.textContent = '正在刷新…';
        skHeroShow();
        var pr = CA.rf ? CA.rf(true) : Promise.resolve();
        pr.then(function () {
          refreshing = false;
          ind.classList.remove('spin');
          if (ring) ring.style.strokeDashoffset = '100';
          springBack(500, function () { toast('车况已刷新'); });
        });
      } else {
        if (ring) ring.style.strokeDashoffset = '100';
        springBack(300);
      }
      dy = 0;
    });
  }

  /* ---------- 首页骨架屏：扫光渐显 ---------- */
  function buildSkeleton() {
    var sec = document.querySelector('[data-pane="status"]'); if (!sec || $('skWrap')) return;
    var top = $('nbTop');
    var w = document.createElement('div'); w.className = 'sk-wrap'; w.id = 'skWrap';
    w.style.top = ((top ? top.offsetHeight : 54) + 4) + 'px';
    w.innerHTML =
      '<div class="sk sk-hero"><i style="width:46%;height:44px"></i><i style="width:100%;height:8px;margin-top:14px"></i><i style="width:38%;height:12px;margin-top:10px"></i></div>' +
      '<div class="sk" style="height:33vh;min-height:220px;margin:4px calc(-1 * var(--pp, 18px)) 0;border-radius:0"></div>' +
      '<div class="sk" style="height:140px;margin-top:10px"></div>' +
      '<div class="sk" style="height:64px;margin-top:10px"></div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px"><div class="sk" style="height:118px"></div><div class="sk" style="height:118px"></div></div>' +
      '<div class="sk" style="height:96px;margin-top:10px"></div>';
    sec.appendChild(w);
    var rb = $('refreshBtn');
    if (rb) rb.addEventListener('click', function () { skHeroShow(); });
  }
  function skHide() {
    var w = $('skWrap');
    if (w) { w.style.opacity = '0'; setTimeout(function () { if (w.parentNode) w.parentNode.removeChild(w); }, 320); }
    var h = $('skHeroAbs');
    if (h) { h.style.opacity = '0'; setTimeout(function () { if (h.parentNode) h.parentNode.removeChild(h); }, 320); }
  }
  function skHeroShow() {
    var hero = $('fuelHero'); if (!hero || $('skHeroAbs')) return;
    var d = document.createElement('div');
    d.className = 'sk'; d.id = 'skHeroAbs';
    d.style.cssText = 'position:absolute;inset:0;z-index:6;padding:16px;transition:opacity .3s ease';
    d.innerHTML = '<i style="width:46%;height:44px"></i><i style="width:100%;height:8px;margin-top:14px"></i><i style="width:38%;height:12px;margin-top:10px"></i>';
    hero.appendChild(d);
  }

  /* ---------- 图标动效：Morphicons 成对按钮变形 ---------- */
  var MORPH_PAIRS = { LockDoor: 'UnLockDoor', UnLockDoor: 'LockDoor', OpenWindow: 'CloseWindow', CloseWindow: 'OpenWindow', WindowSlit: 'CloseWindow', OpenDormer: 'CloseDormer', CloseDormer: 'OpenDormer', SkyWindowLiftUp: 'CloseDormer', OpenEngine: 'CloseEngine', CloseEngine: 'OpenEngine' };
  var morphLib = null, morphFailed = false;
  function morphLoad() {
    if (morphLib) return Promise.resolve(morphLib);
    if (morphFailed) return Promise.resolve(null);
    return import('https://wwd.yxmama.com/lib/morphicons/dom.js').then(function (m) {
      morphLib = m; return m;
    }).catch(function () { morphFailed = true; return null; });
  }
  function morphBtn(btn, pairBtn) {
    if (!btn || !pairBtn) return;
    var paths = btn.querySelectorAll('path');
    var targets = pairBtn.querySelectorAll('path');
    if (!paths.length || !targets.length) return;
    morphLoad().then(function (m) {
      if (!m || !m.createMorph) return;
      paths.forEach(function (p, i) {
        var t = targets[i] ? targets[i].getAttribute('d') : null;
        if (!t) return;
        var orig = p.getAttribute('d');
        try {
          if (!p._morph) p._morph = m.createMorph(p, orig, { reducedMotion: 'user', strokeWidth: 1.8 });
          p._morph.morphTo(t);
          setTimeout(function () { try { p._morph.morphTo(orig); } catch (e) {} }, 900);
        } catch (e) {}
      });
    });
  }
  function initMorph() {
    document.addEventListener('click', function (e) {
      var b = e.target.closest('.ctl-sq');
      if (b) {
        var pair = MORPH_PAIRS[b.getAttribute('data-cmd')];
        if (pair) morphBtn(b, document.querySelector('.ctl-sq[data-cmd="' + pair + '"]'));
        return;
      }
      var btn = e.target.closest('button');
      var id = btn ? btn.id : '';
      if (id === 'unlockBtn') morphBtn($('unlockBtn'), $('lockBtn'));
      else if (id === 'lockBtn') morphBtn($('lockBtn'), $('unlockBtn'));
      else if (id === 'qAcOn') morphBtn($('qAcOn'), $('qAcOff'));
      else if (id === 'qAcOff') morphBtn($('qAcOff'), $('qAcOn'));
    });
  }

  /* ---------- Lordicon 成功反馈：对勾图标未核实，钩子就绪、URL 待填 ---------- */
  var LORD_CHECK_URL = 'https://wwd.yxmama.com/lord-check.json'; // 成功对勾：Lordicon 官方 system-outline-31-check，自托管在下载服务器；为空时不加载、不显示
  var lordLoaded = false;
  function lordEnsure(cb) {
    if (!LORD_CHECK_URL) { cb(false); return; }
    if (window.customElements && customElements.get('lord-icon')) { cb(true); return; }
    if (lordLoaded) { cb(false); return; }
    lordLoaded = true;
    var s = document.createElement('script');
    s.type = 'module';
    s.src = 'https://wwd.yxmama.com/lib/lordicon-element.js';
    s.onload = function () { cb(true); };
    s.onerror = function () { cb(false); };
    document.head.appendChild(s);
  }
  function initLordToast() {
    var t = $('toast'); if (!t || !window.MutationObserver) return;
    new MutationObserver(function () {
      if (!t.classList.contains('show')) return;
      var msg = t.textContent || '';
      if (!/成功|已开启|已关闭|已上传|已刷新/.test(msg) || /失败/.test(msg)) return;
      if (t.querySelector('lord-icon')) return;
      lordEnsure(function (ok) {
        if (!ok || !t.classList.contains('show')) return;
        if (t.querySelector('lord-icon')) return;
        var ic = document.createElement('lord-icon');
        ic.setAttribute('src', LORD_CHECK_URL);
        ic.setAttribute('trigger', 'in');
        ic.setAttribute('stroke', 'light');
        ic.setAttribute('colors', 'primary:#e8e8ed,secondary:#e8e8ed');
        ic.style.width = '20px'; ic.style.height = '20px';
        t.insertBefore(ic, t.firstChild);
      });
    }).observe(t, { childList: true, attributes: true, attributeFilter: ['class'] });
  }
  function injectAboutCredit() {
    var v = $('latestVer'); if (!v || $('lordCredit')) return;
    var row = v.closest('.set-row'); if (!row || !row.parentNode) return;
    var c = document.createElement('div');
    c.className = 'set-row'; c.id = 'lordCredit';
    c.innerHTML = '<div class="set-txt"><b>图标动效</b><span>Lordicon</span></div>';
    row.parentNode.insertBefore(c, row.nextSibling);
  }

  /* ---------- 钩子：app.js 通过 window.CA209 调用 ---------- */
  function onPane(name) {
    if (name === 'pano') loadPhotos(true);
    else if (name === 'features') { loadPhotos(false); loadOprec(false); paintFeatAc(); paintFeatRaw(); }
    else if (name === 'oprec') loadOprec(true);
    else if (name === 'settings') { if (vaultPaintFn) vaultPaintFn(); }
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
    waitRecord: waitRecord,
    loadPhotos: loadPhotos,
    _testParsePano: parsePano,
    _testLoadPhotos: loadPhotos,
    _testShootPhoto: shootPhoto,
    _testSetShootMs: function (ms) { if (ms > 0) SHOOT_MS = ms; },
    vaultPaint: function () { if (vaultPaintFn) vaultPaintFn(); },
    fuelSrc: fuelSrc,
    tempDisp: tempDisp,
    onStatus: onStatus,
    onPane: onPane,
    onLoc: onLoc,
    onTrips: onTrips,
    tabTo: tabTo,
    scrollFx: scrollFx,
    pullFx: pullFx,
    _testSetCtrlTotal: function (ms) { if (ms > 0) CTRL_TOTAL_MS = ms; },
    _testGetCtrlTotal: function () { return CTRL_TOTAL_MS; }
  };
  function init() {
    safe(buildCss);
    safe(buildHomeDom);
    safe(buildAirDom);
    safe(buildLocDom);
    safe(buildPanes);
    safe(buildFeatPage);
    safe(buildSheet);
    safe(buildSkeleton);
    safe(injectSettings);
    safe(bindHomeToggles);
    safe(applyPanoHome);
    safe(applyDashEntry);
    safe(paintAcTemp);
    safe(paintChannel);
    safe(paintSrcSegs);
    safe(initMorph);
    safe(initLordToast);
    safe(injectAboutCredit);
    safe(initTabCap);
    safe(scrollFx);
    safe(pullFx);
  }
  init();
})();
