# Lịch Sử Phiên Bản (Changelog)

Tất cả các thay đổi quan trọng của **Wipe AI Free** (Chrome Extension PC & Ứng dụng Android `.APK`) được ghi nhận tại đây theo chuẩn [Semantic Versioning](https://semver.org/).

---

## [2.6.0] — 2027-01-01

### Hardening Thực Tế Trên Trình Duyệt Thật — Diệt Tận Gốc 100% CPU, Hú Quạt & Treo Màn Hình Trắng (PC Extension + Android APK)
- **Xóa bỏ hoàn toàn "bom tuần tự hóa IPC" `Uint8ClampedArray` & rò rỉ bộ nhớ ảnh gốc (`comic-engine.js`, `service-worker.js`):**
  - Tách toàn bộ dữ liệu đệm pixel/bố cục (`wipe`, `colorZones`, `noBox`, `whiteAdj`, `inkNorm`, `layoutVal`) ra khỏi object `block` sang `WeakMap` nội bộ (`bubbleRenderWeakCache`, `recordRenderWeakState`) và chuẩn hóa bằng `toPureCacheBlock` + `sanitizePureCacheBlocks` trước khi gửi `COMIC_CACHE_SET` (giảm payload IPC từ **10–15 MB/ảnh** xuống **`< 11 KB`**, V8 JS Heap ổn định ở **`~5.2 MB`**).
  - Giải phóng ngay tham chiếu ảnh gốc độ phân giải đầy đủ (`rec.sourceCache`) ngay sau khi trích xong buffer proxy `<= 256px` và gộp lưu `saveUsageState` (`chrome.storage.local.set`) tối đa **1 lần / 5 giây**.
- **Inline `Blob` `OffscreenCanvas` Web Worker chạy 100% ngoài Main Thread (`performanceEngine.js`, `image-fetcher.js`):**
  - Khắc phục triệt để lỗi chặn cross-origin `new Worker("chrome-extension://...")` trên trang truyện thực tế bằng **Inline `Blob` Web Worker**: tự đọc HTTP cache (`force-cache`), giải mã `createImageBitmap(blob)`, trích proxy RGBA `256px` (chuyển giao `ArrayBuffer` 0-copy) và cắt/nén JPEG mọi lát ảnh ở luồng CPU nền (`Main Thread > 83.7% Idle`).
  - Loại bỏ `probeUntaintedDrawable` đồng bộ trên ảnh cùng origin / `blob:` / `data:` và dùng `el.decode()` bất đồng bộ trên luồng C++ raster của Chromium.
- **Khóa trần kích thước `<canvas>` `2048 × 4096px`, Tiling Webtoon `6000px+` & Chia Lát `1 Ảnh / Frame` (`comic-engine.js`, `performanceEngine.js`):**
  - Khóa cứng `<canvas>` tối đa `2048 × 4096px` (khởi tạo `0 × 0` ghi đè mặc định `300 × 150` của Chromium); với dải Webtoon siêu dài (`> 4096px`), tự động trượt cửa sổ canvas `<= 3072px` theo khung nhìn qua `ctx.setTransform` — triệt tiêu hoàn toàn lỗi nổ `245 MB VRAM/canvas` gây crash màn hình trắng.
  - Bỏ qua `0.01ms` không cấp phát/vẽ `<canvas>` cho ảnh đã cuộn ra khỏi khung nhìn, chia lát `RenderFrameScheduler.flushTimeSliced` tối đa **1 lần vẽ canvas thực / frame**, gom đọc-trước-ghi-sau (`Batch Read-Before-Write`) kèm `CSSStyleSheet` dùng chung (`adoptedStyleSheets`, **0 Forced Synchronous Reflow**), xóa bỏ `backdrop-filter: blur` và vòng lặp `fadeTimer 320ms`.
- **Tăng tốc 45× thuật toán xếp chữ tiếng Việt & Cầu dao chống vòng lặp vô hạn (`typesetting.js`, `inpainting.js`, `stream-parser.js`, `NativeHttpClient.kt`):**
  - Chuyển `wrapTextLinesBalanced` sang mảng cộng dồn `prefixW` bậc `O(1)` kèm bộ đệm `measureText` HarfBuzz và `WeakMap` `layoutVal`.
  - Gắn cầu dao cứng cho mọi vòng lặp SSE (`<= 2000` bước, `<= 512 KB` buffer), tìm kiếm nhị phân cỡ chữ (`<= 12` bước), giải va chạm (`<= 2` lượt), BFS Flood-Fill tĩnh `Int32Array` (`<= 8000` pixel, `<= 4ms`) và cầu dao chống bão render (`> 10 lần/giây`).
  - Đồng bộ Android APK: gom gói luồng SSE **`120ms` / `16 KB`** trước khi gọi `WebView.evaluateJavascript` và khóa trần giải mã `Bitmap <= 1500px` kèm `recycle()` bắt buộc trong `finally`.
- **Kiểm chứng trực tiếp trên Google Chrome thật qua CDP (`tests/real-browser-hang.test.mjs`):**
  - Kịch bản 60 ảnh raster PNG thật (có 10 dải Webtoon `1000 × 6000px`), cuộn liên tục mỗi `50ms` suốt 20 giây trong lúc dịch 52 ảnh / 776 bóng thoại qua 116 luồng SSE: **Ping Main Thread trung bình `1.07 ms` (`max 2.00 ms`), Max Long Task `83.00 ms`, Peak V8 Heap `5.16 MB`, Active GPU Canvases `4/60`**.

---

## [2.5.0] — 2026-12-31

### Đại Tu Hiệu Năng & Chống Đơ Toàn Diện (Zero-Freeze Engine • Fix 100% Ảnh Không Tải • Android Zero-Heavy-IPC)
- **Fix triệt để lỗi "Ảnh truyện không tải được khi bật Dịch" (Zero Network Starvation):**
  - Gỡ bỏ hoàn toàn hành vi sửa `img.src`, `img.srcset`, `img.crossOrigin`, `img.loading="eager"` và `img.decoding="sync"` trên thẻ `<img>` thật của trang web (`image-fetcher.js`, `comic-engine.js`).
  - Quan sát ảnh thụ động (**Passive Image Observation**): chỉ đưa ảnh đã tải xong tự nhiên (`img.complete && naturalWidth >= 180 && naturalHeight >= 180`) vào hàng đợi; ảnh chưa tải chỉ gắn duy nhất 1 listener `load { once: true }` không bao giờ tranh băng thông với trình duyệt.
  - **Hàng đợi ưu tiên khung nhìn (`IntersectionObserver`, `rootMargin: "120% 0px 180% 0px"`):** chỉ dịch ngay các ảnh trong/cận khung nhìn trước, sau khi xong mới tải nền nhẹ từng ảnh một và lập tức tạm dừng khi người dùng đang cuộn.
  - **Giới hạn độ song song an toàn (`SAFE_CONCURRENCY_LIMITS`):** PC mặc định tối đa `4` luồng AI (`2` luồng nén ảnh async); Android tối đa `2` luồng AI (`1` luồng nén ảnh async) — xoay vòng toàn bộ danh sách Key với failover `0ms` mà không xả 12–14 luồng nặng làm treo máy.
- **Tối ưu Main Thread `< 8ms/frame` & Khóa Cứng Trần GPU VRAM Canvas:**
  - Hạ kích thước Proxy Canvas phân tích màu/tẩy nền từ `1000px` xuống **`<= 256px`** (giảm **16× số pixel**), gọi `getImageData()` **duy nhất 1 lần/ảnh**, hủy ngay proxy `<canvas>` (`width = 0`), và lưu cache kết quả phân tích trực tiếp trên từng bóng thoại (`_cachedColorZones`, `_cachedNoBox`, `_cachedWipe`).
  - Gom vẽ nguyên tử khi stream SSE tối đa **1 lần / `180ms`** (`_scheduleBatchedRender`), mã hóa ảnh bất đồng bộ `toBlob`/`convertToBlob` (`720px` Android / `800px` PC, JPEG `0.68`) và giải phóng ngay `width = 0; height = 0` mọi canvas tạm.
  - Khóa cứng số `<canvas>` hoạt động đồng thời: tối đa **`4` canvas trên Android** và **`6` canvas trên PC**, giới hạn DPR (`1.5x` Android / `1.75x` PC), gắn nhãn `data-wipe-ext="1"`, tắt `attributes: true` ở `MutationObserver` (throttle `>= 600ms`), Watchdog chạy theo yêu cầu `10s` (không gọi `scanPage()`), và dọn sạch 100% tài nguyên **`< 50ms`** khi tắt Dịch.
- **Đại Tu Android APK Anti-ANR (`NativeHttpClient.kt`, `AdBlockEngine.kt`, `ExtensionRuntimeHost.kt`, `ReaderActivity.kt`):**
  - **Zero-Heavy-IPC Direct URL Pipeline (`__NATIVE_IMG_REF__`):** Reader WebView chỉ gửi `< 400 bytes` JSON chứa URL ảnh → Kotlin tải & nén `<= 720px` JPEG `q=68` bằng `BitmapFactory.Options.inSampleSize` + `bitmap.recycle()` ngay trên `Dispatchers.IO` và tự thế Base64 trước khi gửi AI (0 Base64 nặng đi qua `evaluateJavascript`!).
  - Tách 2 `OkHttpClient` độc lập (`aiClient 24/8, timeout 15s/30s` và `imageClient 8/4`) + hủy sạch mọi kết nối (`cancelAllActiveWork()`) ngay khi chuyển chương, `onPause`, `onDestroy` hoặc tắt Dịch.
  - **`AdBlockEngine.kt` O(1) Image Fast-Path + Volatile Config Cache:** loại bỏ đọc `SharedPreferences` lặp lại trong `shouldInterceptRequest` và bỏ qua ngay regex cho ảnh truyện sạch (`.jpg/.jpeg/.png/.webp/.avif/.gif`).
- **Kiểm Thử Hiệu Năng:** Bổ sung bộ kiểm thử thứ 9 (`tests/perf-antifreeze-stress.test.mjs`, 6 stress test kịch bản 150 ảnh & 2.000 URL).

---

## [2.4.0] — 2026-12-29

### Zero-FOUC Dark Boot, Tối Ưu Tải Options `< 30ms`, Khung Dán Đa Key Đề Xuất Sẵn & Batch Check Tất Cả Key
- **Fix triệt để lỗi nhảy nền Tối → Trắng, đơ/lag & lộ khung ẩn khi reload Options / Android WebView:**
  - Thêm `src/shared/theme-boot.js` (0ms đồng bộ, 100% MV3 CSP không dùng inline script) đọc `localStorage("wipe_ui_theme")` + mặc định `data-theme="dark"` (`Balanced Dark #121821`) ngay trên HTML gốc; đồng bộ nền `WebView.setBackgroundColor` & `data-theme` trên Android trước `loadUrl`.
  - Tái cấu trúc `options.js` (và `popup.js`) nạp **Local-First trực tiếp từ `chrome.storage.local` (`< 30ms`)** không chặn trên Service Worker ngủ đông, dùng **Lazy-Render** cho 3 Tab phụ & Accordion đang đóng, ghép DOM bằng `DocumentFragment`, cô lập lỗi khởi tạo từng khối và chống vòng lặp `storage.onChanged`.
  - Khóa cứng `[hidden], .is-hidden { display: none !important; }` ở cuối `themes.css` và `options.css` — xóa sạch lỗi lộ các khung ẩn (`Mẫu Local / Proxy`, `Kết quả kiểm tra trực tiếp`, `Đang check 0/0 Key`, nút `Dừng` và `Tắt/Xóa Key lỗi`).
- **Khung Dán Đa API Key Có Đề Xuất Sẵn & Danh Sách Toàn Bộ Key + `⚡ Check tất cả Key` (`keyBatchChecker.js`):**
  - Tự điền sẵn **`Model AI đề xuất`** (kèm chip bấm nhanh + `↻ Tải model`) và **`Base URL đề xuất`** (kèm `↺ Mặc định` & 3 mẫu Local/Proxy) cho đầy đủ 18 hãng AI (62 Model).
  - Hiển thị trực tiếp **Danh sách toàn bộ Key đã lưu** với huy hiệu màu riêng từng hãng, lọc 1 dòng, nút `👁 Hiện/Ẩn mã Key`, copy `📋`, sửa nhanh `✎`, xóa `🗑` có xác nhận, và nút **`⚡ Check tất cả Key`** song song `concurrency = 3` kèm thanh tiến độ, nút `⏹ Dừng` và nút 1 chạm `⏸ Tắt hết Key lỗi` / `🗑 Xóa Key chết`.
- **Nút `📂 Hiện tất cả mục` / `📁 Ẩn tất cả mục` & Hệ thống màu 2 chế độ công thái học (`themes.css`):**
  - Nút Hiện/Ẩn thống nhất cho cả Tab **Nền tảng AI** và Tab **Cài đặt / Hồ sơ (11 mục)**, lưu trạng thái bền vững.
  - Bảng màu **Balanced Dark (`#121821` / `#1B2332` / `#253145`)** & **Soft Paper Light (`#ECEFF4` / `#FAFBFC` / `#FFFFFF`)** kiểm định tự động WCAG AA/AAA (`≥ 7.0:1` cho chữ chính & nút chính), đồng bộ 2 chiều với Android `statusBarColor`, `navigationBarColor` và `isAppearanceLightStatusBars`.

---

## [2.3.0] — 2026-12-29

### Đổi Tên `wipe-AI-free-extension` • Tab "Nền Tảng AI" 4 Tầng Siêu Gọn & Kho Model + Đề Xuất 1 Chạm
- **Đổi tên thư mục & thương hiệu đa AI (`wipe-AI-free-extension`):**
  - Chuyển lịch sử git sạch từ `wipe-gemini-free-extension/` sang **`wipe-AI-free-extension/`**, cập nhật `manifest.json` thành **Wipe AI Free — Dịch Truyện Tranh Đa AI Siêu Tốc**, đồng bộ 100% đường dẫn trong mọi script, test, CI/CD và tài liệu (`0` vết đường dẫn cũ).
- **Tái thiết kế Tab "Nền tảng AI" 4 tầng siêu gọn bao quát 1 màn hình (Zero Text Overflow trên PC & Android 360px):**
  - **Tầng 1 (Sticky Strip 52–56px):** Gạt `⚡ Auto` / `🎯 Thủ công`, Micro KPI (`🟢 Key • Hãng`, `⚡ Luồng`, `🖼 Ảnh hôm nay`) và nút `+ Thêm Key`.
  - **Tầng 2 (1-Line Quick Inspector):** Ô dán Key thông minh tự nhận diện tiền tố + giãn dòng khi dán hàng loạt, mở rộng nội tuyến Proxy & kết quả Check 2 dòng.
  - **Tầng 3 (5 Đề Xuất 1 Chạm + Lọc 1 Dòng + Lưới 18 Hãng Thẻ 2 Dòng):** Sửa triệt để lỗi chữ/badge dài tràn khỏi viền thẻ (`overflow: hidden`, `min-width: 0`, `text-overflow: ellipsis`, nhãn siêu gọn `FREE`/`MIX`/`PAID`, 2 cột trên Android & 3–4 cột trên PC). Chạm thẻ mở **Ngăn Chi Tiết (Side Drawer 580px PC / Bottom Sheet Android)**.
  - **Tầng 4 (4 Accordion mặc định đóng gọn 46px):** Tốc độ & Token • Tham số nâng cao & Manual • Văn phong, Prompt & Từ điển mẫu • Bảng thống kê từng con AI & xuất `.CSV`.
- **Kho Model Đầy Đủ 18 Nền Tảng (`src/shared/aiModelsCatalog.js`):**
  - Đầy đủ danh mục Model từng hãng kèm nhãn `⭐ Đề xuất`, `🆓 Free`, `💳 Trả phí`, `👁 Vision`, `📝 2-Step`, tốc độ, khuyến nghị sử dụng, 2 link trực tiếp (*Lấy Key* + *Hạn mức*), nạp mẫu 1 chạm `Ollama` / `LM Studio` / `OneAPI`, và nút `↻ Tải từ API`.
- **5 Smart 1-Click AI Presets & Chip Thông Số Có Đề Xuất Sẵn:**
  - `⭐ Free Siêu Tốc`, `🪙 Siêu Tiết Kiệm Token`, `⚔ Cổ Trang / Manhua`, `💎 Chất Lượng Cao`, `🏠 Local / Proxy` — áp dụng tức thì mà bảo toàn 100% API Key.

---

## [2.2.0] — 2026-12-29

### Kiến trúc Hiệu Năng 60–120FPS & 4 Tab Chuẩn Fumetto (Extension PC + Android APK)
- **Khử triệt để giật lag & delay khi vừa cuộn vừa dịch (`performanceEngine.js` & `imageProcessor.worker.js`):**
  - Đẩy nén ảnh, cắt lát Webtoon & lấy mẫu màu 3 vùng sang **Web Worker (`OffscreenCanvas` + `ImageBitmap` 0-copy)**, có fallback chia lát `<= 4ms` qua `MessageChannel` / `requestIdleCallback`.
  - **Ảo hóa Canvas (`CanvasVirtualizer`, `±3` chiều cao màn hình):** Thu hồi bộ nhớ GPU (`canvas.width = 0; canvas.height = 0`) cho ảnh xa viewport nhưng giữ nguyên JSON `items[]` nhẹ vài KB để vẽ lại tức thì `< 6ms` khi cuộn ngược lên.
  - **Chống Layout Thrashing (`RenderFrameScheduler`):** 100% sự kiện `scroll`/`wheel`/`touchstart`/`touchmove` dùng `{ passive: true }`, gom pha `measure → mutate` trong 1 `rAF`, debounce `MutationObserver` (`250ms`, bỏ qua overlay tự sinh) & hoãn việc phụ `120ms` khi đang vuốt nhanh.
  - **Hàng đợi 2 làn không độ trễ (`DualLaneZeroDelayScheduler`):** Nhảy cuộn xuống ảnh `#40` lập tức đẩy `#40–#42` lên Làn 0 ưu tiên ngay tức thì mà vẫn cuốn chiếu hoàn thành 100% `#0–#39` không bỏ sót.
  - **Android Native 60–120fps:** `OkHttpClient` `Dispatcher(maxRequests=32, maxRequestsPerHost=12)` + HTTP/2 `ConnectionPool` + nén ảnh trực tiếp trên `Dispatchers.IO` bằng `BitmapFactory.Options` + `WebView` tăng tốc phần cứng (`LAYER_TYPE_HARDWARE`).
- **Chặn quảng cáo `O(1)` Reversed-Domain Trie (`< 0.05ms/URL`):** Biên dịch danh sách domain vào Trie cho cả Extension (`FastDomainTrie`) lẫn Android (`ReversedDomainTrie`), bổ sung chặn crypto-miner & `intent://`, bật/tắt 1 chạm & quản lý `Trang không chặn`.
- **Tái cấu trúc 4 Tab Chuẩn Fumetto tách bạch hoàn toàn (Extension PC + Android APK):**
  1. **Trang chủ (Khám phá & Đề xuất):** Thanh Omnibox, Carousel *Đọc tiếp gần đây*, chip lọc thể loại (`Manga / Manhwa / Manhua / Webtoon / Tiểu thuyết / Raw`), 16 nguồn nổi bật & lối tắt tự ghim.
  2. **Tủ sách (Lưu trữ & Lịch sử):** Tự gom bộ truyện, nhãn phân loại (`Đang đọc / Yêu thích / Đọc sau / Đọc xong`), lọc bản đọc Offline, lịch sử phân nhóm `Hôm nay / Hôm qua / 7 ngày qua / Cũ hơn`.
  3. **Nền tảng AI (Toàn bộ cấu hình AI):** Bộ chọn rõ ràng **`⚡ Tự động (Auto Pool)`** vs **`🎯 Thủ công (Manual Control)`** (ghim cứng Hãng / Model / Key + luồng `1–12`), Universal Key Inspector, 18 hãng AI, văn phong, System Prompt, Từ điển & Hồ sơ NV.
  4. **Hồ sơ & Cài đặt (11 mục chuẩn Fumetto — 0 trùng lặp AI):** `1. Bộ dịch`, `2. Kiểu chữ`, `3. Ngôn ngữ & Giọng đọc`, `4. Trang web luôn dịch`, `5. Chặn quảng cáo`, `6. Trang không chặn`, `7. Cách dùng`, `8. Dung lượng + Đồng bộ 1 tệp JSON PC ↔ Android`, `9. Quyền riêng tư`, `10. Thống kê tổng quát mọi thứ`, `11. Giới thiệu + GitHub Auto-Update + Bảng đo FPS/Latency`.
- **Fumetto Pro Extras:** Lưu chap đọc Offline, cuộn mượt 75% trang bằng phím Tăng/Giảm âm lượng trên Android, thanh kéo tiến độ chương nhảy nhanh ảnh `#N` và bảng đo hiệu năng FPS/Latency.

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
