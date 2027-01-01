<div align="center">

![Wipe AI Free — Chrome Extension & Android APK](./docs/images/banner-hero.svg)

# Wipe AI Free — Dịch Truyện Tranh Đa AI Siêu Tốc (PC Extension + Android APK)

**100% Miễn phí (BYOK) • Không cần tài khoản • 18 nền tảng AI (62 Model) chạy song song • Zero-FOUC Tối dịu / Sáng êm • Khử đè chữ 100% • Chặn QC AdGuard • Audio Chị Google 1x–3x**

[![Phiên bản mới nhất](https://img.shields.io/github/v/release/PhungVanCuong/silent-prism?label=Phi%C3%AAn%20b%E1%BA%A3n&color=10b981&style=for-the-badge)](https://github.com/PhungVanCuong/silent-prism/releases/latest)
[![Lượt tải](https://img.shields.io/github/downloads/PhungVanCuong/silent-prism/total?label=L%C6%B0%E1%BB%A3t%20t%E1%BA%A3i&color=3b82f6&style=for-the-badge)](https://github.com/PhungVanCuong/silent-prism/releases)
[![CI Build](https://img.shields.io/github/actions/workflow/status/PhungVanCuong/silent-prism/build-apk.yml?label=CI%20Build&style=for-the-badge)](https://github.com/PhungVanCuong/silent-prism/actions/workflows/build-apk.yml)
[![Nền tảng](https://img.shields.io/badge/N%E1%BB%81n%20t%E1%BA%A3ng-Chrome%20MV3%20%7C%20Android%207.0%2B%20(API%2024%2B)-facc15?style=for-the-badge)](#tải-xuống-ngay-1-chạm)
[![Giấy phép MIT](https://img.shields.io/badge/Gi%E1%BA%A5y%20ph%C3%A9p-MIT-8b5cf6?style=for-the-badge)](./LICENSE)

</div>

---

## Tải Xuống Ngay (1 Chạm)

> Hai đường dẫn bên dưới **luôn trỏ thẳng tới bản phát hành mới nhất** được tự động build & kiểm thử trên GitHub Actions — không cần giải nén nhầm mã nguồn, không cần cài Android Studio.

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>💻 Chrome Extension (PC — Chrome / Edge / Brave / Cốc Cốc)</h3>
      <p>
        <a href="https://github.com/PhungVanCuong/silent-prism/releases/latest/download/chrome-extension-latest.zip">
          <img src="https://img.shields.io/badge/%E2%AC%87%EF%B8%8F_T%E1%BA%A2I_CHROME_EXTENSION_(.ZIP)-10b981?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Tải Chrome Extension ZIP" />
        </a>
      </p>
      <ul>
        <li><strong>File tải trực tiếp:</strong> <a href="https://github.com/PhungVanCuong/silent-prism/releases/latest/download/chrome-extension-latest.zip"><code>chrome-extension-latest.zip</code></a></li>
        <li><strong>Tương thích:</strong> Chrome, Microsoft Edge, Brave, Cốc Cốc (Manifest V3).</li>
        <li><strong>Cài trong 30 giây:</strong> Giải nén file <code>.zip</code> → Mở <code>chrome://extensions</code> → Bật <strong>Developer mode</strong> → Chọn <strong>Load unpacked</strong> trỏ vào thư mục vừa giải nén.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>📱 Ứng Dụng Android (<code>.APK</code> — Cài Trực Tiếp)</h3>
      <p>
        <a href="https://github.com/PhungVanCuong/silent-prism/releases/latest/download/android-app-latest.apk">
          <img src="https://img.shields.io/badge/%E2%AC%87%EF%B8%8F_T%E1%BA%A2I_%E1%BB%A8NG_D%E1%BB%A4NG_ANDROID_(.APK)-f59e0b?style=for-the-badge&logo=android&logoColor=black" alt="Tải Android APK" />
        </a>
      </p>
      <ul>
        <li><strong>File tải trực tiếp:</strong> <a href="https://github.com/PhungVanCuong/silent-prism/releases/latest/download/android-app-latest.apk"><code>android-app-latest.apk</code></a></li>
        <li><strong>Yêu cầu:</strong> Android 7.0+ (cài trực tiếp, không cần giải nén <code>.zip</code>, không cần tài khoản).</li>
        <li><strong>Tự động cập nhật:</strong> App tích hợp sẵn bộ kiểm tra phiên bản từ GitHub Releases — khi có bản mới chỉ cần chạm 1 lần để tải & cài đè ngay trong app.</li>
      </ul>
    </td>
  </tr>
</table>

> **Trang phát hành đầy đủ (kèm bản gắn số phiên bản & Changelog):** [GitHub Releases — PhungVanCuong/silent-prism](https://github.com/PhungVanCuong/silent-prism/releases/latest) · **Lịch sử cập nhật:** [CHANGELOG.md](./CHANGELOG.md)

---

## Bảng Thông Số Kỹ Thuật Tổng Quan (Kiểm Kê 100% Từ Mã Nguồn)

| Hạng mục | Thông số thực tế (`v2.6.0`) |
| :--- | :--- |
| **Phiên bản đồng bộ** | `v2.6.0` (`versionCode: 260`) — quản lý tập trung tại [`version.json`](./version.json) |
| **Chrome Extension PC** | Thư mục [`./wipe-AI-free-extension`](./wipe-AI-free-extension) · Manifest V3 · 7 quyền (`storage`, `activeTab`, `scripting`, `contextMenus`, `unlimitedStorage`, `declarativeNetRequest`, `declarativeNetRequestWithHostAccess`) · Strict Opt-In Zero-Footprint |
| **Ứng dụng Android APK** | Thư mục [`./android-app`](./android-app) · `com.wipegemini.reader` · Kotlin + Material 3 + Dual OkHttp (`aiClient 24/8` + `imageClient 8/4`) + 120ms Coalesced SSE + Zero-Heavy-IPC `__NATIVE_IMG_REF__` (`<= 1500px` Bitmap Guard) + Hardware WebView · `minSdk 24` (Android 7.0+) / `targetSdk 35` / `compileSdk 35` · 3 quyền (`INTERNET`, `ACCESS_NETWORK_STATE`, `REQUEST_INSTALL_PACKAGES`) |
| **Kho Đa Nền Tảng AI** | **18 nền tảng AI** (`4` Miễn phí hoàn toàn · `8` Freemium/Mix · `6` Trả phí/Proxy) · **62 Model tuyển chọn sẵn** (đều gắn `⭐ Đề xuất`) · **5 Smart 1-Click AI Presets** · Hỗ trợ **112 ngôn ngữ đích** (+ Auto-detect) |
| **Nguồn Truyện & Chặn QC** | **16 nền tảng truyện & tiểu thuyết** · **6 nhóm bộ lọc AdGuard** (`6` DNR rulesets: `121` rule gộp + `39` Base / `36` VN / `22` Privacy / `15` Pop-under / `10` Annoyances · `126` domain `O(1)` Trie + **O(1) Image Fast-Path**) + Element Picker & Whitelist |
| **Hiệu Năng & Chống Đơ** | **Inline Blob `OffscreenCanvas` Web Worker (Main Thread > 83% Idle)** · **WeakMap Pixel Cache + `< 11 KB` Pure JSON IPC** · **Hard Canvas Clamp `2048×4096px` + `3072px` Webtoon Tiling** · **1-Image/Frame Time-Sliced rAF (Ping `~1.07ms`, Max Long Task `83ms`, Peak V8 Heap `5.16 MB`)** · **45× O(1) Prefix-Sum Typesetter** · **Hard GPU VRAM Cap (`<= 4` Mobile / `<= 6` PC)** · **Zero-FOUC Theme Boot (`theme-boot.js` 0ms)** |
| **Kiểm Thử & Bảo Mật** | **10 bộ kiểm thử tự động (98 test cases + Real Google Chrome CDP 20s Continuous-Scroll Benchmark PASS 100%)** · Quét lộ Key 0 lỗ hổng · Local-First BYOK (0 server trung gian) |

---

## Mục Lục

1. [Tổng Quan & Triết Lý Thiết Kế](#1-tổng-quan--triết-lý-thiết-kế)
2. [Hệ Sinh Thái Tính Năng Cốt Lõi](#2-hệ-sinh-thái-tính-năng-cốt-lõi)
3. [Bảng 18 Nền Tảng AI Hỗ Trợ (Free / Trả Phí / Proxy)](#3-bảng-18-nền-tảng-ai-hỗ-trợ-free--trả-phí--proxy)
4. [Hướng Dẫn Cài Đặt & Sử Dụng Chi Tiết Từ A–Z](#4-hướng-dẫn-cài-đặt--sử-dụng-chi-tiết-từ-az)
5. [Phím Tắt PC & Cử Chỉ Một Tay Android](#5-phím-tắt-pc--cử-chỉ-một-tay-android)
6. [Câu Hỏi Thường Gặp & Xử Lý Lỗi Nhanh](#6-câu-hỏi-thường-gặp--xử-lý-lỗi-nhanh)
7. [Kiến Trúc Dự Án, Kiểm Thử & Tự Động Phát Hành](#7-kiến-trúc-dự-án-kiểm-thử--tự-động-phát-hành)
8. [Giấy Phép, Bảo Mật & Tác Giả](#8-giấy-phép-bảo-mật--tác-giả)

---

## 1. Tổng Quan & Triết Lý Thiết Kế

**Wipe AI Free** là bộ công cụ chuyên biệt **100% cho đọc & dịch truyện tranh** (Manga Nhật, Manhwa Hàn, Manhua Trung, Webtoon cuộn dọc, Comic Âu Mỹ) trên cả **PC (Chrome Extension MV3)** và **điện thoại Android (`.APK`)** từ cùng một lõi mã nguồn duy nhất (`./wipe-AI-free-extension`, Single Source of Truth).

- **100% Miễn phí · BYOK (Bring Your Own Key):** Không thu phí, không nạp xu, không paywall, không bắt đăng nhập tài khoản.
- **Lưu trữ cục bộ & Riêng tư tuyệt đối:** Toàn bộ API Key, lịch sử đọc, tủ truyện và hồ sơ nhân vật nằm hoàn toàn trên thiết bị của bạn — không đi qua máy chủ trung gian. Xem chi tiết tại [SECURITY.md](./SECURITY.md).
- **Strict Opt-In Zero-Footprint trên trình duyệt PC:** Dự án **chuyên 100% dịch truyện tranh** (đã loại bỏ hoàn toàn chế độ dịch văn bản bôi đen/web thường). Khi bạn lướt Facebook, Google, YouTube hay đọc báo mà chưa chủ động bấm **Dịch Ảnh Truyện**, Extension không chèn bất kỳ icon nổi, popup hay trình lắng nghe chuột nào lên trang web.

<div align="center">

![So sánh Trước và Sau khi dịch truyện với Wipe Gemini Free](./docs/images/demo-before-after.svg)

</div>

---

## 2. Hệ Sinh Thái Tính Năng Cốt Lõi

### 2.1. Động Cơ Dịch Truyện Tranh 60–120FPS (Zero-Lag) & Khử Đè Chữ 100%
- **Kiến trúc Zero-Lag 60–120FPS (`performanceEngine.js` + `imageProcessor.worker.js`):**
  - Đẩy nén ảnh JPEG, cắt lát Webtoon & lấy mẫu màu 3 vùng sang **Web Worker (`OffscreenCanvas` + `ImageBitmap` 0-copy)** kèm fallback chia lát `<= 4ms`.
  - **Ảo hóa Canvas (`CanvasVirtualizer`, phạm vi `±3` màn hình):** Thu hồi VRAM (`canvas.width = 0; canvas.height = 0`) cho ảnh cuộn xa khi cày chap dài 100–200 ảnh, giữ JSON `items[]` nhẹ vài KB để vẽ lại tức thì `< 6ms` khi cuộn ngược lên (`0 API call`).
  - **100% `{ passive: true }` + `RenderFrameScheduler`:** Tách pha `measure → mutate`, debounce `MutationObserver` (`250ms`) & `ResizeObserver` (`150ms`), hoãn việc phụ `120ms` khi đang cuộn nhanh.
- **Hàng đợi 2 làn không độ trễ (`DualLaneZeroDelayScheduler`):** Nhảy cuộn xuống bất kỳ vị trí nào (ví dụ ảnh `#40`) lập tức đẩy `#40–#42` lên **Làn 0 khẩn cấp**, đồng thời **Làn 1** tiếp tục cuốn chiếu trọn chương `0 → N-1` (tự kích nạp ảnh Lazy-Load) mà **không bỏ sót dù 1 ảnh**.
- **Hiển thị tức thì từng bóng thoại (`< 50ms` SSE Streaming):** Luồng NDJSON đọc xong câu nào là xóa chữ gốc và vẽ chữ dịch ngay vào đúng bóng thoại đó, không chờ dịch xong cả trang.
- **Turbo Manhwa & Cắt Lát Chống Sót Thoại:** Tự động cắt lát ảnh Webtoon/Manhwa cao (`> 1500px`) theo lát `1300px` với vùng gối `200px` (chống đứt chữ ở mép cắt) và gộp thông minh tới 4 lát/request giúp giảm mạnh số lần gọi API.
- **Khử đè chữ 100% (`antiOverlapEngine.js`):**
  - Quy tắc cứng **1 ảnh = duy nhất 1 Canvas** gắn trực tiếp vào container của ảnh (khóa cứng 1:1 không trôi/lệch khi cuộn 60–120fps, tính chuẩn vùng ảnh thực khi trang dùng `object-fit: contain`).
  - **Atomic Redraw 2 Pass:** Khử trùng hộp trùng lặp theo `IoU >= 0.30` hoặc `containment >= 0.45`, tự cắt ranh giới chống tràn hộp kề nhau (`resolveBoxCollisions`), Pass 1 vẽ nền tẩy → Pass 2 vẽ chữ có `ctx.clip()` tuyệt đối trong khung.
- **Căn chính xác tâm bóng thoại & khóa nguyên từ tiếng Việt:**
  - `SmartBubbleInteriorSnap` bám sát lòng bóng thoại tròn/oval và tự giữ viền đen/gai nhọn của bóng thoại gốc.
  - Tự cân tỷ lệ cỡ chữ theo kích thước pixel chữ gốc (`proportionalScale`), khóa nguyên từ tiếng Việt (tuyệt đối không bẻ gãy giữa từ như `kh / ô / ng`), và làm sạch triệt để chuỗi ký tự lỗi `\N`, `\n`, HTML entities (`textSanitizer.js`).
  - **Không vẽ hộp nền mờ che tranh cho SFX:** Chữ hiệu ứng âm thanh nổi trực tiếp trên tranh chỉ vẽ chữ sắc nét kèm viền tương phản cao, bảo toàn 100% nét vẽ nhân vật.
- **Chế độ Tiết Kiệm Token (`Token-Saver`):** Tối ưu nén độ phân giải và prompt giúp giảm tới **40–60% token**, đồng thời vẫn khóa ngữ cảnh và xưng hô nhân vật (`NV`) xuyên suốt bộ truyện.
- **Công cụ chủ động ngay trên thanh nổi:**
  - Nút **`▶ Dịch tiếp`**: Quét lại trang, dịch tiếp phần còn thiếu hoặc dịch lại ngay các ảnh báo lỗi.
  - Nút **`📸 Quét màn hình`**: Chụp trực tiếp khung hiển thị hiện tại (`captureVisibleTab` trên PC / `PixelCopy` Native trên Android) để dịch cả các trang khóa Canvas hoặc bảo vệ DRM hiển thị.
  - **Khung vàng định vị (`#FACC15`)**: Báo nổi ô thoại đang dịch hoặc đang đọc Audio.

### 2.2. Hệ Thống Phối Màu & Tương Phản Tự Động (`AdaptiveColorEngine`)
- Tự phân tích **3 vùng pixel thực** của mỗi bóng thoại (`innerCore`, `outerRing`, `gradientStrips`):
  - **Bóng thoại nền sáng / trắng:** Chữ đen sắc nét `#111111` (không bao giờ lẫn màu nền).
  - **Bóng thoại nền đen / tối:** Tự chuyển chữ vàng nổi bật `#FFE600` kèm viền đen `#09090B` (vẽ `Stroke-Behind-Fill` giúp dấu tiếng Việt không bao giờ bị bết dính).
  - **Bóng viền gai đen ruột trắng & khung hệ thống RPG:** Giữ nguyên viền gai, xóa sạch lòng trắng hoặc phủ gọn đúng tông nền hộp.
- **4 chế độ hiển thị chuyển tức thì `0 API call`:** `Auto` · `Wipe` · `Cổ điển` · `Gọn` — kèm **Live Preview 8 mẫu bóng thoại** ngay trong trang Cài đặt.

### 2.3. Tab "Nền Tảng AI" Siêu Gọn • Khung Dán Đa Key Có Đề Xuất Sẵn • Check Tất Cả Key 1 Chạm
- **Khung Dán Đa API Key Auto-Populate (`keyBatchChecker.js`):**
  - Chọn `✨ Tự nhận diện tự động theo tiền tố Key` hoặc 1 trong **18 hãng AI** (`4` Free, `8` Mix, `6` Paid) → tự động điền sẵn **`Model AI đề xuất`** (kèm 2–3 chip chọn nhanh, nút `↻ Tải model` từ API) và **`Base URL đề xuất`** (kèm 3 mẫu 1 chạm `Ollama Local` / `LM Studio` / `OneAPI Proxy` khi chọn Custom/Local), cùng 2 link `🔑 Lấy Key ↗` & `📊 Hạn mức ↗`.
  - Ô dán nhiều dòng `<textarea rows="3..6">` tự lọc trùng & đếm trực tiếp số Key; khung **Kết quả kiểm tra nhanh** mặc định ẩn hoàn toàn cho đến khi bạn bấm `🔍 Kiểm tra nhanh`.
- **Danh Sách Toàn Bộ Key Đã Lưu Trực Tiếp + `⚡ Check tất cả Key` (`concurrency = 3`):**
  - Hiển thị trực tiếp toàn bộ Key đã dán ngay dưới Khung Thêm Key với huy hiệu màu riêng từng hãng AI, nhãn `FREE/MIX/PAID`, chip lọc nhanh (`Tất cả`, `🟢 Hoạt động`, `🔴 Lỗi/Hết hạn`, từng hãng), nút `👁 Hiện/Ẩn mã Key`, copy `📋`, sửa nhanh `✎` và xóa `🗑` có xác nhận.
  - Bấm **`⚡ Check tất cả Key`** kiểm tra song song tối đa 3 luồng kèm thanh tiến độ mượt, nút **`⏹ Dừng`**, thanh tổng kết (`✅ X sống • Y cooldown • Z lỗi`) và nút 1 chạm **`⏸ Tắt hết Key lỗi`** / **`🗑 Xóa Key chết`**.
- **Chuyển Chế Độ `⚡ Auto` ↔ `🎯 Thủ công` + 5 Đề Xuất 1 Chạm + Nút `📂 Hiện/Ẩn tất cả mục`:**
  - Chọn nhanh 1 chạm: `⭐ Free Siêu Tốc`, `🪙 Siêu Tiết Kiệm Token`, `⚔ Cổ Trang/Manhua`, `💎 Chất Lượng Cao`, `🏠 Local/Proxy` (bảo toàn 100% API Key); chạm thẻ hãng mở **Modal Chi Tiết căn giữa màn hình (PC) / Bottom Sheet (Android)**.
  - Nút **`📂 Hiện tất cả mục` / `📁 Ẩn tất cả mục`** đồng bộ lưu trạng thái bền vững + nút đổi nhanh **`🌙 Tối dịu` / `☀️ Sáng êm`** (Zero-FOUC `0ms`, đồng bộ 2 chiều PC ↔ Android).
- **Chẩn đoán lỗi chuẩn 9 mã (`errorDiagnostics.js`):** Phân biệt rõ `QUOTA_DAILY_EXHAUSTED` (hết lượt ngày — dừng báo ngay, không treo chờ vô ích), `TOKEN_LIMIT_EXCEEDED`, `RATE_LIMIT_RPM`, `AUTH_KEY_INVALID`, `BAD_REQUEST_400` (tự động thử lại bằng Minimal Safe Payload), `SAFETY_BLOCKED`, `REQUEST_SEND_FAILED`.
- **Phát hiện Shared-Project Keys:** Cảnh báo sớm khi nhiều Gemini Key cùng tạo trong 1 Google Cloud Project bị dùng chung hạn mức.
- **Thống kê & Kiểm tra hạn mức trực tiếp:** Đếm ảnh đã dịch, token đầu vào/ra, chi phí ước tính theo từng hãng AI + kiểm tra trực tiếp số dư trên OpenRouter, DeepSeek, Proxy OneAPI/NewAPI.

### 2.4. Audio "Chị Google" Song Ngữ Đa Ngôn Ngữ (`1.0x – 3.0x`) & Camera Lia Mượt 60fps
- **Giọng Chị Google thật (`translate_tts`) + Fallback thông minh:** Pre-fetch trước 2–3 bóng thoại kế tiếp giúp chuyển câu `0ms`, bật `preservesPitch = true` giữ giọng trong trẻo kể cả khi tăng tốc `2x–3x`; tự động chuyển sang giọng trình duyệt / Android TTS khi mất mạng.
- **4 chế độ đọc:** `Tiếng Việt` · `Song ngữ: Gốc → Việt` · `Song ngữ: Việt → Gốc` · `Chỉ ngôn ngữ gốc`.
- **Chọn hướng đọc chuẩn thể loại:** `Auto` · `T→P` (Manhwa/Comic) · `P→T` (Manga Nhật).
- **Phát âm chuẩn từ viết tắt & tên riêng đa ngôn ngữ:** Tự chuẩn hóa `EXP`, `Lv.`, `HP`, `MP`, `CEO`, `OK`… và tự tách phân đoạn giọng khi câu pha trộn tên riêng tiếng Anh/Nhật/Hàn/Trung.
- **Camera Lia Mượt 60fps (`SmoothCameraController`):** Tự cuộn êm (`EaseInOutCubic`) theo từng ô đang đọc và tự dừng ngay khi bạn chạm tay cuộn màn hình.

### 2.5. Chặn Quảng Cáo `O(1)` Siêu Nhẹ 6 Nhóm Chuẩn AdGuard (Extension PC + Android APK)
- **Tra cứu `O(1)` Reversed-Domain Trie (`< 0.05ms/URL`):** Biên dịch sẵn trên RAM cho cả Extension (`FastDomainTrie` + MV3 `declarativeNetRequest`) lẫn Android (`ReversedDomainTrie`), chặn quảng cáo, banner cá cược, tracker, crypto-miner và `intent://` nhảy app rác **trước khi tốn 1 byte mạng**; Cosmetic Hiding 1 thẻ `<style>` tĩnh ở `document_start`.
- **6 bộ lọc bật/tắt độc lập:**
  1. `Quảng cáo cơ bản (Base)` — mạng quảng cáo banner, script quảng cáo toàn cầu.
  2. `Bộ lọc Việt Nam` — quảng cáo, banner, nhà cái trên các trang đọc truyện Việt.
  3. `Quyền riêng tư & Theo dõi` — chặn tracker + **tự động cắt sạch tham số theo dõi trên URL** (`utm_*`, `fbclid`, `gclid`, `ttclid`…).
  4. `Phiền toái (Annoyances)` — ẩn popup cookie, bong bóng chat, hộp đăng ký nhận tin.
  5. `Chặn Pop-under & Chuyển hướng ép buộc` — chặn mở tab quảng cáo ngầm (`window.open`) và tự nhảy trang rác khi chạm màn hình đọc truyện.
  6. `Bảo vệ vùng truyện (Safe Allowlist)` — bảo vệ tuyệt đối ảnh chương truyện, CDN ảnh truyện (`mangaplus`, `mangadex`, `webtoons`…) không bị chặn nhầm.
- **Công cụ nâng cao:** **Element Picker** (chọn trực tiếp khối quảng cáo trên trang để ẩn vĩnh viễn), **Whitelist theo từng website**, bộ đếm thời gian thực `🛡` và **Nhật ký lọc (Filtering Log)**.

### 2.6. Kiến Trúc 4 Tab Chuẩn Fumetto (PC + Android), Pro Extras & Tự Động Cập Nhật GitHub
- **Tách bạch 4 Tab chuẩn Fumetto (0 trùng lặp cấu hình AI):**
  1. **🏠 Trang chủ (Khám phá):** Omnibox tìm kiếm/URL, Carousel *Đọc tiếp gần đây*, bộ lọc thể loại (`Manga / Manhwa / Manhua / Webtoon / Tiểu thuyết / Raw`), 16 nguồn nổi bật, lối tắt tự ghim & `1.1.1.1 WARP / DNS`.
  2. **📚 Tủ sách (Bookshelf):** **Lưu trữ** tự gom theo bộ truyện (gắn nhãn `Đang đọc / Yêu thích / Đọc sau / Đã xong`, lọc **Offline Snapshot**, sắp xếp A–Z/Mới nhất) và **Lịch sử** phân nhóm `Hôm nay / Hôm qua / 7 ngày qua / Cũ hơn`.
  3. **🤖 Nền tảng AI (AI Hub):** Tập trung 100% cấu hình Đa API Key (`Auto` / `Manual`), 18 hãng AI, System Prompt, Tiết kiệm Token, Từ điển & Hồ sơ NV.
  4. **⚙ Hồ sơ & Cài đặt (11 mục chuẩn Fumetto):** `1. Bộ dịch` · `2. Kiểu chữ` · `3. Ngôn ngữ & Giọng đọc` · `4. Trang web luôn dịch` · `5. Chặn quảng cáo` · `6. Trang không chặn` · `7. Cách dùng` · `8. Dung lượng & Đồng bộ 1 tệp Sync JSON (PC ↔ Android)` · `9. Quyền riêng tư` · `10. Thống kê tổng quát mọi thứ` · `11. Giới thiệu + GitHub Auto-Update + Bảng đo FPS/Latency`.
- **Thanh Toolbar Android 1 hàng cố định tách lớp tuyệt đối với `WebView` tăng tốc phần cứng (`LAYER_TYPE_HARDWARE`):** Không bao giờ che ô tìm kiếm Google; hỗ trợ Toàn màn hình (`⛶`), Khóa xoay, Lọc đêm, **cuộn 75% trang bằng phím âm lượng**, **thanh kéo tiến độ nhảy nhanh ảnh `#N`**, và **Lưu chap đọc Offline**.
- **Hệ thống tự động báo cập nhật phiên bản (`GitHubUpdateManager.kt`):**
  - Tự kiểm tra phiên bản mới từ GitHub Releases khi khởi động (giãn nhịp 6 giờ/lần) và kiểm tra thủ công bất cứ lúc nào trong **Hồ sơ → 11. Giới thiệu**.
  - Hiển thị số phiên bản đang cài (`v2.4.0`), badge đỏ trên thanh điều hướng và thẻ `🚀 Có bản mới` trên **Trang chủ**.
  - Hộp thoại Material 3 hiển thị rõ `vHiệnTại → vMớiNhất`, dung lượng file `.apk`, nội dung Changelog, nút **Bỏ qua bản này** và nút **Tải & Cài đặt ngay** qua `DownloadManager` + `FileProvider`.

---

## 3. Bảng 18 Nền Tảng AI Hỗ Trợ (Free / Trả Phí / Proxy)

> Mọi Key từ danh sách bên dưới đều có thể dán chung vào **Universal Key Pool** để chạy song song và tự chuyển dự phòng `0ms`.

| # | Nền tảng AI | Phân loại | Khả năng dịch ảnh | Model mặc định | Lấy API Key | Xem hạn mức / Chi phí |
| :-: | :--- | :--- | :--- | :--- | :---: | :---: |
| 1 | **Google Gemini** | 🆓 Miễn phí (có gói trả phí) | Vision trực tiếp | `gemini-3.5-flash-lite` | [Lấy Key ↗](https://aistudio.google.com/app/api-keys) | [Usage ↗](https://aistudio.google.com/usage) |
| 2 | **Groq** | 🆓 Miễn phí (giới hạn phút/ngày) | Vision trực tiếp | `meta-llama/llama-4-scout-17b-16e-instruct` | [Lấy Key ↗](https://console.groq.com/keys) | [Usage ↗](https://console.groq.com/dashboard/usage) |
| 3 | **GitHub Models** | 🆓 Miễn phí (PAT GitHub) | Vision trực tiếp | `gpt-4o-mini` | [Lấy Token ↗](https://github.com/settings/tokens) | [Models ↗](https://github.com/marketplace/models) |
| 4 | **Ollama / LM Studio** | 🆓 Miễn phí 100% (Offline) | Vision trực tiếp (Local) | `qwen2.5vl:7b` | [Cài Ollama ↗](https://ollama.com/) | [Thư viện ↗](https://ollama.com/library) |
| 5 | **OpenRouter** | 🆓 Model `:free` / 💳 Trả phí | Vision trực tiếp + Check số dư | `qwen/qwen2.5-vl-72b-instruct:free` | [Lấy Key ↗](https://openrouter.ai/keys) | [Activity ↗](https://openrouter.ai/activity) |
| 6 | **Zhipu GLM (BigModel)** | 🆓 `glm-4v-flash` / 💳 Trả phí | Vision trực tiếp (mạnh Hoa/Nhật/Hàn) | `glm-4v-flash` | [Lấy Key ↗](https://open.bigmodel.cn/usercenter/apikeys) | [Finance ↗](https://open.bigmodel.cn/finance/overview) |
| 7 | **SiliconFlow** | 🆓 Credit thử / 💳 Trả phí | Vision trực tiếp | `Qwen/Qwen2.5-VL-72B-Instruct` | [Lấy Key ↗](https://cloud.siliconflow.cn/account/ak) | [Billing ↗](https://cloud.siliconflow.cn/expensebill) |
| 8 | **Mistral AI** | 🆓 Gói Experiment / 💳 Trả phí | Vision trực tiếp | `pixtral-12b-2409` | [Lấy Key ↗](https://console.mistral.ai/api-keys) | [Usage ↗](https://console.mistral.ai/usage) |
| 9 | **Qwen (Alibaba)** | 🆓 Free Quota mới / 💳 Trả phí | Vision trực tiếp (mạnh Manhua) | `qwen2.5-vl-72b-instruct` | [Lấy Key ↗](https://modelstudio.console.alibabacloud.com/?tab=playground#/api-key) | [Usage ↗](https://modelstudio.console.alibabacloud.com/?tab=dashboard#/usage) |
| 10 | **Together AI** | 🆓 Model Free / 💳 Trả phí | Vision trực tiếp | `meta-llama/Llama-Vision-Free` | [Lấy Key ↗](https://api.together.xyz/settings/api-keys) | [Billing ↗](https://api.together.xyz/settings/billing) |
| 11 | **Cohere (Aya Vision)** | 🆓 Trial Free / 💳 Trả phí | Vision trực tiếp | `c4ai-aya-vision-8b` | [Lấy Key ↗](https://dashboard.cohere.com/api-keys) | [Billing ↗](https://dashboard.cohere.com/billing) |
| 12 | **ChatGPT (OpenAI)** | 💳 Trả phí | Vision trực tiếp | `gpt-4.1-mini` | [Lấy Key ↗](https://platform.openai.com/api-keys) | [Usage ↗](https://platform.openai.com/usage) |
| 13 | **Claude (Anthropic)** | 💳 Trả phí | Vision trực tiếp | `claude-3-5-haiku-latest` | [Lấy Key ↗](https://console.anthropic.com/settings/keys) | [Usage ↗](https://console.anthropic.com/settings/usage) |
| 14 | **DeepSeek** | 💳 Trả phí (giá rẻ) | Dịch 2 bước (OCR → DeepSeek) + Check số dư | `deepseek-chat` | [Lấy Key ↗](https://platform.deepseek.com/api_keys) | [Usage ↗](https://platform.deepseek.com/usage) |
| 15 | **Grok (xAI)** | 💳 Trả phí | Vision trực tiếp | `grok-2-vision-latest` | [Lấy Key ↗](https://console.x.ai/) | [Usage ↗](https://console.x.ai/team/default/billing/usage) |
| 16 | **Perplexity** | 💳 Trả phí | Dịch 2 bước (OCR → Sonar) | `sonar` | [Lấy Key ↗](https://www.perplexity.ai/settings/api) | [API ↗](https://www.perplexity.ai/settings/api) |
| 17 | **Fireworks AI** | 💳 Trả phí | Vision trực tiếp | `qwen2p5-vl-32b-instruct` | [Lấy Key ↗](https://fireworks.ai/account/api-keys) | [Billing ↗](https://fireworks.ai/account/billing) |
| 18 | **Custom / Key Proxy** | ⚙ Key mua ngoài (OneAPI/NewAPI) | Vision trực tiếp + Check số dư Proxy | Tùy chọn | Tùy nhà cung cấp | Kiểm tra ngay trong App |

---

## 4. Hướng Dẫn Cài Đặt & Sử Dụng Chi Tiết Từ A–Z

### 4.1. Cài Đặt Chrome Extension Trên Máy Tính (PC)

<div align="center">

![Hướng dẫn cài đặt Chrome Extension trên PC](./docs/images/guide-extension-install.svg)

</div>

1. Tải gói mới nhất: [`chrome-extension-latest.zip`](https://github.com/PhungVanCuong/silent-prism/releases/latest/download/chrome-extension-latest.zip) và giải nén ra một thư mục cố định (hoặc dùng thẳng thư mục `./wipe-AI-free-extension` nếu clone repo).
2. Trên Chrome / Edge / Brave / Cốc Cốc, truy cập `chrome://extensions` (hoặc `edge://extensions`).
3. Bật công tắc **Developer mode (Chế độ cho nhà phát triển)** ở góc trên bên phải.
4. Bấm **Load unpacked (Tải tiện ích đã giải nén)** và chọn thư mục `wipe-AI-free-extension` (hoặc thư mục vừa giải nén chứa `manifest.json`).
5. Bấm biểu tượng mảnh ghép trên thanh trình duyệt → **Ghim (Pin)** **Wipe AI Free** để bật dịch truyện nhanh chỉ với 1 click.

> **Khi cập nhật bản Extension mới:** Tải lại `chrome-extension-latest.zip`, giải nén đè vào đúng thư mục cũ rồi bấm nút **Reload (↻)** trong `chrome://extensions` — toàn bộ API Key và cấu hình vẫn được giữ nguyên.

---

### 4.2. Cài Đặt & Tự Động Cập Nhật App Android (`.APK`)

<div align="center">

![Hướng dẫn cài đặt file APK trên điện thoại Android](./docs/images/guide-android-install.svg)

</div>

1. Trên điện thoại Android, chạm nút tải trực tiếp: [`android-app-latest.apk`](https://github.com/PhungVanCuong/silent-prism/releases/latest/download/android-app-latest.apk).
2. Mở file `.apk` vừa tải trong thanh thông báo hoặc mục **Tệp đã tải xuống**.
3. Nếu Android hiển thị yêu cầu lần đầu, bật **Cho phép từ nguồn này (Install unknown apps)** rồi bấm **Cài đặt**.
4. **Cập nhật phiên bản mới về sau:** Không cần tự lên GitHub tìm link — khi có bản phát hành mới, App tự hiện thẻ thông báo **`🚀 Có bản mới`** ở trang **Khám phá** và chấm đỏ ở tab **Cài đặt**. Bạn chỉ cần chạm **Tải & Cài đặt ngay** để tải `.apk` và cài đè trực tiếp.

<div align="center">

![Giao diện ứng dụng Android chuẩn Fumetto](./docs/images/guide-android-fumetto-ui.svg)

</div>

---

### 4.3. Thiết Lập Kho Đa API Key Miễn Phí (Universal Key Pool)

<div align="center">

![Hướng dẫn cấu hình Universal Multi-AI Key Pool](./docs/images/guide-multi-ai-setup.svg)

</div>

1. Mở **Cài đặt (⚙)** trong Extension PC hoặc tab **Nền tảng AI** trên App Android.
2. Lấy ít nhất 1 API Key miễn phí — khuyên dùng **Google Gemini** tại [Google AI Studio](https://aistudio.google.com/app/api-keys) (hỗ trợ cả định dạng mới `AQ.` và cũ `AIza`) hoặc thêm song song Key miễn phí từ **Groq** (`gsk_`), **OpenRouter** (`sk-or-v1-`), **Zhipu GLM** (`glm-4v-flash`), **GitHub Models**.
3. Dán **mỗi dòng 1 API Key** (có thể trộn nhiều hãng AI cùng lúc) vào ô **Dán nhanh nhiều Key** → bấm **+ Thêm vào Pool**.
4. Bấm **Test toàn bộ Key** để xác minh Key xanh khỏe mạnh và tự động nạp danh sách Model khả dụng.

> **Mẹo tăng tốc tối đa miễn phí:** Nếu tạo nhiều Gemini Key, hãy tạo mỗi Key ở **1 Google Cloud Project riêng** (hoặc kết hợp thêm 1 Key Groq + 1 Key OpenRouter `:free`) để tăng số luồng dịch song song mà không bị dùng chung hạn mức.

---

### 4.4. Dịch Truyện Tranh, Chặn Quảng Cáo & Nghe Audio Chị Google

<div align="center">

![Hướng dẫn sử dụng thanh nổi dịch truyện, chặn quảng cáo và Audio Chị Google](./docs/images/guide-comic-toolbar-audio.svg)

</div>

1. **Mở trang truyện:** Chọn nhanh 1 trong **16 nền tảng** (`MANGA Plus`, `MangaDex`, `WEBTOON`, `Shonen Jump+`, `Bato.to`, `ComicK`, `Rawkuma`, `Asura Scans`, `Naver Webtoon`, `KakaoPage`, `Qidian`, `Pixiv Comic`…) hoặc truy cập bất kỳ web đọc truyện nào.
2. **Bật dịch:** Bấm **Dịch Ảnh Truyện** trong Popup (PC) hoặc nút **Dịch truyện** trên thanh Toolbar (Android). Thanh công cụ nổi / Viên thuốc nổi sẽ hiển thị tiến độ trực tiếp (`14/28 ảnh`).
3. **Chỉnh nhanh trong lúc đọc:**
   - Bấm **👁 Soi gốc** (hoặc giữ phím `Alt` trên PC) để tạm ẩn lớp dịch xem tranh gốc.
   - Đổi tức thì `Auto / Wipe / Cổ điển / Gọn` không tốn thêm API.
   - Bấm **`▶ Dịch tiếp`** nếu vừa tải thêm ảnh/chuyển chương; bấm **`📸 Quét màn hình`** nếu trang khóa trích xuất Canvas.
   - Bấm **`NV`** để khóa tên nhân vật và xưng hô (`ta/ngươi`, `anh/em`, `tôi/cậu`…) cho cả bộ truyện.
4. **Nghe Audio Chị Google:** Bấm biểu tượng loa (`🔊`) → chọn chế độ (`Tiếng Việt` / `Song ngữ`), chọn hướng đọc (`T→P` cho Manhwa hoặc `P→T` cho Manga), kéo tốc độ `1.0x – 3.0x` và bật **Lia khung 60fps** để nghe rảnh tay.
5. **Chặn quảng cáo:** Bấm nút khiên **`🛡`** để bật/tắt 6 nhóm lọc AdGuard, kích hoạt **Element Picker** chọn ẩn phần tử quảng cáo, thêm ngoại lệ **Whitelist** hoặc xem **Nhật ký lọc**.

---

## 5. Phím Tắt PC & Cử Chỉ Một Tay Android

| Thao tác | Trên PC (Chrome Extension) | Trên Android (`.APK`) |
| :--- | :--- | :--- |
| **Bật / Tắt dịch truyện** | `Alt + C` (hoặc bấm trong Popup) | Nút **Dịch truyện** trên thanh Toolbar |
| **Soi ảnh gốc tức thì** | Giữ phím **`Alt`** hoặc bấm nút `👁` | Chạm viên thuốc nổi → **`👁 Soi gốc`** |
| **Dịch tiếp / Dịch bù lỗi** | Nút **`▶ Dịch tiếp`** trên thanh nổi | Viên thuốc nổi → **`▶ Dịch tiếp`** |
| **Quét chụp màn hình** | Nút **`📸 Quét`** trên thanh nổi | Viên thuốc nổi → **`📸 Quét`** |
| **Bật / Tắt toàn màn hình** | `F11` (trình duyệt) | Nút **`⛶`** trên Toolbar; chạm giữa màn hình để hiện lại |
| **Chặn quảng cáo / Chọn phần tử** | Biểu tượng **`🛡`** trong Popup / Options | Biểu tượng **`🛡`** ngay trên thanh địa chỉ |
| **Nghe Audio Chị Google** | Nút **`🔊`** trên thanh nổi | Viên thuốc nổi → hàng điều khiển **Audio `1x–3x`** |
| **Di chuyển thanh nổi** | Kéo thả đầu thanh nổi sang góc bất kỳ | Kéo thả viên thuốc nổi, tự hít gọn mép trái/phải |

---

## 6. Câu Hỏi Thường Gặp & Xử Lý Lỗi Nhanh

<details>
<summary><strong>1. Tại sao báo <code>QUOTA_DAILY_EXHAUSTED</code> (Hết lượt ngày) hoặc <code>RATE_LIMIT_RPM</code>?</strong></summary>

- **RPM (lượt/phút):** Gói Free của Gemini/Groq giới hạn số ảnh gửi mỗi phút. Hãy dán thêm 2–3 Key (từ các Google Cloud Project khác nhau hoặc kết hợp Gemini + Groq + OpenRouter `:free`) và bật **Tự đổi Model dự phòng** + **Chế độ Tiết kiệm Token**.
- **RPD (hết lượt ngày):** Khi 100% Key trong Pool đã cạn lượt ngày, Extension dừng ngay và báo rõ nguyên nhân (không treo chờ vô tận). Bạn chỉ cần thêm Key khác hoặc chuyển sang hãng AI khác đang còn hạn mức.

</details>

<details>
<summary><strong>2. Tại sao tôi dán nhiều Gemini Key nhưng vẫn nhanh hết lượt?</strong></summary>

Google AI Studio áp dụng hạn mức miễn phí **theo Google Cloud Project**. Nếu bạn tạo 5 Key trong cùng 1 Project, chúng dùng chung 1 hạn mức duy nhất. Hãy tạo mỗi Key trong **1 Project riêng biệt** hoặc trộn thêm Key của **Groq / OpenRouter / Zhipu GLM / GitHub Models**.

</details>

<details>
<summary><strong>3. Một số trang truyện (MangaPlus, trang khóa Canvas) bị lỗi tải ảnh thì xử lý thế nào?</strong></summary>

Hệ thống đã hỗ trợ đọc trực tiếp từ `<img>`/`<canvas>`/`blob:` trong trang trước khi fallback qua Service Worker/OkHttp. Với các trang khóa cứng đọc pixel ở tầng trình duyệt, chỉ cần bấm nút **`📸 Quét màn hình`** để chụp và dịch trực tiếp khung hình đang xem.

</details>

<details>
<summary><strong>4. Không vào được MangaDex / Bato.to trên điện thoại do nhà mạng chặn?</strong></summary>

Tại cuối tab **Khám phá** trong App Android có sẵn thẻ **`Mở nhanh 1.1.1.1 WARP / Private DNS`** giúp bật `one.one.one.one` hoặc ứng dụng Cloudflare 1.1.1.1 để truy cập bình thường.

</details>

<details>
<summary><strong>5. Android báo "Không thể cài đặt bản cập nhật vì xung đột chữ ký"?</strong></summary>

Điều này chỉ xảy ra nếu bạn cài đè bản `.apk` ký bằng khóa Debug lên bản ký bằng khóa Release (hoặc ngược lại). Cách xử lý: vào **Cài đặt → Sao lưu JSON** để xuất lại API Key và tủ truyện, gỡ bản cũ rồi cài bản `.apk` mới và nhập lại file JSON.

</details>

---

## 7. Kiến Trúc Dự Án, Kiểm Thử & Tự Động Phát Hành

### Cấu trúc thư mục chính

```text
silent-prism/
├── version.json                         # Nguồn phiên bản duy nhất (SemVer, versionCode, repo)
├── README.md                            # Tài liệu chính (2 nút tải ngay trên đầu + hướng dẫn)
├── CHANGELOG.md                         # Lịch sử thay đổi theo chuẩn SemVer
├── SECURITY.md                          # Chính sách bảo mật Local-First BYOK
├── LICENSE                              # Giấy phép MIT
├── docs/images/                         # 7 sơ đồ minh họa SVG chất lượng cao cho README
├── wipe-AI-free-extension/          # Mã nguồn Chrome Extension Manifest V3 (PC + lõi chung)
│   ├── manifest.json                    # Đồng bộ version tự động từ version.json
│   ├── src/background/                  # Service Worker, SSE Streaming, Multi-AI, AdBlock DNR
│   ├── src/content/                     # Comic Engine, AntiOverlap, Canvas Wiper, Dock, AdBlock
│   ├── src/shared/                      # 18 AI Registry, UniversalKeyPool, AdaptiveColor, TTS, SemVer
│   ├── src/popup/ & src/options/        # Giao diện điều khiển Popup & Cài đặt đầy đủ
│   └── tests/run-tests.mjs              # 40 bài test tự động lõi Extension
├── android-app/                         # Ứng dụng Android (Kotlin, Material 3, OkHttp, WebView)
│   ├── app/build.gradle.kts             # Đồng bộ versionName, versionCode, BuildConfig.GITHUB_REPO
│   ├── app/src/main/java/.../
│   │   ├── GitHubUpdateManager.kt       # Tự động kiểm tra, thông báo & tải cài .apk từ GitHub
│   │   ├── AdBlockEngine.kt             # Chặn quảng cáo 6 nhóm chuẩn AdGuard ở tầng Native
│   │   ├── NativeAiClient.kt            # Gọi API & SSE Streaming đa luồng ngoài UI Thread
│   │   └── ReaderActivity.kt            # Trình đọc Fumetto Toolbar 1 hàng + Quét màn hình
│   └── app/src/main/assets/ext/         # Đồng bộ tự động từ Extension qua sync-to-android.mjs
├── scripts/
│   ├── sync-version.mjs                 # Đồng bộ version.json → Extension + Android Gradle
│   ├── sync-to-android.mjs              # Đồng bộ lõi Extension + build content-bundle.js
│   └── generate-readme-assets.mjs       # Sinh bộ 7 ảnh hướng dẫn SVG trong docs/images/
├── tests/                               # Bộ kiểm thử tích hợp (Shim, Master, Universal v3, Release)
└── .github/workflows/build-apk.yml      # CI/CD tự test, build & phát hành Extension .zip + APK
```

### Chạy đồng bộ & toàn bộ bộ kiểm thử cục bộ

```bash
# 1. Đồng bộ phiên bản & mã nguồn sang Android
node scripts/sync-version.mjs
node scripts/sync-to-android.mjs

# 2. Chạy đầy đủ 10 bộ kiểm thử tự động (98 test cases + Real Google Chrome CDP Profiling PASS 100%)
npm --prefix wipe-AI-free-extension test
node tests/android-shim.test.mjs
node tests/master-upgrade.test.mjs
node tests/v3-universal-upgrade.test.mjs
node tests/fumetto-performance-4tab.test.mjs
node tests/ai-hub-compact-rename.test.mjs
node tests/ui-keyhub-themes.test.mjs
node tests/perf-antifreeze-stress.test.mjs
node tests/real-browser-hang.test.mjs
node tests/release-and-updater.test.mjs
```

### Quy trình phát hành phiên bản mới (tự động báo cập nhật tới toàn bộ máy Android)

1. Cập nhật `version` (ví dụ `"2.4.0"`), tăng `versionCode` (`240`) và `highlights` trong [`version.json`](./version.json).
2. Cập nhật ghi chú trong [`CHANGELOG.md`](./CHANGELOG.md).
3. Chạy `node scripts/sync-to-android.mjs` (hoặc nhấp đúp `push-and-build.bat` trên Windows) rồi `git push origin main`.
4. GitHub Actions tự chạy toàn bộ kiểm thử, đóng gói `chrome-extension-latest.zip` + `android-app-latest.apk` và xuất bản GitHub Release tag `v<VERSION>` (`make_latest: true`). Toàn bộ ứng dụng Android đang cài bản cũ sẽ tự động nhận thông báo cập nhật ngay!

### Tài liệu bổ sung theo từng nền tảng
- Đặc tả Hiệu năng 60–120FPS & 4 Tab Fumetto: [docs/architecture/FUMETTO_PERFORMANCE_UX_SPEC.md](./docs/architecture/FUMETTO_PERFORMANCE_UX_SPEC.md)
- Chi tiết Chrome Extension: [wipe-AI-free-extension/README.md](./wipe-AI-free-extension/README.md)
- Chi tiết build & ký số Android APK: [android-app/README-ANDROID.md](./android-app/README-ANDROID.md)
- Đặc tả UI Fumetto Android: [android-app/FUMETTO_UI_SPEC.md](./android-app/FUMETTO_UI_SPEC.md)

---

## 8. Giấy Phép, Bảo Mật & Tác Giả

- **Giấy phép:** Phát hành theo giấy phép mã nguồn mở [MIT License](./LICENSE).
- **Bảo mật:** Đọc đầy đủ chính sách lưu trữ cục bộ & xử lý lỗ hổng tại [SECURITY.md](./SECURITY.md).
- **Tác giả & Liên hệ:** **Phùng Văn Cường** · `cuongphung1810@gmail.com` · [github.com/PhungVanCuong/silent-prism](https://github.com/PhungVanCuong/silent-prism)
