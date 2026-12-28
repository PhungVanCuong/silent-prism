# silent-prism

Kho mã nguồn chứa Chrome Extension **Wipe Gemini Free** ([`wipe-gemini-free-extension/`](./wipe-gemini-free-extension/)) — tiện ích mở rộng Manifest V3 **100% miễn phí, không giới hạn, không cần đăng nhập**, sử dụng Google Gemini API (BYO API Key) để:

- **Dịch ảnh truyện tranh (Manga, Manhwa, Manhua, Webtoon, Comic)** theo cơ chế *"lướt tới đâu dịch tới đó"* — nhận diện bong bóng thoại, Smart Wipe giữ viền, tự căn cỡ chữ và khóa xưng hô xuyên suốt bộ truyện.
- **Dịch văn bản mọi trang web (100+ ngôn ngữ)** ở chế độ Song ngữ hoặc Thay thế gốc, kèm bôi đen giải thích ngữ pháp, TTS, Hover `Alt`, Input `Alt+Q` và menu chuột phải cho mọi tấm ảnh.

## Bắt đầu nhanh

- Xem hướng dẫn chi tiết bằng tiếng Việt: [`wipe-gemini-free-extension/README.md`](./wipe-gemini-free-extension/README.md)
- Xem báo cáo phân tích bằng công cụ `morluto/rea`: [`wipe-gemini-free-extension/ANALYSIS.md`](./wipe-gemini-free-extension/ANALYSIS.md)
- Nạp trực tiếp thư mục `wipe-gemini-free-extension` vào `chrome://extensions` bằng **Load unpacked**.

## Kiểm thử

```bash
cd wipe-gemini-free-extension
npm test
```

> **Lưu ý bảo mật**: Không commit Gemini API Key hoặc file `.env` lên repository. Hãy nhập key trực tiếp trong trang **Options** của extension để lưu cục bộ trên máy bạn.
