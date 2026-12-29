# Lịch Sử Phiên Bản (Changelog)

Tất cả các thay đổi quan trọng của **Wipe Gemini Free** (Chrome Extension PC & Ứng dụng Android `.APK`) được ghi nhận tại đây theo chuẩn [Semantic Versioning](https://semver.org/).

---

## [2.1.0] — 2026-12-29

### Mới & Nâng cấp nổi bật
- **Hệ thống quản lý phiên bản tập trung (`version.json`):** Đồng bộ tự động số phiên bản (`version` & `versionCode`) và slug GitHub (`PhungVanCuong/silent-prism`) cho cả Chrome Extension (`manifest.json`, `package.json`, `constants.js`) và Android App (`build.gradle.kts`, `BuildConfig.GITHUB_REPO`).
- **Phát hành song song trên GitHub Releases:** Workflow CI tự động đóng gói sạch và phát hành đồng thời cả **Chrome Extension (`.zip`)** (`chrome-extension-latest.zip`, `chrome-extension-v2.1.0.zip`) lẫn **Android App (`.apk`)** (`android-app-latest.apk`, `android-app-v2.1.0.apk`) dưới tag SemVer thật (`v2.1.0`).
- **Tự động báo & tải cập nhật ngay trong App Android (`GitHubUpdateManager.kt`):**
  - Tự kiểm tra bản mới từ GitHub Releases ở nền khi mở app (tối đa 1 lần mỗi 6 giờ) + nút kiểm tra thủ công trong trang **Cài đặt**.
  - So sánh phiên bản SemVer chuẩn, hiển thị số phiên bản đang cài (`v2.1.0`), badge đỏ trên thanh điều hướng đáy và thẻ thông báo trên trang **Khám phá** khi có bản mới.
  - Hộp thoại cập nhật Material 3 hiển thị rõ `vHiệnTại → vMớiNhất`, ngày phát hành, dung lượng `.apk`, nội dung Changelog, nút **Bỏ qua bản này** và nút **Tải & Cài đặt ngay** qua `DownloadManager` + `FileProvider`.
  - Hiển thị lịch sử các bản phát hành gần đây ngay trong màn hình **Cài đặt**.
- **Bộ tài liệu & 7 sơ đồ hướng dẫn trực quan (`./docs/images/`):** Hoàn thiện `README.md` với 2 nút tải trực tiếp ở đầu trang, hướng dẫn cài đặt & sử dụng từ A–Z có hình minh họa sắc nét, `CHANGELOG.md`, `SECURITY.md` và `LICENSE`.

---

## [2.0.2] — 2026-12-29

### Nâng cấp cốt lõi (Universal Multi-AI v3 & Fumetto Android)
- **Hợp nhất `UniversalKeyPoolManager` (18 nền tảng AI + Key Proxy mua ngoài):** Xóa kho Gemini riêng cũ (tự động migrate Key cũ), hỗ trợ dán hàng loạt nhiều Key thuộc nhiều hãng AI chạy song song chung trong 1 Pool duy nhất, tự nhận diện tiền tố Key, kiểm tra hạn mức/số dư và bảng thống kê chi tiết theo từng hãng AI.
- **Sửa triệt để lỗi ký tự `\N`/`\n` & chuẩn hóa phát âm:** Thêm `textSanitizer.js` làm sạch mọi chuỗi thoát ký tự cho cả Canvas lẫn Audio; nâng cấp Audio Chị Google đọc chuẩn từ viết tắt (`EXP`, `Lv.`, `HP`, `MP`, `CEO`, `OK`…) và tự chuyển giọng cho tên riêng đa ngôn ngữ.
- **Chính xác hóa bóng thoại & tiết kiệm token:** Bổ sung `SmartBubbleInteriorSnap`, tự co giãn cỡ chữ theo tỷ lệ pixel gốc (`proportionalScale`), chế độ `Token-Saver` nén ảnh & prompt giảm tới 40–60% token tiêu thụ.
- **Chặn quảng cáo 6 nhóm chuẩn AdGuard (Extension + APK):** Tách 6 nhóm lọc độc lập (Cơ bản, Việt Nam, Quyền riêng tư & xóa tham số `utm_*`/`fbclid`/`gclid`, Phiền toái, Chặn Pop-under/Redirect, Bảo vệ vùng truyện), thêm **Element Picker**, **Whitelist** và **Nhật ký lọc**.
- **Giao diện Android 1 hàng chuẩn Fumetto & sửa tương phản mọi nút bấm:** Gộp thanh điều hướng Android gọn 1 hàng không che ô tìm kiếm Google, bổ sung `ui-contrast-reset.css` sửa triệt để lỗi chữ chìm trên nút/tab ở cả Light & Dark Mode.

---

## [2.0.0] — 2026-12-28

### Thay đổi lớn
- **Chuyên biệt 100% Dịch Truyện Tranh (Strict Opt-In Zero-Footprint):** Gỡ bỏ hoàn toàn tính năng dịch văn bản trang web thường / popup bôi đen chữ để lướt web sạch 100%.
- **Khử đè chữ 100% (`antiOverlapEngine.js`):** 1 ảnh = 1 Canvas duy nhất, Atomic Redraw 2 Pass, khử trùng IoU/Containment, giải va chạm hộp kề nhau và cắt khung `ctx.clip()`.
- **Hệ thống Phối Màu & Tương Phản Tự Động (`AdaptiveColorEngine`):** Đo 3 vùng pixel thật, tự chọn chữ đen `#111111` trên nền sáng và chữ vàng `#FFE600` viền đen trên nền tối, nhận diện bóng viền gai đen ruột trắng, 4 chế độ `Auto / Wipe / Cổ điển / Gọn` đổi tức thì `0 API call`.
- **Ma trận `API Key × Model` & Chẩn đoán 9 mã lỗi (`errorDiagnostics.js`):** Xoay Key & đổi Model `0ms`, phát hiện Key dùng chung Project, dừng ngay khi cạn hạn mức ngày thay vì treo chờ vô tận.
- **Audio Chị Google Song Ngữ `1.0x–3.0x` + Camera Lia Mượt 60fps:** Chọn hướng đọc `T→P` / `P→T` / `Auto`, pre-fetch câu kế tiếp `0ms`, `preservesPitch = true`.
- **Đóng gói App Android (`.APK`) đầu tiên:** Cầu nối Kotlin Native (`OkHttp` SSE Streaming, `AndroidBridge`, `PixelCopy` Quét màn hình, `WebViewAssetLoader`), tái sử dụng 100% lõi Extension từ 1 nguồn mã duy nhất (`scripts/sync-to-android.mjs`).

---

## [1.0.0] — 2026-12-27

### Phát hành đầu tiên
- Khởi tạo Chrome Extension Manifest V3 sử dụng Google Gemini Vision BYOK miễn phí.
- Hỗ trợ dịch ảnh truyện tranh với bộ nhớ đệm IndexedDB, hồ sơ nhân vật và thanh công cụ nổi Shadow DOM.
