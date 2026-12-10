/**
 * core.js – Logic nghiệp vụ dùng chung.
 * File này chạy ở 2 nơi:
 *   1. Trình duyệt (chế độ Demo + các hàm tiện ích như tính hạn TCCS)
 *   2. Google Apps Script (được copy sang backend/Core.gs bằng scripts/sync-core.ps1)
 * KHÔNG dùng API riêng của trình duyệt hoặc Apps Script trong file này.
 */
var Core = (function () {
  'use strict';

  var ROLE_LEVEL = { viewer: 1, editor: 2, admin: 3 };
  var ROLE_LABEL = { viewer: 'Đối tác (chỉ xem)', editor: 'Biên tập', admin: 'Quản trị' };
  var TYPE_LABEL = { import: 'Nhập khẩu', domestic: 'Sản xuất trong nước' };
  var ITEM_STATUS = {
    none: { label: 'Chưa có', color: 'gray' },
    received: { label: 'Đã nhận', color: 'blue' },
    error: { label: 'Lỗi', color: 'red' },
    ok: { label: 'Đạt', color: 'green' }
  };
  var EMAIL_LEVELS = [90, 30, 7, 0]; // số ngày trước hạn TCCS sẽ gửi email (0 = đã hết hạn)

  // ---------------------------------------------------------------- tiện ích
  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
  function nowIso() { return new Date().toISOString(); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function toDateStr(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function today() { return toDateStr(new Date()); }
  function parseDate(s) {
    if (!s) return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s));
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3]);
  }
  function addMonths(s, n) {
    var d = parseDate(s); if (!d) return '';
    var day = d.getDate();
    d.setDate(1); d.setMonth(d.getMonth() + n);
    var last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, last));
    return toDateStr(d);
  }
  function addYears(s, n) { return addMonths(s, n * 12); }
  function daysBetween(a, b) {
    var da = parseDate(a), db = parseDate(b);
    if (!da || !db) return null;
    return Math.round((db - da) / 86400000);
  }
  function fmtDate(s) {
    var d = parseDate(s); if (!d) return '';
    return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear();
  }
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function norm(s) { return String(s || '').trim().toLowerCase(); }
  function fail(msg) { throw new Error(msg); }

  /** Kiểm tra sản phẩm đã công bố TCCS chưa (tương thích dữ liệu cũ: có ngày tccsDate -> xem như đã công bố) */
  function isTccsPublished(p) {
    if (!p) return false;
    if (p.tccsPublished === true || p.tccsPublished === 'true') return true;
    if (p.tccsPublished === false || p.tccsPublished === 'false') return false;
    return !!p.tccsDate;
  }

  /** Thông tin hạn TCCS: hết hạn = ngày công bố + 5 năm; cảnh báo đỏ khi còn ≤ 3 tháng */
  function tccsInfo(p) {
    if (!p || !p.tccsDate) return { expiry: '', daysLeft: null, level: 'none', label: 'Chưa có ngày công bố' };
    var expiry = addYears(p.tccsDate, 5);
    var t = today();
    var daysLeft = daysBetween(t, expiry);
    var level = 'ok', label = 'Còn hạn';
    if (daysLeft < 0) { level = 'expired'; label = 'Đã hết hạn'; }
    else if (addMonths(expiry, -3) <= t) { level = 'warn'; label = 'Sắp hết hạn'; }
    return { expiry: expiry, daysLeft: daysLeft, level: level, label: label };
  }

  // ---------------------------------------------------------------- mặc định
  function mkItems(list) {
    return list.map(function (x) {
      return { id: uid('it'), name: x[0], guide: x[1] || '' };
    });
  }
  function defaultSettings() {
    return {
      stagesImport: [
        { id: 'st_doc', name: 'Document Prepare', color: '#64748b' },
        { id: 'st_order', name: 'Order', color: '#0ea5e9' },
        { id: 'st_confirm', name: 'Confirmation', color: '#6366f1' },
        { id: 'st_transit', name: 'In transit', color: '#f59e0b' },
        { id: 'st_customs', name: 'Customs declaration (Thông quan)', color: '#ef4444' },
        { id: 'st_cert', name: 'Certificate regulation', color: '#8b5cf6' },
        { id: 'st_done', name: 'Complete', color: '#16a34a' }
      ],
      stagesDomestic: [
        { id: 'sd_prepare', name: 'Chuẩn bị hồ sơ', color: '#64748b' },
        { id: 'sd_hopquy', name: 'Hợp quy', color: '#0ea5e9' },
        { id: 'sd_mstn', name: 'Đăng ký mã số tiếp nhận', color: '#f59e0b' },
        { id: 'sd_tccs', name: 'Công bố TCCS', color: '#8b5cf6' },
        { id: 'sd_done', name: 'Complete', color: '#16a34a' }
      ],
      checklistImport: [
        { id: 'g_basic', name: '1. Hồ sơ cơ bản', items: mkItems([
          ['Tiêu chuẩn cơ sở', ''],
          ['Free sale', ''],
          ['Nhãn sản phẩm', 'NSX/ Cty nhập (Tên + địa chỉ), xuất xứ']
        ]) },
        { id: 'g_import', name: '2. Nhập khẩu', items: mkItems([
          ['Contract', 'Số hợp đồng'],
          ['Invoice', 'Tổng tiền khớp với Sale contract'],
          ['Packing list', 'Tên sản phẩm trùng với nhãn'],
          ['Bill of lading', 'Tên sản phẩm trùng với nhãn'],
          ['CoA', 'Chỉ tiêu kỹ thuật + an toàn'],
          ['Ảnh hàng hóa', '1. Ảnh cận nhãn SP, ảnh chụp các góc\n2. Thông tin Lot/ Exp/ Mfg trùng CoA']
        ]) },
        { id: 'g_reg', name: '3. Đăng ký & Công bố', items: mkItems([
          ['Hợp quy', ''],
          ['Công bố TCCS', '']
        ]) }
      ],
      checklistDomestic: [
        { id: 'g_prepare', name: '1. Chuẩn bị hồ sơ', items: mkItems([
          ['Giấy đủ điều kiện sản xuất', ''],
          ['Kết quả kiểm nghiệm', ''],
          ['Nhãn', ''],
          ['TCCS', ''],
          ['Hình sản phẩm', '']
        ]) },
        { id: 'g_hopquy', name: '2. Hợp quy', items: mkItems([['Hợp quy', '']]) },
        { id: 'g_mstn', name: '3. Đăng ký mã số tiếp nhận', items: mkItems([['Đăng ký mã số tiếp nhận', 'Ghi MSTN + ngày đăng ký vào phần Thông tin đăng ký']]) },
        { id: 'g_tccs', name: '4. Công bố TCCS', items: mkItems([['Công bố TCCS', 'Ghi ngày công bố TCCS vào phần Thông tin đăng ký']]) }
      ],
      crossCheck: {
        cols: [
          { id: 'label', name: 'Nhãn' },
          { id: 'contract', name: 'Sale Contract' },
          { id: 'invoice', name: 'Invoice' },
          { id: 'packing', name: 'Packing list' },
          { id: 'bl', name: 'Bill of Lading' },
          { id: 'coa', name: 'CoA' },
          { id: 'photo', name: 'Ảnh hàng' }
        ],
        rows: [
          { id: 'r_name', name: 'Tên sản phẩm', cols: ['label', 'contract', 'invoice', 'packing', 'bl', 'coa', 'photo'] },
          { id: 'r_mfr', name: 'NSX (Tên + địa chỉ)', cols: ['label'] },
          { id: 'r_origin', name: 'Xuất xứ', cols: ['label'] },
          { id: 'r_importer', name: 'Cty nhập (Tên + địa chỉ)', cols: ['label', 'contract', 'invoice', 'bl'] },
          { id: 'r_total', name: 'Tổng tiền (Total amount)', cols: ['contract', 'invoice'] },
          { id: 'r_lot', name: 'Lot / Mfg / Exp', cols: ['label', 'coa', 'photo'] },
          { id: 'r_spec', name: 'Chỉ tiêu kỹ thuật + an toàn (khớp TCCS/QCVN)', cols: ['coa'] }
        ]
      },
      notifyEmails: [],
      notifyCompanyEmail: false
    };
  }
  var DEFAULT_COMPANIES = ['Vinova', 'Hydroglows', 'Phan Vân', 'Importify', 'Aquanova'];
  var DEFAULT_REGULATIONS = [
    ['QCVN 93:2025/BNNMT', 'Về thức ăn hỗn hợp'],
    ['QCVN 94:2025/BNNMT', 'Về chất bổ sung, thức ăn bổ sung'],
    ['QCVN 100:2025/BNNMT', 'Về thức ăn tươi sống'],
    ['QCVN 97:2025/BNNMT', 'Về hóa chất, chế phẩm sinh học xử lý môi trường'],
    ['QCVN 01-190:2020/BNNPTNT', 'Thức ăn chăn nuôi và Nguyên liệu sản xuất thức ăn thủy sản']
  ];
  var PUBLIC_SETTING_KEYS = ['stagesImport', 'stagesDomestic', 'checklistImport', 'checklistDomestic', 'crossCheck'];
  var ADMIN_SETTING_KEYS = ['notifyEmails', 'notifyCompanyEmail'];

  /** Khởi tạo dữ liệu ban đầu nếu còn trống */
  function seed(store) {
    var defs = defaultSettings();
    Object.keys(defs).forEach(function (k) {
      if (store.getSetting(k) == null) store.setSetting(k, defs[k]);
    });
    if (store.all('Companies').length === 0) {
      DEFAULT_COMPANIES.forEach(function (name) {
        store.put('Companies', { id: uid('co'), name: name, taxCode: '', address: '', email: '', phone: '', contact: '',
          categories: [], note: '', createdAt: nowIso(), updatedAt: nowIso(), updatedBy: 'system', rev: 1 });
      });
    }
    if (store.all('Regulations').length === 0) {
      DEFAULT_REGULATIONS.forEach(function (r) {
        store.put('Regulations', { id: uid('qc'), code: r[0], name: r[1], link: '', note: '', updatedAt: nowIso() });
      });
    }
    store.bump();
  }

  // ---------------------------------------------------------------- quyền
  function resolveUser(store, email, adminEmail) {
    email = norm(email);
    if (!email) return null;
    if (adminEmail && email === norm(adminEmail)) {
      return { email: email, name: 'Quản trị', role: 'admin', companyIds: [] };
    }
    var u = store.all('Users').filter(function (x) { return norm(x.id) === email && x.active !== false; })[0];
    if (!u) return null;
    return { email: email, name: u.name || email, role: u.role || 'viewer', companyIds: u.companyIds || [] };
  }
  function need(user, role) {
    if (!user || ROLE_LEVEL[user.role] < ROLE_LEVEL[role]) fail('Bạn không có quyền thực hiện thao tác này.');
  }
  function canSeeCompany(user, companyId) {
    if (user.role !== 'viewer') return true;
    return (user.companyIds || []).indexOf(companyId) >= 0;
  }
  function viewShipment(user, s) {
    if (user.role !== 'viewer') return s;
    var c = clone(s);
    delete c.internalNote;
    c.history = (c.history || []).map(function (h) { return { at: h.at, text: h.text }; });
    return c;
  }

  // ---------------------------------------------------------------- helpers lô hàng
  function stagesOf(store, type) {
    return store.getSetting(type === 'domestic' ? 'stagesDomestic' : 'stagesImport') || [];
  }
  function isDoneStage(stages, stageId) {
    return stages.length > 0 && stages[stages.length - 1].id === stageId;
  }
  function stageName(stages, id) {
    var s = stages.filter(function (x) { return x.id === id; })[0];
    return s ? s.name : '(không rõ)';
  }
  function freshChecklist(tpl) {
    return clone(tpl || []).map(function (g) {
      return { id: g.id, name: g.name, items: (g.items || []).map(function (it) {
        return { id: it.id, name: it.name, guide: it.guide || '', status: 'none', error: '', files: [] };
      }) };
    });
  }
  function nextCode(store, type) {
    var year = new Date().getFullYear();
    var prefix = (type === 'domestic' ? 'SX' : 'NK') + '-' + year + '-';
    var max = 0;
    store.all('Shipments').forEach(function (s) {
      if (s.code && s.code.indexOf(prefix) === 0) {
        var n = parseInt(s.code.slice(prefix.length), 10);
        if (n > max) max = n;
      }
    });
    var num = String(max + 1);
    while (num.length < 3) num = '0' + num;
    return prefix + num;
  }
  function pushHistory(s, user, text) {
    s.history = s.history || [];
    s.history.unshift({ at: nowIso(), by: user.email, text: text });
    if (s.history.length > 200) s.history.length = 200;
  }
  /** Khi hồ sơ trong nước hoàn tất -> ghi MSTN / ngày công bố TCCS vào Sản phẩm đăng ký */
  function syncDomesticProduct(store, s, user) {
    var d = s.docs || {};
    if (s.type !== 'domestic' || !d.mstn) return;
    var name = d.productName || ((s.items && s.items[0] && s.items[0].name) || s.title);
    var prods = store.all('Products');
    var p = prods.filter(function (x) { return x.companyId === s.companyId && norm(x.mstn) === norm(d.mstn); })[0];
    if (!p) p = { id: uid('pr'), companyId: s.companyId, rev: 0, notified: {} };
    p.mstn = d.mstn; p.name = p.name || name; p.form = p.form || d.form || 'Sản xuất trong nước';
    if (s.items && s.items[0] && s.items[0].spec) p.spec = p.spec || s.items[0].spec;
    if (d.mstnDate) p.mstnDate = d.mstnDate;
    if (d.tccsDate) p.tccsDate = d.tccsDate;
    var tccsDone = (s.checklist || []).some(function (g) {
      return (g.items || []).some(function (it) {
        return it.status === 'ok' && norm(it.name).indexOf('công bố tccs') >= 0;
      });
    });
    if (d.tccsDate || tccsDone) p.tccsPublished = true;
    if (d.regulationId) p.regulationId = d.regulationId;
    p.updatedAt = nowIso(); p.updatedBy = user.email; p.rev = (p.rev || 0) + 1;
    store.put('Products', p);
  }
  function checkRev(old, incoming) {
    if (old && incoming.rev != null && Number(old.rev || 0) !== Number(incoming.rev || 0)) {
      fail('Dữ liệu vừa được ' + (old.updatedBy || 'người khác') + ' cập nhật. Vui lòng tải lại trang để xem bản mới nhất.');
    }
  }
  function findById(store, table, id) {
    return store.all(table).filter(function (x) { return x.id === id; })[0] || null;
  }
  function findFileInShipment(s, fileId) {
    var found = null;
    (s.checklist || []).forEach(function (g) {
      (g.items || []).forEach(function (it) {
        (it.files || []).forEach(function (f) { if (f.id === fileId) found = f; });
      });
    });
    (s.attachments || []).forEach(function (f) { if (f.id === fileId) found = f; });
    return found;
  }

  // ---------------------------------------------------------------- API
  var H = {};

  H.bootstrap = function (store, user) {
    var settings = {};
    PUBLIC_SETTING_KEYS.forEach(function (k) { settings[k] = store.getSetting(k); });
    var res = {
      me: user,
      settings: settings,
      companies: store.all('Companies').filter(function (c) { return canSeeCompany(user, c.id); }),
      products: store.all('Products').filter(function (p) { return canSeeCompany(user, p.companyId); })
        .map(function (p) { p.tccsPublished = isTccsPublished(p); return p; }),
      shipments: store.all('Shipments').filter(function (s) { return canSeeCompany(user, s.companyId); })
        .map(function (s) { return viewShipment(user, s); }),
      regulations: store.all('Regulations'),
      version: store.version()
    };
    if (user.role === 'admin') {
      ADMIN_SETTING_KEYS.forEach(function (k) { settings[k] = store.getSetting(k); });
      res.users = store.all('Users');
      var vault = store.getSetting('vault');
      res.vaultReady = !!vault;
    }
    if (user.role !== 'viewer') {
      res.users = res.users || store.all('Users').map(function (u) { return { id: u.id, name: u.name, role: u.role }; });
    }
    return res;
  };

  H.version = function (store) { return { version: store.version() }; };

  // ---- Công ty
  H.saveCompany = function (store, user, p) {
    need(user, 'editor');
    var c = p.company || fail('Thiếu dữ liệu công ty.');
    if (!String(c.name || '').trim()) fail('Tên công ty không được để trống.');
    var old = c.id ? findById(store, 'Companies', c.id) : null;
    checkRev(old, c);
    var dup = store.all('Companies').filter(function (x) { return norm(x.name) === norm(c.name) && x.id !== c.id; })[0];
    if (dup) fail('Đã có công ty tên "' + c.name + '".');
    c.id = c.id || uid('co');
    c.createdAt = (old && old.createdAt) || nowIso();
    c.updatedAt = nowIso(); c.updatedBy = user.email; c.rev = (old ? Number(old.rev || 0) : 0) + 1;
    c.categories = c.categories || [];
    store.put('Companies', c);
    store.log(user.email, old ? 'Sửa công ty' : 'Tạo công ty', c.name);
    store.bump();
    return { company: c };
  };
  H.deleteCompany = function (store, user, p) {
    need(user, 'admin');
    var used = store.all('Shipments').some(function (s) { return s.companyId === p.id; });
    if (used) fail('Công ty đang có hồ sơ, không thể xóa. Hãy xóa/chuyển hồ sơ trước.');
    var c = findById(store, 'Companies', p.id);
    store.all('Products').forEach(function (x) { if (x.companyId === p.id) store.del('Products', x.id); });
    store.all('Credentials').forEach(function (x) { if (x.companyId === p.id) store.del('Credentials', x.id); });
    store.del('Companies', p.id);
    store.log(user.email, 'Xóa công ty', c ? c.name : p.id);
    store.bump();
    return { ok: true };
  };

  // ---- Sản phẩm đăng ký
  H.saveProduct = function (store, user, p) {
    need(user, 'editor');
    var x = p.product || fail('Thiếu dữ liệu sản phẩm.');
    if (!x.companyId) fail('Chưa chọn công ty.');
    if (!String(x.name || '').trim()) fail('Tên sản phẩm không được để trống.');
    var old = x.id ? findById(store, 'Products', x.id) : null;
    checkRev(old, x);
    x.id = x.id || uid('pr');
    x.tccsPublished = isTccsPublished(x);
    // đổi ngày công bố -> reset các mốc email đã gửi
    x.notified = (old && old.tccsDate === x.tccsDate) ? (old.notified || {}) : {};
    x.updatedAt = nowIso(); x.updatedBy = user.email; x.rev = (old ? Number(old.rev || 0) : 0) + 1;
    store.put('Products', x);
    store.log(user.email, old ? 'Sửa sản phẩm' : 'Thêm sản phẩm', x.name);
    store.bump();
    return { product: x };
  };
  H.deleteProduct = function (store, user, p) {
    need(user, 'editor');
    var x = findById(store, 'Products', p.id);
    store.del('Products', p.id);
    store.log(user.email, 'Xóa sản phẩm', x ? x.name : p.id);
    store.bump();
    return { ok: true };
  };

  // ---- Hồ sơ / lô hàng
  H.createShipment = function (store, user, p) {
    need(user, 'editor');
    var type = p.type === 'domestic' ? 'domestic' : 'import';
    if (!p.companyId || !findById(store, 'Companies', p.companyId)) fail('Chưa chọn công ty.');
    var stages = stagesOf(store, type);
    if (!stages.length) fail('Chưa cấu hình quy trình.');
    var s = {
      id: uid('sh'), code: nextCode(store, type), type: type, companyId: p.companyId,
      title: p.title || '', stageId: stages[0].id, status: 'active', assignee: user.email,
      deadline: '', stageDeadlines: {}, docs: p.docs || {}, items: p.items || [], location: p.location || '',
      checklist: freshChecklist(store.getSetting(type === 'domestic' ? 'checklistDomestic' : 'checklistImport')),
      crossCheck: type === 'import' ? (function () {
        var t = clone(store.getSetting('crossCheck')) || { rows: [], cols: [] };
        t.cells = {}; t.notes = {}; return t;
      })() : null,
      attachments: [], internalNote: '', customerNote: '', history: [],
      createdAt: nowIso(), completedAt: '', updatedAt: nowIso(), updatedBy: user.email, rev: 1
    };
    pushHistory(s, user, 'Tạo hồ sơ (' + TYPE_LABEL[type] + ')');
    store.put('Shipments', s);
    store.log(user.email, 'Tạo hồ sơ', s.code);
    store.bump();
    return { shipment: s };
  };

  H.saveShipment = function (store, user, p) {
    need(user, 'editor');
    var s = p.shipment || fail('Thiếu dữ liệu hồ sơ.');
    var old = findById(store, 'Shipments', s.id) || fail('Không tìm thấy hồ sơ.');
    checkRev(old, s);
    var stages = stagesOf(store, old.type);
    // không cho đổi các trường hệ thống
    s.type = old.type; s.code = old.code; s.createdAt = old.createdAt;
    s.history = old.history || [];
    if (s.internalNote == null) s.internalNote = old.internalNote || '';
    if (s.stageId !== old.stageId) {
      pushHistory(s, user, 'Chuyển giai đoạn: ' + stageName(stages, old.stageId) + ' → ' + stageName(stages, s.stageId));
    }
    if (p.note) pushHistory(s, user, p.note);
    var done = isDoneStage(stages, s.stageId);
    s.status = done ? 'done' : 'active';
    if (done && old.status !== 'done') { s.completedAt = nowIso(); syncDomesticProduct(store, s, user); }
    if (!done) s.completedAt = '';
    s.updatedAt = nowIso(); s.updatedBy = user.email; s.rev = Number(old.rev || 0) + 1;
    store.put('Shipments', s);
    store.bump();
    return { shipment: s };
  };

  H.moveShipment = function (store, user, p) {
    need(user, 'editor');
    var s = clone(findById(store, 'Shipments', p.id) || fail('Không tìm thấy hồ sơ.'));
    if (s.stageId === p.stageId) return { shipment: s };
    var stages = stagesOf(store, s.type);
    if (!stages.some(function (x) { return x.id === p.stageId; })) fail('Giai đoạn không tồn tại.');
    s.stageId = p.stageId;
    return H.saveShipment(store, user, { shipment: s });
  };

  H.reopenShipment = function (store, user, p) {
    need(user, 'editor');
    var s = clone(findById(store, 'Shipments', p.id) || fail('Không tìm thấy hồ sơ.'));
    var stages = stagesOf(store, s.type);
    s.stageId = stages.length > 1 ? stages[stages.length - 2].id : stages[0].id;
    return H.saveShipment(store, user, { shipment: s, note: 'Mở lại hồ sơ' });
  };

  H.cloneShipment = function (store, user, p) {
    need(user, 'editor');
    var src = findById(store, 'Shipments', p.id) || fail('Không tìm thấy hồ sơ.');
    var r = H.createShipment(store, user, { type: src.type, companyId: src.companyId, title: src.title,
      items: clone(src.items || []).map(function (it) { it.fromDate = ''; it.toDate = ''; it.lot = ''; it.mfg = ''; it.exp = ''; return it; }),
      location: src.location });
    var s = r.shipment;
    pushHistory(s, user, 'Nhân bản từ ' + src.code);
    store.put('Shipments', s);
    return r;
  };

  H.deleteShipment = function (store, user, p) {
    need(user, 'admin');
    var s = findById(store, 'Shipments', p.id);
    store.del('Shipments', p.id);
    store.log(user.email, 'Xóa hồ sơ', s ? s.code : p.id);
    store.bump();
    return { ok: true };
  };

  // ---- File đính kèm
  H.uploadFile = function (store, user, p) {
    need(user, 'editor');
    var s = findById(store, 'Shipments', p.shipmentId) || fail('Không tìm thấy hồ sơ.');
    var c = findById(store, 'Companies', s.companyId) || { name: 'Khác' };
    if (!p.base64) fail('File trống.');
    var meta = store.saveFile({ name: p.name, mime: p.mime || 'application/octet-stream' }, p.base64, [c.name, s.code]);
    store.log(user.email, 'Tải file', s.code + ' / ' + p.name);
    return { file: { id: meta.id, name: p.name, mime: p.mime, size: p.size || 0, at: nowIso(), by: user.email } };
  };
  H.getFile = function (store, user, p) {
    var s = findById(store, 'Shipments', p.shipmentId) || fail('Không tìm thấy hồ sơ.');
    if (!canSeeCompany(user, s.companyId)) fail('Bạn không có quyền xem file này.');
    if (!findFileInShipment(s, p.fileId)) fail('File không thuộc hồ sơ này.');
    return store.readFile(p.fileId);
  };

  // ---- Quy chuẩn
  H.saveRegulation = function (store, user, p) {
    need(user, 'editor');
    var r = p.regulation || fail('Thiếu dữ liệu.');
    if (!String(r.code || '').trim()) fail('Mã quy chuẩn không được để trống.');
    r.id = r.id || uid('qc'); r.updatedAt = nowIso();
    store.put('Regulations', r);
    store.bump();
    return { regulation: r };
  };
  H.deleteRegulation = function (store, user, p) {
    need(user, 'admin');
    store.del('Regulations', p.id); store.bump();
    return { ok: true };
  };

  // ---- Cài đặt
  H.saveSetting = function (store, user, p) {
    need(user, 'admin');
    var allowed = PUBLIC_SETTING_KEYS.concat(ADMIN_SETTING_KEYS);
    if (allowed.indexOf(p.key) < 0) fail('Cài đặt không hợp lệ.');
    if ((p.key === 'stagesImport' || p.key === 'stagesDomestic') && (!p.value || p.value.length < 2)) {
      fail('Quy trình phải có ít nhất 2 giai đoạn (giai đoạn cuối là "hoàn tất").');
    }
    store.setSetting(p.key, p.value);
    store.log(user.email, 'Sửa cài đặt', p.key);
    store.bump();
    return { ok: true };
  };

  // ---- Người dùng
  H.saveUser = function (store, user, p) {
    need(user, 'admin');
    var u = p.user || fail('Thiếu dữ liệu.');
    u.id = norm(u.id);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(u.id)) fail('Email không hợp lệ.');
    if (!ROLE_LEVEL[u.role]) fail('Vai trò không hợp lệ.');
    if (u.role === 'viewer' && (!u.companyIds || !u.companyIds.length)) fail('Đối tác phải được gán ít nhất 1 công ty.');
    u.active = u.active !== false; u.updatedAt = nowIso();
    store.put('Users', u);
    store.log(user.email, 'Cập nhật người dùng', u.id + ' (' + u.role + ')');
    store.bump();
    return { user: u };
  };
  H.deleteUser = function (store, user, p) {
    need(user, 'admin');
    store.del('Users', norm(p.id));
    store.log(user.email, 'Xóa người dùng', p.id);
    store.bump();
    return { ok: true };
  };

  // ---- Kho mật khẩu (chỉ lưu dữ liệu ĐÃ MÃ HÓA từ trình duyệt)
  H.getVault = function (store, user) {
    need(user, 'admin');
    return { vault: store.getSetting('vault'), credentials: store.all('Credentials') };
  };
  H.setupVault = function (store, user, p) {
    need(user, 'admin');
    if (store.getSetting('vault') && !p.reencrypted) fail('Kho mật khẩu đã được thiết lập.');
    if (!p.vault || !p.vault.salt || !p.vault.verifier) fail('Dữ liệu kho không hợp lệ.');
    if (p.reencrypted) {
      // đổi Master Password: thay toàn bộ bản mã
      var ids = {};
      (p.credentials || []).forEach(function (c) { ids[c.id] = c; });
      store.all('Credentials').forEach(function (c) {
        if (!ids[c.id]) fail('Thiếu bản mã hóa lại cho một số mục. Hủy thao tác.');
      });
      (p.credentials || []).forEach(function (c) { c.updatedAt = nowIso(); c.updatedBy = user.email; store.put('Credentials', c); });
    }
    store.setSetting('vault', p.vault);
    store.log(user.email, p.reencrypted ? 'Đổi Master Password' : 'Thiết lập kho mật khẩu', '');
    return { ok: true };
  };
  H.saveCredential = function (store, user, p) {
    need(user, 'admin');
    var c = p.credential || fail('Thiếu dữ liệu.');
    if (!c.cipher || String(c.cipher).indexOf(':') < 0) fail('Dữ liệu chưa được mã hóa – từ chối lưu.');
    c.id = c.id || uid('cr'); c.updatedAt = nowIso(); c.updatedBy = user.email;
    store.put('Credentials', c);
    store.log(user.email, 'Lưu thông tin đăng nhập', c.siteName || '');
    return { credential: c };
  };
  H.deleteCredential = function (store, user, p) {
    need(user, 'admin');
    store.del('Credentials', p.id);
    store.log(user.email, 'Xóa thông tin đăng nhập', p.id);
    return { ok: true };
  };

  // ---- Nhật ký
  H.logActivity = function (store, user, p) {
    store.log(user.email, String(p.action || '').slice(0, 100), String(p.detail || '').slice(0, 300));
    return { ok: true };
  };
  H.listActivity = function (store, user) {
    need(user, 'admin');
    return { logs: store.logs(300) };
  };

  /** Điểm vào chung */
  function handle(store, user, action, payload) {
    if (!user) fail('Tài khoản chưa được cấp quyền truy cập. Liên hệ quản trị viên.');
    var fn = H[action];
    if (!fn) fail('Thao tác không hợp lệ: ' + action);
    return fn(store, user, payload || {});
  }

  /** Danh sách cảnh báo TCCS cần gửi email (chưa gửi ở mốc tương ứng) */
  function pendingTccsAlerts(store) {
    var companies = {};
    store.all('Companies').forEach(function (c) { companies[c.id] = c; });
    var out = [];
    store.all('Products').forEach(function (p) {
      var info = tccsInfo(p);
      if (info.daysLeft == null) return;
      var level = null;
      for (var i = 0; i < EMAIL_LEVELS.length; i++) {
        var L = EMAIL_LEVELS[i];
        if ((L === 0 && info.daysLeft < 0) || (L > 0 && info.daysLeft <= L && info.daysLeft >= 0)) level = L;
      }
      if (level == null) return;
      var notified = p.notified || {};
      if (notified[level]) return;
      out.push({ product: p, company: companies[p.companyId] || {}, level: level, info: info });
    });
    return out;
  }
  function markNotified(store, productId, level) {
    var p = clone(findById(store, 'Products', productId));
    if (!p) return;
    p.notified = p.notified || {};
    // đánh dấu cả các mốc lớn hơn (không gửi lại mốc cũ)
    EMAIL_LEVELS.forEach(function (L) { if (L >= level || level === 0) p.notified[L] = today(); });
    store.put('Products', p);
  }

  return {
    ROLE_LEVEL: ROLE_LEVEL, ROLE_LABEL: ROLE_LABEL, TYPE_LABEL: TYPE_LABEL, ITEM_STATUS: ITEM_STATUS,
    uid: uid, nowIso: nowIso, today: today, parseDate: parseDate, addMonths: addMonths, addYears: addYears,
    daysBetween: daysBetween, fmtDate: fmtDate, clone: clone, norm: norm, tccsInfo: tccsInfo,
    isTccsPublished: isTccsPublished,
    defaultSettings: defaultSettings, seed: seed, resolveUser: resolveUser, handle: handle,
    isDoneStage: isDoneStage, freshChecklist: freshChecklist,
    pendingTccsAlerts: pendingTccsAlerts, markNotified: markNotified
  };
})();

if (typeof module !== 'undefined') module.exports = Core;
