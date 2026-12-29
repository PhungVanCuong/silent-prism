# Wipe Gemini Free v2.0.0 — Dịch Truyện Tranh Siêu Tốc & Audio Chị Google (Android APK + Chrome Extension)

[![Android APK](https://img.shields.io/badge/Android-T%E1%BA%A3i%20APK%20M%E1%BB%9Bi%20Nh%E1%BA%A5t-10B981?logo=android&logoColor=white)](https://github.com/PhungVanCuong/silent-prism/releases/latest)
[![Build APK CI](https://github.com/PhungVanCuong/silent-prism/actions/workflows/build-apk.yml/badge.svg)](https://github.com/PhungVanCuong/silent-prism/actions)
[![Chrome Extension MV3](https://img.shields.io/badge/Chrome%20Extension-Manifest%20V3-FACC15?logo=googlechrome&logoColor=090D16)](./wipe-gemini-free-extension)
[![Free BYOK](https://img.shields.io/badge/Chi%20ph%C3%AD-100%25%20Mi%E1%BB%85n%20ph%C3%AD%20(BYOK)-059669)](https://aistudio.google.com/app/api-keys)

Kho mã nguồn chính thức của **Wipe Gemini Free** — công cụ **100% miễn phí, không giới hạn, không cần đăng nhập / tài khoản**, hỗ trợ **Kho API Key Đa Hãng AI Hợp Nhất (18+ nền tảng Chat AI + Key mua ngoài Proxy chạy song song cùng lúc)**:

- **Universal Multi-AI Parallel Key Pool (18+ Hãng AI + Proxy):** Dán bất kỳ API Key nào (**Google Gemini**, **Groq**, **OpenRouter**, **GitHub Models**, **Zhipu GLM**, **SiliconFlow**, **Mistral**, **Qwen**, **Together**, **Cohere**, **ChatGPT/OpenAI**, **Claude**, **DeepSeek**, **Grok**, **Perplexity**, **Fireworks**, **Ollama**, hoặc **Key mua ngoài OneAPI/NewAPI Proxy**). Tự nhận diện tiền tố, kiểm tra số dư/hạn mức trực tiếp, chạy song song tất cả Key Vision cùng lúc (`tối đa 14 luồng`) và đổi Key/Hãng `0ms` khi chạm giới hạn.
- **Dịch ảnh truyện tranh siêu tốc (Manga, Manhwa, Manhua, Webtoon, Comic):** Tuần tự từ trên xuống dưới, **SSE Streaming hiện chữ tức thì từng ô thoại (< 50ms)**, chống đè chữ 100% (`AntiOverlapRenderEngine` + `ctx.clip()`), khóa nguyên từ tiếng Việt, xóa sạch ký tự `\N`/`\n` thừa, **`SmartBubbleInteriorSnap`** không tràn khung bóng tròn, tỷ lệ chữ theo pixel chữ gốc, **Smart Token-Saver** giảm ~45% token đầu ra.
- **Chặn quảng cáo chuẩn AdGuard 6 nhóm (Extension + Android APK):** 6 công tắc độc lập (`Base Ads`, `ABPVN Việt Nam`, `Privacy + xóa utm_*/fbclid/gclid`, `Annoyances + Anti-Adblock`, `Pop-under + intent://`, `User Rules`), **Element Picker** bấm chọn chặn phần tử và **Nhật ký lọc (Filtering Log)**, bảo toàn 100% CDN ảnh truyện & 18+ API AI.
- **Audio "Chị Google" song ngữ đa ngôn ngữ (`1.0x – 3.0x`)** đọc chuẩn viết tắt (`EXP`, `Lv.`, `HP`, `MP`, `CEO`, `OK`) + tự chuyển giọng tên riêng nước ngoài (`Toyota`, `Suzuki`, Nhật/Hàn/Trung/Anh) kết hợp **Camera lia mượt 60fps**.
- **Giao diện Android chuẩn Fumetto 1 hàng gọn đẹp (không cần tài khoản):** Thanh công cụ 1 hàng duy nhất nằm cố định phía trên WebView (tuyệt đối không che ô tìm kiếm Google), Omnibox chạm 1 lần bung gọn, menu `⋮` đầy đủ, 4 tab (Khám phá / Thư viện Lịch sử & Yêu thích / Kho AI / Cài đặt) và độ tương phản chuẩn WCAG AAA (`>= 7:1`).
- **Strict Opt-In tuyệt đối (Zero-Footprint):** khi chưa chủ động bật **Dịch truyện**, không hiện bất kỳ icon, popup dịch bôi đen chữ hay thanh nổi nào trên web thường.
- Dùng chung **1 lõi duy nhất (Single Source of Truth)** cho cả **App Android (`.apk`)** và **Chrome Extension (Manifest V3)**.

---

## 📥 Tải Về Trực Tiếp & Link Quan Trọng

| Nền tảng / Tài nguyên | Đường dẫn tải trực tiếp | Ghi chú |
| --- | --- | --- |
| 📱 **App Android — File `.APK` mới nhất** | [**Tải thẳng `wipe-gemini-android-latest.apk` (7.24 MB)**](https://github.com/PhungVanCuong/silent-prism/releases/download/latest/wipe-gemini-android-latest.apk) | Bấm trực tiếp trên điện thoại Android, **không cần giải nén `.zip`** |
| 📦 **Trang GitHub Releases (Bản mới nhất)** | https://github.com/PhungVanCuong/silent-prism/releases/latest | Xem ghi chú bản phát hành & chọn tải bản `.apk` mới nhất |
| 🗂 **Tất cả phiên bản (Releases)** | https://github.com/PhungVanCuong/silent-prism/releases | Lịch sử các bản phát hành (gồm `wipe-gemini-v2.0.1.apk`, …) |
| 💻 **Chrome Extension (PC — MV3)** | [Thư mục `wipe-gemini-free-extension/`](./wipe-gemini-free-extension) | Hoặc tải ZIP repo: https://github.com/PhungVanCuong/silent-prism/archive/refs/heads/main.zip |
| 🔑 **Lấy Gemini API Key miễn phí** | https://aistudio.google.com/app/api-keys | Hỗ trợ cả định dạng mới (`AQ.…`) và cũ (`AIza…`) |
| 🛡 **Cloudflare 1.1.1.1 WARP** | https://one.one.one.one/ | Dùng khi nhà mạng chặn MangaDex, Bato, ComicK |
| ⚙ **GitHub Actions (Theo dõi build APK)** | https://github.com/PhungVanCuong/silent-prism/actions | Xem trạng thái CI/CD & tải Artifacts `.apk` dự phòng (lưu 30 ngày) |
| 📖 **Hướng dẫn chi tiết Android** | [`android-app/README-ANDROID.md`](./android-app/README-ANDROID.md) | Ký `release.keystore`, cập nhật đè không mất dữ liệu |
| 📖 **Hướng dẫn chi tiết Extension** | [`wipe-gemini-free-extension/README.md`](./wipe-gemini-free-extension/README.md) | Chi tiết lõi Extension PC |
| 🔍 **Tài liệu phân tích `morluto/rea`** | [`wipe-gemini-free-extension/ANALYSIS.md`](./wipe-gemini-free-extension/ANALYSIS.md) | Đặc tả UI/UX & kiến trúc ban đầu |

---

## 📲 Cách Tải & Cài Đặt Trên Điện Thoại Android (`.APK`)

> Hỗ trợ **Android 7.0 (API 24) trở lên** — không cần giải nén `.zip`, không cần máy tính hay Android Studio.

1. Mở trình duyệt trên điện thoại Android, bấm thẳng link tải trực tiếp:
   - [**`wipe-gemini-android-latest.apk`**](https://github.com/PhungVanCuong/silent-prism/releases/download/latest/wipe-gemini-android-latest.apk)
   - *(Hoặc vào https://github.com/PhungVanCuong/silent-prism/releases/latest → kéo xuống mục **Assets** → bấm vào `wipe-gemini-android-latest.apk`.)*
2. Đợi tải xong → chạm mở file `.apk` trong thanh thông báo hoặc mục **Tệp đã tải xuống (Downloads)**.
3. Nếu điện thoại hiển thị cảnh báo bảo mật, chọn **Cài đặt (Settings)** → bật **Cho phép từ nguồn này (Allow from this source)** → quay lại bấm **Cài đặt (Install)**.
4. Nếu Google Play Protect hỏi kiểm tra ứng dụng tự build, chọn **Vẫn cài đặt (Install anyway)**.
5. Mở ứng dụng **Wipe Gemini** → vào tab **Cài đặt → API Keys & Model** (hoặc bấm nút **`🔑 Thêm API Key miễn phí ngay`** ở tab Khám phá) để dán Key miễn phí.

### Cách dùng nhanh trên Android bằng 1 tay
- **Tab Khám phá:** thanh nhập URL/tìm kiếm bo tròn, thẻ kiểm tra số API Key, lọc nhanh & lưới **16 nền tảng truyện & tiểu thuyết**, thẻ mở nhanh **1.1.1.1 WARP / Private DNS**.
- **Tab Thư viện:** xem lại lịch sử **Đọc tiếp gần đây** và danh sách **Yêu thích (Bookmark)**.
- **Tab Cài đặt:** đầy đủ tùy chọn Extension tối ưu mobile 1 cột, dán hàng loạt API Key, bảng trạng thái `Key × Model`, **Live Preview 8 ô phối màu (2×4)**, xuất/nhập JSON qua Android SAF, xóa Cache, và nút **`🔄 Kiểm tra bản APK mới trên GitHub`**.
- **Khi đọc truyện:**
  - Thanh công cụ trên tự ẩn khi cuộn đọc (Home, Back/Forward, Reload, Bookmark `★`, nút **Dịch truyện**, chuyển **Mobile / Desktop UA**, Cài đặt nhanh) + tích hợp **chặn quảng cáo & popunder rác**.
  - Khi bấm **Dịch truyện**, chỉ hiện **1 viên thuốc nổi nhỏ gọn hít mép** (kéo thả tự do, tự hít mép trái/phải, hiện tiến độ `14/28` hoặc `⚠ 1`).
  - **Chạm 1 lần vào viên thuốc nổi** để mở **Bảng Trượt Đáy (Bottom Sheet)**:
    - **Hàng 1:** `Tắt/Bật Dịch`, `👁 Soi gốc`, `▶ Dịch tiếp`, `📸 Quét` (chụp WebView Native vượt khóa Canvas).
    - **Hàng 2:** Chuyển tức thì 4 chế độ `Auto` | `Wipe` | `Cổ điển` | `Gọn` (0 API call).
    - **Hàng 3:** Trình phát **Audio Chị Google** (`⏮`, `▶/⏸`, `⏭`, `⏹`), chế độ (`Việt` / `Gốc → Việt` / `Việt → Gốc` / `Chỉ gốc`), hướng đọc (`Auto` / `T→P` / `P→T`), thanh trượt **`1.0x – 3.0x`** + nút nhanh `1x`, `1.5x`, `2x`, `2.5x`, `3x`.
    - **Hàng 4:** `👤 Hồ sơ NV`, `⚠ X lỗi` (xem chi tiết + nhảy tới ảnh lỗi + dịch lại đúng ảnh lỗi), `🎨 Đổi màu` (0 API call).
- **Phím Back Android:** Đóng Bottom Sheet → lùi lịch sử WebView → quay về Home → bấm Back 2 lần mới thoát app.

---

## 💻 Cách Cài Đặt Chrome Extension Trên PC (Chrome / Edge / Brave / Cốc Cốc)

1. Tải mã nguồn về máy:
   - Cách nhanh (ZIP): https://github.com/PhungVanCuong/silent-prism/archive/refs/heads/main.zip → giải nén ra thư mục cố định trên máy.
   - Hoặc bằng Git:
     ```bash
     git clone https://github.com/PhungVanCuong/silent-prism.git
     ```
2. Mở trình duyệt và truy cập:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
   - Cốc Cốc: `coccoc://extensions`
3. Bật công tắc **Developer mode (Chế độ dành cho nhà phát triển)** ở góc trên phải.
4. Bấm **Load unpacked (Tải tiện ích đã giải nén)** → chọn đúng thư mục **`wipe-gemini-free-extension`** (thư mục chứa file `manifest.json`).
5. Ghim biểu tượng **Wipe Gemini** lên thanh công cụ trình duyệt → mở trang truyện → bấm **Dịch Ảnh Truyện**.
6. *(Khi cập nhật code mới)*: vào `chrome://extensions` → bấm **Reload ↻** ở thẻ **Wipe Gemini Free** rồi F5 lại tab truyện.

---

## 🔑 Hướng Dẫn Lấy Gemini API Key Miễn Phí (Tối Đa Tốc Độ)

1. Truy cập Google AI Studio: https://aistudio.google.com/app/api-keys
2. Đăng nhập tài khoản Google → bấm **Create API key** → copy mã key.
3. **Mẹo nhân tốc độ song song & tránh lỗi `429`:**
   - Nên tạo **2–5 API Key ở các Google Cloud Project khác nhau** (vì nhiều Key cùng 1 Project sẽ dùng chung hạn mức RPM/RPD).
   - Hỗ trợ trọn vẹn cả định dạng Key mới (`AQ.…`) và cũ (`AIza…`).
4. Mở **Cài đặt → API Keys & Model** → dán toàn bộ vào ô **Dán nhanh nhiều API Key cùng lúc (Bulk Paste)** → bấm **+ Thêm hàng loạt Key** → bấm **🧪 Test tất cả Key cùng lúc**.
5. *(Khuyên dùng)* Bật **Ma trận Key × Model 0ms** và **Chế độ Turbo Fast-Scan Manhwa/Manhua** (mặc định đều đã bật).

---

## ✨ Tính Năng Nổi Bật (Có Đầy Đủ Trên Cả Android & PC)

### 1. Ma Trận Cân Bằng Tải `API Key × Model` & Failover 0ms (`apiKeyPool.js`)
- Chạy song song đa Key (`totalConcurrency = min(12, max(2, healthyKeys * perKeyConcurrency))`, mặc định `2` luồng/Key).
- **Chuyển Key & đổi Model tức thì 0ms**: khi `(Key A, Model 1)` dính RPM `429`, tự nhảy ngay sang `(Key B, Model 1)` hoặc `(Key rảnh, Model Flash dự phòng)` — xóa bỏ tình trạng chờ cứng 15–18 giây.
- Tự đồng bộ danh sách model động từ `GET /v1beta/models`, tự nâng cấp model cũ đã ngừng hỗ trợ sang `gemini-3.5-flash-lite`, tự fallback khi gặp HTTP `404`.
- Phát hiện và cảnh báo thông minh khi nhiều Key dùng chung 1 Google Cloud Project (Shared-Quota Warning).

### 2. Chẩn Đoán Lỗi Chính Xác 100% (`errorDiagnostics.js`)
- Phân tích sâu JSON `error.details[]` của Google API thành 9 mã lỗi rõ ràng: `QUOTA_DAILY_EXHAUSTED` (dừng ngay, không chờ 18s), `TOKEN_LIMIT_EXCEEDED`, `RATE_LIMIT_RPM`, `REQUEST_SEND_FAILED`, `AUTH_KEY_INVALID`, `MODEL_NOT_FOUND`, `BAD_REQUEST_400` (tự retry bằng Minimal Safe Payload), `SERVICE_UNAVAILABLE`, `SAFETY_BLOCKED`.
- Hiển thị **Fatal Alert Banner** + ngăn kéo xem/copy log chi tiết khi toàn bộ Key cạn hạn mức.
- **Error Inspector & Surgical Retry**: liệt kê đúng `Ảnh #N`, lý do, lát bị lỗi → bấm nhảy thẳng tới ảnh lỗi và **chỉ dịch lại đúng ảnh lỗi** (không đụng tới ảnh đã xong).

### 3. Động Cơ Dịch Truyện Siêu Tốc & Chất Lượng Scanlation
- **Tuần tự nghiêm ngặt từ trên xuống dưới (`Index 0 → N-1`)**, tự kích nạp ảnh lazy-load (`loading="eager"`, `data-src`, `data-original`, `data-srcset`) — không cần cuộn xuống trước.
- **Turbo Manhwa/Manhua Multi-Slice Batching**: gộp thông minh 3–4 lát ảnh dọc vào 1 request (tiết kiệm 70–75% request/phút).
- **Cắt lát có vùng gối** (`height > 1500px`, lát `1300px`, overlap `200px`, khử trùng IoU `> 0.45`) chống sót bóng thoại.
- **SSE Streaming NDJSON**: nhận xong ô thoại nào → tẩy chữ cũ và vẽ ngay ô đó trong `< 50ms`, không chờ hết cả tấm ảnh.
- **Khóa cứng tọa độ 1:1 & chống lệch `object-fit: contain`**, **khóa nguyên từ tiếng Việt** (tuyệt đối cấm bẻ `kh/ô/ng`, `ĐÚ/NG`), font nhúng sẵn (**Baloo 2 ExtraBold**, **Nunito**, **Mali**).
- **2-Pass Wipe & No-Box SFX**: tẩy sạch 100% chữ gốc (gồm flood-fill lòng bóng tròn & quét mở rộng dòng liền kề trên lề trắng); **chữ SFX nổi trực tiếp trên tranh chỉ vẽ chữ có viền tương phản cao, KHÔNG vẽ hộp nền mờ che nhân vật**.
- **Chống treo hàng đợi**: Watchdog tự phát hiện & cứu ảnh kẹt, nút **`▶ Dịch tiếp`**, nút **`📸 Quét màn hình`** (chụp tab/WebView vượt khóa Canvas/DRM nhẹ), hỗ trợ chuyển chap SPA mượt.

### 4. Hệ Thống Phối Màu & Tương Phản Tự Động (`colorContrastEngine.js`)
- Đo trực tiếp 3 vùng pixel thật (`innerCore`, `outerRing`, `gradientStrips`):
  - Nền trắng/kem → chữ đen `#111111` (tương phản `>= 15:1`).
  - Nền đen tuyền/tối → chữ vàng `#FFE600` (hoặc `#FFD166` / `#38BDF8`) viền đen `#090D16`.
  - Bóng viền gai đen nhưng ruột trắng (`isSpikyWhiteCore`) → giữ nguyên viền gai đen, tẩy ruột trắng, vẽ chữ đen `#111111`.
  - Nền vàng/be/cam → phát hiện trùng tông màu & ép chữ tối rõ nét.
  - Khung RPG tối, nền pastel hồng, gradient trắng→đen, giữ màu nhấn gốc (`fg`) khi đủ tương phản WCAG.
- **4 chế độ đổi tức thì 0 API call**: `Auto` / `Wipe` / `Cổ điển` / `Gọn` + **Live Preview 8 ô** trong Cài đặt.

### 5. Audio "Chị Google" Song Ngữ (`1.0x – 3.0x`) & Camera Lia Mượt 60fps
- **Tầng 1:** MP3 giọng Chị Google thật (`translate.google.com/translate_tts`), pre-fetch sẵn 2–3 câu kế tiếp chuyển câu `0ms`, phát giữ nguyên tông (`preservesPitch` / `PlaybackParams` `pitch = 1.0f` trên Android).
- **Tầng 2 (Fallback tự động):** `android.speech.tts.TextToSpeech` (Android) / `window.speechSynthesis` (PC) khi offline.
- **4 chế độ đọc:** Tiếng Việt / Song ngữ `Gốc → Việt` / `Việt → Gốc` / Chỉ ngôn ngữ gốc + nhận diện pha trộn Việt–Anh.
- **3 hướng đọc:** `Auto` / `T→P` (Manhwa/Webtoon) / `P→T` (Manga Nhật).
- **Smooth Camera Controller (`EaseInOutCubic`):** tự lia mượt đưa ô đang đọc vào vùng ~40% màn hình, bỏ qua micro-scroll `< 60px`, tự dừng ngay khi người dùng cuộn tay.

---

## 🌐 16 Nền Tảng Hỗ Trợ Sẵn (Trong App Android)

| Manga / Manhwa / Manhua / Comic | | Tiểu thuyết (Novel) |
| --- | --- | --- |
| 1. **MANGA Plus** | 7. **ComicK** | 13. **Qidian** |
| 2. **Shonen Jump+** | 8. **Rawkuma** | 14. **Syosetu** |
| 3. **MangaDex** *(hỗ trợ 1.1.1.1 WARP)* | 9. **Naver Webtoon** | 15. **69Shuba** |
| 4. **WEBTOON** | 10. **KakaoPage** | 16. **NovelUpdates** |
| 5. **Bato.to** | 11. **Asura Scans** | |
| 6. **Pixiv Comic** | 12. **LuaComic** | *(+ dán bất kỳ link truyện nào khác)* |

---

## 📁 Cấu Trúc Thư Mục Dự Án

```text
silent-prism/
├── wipe-gemini-free-extension/   # Nguồn chuẩn Chrome Extension (MV3) — Single Source of Truth
│   ├── manifest.json
│   ├── assets/fonts/             # Font Việt nhúng sẵn (Baloo 2, Nunito, Mali)
│   ├── icons/                    # Icon Extension 16/32/48/128
│   ├── src/
│   │   ├── background/           # service-worker.js (Key×Model Pool, SSE, TTS, anti-hotlink)
│   │   ├── content/              # comic-engine.js, floating-dock.js, image-fetcher.js
│   │   ├── options/              # Trang Cài đặt đầy đủ + Live Preview 8 ô
│   │   ├── popup/                # Popup gọn của Chrome Extension
│   │   └── shared/               # apiKeyPool, errorDiagnostics, colorContrastEngine, tts-engine...
│   └── tests/run-tests.mjs       # 40 bài kiểm thử tự động Extension
├── android-app/                  # Dự án Android (Kotlin + Material 3 + OkHttp + WebView)
│   ├── README-ANDROID.md         # Hướng dẫn chi tiết riêng cho Android
│   ├── build.gradle.kts          # AGP 8.7.3 + Kotlin 2.0.21
│   ├── settings.gradle.kts
│   └── app/
│       ├── build.gradle.kts      # minSdk 24, targetSdk 35, compileSdk 35, Java 17
│       └── src/main/
│           ├── assets/ext/       # Extension synced + android-chrome-shim.js + mobile-overrides.css
│           ├── java/com/wipegemini/reader/
│           └── res/              # Adaptive icon vector, layouts, dark glass theme
├── scripts/
│   └── sync-to-android.mjs       # Đồng bộ Extension -> Android assets & đóng gói content-bundle.js
├── tests/
│   └── android-shim.test.mjs     # 8 bài kiểm thử Android Chrome API Shim
├── .github/workflows/
│   └── build-apk.yml             # Tự động test, build .apk & phát hành lên GitHub Releases
├── push-and-build.bat            # Script Windows 1 chạm: đồng bộ + quét key + push + build APK
├── push-github.bat / .sh         # Script push GitHub kèm quét bảo mật
├── build-apk.bat / .sh           # Script build APK trực tiếp trên máy cục bộ (nếu có Gradle)
└── .gitignore                    # Chặn tools/rea/, keystore, build output, .env
```

---

## 🛠 Dành Cho Lập Trình Viên: Kiểm Thử, Build & Tự Động Phát Hành

### Chạy đồng bộ & kiểm thử tự động
```bash
# Đồng bộ Extension -> android-app/app/src/main/assets/ext/ & build content-bundle.js
node scripts/sync-to-android.mjs

# Chạy toàn bộ 40 test của Chrome Extension
npm --prefix wipe-gemini-free-extension test

# Chạy toàn bộ 8 test của Android Chrome Shim
node tests/android-shim.test.mjs
```

### Đẩy code & tự động xuất `.APK` mới lên GitHub Releases
- **Trên Windows:** nháy đúp chạy **`push-and-build.bat`** (tự đồng bộ → quét chống lộ API Key `AIza`/`AQ.` → `git add` → `git commit` → `git push -u origin main` → kích hoạt GitHub Actions).
- **Hoặc bằng Git CLI:**
  ```bash
  node scripts/sync-to-android.mjs
  git add .
  git commit -m "feat: update Wipe Gemini"
  git push origin main
  ```
- Quy trình [`.github/workflows/build-apk.yml`](./.github/workflows/build-apk.yml) tự chạy khi push nhánh `main`/`master`, tạo tag `v*`, hoặc bấm **Run workflow** trên GitHub Actions:
  - Chạy đủ `40/40` test Extension + `8/8` test Android Shim.
  - Dùng Temurin JDK 17 + Gradle `8.11.1` (không cần `gradle-wrapper.jar`).
  - Tự chọn `assembleRelease` nếu đã cấu hình GitHub Secrets ký số (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`), ngược lại chạy `assembleDebug` (cài đặt trực tiếp ngay trên mọi máy Android).
  - Kiểm tra kích thước `.apk > 1MB`, rồi phát hành **trực tiếp file `.apk` nguyên bản** lên GitHub Releases (`latest`) + lưu backup ở Actions Artifacts.

### Build `.APK` cục bộ trên máy tính (tùy chọn)
Yêu cầu cài sẵn JDK 17, Android SDK (`platforms;android-35`) và `gradle` trên `PATH`:
- Windows: `build-apk.bat`
- macOS / Linux: `./build-apk.sh`
- Output: `./dist-apk/wipe-gemini-latest.apk`

---

## ❓ Câu Hỏi Thường Gặp (FAQ & Xử Lý Lỗi)

| Vấn đề | Nguyên nhân & Cách xử lý nhanh |
| --- | --- |
| **Báo `QUOTA_DAILY_EXHAUSTED` hoặc `429`** | Key đã chạm giới hạn phút (RPM) hoặc giới hạn ngày (RPD). Hãy thêm 2–5 Key từ **các Google Cloud Project khác nhau** tại https://aistudio.google.com/app/api-keys và bật **Ma trận Key × Model 0ms**. |
| **Không truy cập được MangaDex / Bato / ComicK** | Thường do nhà mạng chặn DNS. Trên Android bấm thẻ **`Mở nhanh 1.1.1.1 WARP / Private DNS`** trong tab Khám phá, đặt Private DNS `one.one.one.one` hoặc bật app **1.1.1.1 WARP**. |
| **Trang truyện khóa Canvas / ảnh báo không đọc được** | Bấm nút **`📸 Quét màn hình`** (trong Bottom Sheet trên Android hoặc thanh nổi trên PC) để chụp trực tiếp vùng đang xem (`PixelCopy` / `captureVisibleTab`). |
| **Lướt web thường không thấy nút dịch** | Đúng thiết kế **Strict Opt-In (Zero-Footprint)**. App/Extension chỉ hoạt động trên trang bạn chủ động bấm bật **Dịch truyện**. |
| **Cài đè bản `.APK` mới báo xung đột chữ ký** | Khi chưa thiết lập `release.keystore` trong GitHub Secrets, các bản build ký bằng Debug Keystore tạm của từng lần chạy runner. Gỡ bản cũ rồi cài bản mới, hoặc cấu hình cố định 4 Secrets `release.keystore` (xem [`android-app/README-ANDROID.md`](./android-app/README-ANDROID.md)). |

---

## 🔒 Bảo Mật & Quyền Riêng Tư

- **100% Client-side (BYOK)**: Không có máy chủ trung gian, không thu thập telemetry, không yêu cầu đăng nhập tài khoản.
- **API Key chỉ lưu cục bộ** trên thiết bị của bạn (`chrome.storage.local` trên PC / `SharedPreferences` riêng của app trên Android) và gửi trực tiếp qua header `x-goog-api-key` tới endpoint chính thức `generativelanguage.googleapis.com`.
- **Không bao giờ commit** API Key cá nhân, `.env`, `*.keystore`, `*.jks`, `keystore.properties`, `local.properties` hay `tools/rea/` (đã chặn đầy đủ trong [`.gitignore`](./.gitignore)).
