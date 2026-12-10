/**
 * app.js – Ứng dụng Vue 3 điều khiển toàn bộ giao diện Import Tracker.
 */
(function () {
  'use strict';

  var createApp = Vue.createApp;

  var CURRENCIES = ['USD', 'EUR', 'VND', 'JPY', 'CNY', 'THB', 'SGD'];

  function parseAmount(v) {
    if (v == null || v === '') return null;
    var s = String(v).replace(/,/g, '').trim();
    if (!s) return null;
    var n = Number(s);
    return isNaN(n) ? null : n;
  }

  function formatMoney(v, cur) {
    var n = parseAmount(v);
    if (n == null) return '';
    return n.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + (cur ? ' ' + cur : '');
  }

  var app = createApp({
    data: function () {
      return {
        booting: true,
        busy: false,
        saving: false,
        needsLogin: false,
        loginError: '',
        isDemo: Api.isDemo(),
        demoRole: Api.getDemoRole(),
        sidebarOpen: false,

        // Dữ liệu từ backend
        me: null,
        settings: Core.defaultSettings(),
        companies: [],
        products: [],
        shipments: [],
        regulations: [],
        users: [],
        activityLogs: [],
        dataVersion: '0',
        vaultReady: false,

        // Điều hướng
        route: { page: 'overview', id: '', sub: '' },

        // Bộ lọc Overview
        ovPeriod: 'all', // all | year | quarter | month
        ovType: 'all',   // all | import | domestic

        // Bộ lọc Công ty
        coSearch: '',
        coTab: 'products', // products | active | archive | credentials
        companyModal: null,
        catInput: '',
        productModal: null,

        // Kho mật khẩu (Zero-knowledge Vault)
        vaultUnlocked: false,
        vaultMeta: null,
        credentials: [],
        decryptedMap: {},
        revealedMap: {},
        credCompanyFilter: '',
        credSearch: '',
        vaultSetupForm: { pw: '', pw2: '' },
        vaultUnlockPw: '',
        credModal: null,
        rekeyModal: null,

        // Hồ sơ đang xử lý
        shType: 'import', // import | domestic
        shView: 'kanban', // kanban | table
        shCompanyFilter: '',
        shStageFilter: '',
        shSearch: '',
        shOnlyIssues: false,
        draggingId: '',
        dragOverStage: '',
        createShModal: null,

        // Chi tiết hồ sơ đang mở
        curShipment: null,
        curShipmentOrigJson: '',
        partnerPreview: false,
        uploadingKey: '',

        // Lưu trữ (Complete)
        arCompanyFilter: '',
        arTypeFilter: '',
        arSearch: '',
        arFrom: '',
        arTo: '',

        // Quy chuẩn
        regSearch: '',
        regModal: null,

        // Cài đặt
        settingsTab: 'workflows', // workflows | checklists | matrix | users | notify | logs
        wfDraftImport: [],
        wfDraftDomestic: [],
        ckDraftType: 'import',
        ckDraft: [],
        mxDraft: { cols: [], rows: [] },
        userModal: null,
        notifyEmailsText: '',
        notifyCompanyEmail: false,

        // Thông báo góc màn hình
        toasts: [],

        // Mobile UI
        loginFallback: false,  // Hiện nút fallback trên iOS
        mobileMenuOpen: false, // Trạng thái menu mobile
        _touchStartX: 0,
        _touchStartY: 0
      };
    },

    computed: {
      effRole: function () {
        if (!this.me) return 'viewer';
        if (this.partnerPreview) return 'viewer';
        return this.me.role;
      },
      canEdit: function () {
        return Core.ROLE_LEVEL[this.effRole] >= Core.ROLE_LEVEL.editor;
      },
      isAdmin: function () {
        return this.me && this.me.role === 'admin' && !this.partnerPreview;
      },
      companyMap: function () {
        var m = {};
        this.companies.forEach(function (c) { m[c.id] = c; });
        return m;
      },
      regulationMap: function () {
        var m = {};
        this.regulations.forEach(function (r) { m[r.id] = r; });
        return m;
      },
      activeShipments: function () {
        return this.shipments.filter(function (s) { return s.status !== 'done'; });
      },
      archivedShipments: function () {
        return this.shipments.filter(function (s) { return s.status === 'done'; });
      },
      activeImportCount: function () {
        return this.activeShipments.filter(function (s) { return s.type !== 'domestic'; }).length;
      },
      activeDomesticCount: function () {
        return this.activeShipments.filter(function (s) { return s.type === 'domestic'; }).length;
      },

      // Cảnh báo TCCS
      productsWithTccs: function () {
        var self = this;
        return this.products.map(function (p) {
          return Object.assign({}, p, {
            _tccs: Core.tccsInfo(p),
            tccsPublished: Core.isTccsPublished(p),
            _companyName: (self.companyMap[p.companyId] && self.companyMap[p.companyId].name) || ''
          });
        });
      },
      expiringProducts: function () {
        return this.productsWithTccs.filter(function (p) {
          return p._tccs.level === 'warn' || p._tccs.level === 'expired';
        }).sort(function (a, b) { return (a._tccs.daysLeft || 0) - (b._tccs.daysLeft || 0); });
      },
      noMstnProducts: function () {
        return this.productsWithTccs.filter(function (p) { return !String(p.mstn || '').trim(); });
      },
      noPubTccsProducts: function () {
        return this.productsWithTccs.filter(function (p) { return !Core.isTccsPublished(p); });
      },
      overdueShipments: function () {
        var t = Core.today();
        return this.activeShipments.filter(function (s) { return s.deadline && s.deadline < t; });
      },
      errorShipments: function () {
        var self = this;
        return this.activeShipments.filter(function (s) { return self.shipmentIssueCount(s) > 0; });
      },

      // Báo cáo Overview theo công ty
      overviewCompanyStats: function () {
        var now = new Date();
        var y = now.getFullYear(), m = now.getMonth();
        var qStart = Math.floor(m / 3) * 3;
        var period = this.ovPeriod, tp = this.ovType;

        function inPeriod(iso) {
          if (period === 'all' || !iso) return true;
          var d = Core.parseDate(String(iso).slice(0, 10));
          if (!d) return true;
          if (period === 'year') return d.getFullYear() === y;
          if (period === 'quarter') return d.getFullYear() === y && d.getMonth() >= qStart && d.getMonth() < qStart + 3;
          if (period === 'month') return d.getFullYear() === y && d.getMonth() === m;
          return true;
        }

        var list = this.companies.map(function (c) {
          return { id: c.id, name: c.name, active: 0, done: 0, total: 0 };
        });
        var map = {};
        list.forEach(function (x) { map[x.id] = x; });

        this.shipments.forEach(function (s) {
          if (tp !== 'all' && s.type !== tp) return;
          if (!inPeriod(s.createdAt)) return;
          var row = map[s.companyId];
          if (!row) return;
          if (s.status === 'done') row.done++; else row.active++;
          row.total++;
        });

        var max = 1;
        list.forEach(function (r) { if (r.total > max) max = r.total; });
        list.forEach(function (r) { r.pct = Math.round((r.total / max) * 100); });
        return list.sort(function (a, b) { return b.total - a.total; });
      },

      overviewStageStats: function () {
        var self = this;
        var stages = (this.settings.stagesImport || []).slice(0, -1);
        return stages.map(function (st) {
          var cnt = self.activeShipments.filter(function (s) { return s.type !== 'domestic' && s.stageId === st.id; }).length;
          return { id: st.id, name: st.name, color: st.color, count: cnt };
        });
      },

      // Danh sách công ty đã lọc
      filteredCompanies: function () {
        var q = Core.norm(this.coSearch);
        if (!q) return this.companies;
        return this.companies.filter(function (c) {
          return Core.norm(c.name + ' ' + c.taxCode + ' ' + c.email + ' ' + (c.categories || []).join(' ')).indexOf(q) >= 0;
        });
      },
      curCompany: function () {
        return this.companyMap[this.route.id] || null;
      },
      curCompanyProducts: function () {
        var id = this.route.id;
        return this.productsWithTccs.filter(function (p) { return p.companyId === id; });
      },
      curCompanyActiveShipments: function () {
        var id = this.route.id;
        return this.activeShipments.filter(function (s) { return s.companyId === id; });
      },
      curCompanyArchivedShipments: function () {
        var id = this.route.id;
        return this.archivedShipments.filter(function (s) { return s.companyId === id; });
      },

      // Kho mật khẩu đã lọc
      filteredCredentials: function () {
        var cf = this.credCompanyFilter;
        var q = Core.norm(this.credSearch);
        var self = this;
        return this.credentials.filter(function (c) {
          if (cf && c.companyId !== cf) return false;
          if (!q) return true;
          var coName = (self.companyMap[c.companyId] && self.companyMap[c.companyId].name) || '';
          var dec = self.decryptedMap[c.id] || {};
          return Core.norm(coName + ' ' + c.siteName + ' ' + c.link + ' ' + (dec.username || '') + ' ' + (dec.note || '')).indexOf(q) >= 0;
        });
      },
      vaultPwStrength: function () {
        return Vault.strength((this.vaultSetupForm && this.vaultSetupForm.pw) || '');
      },

      // Hồ sơ đang xử lý
      curTypeStages: function () {
        return (this.shType === 'domestic' ? this.settings.stagesDomestic : this.settings.stagesImport) || [];
      },
      filteredActiveShipments: function () {
        var self = this;
        var q = Core.norm(this.shSearch);
        var t = Core.today();
        return this.activeShipments.filter(function (s) {
          var stype = s.type === 'domestic' ? 'domestic' : 'import';
          if (stype !== self.shType) return false;
          if (self.shCompanyFilter && s.companyId !== self.shCompanyFilter) return false;
          if (self.shStageFilter && s.stageId !== self.shStageFilter) return false;
          if (self.shOnlyIssues) {
            var overdue = s.deadline && s.deadline < t;
            if (!overdue && self.shipmentIssueCount(s) === 0) return false;
          }
          if (!q) return true;
          var co = self.companyMap[s.companyId] || {};
          var d = s.docs || {};
          var itemsTxt = (s.items || []).map(function (it) { return it.name + ' ' + (it.port || '') + ' ' + (it.origin || ''); }).join(' ');
          var hay = [s.code, s.title, co.name, d.contractNo, d.invoiceNo, d.blNo, d.customsNo, d.mstn, itemsTxt].join(' ');
          return Core.norm(hay).indexOf(q) >= 0;
        });
      },

      // Chi tiết hồ sơ
      shipmentDirty: function () {
        if (!this.curShipment || !this.canEdit) return false;
        return JSON.stringify(this.curShipment) !== this.curShipmentOrigJson;
      },
      curShipmentStages: function () {
        if (!this.curShipment) return [];
        return (this.curShipment.type === 'domestic' ? this.settings.stagesDomestic : this.settings.stagesImport) || [];
      },
      curShipmentCompany: function () {
        if (!this.curShipment) return null;
        return this.companyMap[this.curShipment.companyId] || null;
      },
      curShipmentCompanyProducts: function () {
        if (!this.curShipment) return [];
        var cid = this.curShipment.companyId;
        return this.products.filter(function (p) { return p.companyId === cid; });
      },
      totalMismatchInfo: function () {
        var s = this.curShipment;
        if (!s || s.type === 'domestic') return null;
        var d = s.docs || {};
        var ct = parseAmount(d.contractTotal), iv = parseAmount(d.invoiceTotal);
        if (ct == null || iv == null) return null;
        var cCur = (d.contractCurrency || 'USD').toUpperCase();
        var iCur = (d.invoiceCurrency || 'USD').toUpperCase();
        if (cCur !== iCur) {
          return { ok: false, msg: 'Loại tiền không khớp: Sale Contract (' + cCur + ') ≠ Invoice (' + iCur + ')' };
        }
        if (Math.abs(ct - iv) > 0.009) {
          return {
            ok: false,
            msg: 'Tổng tiền LỆCH: Sale Contract (' + formatMoney(ct, cCur) + ') ≠ Invoice (' + formatMoney(iv, iCur) + ') — Chênh lệch ' + formatMoney(Math.abs(ct - iv), cCur)
          };
        }
        return { ok: true, msg: 'Tổng tiền Sale Contract & Invoice trùng khớp (' + formatMoney(ct, cCur) + ')' };
      },
      curShipmentOpenIssues: function () {
        if (!this.curShipment) return [];
        return this.collectShipmentIssues(this.curShipment);
      },

      // Lưu trữ
      filteredArchivedShipments: function () {
        var self = this;
        var q = Core.norm(this.arSearch);
        return this.archivedShipments.filter(function (s) {
          if (self.arCompanyFilter && s.companyId !== self.arCompanyFilter) return false;
          if (self.arTypeFilter && s.type !== self.arTypeFilter) return false;
          var doneDate = (s.completedAt || s.updatedAt || '').slice(0, 10);
          if (self.arFrom && doneDate < self.arFrom) return false;
          if (self.arTo && doneDate > self.arTo) return false;
          if (!q) return true;
          var co = self.companyMap[s.companyId] || {};
          var d = s.docs || {};
          var itemsTxt = (s.items || []).map(function (it) { return it.name; }).join(' ');
          return Core.norm([s.code, s.title, co.name, d.contractNo, d.invoiceNo, d.blNo, d.mstn, itemsTxt].join(' ')).indexOf(q) >= 0;
        }).sort(function (a, b) { return String(b.completedAt || '').localeCompare(String(a.completedAt || '')); });
      },

      // Quy chuẩn
      filteredRegulations: function () {
        var q = Core.norm(this.regSearch);
        if (!q) return this.regulations;
        return this.regulations.filter(function (r) { return Core.norm(r.code + ' ' + r.name + ' ' + (r.note || '')).indexOf(q) >= 0; });
      },

      currencies: function () { return CURRENCIES; },
      itemStatuses: function () { return Core.ITEM_STATUS; },
      roleLabels: function () { return Core.ROLE_LABEL; },
      typeLabels: function () { return Core.TYPE_LABEL; }
    },

    methods: {
      upsertItem: function (list, item) {
        if (!list || !item) return;
        var idx = -1;
        for (var i = 0; i < list.length; i++) {
          if (list[i].id === item.id) { idx = i; break; }
        }
        if (idx >= 0) list.splice(idx, 1, item);
        else list.unshift(item);
      },

      // =============================================================== Tiện ích hiển thị
      fmtDate: Core.fmtDate,
      tccsInfo: Core.tccsInfo,
      formatMoney: formatMoney,
      todayStr: Core.today,
      fmtDateTime: function (iso) {
        if (!iso) return '';
        var d = new Date(iso);
        return isNaN(d.getTime()) ? String(iso) : d.toLocaleString('vi-VN');
      },
      scrollTo: function (id) {
        var el = document.getElementById(id);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      },

      toast: function (msg, kind) {
        var id = Core.uid('t');
        this.toasts.push({ id: id, msg: msg, kind: kind || 'info' });
        var self = this;
        setTimeout(function () {
          self.toasts = self.toasts.filter(function (t) { return t.id !== id; });
        }, 3800);
      },

      regLabel: function (id) {
        var r = this.regulationMap[id];
        return r ? (r.code + ' – ' + r.name) : '';
      },
      regCode: function (id) {
        var r = this.regulationMap[id];
        return r ? r.code : '';
      },
      stagesForShipment: function (s) {
        return (s.type === 'domestic' ? this.settings.stagesDomestic : this.settings.stagesImport) || [];
      },
      stageName: function (s) {
        var st = this.stagesForShipment(s).filter(function (x) { return x.id === s.stageId; })[0];
        return st ? st.name : s.stageId;
      },
      stageColor: function (s) {
        var st = this.stagesForShipment(s).filter(function (x) { return x.id === s.stageId; })[0];
        return (st && st.color) || '#64748b';
      },
      stageIndex: function (stages, stageId) {
        for (var i = 0; i < stages.length; i++) if (stages[i].id === stageId) return i;
        return 0;
      },

      checklistProgress: function (s) {
        var total = 0, ok = 0;
        (s.checklist || []).forEach(function (g) {
          (g.items || []).forEach(function (it) {
            total++;
            if (it.status === 'ok') ok++;
          });
        });
        return { total: total, ok: ok, pct: total ? Math.round((ok / total) * 100) : 0 };
      },

      collectShipmentIssues: function (s) {
        var issues = [];
        (s.checklist || []).forEach(function (g) {
          (g.items || []).forEach(function (it) {
            if (it.status === 'error' || (it.error && String(it.error).trim())) {
              issues.push('[' + it.name + '] ' + (it.error || 'Đánh dấu lỗi, chờ kiểm tra lại'));
            }
          });
        });
        if (s.type !== 'domestic' && s.crossCheck) {
          var cells = s.crossCheck.cells || {};
          var notes = s.crossCheck.notes || {};
          var colMap = {};
          (s.crossCheck.cols || []).forEach(function (c) { colMap[c.id] = c.name; });
          (s.crossCheck.rows || []).forEach(function (r) {
            var badCols = (r.cols || []).filter(function (cid) { return cells[r.id + ':' + cid] === 'bad'; })
              .map(function (cid) { return colMap[cid] || cid; });
            if (badCols.length || (notes[r.id] && String(notes[r.id]).trim())) {
              issues.push('[Đối chiếu – ' + r.name + '] ' +
                (badCols.length ? 'Lệch trên: ' + badCols.join(', ') + '. ' : '') + (notes[r.id] || ''));
            }
          });
        }
        var d = s.docs || {};
        var ct = parseAmount(d.contractTotal), iv = parseAmount(d.invoiceTotal);
        if (s.type !== 'domestic' && ct != null && iv != null) {
          var cCur = (d.contractCurrency || 'USD').toUpperCase();
          var iCur = (d.invoiceCurrency || 'USD').toUpperCase();
          if (cCur !== iCur || Math.abs(ct - iv) > 0.009) {
            issues.push('[Tổng tiền] Sale Contract và Invoice đang không khớp.');
          }
        }
        return issues;
      },

      shipmentIssueCount: function (s) {
        return this.collectShipmentIssues(s).length;
      },

      isOverdue: function (s) {
        return !!(s.deadline && s.status !== 'done' && s.deadline < Core.today());
      },

      companyStats: function (companyId) {
        var pCount = 0, warnCount = 0, activeCount = 0;
        this.productsWithTccs.forEach(function (p) {
          if (p.companyId !== companyId) return;
          pCount++;
          if (p._tccs.level === 'warn' || p._tccs.level === 'expired') warnCount++;
        });
        this.activeShipments.forEach(function (s) {
          if (s.companyId === companyId) activeCount++;
        });
        return { products: pCount, warnings: warnCount, active: activeCount };
      },

      // =============================================================== Điều hướng (Hash Router)
      toggleSidebar: function () {
        this.sidebarOpen = !this.sidebarOpen;
        this.mobileMenuOpen = this.sidebarOpen;
      },

      closeSidebar: function () {
        this.sidebarOpen = false;
        this.mobileMenuOpen = false;
      },

      onSidebarTouchStart: function (e) {
        if (!e.touches || !e.touches.length) return;
        this._touchStartX = e.touches[0].clientX;
        this._touchStartY = e.touches[0].clientY;
      },

      onSidebarTouchMove: function (e) {
        if (!this.sidebarOpen || !e.touches || !e.touches.length) return;
        var dx = e.touches[0].clientX - this._touchStartX;
        var dy = e.touches[0].clientY - this._touchStartY;
        // Vuốt sang trái >= 45px và chủ yếu theo phương ngang -> ẩn menu
        if (dx < -45 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          this.closeSidebar();
        }
      },

      onSidebarTouchEnd: function () {
        this._touchStartX = 0;
        this._touchStartY = 0;
      },

      go: function (hash) {
        if (this.shipmentDirty && !confirm('Bạn có thay đổi chưa lưu trong hồ sơ. Vẫn rời trang này?')) return;
        this.closeSidebar();
        if (location.hash === hash) this.parseHash();
        else location.hash = hash;
      },

      parseHash: function () {
        var h = (location.hash || '#/overview').replace(/^#\/?/, '');
        var parts = h.split('/');
        var page = parts[0] || 'overview';
        var id = parts[1] || '';
        this.curShipment = null;
        this.curShipmentOrigJson = '';

        if (page === 'companies' && id) {
          this.route = { page: 'companyDetail', id: id };
        } else if (page === 'shipments' && id) {
          this.route = { page: 'shipmentDetail', id: id };
          this.openShipmentDetail(id);
        } else if (page === 'credentials') {
          if (!this.me || this.me.role !== 'admin') {
            this.route = { page: 'overview', id: '' };
            return;
          }
          this.route = { page: 'credentials', id: '' };
          this.loadVaultState();
        } else if (page === 'settings') {
          if (!this.me || this.me.role !== 'admin') {
            this.route = { page: 'overview', id: '' };
            return;
          }
          this.route = { page: 'settings', id: '' };
          this.initSettingsDrafts();
        } else {
          this.route = { page: page, id: id };
        }
      },

      // =============================================================== Khởi động & Đăng nhập
      init: async function () {
        var self = this;
        Vault.setOnLock(function () {
          self.vaultUnlocked = false;
          self.decryptedMap = {};
          self.revealedMap = {};
        });
        window.addEventListener('hashchange', function () { self.parseHash(); });
        window.addEventListener('keydown', function (e) {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && self.route.page === 'shipmentDetail' && self.canEdit) {
            e.preventDefault();
            self.saveCurrentShipment();
          }
        });

        // Xu ly OAuth redirect tu manualGoogleLogin (mobile implicit flow)
        var redirectHandled = await this.handleOAuthRedirect();
        if (redirectHandled) return;

        if (!this.isDemo && !Api.getSession()) {
          this.booting = false;
          this.needsLogin = true;
          this.$nextTick(function () { self.renderGoogleButton(); });
          return;
        }
        await this.loadBootstrap();
        this.booting = false;
        this.parseHash();
        this.startPolling();
      },

      renderGoogleButton: function (attempt) {
        var self = this;
        attempt = attempt || 0;
        if (!window.APP_CONFIG.CLIENT_ID) {
          this.loginError = 'Chưa cấu hình CLIENT_ID trong js/config.js.';
          return;
        }
        // Thư viện Google Sign-In tải bất đồng bộ -> chờ tối đa ~15 giây
        if (!window.google || !window.google.accounts || !window.google.accounts.id) {
          if (attempt < 50) setTimeout(function () { self.renderGoogleButton(attempt + 1); }, 300);
          else {
            this.loginError = 'Không tải được thư viện đăng nhập Google. Kiểm tra kết nối mạng hoặc trình chặn quảng cáo.';
            this.loginFallback = true; // Hiện nút fallback khi không load được GIS
          }
          return;
        }
        google.accounts.id.initialize({
          client_id: window.APP_CONFIG.CLIENT_ID,
          callback: async function (resp) {
            self.loginError = '';
            self.busy = true;
            try {
              await Api.loginWithGoogleToken(resp.credential);
              self.needsLogin = false;
              await self.loadBootstrap();
              self.parseHash();
              self.startPolling();
            } catch (err) {
              self.loginError = err.message || String(err);
            } finally {
              self.busy = false;
            }
          },
          ux_mode: 'popup' // Dùng popup cho desktop, mobile sẽ fallback redirect
        });

        var isMobile = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
        var el = document.getElementById('google-signin-btn');

        if (isMobile) {
          // Trên mobile: thử One Tap trước, nếu bị chặn thì hiện nút fallback redirect
          google.accounts.id.prompt(function (notification) {
            if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
              // One Tap không hiện được (iOS Safari, trình duyệt in-app) -> hiện nút fallback
              self.loginFallback = true;
              // Vẫn render nút Google chuẩn nếu container còn đó
              if (el) {
                google.accounts.id.renderButton(el, {
                  theme: 'filled_blue', size: 'large',
                  width: Math.min(300, window.innerWidth - 60),
                  text: 'signin_with'
                });
              }
            }
          });
        } else {
          // Desktop: render nút Google chuẩn + kích hoạt One Tap
          if (el) google.accounts.id.renderButton(el, { theme: 'filled_blue', size: 'large', width: 300, text: 'signin_with' });
          google.accounts.id.prompt();
        }
      },

      // Nút đăng nhập fallback dùng redirect (cho iOS/mobile browser)
      manualGoogleLogin: function () {
        var clientId = window.APP_CONFIG.CLIENT_ID;
        if (!clientId) { this.loginError = 'Chưa cấu hình CLIENT_ID.'; return; }
        // Lưu trạng thái để sau khi redirect về xử lý token
        var redirectUri = encodeURIComponent(location.origin + location.pathname);
        var scope = encodeURIComponent('openid email profile');
        var state = encodeURIComponent(location.hash || '#/overview');
        var url = 'https://accounts.google.com/o/oauth2/v2/auth'
          + '?client_id=' + encodeURIComponent(clientId)
          + '&redirect_uri=' + redirectUri
          + '&response_type=token+id_token'
          + '&scope=' + scope
          + '&nonce=' + Math.random().toString(36).slice(2)
          + '&state=' + state
          + '&prompt=select_account';
        location.href = url;
      },

      // Xử lý redirect từ Google OAuth (implicit flow cho mobile)
      handleOAuthRedirect: async function () {
        var hash = location.hash;
        // Kiểm tra nếu URL chứa id_token từ redirect
        var params = {};
        // OAuth redirect trả về fragment #access_token=...&id_token=...
        var fragment = location.href.split('#')[1] || '';
        fragment.split('&').forEach(function (p) {
          var kv = p.split('=');
          if (kv.length === 2) params[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1]);
        });
        if (params.id_token) {
          this.busy = true;
          this.booting = false;
          this.needsLogin = true;
          try {
            await Api.loginWithGoogleToken(params.id_token);
            this.needsLogin = false;
            // Khôi phục hash route ban đầu
            var origHash = params.state || '#/overview';
            location.hash = origHash;
            await this.loadBootstrap();
            this.parseHash();
            this.startPolling();
          } catch (err) {
            this.loginError = err.message || String(err);
            this.loginFallback = true;
          } finally {
            this.busy = false;
          }
          return true; // Đã xử lý redirect
        }
        return false;
      },

      loadBootstrap: async function () {
        try {
          var data = await Api.call('bootstrap');
          this.me = data.me;
          this.settings = Object.assign(Core.defaultSettings(), data.settings || {});
          this.companies = data.companies || [];
          this.products = data.products || [];
          this.shipments = data.shipments || [];
          this.regulations = data.regulations || [];
          this.users = data.users || [];
          this.dataVersion = data.version || '0';
          this.vaultReady = !!data.vaultReady;
          if (this.route.page === 'shipmentDetail' && this.route.id && !this.shipmentDirty) {
            this.openShipmentDetail(this.route.id);
          }
        } catch (err) {
          if (err && err.code === 'AUTH') {
            this.needsLogin = true;
            var self = this;
            this.$nextTick(function () { self.renderGoogleButton(); });
          } else {
            this.toast(err.message || String(err), 'error');
          }
        }
      },

      startPolling: function () {
        var self = this;
        var ms = (window.APP_CONFIG && window.APP_CONFIG.POLL_MS) || 15000;
        setInterval(async function () {
          if (self.needsLogin || self.saving || document.hidden) return;
          try {
            var r = await Api.call('version');
            if (r.version && r.version !== self.dataVersion) {
              await self.loadBootstrap();
            }
          } catch (e) {}
        }, ms);
      },

      switchDemoRole: async function (role) {
        if (this.shipmentDirty && !confirm('Bỏ các thay đổi chưa lưu để chuyển vai trò xem thử?')) return;
        this.demoRole = role;
        this.partnerPreview = false;
        Api.setDemoRole(role);
        await this.loadBootstrap();
        this.parseHash();
        this.toast('Đang xem với vai trò: ' + Core.ROLE_LABEL[role]);
      },

      resetDemo: async function () {
        if (!confirm('Khôi phục lại dữ liệu mẫu ban đầu của chế độ Demo?')) return;
        Api.resetDemoData();
        this.demoRole = 'admin';
        Api.setDemoRole('admin');
        await this.loadBootstrap();
        this.go('#/overview');
        this.toast('Đã khôi phục dữ liệu mẫu.', 'ok');
      },

      logout: function () {
        Api.logout();
        location.reload();
      },

      // =============================================================== Công ty & Sản phẩm đăng ký
      openCompanyModal: function (co) {
        this.catInput = '';
        this.companyModal = co ? Core.clone(co) : {
          id: '', name: '', taxCode: '', address: '', email: '', phone: '', contact: '', categories: [], note: ''
        };
      },
      addCategoryChip: function () {
        var v = String(this.catInput || '').trim();
        if (!v || !this.companyModal) return;
        this.companyModal.categories = this.companyModal.categories || [];
        if (this.companyModal.categories.indexOf(v) < 0) this.companyModal.categories.push(v);
        this.catInput = '';
      },
      removeCategoryChip: function (idx) {
        this.companyModal.categories.splice(idx, 1);
      },
      saveCompanyModal: async function () {
        this.saving = true;
        try {
          var r = await Api.call('saveCompany', { company: this.companyModal });
          var saved = r.company;
          this.companyModal = null;
          this.upsertItem(this.companies, saved);
          this.dataVersion = String(Date.now());
          this.toast('Đã lưu thông tin công ty.', 'ok');
          if (this.route.page === 'companies') this.go('#/companies/' + saved.id);
        } catch (err) {
          this.toast(err.message, 'error');
        } finally {
          this.saving = false;
        }
      },
      deleteCompany: async function (co) {
        if (!confirm('Xóa công ty "' + co.name + '" cùng các sản phẩm đăng ký của công ty này?')) return;
        try {
          await Api.call('deleteCompany', { id: co.id });
          this.companies = this.companies.filter(function (x) { return x.id !== co.id; });
          this.products = this.products.filter(function (p) { return p.companyId !== co.id; });
          this.dataVersion = String(Date.now());
          this.toast('Đã xóa công ty.', 'ok');
          this.go('#/companies');
        } catch (err) {
          this.toast(err.message, 'error');
        }
      },

      openProductModal: function (prod, defaultCompanyId) {
        this.productModal = prod ? Core.clone(prod) : {
          id: '', companyId: defaultCompanyId || (this.companies[0] && this.companies[0].id) || '',
          mstn: '', name: '', spec: '', form: 'Nhập khẩu', mstnDate: '', tccsDate: '',
          manufacturer: '', origin: '', regulationId: '', note: '', tccsCode: '', tccsPublished: false
        };
        if (prod) this.productModal.tccsPublished = Core.isTccsPublished(prod);
      },
      saveProductModal: async function () {
        this.saving = true;
        try {
          var r = await Api.call('saveProduct', { product: this.productModal });
          this.productModal = null;
          this.upsertItem(this.products, r.product);
          this.dataVersion = String(Date.now());
          this.toast('Đã lưu sản phẩm đăng ký.', 'ok');
        } catch (err) {
          this.toast(err.message, 'error');
        } finally {
          this.saving = false;
        }
      },
      deleteProduct: async function (p) {
        if (!confirm('Xóa sản phẩm "' + p.name + '" khỏi danh sách đăng ký?')) return;
        try {
          await Api.call('deleteProduct', { id: p.id });
          this.products = this.products.filter(function (x) { return x.id !== p.id; });
          this.dataVersion = String(Date.now());
          this.toast('Đã xóa sản phẩm.', 'ok');
        } catch (err) {
          this.toast(err.message, 'error');
        }
      },
      exportCompanyProducts: function (list) {
        Exporter.exportProducts(list, this.companyMap, this.regLabel);
      },

      // =============================================================== Kho mật khẩu Zero-knowledge
      loadVaultState: async function () {
        try {
          var r = await Api.call('getVault');
          this.vaultMeta = r.vault || null;
          this.vaultReady = !!r.vault;
          this.credentials = r.credentials || [];
          this.vaultUnlocked = Vault.isUnlocked();
          if (this.vaultUnlocked) await this.decryptAllCredentials();
        } catch (err) {
          this.toast(err.message, 'error');
        }
      },
      setupVaultSubmit: async function () {
        var pw = this.vaultSetupForm.pw || '';
        if (pw.length < 8) { this.toast('Master Password cần ít nhất 8 ký tự.', 'error'); return; }
        if (pw !== this.vaultSetupForm.pw2) { this.toast('Mật khẩu nhập lại không khớp.', 'error'); return; }
        this.saving = true;
        try {
          var meta = await Vault.create(pw);
          await Api.call('setupVault', { vault: meta });
          this.vaultMeta = meta;
          this.vaultReady = true;
          this.vaultUnlocked = true;
          this.vaultSetupForm = { pw: '', pw2: '' };
          this.toast('Đã khởi tạo kho mật khẩu mã hóa AES-256.', 'ok');
        } catch (err) {
          this.toast(err.message, 'error');
        } finally {
          this.saving = false;
        }
      },
      unlockVaultSubmit: async function () {
        if (!this.vaultUnlockPw) return;
        this.busy = true;
        try {
          var ok = await Vault.unlock(this.vaultUnlockPw, this.vaultMeta);
          this.vaultUnlockPw = '';
          if (!ok) { this.toast('Master Password không đúng.', 'error'); return; }
          this.vaultUnlocked = true;
          await this.decryptAllCredentials();
          Api.call('logActivity', { action: 'Mở khóa kho mật khẩu', detail: '' });
          this.toast('Đã mở khóa kho mật khẩu (tự khóa sau 5 phút không thao tác).', 'ok');
        } finally {
          this.busy = false;
        }
      },
      lockVaultNow: function () {
        Vault.lock();
        this.toast('Đã khóa kho mật khẩu.');
      },
      decryptAllCredentials: async function () {
        var map = {};
        for (var i = 0; i < this.credentials.length; i++) {
          var c = this.credentials[i];
          try { map[c.id] = await Vault.decrypt(c.cipher); }
          catch (e) { map[c.id] = { username: '(lỗi giải mã)', password: '', note: '' }; }
        }
        this.decryptedMap = map;
      },
      openCredModal: function (c) {
        var dec = c ? (this.decryptedMap[c.id] || {}) : {};
        this.credModal = {
          id: c ? c.id : '',
          companyId: c ? c.companyId : (this.credCompanyFilter || (this.companies[0] && this.companies[0].id) || ''),
          siteName: c ? c.siteName : '',
          link: c ? c.link : '',
          username: dec.username || '',
          password: dec.password || '',
          note: dec.note || '',
          showPw: false
        };
      },
      saveCredModal: async function () {
        var m = this.credModal;
        if (!m.siteName.trim()) { this.toast('Vui lòng nhập Tên web / cổng thông tin.', 'error'); return; }
        this.saving = true;
        try {
          var cipher = await Vault.encrypt({ username: m.username, password: m.password, note: m.note });
          await Api.call('saveCredential', {
            credential: { id: m.id, companyId: m.companyId, siteName: m.siteName.trim(), link: m.link.trim(), cipher: cipher }
          });
          this.credModal = null;
          await this.loadVaultState();
          this.toast('Đã mã hóa và lưu thông tin đăng nhập.', 'ok');
        } catch (err) {
          this.toast(err.message, 'error');
        } finally {
          this.saving = false;
        }
      },
      deleteCred: async function (c) {
        if (!confirm('Xóa thông tin đăng nhập "' + c.siteName + '"?')) return;
        await Api.call('deleteCredential', { id: c.id });
        await this.loadVaultState();
        this.toast('Đã xóa.', 'ok');
      },
      toggleRevealPw: function (c) {
        var next = !this.revealedMap[c.id];
        this.revealedMap = Object.assign({}, this.revealedMap, (function () { var o = {}; o[c.id] = next; return o; })());
        if (next) Api.call('logActivity', { action: 'Xem mật khẩu', detail: c.siteName });
      },
      copySecret: async function (text, label, siteName, clearAfter) {
        if (!text) return;
        await navigator.clipboard.writeText(text);
        this.toast('Đã sao chép ' + label + (clearAfter ? ' (tự xóa bộ nhớ tạm sau 30 giây).' : '.'), 'ok');
        if (siteName) Api.call('logActivity', { action: 'Sao chép ' + label, detail: siteName });
        if (clearAfter) {
          setTimeout(function () {
            navigator.clipboard.writeText('').catch(function () {});
          }, 30000);
        }
      },
      openRekeyModal: function () {
        this.rekeyModal = { pw: '', pw2: '' };
      },
      submitRekey: async function () {
        var m = this.rekeyModal;
        if ((m.pw || '').length < 8) { this.toast('Master Password mới cần ít nhất 8 ký tự.', 'error'); return; }
        if (m.pw !== m.pw2) { this.toast('Mật khẩu xác nhận không khớp.', 'error'); return; }
        this.saving = true;
        try {
          var rk = await Vault.rekey(m.pw, this.credentials);
          await Api.call('setupVault', { vault: rk.meta, credentials: rk.items, reencrypted: true });
          rk.commit();
          this.rekeyModal = null;
          await this.loadVaultState();
          this.toast('Đã đổi Master Password và mã hóa lại toàn bộ dữ liệu.', 'ok');
        } catch (err) {
          this.toast(err.message, 'error');
        } finally {
          this.saving = false;
        }
      },

      // =============================================================== Tạo hồ sơ & Kanban
      openCreateShipmentModal: function (presetCompanyId, presetType) {
        var cid = presetCompanyId || this.shCompanyFilter || (this.companies[0] && this.companies[0].id) || '';
        var co = this.companyMap[cid] || {};
        this.createShModal = {
          type: presetType || this.shType || 'import',
          companyId: cid,
          selectedProductId: '',
          title: '',
          location: co.address || '',
          itemName: '',
          spec: '',
          origin: '',
          manufacturer: '',
          port: 'Cảng Cát Lái (HCM)',
          regulationId: '',
          tccs: '',
          mstn: ''
        };
      },
      onCreateCompanyChange: function () {
        var m = this.createShModal;
        if (!m) return;
        m.selectedProductId = '';
        var co = this.companyMap[m.companyId] || {};
        if (co.address) m.location = co.address;
      },
      onCreateProductPick: function () {
        var m = this.createShModal;
        if (!m || !m.selectedProductId) return;
        var p = this.products.filter(function (x) { return x.id === m.selectedProductId; })[0];
        if (!p) return;
        m.itemName = p.name || '';
        m.spec = p.spec || '';
        m.manufacturer = p.manufacturer || '';
        m.origin = p.origin || (m.type === 'domestic' ? 'VIỆT NAM' : '');
        m.regulationId = p.regulationId || '';
        m.tccs = p.tccsCode || p.note || '';
        m.mstn = p.mstn || '';
        if (!m.title) m.title = p.name;
      },
      productsOfCompany: function (cid) {
        return this.products.filter(function (p) { return p.companyId === cid; });
      },
      submitCreateShipment: async function () {
        var m = this.createShModal;
        if (!m.companyId) { this.toast('Vui lòng chọn công ty.', 'error'); return; }
        var title = m.title.trim() || m.itemName.trim();
        if (!title) { this.toast('Vui lòng nhập Tên lô hàng / Tên sản phẩm.', 'error'); return; }
        this.saving = true;
        try {
          var firstItem = {
            id: Core.uid('li'),
            productId: m.selectedProductId || '',
            name: m.itemName.trim() || title,
            spec: m.spec || '',
            origin: m.origin || (m.type === 'domestic' ? 'VIỆT NAM' : ''),
            manufacturer: m.manufacturer || '',
            fromDate: '', toDate: '',
            port: m.type === 'import' ? (m.port || '') : '',
            weight: '', weightUnit: 'Kg', qty: '', qtyUnit: 'Thùng',
            regulationId: m.regulationId || '',
            tccs: m.tccs || '',
            lot: '', mfg: '', exp: ''
          };
          var docs = m.type === 'domestic' ? {
            productName: firstItem.name,
            form: 'Sản xuất trong nước',
            regulationId: m.regulationId || '',
            mstn: m.mstn || '',
            mstnDate: '',
            tccsDate: ''
          } : {
            contractNo: '', contractDate: '', contractTotal: '', contractCurrency: 'USD',
            invoiceNo: '', invoiceTotal: '', invoiceCurrency: 'USD',
            blNo: '', etd: '', eta: '', customsNo: ''
          };

          var r = await Api.call('createShipment', {
            type: m.type,
            companyId: m.companyId,
            title: title,
            location: m.location,
            docs: docs,
            items: [firstItem]
          });
          var created = r.shipment;
          this.createShModal = null;
          this.shType = m.type;
          this.shipments.unshift(created);
          this.curShipment = Core.clone(created);
          this.curShipmentOrigJson = JSON.stringify(created);
          this.dataVersion = String(Date.now());
          this.toast('Đã tạo hồ sơ ' + created.code, 'ok');
          this.go('#/shipments/' + created.id);
        } catch (err) {
          this.toast(err.message, 'error');
        } finally {
          this.saving = false;
        }
      },

      cardsInStage: function (stageId) {
        return this.filteredActiveShipments.filter(function (s) { return s.stageId === stageId; });
      },
      onDragStart: function (ev, s) {
        if (!this.canEdit) return;
        this.draggingId = s.id;
        ev.dataTransfer.effectAllowed = 'move';
        ev.dataTransfer.setData('text/plain', s.id);
      },
      onDragEnd: function () {
        this.draggingId = '';
        this.dragOverStage = '';
      },
      onDropStage: async function (stage) {
        var id = this.draggingId;
        this.draggingId = '';
        this.dragOverStage = '';
        if (!id || !this.canEdit) return;
        var s = this.shipments.filter(function (x) { return x.id === id; })[0];
        if (!s || s.stageId === stage.id) return;
        var stages = this.stagesForShipment(s);
        var isDone = Core.isDoneStage(stages, stage.id);
        if (isDone && !confirm('Chuyển hồ sơ ' + s.code + ' sang "' + stage.name + '" và đưa vào tab Lưu trữ?')) return;
        // Optimistic UI: chuyển thẻ ngay lập tức không cần đợi mạng
        var oldStageId = s.stageId;
        var oldCompletedAt = s.completedAt;
        s.stageId = stage.id;
        if (isDone && !s.completedAt) s.completedAt = Core.nowIso();
        try {
          var r = await Api.call('moveShipment', { id: id, stageId: stage.id });
          if (r && r.shipment) this.upsertItem(this.shipments, r.shipment);
          this.dataVersion = String(Date.now());
          this.toast(isDone ? ('Hồ sơ ' + s.code + ' đã hoàn tất và chuyển sang Lưu trữ.') : ('Đã chuyển sang: ' + stage.name), 'ok');
        } catch (err) {
          s.stageId = oldStageId;
          s.completedAt = oldCompletedAt;
          this.toast(err.message, 'error');
        }
      },

      // =============================================================== Chi tiết hồ sơ
      openShipmentDetail: function (id) {
        var found = this.shipments.filter(function (s) { return s.id === id; })[0];
        if (!found) { this.curShipment = null; return; }
        var copy = Core.clone(found);
        copy.docs = copy.docs || {};
        copy.items = copy.items || [];
        copy.stageDeadlines = copy.stageDeadlines || {};
        if (copy.type !== 'domestic' && !copy.crossCheck) {
          var tpl = Core.clone(this.settings.crossCheck) || { cols: [], rows: [] };
          tpl.cells = {}; tpl.notes = {};
          copy.crossCheck = tpl;
        }
        this.curShipment = copy;
        this.curShipmentOrigJson = JSON.stringify(copy);
      },

      setShipmentStage: async function (stage) {
        if (!this.canEdit || !this.curShipment) return;
        if (this.curShipment.stageId === stage.id) return;
        var stages = this.curShipmentStages;
        var isDone = Core.isDoneStage(stages, stage.id);
        if (isDone && !confirm('Hoàn tất hồ sơ này và chuyển sang tab Lưu trữ?' +
          (this.curShipment.type === 'domestic' && this.curShipment.docs.mstn ? '\n(MSTN và ngày công bố TCCS sẽ tự động cập nhật vào Sản phẩm đăng ký của công ty)' : ''))) {
          return;
        }
        this.curShipment.stageId = stage.id;
        await this.saveCurrentShipment();
      },

      addShipmentItem: function () {
        if (!this.curShipment) return;
        this.curShipment.items.push({
          id: Core.uid('li'), productId: '', name: '', spec: '',
          origin: this.curShipment.type === 'domestic' ? 'VIỆT NAM' : '',
          manufacturer: '', fromDate: '', toDate: '', port: '',
          weight: '', weightUnit: 'Kg', qty: '', qtyUnit: 'Thùng',
          regulationId: '', tccs: '', lot: '', mfg: '', exp: ''
        });
      },
      removeShipmentItem: function (idx) {
        if (this.curShipment.items.length <= 1 && !confirm('Xóa dòng hàng hóa duy nhất?')) return;
        this.curShipment.items.splice(idx, 1);
      },
      onItemPickProduct: function (it) {
        if (!it.productId) return;
        var p = this.products.filter(function (x) { return x.id === it.productId; })[0];
        if (!p) return;
        it.name = p.name || it.name;
        it.spec = p.spec || it.spec;
        it.manufacturer = p.manufacturer || it.manufacturer;
        it.origin = p.origin || it.origin;
        it.regulationId = p.regulationId || it.regulationId;
        it.tccs = p.tccsCode || p.note || it.tccs;
      },
      // Thông tin MSTN / TCCS của các SP liên kết, hiển thị trong checklist "Đăng ký & Công bố"
      ckRegInfo: function (clItem) {
        var n = Core.norm(clItem && clItem.name);
        var isTccs = n.indexOf('công bố tccs') >= 0;
        var isReg = isTccs || n.indexOf('hợp quy') >= 0 || n.indexOf('mã số tiếp nhận') >= 0;
        if (!isReg || !this.curShipment) return [];
        var self = this, seen = {};
        return (this.curShipment.items || []).filter(function (it) {
          if (!it.productId || seen[it.productId]) return false;
          seen[it.productId] = 1; return true;
        }).map(function (it) {
          var p = self.products.filter(function (x) { return x.id === it.productId; })[0];
          if (!p) return null;
          return { id: p.id, name: p.name, mstn: p.mstn || '', pub: Core.isTccsPublished(p), tccsDate: p.tccsDate, isTccs: isTccs };
        }).filter(Boolean);
      },
      // Bấm trạng thái checklist; nếu "Công bố TCCS" = Đạt -> tự đánh dấu sản phẩm đã công bố
      setChecklistStatus: async function (clItem, status) {
        clItem.status = status;
        if (status !== 'ok' || !this.curShipment) return;
        if (Core.norm(clItem.name).indexOf('công bố tccs') < 0) return;
        var self = this;
        var ids = {};
        (this.curShipment.items || []).forEach(function (it) { if (it.productId) ids[it.productId] = 1; });
        var targets = this.products.filter(function (p) { return ids[p.id] && !Core.isTccsPublished(p); });
        for (var i = 0; i < targets.length; i++) {
          try {
            var upd = Object.assign({}, targets[i], { tccsPublished: true });
            var r = await Api.call('saveProduct', { product: upd });
            self.upsertItem(self.products, r.product);
            self.toast('Đã đánh dấu "Đã công bố TCCS" cho: ' + r.product.name, 'ok');
          } catch (err) { self.toast(err.message, 'error'); }
        }
      },
      fillCompanyAddressToLocation: function () {
        if (this.curShipmentCompany && this.curShipmentCompany.address) {
          this.curShipment.location = this.curShipmentCompany.address;
        }
      },

      // Ma trận đối chiếu
      mxCellState: function (rowId, colId) {
        var cc = this.curShipment && this.curShipment.crossCheck;
        if (!cc || !cc.cells) return '';
        return cc.cells[rowId + ':' + colId] || '';
      },
      cycleMxCell: function (rowId, colId) {
        if (!this.canEdit || !this.curShipment || !this.curShipment.crossCheck) return;
        var cells = this.curShipment.crossCheck.cells = this.curShipment.crossCheck.cells || {};
        var k = rowId + ':' + colId;
        var cur = cells[k] || '';
        cells[k] = cur === '' ? 'ok' : (cur === 'ok' ? 'bad' : '');
      },

      // Đính kèm file chứng từ
      triggerUpload: function (item, ev) {
        var file = ev.target.files && ev.target.files[0];
        ev.target.value = '';
        if (!file || !this.curShipment) return;
        if (file.size > 20 * 1024 * 1024) {
          this.toast('File lớn hơn 20MB. Vui lòng nén nhỏ trước khi tải lên.', 'error');
          return;
        }
        var self = this;
        this.uploadingKey = item.id;
        var reader = new FileReader();
        reader.onload = async function () {
          try {
            var base64 = String(reader.result).split(',')[1] || '';
            var r = await Api.call('uploadFile', {
              shipmentId: self.curShipment.id,
              name: file.name,
              mime: file.type || 'application/octet-stream',
              size: file.size,
              base64: base64
            });
            item.files = item.files || [];
            item.files.push(r.file);
            if (item.status === 'none') item.status = 'received';
            await self.saveCurrentShipment('Đính kèm file: ' + file.name);
          } catch (err) {
            self.toast(err.message, 'error');
          } finally {
            self.uploadingKey = '';
          }
        };
        reader.readAsDataURL(file);
      },
      openAttachedFile: async function (f) {
        if (!this.curShipment) return;
        this.busy = true;
        try {
          var r = await Api.call('getFile', { shipmentId: this.curShipment.id, fileId: f.id });
          var byteChars = atob(r.base64);
          var bytes = new Uint8Array(byteChars.length);
          for (var i = 0; i < byteChars.length; i++) bytes[i] = byteChars.charCodeAt(i);
          var blob = new Blob([bytes], { type: r.mime || 'application/octet-stream' });
          var url = URL.createObjectURL(blob);
          window.open(url, '_blank');
          setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
        } catch (err) {
          this.toast(err.message, 'error');
        } finally {
          this.busy = false;
        }
      },
      removeAttachedFile: function (item, idx) {
        if (!this.canEdit) return;
        item.files.splice(idx, 1);
      },

      saveCurrentShipment: async function (historyNote) {
        if (!this.curShipment || !this.canEdit) return;
        this.saving = true;
        try {
          var r = await Api.call('saveShipment', { shipment: this.curShipment, note: historyNote || '' });
          var saved = r.shipment;
          this.curShipment = Core.clone(saved);
          this.curShipmentOrigJson = JSON.stringify(this.curShipment);
          this.upsertItem(this.shipments, saved);
          this.dataVersion = String(Date.now());
          this.toast('Đã lưu hồ sơ ' + saved.code, 'ok');
        } catch (err) {
          this.toast(err.message, 'error');
        } finally {
          this.saving = false;
        }
      },
      discardShipmentChanges: function () {
        this.openShipmentDetail(this.curShipment.id);
      },
      cloneShipmentAction: async function (s) {
        if (!confirm('Nhân bản "' + s.code + '" thành hồ sơ mới (giữ thông tin hàng hóa, đặt lại checklist)?')) return;
        try {
          var r = await Api.call('cloneShipment', { id: s.id });
          this.shipments.unshift(r.shipment);
          this.dataVersion = String(Date.now());
          this.toast('Đã tạo bản sao: ' + r.shipment.code, 'ok');
          this.go('#/shipments/' + r.shipment.id);
        } catch (err) {
          this.toast(err.message, 'error');
        }
      },
      reopenShipmentAction: async function (s) {
        if (!confirm('Mở lại hồ sơ "' + s.code + '" để tiếp tục xử lý?')) return;
        try {
          var r = await Api.call('reopenShipment', { id: s.id });
          this.upsertItem(this.shipments, r.shipment);
          this.dataVersion = String(Date.now());
          this.toast('Đã đưa hồ sơ quay lại danh sách đang xử lý.', 'ok');
          this.go('#/shipments/' + s.id);
        } catch (err) {
          this.toast(err.message, 'error');
        }
      },
      deleteShipmentAction: async function (s) {
        if (!confirm('Xóa vĩnh viễn hồ sơ "' + s.code + '"? Thao tác này không thể hoàn tác.')) return;
        try {
          await Api.call('deleteShipment', { id: s.id });
          this.shipments = this.shipments.filter(function (x) { return x.id !== s.id; });
          this.curShipmentOrigJson = JSON.stringify(this.curShipment);
          this.dataVersion = String(Date.now());
          this.toast('Đã xóa hồ sơ.', 'ok');
          this.go('#/shipments');
        } catch (err) {
          this.toast(err.message, 'error');
        }
      },

      // Xuất báo cáo
      exportListExcel: function (list, name) {
        Exporter.exportShipments(list, { companyMap: this.companyMap, stageName: this.stageName, regLabel: this.regLabel }, name);
      },
      exportCurrentShipmentExcel: function () {
        if (!this.curShipment) return;
        Exporter.exportSingleShipment(this.curShipment, { companyMap: this.companyMap, stageName: this.stageName, regLabel: this.regLabel });
      },
      printCurrentShipment: function () {
        window.print();
      },

      // =============================================================== Quy chuẩn kỹ thuật
      openRegModal: function (r) {
        this.regModal = r ? Core.clone(r) : { id: '', code: '', name: '', link: '', note: '' };
      },
      saveRegModal: async function () {
        this.saving = true;
        try {
          var r = await Api.call('saveRegulation', { regulation: this.regModal });
          this.regModal = null;
          this.upsertItem(this.regulations, r.regulation);
          this.dataVersion = String(Date.now());
          this.toast('Đã lưu quy chuẩn kỹ thuật.', 'ok');
        } catch (err) {
          this.toast(err.message, 'error');
        } finally {
          this.saving = false;
        }
      },
      deleteReg: async function (r) {
        if (!confirm('Xóa quy chuẩn "' + r.code + '"?')) return;
        try {
          await Api.call('deleteRegulation', { id: r.id });
          this.regulations = this.regulations.filter(function (x) { return x.id !== r.id; });
          this.dataVersion = String(Date.now());
          this.toast('Đã xóa quy chuẩn.', 'ok');
        } catch (err) {
          this.toast(err.message, 'error');
        }
      },

      // =============================================================== Cài đặt hệ thống (Admin)
      initSettingsDrafts: function () {
        this.wfDraftImport = Core.clone(this.settings.stagesImport || []);
        this.wfDraftDomestic = Core.clone(this.settings.stagesDomestic || []);
        this.loadChecklistDraft();
        this.mxDraft = Core.clone(this.settings.crossCheck || { cols: [], rows: [] });
        this.notifyEmailsText = (this.settings.notifyEmails || []).join(', ');
        this.notifyCompanyEmail = !!this.settings.notifyCompanyEmail;
        if (this.settingsTab === 'logs') this.loadLogs();
      },
      loadChecklistDraft: function () {
        this.ckDraft = Core.clone(this.ckDraftType === 'domestic' ? this.settings.checklistDomestic : this.settings.checklistImport) || [];
      },
      moveItem: function (arr, idx, dir) {
        var j = idx + dir;
        if (j < 0 || j >= arr.length) return;
        var tmp = arr[idx];
        arr.splice(idx, 1);
        arr.splice(j, 0, tmp);
      },
      addStage: function (arr) {
        var insertAt = Math.max(0, arr.length - 1);
        arr.splice(insertAt, 0, { id: Core.uid('st'), name: 'Giai đoạn mới', color: '#0ea5e9' });
      },
      removeStage: function (arr, idx) {
        if (arr.length <= 2) { this.toast('Quy trình cần tối thiểu 2 giai đoạn.', 'error'); return; }
        arr.splice(idx, 1);
      },
      saveWorkflows: async function () {
        this.saving = true;
        try {
          await Api.call('saveSetting', { key: 'stagesImport', value: this.wfDraftImport });
          await Api.call('saveSetting', { key: 'stagesDomestic', value: this.wfDraftDomestic });
          this.settings.stagesImport = Core.clone(this.wfDraftImport);
          this.settings.stagesDomestic = Core.clone(this.wfDraftDomestic);
          this.dataVersion = String(Date.now());
          this.toast('Đã lưu quy trình.', 'ok');
        } catch (err) {
          this.toast(err.message, 'error');
        } finally {
          this.saving = false;
        }
      },

      addCkGroup: function () {
        this.ckDraft.push({ id: Core.uid('g'), name: (this.ckDraft.length + 1) + '. Nhóm mới', items: [] });
      },
      addCkItem: function (g) {
        g.items.push({ id: Core.uid('it'), name: 'Hạng mục mới', guide: '' });
      },
      saveChecklistDraft: async function () {
        var key = this.ckDraftType === 'domestic' ? 'checklistDomestic' : 'checklistImport';
        this.saving = true;
        try {
          await Api.call('saveSetting', { key: key, value: this.ckDraft });
          this.settings[key] = Core.clone(this.ckDraft);
          this.dataVersion = String(Date.now());
          this.toast('Đã lưu mẫu checklist (áp dụng cho hồ sơ tạo mới).', 'ok');
        } catch (err) {
          this.toast(err.message, 'error');
        } finally {
          this.saving = false;
        }
      },

      toggleMxTemplateCol: function (row, colId) {
        row.cols = row.cols || [];
        var i = row.cols.indexOf(colId);
        if (i >= 0) row.cols.splice(i, 1); else row.cols.push(colId);
      },
      addMxRow: function () {
        this.mxDraft.rows.push({ id: Core.uid('r'), name: 'Tiêu chí đối chiếu mới', cols: [] });
      },
      addMxCol: function () {
        this.mxDraft.cols.push({ id: Core.uid('c'), name: 'Chứng từ mới' });
      },
      saveMatrixDraft: async function () {
        this.saving = true;
        try {
          await Api.call('saveSetting', { key: 'crossCheck', value: this.mxDraft });
          this.settings.crossCheck = Core.clone(this.mxDraft);
          this.dataVersion = String(Date.now());
          this.toast('Đã lưu mẫu ma trận đối chiếu.', 'ok');
        } catch (err) {
          this.toast(err.message, 'error');
        } finally {
          this.saving = false;
        }
      },

      openUserModal: function (u) {
        this.userModal = u ? Core.clone(u) : { id: '', name: '', role: 'viewer', companyIds: [], active: true };
      },
      toggleUserCompany: function (cid) {
        var arr = this.userModal.companyIds = this.userModal.companyIds || [];
        var i = arr.indexOf(cid);
        if (i >= 0) arr.splice(i, 1); else arr.push(cid);
      },
      saveUserModal: async function () {
        this.saving = true;
        try {
          var r = await Api.call('saveUser', { user: this.userModal });
          this.userModal = null;
          this.upsertItem(this.users, r.user);
          this.dataVersion = String(Date.now());
          this.toast('Đã lưu quyền truy cập Gmail.', 'ok');
        } catch (err) {
          this.toast(err.message, 'error');
        } finally {
          this.saving = false;
        }
      },
      deleteUserAction: async function (u) {
        if (!confirm('Thu hồi quyền truy cập của "' + u.id + '"?')) return;
        try {
          await Api.call('deleteUser', { id: u.id });
          this.users = this.users.filter(function (x) { return x.id !== u.id; });
          this.dataVersion = String(Date.now());
          this.toast('Đã xóa người dùng.', 'ok');
        } catch (err) {
          this.toast(err.message, 'error');
        }
      },

      saveNotifySettings: async function () {
        var emails = this.notifyEmailsText.split(/[,;\n]+/).map(function (x) { return x.trim(); }).filter(Boolean);
        this.saving = true;
        try {
          await Api.call('saveSetting', { key: 'notifyEmails', value: emails });
          await Api.call('saveSetting', { key: 'notifyCompanyEmail', value: !!this.notifyCompanyEmail });
          this.settings.notifyEmails = emails;
          this.settings.notifyCompanyEmail = !!this.notifyCompanyEmail;
          this.dataVersion = String(Date.now());
          this.toast('Đã lưu cài đặt email cảnh báo TCCS.', 'ok');
        } catch (err) {
          this.toast(err.message, 'error');
        } finally {
          this.saving = false;
        }
      },

      loadLogs: async function () {
        try {
          var r = await Api.call('listActivity');
          this.activityLogs = r.logs || [];
        } catch (err) {
          this.toast(err.message, 'error');
        }
      }
    },

    mounted: function () {
      this.init();
    }
  });

  app.mount('#app');
})();
