# FUMETTO_PERFORMANCE_UX_SPEC.md — Khảo Sát Fumetto (`morluto/rea`) & Kiến Trúc Tối Ưu Hiệu Năng 60–120FPS

> Tài liệu đặc tả kiến trúc được biên soạn **trước giai đoạn triển khai mã nguồn `v2.2.0`** nhằm tổng hợp kết quả khảo sát thực nghiệm Fumetto bằng `morluto/rea` (`rea@7.2.0`) và đối chiếu trực tiếp với 6 điểm nghẽn hiệu năng/UX của phiên bản `v2.1.0`.

---

## 1. Bằng Chứng & Kết Quả Khảo Sát Tham Chiếu Fumetto

| Nguồn khảo sát | Công cụ / Phương pháp | Thông số & Kiến trúc quan sát được | Phạm vi tuân thủ |
| :--- | :--- | :--- | :--- |
| **Trang Web chính thức** (`https://fumetto.pages.dev/vi/app/#android`) | HTTP DOM & Content Audit (`HTTP 200`, `10,709 B`) | Hệ màu đơn sắc tối giản `#FFFFFF` / `#111111`, 4 giá trị cốt lõi: *Mở mọi trang web (chặn quảng cáo + nhớ đúng chỗ dừng)*, *Dịch mượt sang tiếng Việt*, *Một tủ truyện cho mọi bộ*, *Cài đè APK giữ nguyên dữ liệu*. | Chỉ phân tích UX, bố cục thông tin & luồng trải nghiệm công khai. |
| **Bản APK tham chiếu** (`fumetto-0.1.0-202612281814.apk`) | `rea@7.2.0` CLI + Structural ZIP Inventory (`219.30 MB`, `793` entries) | **Pipeline JS tách pha rõ ràng**: `page-script-0-early.js` (chặn quảng cáo/pop-under sớm), `page-script-1-pictures/stage.js` (khám phá ảnh), `page-script-2-marks.js`, `page-script-3-layers.js` (ảo hóa lớp vẽ), `page-script-4-motion.js` (tạm hoãn việc nặng khi đang cuộn), `idle.js` (lập lịch lúc rảnh). **Chặn quảng cáo tầng mạng** bằng danh sách EasyList/EasyPrivacy/AntiAdblock + PublicSuffixDatabase chạy trước khi WebView tải tài nguyên. **Tối ưu ART** với `baseline.prof`. | Không trích xuất mã nguồn độc quyền, không sao chép API key, chứng chỉ hay tài sản bản quyền. Tự thiết kế & viết mới 100% mã sạch. |

---

## 2. Bảng Đối Chiếu 6 Điểm Nghẽn Gây Giật Lag (`v2.1.0`) & Giải Pháp Kiến Trúc (`v2.2.0`)

| # | Điểm nghẽn đo được ở `v2.1.0` | Nguyên nhân gốc | Giải pháp triệt để ở `v2.2.0` (PC Extension + Android APK) |
| :-: | :--- | :--- | :--- |
| **1** | **Rớt khung hình (`30–120ms/frame`) khi vừa cuộn vừa dịch** | `comic-engine.js` gọi `getImageData()`, flood-fill, đo màu 3 vùng và nén JPEG trực tiếp trên **UI Main Thread**. | Tạo **`imageProcessor.worker.js`** dùng `OffscreenCanvas` + `createImageBitmap` (transferable 0-copy); fallback chia nhỏ tác vụ `<= 4ms` qua `MessageChannel` / `requestIdleCallback` khi trang web chặn Worker bằng CSP. Main Thread chỉ vẽ kết quả cuối trong `<= 4ms`. |
| **2** | **Tràn RAM/GPU & khựng GC trên chap dài 100–200 ảnh** | Giữ đồng thời toàn bộ `<canvas>` tỷ lệ `devicePixelRatio` (`2x–3x`) đã cấp phát pixel trong suốt chương (>300–500 MB VRAM trên Android). | Xây dựng **`CanvasVirtualizer`** (`rootMargin: "250% 0px 250% 0px"` — phạm vi `±3` chiều cao màn hình): tự thu hồi GPU buffer (`canvas.width = 0; canvas.height = 0;`) cho ảnh ở xa, giữ lại JSON `items[]` nhẹ vài KB và vẽ lại `< 6ms` khi cuộn ngược lên (`0 API call`). |
| **3** | **Layout Thrashing & Observer kích hoạt liên tục khi cuộn** | Đọc `getBoundingClientRect()` xen kẽ ghi style DOM; `MutationObserver` không lọc mutation do chính overlay tạo ra; không hoãn việc phụ lúc vuốt nhanh. | Tạo **`RenderFrameScheduler`** tách chặt 2 pha `measure → mutate` trong 1 `requestAnimationFrame`; ép `{ passive: true }` cho 100% `scroll`/`wheel`/`touchstart`/`touchmove`; debounce `MutationObserver` (`250ms`, bỏ qua node `data-comic-overlay`/`data-wipe-comic-ui`) & `ResizeObserver` (`150ms`); hoãn việc phụ `120ms` khi `isActivelyScrolling === true`. |
| **4** | **Đợi lâu khi người dùng cuộn nhảy cóc xuống ảnh `#40` + nghẽn IPC Android** | Hàng đợi `SequentialSlidingWindowQueue` luôn dịch cứng từ `#0` nên kéo xuống `#40` phải chờ `#0..#39`; OkHttp mặc định giới hạn `5` kết nối/host và truyền Base64 lớn qua WebView IPC. | Xây dựng **`DualLaneZeroDelayScheduler`**: **Làn 0 (Khẩn cấp)** dịch ngay ảnh đang trong khung nhìn + 2 ảnh kế dưới (`#40, #41, #42`); **Làn 1 (Cuốn chiếu)** tự quay lại vá sạch `#0..#39` và phần còn lại (0 bỏ sót). Trên Android: `OkHttpClient` `Dispatcher(maxRequests=32, maxRequestsPerHost=12)` + HTTP/2 ConnectionPool + `fetchAndCompressImageNative` bằng `BitmapFactory.Options` trên `Dispatchers.IO` + `WebView LAYER_TYPE_HARDWARE` & đĩa cache 50MB. |
| **5** | **Quảng cáo & script tracking ăn CPU làm lag trang truyện** | Tra cứu regex/mảng tuyến tính trên mỗi request mạng; chưa có Trie tra cứu `O(1)` dùng chung cho cả JS và Kotlin. | Xây dựng **`FastDomainTrie` / `ReversedDomainTrie`** biên dịch 1 lần trên RAM (tra cứu `1.000 URL < 5ms`, trung bình `< 0.05ms/URL`), chặn mạng trước khi tốn 1 byte + 1 thẻ `<style>` tĩnh ở `document_start` (tuyệt đối không chạy `querySelectorAll("*")` khi cuộn) + công tắc bật/tắt 1 chạm & `Trang không chặn`. |
| **6** | **Trùng lặp cài đặt AI và Cài đặt chung, thiếu chế độ Key Manual & Tủ sách gom bộ** | Form cài đặt chia theo kỹ thuật cũ (`sec-comic` ôm cả AdBlock, Font, Màu, Audio); chưa có `Auto vs Manual` rõ ràng cho Đa API Key; Tủ sách chưa gom bộ truyện & nhóm lịch sử theo ngày. | Tái cấu trúc **4 Tab chuẩn Fumetto** tách bạch 100%: **Tab 1: Trang chủ (Khám phá & Đề xuất)** • **Tab 2: Tủ sách (Lưu trữ gom bộ + Lịch sử theo ngày + Đọc Offline)** • **Tab 3: Nền tảng AI (Toàn bộ AI + `Auto / Manual` Key Pool)** • **Tab 4: Cài đặt / Hồ sơ (11 mục quản trị chuẩn Fumetto — 0 trùng lặp AI)**. |

---

## 3. Sơ Đồ Kiến Trúc 4 Tab & 11 Mục Hồ Sơ Cài Đặt Chuẩn Fumetto

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│  TAB 1: TRANG CHỦ (KHÁM PHÁ)                                                │
│   • Omnibox tìm kiếm / dán URL (Toolbar 1 hàng tách lớp, không che web)     │
│   • Carousel "Đọc tiếp gần đây" trượt ngang + nút Đọc tiếp ▶                │
│   • Bộ lọc thể loại (Tất cả / Manga / Manhwa / Manhua / Webtoon / Novel / Raw)│
│   • Khu Đề Xuất Nổi Bật (16+ nguồn gắn nhãn Wipe / Gộp 4 / Audio / Raw)     │
│   • Lối tắt nhanh tự ghim (thêm/xóa trang hay đọc) + 1.1.1.1 WARP / DNS     │
├──────────────────────────────────────────────────────────────────────────────┤
│  TAB 2: TỦ SÁCH (BOOKSHELF)                                                 │
│   • Thanh tìm kiếm nhanh + 2 phân mục: [Lưu trữ] | [Lịch sử]                │
│   • Lưu trữ: Tự gom bộ truyện, gắn nhãn (Đang đọc/Yêu thích/Đọc sau/Đã xong),│
│     lọc Cache Offline (đọc lại 0 API), sắp xếp A–Z/Mới nhất, đổi tên/ghim   │
│   • Lịch sử: Gom nhóm Hôm nay / Hôm qua / 7 ngày qua / Cũ hơn + số ảnh dịch │
├──────────────────────────────────────────────────────────────────────────────┤
│  TAB 3: NỀN TẢNG AI (AI HUB — DUY NHẤT CHỨA CẤU HÌNH AI)                    │
│   • Bộ chọn chế độ: [⚡ Tự động Auto Pool] vs [🎯 Thủ công Manual Control]   │
│   • Universal Key Inspector (18 hãng AI + Proxy, check số dư/hạn mức live)  │
│   • Danh sách Key Pool, kéo thứ tự ưu tiên, luồng song song (1–12), 2-Step  │
│   • Văn phong dịch, Siêu tiết kiệm Token, System Prompt, Từ điển & Hồ sơ NV │
│   • Bảng thống kê riêng từng hãng AI & từng Key                             │
├──────────────────────────────────────────────────────────────────────────────┤
│  TAB 4: CÀI ĐẶT / HỒ SƠ (11 MỤC CHUẨN FUMETTO — KHÔNG TRÙNG AI)             │
│   [Thẻ tóm tắt nhỏ: bấm nhảy sang Tab 3 Nền tảng AI]                        │
│   Nhóm A — Đọc & Dịch:                                                      │
│     1. Bộ dịch (Auto/Wipe/Cổ điển/Gọn, SFX, SPA, khung vàng, phím âm lượng) │
│     2. Kiểu chữ (Font, cỡ chữ 0.8–1.5x, IN HOA, AdaptiveColor + Preview 8 ô)│
│     3. Ngôn ngữ & Giọng đọc (100+ ngôn ngữ, Audio Chị Google 1x–3x, T→P/P→T)│
│     4. Trang web luôn dịch (Auto-Translate Sites — mặc định rỗng Opt-In)    │
│   Nhóm B — Trình duyệt & Chặn quảng cáo:                                    │
│     5. Chặn quảng cáo (Công tắc tổng + 6 nhóm AdGuard + Picker + Nhật ký)   │
│     6. Trang không chặn (AdBlock Allowlist — thêm/xóa 1 chạm)               │
│   Nhóm C — Hệ thống, Dữ liệu & Hỗ trợ:                                      │
│     7. Cách dùng (Hướng dẫn tích hợp ngay trong app, phím tắt & mã lỗi)     │
│     8. Dung lượng (Phân bổ Cache + Xóa từng mục + Sync JSON PC ↔ Android)   │
│     9. Quyền riêng tư (Local-First, xóa utm/fbclid, không lưu lịch sử, xóa) │
│    10. Thống kê tổng quát mọi thứ (Chương, ảnh, bóng thoại, QC chặn, token) │
│    11. Giới thiệu (Version, GitHub Auto-Update, Changelog, MIT, bật FPS HUD)│
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## 4. Các Nâng Cấp Pro Extras Được Tích Hợp Kèm

1. **Đọc Offline Chap Đã Dịch (`OfflineSnapshotStore`):** Lưu trọn bộ ảnh + tọa độ bóng thoại của chap đã dịch `100%` vào bộ nhớ cục bộ để mở xem lại mượt `0ms` khi không có mạng (`0 API call`).
2. **Điều Khiển Một Tay Android:** Chạm giữa màn hình ẩn/hiện HUD; tùy chọn **Phím Tăng/Giảm Âm Lượng cuộn 75% màn hình**; thanh kéo tiến độ chương nhảy nhanh tới ảnh `#N`; công tắc ẩn **Bảng đo FPS / Latency** trong mục `Giới thiệu`.
3. **Đồng Bộ 1 Tệp JSON (`PC Extension ↔ Android APK`):** Xuất/nhập trọn bộ Tủ sách, Trang luôn dịch, Trang không chặn, Cài đặt kiểu chữ/màu sắc, Thống kê và Cấu hình AI (có cờ bảo mật chọn ẩn/hiện API Key khi xuất).
