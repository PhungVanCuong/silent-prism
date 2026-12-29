# Wipe AI Free — Chrome Extension (Manifest V3)

> Tài liệu đầy đủ cho cả **Chrome Extension PC** và **Ứng dụng Android `.APK`** (kèm sơ đồ hướng dẫn trực quan) xem tại [README.md gốc](../README.md).

Chrome Extension **Manifest V3** hoàn toàn miễn phí (**100% Free · BYOK · Không cần tài khoản**), tập trung **100% chuyên dịch truyện tranh** (Manga, Manhwa, Manhua, Webtoon, Comic) và **Zero-Footprint tuyệt đối** khi lướt các trang web thường.

---

## 1. Tải nhanh & Cài đặt trên PC (Chrome / Edge / Brave / Cốc Cốc)

- **Tải bản đóng gói sạch mới nhất (`.zip`):** [`chrome-extension-latest.zip`](https://github.com/PhungVanCuong/silent-prism/releases/latest/download/chrome-extension-latest.zip)
- **Trang phát hành đầy đủ:** [GitHub Releases](https://github.com/PhungVanCuong/silent-prism/releases/latest)

**Cách cài đặt:**
1. Giải nén `chrome-extension-latest.zip` (hoặc dùng trực tiếp thư mục `wipe-AI-free-extension/` nếu bạn clone mã nguồn).
2. Mở `chrome://extensions` → bật **Developer mode** → bấm **Load unpacked** → chọn thư mục chứa `manifest.json`.
3. Ghim biểu tượng **Wipe AI Free** lên thanh công cụ trình duyệt.

---

## 2. Tính năng cốt lõi (Phiên bản `v2.4.0`)

1. **Zero-Footprint tuyệt đối trên web thường (Strict Opt-In):**
   - Đã loại bỏ hoàn toàn chế độ dịch văn bản bôi đen/web thường. Không chèn DOM, Shadow DOM hay sự kiện chuột lên bất kỳ trang web nào khi bạn chưa bấm **Dịch Ảnh Truyện**.
2. **Kho Đa Nền Tảng AI Hợp Nhất (`UniversalKeyPoolManager` — 18 Hãng AI • 62 Model • 112 Ngôn ngữ):**
   - Hỗ trợ Google Gemini (cả Key mới `AQ.` lẫn cũ `AIza`), Groq, OpenRouter, GitHub Models, Zhipu GLM, SiliconFlow, Mistral, Qwen, Together, Cohere, ChatGPT, Claude, DeepSeek, Grok, Perplexity, Fireworks, Ollama/LM Studio offline và Key Proxy mua ngoài.
   - Khung dán đa Key tự điền sẵn `Model AI đề xuất` & `Base URL đề xuất`, **Danh sách toàn bộ Key trực tiếp**, nút **`⚡ Check tất cả Key`** song song (`concurrency = 3`), nút **`📂 Hiện/Ẩn tất cả mục`** và giao diện **Balanced Dark / Soft Paper Light** (Zero-FOUC `0ms`, tải Options `< 30ms`).
3. **Dịch Tuần Tự Từ Trên Xuống Dưới & Khử Đè Chữ 100%:**
   - Tự kích nạp ảnh Lazy-Load (`loading="eager"`, `data-src`…), cắt lát Manhwa `1300px` gối `200px`, gộp 4 lát Turbo, SSE Streaming hiện chữ ngay từng ô thoại (`< 50ms`).
   - 1 ảnh = duy nhất 1 Canvas khóa cứng 1:1 khi cuộn, Atomic Redraw 2 Pass, `SmartBubbleInteriorSnap`, khóa nguyên từ tiếng Việt (không bẻ `kh/ô/ng`), làm sạch `\N`/`\n`, không vẽ khung nền mờ che hình cho SFX.
4. **Phối Màu & Tương Phản Tự Động (`AdaptiveColorEngine`):**
   - Nền trắng chữ đen `#111111`, nền đen chữ vàng `#FFE600` viền đen `#09090B`, tự nhận diện bóng viền gai đen ruột trắng, chuyển tức thì `Auto / Wipe / Cổ điển / Gọn` (`0 API call`) + Live Preview 8 ô.
5. **Chặn Quảng Cáo 6 Nhóm Chuẩn AdGuard:**
   - Lọc quảng cáo cơ bản, bộ lọc Việt Nam, xóa tham số theo dõi (`utm_*`, `fbclid`, `gclid`), ẩn phiền toái, chặn pop-under/redirect, bảo vệ vùng truyện, công cụ **Element Picker**, **Whitelist** và **Nhật ký lọc**.
6. **Audio "Chị Google" Song Ngữ (`1.0x – 3.0x`) + Camera Lia 60fps:**
   - 4 chế độ (`Tiếng Việt`, `Gốc → Việt`, `Việt → Gốc`, `Chỉ gốc`), chọn hướng đọc `T→P` / `P→T` / `Auto`, đọc chuẩn từ viết tắt (`EXP`, `Lv.`, `HP`, `MP`, `CEO`…) và tự chuyển giọng cho tên riêng đa ngôn ngữ.

---

## 3. Lấy API Key miễn phí

1. Truy cập [Google AI Studio — API Keys](https://aistudio.google.com/app/api-keys) để tạo API Key miễn phí (có thể kết hợp thêm Key miễn phí từ [Groq](https://console.groq.com/keys), [OpenRouter](https://openrouter.ai/keys), [Zhipu GLM](https://open.bigmodel.cn/usercenter/apikeys)).
2. Mở **Cài đặt (⚙)** → dán hàng loạt Key vào **Universal Key Pool** → bấm **Test toàn bộ Key**.

---

## 4. Chạy kiểm thử tự động

```bash
cd wipe-AI-free-extension
npm test
```

---

**Tác giả:** Phùng Văn Cường · `cuongphung1810@gmail.com` · Giấy phép [MIT](../LICENSE)
