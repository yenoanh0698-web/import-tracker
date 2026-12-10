/**
 * export.js – Xuất báo cáo Excel (.xls tiếng Việt chuẩn UTF-8) & In / Xuất PDF.
 */
window.Exporter = (function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function downloadHtmlAsXls(filename, title, sheetsHtml) {
    var html = '\ufeff<html xmlns:o="urn:schemas-microsoft-com:office:office" ' +
      'xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">' +
      '<head><meta charset="UTF-8"><title>' + esc(title) + '</title>' +
      '<style>body{font-family:Arial,sans-serif;font-size:11pt}' +
      'table{border-collapse:collapse;margin-bottom:18px}th,td{border:1px solid #94a3b8;padding:6px 8px;vertical-align:top}' +
      'th{background:#dbeafe;font-weight:bold}h2{color:#1e3a8a;margin:12px 0 6px}.num{mso-number-format:"\\@"}</style>' +
      '</head><body>' + sheetsHtml + '</body></html>';
    var blob = new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function buildTable(headers, rows) {
    var th = '<tr>' + headers.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr>';
    var tr = rows.map(function (r) {
      return '<tr>' + r.map(function (c) { return '<td class="num">' + esc(c) + '</td>'; }).join('') + '</tr>';
    }).join('');
    return '<table>' + th + tr + '</table>';
  }

  function exportShipments(shipments, ctx, filename) {
    var rows = shipments.map(function (s, idx) {
      var co = ctx.companyMap[s.companyId] || {};
      var d = s.docs || {};
      var itemNames = (s.items || []).map(function (it) { return it.name; }).filter(Boolean).join('; ');
      var ports = (s.items || []).map(function (it) { return it.port; }).filter(Boolean).join('; ');
      return [
        idx + 1,
        s.code,
        Core.TYPE_LABEL[s.type] || s.type,
        co.name || '',
        s.title || itemNames,
        ctx.stageName(s),
        d.contractNo || '',
        Core.fmtDate(d.contractDate),
        d.contractTotal ? (d.contractTotal + ' ' + (d.contractCurrency || '')) : '',
        d.invoiceNo || '',
        d.invoiceTotal ? (d.invoiceTotal + ' ' + (d.invoiceCurrency || '')) : '',
        d.blNo || '',
        d.customsNo || '',
        ports,
        Core.fmtDate(s.createdAt ? s.createdAt.slice(0, 10) : ''),
        Core.fmtDate(s.completedAt ? s.completedAt.slice(0, 10) : '')
      ];
    });
    var html = '<h2>DANH SÁCH HỒ SƠ NHẬP KHẨU & ĐĂNG KÝ SẢN PHẨM</h2>' +
      '<p>Ngày xuất: ' + Core.fmtDate(Core.today()) + ' — Tổng số: ' + shipments.length + ' hồ sơ</p>' +
      buildTable([
        'STT', 'Mã hồ sơ', 'Phân loại', 'Công ty', 'Tên lô / Sản phẩm', 'Giai đoạn',
        'Số Contract', 'Ngày ký Contract', 'Tổng tiền Contract', 'Số Invoice', 'Tổng tiền Invoice',
        'Số Bill of Lading', 'Số tờ khai', 'Cửa khẩu', 'Ngày tạo', 'Ngày hoàn tất'
      ], rows);
    downloadHtmlAsXls(filename || ('Ho-so-' + Core.today() + '.xls'), 'Danh sách hồ sơ', html);
  }

  function exportSingleShipment(s, ctx) {
    var co = ctx.companyMap[s.companyId] || {};
    var d = s.docs || {};
    var infoRows = [
      ['Mã hồ sơ', s.code, 'Phân loại', Core.TYPE_LABEL[s.type] || s.type],
      ['Công ty', co.name || '', 'Mã số thuế', co.taxCode || ''],
      ['Địa chỉ công ty', co.address || '', 'Liên hệ', (co.phone || '') + (co.email ? ' / ' + co.email : '')],
      ['Giai đoạn hiện tại', ctx.stageName(s), 'Địa điểm tập kết', s.location || '']
    ];
    if (s.type === 'import') {
      infoRows.push(
        ['Số Sale Contract', d.contractNo || '', 'Ngày ký Contract', Core.fmtDate(d.contractDate)],
        ['Tổng tiền Contract', (d.contractTotal || '') + ' ' + (d.contractCurrency || ''), 'Tổng tiền Invoice', (d.invoiceTotal || '') + ' ' + (d.invoiceCurrency || '')],
        ['Số Invoice', d.invoiceNo || '', 'Số Bill of Lading', d.blNo || ''],
        ['ETD / ETA', Core.fmtDate(d.etd) + ' – ' + Core.fmtDate(d.eta), 'Số tờ khai', d.customsNo || '']
      );
    } else {
      infoRows.push(
        ['Sản phẩm đăng ký', d.productName || '', 'Hình thức', d.form || ''],
        ['MSTN', d.mstn || '', 'Ngày đăng ký MSTN', Core.fmtDate(d.mstnDate)],
        ['Ngày công bố TCCS', Core.fmtDate(d.tccsDate), 'Quy chuẩn', ctx.regLabel(d.regulationId)]
      );
    }

    var itemRows = (s.items || []).map(function (it, idx) {
      return [
        idx + 1, it.name || '', it.spec || '', it.origin || '', it.manufacturer || '',
        Core.fmtDate(it.fromDate), Core.fmtDate(it.toDate), it.port || '',
        it.weight || '', it.weightUnit || '', it.qty || '', it.qtyUnit || '',
        ctx.regLabel(it.regulationId), it.tccs || '', it.lot || '', Core.fmtDate(it.mfg), Core.fmtDate(it.exp)
      ];
    });

    var ckRows = [];
    (s.checklist || []).forEach(function (g) {
      (g.items || []).forEach(function (it) {
        var st = (Core.ITEM_STATUS[it.status] && Core.ITEM_STATUS[it.status].label) || it.status;
        ckRows.push([g.name, it.name, st, it.guide || '', it.error || '']);
      });
    });

    var html = '<h2>HỒ SƠ THEO DÕI: ' + esc(s.code) + ' – ' + esc(s.title || '') + '</h2>' +
      buildTable(['Trường', 'Giá trị', 'Trường', 'Giá trị'], infoRows) +
      '<h2>I. DANH SÁCH HÀNG HÓA</h2>' +
      buildTable([
        'STT', 'Tên hàng hóa', 'Đặc tính kỹ thuật', 'Xuất xứ', 'Nhà sản xuất',
        'Từ ngày', 'Đến ngày', 'Cửa khẩu nhập', 'Khối lượng', 'ĐVT KL', 'Số lượng', 'ĐVT SL',
        'Quy chuẩn kỹ thuật', 'TCCS', 'Lot No.', 'Mfg', 'Exp'
      ], itemRows) +
      '<h2>II. TIẾN ĐỘ CHECKLIST HỒ SƠ</h2>' +
      buildTable(['Nhóm', 'Hạng mục', 'Trạng thái', 'Hướng dẫn kiểm tra', 'Lỗi phát sinh'], ckRows);

    downloadHtmlAsXls(s.code + '.xls', s.code, html);
  }

  function exportProducts(products, companyMap, regLabel) {
    var rows = products.map(function (p, i) {
      var info = Core.tccsInfo(p);
      var co = companyMap[p.companyId] || {};
      return [
        i + 1, co.name || '', p.mstn || '', p.name || '', p.spec || '', p.form || '',
        Core.fmtDate(p.mstnDate), Core.isTccsPublished(p) ? 'Đã công bố' : 'Chưa công bố', p.tccsCode || '',
        Core.fmtDate(p.tccsDate), Core.fmtDate(info.expiry),
        info.daysLeft == null ? '' : info.daysLeft + ' ngày', info.label,
        p.manufacturer || '', p.origin || '', regLabel(p.regulationId)
      ];
    });
    var html = '<h2>DANH SÁCH SẢN PHẨM ĐĂNG KÝ & THEO DÕI HẠN TCCS</h2>' +
      buildTable([
        'STT', 'Công ty', 'Mã số tiếp nhận (MSTN)', 'Sản phẩm', 'Đặc tính kỹ thuật', 'Hình thức',
        'Ngày đăng ký MSTN', 'Công bố TCCS', 'Mã TCCS công bố', 'Ngày công bố TCCS', 'Ngày hết hạn TCCS (+5 năm)',
        'Số ngày còn lại', 'Trạng thái', 'Nhà sản xuất', 'Xuất xứ', 'Quy chuẩn kỹ thuật'
      ], rows);
    downloadHtmlAsXls('San-pham-TCCS-' + Core.today() + '.xls', 'Sản phẩm đăng ký', html);
  }

  return {
    exportShipments: exportShipments,
    exportSingleShipment: exportSingleShipment,
    exportProducts: exportProducts
  };
})();
