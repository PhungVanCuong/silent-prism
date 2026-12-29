# Hướng Dẫn Cài Đặt, Cập Nhật & Build App Android (Wipe AI Free `.APK`)

> Xem tài liệu tổng quan kèm sơ đồ hướng dẫn hình ảnh tại [README.md gốc](../README.md).

Ứng dụng Android (`com.wipegemini.reader`, `minSdk 24` / `targetSdk 35` / `compileSdk 35`) đóng gói **100% lõi Chrome Extension (`./wipe-AI-free-extension`)** từ một nguồn mã duy nhất (`scripts/sync-to-android.mjs`), bao gồm: **Zero-FOUC Balanced Dark / Soft Paper Light đồng bộ Native ↔ WebView**, **Universal Multi-AI Key Pool (18 hãng AI • 62 Model + Check tất cả Key song song)**, **khử đè chữ 100%**, **phối màu tự động `AdaptiveColorEngine`**, **chặn quảng cáo `O(1)` 6 nhóm chuẩn AdGuard (Native `AdBlockEngine.kt`)**, **Toolbar 1 hàng chuẩn Fumetto không che tìm kiếm**, **Audio Chị Google `1.0x–3.0x`**, **`▶ Dịch tiếp`**, **`📸 Quét màn hình`** và **hệ thống tự động báo cập nhật phiên bản từ GitHub Releases (`GitHubUpdateManager.kt`)**.

---

## 1. Tải & Cài Đặt Trực Tiếp File `.APK` Về Điện Thoại Android

1. Chạm link tải trực tiếp bản mới nhất (Android 7.0+, không cần giải nén `.zip`):
   - **Tải thẳng `.APK`:** [`android-app-latest.apk`](https://github.com/PhungVanCuong/silent-prism/releases/latest/download/android-app-latest.apk)
   - **Xem toàn bộ bản phát hành & Changelog:** [GitHub Releases](https://github.com/PhungVanCuong/silent-prism/releases/latest)
2. Mở file `.apk` vừa tải → cấp quyền **Cho phép cài đặt ứng dụng không rõ nguồn gốc** (lần đầu) → bấm **Cài đặt**.

---

## 2. Tự Động Thông Báo & Tải Cập Nhật Ngay Trong App (`GitHubUpdateManager.kt`)

- Khi mở ứng dụng, App tự kiểm tra phiên bản mới từ GitHub Releases (`https://api.github.com/repos/PhungVanCuong/silent-prism/releases/latest`, giãn nhịp 6 giờ/lần để tiết kiệm pin/mạng).
- Nếu phát hiện phiên bản SemVer cao hơn bản đang cài (ví dụ `v2.3.0 → v2.4.0`):
  - Hiển thị thẻ **`🚀 Có bản mới`** ngay trên trang **Khám phá** và chấm đỏ trên tab **Cài đặt**.
  - Mở hộp thoại Material 3 hiển thị rõ phiên bản hiện tại → phiên bản mới, ngày phát hành, dung lượng `.apk`, ghi chú thay đổi (Changelog), nút **Bỏ qua bản này** và nút **Tải & Cài đặt ngay**.
  - Tải `.apk` qua Android `DownloadManager` và kích hoạt trình cài đặt gói thông qua `FileProvider` (tự động fallback mở trình duyệt nếu thiết bị hạn chế quyền cài gói).
- Bạn cũng có thể bấm **`🔄 Kiểm tra cập nhật`** và xem lịch sử các bản phát hành gần đây bất cứ lúc nào trong tab **Cài đặt → Phiên bản & Cập nhật**.

---

## 3. Sử Dụng Nhanh Bằng Một Tay (Giao Diện Chuẩn Fumetto)

1. **Thêm API Key (không cần tài khoản):**
   - Vào tab **Nền tảng AI** (hoặc **Cài đặt**) → dán hàng loạt Key từ 18 hãng AI (Gemini, Groq, OpenRouter, Zhipu GLM, ChatGPT, Claude, DeepSeek, Proxy mua ngoài…) vào **Universal Key Pool** → bấm **Test toàn bộ Key**.
2. **Đọc & Dịch truyện mượt không quảng cáo:**
   - Chọn nhanh 1 trong **16 nền tảng truyện** tại tab **Khám phá** hoặc nhập thẳng URL/từ khóa Google trên thanh địa chỉ.
   - Thanh Toolbar 1 hàng nằm tách biệt cố định phía trên WebView (không bao giờ che ô tìm kiếm Google), tích hợp sẵn nút khiên chặn quảng cáo **`🛡`**, nút **Dịch truyện**, Toàn màn hình **`⛶`**, Khóa xoay và Lọc đêm.
   - Khi đang dịch, chạm vào **Viên thuốc nổi hít mép** để mở **Bảng Trượt Đáy (Bottom Sheet)**:
     - **Hàng 1:** `Tắt/Bật Dịch`, `👁 Soi gốc`, `▶ Dịch tiếp`, `📸 Quét màn hình` (`PixelCopy` Native vượt khóa Canvas).
     - **Hàng 2:** Chuyển tức thì `Auto | Wipe | Cổ điển | Gọn` (`0 API call`).
     - **Hàng 3:** Audio **Chị Google** (`▶/⏸`, `⏹`, `⏮/⏭`, 4 chế độ song ngữ, hướng đọc `T→P / P→T / Auto`, tốc độ **`1.0x–3.0x`**).
     - **Hàng 4:** `👤 Hồ sơ nhân vật (NV)`, `⚠ Xem ảnh lỗi`, `🤖 Đổi AI`, `🌙 Lọc đêm / Khóa xoay`.
3. **Vượt chặn nhà mạng (MangaDex / Bato.to):** Bấm thẻ **`Mở nhanh 1.1.1.1 WARP / Private DNS`** ở cuối tab **Khám phá**.

---

## 4. Tự Động Build & Phát Hành Qua GitHub Actions

Không cần cài Android Studio trên máy cá nhân:

1. Cập nhật phiên bản mới trong [`../version.json`](../version.json) (nếu muốn tăng số phiên bản) và chạy `push-and-build.bat` (Windows) hoặc:
   ```bash
   node scripts/sync-to-android.mjs
   git add .
   git commit -m "release: update android apk"
   git push origin main
   ```
2. Theo dõi tiến trình build tại [GitHub Actions](https://github.com/PhungVanCuong/silent-prism/actions). Khi build xanh ✅, cả `android-app-latest.apk` lẫn `chrome-extension-latest.zip` đều được xuất bản lên [GitHub Releases](https://github.com/PhungVanCuong/silent-prism/releases/latest).

---

## 5. (Tùy Chọn) Ký `release.keystore` Cố Định Cho GitHub Actions

Mặc định khi chưa cài Secrets ký số, CI xuất bản `.apk` ký bằng Debug Keystore chuẩn cài trực tiếp trên mọi máy Android. Để dùng khóa ký Release cố định:

1. Tạo khóa (trên máy có JDK 17):
   ```bash
   keytool -genkey -v -keystore release.keystore -alias wipegemini -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Mã hóa Base64 (PowerShell):
   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("release.keystore")) | Set-Clipboard
   ```
3. Thêm 4 Secrets vào **GitHub Repo → Settings → Secrets and variables → Actions**:
   - `ANDROID_KEYSTORE_BASE64`
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_ALIAS`
   - `ANDROID_KEY_PASSWORD`
4. **Tuyệt đối không commit** `release.keystore` hoặc `keystore.properties` (đã chặn sẵn trong `.gitignore`).

---

## 6. Build Cục Bộ (Nếu Máy Đã Cài JDK 17 + Android SDK)

- Windows: chạy `build-apk.bat` ở thư mục gốc.
- macOS / Linux: chạy `./build-apk.sh`.

---

**Tác giả:** Phùng Văn Cường · `cuongphung1810@gmail.com` · Giấy phép [MIT](../LICENSE)
