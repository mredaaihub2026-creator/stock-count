/* ===== جرد المخزن ===== */
(function () {
  'use strict';

  var GEMINI_KEY = '';        // مفتاح المستخدم من الإعدادات (اختياري)
  var PROXY_URL = 'https://script.google.com/macros/s/AKfycby-cuCWQhNeqWqXP6NCYqedUeU3MbwfQHyeQ_dTXxJIq_gxFS8iXlZhs0ApHZyA4M8XnQ/exec';
  var MODELS = ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest'];
  var PROMPT = 'أنت بتساعد في جرد مخزن فندق. بص للصورة واكتب وصف قصير جداً للقطعة اللي فيها: إيه هي، مادتها، لونها، وأي حاجة تميزها عن القطعة اللي جنبها على الرف. '
    + 'من 3 لـ 8 كلمات بالمصري، عبارة واحدة بس، من غير جملة كاملة ومن غير أي كلام زيادة. '
    + 'لو الصورة مش واضحة أو فيها أكتر من حاجة واحدة اكتب: غير واضح';

  var $ = function (id) { return document.getElementById(id); };
  var db = null, items = [], sessions = [], curId = null, sheet = null;
  var keyCooldown = 0, busy = false;

  /* ---------- idb ---------- */
  function openDB() {
    return new Promise(function (res, rej) {
      var r = indexedDB.open('jard', 1);
      r.onupgradeneeded = function () {
        var d = r.result;
        if (!d.objectStoreNames.contains('items')) {
          var s = d.createObjectStore('items', { keyPath: 'id' });
          s.createIndex('session', 'sessionId');
        }
        if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'k' });
      };
      r.onsuccess = function () { db = r.result; res(db); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function rq(r) { return new Promise(function (res, rej) { r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; }); }
  function store(n, m) { return db.transaction(n, m).objectStore(n); }
  function metaGet(k, dflt) { return rq(store('meta', 'readonly').get(k)).then(function (v) { return v ? v.v : dflt; }); }
  function metaSet(k, v) { return rq(store('meta', 'readwrite').put({ k: k, v: v })); }

  /* ---------- utils ---------- */
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dstr(d) { return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear(); }
  function tstr(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function toast(msg, ms) {
    var t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.hidden = true; }, ms || 2600);
  }
  function download(blob, name) {
    var u = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = u; a.download = name; a.rel = 'noopener';
    document.body.appendChild(a); a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(u); }, 4000);
  }

  /* ---------- state ---------- */
  function loadAll() {
    return Promise.all([
      metaGet('sessions', null), metaGet('cur', null), metaGet('autodesc', true),
      metaGet('autocam', true), metaGet('apikey', ''), rq(store('items', 'readonly').getAll())
    ]).then(function (r) {
      sessions = r[0]; curId = r[1];
      if (!sessions || !sessions.length) {
        sessions = [{ id: uid(), name: 'جرد ' + dstr(new Date()), startedAt: Date.now() }];
        curId = sessions[0].id;
        metaSet('sessions', sessions); metaSet('cur', curId);
      }
      if (!curId || !sessions.some(function (s) { return s.id === curId; })) curId = sessions[sessions.length - 1].id;
      items = r[5] || [];
      state.autoDesc = r[2] !== false; state.autoCam = r[3] !== false; state.apiKey = r[4] || '';
    });
  }
  var state = { autoDesc: true, autoCam: true, apiKey: '' };

  function curItems() {
    return items.filter(function (i) { return i.sessionId === curId; }).sort(function (a, b) { return a.ts - b.ts; });
  }

  /* ---------- render ---------- */
  function render() {
    var list = curItems();
    var total = list.reduce(function (s, i) { return s + (Number(i.qty) || 0); }, 0);
    $('cItems').textContent = list.length;
    $('cQty').textContent = total;

    var sel = $('sessionSel');
    sel.innerHTML = sessions.map(function (s) {
      return '<option value="' + s.id + '"' + (s.id === curId ? ' selected' : '') + '>' + esc(s.name) + '</option>';
    }).join('');

    var html = list.map(function (i) {
      var d = new Date(i.ts);
      return '<div class="it" data-id="' + i.id + '">'
        + (i.thumb ? '<img src="' + i.thumb + '" alt="">' : '<img alt="">')
        + '<div class="tx"><div class="d' + (i.desc ? '' : ' blank') + '">' + (i.desc ? esc(i.desc) : 'من غير وصف') + '</div>'
        + '<div class="m">' + tstr(d) + ' · ' + dstr(d) + '</div></div>'
        + '<div class="q">' + (Number(i.qty) || 0) + '<small>عدد</small></div></div>';
    }).join('');
    $('list').innerHTML = html;
    $('empty').style.display = list.length ? 'none' : 'block';

    Array.prototype.forEach.call($('list').children, function (el) {
      el.addEventListener('click', function () { editItem(el.getAttribute('data-id')); });
    });
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  /* ---------- image ---------- */
  function loadImg(file) {
    return new Promise(function (res, rej) {
      var u = URL.createObjectURL(file), im = new Image();
      im.onload = function () { URL.revokeObjectURL(u); res(im); };
      im.onerror = function () { URL.revokeObjectURL(u); rej(new Error('مش قادر أقرا الصورة')); };
      im.src = u;
    });
  }
  function toBlob(cv, q) { return new Promise(function (r) { cv.toBlob(r, 'image/jpeg', q); }); }
  function blobToDataUrl(b) { return new Promise(function (r) { var f = new FileReader(); f.onload = function () { r(f.result); }; f.readAsDataURL(b); }); }
  function draw(im, max, q) {
    var s = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
    var w = Math.max(1, Math.round(im.naturalWidth * s)), h = Math.max(1, Math.round(im.naturalHeight * s));
    var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    cv.getContext('2d').drawImage(im, 0, 0, w, h);
    return toBlob(cv, q);
  }
  function compress(file) {
    return loadImg(file).then(function (im) {
      return Promise.all([draw(im, 1400, 0.82), draw(im, 340, 0.72), draw(im, 640, 0.78)]);
    }).then(function (b) {
      return Promise.all([blobToDataUrl(b[1]), blobToDataUrl(b[2])]).then(function (u) {
        return { photo: b[0], thumb: u[0], api: u[1].split(',')[1] };
      });
    });
  }

  /* ---------- gemini ---------- */
  function cleanDesc(t) {
    t = String(t || '').replace(/[\r\n]+/g, ' ').replace(/^["'«»\s.]+|["'«»\s.]+$/g, '').trim();
    if (t.length > 90) t = t.slice(0, 90).trim();
    return t;
  }
  var VAGUE = /^(غير واضح|مش واضح|لا يظهر|غير محدد|شيء|قطعة|عنصر|صورة|غير معروف)/;
  function isVague(t) {
    var w = String(t || '').split(/\s+/).filter(Boolean);
    return w.length < 2 || VAGUE.test(t) || /قطعة معدنية|شيء ما|غير قابل|لا يمكن/.test(t);
  }
  function gemini(b64) {
    if (PROXY_URL) {
      return fetch(PROXY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ image: b64 })
      }).then(function (r) {
        if (r.status === 429) { keyCooldown = Date.now() + 90000; return { ok: false, why: 'limit' }; }
        if (!r.ok) return { ok: false, why: 'fail' };
        return r.json().then(function (j) {
          var t = cleanDesc(j && j.text);
          if (!t) return { ok: false, why: 'fail' };
          return { ok: true, text: t, vague: isVague(t) };
        });
      }).catch(function () { return { ok: false, why: 'fail' }; });
    }
    var key = (state.apiKey || GEMINI_KEY || '').trim();
    if (!key) return Promise.resolve({ ok: false, why: 'nokey' });
    if (Date.now() < keyCooldown) return Promise.resolve({ ok: false, why: 'limit' });
    var i = 0;
    function attempt() {
      if (i >= MODELS.length) return Promise.resolve({ ok: false, why: 'fail' });
      var m = MODELS[i++];
      var ctl = new AbortController();
      var to = setTimeout(function () { ctl.abort(); }, 15000);
      return fetch('https://generativelanguage.googleapis.com/v1beta/models/' + m + ':generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ parts: [{ text: PROMPT }, { inline_data: { mime_type: 'image/jpeg', data: b64 } }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 120 }
        }),
        signal: ctl.signal
      }).then(function (r) {
        clearTimeout(to);
        if (r.status === 429) { keyCooldown = Date.now() + 90000; return { ok: false, why: 'limit' }; }
        if (!r.ok) return attempt();
        return r.json().then(function (j) {
          var c = j.candidates && j.candidates[0];
          var t = c && c.content && c.content.parts ? c.content.parts.map(function (p) { return p.text || ''; }).join(' ') : '';
          t = cleanDesc(t);
          if (!t) return attempt();
          return { ok: true, text: t, vague: isVague(t) };
        });
      }).catch(function () { clearTimeout(to); return attempt(); });
    }
    return attempt();
  }

  /* ---------- capture sheet ---------- */
  function openSheet(o) {
    sheet = o;
    $('shPhoto').classList.toggle('on', !!o.thumb);
    $('shPhoto').src = o.thumb || '';
    $('shNoPhoto').style.display = o.thumb ? 'none' : 'block';
    $('shTitle').textContent = o.mode === 'edit' ? 'تعديل قطعة' : 'قطعة جديدة';
    $('shDel').hidden = o.mode !== 'edit';
    $('shGal').style.display = o.mode === 'edit' ? 'none' : '';
    $('descIn').value = o.desc || '';
    $('descIn').classList.remove('need');
    setHint(o.hint || '', o.hintWarn);
    drawQty();
    $('sheet').hidden = false;
  }
  function closeSheet() { $('sheet').hidden = true; sheet = null; }
  function drawQty() {
    var d = $('qtyDisp');
    d.textContent = sheet.qty === '' ? '1' : sheet.qty;
    d.classList.toggle('ph', sheet.qty === '');
  }
  function setHint(t, warn) {
    var h = $('descHint');
    h.textContent = t || '';
    h.className = 'desc-hint' + (warn ? ' warn' : '');
  }

  function startNew(file) {
    toast('بجهّز الصورة…', 1200);
    compress(file).then(function (c) {
      openSheet({ mode: 'new', photo: c.photo, thumb: c.thumb, qty: '', desc: '', hint: state.autoDesc ? 'بيوصف الصورة…' : 'اكتب الوصف لو محتاج' });
      if (state.autoDesc) {
        var mySheet = sheet;
        gemini(c.api).then(function (r) {
          if (sheet !== mySheet) return;
          if (r.ok) {
            sheet.desc = r.text;
            $('descIn').value = r.text;
            if (r.vague) { $('descIn').classList.add('need'); setHint('الوصف مش واضح — عدّله بكلمتين', true); }
            else setHint('الوصف اتكتب من الصورة — عدّله لو محتاج');
          } else if (r.why === 'limit') setHint('الوصف التلقائي وقف مؤقتاً (حد الاستخدام) — اكتب الوصف', true);
          else if (r.why === 'nokey') setHint('الوصف التلقائي مقفول (مفيش مفتاح) — اكتب الوصف', true);
          else setHint('الوصف التلقائي مشتغلش — اكتب الوصف', true);
        });
      }
    }).catch(function (e) { toast(e.message || 'الصورة مش راضية تتحمّل'); });
  }

  function editItem(id) {
    var it = items.filter(function (x) { return x.id === id; })[0];
    if (!it) return;
    openSheet({ mode: 'edit', id: it.id, photo: it.photo, thumb: it.thumb, qty: String(it.qty), desc: it.desc || '', ts: it.ts, hint: '' });
  }

  function saveItem(closeAfter) {
    if (!sheet) return;
    var q = sheet.qty === '' ? 1 : parseInt(sheet.qty, 10);
    if (!isFinite(q) || q < 0) { toast('العدد مش صحيح'); return; }
    var desc = $('descIn').value.trim();
    var rec = {
      id: sheet.id || uid(),
      sessionId: curId,
      ts: sheet.ts || Date.now(),
      qty: q,
      desc: desc,
      thumb: sheet.thumb || '',
      photo: sheet.photo || null
    };
    var next = !closeAfter && state.autoCam && sheet.mode === 'new';
    if (next) { try { $('cam').click(); } catch (e) { } }
    rq(store('items', 'readwrite').put(rec)).then(function () {
      return loadAll();
    }).then(function () {
      render(); closeSheet();
      if (!next) toast('اتحفظت');
    }).catch(function () { toast('مش قادر أحفظ — جرّب تاني'); });
  }

  function delItem() {
    if (!sheet || !sheet.id) return;
    var id = sheet.id;
    rq(store('items', 'readwrite').delete(id)).then(function () { return loadAll(); }).then(function () {
      render(); closeSheet(); toast('اتشالت');
    });
  }

  /* ---------- export ---------- */
  function stamp() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function curName() { var s = sessions.filter(function (x) { return x.id === curId; })[0]; return s ? s.name : 'جرد'; }

  function exportXlsx() {
    var list = curItems();
    if (!list.length) { toast('مفيش حاجة تتصدّر'); return; }
    toast('بجهّز الملف…', 4000);
    var b = JZ.buildXlsx(list.map(function (i) { return { desc: i.desc, qty: i.qty, ts: i.ts, thumb: i.thumb }; }));
    download(b, curName().replace(/[\\/:*?"<>|]/g, ' ') + ' ' + stamp() + '.xlsx');
  }
  function exportCsv() {
    var list = curItems();
    if (!list.length) { toast('مفيش حاجة تتصدّر'); return; }
    download(JZ.buildCsv(list), curName().replace(/[\\/:*?"<>|]/g, ' ') + ' ' + stamp() + '.csv');
  }
  function backup() {
    toast('بجهّز النسخة…', 5000);
    JZ.buildBackup(sessions, items).then(function (b) { download(b, 'jard-backup-' + stamp() + '.zip'); })
      .catch(function () { toast('النسخة مشتغلتش'); });
  }

  /* ---------- settings ---------- */
  function openSettings() {
    $('stAuto').checked = state.autoDesc;
    $('stCam').checked = state.autoCam;
    $('stKey').value = state.apiKey;
    $('stName').value = curName();
    $('stAbout').textContent = 'الأصناف في كل الجردات: ' + items.length + ' · الجرد الحالي: ' + curItems().length
      + ' · البيانات على الموبايل بس. اعمل نسخة احتياطية لو هتغيّر الموبايل.';
    $('settings').hidden = false;
  }

  /* ---------- wire ---------- */
  function wire() {
    $('btnShot').addEventListener('click', function () { $('cam').click(); });
    $('cam').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) startNew(f);
    });
    $('gal').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) startNew(f);
    });
    $('shGal').addEventListener('click', function () { $('gal').click(); });
    $('shCancel').addEventListener('click', closeSheet);
    $('descIn').addEventListener('input', function () {
      if (!sheet) return;
      sheet.desc = this.value;
      this.classList.remove('need');
    });
    Array.prototype.forEach.call(document.querySelectorAll('.pad button'), function (b) {
      b.addEventListener('click', function () {
        if (!sheet) return;
        var k = b.getAttribute('data-k');
        if (k === 'C') sheet.qty = '';
        else if (k === '<') sheet.qty = sheet.qty.slice(0, -1);
        else {
          var v = (sheet.qty === '0' ? '' : sheet.qty) + k;
          if (v.length > 6) return;
          sheet.qty = v;
        }
        drawQty();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.step'), function (b) {
      b.addEventListener('click', function () {
        if (!sheet) return;
        var d = parseInt(b.getAttribute('data-step'), 10);
        var v = (sheet.qty === '' ? 1 : parseInt(sheet.qty, 10) || 0) + d;
        sheet.qty = String(Math.max(0, v));
        drawQty();
      });
    });
    $('shSave').addEventListener('click', function () { saveItem(false); });
    $('shSaveClose').addEventListener('click', function () { saveItem(true); });
    $('shDel').addEventListener('click', delItem);
    $('btnExport').addEventListener('click', exportXlsx);
    $('btnSettings').addEventListener('click', openSettings);
    $('stClose').addEventListener('click', function () {
      state.autoDesc = $('stAuto').checked; state.autoCam = $('stCam').checked;
      state.apiKey = $('stKey').value.trim();
      metaSet('autodesc', state.autoDesc); metaSet('autocam', state.autoCam); metaSet('apikey', state.apiKey);
      var nm = $('stName').value.trim();
      if (nm && nm !== curName()) {
        sessions.forEach(function (s) { if (s.id === curId) s.name = nm; });
        metaSet('sessions', sessions); render();
      }
      $('settings').hidden = true;
    });
    $('stBackup').addEventListener('click', backup);
    $('stCsv').addEventListener('click', exportCsv);
    $('stRestore').addEventListener('click', function () { $('restoreFile').click(); });
    $('restoreFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f) return;
      f.arrayBuffer().then(JZ.readBackup).then(function (r) {
        if (!r.items.length) { toast('النسخة فاضية'); return; }
        if (!confirm('استرجاع ' + r.items.length + ' صنف؟ ده هيضيفهم على اللي موجود.')) return;
        var tx = db.transaction('items', 'readwrite'), os = tx.objectStore('items');
        r.items.forEach(function (i) { os.put(i); });
        return new Promise(function (res) { tx.oncomplete = res; }).then(function () {
          var merged = sessions.slice();
          r.sessions.forEach(function (s) { if (!merged.some(function (m) { return m.id === s.id; })) merged.push(s); });
          sessions = merged; metaSet('sessions', sessions);
          return loadAll();
        }).then(function () { render(); toast('اترجعت'); });
      }).catch(function (e) { toast(e.message || 'الملف مش مفهوم'); });
    });
    $('sessionSel').addEventListener('change', function () {
      curId = this.value; metaSet('cur', curId); render();
    });
    $('btnNew').addEventListener('click', function () {
      var d = new Date();
      var nm = prompt('اسم الجرد الجديد:', 'جرد ' + dstr(d));
      if (nm === null) return;
      nm = nm.trim() || ('جرد ' + dstr(d));
      sessions.push({ id: uid(), name: nm, startedAt: Date.now() });
      curId = sessions[sessions.length - 1].id;
      metaSet('sessions', sessions); metaSet('cur', curId); render();
      toast('جرد جديد: ' + nm);
    });
    $('hintClose').addEventListener('click', function () {
      $('hint').style.display = 'none';
      try { localStorage.setItem('hintOff', '1'); } catch (e) { }
    });
  }

  /* ---------- boot ---------- */
  openDB().then(loadAll).then(function () {
    wire(); render();
    try { if (localStorage.getItem('hintOff')) $('hint').style.display = 'none'; } catch (e) { }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () { });
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(function () { });
  }).catch(function (e) {
    document.body.innerHTML = '<p style="padding:24px;font:16px sans-serif">مش قادر أفتح قاعدة البيانات: ' + esc(e && e.message) + '</p>';
  });
})();
