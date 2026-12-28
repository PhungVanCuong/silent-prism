# Wipe Gemini Free — Dịch Truyện Tranh & Mọi Trang Web (100% Miễn Phí)

Chrome Extension **Manifest V3** hoàn toàn miễn phí, **không cần đăng nhập, không giới hạn, không paywall/credit**, chạy trực tiếp bằng **Google Gemini API Key miễn phí** do người dùng tự nhập (hỗ trợ cả key định dạng mới `AQ.` và cũ `AIza`).

> Báo cáo phân tích sản phẩm bằng công cụ `morluto/rea` được lưu tại [ANALYSIS.md](./ANALYSIS.md).

---

## Tính năng nổi bật

1. **Dịch ảnh truyện tranh siêu tốc (⚡ SSE Streaming + Dịch sạch cả chương)**
   - Hỗ trợ **Content-Script-First** trích xuất trực tiếp `<canvas>` và `<img>` `blob:`/`data:` (tương thích MangaPlus, Webtoons, ảnh lazy-load `data-src`, `data-original`, `srcset`) — chỉ fallback sang Service Worker (`declarativeNetRequestWithHostAccess`) khi gặp `SecurityError` cross-origin.
   - **SSE Streaming (`streamGenerateContent?alt=sse` + NDJSON gọn)**: tắt thinking overhead (`thinkingBudget: 0`), nén 900px Grayscale JPEG `0.72` cho Manga đen trắng / WebP `0.75` cho truyện màu — dịch xong bóng thoại nào là tẩy chữ cũ & hiện chữ mới **tức thì từng bóng thoại** qua `chrome.runtime.Port`.
   - **Khóa cứng 1:1 vào DOM ảnh (Zero-Lag khi cuộn)**: neo `<canvas>` Retina trực tiếp vào container của ảnh với `getPaintedImageRect` (chuẩn xác `object-fit: contain/cover/padding`), không trôi lệch khi cuộn nhanh hay zoom.
   - **Tẩy sạch 100% chữ cũ (Smart Pixel-Aware Inpainting)**: Bounded Flood-Fill / Contour Masking xóa sạch chữ trong bóng thoại nhưng giữ nguyên viền đen/gai nhọn; Edge-Color Patch + viền chữ dày `3.5–4.5px` cho chữ nổi/`SFX` trên nền tranh.
   - **Ấn dịch là dịch hết toàn chương**: tự kích nạp ảnh lazy-load, chạy song song đa luồng (`3–6` luồng tự mở rộng theo số API Key), ưu tiên trang đang xem và tự đẩy ưu tiên khi bạn cuộn nhảy trang.
   - **Thoại tự nhiên chuẩn nhóm dịch & Font tiếng Việt nhúng sẵn (`Nunito` + `Mali`)**: thuật toán ngắt dòng cân bằng oval (không bẻ cột 1 từ/dòng), Rolling Context 10 câu gần nhất & khóa xưng hô theo bộ truyện, lưu **IndexedDB** (`0ms` khi mở lại).

2. **Dịch văn bản mọi trang web & Light Novel**
   - Hỗ trợ **100+ ngôn ngữ** kèm ô tìm kiếm nhanh.
   - Chế độ **Song ngữ (Bilingual)** (có nút đọc TTS + Copy) và **Thay thế gốc (Replace)** (bảo toàn thẻ `<a>`, `<strong>`, `<em>`, `<span>`, khôi phục gốc 1 chạm).
   - Hỗ trợ SPA/cuộn vô hạn (X/Twitter, Facebook, Reddit, GitHub, Syosetu, Royal Road…).

3. **Công cụ dịch nhanh & Thanh Dock nổi (Shadow DOM)**
   - **Bôi đen văn bản** → icon nổi → dịch nhanh, **Giải thích ngữ pháp bằng Gemini**, **Đọc phát âm (Web Speech API)**, **Copy**.
   - **Hover Translate**: giữ `Alt` + di chuột vào đoạn văn.
   - **Input Translator**: nhấn `Alt + Q` ngay trong ô nhập liệu (`input`/`textarea`/`contenteditable`).
   - **Menu chuột phải**: dịch **bất kỳ tấm ảnh nào** (meme, infographic, ảnh trên mạng xã hội), dịch đoạn bôi đen, hoặc dịch cả trang.

4. **Tối ưu tốc độ & chống lỗi HTTP 429**
   - Hỗ trợ nhập **nhiều Gemini API Key miễn phí** để **tự động xoay vòng (Auto Key Rotation)** khi gặp `429`/quá tải, kèm **Exponential Backoff + Jitter**.
   - Truyền API Key an toàn qua header **`x-goog-api-key`** (không lộ trên URL).
   - Mặc định **`gemini-3.5-flash-lite`** (hỗ trợ tải động danh sách model trực tiếp từ Google API `/v1beta/models`, tự động di chuyển cấu hình model cũ & tự động fallback khi gặp `HTTP 404`, cộng thêm ô nhập tay model tùy chỉnh).

---

## 1. Cách lấy 2–3 Gemini API Key miễn phí (Google AI Studio)

1. Truy cập [Google AI Studio — API Keys](https://aistudio.google.com/apikey) và đăng nhập bằng tài khoản Google.
2. Nhấn **Create API key** → tạo key mới (key có thể bắt đầu bằng `AQ.` hoặc `AIza`).
3. Để đọc truyện dài mượt hơn không lo chạm giới hạn phút (RPM) của gói Free, bạn có thể tạo 2–3 project miễn phí trên Google AI Studio (mỗi project 1 key).
4. Mở **Options (Cài đặt)** của tiện ích → mục **API Keys & Model** → dán từng key vào → bấm **+ Thêm Key** → bấm **Test Key** để kiểm tra kết nối & độ trễ (ms).

> **Bảo mật**: Không bao giờ chia sẻ hoặc commit API Key của bạn lên GitHub công khai. Extension chỉ lưu key cục bộ trên máy bạn trong `chrome.storage.local`.

---

## 2. Cách cài đặt Extension (Chrome / Edge / Brave / Cốc Cốc)

1. Mở trình duyệt và truy cập:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
   - Cốc Cốc: `coccoc://extensions`
2. Bật công tắc **Developer mode (Chế độ dành cho nhà phát triển)** ở góc trên bên phải.
3. Nhấn **Load unpacked (Tải tiện ích đã giải nén)**.
4. Chọn đúng thư mục `wipe-gemini-free-extension` (thư mục chứa file `manifest.json`).
5. Ghim biểu tượng **Wipe Gemini** lên thanh công cụ, bấm biểu tượng ⚙ để mở Options và nhập API Key.

---

## 3. Hướng dẫn sử dụng & Bảng phím tắt

- **Đọc truyện tranh**: Mở bất kỳ chương truyện nào → bấm icon Wipe Gemini → bật **Dịch Ảnh Truyện (Comic Mode)** (hoặc nhấn `Alt + C`). Lướt xuống tới đâu bản dịch sẽ tự động hiện tới đó.
- **Đổi kiểu ô chữ**: Chọn ngay trên Popup hoặc Thanh Dock nổi:
  - `Auto`: Manga đen trắng tự dùng `Wipe` giữ viền, Manhwa màu tự dùng `Cổ điển`.
  - `Wipe`: Xóa chữ giữ viền bong bóng / gai nhọn.
  - `Cổ điển`: Hộp nền bo tròn đồng nhất.
  - `Gọn`: Pill phụ đề nhỏ, đỡ che tranh.
- **Khóa xưng hô bộ truyện**: Bấm nút **`NV`** trên thanh Dock nổi (hoặc tab **Hồ sơ NV** trong Popup), thêm tên nhân vật và cặp xưng hô (`ta/ngươi`, `anh/em`…) rồi bấm **Lưu & Áp dụng ngay**.

| Phím tắt | Tác dụng |
|---|---|
| `Alt + C` | Bật / Tắt chế độ Dịch Ảnh Truyện (Comic Mode) |
| Giữ `Alt` | Tạm ẩn lớp dịch để soi tranh gốc (thả tay hiện lại ngay) |
| `Alt` + Di chuột | Dịch nhanh đoạn văn dưới con trỏ chuột |
| `Alt + Q` | Dịch trực tiếp nội dung trong ô `<input>` / `<textarea>` / `contenteditable` |
| `Esc` | Đóng popup dịch nhanh / tooltip |

---

## 4. Chạy bộ kiểm thử tự động (Node.js)

```bash
cd wipe-gemini-free-extension
npm test
```

Bộ test kiểm tra hợp lệ `manifest.json` MV3, cú pháp toàn bộ file JS, bảo mật (không `eval`, không inline script, không lộ API key), thuật toán cắt lát Webtoon, tự căn cỡ chữ nhị phân, hàng đợi ưu tiên, xoay vòng API key 429, gom lô văn bản, Rolling Context Buffer và bộ parser JSON chịu lỗi.
