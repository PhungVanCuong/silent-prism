# Wipe Gemini Free — Dịch Truyện Tranh & Mọi Trang Web (100% Miễn Phí)

Chrome Extension **Manifest V3** hoàn toàn miễn phí, **không cần đăng nhập, không giới hạn, không paywall/credit**, chạy trực tiếp bằng **Google Gemini API Key miễn phí** do người dùng tự nhập (hỗ trợ cả key định dạng mới `AQ.` và cũ `AIza`).

> Báo cáo phân tích sản phẩm bằng công cụ `morluto/rea` được lưu tại [ANALYSIS.md](./ANALYSIS.md).

---

## Tính năng nổi bật

1. **Dịch ảnh truyện tranh siêu tốc ("lướt tới đâu dịch tới đó")**
   - Hỗ trợ **Manga, Manhwa, Manhua, Webtoon, Comic** trên mọi trang web (kể cả ảnh lazy-load `data-src`, `data-original`, `srcset`, `<canvas>`).
   - **Viewport-First + Smart Preloading**: ưu tiên dịch ngay ảnh đang hiển thị và âm thầm tải trước 1–3 ảnh kế dưới; tự hủy/hạ ưu tiên nếu bạn cuộn lướt nhanh qua.
   - **Webtoon Smart Slicing**: tự cắt lát ảnh dài (`height > 1800px` hoặc tỷ lệ `> 2.2`) có vùng gối `overlap 120px`, ghép tọa độ `box_2d` chuẩn xác và lọc trùng bóng thoại ở mép cắt.
   - **Smart Wipe giữ nguyên viền bong bóng**: tự lấy mẫu màu nền, giữ đường viền răng cưa/đuôi thoại cho Manga đen trắng, dùng nền mềm cho Manhwa/Webtoon màu, và viền chữ đậm (`stroke + shadow`) cho hiệu ứng âm thanh `SFX`.
   - **Khóa xưng hô xuyên suốt bộ truyện**: Rolling Context Buffer (14 câu thoại gần nhất) + Hồ sơ nhân vật/xưng hô lưu cục bộ theo từng bộ truyện (`ta/ngươi`, `anh/em`, `mày/tao`…).
   - **Cache IndexedDB không giới hạn (`unlimitedStorage`)**: cuộn ngược lại hoặc F5 hiển thị bản dịch tức thì (`0ms`, `0 API call`).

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
   - Mặc định `gemini-2.5-flash`, hỗ trợ đổi nhanh `gemini-2.5-flash-lite`, `gemini-2.0-flash`, hoặc model tùy chỉnh.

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
