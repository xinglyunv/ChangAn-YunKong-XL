/* 长安远程 · 加油记录 + 保养提醒（大更新新功能，全部逻辑在本文件）。
   入口：首页双卡（data-goto=fuel/maintenance，app.js 已有绑定）+ 功能页两行 +
   首页保养提醒条（有临近/到期才显示）。页面容器在 index.html，本文件渲染内容。
   加载：index.html 有 script 引用；热更新缓存壳会剥掉 script 标签，所以 app.js
   切到 fuel/maintenance/status 时还会懒加载本文件兜底（已加载则跳过）。
   本文件不进冷启动关键路径：只在切页或首页停留后后台检查保养时才发请求，
   接口失败显示未获取/重试，不白屏、不卡启动、不编假数据。
   接口（wwa 管理后台，设备级鉴权）：
     POST /admin/api/update/device/register {deviceId,platform,appVersion,loaderVersion,hotVersion} -> {deviceToken}
     头 X-Device-Id / X-Device-Token；carId 用车辆对象 carId（不报完整 VIN）。
     deviceId 共用键 changan_device_id（与 app.js/tokenvault.js 同键），
     deviceToken 存 changan_device_token，均镜像 Capacitor Preferences。
   注意部署 minify 是朴素行处理：不用模板字符串、正则里不用双斜杠。 */
(function () {
  'use strict';
  if (window.CAFM) return;
  var BASE = 'https://wwa.yxmama.com';
  var K_DEV = 'changan_device_id';
  var K_TOK = 'changan_device_token';
  var TIMEOUT = 8000;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) {
    if (v === undefined || v === null || v === '') return NaN;
    var n = parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
    return isNaN(n) ? NaN : n;
  }
  function pick(o, keys) {
    if (!o) return undefined;
    for (var i = 0; i < keys.length; i++) {
      if (o[keys[i]] !== undefined && o[keys[i]] !== null && o[keys[i]] !== '') return o[keys[i]];
    }
    return undefined;
  }
  function fmtN(v, d) {
    var n = num(v);
    if (isNaN(n)) return '--';
    var s = n.toFixed(d == null ? 2 : d);
    return s.indexOf('.') === -1 ? s : s.replace(/0+$/, '').replace(/\.$/, '');
  }
  function fmtMoney(v) { var n = num(v); return isNaN(n) ? '--' : '¥' + n.toFixed(2); }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function dateStr(v) {
    if (!v) return '';
    var s = String(v);
    var m = s.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (m) return m[1] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[3]).padStart(2, '0');
    var t = Date.parse(s);
    if (!isNaN(t)) { var d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
    return s.slice(0, 10);
  }
  function toast(msg) {
    var t = $('toast'); if (!t) return;
    t.style.color = '#fff'; t.style.background = 'rgba(28,30,36,.96)'; t.textContent = msg; t.classList.add('show'); t.classList.remove('hidden');
    setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  /* ---------- 当前车辆 / 车况（只读 window.CA 桥，不碰控车保活） ---------- */
  function carId() {
    try { return (window.CA && window.CA.st && window.CA.st.carId) || ''; } catch (e) { return ''; }
  }
  function flatten(obj, out, prefix) {
    out = out || {}; prefix = prefix || '';
    if (!obj || typeof obj !== 'object') return out;
    Object.keys(obj).forEach(function (k) {
      var v = obj[k], key = (prefix + k).toLowerCase();
      if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, out, prefix + k + '.');
      else out[key] = v;
    });
    return out;
  }
  function fieldOf(flat, names) {
    var keys = Object.keys(flat);
    for (var i = 0; i < names.length; i++) {
      for (var j = 0; j < keys.length; j++) {
        if (keys[j] === names[i] || keys[j].slice(-(names[i].length + 1)) === '.' + names[i]) return flat[keys[j]];
      }
    }
    return undefined;
  }
  function statusFlat() {
    try { return flatten((window.CA && window.CA.st && window.CA.st.statusData) || {}); } catch (e) { return {}; }
  }
  function currentOdometer() {
    var n = num(fieldOf(statusFlat(), ['totalodometer', 'totalmileage', 'odometer']));
    if (!isNaN(n) && n > 0) return Math.round(n);
    var el = $('nbTripTotal');
    if (el) { var m = num(el.textContent); if (!isNaN(m) && m > 0) return Math.round(m); }
    return null;
  }
  function currentFuelLiters() {
    var n = num(fieldOf(statusFlat(), ['fuelleftover']));
    return (!isNaN(n) && n >= 0) ? n : null;
  }
  function tankLiters() {
    var t = parseFloat((function () { try { return localStorage.getItem('changan_tank_l'); } catch (e) { return null; } })() || '50');
    return (t >= 20 && t <= 150) ? t : 50;
  }

  /* ---------- 设备注册（deviceId 与加载器/app 共用同一键） ---------- */
  function prefs() {
    try {
      var P = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Preferences;
      return (P && P.get && P.set) ? P : null;
    } catch (e) { return null; }
  }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) {
    try { localStorage.setItem(k, v); } catch (e) {}
    var P = prefs();
    if (P) { try { P.set({ key: k, value: String(v) }).catch(function () {}); } catch (e) {} }
  }
  function newUuid() {
    try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) {}
    return 'web-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
  var devicePromise = null;
  function ensureDeviceId() {
    var id = lsGet(K_DEV);
    if (id) { lsSet(K_DEV, id); return Promise.resolve(id); }
    var P = prefs();
    if (!P) { id = newUuid(); lsSet(K_DEV, id); return Promise.resolve(id); }
    return P.get({ key: K_DEV }).then(function (r) {
      var v = (r && r.value) || newUuid();
      lsSet(K_DEV, v);
      return v;
    }).catch(function () {
      var v = newUuid(); lsSet(K_DEV, v); return v;
    });
  }
  function platform() {
    try {
      if (window.Capacitor && Capacitor.getPlatform) return Capacitor.getPlatform();
      if (window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform()) return 'native';
    } catch (e) {}
    return 'web';
  }
  function hotVersion() {
    try {
      var c = JSON.parse(lsGet('ca_upd_cache_v1') || 'null');
      if (!c || !c.files) return '';
      var vs = Object.keys(c.files).map(function (k) { return k + ':' + (c.files[k] && c.files[k].v); });
      return vs.join(',');
    } catch (e) { return ''; }
  }
  function fetchJson(url, opts) {
    opts = opts || {};
    var ctrl = null;
    try {
      if (window.AbortSignal && AbortSignal.timeout) opts.signal = AbortSignal.timeout(TIMEOUT);
      else if (window.AbortController) { ctrl = new AbortController(); opts.signal = ctrl.signal; setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, TIMEOUT); }
    } catch (e) {}
    return fetch(url, opts).then(function (r) {
      return r.text().then(function (txt) {
        var j = null;
        try { j = txt ? JSON.parse(txt) : null; } catch (e) {}
        if (!r.ok) {
          var err = new Error((j && (j.message || j.msg || j.error)) || ('http ' + r.status));
          err.status = r.status;
          throw err;
        }
        if (j && j.ok === false) throw new Error(j.message || j.msg || '请求失败');
        return (j && j.data !== undefined && (j.records === undefined && j.items === undefined)) ? j.data : j;
      });
    });
  }
  function registerDevice(force) {
    if (devicePromise && !force) return devicePromise;
    devicePromise = ensureDeviceId().then(function (id) {
      var tok = lsGet(K_TOK);
      if (tok && !force) return { deviceId: id, deviceToken: tok };
      return fetchJson(BASE + '/admin/api/update/device/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: id,
          platform: platform(),
          appVersion: (window.CA && window.CA.v) || '',
          loaderVersion: window.CA_LOADER_VERSION || '',
          hotVersion: hotVersion()
        })
      }).then(function (j) {
        var t = pick(j, ['deviceToken', 'token', 'device_token']);
        if (!t) throw new Error('设备注册未返回凭证');
        lsSet(K_TOK, t);
        return { deviceId: id, deviceToken: t };
      });
    });
    devicePromise.catch(function () { devicePromise = null; });
    return devicePromise;
  }
  function api(path, opts, retried) {
    opts = opts || {};
    return registerDevice(false).then(function (dev) {
      var headers = { 'X-Device-Id': dev.deviceId, 'X-Device-Token': dev.deviceToken };
      if (opts.body) headers['Content-Type'] = 'application/json';
      return fetchJson(BASE + path, { method: opts.method || 'GET', headers: headers, body: opts.body });
    }).catch(function (e) {
      if (!retried && e && (e.status === 401 || e.status === 403)) {
        try { localStorage.removeItem(K_TOK); } catch (err) {}
        devicePromise = null;
        return registerDevice(true).then(function () { return api(path, opts, true); });
      }
      throw e;
    });
  }

  /* ---------- 数据归一（契约字段为准，容错别名） ---------- */
  function normFuel(r) {
    if (!r || typeof r !== 'object') return null;
    var amount = num(pick(r, ['amount', 'totalAmount', 'cost', 'money']));
    var liters = num(pick(r, ['liters', 'volume', 'fuelLiters', 'quantity']));
    var price = num(pick(r, ['unitPrice', 'price', 'pricePerLiter']));
    if (isNaN(price) && !isNaN(amount) && !isNaN(liters) && liters > 0) price = amount / liters;
    var full = pick(r, ['fullTank', 'full', 'isFull']);
    return {
      id: pick(r, ['id', '_id', 'recordId']),
      date: dateStr(pick(r, ['date', 'fuelDate', 'createdAt', 'time'])),
      odometer: num(pick(r, ['odometer', 'mileage', 'totalMileage'])),
      amount: amount, liters: liters, unitPrice: price,
      fullTank: full === true || full === 1 || full === '1' || full === 'true',
      note: pick(r, ['note', 'remark']) || ''
    };
  }
  function normMaintItem(r) {
    if (!r || typeof r !== 'object') return null;
    return {
      id: pick(r, ['id', '_id', 'itemId']),
      name: pick(r, ['name', 'title']) || '保养项目',
      intervalKm: num(pick(r, ['intervalKm', 'interval_km', 'kmInterval'])),
      intervalMonths: num(pick(r, ['intervalMonths', 'interval_months', 'monthInterval'])),
      lastOdometer: num(pick(r, ['lastOdometer', 'last_odometer', 'lastMileage'])),
      lastDate: dateStr(pick(r, ['lastDate', 'last_date', 'lastTime'])),
      remainKm: num(pick(r, ['remainKm', 'remain_km', 'remainingKm'])),
      remainDays: num(pick(r, ['remainDays', 'remain_days', 'remainingDays'])),
      status: pick(r, ['status', 'state']) || ''
    };
  }
  function normMaintRecord(r) {
    if (!r || typeof r !== 'object') return null;
    return {
      id: pick(r, ['id', '_id', 'recordId']),
      itemId: pick(r, ['itemId', 'item_id']),
      name: pick(r, ['name', 'itemName', 'title']) || '',
      date: dateStr(pick(r, ['date', 'createdAt', 'time'])),
      odometer: num(pick(r, ['odometer', 'mileage'])),
      cost: num(pick(r, ['cost', 'amount', 'money'])),
      note: pick(r, ['note', 'remark']) || ''
    };
  }
  function listOf(j, keys) {
    if (Array.isArray(j)) return j;
    if (!j) return [];
    for (var i = 0; i < keys.length; i++) if (Array.isArray(j[keys[i]])) return j[keys[i]];
    return [];
  }

  /* ---------- 纯计算（测试覆盖） ---------- */
  function calcFuel(form, changed) {
    var out = { date: form.date || '', odometer: form.odometer, amount: form.amount, liters: form.liters, unitPrice: form.unitPrice, fullTank: !!form.fullTank, note: form.note || '' };
    var price = num(out.unitPrice), amount = num(out.amount), liters = num(out.liters);
    if (!isNaN(price) && price > 0) {
      if (changed === 'amount' && !isNaN(amount)) out.liters = Math.round(amount / price * 100) / 100;
      else if (changed === 'liters' && !isNaN(liters)) out.amount = Math.round(liters * price * 100) / 100;
      else if (changed === 'unitPrice') {
        if (!isNaN(amount) && amount > 0) out.liters = Math.round(amount / price * 100) / 100;
        else if (!isNaN(liters) && liters > 0) out.amount = Math.round(liters * price * 100) / 100;
      }
    }
    if ((changed === 'amount' || changed === 'liters') && (isNaN(price) || price <= 0) && !isNaN(amount) && !isNaN(liters) && liters > 0) {
      out.unitPrice = Math.round(amount / liters * 100) / 100;
    }
    return out;
  }
  function sortedFuel(records) {
    return records.filter(Boolean).slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return (num(a.odometer) || 0) - (num(b.odometer) || 0);
    });
  }
  function computeStats(records, now) {
    var list = sortedFuel(records || []);
    var totalCost = 0, monthCost = 0;
    var mk = (now || new Date());
    var monthKey = mk.getFullYear() + '-' + String(mk.getMonth() + 1).padStart(2, '0');
    list.forEach(function (r) {
      if (!isNaN(num(r.amount))) totalCost += num(r.amount);
      if (String(r.date).slice(0, 7) === monthKey && !isNaN(num(r.amount))) monthCost += num(r.amount);
    });
    var trend = [], segLiters = 0, segCost = 0, prevFull = null, sumKm = 0, sumLiters = 0;
    list.forEach(function (r) {
      if (prevFull) {
        if (!isNaN(num(r.liters))) segLiters += num(r.liters);
        if (!isNaN(num(r.amount))) segCost += num(r.amount);
      }
      if (r.fullTank && !isNaN(num(r.odometer))) {
        if (prevFull && num(r.odometer) > num(prevFull.odometer)) {
          var km = num(r.odometer) - num(prevFull.odometer);
          if (segLiters > 0) {
            trend.push({ date: r.date, value: Math.round(segLiters / km * 100 * 100) / 100 });
            sumKm += km; sumLiters += segLiters;
          }
        }
        prevFull = r; segLiters = 0; segCost = 0;
      }
    });
    var avg = sumKm > 0 ? sumLiters / sumKm * 100 : null;
    var odos = list.map(function (r) { return num(r.odometer); }).filter(function (n) { return !isNaN(n) && n > 0; });
    var span = odos.length >= 2 ? Math.max.apply(null, odos) - Math.min.apply(null, odos) : 0;
    if (avg === null && span > 0) {
      var tl = list.reduce(function (s, r) { return s + (isNaN(num(r.liters)) ? 0 : num(r.liters)); }, 0);
      if (tl > 0) avg = tl / span * 100;
    }
    return {
      avgConsumption: avg === null ? null : Math.round(avg * 100) / 100,
      costPerKm: span > 0 ? Math.round(totalCost / span * 1000) / 1000 : null,
      monthCost: Math.round(monthCost * 100) / 100,
      totalCost: Math.round(totalCost * 100) / 100,
      trend: trend
    };
  }
  function maintStatus(item) {
    var s = String(item.status || '').toLowerCase();
    if (/due|overdue|expired|到期|超期|已过期/.test(s)) return 'due';
    if (/warn|near|soon|临近|即将/.test(s)) return 'warn';
    if (/ok|normal|正常/.test(s)) return 'ok';
    var rk = num(item.remainKm), rd = num(item.remainDays);
    if ((!isNaN(rk) && rk <= 0) || (!isNaN(rd) && rd <= 0)) return 'due';
    if ((!isNaN(rk) && rk <= 500) || (!isNaN(rd) && rd <= 30)) return 'warn';
    if (!isNaN(rk) || !isNaN(rd)) return 'ok';
    return 'unknown';
  }
  function maintTotal(records) {
    return Math.round((records || []).reduce(function (s, r) {
      return s + (r && !isNaN(num(r.cost)) ? num(r.cost) : 0);
    }, 0) * 100) / 100;
  }

  /* ---------- 状态 ---------- */
  var S = {
    carId: '', fuel: null, fuelErr: '', fuelStats: null,
    maint: null, maintErr: '', loadedAt: 0, loading: null,
    fuelForm: null, confirmDelFuel: '', maintForm: null, confirmDelMaint: ''
  };

  function loadFuel() {
    return api('/admin/api/fuel?carId=' + encodeURIComponent(S.carId)).then(function (j) {
      S.fuel = listOf(j, ['records', 'list', 'items']).map(normFuel).filter(Boolean);
      var st = (j && j.stats) || {};
      var local = computeStats(S.fuel);
      var trend = [];
      if (Array.isArray(st.trend)) {
        trend = st.trend.map(function (p) {
          if (typeof p === 'number') return { date: '', value: p };
          return { date: dateStr(pick(p, ['date', 'time'])), value: num(pick(p, ['value', 'consumption', 'avgConsumption', 'fuelConsumption'])) };
        }).filter(function (p) { return !isNaN(p.value) && p.value > 0; });
      }
      S.fuelStats = {
        avgConsumption: !isNaN(num(st.avgConsumption)) ? num(st.avgConsumption) : local.avgConsumption,
        costPerKm: !isNaN(num(st.costPerKm)) ? num(st.costPerKm) : local.costPerKm,
        monthCost: !isNaN(num(st.monthCost)) ? num(st.monthCost) : local.monthCost,
        totalCost: !isNaN(num(pick(st, ['totalCost', 'totalAmount', 'total']))) ? num(pick(st, ['totalCost', 'totalAmount', 'total'])) : local.totalCost,
        trend: trend.length ? trend : local.trend
      };
      S.fuelErr = '';
    }).catch(function (e) {
      S.fuel = null; S.fuelStats = null;
      S.fuelErr = (e && e.message) || '未获取';
    });
  }
  function loadMaint() {
    var odo = currentOdometer();
    var q = '/admin/api/maintenance?carId=' + encodeURIComponent(S.carId) + (odo ? '&odometer=' + odo : '');
    return api(q).then(function (j) {
      S.maint = {
        items: listOf(j, ['items', 'list']).map(normMaintItem).filter(Boolean),
        records: listOf(j, ['records', 'history']).map(normMaintRecord).filter(Boolean)
      };
      S.maintErr = '';
    }).catch(function (e) {
      S.maint = null;
      S.maintErr = (e && e.message) || '未获取';
    });
  }
  function loadAll(force, onlyMaint) {
    var cid = carId();
    if (!cid) { S.carId = ''; renderFuel(); renderMaint(); renderAlert(); return Promise.resolve(false); }
    if (cid !== S.carId) { S.carId = cid; S.fuel = null; S.maint = null; S.loadedAt = 0; }
    if (!force && S.loadedAt && Date.now() - S.loadedAt < 60000 && S.fuel && S.maint) return Promise.resolve(true);
    if (S.loading) return S.loading;
    var jobs = onlyMaint ? [loadMaint()] : [loadFuel(), loadMaint()];
    S.loading = Promise.all(jobs).then(function () {
      S.loading = null; S.loadedAt = Date.now();
      renderFuel(); renderMaint(); renderAlert();
      return true;
    });
    return S.loading;
  }

  /* ---------- 首页保养提醒条：临近/到期才显示，没有不占位 ---------- */
  function renderAlert() {
    var box = $('fmMaintAlert');
    if (!box) return;
    var items = (S.maint && S.maint.items) || [];
    var hot = items.filter(function (it) { var s = maintStatus(it); return s === 'due' || s === 'warn'; });
    if (!hot.length) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    var due = hot.filter(function (it) { return maintStatus(it) === 'due'; }).length;
    box.className = 'fm-alert' + (due ? ' due' : '');
    box.setAttribute('data-goto', 'maintenance');
    box.innerHTML = '<span class="fm-alert-dot"></span><span class="fm-alert-txt"><b>保养提醒</b> ' +
      esc(hot.map(function (it) { return it.name; }).slice(0, 3).join('、')) +
      (hot.length > 3 ? ' 等' + hot.length + '项' : '') + (due ? ' 已到期' : ' 临近到期') +
      '</span><span class="fm-go">›</span>';
    box.classList.remove('hidden');
    box.onclick = function () { if (window.CA && CA.pane) CA.pane('maintenance'); };
  }

  /* ---------- 通用小组件 ---------- */
  function errBox(kind, msg) {
    return '<div class="fm-card fm-empty"><div class="fm-empty-t">未获取</div>' +
      '<div class="fm-empty-d">' + esc(msg || '网络或服务暂时不可用') + '</div>' +
      '<button type="button" class="fm-pill" data-fm-retry="' + kind + '">重试</button></div>';
  }
  function noCarBox() {
    return '<div class="fm-card fm-empty"><div class="fm-empty-t">未绑定车辆</div>' +
      '<div class="fm-empty-d">绑定车辆后这里会显示记录</div></div>';
  }
  function loadingBox() {
    return '<div class="fm-card fm-empty"><div class="fm-empty-d">加载中…</div></div>';
  }
  function costSummaryHtml() {
    var fuelTotal = S.fuelStats ? S.fuelStats.totalCost : null;
    var mTotal = S.maint ? maintTotal(S.maint.records) : null;
    var all = (fuelTotal !== null && mTotal !== null) ? fuelTotal + mTotal : null;
    return '<div class="fm-card fm-cost"><div class="fm-cost-hd">养车成本</div>' +
      '<div class="fm-cost-row"><span>加油总花费</span><b>' + (fuelTotal === null ? '未获取' : fmtMoney(fuelTotal)) + '</b></div>' +
      '<div class="fm-cost-row"><span>保养总费用</span><b>' + (mTotal === null ? '未获取' : fmtMoney(mTotal)) + '</b></div>' +
      '<div class="fm-cost-row total"><span>合计</span><b>' + (all === null ? '未获取' : fmtMoney(all)) + '</b></div></div>';
  }
  function trendSvg(trend) {
    var pts = (trend || []).filter(function (p) { return p && !isNaN(num(p.value)) && num(p.value) > 0; });
    if (pts.length < 2) return '<div class="fm-trend-empty">满箱记录满两次后显示油耗趋势</div>';
    var w = 320, h = 92, pad = 10;
    var vals = pts.map(function (p) { return num(p.value); });
    var mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
    if (mx - mn < 0.5) { mx += 0.25; mn -= 0.25; }
    var xy = pts.map(function (p, i) {
      var x = pad + (w - pad * 2) * (pts.length === 1 ? 0.5 : i / (pts.length - 1));
      var y = h - pad - (h - pad * 2) * (num(p.value) - mn) / (mx - mn);
      return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
    });
    var line = xy.map(function (p) { return p[0] + ',' + p[1]; }).join(' ');
    var dots = xy.map(function (p) { return '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="3"/>'; }).join('');
    return '<svg class="fm-trend" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" aria-label="油耗趋势">' +
      '<polyline points="' + line + '"/>' + dots + '</svg>' +
      '<div class="fm-trend-lab"><span>' + esc(pts[0].date || '') + '</span><span>最新 ' + fmtN(vals[vals.length - 1], 1) + ' L/100km</span><span>' + esc(pts[pts.length - 1].date || '') + '</span></div>';
  }

  /* ---------- 加油页 ---------- */
  function fuelFormHtml() {
    var f = S.fuelForm;
    if (!f) return '';
    var remain = currentFuelLiters(), tank = tankLiters();
    var hint = '';
    if (remain !== null) {
      var fill = Math.max(0, Math.round((tank - remain) * 10) / 10);
      hint = '<div class="fm-hint">当前油量约 ' + fmtN(remain, 1) + ' L（油箱 ' + tank + ' L）' +
        (fill > 0 ? ' <button type="button" class="fm-chip" data-fm-fill="' + fill + '">满箱约加 ' + fill + ' L</button>' : '') + '</div>';
    }
    function field(label, id, type, val, ph, step) {
      return '<label class="fm-field"><span>' + label + '</span><input id="' + id + '" type="' + type + '"' +
        (step ? ' step="' + step + '" inputmode="decimal"' : '') +
        ' value="' + esc(val == null ? '' : val) + '" placeholder="' + ph + '"></label>';
    }
    return '<div class="fm-card fm-form"><div class="fm-form-t">' + (f.id ? '编辑加油记录' : '新增加油记录') + '</div>' + hint +
      '<div class="fm-grid">' +
      field('日期', 'fmFDate', 'date', f.date, '') +
      field('里程 km', 'fmFOdo', 'number', f.odometer, '当前里程', '1') +
      field('金额 元', 'fmFAmount', 'number', f.amount, '如 300', '0.01') +
      field('升数 L', 'fmFLiters', 'number', f.liters, '如 40', '0.01') +
      field('单价 元/L', 'fmFPrice', 'number', f.unitPrice, '如 7.5', '0.01') +
      '<label class="fm-field fm-check"><span>是否满箱</span><button type="button" id="fmFFull" class="fm-switch' + (f.fullTank ? ' on' : '') + '" aria-pressed="' + !!f.fullTank + '"><i></i></button></label>' +
      '</div>' +
      '<label class="fm-field fm-note"><span>备注</span><input id="fmFNote" type="text" value="' + esc(f.note || '') + '" placeholder="可选，如加油站"></label>' +
      '<div class="fm-form-btns"><button type="button" class="fm-btn ghost" data-fm-cancel>取消</button>' +
      '<button type="button" class="fm-btn" data-fm-save>' + (f.id ? '保存修改' : '保存记录') + '</button></div></div>';
  }
  function renderFuel() {
    var root = $('fmFuelRoot');
    if (!root) return;
    if (!carId()) { root.innerHTML = noCarBox(); return; }
    if (S.fuelErr && !S.fuel) { root.innerHTML = errBox('fuel', S.fuelErr) + fuelFormHtml(); return; }
    if (!S.fuel) { root.innerHTML = loadingBox(); return; }
    var st = S.fuelStats || computeStats(S.fuel);
    var html = '<div class="fm-stats">' +
      '<div class="fm-stat"><b>' + (st.avgConsumption === null ? '--' : fmtN(st.avgConsumption, 1)) + '</b><span>平均油耗 L/100km</span></div>' +
      '<div class="fm-stat"><b>' + (st.costPerKm === null ? '--' : fmtN(st.costPerKm, 2)) + '</b><span>每公里成本 元</span></div>' +
      '<div class="fm-stat"><b>' + fmtMoney(st.monthCost) + '</b><span>本月花费</span></div></div>' +
      '<div class="fm-card"><div class="fm-card-hd">油耗趋势</div>' + trendSvg(st.trend) + '</div>' +
      costSummaryHtml() +
      '<button type="button" class="fm-btn fm-add" data-fm-add>+ 新增加油记录</button>' +
      fuelFormHtml();
    if (!S.fuel.length) {
      html += '<div class="fm-card fm-empty"><div class="fm-empty-t">暂无加油记录</div>' +
        '<div class="fm-empty-d">加油后记一笔，油耗和成本会自动算出来</div></div>';
    } else {
      html += '<div class="fm-list">' + sortedFuel(S.fuel).reverse().map(function (r) {
        var id = String(r.id == null ? '' : r.id);
        var confirming = S.confirmDelFuel === id && id !== '';
        return '<div class="fm-row"><div class="fm-row-main"><div class="fm-row-t">' + esc(r.date || '未获取日期') +
          (r.fullTank ? ' <span class="fm-tag">满箱</span>' : '') + '</div>' +
          '<div class="fm-row-d">里程 ' + (isNaN(num(r.odometer)) ? '--' : fmtN(r.odometer, 0)) + ' km · ' +
          (isNaN(num(r.liters)) ? '--' : fmtN(r.liters, 2)) + ' L · 单价 ' +
          (isNaN(num(r.unitPrice)) ? '--' : fmtN(r.unitPrice, 2)) + ' 元/L' +
          (r.note ? ' · ' + esc(r.note) : '') + '</div></div>' +
          '<div class="fm-row-amt">' + fmtMoney(r.amount) + '</div>' +
          '<div class="fm-row-acts"><button type="button" class="fm-mini" data-fm-edit="' + esc(id) + '">编辑</button>' +
          '<button type="button" class="fm-mini danger" data-fm-del="' + esc(id) + '">' + (confirming ? '确认删除' : '删除') + '</button></div></div>';
      }).join('') + '</div>';
    }
    root.innerHTML = html;
  }
  function readFuelForm() {
    var f = S.fuelForm || {};
    function v(id) { var el = $(id); return el ? el.value : ''; }
    return {
      id: f.id || '', date: v('fmFDate') || todayStr(),
      odometer: v('fmFOdo'), amount: v('fmFAmount'), liters: v('fmFLiters'),
      unitPrice: v('fmFPrice'), fullTank: !!f.fullTank, note: v('fmFNote')
    };
  }
  function syncFuelCalc(changed) {
    if (!S.fuelForm) return;
    var next = calcFuel(readFuelForm(), changed);
    S.fuelForm = next;
    var map = { amount: 'fmFAmount', liters: 'fmFLiters', unitPrice: 'fmFPrice' };
    Object.keys(map).forEach(function (k) {
      if (k === changed) return;
      var el = $(map[k]);
      if (el && next[k] !== '' && next[k] != null) el.value = next[k];
    });
  }
  function saveFuel() {
    var f = calcFuel(readFuelForm(), '');
    if (!f.date) { toast('请选择日期'); return; }
    if (isNaN(num(f.odometer)) || num(f.odometer) < 0) { toast('请填写里程'); return; }
    if (isNaN(num(f.amount)) || num(f.amount) <= 0) { toast('请填写金额'); return; }
    if (isNaN(num(f.liters)) || num(f.liters) <= 0) { toast('请填写升数'); return; }
    var body = {
      carId: S.carId, date: f.date, odometer: num(f.odometer),
      amount: num(f.amount), liters: num(f.liters), fullTank: !!f.fullTank, note: f.note || ''
    };
    var req = f.id
      ? api('/admin/api/fuel', { method: 'PUT', body: JSON.stringify(Object.assign({ id: f.id }, body)) })
      : api('/admin/api/fuel', { method: 'POST', body: JSON.stringify(body) });
    req.then(function () {
      S.fuelForm = null; toast('已保存');
      return loadAll(true);
    }).catch(function (e) { toast('保存失败：' + ((e && e.message) || '未获取')); });
  }

  /* ---------- 保养页 ---------- */
  function maintFormHtml(item) {
    var f = S.maintForm;
    if (!f || String(f.itemId) !== String(item.id)) return '';
    if (f.kind === 'interval') {
      return '<div class="fm-subform"><div class="fm-grid">' +
        '<label class="fm-field"><span>间隔公里</span><input id="fmMIKm" type="number" inputmode="numeric" step="100" value="' + esc(f.intervalKm) + '" placeholder="如 5000"></label>' +
        '<label class="fm-field"><span>间隔月数</span><input id="fmMIMonths" type="number" inputmode="numeric" step="1" value="' + esc(f.intervalMonths) + '" placeholder="如 6"></label></div>' +
        '<div class="fm-form-btns"><button type="button" class="fm-btn ghost" data-fm-mcancel>取消</button>' +
        '<button type="button" class="fm-btn" data-fm-msave-interval>保存间隔</button></div></div>';
    }
    return '<div class="fm-subform"><div class="fm-grid">' +
      '<label class="fm-field"><span>日期</span><input id="fmMDate" type="date" value="' + esc(f.date) + '"></label>' +
      '<label class="fm-field"><span>里程 km</span><input id="fmMOdo" type="number" inputmode="numeric" step="1" value="' + esc(f.odometer) + '" placeholder="当前里程"></label>' +
      '<label class="fm-field"><span>费用 元</span><input id="fmMCost" type="number" inputmode="decimal" step="0.01" value="' + esc(f.cost) + '" placeholder="可选"></label>' +
      '<label class="fm-field"><span>备注</span><input id="fmMNote" type="text" value="' + esc(f.note || '') + '" placeholder="可选"></label></div>' +
      '<div class="fm-form-btns"><button type="button" class="fm-btn ghost" data-fm-mcancel>取消</button>' +
      '<button type="button" class="fm-btn" data-fm-msave-check>确认完成</button></div></div>';
  }
  function remainText(item) {
    var parts = [];
    if (!isNaN(num(item.remainKm))) parts.push(num(item.remainKm) <= 0 ? '已超 ' + fmtN(-num(item.remainKm), 0) + ' km' : '还剩 ' + fmtN(item.remainKm, 0) + ' km');
    if (!isNaN(num(item.remainDays))) parts.push(num(item.remainDays) <= 0 ? '已超 ' + fmtN(-num(item.remainDays), 0) + ' 天' : '还剩 ' + fmtN(item.remainDays, 0) + ' 天');
    return parts.length ? parts.join(' · ') : '剩余未获取';
  }
  function renderMaint() {
    var root = $('fmMaintRoot');
    if (!root) return;
    if (!carId()) { root.innerHTML = noCarBox(); return; }
    if (S.maintErr && !S.maint) { root.innerHTML = errBox('maint', S.maintErr); return; }
    if (!S.maint) { root.innerHTML = loadingBox(); return; }
    var labels = { ok: '正常', warn: '临近', due: '到期', unknown: '未获取' };
    var html = costSummaryHtml();
    if (!S.maint.items.length) {
      html += '<div class="fm-card fm-empty"><div class="fm-empty-t">暂无保养项目</div>' +
        '<div class="fm-empty-d">服务开通后这里会显示机油、滤芯等保养提醒</div></div>';
    } else {
      html += '<div class="fm-list">' + S.maint.items.map(function (it) {
        var st = maintStatus(it), id = String(it.id == null ? '' : it.id);
        var confirming = S.confirmDelMaint === id && id !== '';
        var meta = [];
        if (!isNaN(num(it.intervalKm))) meta.push('每 ' + fmtN(it.intervalKm, 0) + ' km');
        if (!isNaN(num(it.intervalMonths))) meta.push('每 ' + fmtN(it.intervalMonths, 0) + ' 个月');
        if (it.lastDate) meta.push('上次 ' + it.lastDate + (isNaN(num(it.lastOdometer)) ? '' : ' · ' + fmtN(it.lastOdometer, 0) + ' km'));
        return '<div class="fm-row col"><div class="fm-row-line"><div class="fm-row-main">' +
          '<div class="fm-row-t">' + esc(it.name) + ' <span class="fm-tag st-' + st + '">' + labels[st] + '</span></div>' +
          '<div class="fm-row-d">' + esc(remainText(it)) + (meta.length ? ' · ' + esc(meta.join(' · ')) : '') + '</div></div></div>' +
          '<div class="fm-row-acts left"><button type="button" class="fm-mini primary" data-fm-check="' + esc(id) + '">打卡完成</button>' +
          '<button type="button" class="fm-mini" data-fm-interval="' + esc(id) + '">改间隔</button>' +
          '<button type="button" class="fm-mini danger" data-fm-mdel="' + esc(id) + '">' + (confirming ? '确认删除' : '删除') + '</button></div>' +
          maintFormHtml(it) + '</div>';
      }).join('') + '</div>';
    }
    if (S.maint.records.length) {
      html += '<div class="fm-sec">保养记录</div><div class="fm-list">' +
        S.maint.records.slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; }).map(function (r) {
          return '<div class="fm-row"><div class="fm-row-main"><div class="fm-row-t">' + esc(r.name || '保养') + '</div>' +
            '<div class="fm-row-d">' + esc(r.date || '') + (isNaN(num(r.odometer)) ? '' : ' · ' + fmtN(r.odometer, 0) + ' km') +
            (r.note ? ' · ' + esc(r.note) : '') + '</div></div>' +
            '<div class="fm-row-amt">' + (isNaN(num(r.cost)) ? '--' : fmtMoney(r.cost)) + '</div></div>';
        }).join('') + '</div>';
    }
    root.innerHTML = html;
  }
  function findItem(id) {
    return ((S.maint && S.maint.items) || []).filter(function (it) { return String(it.id) === String(id); })[0] || null;
  }

  /* ---------- 事件（委托，容器只绑一次） ---------- */
  var bound = false;
  function bind() {
    if (bound) return;
    var fuelRoot = $('fmFuelRoot'), maintRoot = $('fmMaintRoot');
    if (!fuelRoot && !maintRoot) return;
    bound = true;
    if (fuelRoot) {
      fuelRoot.addEventListener('click', function (e) {
        var t = e.target;
        function hit(sel) { return t.closest ? t.closest(sel) : null; }
        var el;
        if ((el = hit('[data-fm-retry]'))) { loadAll(true); return; }
        if (hit('[data-fm-add]')) {
          var last = sortedFuel(S.fuel || []).slice(-1)[0];
          S.fuelForm = {
            id: '', date: todayStr(), odometer: currentOdometer() || '',
            amount: '', liters: '', unitPrice: last && !isNaN(num(last.unitPrice)) ? Math.round(num(last.unitPrice) * 100) / 100 : '',
            fullTank: true, note: ''
          };
          renderFuel(); return;
        }
        if ((el = hit('[data-fm-fill]'))) {
          if (S.fuelForm) { var li = $('fmFLiters'); if (li) { li.value = el.getAttribute('data-fm-fill'); syncFuelCalc('liters'); } }
          return;
        }
        if (hit('[data-fm-cancel]')) { S.fuelForm = null; renderFuel(); return; }
        if (hit('[data-fm-save]')) { saveFuel(); return; }
        if ((el = hit('#fmFFull'))) {
          if (S.fuelForm) { S.fuelForm = readFuelForm(); S.fuelForm.fullTank = !S.fuelForm.fullTank; renderFuel(); }
          return;
        }
        if ((el = hit('[data-fm-edit]'))) {
          var r = (S.fuel || []).filter(function (x) { return String(x.id) === el.getAttribute('data-fm-edit'); })[0];
          if (r) {
            S.fuelForm = {
              id: r.id, date: r.date || todayStr(), odometer: isNaN(num(r.odometer)) ? '' : r.odometer,
              amount: isNaN(num(r.amount)) ? '' : r.amount, liters: isNaN(num(r.liters)) ? '' : r.liters,
              unitPrice: isNaN(num(r.unitPrice)) ? '' : Math.round(num(r.unitPrice) * 100) / 100,
              fullTank: !!r.fullTank, note: r.note || ''
            };
            renderFuel();
          }
          return;
        }
        if ((el = hit('[data-fm-del]'))) {
          var id = el.getAttribute('data-fm-del');
          if (S.confirmDelFuel !== id) { S.confirmDelFuel = id; renderFuel(); return; }
          S.confirmDelFuel = '';
          api('/admin/api/fuel?id=' + encodeURIComponent(id) + '&carId=' + encodeURIComponent(S.carId), { method: 'DELETE' })
            .then(function () { toast('已删除'); return loadAll(true); })
            .catch(function (err) { toast('删除失败：' + ((err && err.message) || '未获取')); renderFuel(); });
        }
      });
      fuelRoot.addEventListener('input', function (e) {
        var map = { fmFAmount: 'amount', fmFLiters: 'liters', fmFPrice: 'unitPrice' };
        if (map[e.target.id]) syncFuelCalc(map[e.target.id]);
      });
    }
    if (maintRoot) {
      maintRoot.addEventListener('click', function (e) {
        var t = e.target;
        function hit(sel) { return t.closest ? t.closest(sel) : null; }
        var el;
        if (hit('[data-fm-retry]')) { loadAll(true); return; }
        if ((el = hit('[data-fm-check]'))) {
          S.maintForm = { kind: 'check', itemId: el.getAttribute('data-fm-check'), date: todayStr(), odometer: currentOdometer() || '', cost: '', note: '' };
          renderMaint(); return;
        }
        if ((el = hit('[data-fm-interval]'))) {
          var it = findItem(el.getAttribute('data-fm-interval'));
          S.maintForm = {
            kind: 'interval', itemId: el.getAttribute('data-fm-interval'),
            intervalKm: it && !isNaN(num(it.intervalKm)) ? it.intervalKm : '',
            intervalMonths: it && !isNaN(num(it.intervalMonths)) ? it.intervalMonths : ''
          };
          renderMaint(); return;
        }
        if (hit('[data-fm-mcancel]')) { S.maintForm = null; renderMaint(); return; }
        if (hit('[data-fm-msave-check]')) {
          var f = S.maintForm;
          var odo = num(($('fmMOdo') || {}).value);
          if (isNaN(odo) || odo < 0) { toast('请填写里程'); return; }
          var cost = num(($('fmMCost') || {}).value);
          api('/admin/api/maintenance', {
            method: 'POST',
            body: JSON.stringify({
              carId: S.carId, itemId: f.itemId, date: ($('fmMDate') || {}).value || todayStr(),
              odometer: odo, cost: isNaN(cost) ? 0 : cost, note: ($('fmMNote') || {}).value || ''
            })
          }).then(function () { S.maintForm = null; toast('已打卡'); return loadAll(true); })
            .catch(function (err) { toast('打卡失败：' + ((err && err.message) || '未获取')); });
          return;
        }
        if (hit('[data-fm-msave-interval]')) {
          var g = S.maintForm;
          var ik = num(($('fmMIKm') || {}).value), im = num(($('fmMIMonths') || {}).value);
          if ((isNaN(ik) || ik <= 0) && (isNaN(im) || im <= 0)) { toast('间隔公里或月数至少填一项'); return; }
          api('/admin/api/maintenance', {
            method: 'PUT',
            body: JSON.stringify({
              id: g.itemId, itemId: g.itemId, carId: S.carId,
              intervalKm: isNaN(ik) ? null : ik, intervalMonths: isNaN(im) ? null : im
            })
          }).then(function () { S.maintForm = null; toast('已保存'); return loadAll(true); })
            .catch(function (err) { toast('保存失败：' + ((err && err.message) || '未获取')); });
          return;
        }
        if ((el = hit('[data-fm-mdel]'))) {
          var id = el.getAttribute('data-fm-mdel');
          if (S.confirmDelMaint !== id) { S.confirmDelMaint = id; renderMaint(); return; }
          S.confirmDelMaint = '';
          api('/admin/api/maintenance?id=' + encodeURIComponent(id) + '&carId=' + encodeURIComponent(S.carId), { method: 'DELETE' })
            .then(function () { toast('已删除'); return loadAll(true); })
            .catch(function (err) { toast('删除失败：' + ((err && err.message) || '未获取')); renderMaint(); });
        }
      });
    }
  }

  /* ---------- 对外钩子 ---------- */
  var alertTimer = null;
  function onPane(name) {
    bind();
    if (name === 'fuel' || name === 'maintenance') {
      renderFuel(); renderMaint();
      loadAll(false);
    } else if (name === 'status') {
      /* 首页提醒后台查：延后发请求，不占冷启动关键路径；无临近/到期不占位。 */
      if (alertTimer) clearTimeout(alertTimer);
      alertTimer = setTimeout(function () {
        if (carId()) loadAll(false, true);
      }, 1500);
    }
  }
  window.CAFM = {
    onPane: onPane,
    refresh: function () { bind(); return loadAll(true); },
    _test: {
      calcFuel: calcFuel, computeStats: computeStats, maintStatus: maintStatus,
      maintTotal: maintTotal, normFuel: normFuel, normMaintItem: normMaintItem,
      renderFuel: renderFuel, renderMaint: renderMaint, renderAlert: renderAlert,
      setState: function (patch) { Object.assign(S, patch || {}); },
      getState: function () { return S; },
      loadAll: loadAll, api: api, registerDevice: registerDevice
    }
  };
  /* script 标签直载时 app.js 可能还没就绪：先绑容器，首页提醒等切页钩子触发；
     若已登录且停在首页，延后自查一次（同样不进冷启动关键路径）。 */
  bind();
  setTimeout(function () {
    bind();
    var home = document.querySelector('[data-pane="status"]');
    var app = $('app');
    if (home && !home.classList.contains('hidden') && app && !app.classList.contains('hidden') && carId()) {
      loadAll(false, true);
    }
  }, 2500);
})();
