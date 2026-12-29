# Báo cáo Phân tích Sản phẩm & Kiến trúc Ban Đầu — Wipe Gemini Free (Lưu trữ Giai đoạn 0)

> **Lưu ý lịch sử:** Đây là báo cáo khảo sát tham chiếu ban đầu (Giai đoạn 0, thực hiện trước khi viết mã nguồn v1.0.0). Ở phiên bản hiện hành (**v2.1.0**), dự án đã nâng cấp thành **ứng dụng chuyên biệt 100% dịch truyện tranh** (đã loại bỏ chế độ dịch văn bản web thường / popup bôi đen để đảm bảo Zero-Footprint), mở rộng lên **18 nền tảng AI hợp nhất**, **chặn quảng cáo 6 nhóm chuẩn AdGuard**, **Audio Chị Google 1x–3x**, và đóng gói **App Android `.APK` chuẩn Fumetto có tự động cập nhật từ GitHub**. Xem tài liệu cập nhật mới nhất tại [README.md gốc](../README.md).

Tài liệu này tổng hợp kết quả khảo sát thực nghiệm bằng công cụ **REA (`morluto/rea`, CLI `rea-agents@7.2.0`)** trước khi triển khai mã nguồn Chrome Extension Manifest V3.

## 0. Bằng chứng khảo sát từ REA

| Nguồn khảo sát | Evidence ID | Phiên bản / Trạng thái quan sát | Giới hạn khảo sát |
|---|---|---|---|
| Chrome Web Store (`https://chromewebstore.google.com/detail/wipe/mhlmldolibiolloohnnlmbgoenicopbo?pli=1`) | `ev_3eb47fd0070c13f27b57eb57cf976d10fdc243662dfd9cdcdf52666a007a5356` | Extension **Wipe v1.1.4**, cập nhật 27/12/2026, kích thước `183KiB`, 5 ảnh chụp màn hình công khai, mô tả tính năng & khai báo quyền riêng tư | Không tải/dịch ngược gói `.crx` đóng kín; chỉ quan sát DOM, accessibility tree, metadata, network và ảnh chụp công khai |
| Web App / Landing (`https://wipeai.io.vn/app`) | `ev_78bc59011f1bb454b21ad3ea51e3859cd6e3c7551e81af4513ba1ac48e9eadcd` | **Chrome v1.1.1 · Android v1.0.4 (OTA)**; truy cập công khai đầy đủ DOM, CSS hex palette, Google Fonts, changelog v1.0.5 → v1.1.1 và ảnh so sánh thực tế | Không có backend source code; không đăng nhập vào hệ thống nạp xu/SePay |

*Ghi chú*: Mọi mã nguồn của dự án mới được thiết kế độc lập từ đầu dựa trên đặc tả quan sát công khai, chuyển đổi toàn bộ sang mô hình **100% miễn phí, không backend trung gian, BYO Gemini API Key**.

---

## 1. Giao diện & Thiết kế (UI/UX)

### 1.1. Hệ màu quan sát được & Hệ thống token Light/Dark

Từ DOM và ảnh chụp màn hình của `wipeai.io.vn/app` và Popup trong ảnh CWS #1:

| Token CSS | Light Mode (đọc từ `wipeai.io.vn/app`) | Dark Mode (phỏng theo Popup Wipe AI) | Vai trò |
|---|---|---|---|
| `--bg` | `#f4f5f1` | `#0b1411` | Nền trang tổng thể / nền popup tối |
| `--surface` | `#ffffff` | `#0d1411` | Bề mặt card, ô nhập liệu |
| `--surface-soft` | `#ebf0ea` | `#16231e` | Nền phụ, chip, tab chưa chọn |
| `--border` | `#cfd7ce` | `#243830` | Đường viền tinh tế, divider |
| `--ink` | `#131b16` | `#eef4f0` | Văn bản chính |
| `--ink-muted` | `#4c5c53` | `#9bb0a4` | Nhãn phụ, chú thích |
| `--accent` | `#0f7657` | `#10b981` | Emerald chủ đạo (CTA, trạng thái bật, tiến độ) |
| `--accent-hover` | `#0b5c44` | `#059669` | Hover nút chính |
| `--accent-soft` | `#e2f2ec` | `#103227` | Nền badge / alert tích cực |
| `--amber` | `#f59e0b` | `#f59e0b` | Cảnh báo, điểm nhấn trạng thái / SFX |
| `--amber-soft` | `#fef3c7` | `#3a2a0a` | Nền cảnh báo giới hạn / fallback |
| `--amber-border` | `#fcd34d` | `#b45309` | Viền cảnh báo |
| `--amber-ink` | `#92400e` | `#fcd34d` | Chữ trên nền cảnh báo |

### 1.2. Typography

- **UI / Văn bản chính / Bản dịch web**: `Be Vietnam Pro` (fallback `'Segoe UI', system-ui, -apple-system, sans-serif`) — tối ưu dấu tiếng Việt sắc nét.
- **Chữ thoại truyện tranh (Comic Fonts)**: Hỗ trợ chọn trong Options mà không phụ thuộc CDN bắt buộc:
  1. `Be Vietnam Pro` (hiện đại, rõ dấu, hợp Manhwa/Webtoon)
  2. `Mali` / rounded comic fallback (trẻ trung, giống thoại viết tay)
  3. `Comic Sans / Chalkboard / Segoe Print` (kiểu Comic Âu Mỹ)
  4. `Noto Serif / Georgia` (kiểu cổ trang / narration)
  5. `System Sans` (nhẹ nhất, 0 network load)
- Do extension chạy trong CSP nghiêm ngặt và tránh phụ thuộc mạng ngoài, các font name đều có chuỗi fallback hệ thống cục bộ đầy đủ dấu tiếng Việt (`vi-VN`).

### 1.3. Bố cục Popup (`360px × ~560px`)

Phỏng theo bố cục gọn gàng, thao tác 1 chạm của Wipe AI v1.1.x:
- **Header gọn**: Icon thương hiệu + tên **Wipe Gemini** + badge `100% Free · Gemini` + nút mở Options (⚙) và chuyển Light/Dark.
- **Thanh trạng thái API Key**: Báo nhanh số lượng key sẵn sàng (`X keys active · model`), cảnh báo màu amber kèm nút mở Options nếu chưa nhập API key.
- **2 Khối điều khiển cốt lõi**:
  1. **Dịch Ảnh Truyện (Comic Mode)**: Công tắc Bật/Tắt *lướt tới đâu dịch tới đó* + tiến độ trực tiếp (`Đã dịch X/Y ảnh`) + chọn nhanh **Kiểu ô chữ** (`Auto / Wipe / Cổ điển / Gọn`) + nút `Dịch lại ảnh` / `Xóa lớp dịch`.
  2. **Dịch Văn Bản Trang Web (Web Mode)**: Nút `Dịch toàn trang` / `Khôi phục gốc` 1 chạm + chọn chế độ hiển thị **Song ngữ (Bilingual)** hoặc **Thay thế (Replace)**.
- **Ngôn ngữ & Văn phong**:
  - Ngôn ngữ nguồn (`Auto-detect` mặc định) ↔ Ngôn ngữ đích (**100+ ngôn ngữ** kèm ô tìm kiếm lọc tức thì).
  - Context Preset cho Truyện (*Tự động, Manga Nhật, Manhwa Hàn, Manhua Trung, Comic Âu Mỹ*) & cho Web (*Nhanh gọn tự nhiên, Kỹ thuật/IT, Học thuật, Tin tức*).
- **Khu vực mở rộng (Tabs nhỏ)**: `Nền tảng (16+)` (lối tắt nhanh các web đọc truyện phổ biến như MangaDex, MangaPlus, Webtoons, Naver, Syosetu, Qidian, Royal Road…) và `Hồ sơ NV` (xem/sửa nhanh xưng hô của bộ truyện đang mở).

### 1.4. Thanh công cụ nổi khi đọc truyện (Floating Comic Dock — Shadow DOM)

Lấy cảm hứng từ nút tròn góc phải dưới của Wipe AI nhưng nâng cấp mạnh cho luồng đọc truyện:
- Gắn trong **Shadow DOM (`mode: 'open'`)** cố định bên mép màn hình, hỗ trợ **kéo thả vị trí** (lưu vào `chrome.storage.local`) và **thu gọn thành 1 nút tròn nhỏ (`44px`)** có vòng tiến độ.
- Các nút 1 chạm khi mở rộng:
  - Bật/Tắt nhanh lớp dịch ảnh (`Alt + C`).
  - **Nút Mắt (Peek Original)**: bấm hoặc **giữ phím `Alt`** để tạm ẩn toàn bộ lớp dịch soi tranh gốc tức thì, thả tay hiện lại ngay.
  - **Đổi kiểu ô chữ tức thì**: `Auto` / `Wipe` / `Cổ điển` / `Gọn`.
  - **Dịch lại tấm ảnh đang xem** (force re-translate, bỏ qua cache).
  - **Bảng Ngữ cảnh & Xưng hô bộ truyện** (popup mini trong Shadow DOM ngay trên trang đọc: thêm tên nhân vật, cặp xưng hô `ta/ngươi`, `anh/em`…, ghi chú bối cảnh → lưu và áp dụng ngay cho các ảnh kế tiếp).

### 1.5. Lớp dịch đè lên ảnh truyện & Khung dịch song ngữ

- **Truyện tranh (Comic Overlay)**:
  - Layer phủ `<canvas>` hoặc `<div>` định vị tuyệt đối khớp chính xác từng pixel với thẻ `<img>`/`<canvas>` gốc (bám sát qua `ResizeObserver`), `pointer-events: none` (không chặn cuộn/click của trang đọc).
  - **Smart Wipe (chế độ `Wipe`)**: Sao chép khung ảnh vào canvas tạm, phân tích màu nền viền quanh `box_2d`, lọc các pixel chữ có độ tương phản cao so với nền bong bóng để **chỉ phủ lên pixel chữ/nền nội bộ**, giữ lại viền cong, răng cưa, gai nhọn và đuôi thoại gốc.
  - **Chế độ `Cổ điển`**: Tô hộp bo góc mềm theo màu nền lấy mẫu (tối ưu cho Manhwa/Webtoon màu & khung hệ thống RPG có gradient).
  - **Chế độ `Gọn` (Subtitle)**: Ẩn bớt nền phủ rộng, hiện pill phụ đề nhỏ gọn, đỡ che tranh hành động.
  - **Chữ `SFX`**: Không tô mảng lớn che tranh — vẽ chữ có viền đậm (`strokeText` / `-webkit-text-stroke`) + bóng đổ nổi bật.
  - **Chỉ báo tải**: Spinner/badge nhỏ tinh tế góc trên phải ảnh (`Đang dịch…` / `Đã cache` / `Thử lại`).
- **Trang web / Light Novel (Bilingual Frame)**:
  - Chế độ **Song ngữ**: Chèn phần tử `<wipe-bi>` ngay dưới đoạn gốc, có đường viền trái màu emerald (`#0f7657`), nền dịu nhẹ, nút nhỏ copy/đọc TTS, không phá bố cục trang.
  - Chế độ **Thay thế**: Bảo toàn thẻ inline (`<a>`, `<strong>`, `<em>`, `<code>`), lưu bản gốc trong `WeakMap` để khôi phục 100% nguyên trạng 1 chạm.

---

## 2. Danh sách tính năng cốt lõi của Wipe & Mở rộng bản Free

| Nhóm tính năng | Wipe AI gốc (quan sát từ CWS & web) | Wipe Gemini Free Edition (triển khai 100%) |
|---|---|---|
| Dịch truyện tranh đè bóng thoại | Có (MangaDex, MangaPlus, Webtoons, Naver, Jump+…, v1.1.0 Auto Wipe/Cổ điển/Gọn) | **Mọi trang web** có ảnh/canvas + lazy-load (`data-src`, `data-original`, `srcset`) |
| Tối ưu Webtoon dài | Gộp 4 ảnh Manhwa = 1 xu để tiết kiệm phí server | **Smart Slicing** (cắt lát `1200–1500px`, `overlap 120px`), ghép tọa độ `box_2d`, lọc trùng NMS/IoU |
| Lướt tới đâu dịch tới đó | Dịch từng trang/nút bấm trên web hỗ trợ | `IntersectionObserver` (`rootMargin: 0px 0px 1400px 0px`) + **Priority Reprioritization** + Preload 1–3 ảnh kế tiếp |
| Dịch văn bản & Light Novel song ngữ | Có trên 5 trang tiểu thuyết chuyên biệt + dịch UI | **Mọi trang web** (X, Reddit, GitHub, báo chí, novel…) với Smart DOM Filter + Batching 1500–2500 ký tự |
| Văn phong dịch (Tone/Preset) | Wibu/Anime, Hiện đại, Cổ trang/Tiên hiệp, Hài hước, Trang trọng | Đầy đủ preset Truyện (Manga, Manhwa, Manhua, Comic, Auto) + preset Web (Tự nhiên, IT, Học thuật, Tin tức) |
| Hồ sơ nhân vật & khóa xưng hô | Có (lưu theo bộ truyện trên server) | **Rolling Context Buffer (12–15 câu)** + **Hồ sơ xưng hô cục bộ** theo `domain + series path` |
| Ngôn ngữ hỗ trợ | Trung/Nhật/Hàn/Anh → Tiếng Việt | **100+ ngôn ngữ** nguồn (auto-detect) ↔ đích |
| Đọc phát âm (TTS) | Có cho tiểu thuyết | **Web Speech API** tích hợp ở popup dịch nhanh bôi đen & khung song ngữ |
| Dịch bôi đen, Hover, Context Menu | Giới hạn trong app | Đầy đủ: **Selection Icon (Shadow DOM)** + **Giải thích ngữ pháp bằng Gemini** + **Hover (`Alt`+di chuột)** + **Context Menu ảnh/chữ/trang** |
| Dịch trong ô nhập liệu | Không có | **`Alt + Q`** dịch trực tiếp trong `<input>`, `<textarea>`, `contenteditable` |
| Bảng phím tắt & Peek tranh gốc | Nút mắt ẩn/hiện | Nút mắt + **giữ `Alt`** tạm ẩn, **`Alt + C`** bật/tắt Comic Mode, **`Alt + Q`** dịch ô nhập |

---

## 3. Chiến lược chuyển đổi sang bản Free 100%

### 3.1. Loại bỏ hoàn toàn
- ❌ Đăng nhập tài khoản / OAuth / session cookie máy chủ `api.wipeai.io.vn`.
- ❌ Hệ thống xu, bảng giá nạp SePay, paywall, quota server, cơ chế hoàn xu, lịch sử nạp tiền.
- ❌ Cơ chế tự cập nhật APK / OTA / phụ thuộc CDN ngoài bắt buộc.
- ❌ Mọi tracking analytics hay gửi dữ liệu ra máy chủ bên thứ ba ngoài **chính Google Gemini API** bằng key của người dùng.

### 3.2. Thay thế bằng kiến trúc Direct-to-Gemini (BYOK)
- Người dùng nhập **1 hoặc nhiều Google Gemini API Key miễn phí** (hỗ trợ cả định dạng mới `AQ.` và định dạng cũ `AIza`) lưu cục bộ trong `chrome.storage.local` — truyền qua HTTP header **`x-goog-api-key`** (an toàn hơn query string `?key=`).
- Endpoint chuẩn:
  ```
  POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
  ```
- Model mặc định: **`gemini-3.5-flash-lite`**, tự động di chuyển model cũ (`gemini-2.5-flash`, `gemini-2.0-flash`, `gemini-1.5-flash`, `gemini-1.5-pro`), hỗ trợ tải danh sách model động từ `GET /v1beta/models`, tự động fallback 1 lần khi gặp `HTTP 404`, và ô nhập tay model tùy chỉnh.
- **Auto Key Rotation + Exponential Backoff + Jitter**:
  - Theo dõi trạng thái cooldown từng key độc lập (`cooldownUntil`, `lastLatencyMs`, `errorCount`, `totalRequests`).
  - Gặp `HTTP 429` hoặc `503` → lập tức đánh dấu cooldown key đó (ưu tiên đọc `Retry-After` nếu có) và xoay sang key rảnh tiếp theo.
  - Nếu tất cả key đều cooldown → tính thời gian chờ tối thiểu + backoff mũ kèm jitter ngẫu nhiên, sau đó thử lại tự động, không treo hàng đợi.
- **Structured JSON Output & Fault-Tolerant Parser**:
  - Bật `responseMimeType: "application/json"` (+ `responseSchema` tương ứng cho Vision và Text Batch).
  - Lớp parser dự phòng: tự bóc markdown code fence, trích mảng/object JSON hợp lệ, tự sửa dấu phẩy thừa và **cứu hộ mảng JSON bị cắt cụt** (recover complete trailing objects).
- **Cache không giới hạn (`unlimitedStorage` + IndexedDB)**:
  - Comic cache key: `sha256/hash(imageUrl + targetLang + comicStyle + includeSfx)`.
  - Text cache key: `hash(targetLang + webStyle + sourceText)`.
  - Lướt ngược lại hoặc F5 tải lại chương → `0ms`, `0 API call`.

---

## 4. Kiến trúc thư mục & Luồng dữ liệu (MV3)

```text
wipe-gemini-free-extension/
├── manifest.json                    # Manifest V3 (storage, activeTab, scripting, contextMenus, unlimitedStorage)
├── ANALYSIS.md                      # Tài liệu phân tích này (viết trước khi code)
├── README.md                        # Hướng dẫn tiếng Việt đầy đủ (lấy key, cài đặt, phím tắt)
├── package.json                     # Metadata chạy Node.js test suite (zero runtime deps)
├── icons/
│   ├── icon16.png
│   ├── icon32.png
│   ├── icon48.png
│   └── icon128.png
├── src/
│   ├── shared/
│   │   ├── constants.js             # Default settings, 100+ languages, presets, 16 comic sites, fonts
│   │   ├── hash.js                  # FNV-1a / deterministic cache keys, series ID extraction
│   │   ├── json-parser.js           # Fault-tolerant JSON parser (fences, trailing commas, truncated arrays)
│   │   ├── slicing.js               # Smart Webtoon slicing, box_2d remapping, overlap deduplication (IoU)
│   │   ├── typesetting.js           # Line wrapping + binary search auto-fit font size + color contrast helpers
│   │   ├── queue.js                 # Priority concurrency queue with dynamic reprioritization & abort
│   │   ├── batching.js              # Smart text batching (1500–2500 chars) + Rolling Context Buffer
│   │   ├── key-pool.js              # Multi-key rotation, cooldown tracking, backoff + jitter
│   │   ├── gemini-client.js         # Prompt builders + direct Gemini REST API client (x-goog-api-key)
│   │   └── storage.js               # chrome.storage.local wrapper + IndexedDB cache manager
│   ├── background/
│   │   └── service-worker.js        # MV3 Service Worker: Gemini calls, CORS/anti-hotlink image fetch, Context Menus, Cache hub
│   ├── content/
│   │   ├── content-main.js          # Bootloader, message router, Alt peek, Alt+C, Alt+Q, auto-whitelist
│   │   ├── image-fetcher.js         # Client-side image decode, OffscreenCanvas/Canvas slicing & compression + fallback
│   │   ├── comic-engine.js          # MutationObserver, junk filter, IntersectionObserver viewport priority, Smart Wipe canvas overlay
│   │   ├── dom-engine.js            # Universal DOM text translator, inline tag preservation, Bilingual/Replace mode, SPA observer
│   │   ├── floating-dock.js         # Draggable/collapsible Shadow DOM Comic Dock + in-page Series Context Editor
│   │   └── quick-tools.js           # Selection popup (Shadow DOM), Gemini grammar explain, Web Speech TTS, Hover Alt+move, Input Alt+Q
│   ├── popup/
│   │   ├── popup.html
│   │   ├── popup.css
│   │   └── popup.js
│   └── options/
│       ├── options.html
│       ├── options.css
│       └── options.js
└── tests/
    └── run-tests.mjs                # Automated Node.js test suite (all core modules + MV3/JS/JSON checks)
```

### Luồng dữ liệu giữa các thành phần MV3

```mermaid
flowchart LR
    Popup["Popup UI"] <-->|"chrome.runtime / tabs.sendMessage"| SW["background/service-worker.js"]
    Options["Options Page"] <-->|"chrome.storage.local + SW"| SW
    Popup <-->|"Bật/Tắt Comic/Web Mode, tiến độ"| CS["content-script (Shadow DOM)"]
    CS -->|"1. Fetch ảnh cross-origin (kèm Referer) / cache lookup"| SW
    CS -->|"2. Gửi lát ảnh base64 + context buffer + series profile"| SW
    CS -->|"3. Gửi batch text / selection / explain / input"| SW
    SW -->|"KeyPool (Auto Rotate + 429 Backoff) + Priority Queue"| Gemini["Google Gemini API v1beta"]
    SW <-->|"Cache 0ms"| IDB["IndexedDB (unlimitedStorage)"]
    SW -->|"Kết quả JSON box_2d / text batch"| CS
    CS -->|"Smart Wipe + Auto-Typesetting"| Overlay["Overlay Canvas / Bilingual DOM"]
```

### Chống lỗi CORS, Anti-Hotlink & Tainted Canvas
1. Content script **không bao giờ** gọi thẳng `generativelanguage.googleapis.com` hay tự tải cross-origin `<img>` vào canvas nếu dễ bị taint.
2. Service Worker thực hiện `fetch(imageUrl)` với `credentials: 'omit'` và nếu server trả `403/401/404` do anti-hotlink, tự retry qua `fetch` với `referrer: tabOrigin` (và tận dụng `declarativeNetRequest`? Không cần xin thêm quyền thừa: nếu fetch thường bị chặn referer, Service Worker có thể gắn `referrer` hợp lệ qua `fetch(..., { referrer: pageUrl })`, fallback sang `crossOrigin="anonymous"` / `<img>` same-origin trực tiếp trên content script, hoặc đọc qua canvas cùng origin).
3. Mọi giao diện tiêm vào trang (Floating Comic Dock, bảng Ngữ cảnh/Xưng hô, Popup dịch bôi đen, Hover tooltip, badge trạng thái) **đều bọc trong Shadow DOM** độc lập để không xung đột CSS với bất kỳ trang web nào.
4. Tuyệt đối **không dùng `eval()`, `new Function()`, inline `<script>` hay inline event handler (`onclick=...`)** — tuân thủ nghiêm ngặt MV3 CSP.
