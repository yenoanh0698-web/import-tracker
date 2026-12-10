/**
 * api.js – Kết nối Backend Google Apps Script + Chế độ Demo cục bộ.
 * - Khi APP_CONFIG.API_URL có giá trị: gọi Google Apps Script qua POST text/plain (tránh CORS preflight),
 *   xác thực Google Sign-In và lưu session.
 * - Khi APP_CONFIG.API_URL trống: chạy chế độ DEMO lưu trong localStorage với dữ liệu mẫu sát thực tế,
 *   cho phép chuyển thử 3 vai trò (Admin / Editor / Đối tác) ngay trên giao diện.
 */
window.Api = (function () {
  'use strict';

  var STORAGE_KEY = 'import_tracker_demo_db_v2';
  var SESSION_KEY = 'import_tracker_session_v2';
  var DEMO_ROLE_KEY = 'import_tracker_demo_role_v2';

  function isDemo() {
    return !(window.APP_CONFIG && window.APP_CONFIG.API_URL && String(window.APP_CONFIG.API_URL).trim());
  }

  // =========================================================================
  // DEMO STORE (localStorage)
  // =========================================================================
  function createDemoStore() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (e) { raw = null; }
    var db = raw || {
      version: String(Date.now()),
      tables: { Users: [], Companies: [], Products: [], Credentials: [], Shipments: [], Regulations: [] },
      settings: {},
      logs: [],
      files: {}
    };

    function save() {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(db)); } catch (e) {
        throw new Error('Bộ nhớ trình duyệt đã đầy (chế độ Demo). Khi chạy thật file sẽ lưu trên Google Drive.');
      }
    }

    var store = {
      all: function (t) { return Core.clone(db.tables[t] || []); },
      put: function (t, obj) {
        var list = db.tables[t] = db.tables[t] || [];
        var idx = -1;
        for (var i = 0; i < list.length; i++) if (list[i].id === obj.id) { idx = i; break; }
        if (idx >= 0) list[idx] = Core.clone(obj); else list.push(Core.clone(obj));
        save();
      },
      del: function (t, id) {
        db.tables[t] = (db.tables[t] || []).filter(function (x) { return x.id !== id; });
        save();
      },
      getSetting: function (k) { return db.settings[k] === undefined ? null : Core.clone(db.settings[k]); },
      setSetting: function (k, v) { db.settings[k] = Core.clone(v); save(); },
      version: function () { return db.version || '1'; },
      bump: function () { db.version = String(Date.now()); save(); },
      log: function (email, action, detail) {
        db.logs.unshift({ at: Core.nowIso(), email: email, action: action, detail: detail || '' });
        if (db.logs.length > 400) db.logs.length = 400;
        save();
      },
      logs: function (limit) { return Core.clone(db.logs.slice(0, limit || 200)); },
      saveFile: function (meta, base64) {
        var id = Core.uid('file');
        db.files[id] = { name: meta.name, mime: meta.mime, base64: base64 };
        save();
        return { id: id };
      },
      readFile: function (id) {
        var f = db.files[id];
        if (!f) throw new Error('Không tìm thấy file đính kèm trong bộ nhớ Demo.');
        return Core.clone(f);
      }
    };

    if (!raw) {
      Core.seed(store);
      seedDemoSample(store);
    }
    return store;
  }

  function seedDemoSample(store) {
    var cos = store.all('Companies');
    var regs = store.all('Regulations');
    var vinova = cos[0], hydro = cos[1], phanvan = cos[2];
    if (!vinova) return;

    // Bổ sung thông tin chi tiết mẫu cho Vinova & Hydroglows (3 công ty còn lại để trống cho bạn điền thử)
    vinova.taxCode = '0316890123';
    vinova.address = '56/37 An Phú Đông 27, Phường An Phú Đông, Quận 12, TP.HCM';
    vinova.email = 'contact@vinova.vn';
    vinova.phone = '0909 123 456';
    vinova.contact = 'Nguyễn Minh Anh';
    vinova.categories = ['Chế phẩm sinh học xử lý môi trường', 'Thức ăn bổ sung thủy sản'];
    store.put('Companies', vinova);

    if (hydro) {
      hydro.taxCode = '0317456789';
      hydro.address = 'KCN Tân Bình, Quận Tân Phú, TP.HCM';
      hydro.email = 'ops@hydroglows.vn';
      hydro.phone = '0918 222 333';
      hydro.contact = 'Trần Quốc Bảo';
      hydro.categories = ['Khoáng tạt ao nuôi', 'Nguyên liệu thức ăn thủy sản'];
      store.put('Companies', hydro);
    }

    // Thêm người dùng mẫu
    store.put('Users', { id: 'editor@congty.vn', name: 'Chuyên viên Hồ sơ', role: 'editor', companyIds: [], active: true, updatedAt: Core.nowIso() });
    store.put('Users', { id: 'partner@vinova.vn', name: 'Đối tác Vinova', role: 'viewer', companyIds: [vinova.id], active: true, updatedAt: Core.nowIso() });

    // Sản phẩm đăng ký mẫu (có đủ 3 trạng thái TCCS: Còn hạn / Sắp hết hạn ≤ 3 tháng / Đã hết hạn)
    var qcvn97 = (regs[3] && regs[3].id) || '';
    var qcvn94 = (regs[1] && regs[1].id) || '';
    var today = Core.today();
    var warnPubDate = Core.addYears(Core.addMonths(today, 2), -5);   // hết hạn sau ~2 tháng -> báo đỏ Sắp hết hạn
    var expPubDate = Core.addYears(Core.addMonths(today, -1), -5);   // đã quá hạn 1 tháng -> Đã hết hạn
    var okPubDate = Core.addYears(today, -1);                        // còn 4 năm -> Còn hạn

    var p1 = {
      id: Core.uid('pr'), companyId: vinova.id, mstn: '01-045678', name: 'BIO MAC',
      form: 'Nhập khẩu', spec: 'Dung dịch màu xanh đậm, không mùi', mstnDate: okPubDate, tccsDate: okPubDate,
      manufacturer: 'Panomix Nutrisolution Co., Ltd.', origin: 'THAILAND',
      regulationId: qcvn97, note: 'TCCS 01:2025/VNV', notified: {}, updatedAt: Core.nowIso(), updatedBy: 'admin@demo', rev: 1
    };
    var p2 = {
      id: Core.uid('pr'), companyId: vinova.id, mstn: '01-019920', name: 'AQUA PROZYME',
      form: 'Nhập khẩu', spec: 'Bột màu trắng ngà', mstnDate: warnPubDate, tccsDate: warnPubDate,
      manufacturer: 'BioTech Marine Co., Ltd.', origin: 'INDIA',
      regulationId: qcvn94, note: 'TCCS 04:2022/VNV', notified: {}, updatedAt: Core.nowIso(), updatedBy: 'admin@demo', rev: 1
    };
    var p3 = {
      id: Core.uid('pr'), companyId: hydro ? hydro.id : vinova.id, mstn: '02-008811', name: 'HYDRO MINERAL PLUS',
      form: 'Sản xuất trong nước', spec: 'Dạng khoáng tạt hạt mịn', mstnDate: expPubDate, tccsDate: expPubDate,
      manufacturer: 'Hydroglows Việt Nam', origin: 'VIETNAM',
      regulationId: qcvn94, note: 'TCCS 02:2021/HDG', notified: {}, updatedAt: Core.nowIso(), updatedBy: 'admin@demo', rev: 1
    };
    [p1, p2, p3].forEach(function (p) { store.put('Products', p); });

    var adminUser = { email: 'admin@demo.local', name: 'Admin (Demo)', role: 'admin', companyIds: [] };

    // Lô nhập khẩu mẫu BIO MAC (đúng theo ảnh Excel bạn gửi)
    var r1 = Core.handle(store, adminUser, 'createShipment', {
      type: 'import',
      companyId: vinova.id,
      title: 'BIO MAC – Lô tháng 12 (Panomix Thailand)',
      location: '56/37 An Phú Đông 27, An Phú Đông, Quận 12, TP.HCM',
      docs: {
        contractNo: 'SC-2026-089', contractDate: today, contractTotal: '18500', contractCurrency: 'USD',
        invoiceNo: 'INV-PNX-441', invoiceTotal: '18500', invoiceCurrency: 'USD',
        blNo: 'SITGBKK269912', etd: today, eta: Core.addMonths(today, 1), customsNo: ''
      },
      items: [{
        id: Core.uid('li'), productId: p1.id, name: 'BIO MAC',
        spec: 'dung dịch màu xanh đậm, không mùi', origin: 'THAILAND',
        manufacturer: 'Panomix Nutrisolution Co., Ltd.',
        fromDate: today, toDate: Core.addMonths(today, 1), port: 'Cảng Cát Lái (HCM)',
        weight: '600', weightUnit: 'Lít', qty: '50', qtyUnit: 'Thùng',
        regulationId: qcvn97, tccs: 'TCCS 01:2025/VNV', lot: 'BM2611A', mfg: '2026-10-15', exp: '2028-10-15'
      }]
    });
    var s1 = r1.shipment;
    s1.stageId = 'st_transit';
    s1.deadline = Core.addMonths(today, 1);
    s1.customerNote = 'Hàng đã rời cảng Bangkok, dự kiến cập Cát Lái đúng lịch.';
    s1.internalNote = 'Nhắc forwarder gửi bản nháp tờ khai trước 2 ngày tàu cập.';
    if (s1.checklist && s1.checklist[0]) {
      s1.checklist[0].items[0].status = 'ok';
      s1.checklist[0].items[1].status = 'ok';
      s1.checklist[0].items[2].status = 'ok';
    }
    if (s1.checklist && s1.checklist[1]) {
      s1.checklist[1].items[0].status = 'ok';
      s1.checklist[1].items[1].status = 'ok';
      s1.checklist[1].items[2].status = 'received';
      s1.checklist[1].items[4].status = 'error';
      s1.checklist[1].items[4].error = 'CoA thiếu chữ ký QC nhà máy – đang yêu cầu NSX gửi lại bản scan đóng dấu.';
    }
    Core.handle(store, adminUser, 'saveShipment', { shipment: s1 });

    // Hồ sơ sản xuất trong nước mẫu
    if (phanvan) {
      var r2 = Core.handle(store, adminUser, 'createShipment', {
        type: 'domestic',
        companyId: phanvan.id,
        title: 'Đăng ký mới men vi sinh PV-BACILLUS',
        docs: { productName: 'PV-BACILLUS', form: 'Sản xuất trong nước', regulationId: qcvn97, mstn: '', mstnDate: '', tccsDate: '' },
        items: [{
          id: Core.uid('li'), name: 'PV-BACILLUS', spec: 'Dạng bột mịn màu trắng ngà',
          origin: 'VIỆT NAM', manufacturer: 'Công ty Phan Vân',
          weight: '25', weightUnit: 'Kg', qty: '100', qtyUnit: 'Bao', regulationId: qcvn97, tccs: 'TCCS 01:2026/PV'
        }]
      });
      var s2 = r2.shipment;
      s2.stageId = 'sd_hopquy';
      Core.handle(store, adminUser, 'saveShipment', { shipment: s2 });
    }
  }

  function currentDemoUser(store) {
    var role = localStorage.getItem(DEMO_ROLE_KEY) || 'admin';
    if (role === 'editor') return { email: 'editor@congty.vn', name: 'Chuyên viên (Demo)', role: 'editor', companyIds: [] };
    if (role === 'viewer') {
      var cos = store.all('Companies');
      return { email: 'partner@vinova.vn', name: 'Đối tác Vinova (Demo)', role: 'viewer', companyIds: cos[0] ? [cos[0].id] : [] };
    }
    return { email: 'admin@demo.local', name: 'Quản trị viên (Demo)', role: 'admin', companyIds: [] };
  }

  // =========================================================================
  // PRODUCTION HTTP CLIENT
  // =========================================================================
  function getSavedSession() {
    try {
      var s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
      if (s && s.expiresAt > Date.now() + 30000) return s;
    } catch (e) {}
    return null;
  }
  function saveSession(s) {
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
  }

  async function remotePost(body) {
    var url = window.APP_CONFIG.API_URL;
    var res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    });
    var json = await res.json();
    if (!json.ok) {
      var err = new Error(json.error || 'Lỗi máy chủ.');
      err.code = json.code;
      throw err;
    }
    return json.data;
  }

  return {
    isDemo: isDemo,
    getSession: getSavedSession,
    logout: function () {
      Vault.lock();
      saveSession(null);
    },
    setDemoRole: function (role) {
      Vault.lock();
      localStorage.setItem(DEMO_ROLE_KEY, role);
    },
    getDemoRole: function () {
      return localStorage.getItem(DEMO_ROLE_KEY) || 'admin';
    },
    resetDemoData: function () {
      Vault.lock();
      localStorage.removeItem(STORAGE_KEY);
    },
    loginWithGoogleToken: async function (idToken) {
      var data = await remotePost({ action: 'login', idToken: idToken });
      saveSession(data);
      return data;
    },
    call: async function (action, payload) {
      if (isDemo()) {
        var store = createDemoStore();
        var user = currentDemoUser(store);
        return Core.handle(store, user, action, payload || {});
      }
      var sess = getSavedSession();
      if (!sess) {
        var e = new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
        e.code = 'AUTH';
        throw e;
      }
      try {
        return await remotePost({ action: action, session: sess.session, payload: payload || {} });
      } catch (err) {
        if (err && err.code === 'AUTH') saveSession(null);
        throw err;
      }
    }
  };
})();
