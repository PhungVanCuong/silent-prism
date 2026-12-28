# Wipe Gemini Free v2.0.0 — Chuyên Dịch Truyện Tranh Siêu Tốc & Audio Chị Google Song Ngữ (100% Free)

Chrome Extension **Manifest V3** hoàn toàn miễn phí (`FREE • 0 XU · BYOK`), **không cần đăng nhập, không giới hạn**, tập trung **100% chuyên dịch truyện tranh** (Manga, Manhwa, Manhua, Webtoon, Comic) và **Zero-Footprint tuyệt đối** trên mọi trang web thường.

---

## Tính năng cốt lõi

1. **100% Clean Browsing (Zero-Footprint trên web thường)**
   - Đã gỡ bỏ hoàn toàn chế độ dịch web thường, popup bôi đen chữ, nút tròn `"W"`, hộp `"Đang dịch..."`, Hover & Input Translate.
   - Không tiêm bất kỳ script, DOM hay event listener nào lên trang web cho tới khi bạn chủ động bấm **Dịch Ảnh Truyện** trên đúng tab truyện đó. Bấm Tắt là dọn sạch 100%.

2. **Dịch Tuần Tự Nghiêm Ngặt Từ Trên Xuống Dưới (`Index 0 → N-1`) — Không Bỏ Sót**
   - Sắp xếp toàn bộ ảnh truyện theo tọa độ dọc thực tế từ trên xuống dưới, tự động kích nạp tất cả ảnh lazy-load (`loading="eager"`, `data-src`/`data-original`/`data-lazy-src`/`data-url`/`data-srcset`) ngay khi bật mà **không cần lướt xuống**.
   - **Cửa sổ trượt song song** (`SequentialSlidingWindowQueue`): mặc định `3` luồng (1 Key) → tự mở rộng tối đa `6` luồng (nhiều Key), tiền xử lý sẵn `i+1..i+3` trong bộ nhớ.
   - **Zero-Skip trên Manhwa/Webtoon nền tối & ảnh dài**: cắt lát chuẩn `1300px` với vùng gối `200px` (`height > 1500px`, khử trùng IoU `> 0.45`), bỏ bộ lọc bỏ sót ảnh nền tối, tự động chạy **Auto-Verify Pass** dịch bù nếu còn sót ảnh.

3. **Khung Vàng Định Vị (`#FACC15`) & Tẩy Bóng Tròn Sạch Đẹp**
   - Viền vàng phát sáng khi đang dịch + khung vàng & mũi tên chỉ thẳng vào từng bóng thoại đang dịch (`⚡ Đang dịch`, mờ dần sau `1.2s`) và bóng thoại đang đọc Audio (`🔊 Đang đọc`).
   - **Tẩy bóng tròn không tràn hộp xám**: áp dụng Interior Flood-Fill + Inscribed Ellipse Clipping ở cả chế độ `Wipe` và `Cổ điển`, giữ nguyên 100% đường viền bóng thoại và nền tranh.
   - Font **Baloo 2 ExtraBold** + **Nunito** + **Mali** nhúng sẵn chuẩn dấu tiếng Việt.

4. **Audio "Chị Google" Song Ngữ Đa Ngôn Ngữ (`1.0x – 3.0x`) + Camera Lia Mượt 60fps**
   - **Tầng 1 (Chính)**: Giọng **Chị Google thật** tải trực tiếp qua Service Worker (`translate.google.com/translate_tts`), cắt câu `<= 160` ký tự, **pre-fetch sẵn 2–3 bóng thoại kế tiếp** chuyển câu `0ms`, phát qua `HTMLAudioElement` với `preservesPitch = true` giữ giọng trong trẻo ngay cả ở `2x–3x`.
   - **Tầng 2 (Fallback)**: Tự chuyển mượt sang `speechSynthesis` (`Google Tiếng Việt`, `Google US English`, `HoaiMy`, `Aria`) khi offline/giới hạn mạng.
   - **4 chế độ đọc**: `Tiếng Việt`, `Song ngữ: Gốc → Việt` (nghỉ `220ms`), `Song ngữ: Việt → Gốc`, `Chỉ ngôn ngữ gốc` (hỗ trợ Anh, Nhật, Hàn, Trung, Pháp, Tây Ban Nha… + nhận diện câu pha trộn Việt–Anh).
   - **Smooth Camera Controller (`requestAnimationFrame` + `EaseInOutCubic`)**: tự động lia êm đưa bóng thoại vào vùng 40% chiều cao màn hình, bỏ qua micro-scroll `< 60px`, tự dừng ngay nếu người dùng lăn chuột.

---

## 1. Lấy Gemini API Key miễn phí

1. Bấm link: [🔑 Lấy API Key Gemini miễn phí tại Google AI Studio ↗](https://aistudio.google.com/app/api-keys)
2. Tạo 1–3 key miễn phí (hỗ trợ cả `AQ.` và `AIza`), mở **Cài đặt (⚙)** → dán vào mục **API Keys & Model** → bấm **Test Key**.

## 2. Cài đặt & Reload trên Chrome

1. Mở `chrome://extensions` → bật **Developer mode** → chọn **Load unpacked** vào thư mục `wipe-gemini-free-extension` (hoặc bấm **Reload ↻**).
2. Mở trang truyện (hoặc chọn nhanh từ **16 nền tảng** trong Popup) → bấm bật **Dịch Ảnh Truyện**.

## 3. Chạy kiểm thử tự động

```bash
cd wipe-gemini-free-extension
npm test
```
