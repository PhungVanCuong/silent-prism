# FUMETTO_UI_SPEC.md — Đặc Tả Giao Diện Android Chuẩn Fumetto (v2.1.0 · Material 3 Touch-First)

> Tài liệu tổng quan dự án & link tải chính thức xem tại [README.md gốc](../README.md) và [README-ANDROID.md](./README-ANDROID.md).

## 1. Khảo sát tham chiếu (`https://fumetto.pages.dev/vi/app/#android` & `fumetto-0.1.0-202612281814.apk`)
- **Triết lý thiết kế Fumetto**:
  - *"Đọc mọi bộ trong một app — trình duyệt và tủ truyện cho người đọc manga, manhwa, manhua."*
  - **Local-First & Zero Distraction**: chặn quảng cáo tích hợp sẵn, nhớ chính xác vị trí đang đọc, dịch thoại trực tiếp trong tranh bằng tiếng Việt, hỗ trợ chuyển đổi linh hoạt giữa nhiều nguồn truyện và nhiều công cụ dịch.
  - **Typography & Bề mặt sạch sẽ**: sử dụng nền tối sâu dễ chịu mắt đọc đêm (`#0B0E14` / AMOLED `#000000` / Light `#F8FAFC`), thẻ bo tròn lớn (`16–20dp`), đường viền mỏng tinh tế, độ tương phản cao, icon vector đồng nhất.

## 2. Hệ màu Material 3 / Fumetto (3 Chế độ Giao diện)
| Thành phần | Dark (Mặc định) | AMOLED Black | Light |
| :--- | :--- | :--- | :--- |
| Nền chính (`bg_primary`) | `#0B0E14` | `#000000` | `#F4F6FA` |
| Bề mặt thẻ (`card_surface`) | `#131926` | `#0B0E14` | `#FFFFFF` |
| Toolbar đục đặc (`toolbar_solid`) | `#0E131D` | `#000000` | `#FFFFFF` |
| Viền mảnh (`border_subtle`) | `rgba(255,255,255,0.08)` | `rgba(255,255,255,0.10)` | `rgba(15,23,42,0.10)` |
| Màu nhấn chính (Dịch / Free) | `#10B981` (Emerald) | `#10B981` | `#059669` |
| Màu nhấn phụ (Cảnh báo / Active) | `#FACC15` (Amber Yellow) | `#FACC15` | `#CA8A04` |

## 3. Khắc phục triệt để lỗi Toolbar che ô tìm kiếm Google & đầu trang Web
- **Nguyên nhân lỗi cũ**: `activity_reader.xml` đặt `reader_top_bar` nằm đè (`overlay`) trong `FrameLayout` lên trên `webview_reader`. Khi mở `google.com` hoặc bất kỳ web truyện nào, logo Google và ô nhập tìm kiếm bị che lấp 100% dưới thanh Toolbar + Status Bar.
- **Kiến trúc Layout mới bắt buộc (`ConstraintLayout` tách lớp tuyệt đối)**:
  1. `topToolbarContainer`: nền đục đặc `#0E131D`, neo `top_toTopOf="parent"`, `paddingTop` lấy động chính xác từ `WindowInsetsCompat.Type.statusBars().top`.
  2. Gồm **Native Omnibox Bar** (thanh địa chỉ / tìm kiếm Google trực tiếp với nút `×` và bộ đếm Chặn quảng cáo `🛡 0`) + **Thanh điều khiển gọn** (`Home`, `Back`, `Forward`, `Reload`, nút nổi bật `Dịch truyện`, `★`, `Desktop/Mobile`, `⛶ Toàn màn hình`, `⚙`).
  3. `webview_reader`: bắt buộc neo **`layout_constraintTop_toBottomOf="@id/topToolbarContainer"`** và `layout_constraintBottom_toBottomOf="parent"`, áp dụng insets `systemBars() or ime()` + `adjustResize`.
  4. **Chế độ Duyệt Web vs Đọc Toàn Màn Hình**: Khi chưa bật chế độ toàn màn hình (`immersiveMode == false`), Toolbar luôn cố định phía trên WebView — không bao giờ che dù 1 pixel của trang web. Chỉ khi người dùng bật `⛶` Toàn màn hình, `topToolbarContainer` thu gọn hẳn (`View.GONE`), chạm vùng giữa màn hình (Center Tap) hiện lại ngay.

## 4. Điều Hướng Đáy 4 Tab Chuẩn Fumetto
1. **Khám phá (Home)**: Ô tìm kiếm/URL lớn, thẻ trạng thái AI Provider & Key, bộ lọc nhanh + lưới 2 cột 16 nền tảng truyện/tiểu thuyết (`Wipe`, `Gộp 4`, `TTS`), thẻ `1.1.1.1 WARP / DNS`.
2. **Thư viện (Library)**: Đọc tiếp gần đây + Yêu thích (Bookmark).
3. **Nền tảng AI (AI Hub)**: Quản lý 14+ hãng Chat AI, phân loại rõ `🆓 MIỄN PHÍ` / `💳 TRẢ PHÍ`, link lấy Key, link check hạn mức, nút kiểm tra số dư trực tiếp và Bảng thống kê sử dụng theo từng con AI.
4. **Cài đặt (Settings)**: Chế độ giao diện (Dark / AMOLED / Light), Chặn quảng cáo kiểu Cốc Cốc + Whitelist, Phối màu 8 ô Live Preview, Audio Chị Google, Sao lưu JSON SAF, Kiểm tra cập nhật `.apk` GitHub Releases.

## 5. Trình Đọc Truyện Touch-First
- Viên thuốc nổi hít mép (`Edge Floating Pill`) chỉ xuất hiện khi đang bật dịch truyện.
- Bảng trượt đáy (`Bottom Sheet`) thao tác 1 ngón cái:
  - Hàng 1: `Bật/Tắt Dịch`, `👁 Soi gốc`, `▶ Dịch tiếp`, `📸 Quét`.
  - Hàng 2: 4 chế độ `Auto | Wipe | Cổ điển | Gọn`.
  - Hàng 3: Audio Chị Google `1.0x–3.0x` (`T→P / P→T / Auto`).
  - Hàng 4: `👤 NV`, `⚠ Ảnh lỗi`, `🤖 Đổi AI`, `🌙 Lọc đêm / Khóa xoay`.
