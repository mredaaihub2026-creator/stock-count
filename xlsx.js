/* ===== zip (store only) + xlsx + csv + backup ===== */
(function (g) {
  'use strict';

  var CRCT = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(u8) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) c = CRCT[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  var enc = new TextEncoder();

  function zip(files) {
    var now = new Date();
    var dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xFFFF;
    var dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;
    var parts = [], central = [], offset = 0;
    for (var i = 0; i < files.length; i++) {
      var name = enc.encode(files[i].name);
      var data = files[i].data;
      var crc = crc32(data);
      var lh = new Uint8Array(30 + name.length);
      var d = new DataView(lh.buffer);
      d.setUint32(0, 0x04034b50, true); d.setUint16(4, 20, true); d.setUint16(6, 0x0800, true);
      d.setUint16(8, 0, true); d.setUint16(10, dosTime, true); d.setUint16(12, dosDate, true);
      d.setUint32(14, crc, true); d.setUint32(18, data.length, true); d.setUint32(22, data.length, true);
      d.setUint16(26, name.length, true); d.setUint16(28, 0, true);
      lh.set(name, 30);
      parts.push(lh, data);
      var cd = new Uint8Array(46 + name.length);
      var e = new DataView(cd.buffer);
      e.setUint32(0, 0x02014b50, true); e.setUint16(4, 20, true); e.setUint16(6, 20, true);
      e.setUint16(8, 0x0800, true); e.setUint16(10, 0, true);
      e.setUint16(12, dosTime, true); e.setUint16(14, dosDate, true);
      e.setUint32(16, crc, true); e.setUint32(20, data.length, true); e.setUint32(24, data.length, true);
      e.setUint16(28, name.length, true); e.setUint16(30, 0, true); e.setUint16(32, 0, true);
      e.setUint16(34, 0, true); e.setUint16(36, 0, true); e.setUint32(38, 0, true);
      e.setUint32(42, offset, true);
      cd.set(name, 46);
      central.push(cd);
      offset += lh.length + data.length;
    }
    var cdStart = offset, cdLen = 0;
    for (var j = 0; j < central.length; j++) { parts.push(central[j]); cdLen += central[j].length; }
    var end = new Uint8Array(22);
    var v = new DataView(end.buffer);
    v.setUint32(0, 0x06054b50, true); v.setUint16(4, 0, true); v.setUint16(6, 0, true);
    v.setUint16(8, files.length, true); v.setUint16(10, files.length, true);
    v.setUint32(12, cdLen, true); v.setUint32(16, cdStart, true); v.setUint16(20, 0, true);
    parts.push(end);
    return new Blob(parts, { type: 'application/zip' });
  }

  function unzipStored(buf) {
    var u8 = new Uint8Array(buf), dv = new DataView(buf), i = u8.length - 22;
    while (i >= 0 && dv.getUint32(i, true) !== 0x06054b50) i--;
    if (i < 0) throw new Error('مش ملف ZIP صحيح');
    var n = dv.getUint16(i + 10, true), cdOff = dv.getUint32(i + 16, true);
    var out = {}, p = cdOff, dec = new TextDecoder();
    for (var k = 0; k < n; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('ZIP تالف');
      var method = dv.getUint16(p + 10, true);
      var csize = dv.getUint32(p + 20, true);
      var nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      var lho = dv.getUint32(p + 42, true);
      var name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      if (method !== 0) throw new Error('النسخة مضغوطة، مش مدعومة');
      var lnlen = dv.getUint16(lho + 26, true), lelen = dv.getUint16(lho + 28, true);
      var start = lho + 30 + lnlen + lelen;
      out[name] = u8.slice(start, start + csize);
      p += 46 + nlen + elen + clen;
    }
    return out;
  }

  function xe(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  }
  function colName(n) { // 0 -> A
    var s = '';
    n = n + 1;
    while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }
  function b64ToU8(b64) {
    var bin = atob(b64), a = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return a;
  }
  function dataUrlToU8(u) {
    var i = u.indexOf(',');
    return b64ToU8(u.slice(i + 1));
  }

  /* rows: [{desc, qty, ts, thumb}] ; opts {title} */
  function buildXlsx(rows, opts) {
    opts = opts || {};
    var HEAD = ['م', 'الوصف', 'العدد', 'التاريخ', 'الوقت', 'الصورة', 'ملاحظات'];
    var ROW_PT = 78;               // row height in points
    var COLS = [6, 34, 9, 12, 10, 15, 22];
    var ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    var xdr = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
    var a = 'http://schemas.openxmlformats.org/drawingml/2006/main';
    var rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

    var files = [], media = [], anchors = [];
    var sheetRows = [];

    // header
    var hr = '<row r="1" ht="26" customHeight="1">';
    for (var c = 0; c < HEAD.length; c++) {
      hr += '<c r="' + colName(c) + '1" t="inlineStr" s="1"><is><t>' + xe(HEAD[c]) + '</t></is></c>';
    }
    hr += '</row>';
    sheetRows.push(hr);

    var imgId = 0;
    for (var i = 0; i < rows.length; i++) {
      var it = rows[i], r = i + 2;
      var dt = new Date(it.ts);
      var dstr = dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate());
      var tstr = pad(dt.getHours()) + ':' + pad(dt.getMinutes());
      var row = '<row r="' + r + '" ht="' + ROW_PT + '" customHeight="1">';
      row += '<c r="A' + r + '"><v>' + (i + 1) + '</v></c>';
      row += '<c r="B' + r + '" t="inlineStr" s="2"><is><t xml:space="preserve">' + xe(it.desc || '') + '</t></is></c>';
      row += '<c r="C' + r + '"><v>' + (Number(it.qty) || 0) + '</v></c>';
      row += '<c r="D' + r + '" t="inlineStr"><is><t>' + dstr + '</t></is></c>';
      row += '<c r="E' + r + '" t="inlineStr"><is><t>' + tstr + '</t></is></c>';
      row += '<c r="F' + r + '"/>';
      row += '<c r="G' + r + '"/>';
      row += '</row>';
      sheetRows.push(row);

      if (it.thumb && it.thumb.indexOf('data:image/jpeg') === 0) {
        imgId++;
        var name = 'image' + imgId + '.jpeg';
        media.push({ name: name, data: dataUrlToU8(it.thumb) });
        anchors.push(
          '<xdr:twoCellAnchor editAs="oneCell">' +
          '<xdr:from><xdr:col>5</xdr:col><xdr:colOff>38000</xdr:colOff><xdr:row>' + (r - 1) + '</xdr:row><xdr:rowOff>38000</xdr:rowOff></xdr:from>' +
          '<xdr:to><xdr:col>6</xdr:col><xdr:colOff>-38000</xdr:colOff><xdr:row>' + r + '</xdr:row><xdr:rowOff>-38000</xdr:rowOff></xdr:to>' +
          '<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="' + (imgId + 1) + '" name="Picture ' + imgId + '"/>' +
          '<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>' +
          '<xdr:blipFill><a:blip xmlns:r="' + rel + '" r:embed="rId' + imgId + '"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>' +
          '<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="900000" cy="900000"/></a:xfrm>' +
          '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:twoCellAnchor>'
        );
      }
    }

    // totals
    var tr = rows.length + 2;
    sheetRows.push('<row r="' + tr + '" ht="24" customHeight="1">' +
      '<c r="A' + tr + '" s="1"/>' +
      '<c r="B' + tr + '" t="inlineStr" s="1"><is><t>الإجمالي</t></is></c>' +
      '<c r="C' + tr + '" s="1"><f>SUM(C2:C' + (tr - 1) + ')</f></c>' +
      '<c r="D' + tr + '" s="1"/><c r="E' + tr + '" s="1"/><c r="F' + tr + '" s="1"/><c r="G' + tr + '" s="1"/>' +
      '</row>');

    var cols = '<cols>';
    for (var cc = 0; cc < COLS.length; cc++) cols += '<col min="' + (cc + 1) + '" max="' + (cc + 1) + '" width="' + COLS[cc] + '" customWidth="1"/>';
    cols += '</cols>';

    var sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="' + ns + '" xmlns:r="' + rel + '">' +
      '<sheetViews><sheetView rightToLeft="1" tabSelected="1" workbookViewId="0">' +
      '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
      '</sheetView></sheetViews>' +
      cols + '<sheetData>' + sheetRows.join('') + '</sheetData>' +
      (imgId ? '<drawing r:id="rId1"/>' : '') +
      '</worksheet>';

    files.push({ name: '[Content_Types].xml', data: enc.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Default Extension="jpeg" ContentType="image/jpeg"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      (imgId ? '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' : '') +
      '</Types>') });

    files.push({ name: '_rels/.rels', data: enc.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="' + rel + '/officeDocument" Target="xl/workbook.xml"/></Relationships>') });

    files.push({ name: 'xl/workbook.xml', data: enc.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="' + ns + '" xmlns:r="' + rel + '"><sheets>' +
      '<sheet name="الجرد" sheetId="1" r:id="rId1"/></sheets></workbook>') });

    files.push({ name: 'xl/_rels/workbook.xml.rels', data: enc.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="' + rel + '/worksheet" Target="worksheets/sheet1.xml"/>' +
      '<Relationship Id="rId2" Type="' + rel + '/styles" Target="styles.xml"/></Relationships>') });

    files.push({ name: 'xl/styles.xml', data: enc.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="' + ns + '">' +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="12"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>' +
      '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FF0F5C56"/><bgColor indexed="64"/></patternFill></fill></fills>' +
      '<borders count="1"><border/></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="center" horizontal="right"/></xf></cellXfs>' +
      '</styleSheet>') });

    files.push({ name: 'xl/worksheets/sheet1.xml', data: enc.encode(sheet) });

    if (imgId) {
      files.push({ name: 'xl/worksheets/_rels/sheet1.xml.rels', data: enc.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="' + rel + '/drawing" Target="../drawings/drawing1.xml"/></Relationships>') });

      files.push({ name: 'xl/drawings/drawing1.xml', data: enc.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<xdr:wsDr xmlns:xdr="' + xdr + '" xmlns:a="' + a + '">' + anchors.join('') + '</xdr:wsDr>') });

      var drels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">';
      for (var m = 0; m < media.length; m++) {
        drels += '<Relationship Id="rId' + (m + 1) + '" Type="' + rel + '/image" Target="../media/' + media[m].name + '"/>';
      }
      drels += '</Relationships>';
      files.push({ name: 'xl/drawings/_rels/drawing1.xml.rels', data: enc.encode(drels) });
      for (var mm = 0; mm < media.length; mm++) files.push({ name: 'xl/media/' + media[mm].name, data: media[mm].data });
    }

    return zip(files);
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function buildCsv(rows) {
    var lines = [['م', 'الوصف', 'العدد', 'التاريخ', 'الوقت', 'ملاحظات'].join(',')];
    for (var i = 0; i < rows.length; i++) {
      var it = rows[i], d = new Date(it.ts);
      var cells = [
        String(i + 1),
        '"' + String(it.desc || '').replace(/"/g, '""') + '"',
        String(Number(it.qty) || 0),
        d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()),
        pad(d.getHours()) + ':' + pad(d.getMinutes()),
        ''
      ];
      lines.push(cells.join(','));
    }
    var total = rows.reduce(function (s, x) { return s + (Number(x.qty) || 0); }, 0);
    lines.push(['', '"الإجمالي"', String(total), '', '', ''].join(','));
    return new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  }

  /* backup: zip with data.json + photos/<id>.jpg (full size) */
  async function buildBackup(sessions, items) {
    var files = [];
    var meta = { app: 'jard', version: 1, sessions: sessions, items: [] };
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var row = { id: it.id, sessionId: it.sessionId, ts: it.ts, qty: it.qty, desc: it.desc, thumb: it.thumb, photo: null };
      if (it.photo instanceof Blob) {
        row.photo = 'photos/' + it.id + '.jpg';
        files.push({ name: row.photo, data: new Uint8Array(await it.photo.arrayBuffer()) });
      }
      meta.items.push(row);
    }
    files.unshift({ name: 'data.json', data: enc.encode(JSON.stringify(meta)) });
    return zip(files);
  }

  async function readBackup(buf) {
    var files = unzipStored(buf);
    if (!files['data.json']) throw new Error('مفيش data.json جوه الملف');
    var meta = JSON.parse(new TextDecoder().decode(files['data.json']));
    var items = [];
    for (var i = 0; i < meta.items.length; i++) {
      var r = meta.items[i];
      var photo = null;
      if (r.photo && files[r.photo]) photo = new Blob([files[r.photo]], { type: 'image/jpeg' });
      items.push({ id: r.id, sessionId: r.sessionId, ts: r.ts, qty: r.qty, desc: r.desc, thumb: r.thumb, photo: photo });
    }
    return { sessions: meta.sessions || [], items: items };
  }

  g.JZ = { zip: zip, buildXlsx: buildXlsx, buildCsv: buildCsv, buildBackup: buildBackup, readBackup: readBackup, crc32: crc32 };
})(window);
