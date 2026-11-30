/**
 * crypto.js – Kho mật khẩu mã hóa "zero-knowledge".
 *  - Khóa AES-256-GCM được tạo từ Master Password bằng PBKDF2-SHA256 (600.000 vòng).
 *  - Master Password và khóa KHÔNG BAO GIỜ rời khỏi trình duyệt, không lưu ở đâu cả.
 *  - Server / Google Sheets chỉ lưu chuỗi đã mã hóa: "iv:ciphertext" (base64).
 */
window.Vault = (function () {
  var ITER = 600000;
  var VERIFY_TEXT = 'IMPORT-TRACKER-VAULT-OK';
  var AUTO_LOCK_MS = 5 * 60 * 1000;
  var key = null, timer = null, onLock = null;
  var enc = new TextEncoder(), dec = new TextDecoder();

  function b64(buf) {
    var bytes = new Uint8Array(buf), s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }
  function unb64(str) {
    var s = atob(str), bytes = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    return bytes;
  }
  async function derive(password, saltB64, iter) {
    var base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: unb64(saltB64), iterations: iter || ITER, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function encWith(k, text) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, enc.encode(text));
    return b64(iv) + ':' + b64(ct);
  }
  async function decWith(k, str) {
    var p = String(str).split(':');
    var pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(p[0]) }, k, unb64(p[1]));
    return dec.decode(pt);
  }
  function touch() {
    if (!key) return;
    clearTimeout(timer);
    timer = setTimeout(lock, AUTO_LOCK_MS);
  }
  function lock() {
    key = null; clearTimeout(timer);
    if (onLock) onLock();
  }
  ['click', 'keydown', 'mousemove'].forEach(function (ev) {
    document.addEventListener(ev, function () { if (key) touch(); }, { passive: true });
  });

  return {
    AUTO_LOCK_MIN: AUTO_LOCK_MS / 60000,
    isUnlocked: function () { return !!key; },
    setOnLock: function (fn) { onLock = fn; },
    lock: lock,
    /** Tạo kho mới -> trả về meta lưu lên server (không chứa mật khẩu) */
    create: async function (password) {
      var salt = b64(crypto.getRandomValues(new Uint8Array(16)));
      var k = await derive(password, salt, ITER);
      var verifier = await encWith(k, VERIFY_TEXT);
      key = k; touch();
      return { salt: salt, iter: ITER, verifier: verifier, v: 1 };
    },
    /** Mở khóa: đúng mật khẩu -> true */
    unlock: async function (password, meta) {
      try {
        var k = await derive(password, meta.salt, meta.iter);
        var t = await decWith(k, meta.verifier);
        if (t !== VERIFY_TEXT) return false;
        key = k; touch();
        return true;
      } catch (e) { return false; }
    },
    encrypt: async function (obj) {
      if (!key) throw new Error('Kho mật khẩu đang khóa.');
      touch();
      return encWith(key, JSON.stringify(obj));
    },
    decrypt: async function (str) {
      if (!key) throw new Error('Kho mật khẩu đang khóa.');
      return JSON.parse(await decWith(key, str));
    },
    /** Đổi Master Password: giải mã bằng khóa cũ, mã hóa lại bằng khóa mới */
    rekey: async function (newPassword, items) {
      if (!key) throw new Error('Kho mật khẩu đang khóa.');
      var plain = [];
      for (var i = 0; i < items.length; i++) plain.push(JSON.parse(await decWith(key, items[i].cipher)));
      var salt = b64(crypto.getRandomValues(new Uint8Array(16)));
      var nk = await derive(newPassword, salt, ITER);
      var meta = { salt: salt, iter: ITER, verifier: await encWith(nk, VERIFY_TEXT), v: 1 };
      var out = [];
      for (var j = 0; j < items.length; j++) {
        var c = Object.assign({}, items[j]);
        c.cipher = await encWith(nk, JSON.stringify(plain[j]));
        out.push(c);
      }
      return { meta: meta, items: out, commit: function () { key = nk; touch(); } };
    },
    strength: function (pw) {
      var s = 0;
      if (pw.length >= 10) s++;
      if (pw.length >= 14) s++;
      if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
      if (/\d/.test(pw)) s++;
      if (/[^A-Za-z0-9]/.test(pw)) s++;
      return s; // 0..5
    }
  };
})();
