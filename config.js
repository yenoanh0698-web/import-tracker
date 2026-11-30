/**
 * config.js – Cấu hình kết nối.
 * Khi API_URL để trống => web chạy ở CHẾ ĐỘ DEMO (dữ liệu lưu tạm trong trình duyệt).
 */
window.APP_CONFIG = {
  // URL Web App của Google Apps Script (kết thúc bằng /exec) – Bước 2 trong hướng dẫn
  API_URL: 'https://script.google.com/macros/s/AKfycbyU2id70p24Tycb2YhUDC0HOCNijsq8beD9yupGPtQGFHVCesUOysrcWvVurm4XIKj3/exec',

  // Google OAuth Client ID – Bước 3 trong hướng dẫn
  CLIENT_ID: '406667488592-pj68jsg64o9d0nfmgm0lr54a6bm10l58.apps.googleusercontent.com',

  // Tần suất kiểm tra dữ liệu mới (mili giây)
  POLL_MS: 15000
};
