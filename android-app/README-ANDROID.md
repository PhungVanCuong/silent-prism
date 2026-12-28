# Hướng Dẫn Build & Cài Đặt App Android (Wipe Gemini Free `.apk`)

Ứng dụng Android đóng gói **100% lõi Chrome Extension** (`apiKeyPool.js` Key×Model 0ms, `errorDiagnostics.js` 9 mã lỗi, `colorContrastEngine.js` 4 chế độ + Live Preview 8 ô, Turbo Manhwa gộp 4 lát, SSE Streaming hiện chữ tức thì `< 50ms`, **`▶ Dịch tiếp`**, **`📸 Quét màn hình`**, Audio Chị Google song ngữ `1.0x–3.0x` `T→P`/`P→T`/`Auto`, camera lia mượt 60fps, và Strict Opt-In sạch 100% khi lướt web thường).

---

## 1. Đẩy code lên GitHub để tự động build file `.APK`

Không cần cài Android Studio hay tự nén `.zip`:

1. **Trên Windows:** Nháy đúp chạy **`push-github.bat`** ở thư mục gốc dự án.
   *(Script tự đồng bộ `scripts/sync-to-android.mjs`, quét bảo mật chống lộ API Key `AIza`/`AQ.`, commit và `git push origin main`.)*
2. **Hoặc bằng dòng lệnh:**
   ```bash
   node scripts/sync-to-android.mjs
   git add .
   git commit -m "feat: build Wipe Gemini Android APK"
   git push origin main
   ```
3. Mở theo dõi tiến trình build tại:
   - **GitHub Actions:** https://github.com/PhungVanCuong/silent-prism/actions
   - *(Đợi khoảng 2–3 phút tới khi dấu tích xanh ✅ hoàn tất.)*

---

## 2. Tải thẳng file `.APK` về điện thoại Android (không cần giải nén)

1. Trên trình duyệt điện thoại Android, mở trang **GitHub Releases**:
   - https://github.com/PhungVanCuong/silent-prism/releases/latest
2. Ở bản **`latest`** trên cùng, bấm tải trực tiếp file **`wipe-gemini-android-latest.apk`** (hoặc `wipe-gemini-v<version>.apk`).
3. Mở file `.apk` vừa tải -> nếu Android hỏi quyền, chọn **Cho phép cài đặt ứng dụng không rõ nguồn gốc** -> bấm **Cài đặt**.
   - *(Hoặc tải dự phòng trong mục Artifacts của GitHub Actions.)*

---

## 3. Cách sử dụng nhanh trên điện thoại

1. **Thêm API Key miễn phí:**
   - Mở tab **Cài đặt → API Keys & Model** (hoặc bấm nút **`🔑 Thêm API Key miễn phí ngay`** ngay trên trang **Khám phá**).
   - Bấm link mở Google AI Studio để lấy Key miễn phí (nên tạo nhiều Key ở các Project khác nhau để nhân tốc độ song song).
   - Dán hàng loạt vào ô **Dán nhanh nhiều API Key cùng lúc** -> bấm **+ Thêm hàng loạt Key** -> bấm **Test tất cả Key cùng lúc**.
2. **Đọc & Dịch truyện bằng 1 tay:**
   - Tại tab **Khám phá**, chọn 1 trong **16 nền tảng** (`MANGA Plus`, `Shonen Jump+`, `MangaDex`, `WEBTOON`, `Qidian`, `Bato.to`, `ComicK`, `Rawkuma`, `Naver Webtoon`, `KakaoPage`, `Asura Scans`, `LuaComic`, `Pixiv Comic`, `Syosetu`, `69Shuba`, `NovelUpdates`) hoặc dán thẳng link truyện.
   - Bấm nút **Dịch truyện** nổi bật trên thanh công cụ trên (chưa bấm thì lướt web sạch 100%, không hiện popup dịch bôi đen chữ).
   - Khi đang dịch, chỉ hiện **1 viên thuốc nổi nhỏ gọn hít mép** (kéo thả tự do, tự hít mép trái/phải, hiển thị tiến độ `14/28` hoặc `⚠ 1`).
   - **Chạm 1 lần vào viên thuốc nổi** để mở **Bảng Trượt Đáy (Bottom Sheet)**:
     - **Hàng 1:** `Tắt/Bật Dịch`, `👁 Soi gốc`, `▶ Dịch tiếp`, `📸 Quét màn hình` (chụp WebView Native vượt khóa Canvas).
     - **Hàng 2:** Chuyển tức thì 4 chế độ `Auto | Wipe | Cổ điển | Gọn` (0 API call).
     - **Hàng 3:** Nghe **Audio Chị Google** (`▶/⏸`, `⏹`, `⏮/⏭`, chế độ `Việt / Gốc→Việt / Việt→Gốc / Gốc`, hướng đọc `T→P / P→T / Auto`, thanh trượt **`1.0x–3.0x`** + nút nhanh `1x`, `1.5x`, `2x`, `2.5x`, `3x`).
     - **Hàng 4:** `👤 Hồ sơ nhân vật (NV)`, `⚠ Xem X ảnh lỗi`, `🎨 Đổi màu nhanh`.
3. **Vượt chặn MangaDex / Bato:** Bấm thẻ **`Mở nhanh 1.1.1.1 WARP / Private DNS`** ở cuối tab Khám phá.
4. **Cập nhật phiên bản mới:** Vào **Cài đặt → Cache & Sao lưu → `🔄 Kiểm tra bản APK mới trên GitHub`**.

---

## 4. (Tùy chọn) Ký `release.keystore` để cập nhật đè không mất API Key / lịch sử đọc

Mặc định nếu bạn chưa thiết lập GitHub Secrets, workflow tự ký bằng Debug Keystore chuẩn để file `.apk` luôn cài đặt được ngay. Khi muốn dùng khóa ký cố định vĩnh viễn:

1. Tạo file `release.keystore` (trên máy có JDK):
   ```bash
   keytool -genkey -v -keystore release.keystore -alias wipegemini -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Mã hóa Base64 (PowerShell):
   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("release.keystore")) | Set-Clipboard
   ```
3. Thêm 4 Secrets vào **GitHub Repo → Settings → Secrets and variables → Actions**:
   - `ANDROID_KEYSTORE_BASE64`: chuỗi Base64 vừa copy
   - `ANDROID_KEYSTORE_PASSWORD`: mật khẩu keystore
   - `ANDROID_KEY_ALIAS`: `wipegemini`
   - `ANDROID_KEY_PASSWORD`: mật khẩu key alias
4. **Tuyệt đối không commit** `release.keystore` hoặc `keystore.properties` (đã được chặn sẵn trong `.gitignore`).

---

## 5. Build trực tiếp trên máy cục bộ (nếu đã cài Gradle + JDK 17 + Android SDK)

- Windows: chạy `build-apk.bat`
- macOS / Linux: chạy `./build-apk.sh`
- File đầu ra: `./dist-apk/wipe-gemini-latest.apk`
