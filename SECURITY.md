# Chính Sách Bảo Mật (Security Policy)

## 1. Kiến trúc Local-First & Không Lưu API Key Trên Máy Chủ Trung Gian

**Wipe AI Free** (cả **Chrome Extension PC** tại `./wipe-AI-free-extension` và **Ứng dụng Android `.APK`** tại `./android-app`) được thiết kế theo mô hình **BYOK (Bring Your Own Key)** hoàn toàn cục bộ:

- **Không có máy chủ trung gian (Zero Backend):** Toàn bộ yêu cầu dịch ảnh truyện đi trực tiếp từ Service Worker của Extension hoặc tầng Native Kotlin (`OkHttpClient`) của ứng dụng Android tới API của hãng AI mà người dùng đã chọn.
- **Lưu trữ cục bộ:** API Key, cấu hình màu sắc, danh sách chặn quảng cáo, hồ sơ nhân vật và lịch sử đọc truyện chỉ lưu trong `chrome.storage.local` (trên PC) hoặc `SharedPreferences` cục bộ trong sandbox ứng dụng (trên Android).
- **Không theo dõi & Không yêu cầu tài khoản:** Ứng dụng không đăng nhập, không thu thập dữ liệu duyệt web, không gắn SDK quảng cáo hay analytics bên thứ ba.
- **Strict Opt-In:** Trên trình duyệt PC, Extension không tự tiêm script đọc nội dung lên các trang web thường khi người dùng chưa chủ động bấm **Dịch Ảnh Truyện**.

## 2. Khuyến nghị an toàn cho người dùng

1. **Không chia sẻ công khai** file sao lưu JSON cài đặt nếu bạn chọn xuất kèm API Key.
2. Khi dùng API Key miễn phí hoặc trả phí (Google Gemini, OpenAI, Claude, Groq, OpenRouter, DeepSeek…), nên đặt giới hạn ngân sách (`Monthly Usage Limit`) trên trang quản trị của nhà cung cấp AI.
3. Nếu nghi ngờ lộ API Key, hãy thu hồi (Revoke) ngay tại trang quản lý Key của nhà cung cấp tương ứng và tạo Key mới.
4. Chỉ tải gói **Chrome Extension `.zip`** và **Android `.apk`** từ trang phát hành chính thức của dự án:
   - https://github.com/PhungVanCuong/silent-prism/releases/latest

## 3. Quy chuẩn kiểm tra bảo mật trước khi phát hành

Mọi bản build CI trên GitHub Actions đều chạy kiểm thử tự động xác minh:
- Không tồn tại chuỗi API Key thật (`AQ.`, `AIza`, `gsk_`, `sk-`, `xai-`, `pplx-`, `ghp_`, `github_pat_`) trong mã nguồn, bộ test và tài liệu.
- Không sử dụng `eval()`, `new Function()`, inline `<script>` hay inline event handler trong Extension pages (tuân thủ CSP Manifest V3 — kể cả file `theme-boot.js` cũng nạp ngoài).
- File ký số Android (`*.keystore`, `*.jks`, `keystore.properties`, `local.properties`) bị chặn tuyệt đối trong `.gitignore`.

## 4. Báo cáo lỗ hổng bảo mật

Nếu phát hiện lỗ hổng bảo mật hoặc vấn đề quyền riêng tư trong mã nguồn, vui lòng liên hệ trực tiếp tác giả để xử lý sớm nhất:

- **Tác giả:** Phùng Văn Cường
- **Email:** `cuongphung1810@gmail.com`
- **Repository:** https://github.com/PhungVanCuong/silent-prism
