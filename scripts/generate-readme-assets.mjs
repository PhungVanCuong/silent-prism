#!/usr/bin/env node
/**
 * Visual Guide & Documentation Asset Generator (`scripts/generate-readme-assets.mjs`)
 * Generates 7 crisp, self-contained high-resolution SVG visual guides inside `./docs/images/`
 * accurately reflecting the real Chrome Extension + Android Fumetto UI and synced `version.json`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "docs", "images");
fs.mkdirSync(OUT_DIR, { recursive: true });

const versionMeta = JSON.parse(fs.readFileSync(path.join(ROOT, "version.json"), "utf8"));
const VER = `v${versionMeta.version}`;
const REPO = versionMeta.repo || "PhungVanCuong/silent-prism";
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";

function writeSvg(name, content) {
  const full = path.join(OUT_DIR, name);
  fs.writeFileSync(full, content.trim() + "\n", "utf8");
  const kb = (fs.statSync(full).size / 1024).toFixed(1);
  console.log(`[generate-readme-assets] Created docs/images/${name} (${kb} KB)`);
}

// ============================================================================
// 1. banner-hero.svg
// ============================================================================
writeSvg(
  "banner-hero.svg",
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 420" width="1200" height="420">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#070B12"/>
      <stop offset="50%" stop-color="#0D1726"/>
      <stop offset="100%" stop-color="#091C19"/>
    </linearGradient>
    <linearGradient id="em" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#10B981"/>
      <stop offset="100%" stop-color="#34D399"/>
    </linearGradient>
    <linearGradient id="amb" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#F59E0B"/>
      <stop offset="100%" stop-color="#FDE047"/>
    </linearGradient>
    <radialGradient id="glow1" cx="18%" cy="22%" r="45%">
      <stop offset="0%" stop-color="#10B981" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="#10B981" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glow2" cx="85%" cy="78%" r="45%">
      <stop offset="0%" stop-color="#F59E0B" stop-opacity="0.20"/>
      <stop offset="100%" stop-color="#F59E0B" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="420" rx="22" fill="url(#bg)"/>
  <rect width="1200" height="420" rx="22" fill="url(#glow1)"/>
  <rect width="1200" height="420" rx="22" fill="url(#glow2)"/>
  <rect x="2" y="2" width="1196" height="416" rx="20" fill="none" stroke="#1E3A34" stroke-width="2"/>

  <!-- Top Badges -->
  <rect x="52" y="42" width="102" height="30" rx="15" fill="#065F46" stroke="#34D399" stroke-width="1.2"/>
  <text x="103" y="62" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="13.5" font-weight="800">${VER}</text>

  <rect x="166" y="42" width="214" height="30" rx="15" fill="#1E293B" stroke="#475569" stroke-width="1.2"/>
  <text x="273" y="62" text-anchor="middle" fill="#FDE047" font-family="${FONT}" font-size="13" font-weight="700">100% MIỄN PHÍ • KHÔNG ĐĂNG NHẬP</text>

  <rect x="392" y="42" width="248" height="30" rx="15" fill="#1E293B" stroke="#10B981" stroke-width="1.2"/>
  <text x="516" y="62" text-anchor="middle" fill="#A7F3D0" font-family="${FONT}" font-size="13" font-weight="700">CHROME EXTENSION PC + ANDROID APK</text>

  <!-- Main Title -->
  <text x="52" y="138" fill="#F8FAFC" font-family="${FONT}" font-size="48" font-weight="900" letter-spacing="-0.5">Wipe AI Free</text>
  <text x="52" y="180" fill="#34D399" font-family="${FONT}" font-size="21.5" font-weight="700">Dịch Truyện Tranh Siêu Tốc 18 AI (62 Model) • Wipe Giữ Viền • Audio Chị Google 1x–3x</text>
  <text x="52" y="212" fill="#CBD5E1" font-family="${FONT}" font-size="15.5">Manga • Manhwa • Manhua • Webtoon • Comic — Chạy trực tiếp bằng API Key của bạn (BYOK), chặn QC AdGuard 6 nhóm</text>

  <!-- 4 Pillar Cards -->
  <g transform="translate(52, 246)">
    <rect width="260" height="122" rx="14" fill="#111827" stroke="#23354F" stroke-width="1.5"/>
    <text x="18" y="34" fill="#34D399" font-family="${FONT}" font-size="15" font-weight="800">⚡ 18+ AI Key Pool</text>
    <text x="18" y="60" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">Gemini, Groq, OpenRouter,</text>
    <text x="18" y="80" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">ChatGPT, Claude, Proxy...</text>
    <text x="18" y="102" fill="#94A3B8" font-family="${FONT}" font-size="11.5">Chạy song song • Failover 0ms</text>
  </g>

  <g transform="translate(328, 246)">
    <rect width="260" height="122" rx="14" fill="#111827" stroke="#23354F" stroke-width="1.5"/>
    <text x="18" y="34" fill="#FDE047" font-family="${FONT}" font-size="15" font-weight="800">🎨 Wipe Giữ Viền 1:1</text>
    <text x="18" y="60" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">Khử đè chữ 100% + ctx.clip</text>
    <text x="18" y="80" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">Khóa nguyên từ tiếng Việt</text>
    <text x="18" y="102" fill="#94A3B8" font-family="${FONT}" font-size="11.5">Nền đen chữ vàng #FFE600</text>
  </g>

  <g transform="translate(604, 246)">
    <rect width="260" height="122" rx="14" fill="#111827" stroke="#23354F" stroke-width="1.5"/>
    <text x="18" y="34" fill="#38BDF8" font-family="${FONT}" font-size="15" font-weight="800">🔊 Audio Chị Google</text>
    <text x="18" y="60" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">Song ngữ 4 chế độ • 1x–3x</text>
    <text x="18" y="80" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">Chọn hướng T→P / P→T</text>
    <text x="18" y="102" fill="#94A3B8" font-family="${FONT}" font-size="11.5">Camera lia mượt 60fps</text>
  </g>

  <g transform="translate(880, 246)">
    <rect width="268" height="122" rx="14" fill="#111827" stroke="#23354F" stroke-width="1.5"/>
    <text x="18" y="34" fill="#F472B6" font-family="${FONT}" font-size="15" font-weight="800">🛡 AdGuard + Auto-Update</text>
    <text x="18" y="60" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">Chặn QC 6 nhóm &amp; xóa UTM</text>
    <text x="18" y="80" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">Toolbar Android 1 hàng Fumetto</text>
    <text x="18" y="102" fill="#94A3B8" font-family="${FONT}" font-size="11.5">APK tự báo cập nhật GitHub</text>
  </g>

  <!-- Right decorative mini preview badge -->
  <g transform="translate(880, 38)">
    <rect width="268" height="176" rx="16" fill="#0F172A" stroke="#334155" stroke-width="1.5"/>
    <rect x="14" y="14" width="240" height="32" rx="16" fill="#1E293B"/>
    <text x="28" y="35" fill="#94A3B8" font-family="${FONT}" font-size="11.5">🔍 mangaplus.shueisha.co.jp</text>
    <rect x="196" y="19" width="52" height="22" rx="11" fill="#065F46"/>
    <text x="222" y="34" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="10.5" font-weight="800">🛡 14</text>
    <rect x="14" y="58" width="114" height="50" rx="10" fill="url(#em)"/>
    <text x="71" y="80" text-anchor="middle" fill="#052E16" font-family="${FONT}" font-size="12" font-weight="900">CHROME PC</text>
    <text x="71" y="97" text-anchor="middle" fill="#052E16" font-family="${FONT}" font-size="10.5" font-weight="700">Extension .ZIP</text>
    <rect x="140" y="58" width="114" height="50" rx="10" fill="url(#amb)"/>
    <text x="197" y="80" text-anchor="middle" fill="#09090B" font-family="${FONT}" font-size="12" font-weight="900">ANDROID APP</text>
    <text x="197" y="97" text-anchor="middle" fill="#09090B" font-family="${FONT}" font-size="10.5" font-weight="700">Cài thẳng .APK</text>
    <rect x="14" y="120" width="240" height="40" rx="10" fill="#1E293B" stroke="#475569"/>
    <text x="134" y="144" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="11.5" font-weight="700">github.com/${REPO}</text>
  </g>
</svg>`
);

// ============================================================================
// 2. demo-before-after.svg
// ============================================================================
writeSvg(
  "demo-before-after.svg",
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1160 540" width="1160" height="540">
  <rect width="1160" height="540" rx="18" fill="#0B0F19"/>
  <rect x="2" y="2" width="1156" height="536" rx="16" fill="none" stroke="#1F2937" stroke-width="2"/>

  <text x="580" y="40" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="22" font-weight="800">So Sánh Thực Tế: Ảnh Truyện Gốc → Bản Dịch Wipe Giữ Viền &amp; Phối Màu Tự Động</text>

  <!-- LEFT: BEFORE -->
  <g transform="translate(36, 66)">
    <rect width="510" height="440" rx="14" fill="#131B2B" stroke="#475569" stroke-width="1.5"/>
    <rect x="14" y="12" width="218" height="28" rx="14" fill="#334155"/>
    <text x="123" y="31" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="12.5" font-weight="800">TRƯỚC KHI DỊCH (BẢN GỐC)</text>

    <!-- Comic page artwork mock -->
    <rect x="18" y="50" width="474" height="372" rx="10" fill="#CBD5E1"/>
    <!-- Dark panel top-right -->
    <rect x="258" y="60" width="224" height="174" rx="6" fill="#0F172A"/>
    <!-- Action lines panel bottom -->
    <rect x="28" y="246" width="454" height="166" rx="6" fill="#334155"/>

    <!-- White round speech bubble (original EN) -->
    <ellipse cx="136" cy="144" rx="94" ry="66" fill="#FFFFFF" stroke="#09090B" stroke-width="4"/>
    <text x="136" y="132" text-anchor="middle" fill="#111111" font-family="${FONT}" font-size="15" font-weight="800">THAT'S THE WORK</text>
    <text x="136" y="154" text-anchor="middle" fill="#111111" font-family="${FONT}" font-size="15" font-weight="800">OF A HERO,</text>
    <text x="136" y="176" text-anchor="middle" fill="#111111" font-family="${FONT}" font-size="15" font-weight="800">ALL RIGHT.</text>

    <!-- Pure black dark bubble -->
    <ellipse cx="370" cy="144" rx="94" ry="56" fill="#09090B" stroke="#E2E8F0" stroke-width="2.5"/>
    <text x="370" y="138" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="15" font-weight="800">IT'S ALL OVER</text>
    <text x="370" y="160" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="15" font-weight="800">FOR YOU NOW!</text>

    <!-- RPG Box -->
    <rect x="44" y="266" width="218" height="72" rx="6" fill="#0B192C" stroke="#38BDF8" stroke-width="2.5"/>
    <text x="153" y="294" text-anchor="middle" fill="#7DD3FC" font-family="${FONT}" font-size="14" font-weight="800">[SYSTEM]</text>
    <text x="153" y="320" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="16" font-weight="800">EXP1 【Toyota】</text>

    <!-- SFX on art -->
    <text x="374" y="346" text-anchor="middle" fill="#FFFFFF" stroke="#09090B" stroke-width="6" paint-order="stroke" font-family="${FONT}" font-size="36" font-weight="900" font-style="italic">WHACK!!</text>
  </g>

  <!-- CENTER ARROW -->
  <g transform="translate(556, 250)">
    <circle cx="24" cy="24" r="24" fill="#065F46" stroke="#34D399" stroke-width="2"/>
    <text x="24" y="32" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="24" font-weight="900">→</text>
  </g>

  <!-- RIGHT: AFTER -->
  <g transform="translate(614, 66)">
    <rect width="510" height="440" rx="14" fill="#0D1F1B" stroke="#10B981" stroke-width="2"/>
    <rect x="14" y="12" width="290" height="28" rx="14" fill="#065F46"/>
    <text x="159" y="31" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="12.5" font-weight="800">SAU KHI DỊCH (WIPE GIỮ VIỀN • 1:1)</text>

    <!-- Comic page artwork mock (identical art!) -->
    <rect x="18" y="50" width="474" height="372" rx="10" fill="#CBD5E1"/>
    <rect x="258" y="60" width="224" height="174" rx="6" fill="#0F172A"/>
    <rect x="28" y="246" width="454" height="166" rx="6" fill="#334155"/>

    <!-- White round bubble wiped cleanly inside border (SmartBubbleInteriorSnap) -->
    <ellipse cx="136" cy="144" rx="94" ry="66" fill="#FFFFFF" stroke="#09090B" stroke-width="4"/>
    <text x="136" y="130" text-anchor="middle" fill="#111111" font-family="${FONT}" font-size="15.5" font-weight="800">ĐÚNG LÀ CÔNG</text>
    <text x="136" y="152" text-anchor="middle" fill="#111111" font-family="${FONT}" font-size="15.5" font-weight="800">LAO CỦA ANH</text>
    <text x="136" y="174" text-anchor="middle" fill="#111111" font-family="${FONT}" font-size="15.5" font-weight="800">HÙNG RỒI ĐẤY.</text>

    <!-- Pure black dark bubble -> #FFE600 bright yellow text + #09090B outline! -->
    <ellipse cx="370" cy="144" rx="94" ry="56" fill="#111111" stroke="#E2E8F0" stroke-width="2.5"/>
    <text x="370" y="138" text-anchor="middle" fill="#FFE600" stroke="#09090B" stroke-width="4" paint-order="stroke" font-family="${FONT}" font-size="16" font-weight="900">KẾT THÚC CHO</text>
    <text x="370" y="162" text-anchor="middle" fill="#FFE600" stroke="#09090B" stroke-width="4" paint-order="stroke" font-family="${FONT}" font-size="16" font-weight="900">NGƯƠI RỒI!</text>

    <!-- RPG Box proportional scale -->
    <rect x="44" y="266" width="218" height="72" rx="6" fill="#0B192C" stroke="#38BDF8" stroke-width="2.5"/>
    <text x="153" y="293" text-anchor="middle" fill="#FFE600" font-family="${FONT}" font-size="14" font-weight="800">[HỆ THỐNG]</text>
    <text x="153" y="320" text-anchor="middle" fill="#F0F9FF" font-family="${FONT}" font-size="17" font-weight="800">KN 1 【Toyota】</text>

    <!-- No-Box Stroked SFX directly over artwork (0 ugly rectangle!) -->
    <text x="374" y="346" text-anchor="middle" fill="#FFE600" stroke="#09090B" stroke-width="7" paint-order="stroke" font-family="${FONT}" font-size="38" font-weight="900" font-style="italic">BỤP!!</text>

    <!-- Callout pills at bottom -->
    <rect x="26" y="382" width="144" height="24" rx="12" fill="#065F46"/>
    <text x="98" y="398" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="10.5" font-weight="700">✓ Giữ viền bóng 100%</text>
    <rect x="180" y="382" width="146" height="24" rx="12" fill="#F59E0B"/>
    <text x="253" y="398" text-anchor="middle" fill="#09090B" font-family="${FONT}" font-size="10.5" font-weight="800">✓ Nền đen chữ #FFE600</text>
    <rect x="336" y="382" width="144" height="24" rx="12" fill="#1E293B" stroke="#38BDF8"/>
    <text x="408" y="398" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="10.5" font-weight="700">✓ SFX không khung che</text>
  </g>
</svg>`
);

// ============================================================================
// 3. guide-extension-install.svg
// ============================================================================
writeSvg(
  "guide-extension-install.svg",
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1160 320" width="1160" height="320">
  <rect width="1160" height="320" rx="18" fill="#0B0F19"/>
  <rect x="2" y="2" width="1156" height="316" rx="16" fill="none" stroke="#1E293B" stroke-width="2"/>
  <text x="580" y="42" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="20" font-weight="800">💻 Hướng Dẫn 4 Bước Cài Chrome Extension Trên PC (Chrome / Edge / Brave / Cốc Cốc)</text>

  <!-- Step 1 -->
  <g transform="translate(30, 68)">
    <rect width="256" height="222" rx="14" fill="#111827" stroke="#10B981" stroke-width="1.5"/>
    <circle cx="36" cy="36" r="18" fill="#065F46"/>
    <text x="36" y="42" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="15" font-weight="900">1</text>
    <text x="64" y="41" fill="#34D399" font-family="${FONT}" font-size="15" font-weight="800">Tải File .ZIP</text>
    <rect x="18" y="68" width="220" height="44" rx="10" fill="#065F46"/>
    <text x="128" y="95" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="12.5" font-weight="800">⬇ chrome-extension-latest.zip</text>
    <text x="18" y="138" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">Bấm nút tải trực tiếp ngay</text>
    <text x="18" y="158" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">đầu trang README này để</text>
    <text x="18" y="178" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">nhận bản mới nhất (${VER}).</text>
  </g>

  <!-- Step 2 -->
  <g transform="translate(310, 68)">
    <rect width="256" height="222" rx="14" fill="#111827" stroke="#334155" stroke-width="1.5"/>
    <circle cx="36" cy="36" r="18" fill="#1E293B" stroke="#34D399"/>
    <text x="36" y="42" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="15" font-weight="900">2</text>
    <text x="64" y="41" fill="#F8FAFC" font-family="${FONT}" font-size="15" font-weight="800">Giải Nén Thư Mục</text>
    <rect x="18" y="68" width="220" height="44" rx="10" fill="#1E293B" stroke="#475569"/>
    <text x="128" y="95" text-anchor="middle" fill="#FDE047" font-family="${FONT}" font-size="12.5" font-weight="700">📁 Extract → wipe-AI-free-extension/</text>
    <text x="18" y="138" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">Giải nén ra 1 thư mục cố</text>
    <text x="18" y="158" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">định (bên trong có sẵn file</text>
    <text x="18" y="178" fill="#94A3B8" font-family="${FONT}" font-size="12.5">manifest.json).</text>
  </g>

  <!-- Step 3 -->
  <g transform="translate(590, 68)">
    <rect width="256" height="222" rx="14" fill="#111827" stroke="#334155" stroke-width="1.5"/>
    <circle cx="36" cy="36" r="18" fill="#1E293B" stroke="#34D399"/>
    <text x="36" y="42" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="15" font-weight="900">3</text>
    <text x="64" y="41" fill="#F8FAFC" font-family="${FONT}" font-size="15" font-weight="800">Bật Developer Mode</text>
    <rect x="18" y="68" width="220" height="44" rx="10" fill="#1E293B" stroke="#475569"/>
    <text x="128" y="95" text-anchor="middle" fill="#38BDF8" font-family="${FONT}" font-size="13" font-weight="700">chrome://extensions</text>
    <text x="18" y="138" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">Mở trang quản lý tiện ích,</text>
    <text x="18" y="158" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">gạt công tắc Developer mode</text>
    <text x="18" y="178" fill="#34D399" font-family="${FONT}" font-size="12.5" font-weight="700">ở góc trên bên phải sang BẬT.</text>
  </g>

  <!-- Step 4 -->
  <g transform="translate(870, 68)">
    <rect width="260" height="222" rx="14" fill="#111827" stroke="#F59E0B" stroke-width="1.5"/>
    <circle cx="36" cy="36" r="18" fill="#F59E0B"/>
    <text x="36" y="42" text-anchor="middle" fill="#09090B" font-family="${FONT}" font-size="15" font-weight="900">4</text>
    <text x="64" y="41" fill="#FDE047" font-family="${FONT}" font-size="15" font-weight="800">Load Unpacked</text>
    <rect x="18" y="68" width="224" height="44" rx="10" fill="#F59E0B"/>
    <text x="130" y="95" text-anchor="middle" fill="#09090B" font-family="${FONT}" font-size="13" font-weight="900">📂 Chọn thư mục vừa giải nén</text>
    <text x="18" y="138" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">Bấm Load unpacked → chọn</text>
    <text x="18" y="158" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">thư mục chứa manifest.json →</text>
    <text x="18" y="178" fill="#34D399" font-family="${FONT}" font-size="12.5" font-weight="700">Ghim icon &amp; dán API Key dùng ngay!</text>
  </g>
</svg>`
);

// ============================================================================
// 4. guide-android-install.svg
// ============================================================================
writeSvg(
  "guide-android-install.svg",
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1160 320" width="1160" height="320">
  <rect width="1160" height="320" rx="18" fill="#0B0F19"/>
  <rect x="2" y="2" width="1156" height="316" rx="16" fill="none" stroke="#1E293B" stroke-width="2"/>
  <text x="580" y="42" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="20" font-weight="800">📱 Hướng Dẫn 4 Bước Cài &amp; Tự Động Cập Nhật File .APK Trên Android 7.0+</text>

  <g transform="translate(30, 68)">
    <rect width="256" height="222" rx="14" fill="#111827" stroke="#F59E0B" stroke-width="1.5"/>
    <circle cx="36" cy="36" r="18" fill="#F59E0B"/>
    <text x="36" y="42" text-anchor="middle" fill="#09090B" font-family="${FONT}" font-size="15" font-weight="900">1</text>
    <text x="64" y="41" fill="#FDE047" font-family="${FONT}" font-size="15" font-weight="800">Tải Thẳng File .APK</text>
    <rect x="18" y="68" width="220" height="44" rx="10" fill="#F59E0B"/>
    <text x="128" y="95" text-anchor="middle" fill="#09090B" font-family="${FONT}" font-size="13" font-weight="900">⬇ android-app-latest.apk</text>
    <text x="18" y="138" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">Bấm thẳng nút tải Android</text>
    <text x="18" y="158" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">trên điện thoại — KHÔNG</text>
    <text x="18" y="178" fill="#34D399" font-family="${FONT}" font-size="12.5" font-weight="700">cần giải nén .zip hay máy tính.</text>
  </g>

  <g transform="translate(310, 68)">
    <rect width="256" height="222" rx="14" fill="#111827" stroke="#334155" stroke-width="1.5"/>
    <circle cx="36" cy="36" r="18" fill="#1E293B" stroke="#F59E0B"/>
    <text x="36" y="42" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="15" font-weight="900">2</text>
    <text x="64" y="41" fill="#F8FAFC" font-family="${FONT}" font-size="15" font-weight="800">Mở &amp; Cấp Quyền</text>
    <rect x="18" y="68" width="220" height="44" rx="10" fill="#1E293B" stroke="#475569"/>
    <text x="128" y="95" text-anchor="middle" fill="#38BDF8" font-family="${FONT}" font-size="12" font-weight="700">⚙ Cho phép từ nguồn này</text>
    <text x="18" y="138" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">Chạm file .apk vừa tải →</text>
    <text x="18" y="158" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">bật Cho phép cài ứng dụng</text>
    <text x="18" y="178" fill="#94A3B8" font-family="${FONT}" font-size="12.5">không rõ nguồn gốc → Cài đặt.</text>
  </g>

  <g transform="translate(590, 68)">
    <rect width="256" height="222" rx="14" fill="#111827" stroke="#334155" stroke-width="1.5"/>
    <circle cx="36" cy="36" r="18" fill="#1E293B" stroke="#10B981"/>
    <text x="36" y="42" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="15" font-weight="900">3</text>
    <text x="64" y="41" fill="#F8FAFC" font-family="${FONT}" font-size="15" font-weight="800">Dán API Key 1 Lần</text>
    <rect x="18" y="68" width="220" height="44" rx="10" fill="#065F46"/>
    <text x="128" y="95" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="12.5" font-weight="800">🤖 Tab Kho AI → Dán Key</text>
    <text x="18" y="138" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">KHÔNG cần tạo tài khoản.</text>
    <text x="18" y="158" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">Dán Key miễn phí Gemini /</text>
    <text x="18" y="178" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">Groq / OpenRouter là đọc ngay!</text>
  </g>

  <g transform="translate(870, 68)">
    <rect width="260" height="222" rx="14" fill="#111827" stroke="#10B981" stroke-width="1.5"/>
    <circle cx="36" cy="36" r="18" fill="#065F46"/>
    <text x="36" y="42" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="15" font-weight="900">4</text>
    <text x="64" y="41" fill="#34D399" font-family="${FONT}" font-size="15" font-weight="800">Tự Báo Cập Nhật</text>
    <rect x="18" y="68" width="224" height="44" rx="10" fill="#1E293B" stroke="#10B981"/>
    <text x="130" y="95" text-anchor="middle" fill="#FDE047" font-family="${FONT}" font-size="12.5" font-weight="800">🚀 ${VER} → Auto-Update 1 Chạm</text>
    <text x="18" y="138" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">Mỗi khi GitHub có bản mới,</text>
    <text x="18" y="158" fill="#E2E8F0" font-family="${FONT}" font-size="12.5">App tự hiện hộp thoại báo</text>
    <text x="18" y="178" fill="#34D399" font-family="${FONT}" font-size="12.5" font-weight="700">tải &amp; cài đè giữ nguyên Key!</text>
  </g>
</svg>`
);

// ============================================================================
// 5. guide-multi-ai-setup.svg (Auto-Fill Multi-Key Card + Saved Keys + Check All + Balanced Dark)
// ============================================================================
writeSvg(
  "guide-multi-ai-setup.svg",
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1160 580" width="1160" height="580">
  <rect width="1160" height="580" rx="18" fill="#121821"/>
  <rect x="2" y="2" width="1156" height="576" rx="16" fill="none" stroke="#384761" stroke-width="2"/>
  <text x="580" y="34" text-anchor="middle" fill="#F1F5F9" font-family="${FONT}" font-size="19" font-weight="800">🤖 Tab "Nền Tảng AI" — Dán Đa Key Có Đề Xuất Sẵn • Check Tất Cả Key 1 Chạm • Tối Dịu / Sáng Êm</text>

  <!-- TIER 1: STICKY STRIP -->
  <g transform="translate(28, 48)">
    <rect width="1104" height="46" rx="12" fill="#1B2332" stroke="#384761" stroke-width="1.4"/>
    <rect x="10" y="7" width="84" height="32" rx="9" fill="#34D399"/><text x="52" y="27" text-anchor="middle" fill="#042F2E" font-family="${FONT}" font-size="12" font-weight="800">⚡ Auto</text>
    <rect x="98" y="7" width="96" height="32" rx="9" fill="#253145" stroke="#475569"/><text x="146" y="27" text-anchor="middle" fill="#F1F5F9" font-family="${FONT}" font-size="12" font-weight="700">🎯 Thủ công</text>

    <rect x="218" y="9" width="152" height="28" rx="14" fill="#253145" stroke="#384761"/><text x="294" y="27" text-anchor="middle" fill="#CBD5E1" font-family="${FONT}" font-size="11.5" font-weight="700">🟢 5 Key • 3 Hãng</text>
    <rect x="378" y="9" width="102" height="28" rx="14" fill="#253145" stroke="#384761"/><text x="429" y="27" text-anchor="middle" fill="#FDE047" font-family="${FONT}" font-size="11.5" font-weight="700">⚡ 10 luồng</text>

    <rect x="708" y="7" width="156" height="32" rx="9" fill="#28354B" stroke="#475569"/><text x="786" y="27" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="11.5" font-weight="700">📂 Hiện tất cả mục</text>
    <rect x="872" y="7" width="106" height="32" rx="9" fill="#28354B" stroke="#475569"/><text x="925" y="27" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="11.5" font-weight="700">☀️ Sáng êm</text>
    <rect x="986" y="7" width="108" height="32" rx="9" fill="#34D399"/><text x="1040" y="27" text-anchor="middle" fill="#042F2E" font-family="${FONT}" font-size="12" font-weight="800">+ Thêm Key</text>
  </g>

  <!-- PHẦN 1: MULTI-KEY ADD CARD WITH AUTO-POPULATED MODEL & BASE URL -->
  <g transform="translate(28, 104)">
    <rect width="1104" height="196" rx="14" fill="#1B2332" stroke="#34D399" stroke-width="1.5"/>
    <!-- Row 1: Provider Dropdown + Links -->
    <rect x="14" y="12" width="660" height="34" rx="9" fill="#253145" stroke="#4B5E7E"/>
    <text x="26" y="34" fill="#F1F5F9" font-family="${FONT}" font-size="12.5" font-weight="700">✨ Tự nhận diện tự động theo tiền tố Key  (hoặc chọn 1 trong 18 Hãng: Gemini FREE / Groq FREE / OpenRouter MIX…)</text>
    <rect x="686" y="15" width="96" height="28" rx="8" fill="#065F46"/><text x="734" y="33" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="11" font-weight="800">🆓 MIỄN PHÍ</text>
    <rect x="792" y="12" width="152" height="34" rx="9" fill="#28354B" stroke="#475569"/><text x="868" y="34" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="12" font-weight="700">🔑 Lấy Key Gemini ↗</text>
    <rect x="952" y="12" width="138" height="34" rx="9" fill="#28354B" stroke="#475569"/><text x="1021" y="34" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="12" font-weight="700">📊 Hạn mức ↗</text>

    <!-- Row 2: Auto-filled Model + Base URL -->
    <text x="16" y="64" fill="#CBD5E1" font-family="${FONT}" font-size="11" font-weight="700">Model AI đề xuất (⭐ Tự điền sẵn):</text>
    <rect x="14" y="70" width="530" height="32" rx="8" fill="#253145" stroke="#4B5E7E"/>
    <text x="26" y="90" fill="#F1F5F9" font-family="ui-monospace, Consolas, monospace" font-size="12">gemini-3.5-flash-lite</text>
    <rect x="14" y="106" width="124" height="22" rx="11" fill="#34D399"/><text x="76" y="121" text-anchor="middle" fill="#042F2E" font-family="${FONT}" font-size="10.5" font-weight="800">⭐ 3.5 Flash-Lite</text>
    <rect x="144" y="106" width="104" height="22" rx="11" fill="#28354B" stroke="#475569"/><text x="196" y="121" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="10.5" font-weight="700">⚡ 2.5 Flash</text>
    <rect x="254" y="106" width="96" height="22" rx="11" fill="#28354B" stroke="#475569"/><text x="302" y="121" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="10.5" font-weight="700">💎 2.5 Pro</text>

    <text x="562" y="64" fill="#CBD5E1" font-family="${FONT}" font-size="11" font-weight="700">Base URL đề xuất (Đề xuất chuẩn):</text>
    <rect x="560" y="70" width="530" height="32" rx="8" fill="#253145" stroke="#4B5E7E"/>
    <text x="572" y="90" fill="#F1F5F9" font-family="ui-monospace, Consolas, monospace" font-size="12">https://generativelanguage.googleapis.com/v1beta/models</text>
    <text x="562" y="121" fill="#CBD5E1" font-family="${FONT}" font-size="11">👁 Vision trực tiếp • ⚡ Rất nhanh • 🆓 Miễn phí • Khuyên dùng cho truyện tranh</text>

    <!-- Row 3: Multi-line Textarea + Buttons -->
    <rect x="14" y="136" width="706" height="48" rx="9" fill="#253145" stroke="#4B5E7E"/>
    <text x="26" y="156" fill="#94A3B8" font-family="ui-monospace, Consolas, monospace" font-size="11.5">Dán 1 hoặc nhiều API Key (mỗi dòng 1 Key — hỗ trợ dán hàng loạt nhiều hãng cùng lúc)…</text>
    <text x="26" y="174" fill="#CBD5E1" font-family="${FONT}" font-size="11">Đã nhận: 3 Key (Gemini, Groq, OpenRouter) • Tự lọc trùng &amp; bỏ khoảng trắng</text>
    <rect x="732" y="142" width="160" height="36" rx="9" fill="#28354B" stroke="#475569"/><text x="812" y="165" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="12" font-weight="700">🔍 Kiểm tra nhanh</text>
    <rect x="900" y="142" width="190" height="36" rx="9" fill="#34D399"/><text x="995" y="165" text-anchor="middle" fill="#042F2E" font-family="${FONT}" font-size="12" font-weight="800">➕ Lưu vào danh sách Key</text>
  </g>

  <!-- PHẦN 2: UNIFIED SAVED KEYS LIST + CHECK ALL BATCH RUNNER -->
  <g transform="translate(28, 310)">
    <rect width="1104" height="236" rx="14" fill="#1B2332" stroke="#384761" stroke-width="1.5"/>
    <text x="16" y="28" fill="#F1F5F9" font-family="${FONT}" font-size="14.5" font-weight="800">🔑 Danh sách Key đã lưu (5)  •  Lọc: [Tất cả] [🟢 Hoạt động] [🔴 Lỗi] [Gemini (2)] [Groq (2)] [OpenRouter (1)]</text>
    <rect x="774" y="10" width="128" height="30" rx="8" fill="#28354B" stroke="#475569"/><text x="838" y="29" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="11.5" font-weight="700">👁 Hiện mã Key</text>
    <rect x="910" y="10" width="178" height="30" rx="8" fill="#34D399"/><text x="999" y="29" text-anchor="middle" fill="#042F2E" font-family="${FONT}" font-size="12" font-weight="800">⚡ Check tất cả Key</text>

    <!-- Batch check summary bar -->
    <rect x="16" y="48" width="1072" height="32" rx="8" fill="#253145" stroke="#34D399"/>
    <text x="28" y="69" fill="#F1F5F9" font-family="${FONT}" font-size="12" font-weight="700">✅ Xong: 4 Key sống • 1 Key cooldown • 0 Key lỗi (Kiểm tra song song 3 luồng • Khớp mọi hãng AI)</text>

    <!-- Saved Key Row 1: Gemini -->
    <rect x="16" y="88" width="1072" height="42" rx="10" fill="#253145" stroke="#384761"/>
    <rect x="24" y="98" width="66" height="22" rx="6" fill="#1D4ED8"/><text x="57" y="113" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="10.5" font-weight="800">Gemini</text>
    <rect x="96" y="98" width="42" height="22" rx="6" fill="#065F46"/><text x="117" y="113" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="9.5" font-weight="800">FREE</text>
    <text x="150" y="107" fill="#F1F5F9" font-family="ui-monospace, Consolas, monospace" font-size="11.5" font-weight="700">AQ.Ab8...9x2K   📋  gemini-3.5-flash-lite</text>
    <text x="150" y="123" fill="#CBD5E1" font-family="${FONT}" font-size="11">🟢 Hoạt động • 138ms • Sẵn sàng   |   🖼 64 ảnh • 41.2K tok</text>
    <rect x="902" y="96" width="60" height="26" rx="7" fill="#28354B" stroke="#475569"/><text x="932" y="113" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="11" font-weight="700">Check</text>
    <rect x="968" y="96" width="46" height="26" rx="7" fill="#28354B" stroke="#475569"/><text x="991" y="113" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="11" font-weight="700">✎</text>
    <rect x="1020" y="96" width="56" height="26" rx="7" fill="#DC2626"/><text x="1048" y="113" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="11" font-weight="700">🗑</text>

    <!-- Saved Key Row 2: Groq -->
    <rect x="16" y="136" width="1072" height="42" rx="10" fill="#253145" stroke="#384761"/>
    <rect x="24" y="146" width="66" height="22" rx="6" fill="#C2410C"/><text x="57" y="161" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="10.5" font-weight="800">Groq</text>
    <rect x="96" y="146" width="42" height="22" rx="6" fill="#065F46"/><text x="117" y="161" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="9.5" font-weight="800">FREE</text>
    <text x="150" y="155" fill="#F1F5F9" font-family="ui-monospace, Consolas, monospace" font-size="11.5" font-weight="700">gsk_9K...yFRd   📋  meta-llama/llama-4-scout-17b-16e-instruct</text>
    <text x="150" y="171" fill="#CBD5E1" font-family="${FONT}" font-size="11">🟢 Hoạt động • 119ms • Còn 29/30 RPM   |   🖼 42 ảnh • 22.8K tok</text>
    <rect x="902" y="144" width="60" height="26" rx="7" fill="#28354B" stroke="#475569"/><text x="932" y="161" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="11" font-weight="700">Check</text>
    <rect x="968" y="144" width="46" height="26" rx="7" fill="#28354B" stroke="#475569"/><text x="991" y="161" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="11" font-weight="700">✎</text>
    <rect x="1020" y="144" width="56" height="26" rx="7" fill="#DC2626"/><text x="1048" y="161" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="11" font-weight="700">🗑</text>

    <!-- Saved Key Row 3: OpenRouter -->
    <rect x="16" y="184" width="1072" height="42" rx="10" fill="#253145" stroke="#384761"/>
    <rect x="24" y="194" width="66" height="22" rx="6" fill="#6D28D9"/><text x="57" y="209" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="10" font-weight="800">OpenRtr</text>
    <rect x="96" y="194" width="42" height="22" rx="6" fill="#1D4ED8"/><text x="117" y="209" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="9.5" font-weight="800">MIX</text>
    <text x="150" y="203" fill="#F1F5F9" font-family="ui-monospace, Consolas, monospace" font-size="11.5" font-weight="700">sk-or-v1...8d2a 📋  qwen/qwen2.5-vl-72b-instruct:free</text>
    <text x="150" y="219" fill="#CBD5E1" font-family="${FONT}" font-size="11">🟢 Hoạt động • 204ms • Số dư $4.58   |   🖼 28 ảnh • 14.1K tok</text>
    <rect x="902" y="192" width="60" height="26" rx="7" fill="#28354B" stroke="#475569"/><text x="932" y="209" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="11" font-weight="700">Check</text>
    <rect x="968" y="192" width="46" height="26" rx="7" fill="#28354B" stroke="#475569"/><text x="991" y="209" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="11" font-weight="700">✎</text>
    <rect x="1020" y="192" width="56" height="26" rx="7" fill="#DC2626"/><text x="1048" y="209" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="11" font-weight="700">🗑</text>
  </g>

  <text x="580" y="566" text-anchor="middle" fill="#94A3B8" font-family="${FONT}" font-size="12">✓ Balanced Dark (#121821 / #1B2332) &amp; Soft Paper Light (#ECEFF4 / #FAFBFC) • Tương phản chữ chính &gt; 14:1 • Đồng bộ PC + Android</text>
</svg>`
);

// ============================================================================
// 6. guide-comic-toolbar-audio.svg
// ============================================================================
writeSvg(
  "guide-comic-toolbar-audio.svg",
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1160 510" width="1160" height="510">
  <rect width="1160" height="510" rx="18" fill="#0B0F19"/>
  <rect x="2" y="2" width="1156" height="506" rx="16" fill="none" stroke="#1E293B" stroke-width="2"/>
  <text x="580" y="38" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="20" font-weight="800">🎛 Chú Thích Thanh Công Cụ Nổi &amp; Bảng Audio Chị Google Song Ngữ (Tương Phản Chuẩn WCAG AAA)</text>

  <!-- AUDIO PANEL MOCK (TOP RIGHT) -->
  <g transform="translate(650, 62)">
    <rect width="460" height="226" rx="16" fill="#0F172A" stroke="#EAB308" stroke-width="2"/>
    <text x="18" y="30" fill="#FDE047" font-family="${FONT}" font-size="14" font-weight="800">🔊 Audio Chị Google Song Ngữ (1x–3x)</text>
    <rect x="416" y="12" width="28" height="24" rx="6" fill="#1E293B" stroke="#475569"/>
    <text x="430" y="28" text-anchor="middle" fill="#FDE047" font-family="${FONT}" font-size="12" font-weight="800">✕</text>

    <!-- Mode select + Camera toggle -->
    <rect x="18" y="46" width="256" height="34" rx="8" fill="#1E293B" stroke="#475569"/>
    <text x="32" y="68" fill="#F8FAFC" font-family="${FONT}" font-size="12.5" font-weight="600">Tiếng Việt (Chị Google) ▾</text>
    <rect x="284" y="46" width="158" height="34" rx="8" fill="#F59E0B" stroke="#FDE047"/>
    <text x="363" y="68" text-anchor="middle" fill="#09090B" font-family="${FONT}" font-size="12" font-weight="800">🎥 Lia khung: Bật</text>

    <!-- Direction row (high contrast!) -->
    <text x="18" y="106" fill="#E2E8F0" font-family="${FONT}" font-size="12">Hướng đọc</text>
    <rect x="94" y="88" width="110" height="28" rx="7" fill="#065F46" stroke="#34D399"/>
    <text x="149" y="106" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="12" font-weight="800">Auto</text>
    <rect x="212" y="88" width="110" height="28" rx="7" fill="#1E293B" stroke="#475569"/>
    <text x="267" y="106" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="12" font-weight="700">T→P</text>
    <rect x="330" y="88" width="112" height="28" rx="7" fill="#1E293B" stroke="#475569"/>
    <text x="386" y="106" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="12" font-weight="700">P→T</text>

    <!-- Transport buttons -->
    <rect x="18" y="126" width="44" height="34" rx="8" fill="#1E293B" stroke="#475569"/>
    <text x="40" y="148" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="13" font-weight="700">⏮</text>
    <rect x="70" y="126" width="96" height="34" rx="8" fill="#065F46" stroke="#34D399"/>
    <text x="118" y="148" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="12.5" font-weight="800">▶ Phát</text>
    <rect x="174" y="126" width="44" height="34" rx="8" fill="#1E293B" stroke="#475569"/>
    <text x="196" y="148" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="13" font-weight="700">⏭</text>
    <rect x="226" y="126" width="44" height="34" rx="8" fill="#991B1B" stroke="#F87171"/>
    <text x="248" y="148" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="13" font-weight="800">⏹</text>
    <text x="442" y="148" text-anchor="end" fill="#FEF08A" font-family="${FONT}" font-size="12.5" font-weight="700">303 câu</text>

    <!-- Speed presets (all crisp #F8FAFC on #1E293B; active #09090B on #F59E0B!) -->
    <g transform="translate(18, 174)">
      <rect width="66" height="30" rx="7" fill="#1E293B" stroke="#475569"/><text x="33" y="20" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="12" font-weight="700">1x</text>
      <rect x="72" width="66" height="30" rx="7" fill="#1E293B" stroke="#475569"/><text x="105" y="20" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="12" font-weight="700">1.25x</text>
      <rect x="144" width="66" height="30" rx="7" fill="#F59E0B" stroke="#FDE047"/><text x="177" y="20" text-anchor="middle" fill="#09090B" font-family="${FONT}" font-size="12" font-weight="800">1.5x</text>
      <rect x="216" width="66" height="30" rx="7" fill="#1E293B" stroke="#475569"/><text x="249" y="20" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="12" font-weight="700">2x</text>
      <rect x="288" width="66" height="30" rx="7" fill="#1E293B" stroke="#475569"/><text x="321" y="20" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="12" font-weight="700">2.5x</text>
      <rect x="360" width="64" height="30" rx="7" fill="#1E293B" stroke="#475569"/><text x="392" y="20" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="12" font-weight="700">3x</text>
    </g>
  </g>

  <!-- LEFT LEGEND BOX FOR AUDIO -->
  <g transform="translate(42, 68)">
    <rect width="576" height="216" rx="14" fill="#111827" stroke="#334155" stroke-width="1.5"/>
    <text x="20" y="32" fill="#34D399" font-family="${FONT}" font-size="15" font-weight="800">📌 Ý Nghĩa Các Điều Khiển Audio &amp; Thanh Công Cụ</text>
    <text x="20" y="62" fill="#E2E8F0" font-family="${FONT}" font-size="13">• <tspan fill="#FDE047" font-weight="700">Chế độ đọc (4 kiểu):</tspan> Tiếng Việt / Gốc→Việt / Việt→Gốc / Chỉ gốc</text>
    <text x="20" y="88" fill="#E2E8F0" font-family="${FONT}" font-size="13">• <tspan fill="#34D399" font-weight="700">Hướng đọc (Auto / T→P / P→T):</tspan> Manhwa đọc T→P, Manga Nhật đọc P→T</text>
    <text x="20" y="114" fill="#E2E8F0" font-family="${FONT}" font-size="13">• <tspan fill="#F59E0B" font-weight="700">🎥 Lia khung 60fps:</tspan> Tự cuộn êm mượt theo khung vàng ô thoại đang đọc</text>
    <text x="20" y="140" fill="#E2E8F0" font-family="${FONT}" font-size="13">• <tspan fill="#38BDF8" font-weight="700">▶ Dịch tiếp:</tspan> Quét dịch nốt toàn bộ ảnh còn sót (bỏ qua 100% ảnh đã xong)</text>
    <text x="20" y="166" fill="#E2E8F0" font-family="${FONT}" font-size="13">• <tspan fill="#FDE047" font-weight="700">📸 Quét màn hình:</tspan> Chụp nét cao vùng đang xem để dịch bù trang khóa Canvas</text>
    <text x="20" y="192" fill="#E2E8F0" font-family="${FONT}" font-size="13">• <tspan fill="#FCA5A5" font-weight="700">⚠ Ảnh lỗi:</tspan> Nhảy thẳng tới ảnh lỗi #N &amp; chỉ dịch lại đúng ảnh lỗi đó</text>
  </g>

  <!-- FLOATING DOCK BAR MOCK (BOTTOM) -->
  <g transform="translate(42, 320)">
    <rect width="1076" height="58" rx="29" fill="#0B1411" stroke="#EAB308" stroke-width="1.8"/>
    <text x="24" y="34" fill="#94A3B8" font-family="${FONT}" font-size="16">⠿</text>
    <rect x="44" y="13" width="84" height="32" rx="16" fill="#065F46" stroke="#34D399"/><text x="86" y="33" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="12" font-weight="800">Đang bật</text>
    <rect x="136" y="13" width="38" height="32" rx="16" fill="#1E293B" stroke="#475569"/><text x="155" y="33" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="13">👁</text>
    <rect x="182" y="13" width="80" height="32" rx="16" fill="#1E293B" stroke="#475569"/><text x="222" y="33" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="12" font-weight="700">Auto ▾</text>
    <rect x="270" y="13" width="96" height="32" rx="16" fill="#064E3B" stroke="#34D399"/><text x="318" y="33" text-anchor="middle" fill="#ECFDF5" font-family="${FONT}" font-size="12" font-weight="700">▶ Dịch tiếp</text>
    <rect x="374" y="13" width="128" height="32" rx="16" fill="#422006" stroke="#FACC15"/><text x="438" y="33" text-anchor="middle" fill="#FEF08A" font-family="${FONT}" font-size="12" font-weight="700">📸 Quét màn hình</text>
    <rect x="510" y="13" width="82" height="32" rx="16" fill="#9A3412" stroke="#FB923C"/><text x="551" y="33" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="11.5" font-weight="800">⚠ 1 lỗi ▾</text>
    <rect x="600" y="13" width="44" height="32" rx="16" fill="#1E293B" stroke="#475569"/><text x="622" y="33" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="12" font-weight="700">NV</text>
    <rect x="652" y="13" width="64" height="32" rx="16" fill="#F59E0B" stroke="#FDE047"/><text x="684" y="33" text-anchor="middle" fill="#09090B" font-family="${FONT}" font-size="12" font-weight="800">🔊 1.5x</text>
    <rect x="724" y="14" width="174" height="30" rx="15" fill="#1E293B" stroke="#EAB308"/><text x="811" y="33" text-anchor="middle" fill="#FDE047" font-family="${FONT}" font-size="11" font-weight="700">⚡ 4 Keys (3 AI) • 8 luồng</text>
    <text x="974" y="33" text-anchor="middle" fill="#34D399" font-family="${FONT}" font-size="12" font-weight="800">Đã dịch 42/42 ✓</text>
    <rect x="1034" y="13" width="30" height="32" rx="15" fill="#1E293B" stroke="#475569"/><text x="1049" y="33" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="13">—</text>
  </g>

  <!-- Callout labels underneath dock -->
  <g fill="#94A3B8" font-family="${FONT}" font-size="11.5" font-weight="700">
    <text x="86" y="404" text-anchor="middle">Bật/Tắt</text>
    <text x="155" y="404" text-anchor="middle">Soi gốc</text>
    <text x="222" y="404" text-anchor="middle">4 kiểu chữ</text>
    <text x="318" y="404" text-anchor="middle">Dịch nốt sót</text>
    <text x="438" y="404" text-anchor="middle">Chụp dịch bù</text>
    <text x="551" y="404" text-anchor="middle">Định vị lỗi</text>
    <text x="622" y="404" text-anchor="middle">Xưng hô</text>
    <text x="684" y="404" text-anchor="middle">Mở Audio</text>
    <text x="811" y="404" text-anchor="middle">Trạng thái Multi-AI Pool</text>
    <text x="974" y="404" text-anchor="middle">Tiến độ chương</text>
  </g>
  <text x="580" y="468" text-anchor="middle" fill="#CBD5E1" font-family="${FONT}" font-size="13">🛡 Kèm Khiên AdGuard 6 nhóm + Nút "🎯 Chọn chặn phần tử" ngay trong Popup Extension &amp; Menu ⋮ trên Android</text>
</svg>`
);

// ============================================================================
// 7. guide-android-fumetto-ui.svg
// ============================================================================
writeSvg(
  "guide-android-fumetto-ui.svg",
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1160 580" width="1160" height="580">
  <rect width="1160" height="580" rx="18" fill="#0B0F19"/>
  <rect x="2" y="2" width="1156" height="576" rx="16" fill="none" stroke="#1E293B" stroke-width="2"/>
  <text x="580" y="38" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="20" font-weight="800">📱 Giao Diện App Android Chuẩn Fumetto (Không Cần Tài Khoản • Không Che Web • Tự Báo Cập Nhật)</text>

  <!-- PHONE 1: Single-Row Fumetto Toolbar above Google/Web -->
  <g transform="translate(52, 62)">
    <rect width="320" height="490" rx="28" fill="#0E131D" stroke="#475569" stroke-width="2.5"/>
    <text x="160" y="24" text-anchor="middle" fill="#94A3B8" font-family="${FONT}" font-size="11" font-weight="700">1. Thanh 1 Hàng Chuẩn Fumetto (0 Che Web)</text>
    <!-- Single-row TopBrowserBar -->
    <rect x="10" y="36" width="300" height="42" rx="10" fill="#131926" stroke="#10B981" stroke-width="1.2"/>
    <text x="24" y="62" fill="#F8FAFC" font-family="${FONT}" font-size="13">🏠</text>
    <text x="48" y="62" fill="#F8FAFC" font-family="${FONT}" font-size="14">←</text>
    <rect x="68" y="43" width="154" height="28" rx="14" fill="#1E293B"/>
    <text x="78" y="61" fill="#E2E8F0" font-family="${FONT}" font-size="10.5">🔍 mangaplus.jp</text>
    <rect x="176" y="47" width="40" height="20" rx="10" fill="#065F46"/>
    <text x="196" y="61" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="9.5" font-weight="800">🛡 8</text>
    <rect x="228" y="43" width="54" height="28" rx="14" fill="#10B981"/>
    <text x="255" y="61" text-anchor="middle" fill="#090D16" font-family="${FONT}" font-size="11" font-weight="900">Dịch</text>
    <text x="294" y="62" fill="#F8FAFC" font-family="${FONT}" font-size="16" font-weight="900">⋮</text>

    <!-- WebView strictly BELOW toolbar -->
    <rect x="10" y="84" width="300" height="388" rx="12" fill="#1E293B"/>
    <text x="160" y="138" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="22" font-weight="800">Google</text>
    <rect x="34" y="154" width="252" height="36" rx="18" fill="#0F172A" stroke="#475569"/>
    <text x="54" y="177" fill="#94A3B8" font-family="${FONT}" font-size="12">🔍 Đọc truyện MangaDex...</text>
    <rect x="28" y="216" width="264" height="58" rx="10" fill="#0A1F1A" stroke="#10B981"/>
    <text x="160" y="242" text-anchor="middle" fill="#34D399" font-family="${FONT}" font-size="12" font-weight="800">✓ WebView nằm DƯỚI Toolbar 100%</text>
    <text x="160" y="262" text-anchor="middle" fill="#CBD5E1" font-family="${FONT}" font-size="11">Không che ô tìm kiếm &amp; thanh địa chỉ!</text>
    <rect x="28" y="290" width="264" height="160" rx="10" fill="#111827" stroke="#334155"/>
    <text x="44" y="314" fill="#FDE047" font-family="${FONT}" font-size="12" font-weight="800">Menu ⋮ gọn gàng:</text>
    <text x="44" y="336" fill="#E2E8F0" font-family="${FONT}" font-size="11.5">• Tiến / Tải lại / Yêu thích ★</text>
    <text x="44" y="356" fill="#E2E8F0" font-family="${FONT}" font-size="11.5">• Chuyển Mobile ↔ Desktop UA</text>
    <text x="44" y="376" fill="#E2E8F0" font-family="${FONT}" font-size="11.5">• AdGuard 6 nhóm &amp; Element Picker 🎯</text>
    <text x="44" y="396" fill="#E2E8F0" font-family="${FONT}" font-size="11.5">• Đổi nhanh Hãng AI 🤖</text>
    <text x="44" y="416" fill="#E2E8F0" font-family="${FONT}" font-size="11.5">• Toàn màn hình ⛶ &amp; Cài đặt ⚙</text>
  </g>

  <!-- PHONE 2: Comic Reading + One-Handed Bottom Sheet -->
  <g transform="translate(420, 62)">
    <rect width="320" height="490" rx="28" fill="#0E131D" stroke="#10B981" stroke-width="2.5"/>
    <text x="160" y="24" text-anchor="middle" fill="#34D399" font-family="${FONT}" font-size="11" font-weight="700">2. Đọc Truyện 1 Tay &amp; Bottom Sheet</text>
    <rect x="10" y="36" width="300" height="156" rx="12" fill="#1E293B"/>
    <ellipse cx="118" cy="108" rx="82" ry="44" fill="#FFFFFF" stroke="#09090B" stroke-width="3"/>
    <text x="118" y="104" text-anchor="middle" fill="#111111" font-family="${FONT}" font-size="12" font-weight="900">ĐÓ LÀ BROOK!</text>
    <text x="118" y="122" text-anchor="middle" fill="#111111" font-family="${FONT}" font-size="11" font-weight="800">ANH ẤY ĐÃ SỐNG!</text>
    <!-- Edge pill -->
    <rect x="232" y="94" width="72" height="32" rx="16" fill="#0F172A" stroke="#FACC15" stroke-width="1.5"/>
    <text x="268" y="114" text-anchor="middle" fill="#FDE047" font-family="${FONT}" font-size="11.5" font-weight="800">⚡ 14/28</text>

    <!-- Bottom Sheet -->
    <rect x="10" y="200" width="300" height="274" rx="18" fill="#131926" stroke="#334155"/>
    <rect x="140" y="208" width="40" height="4" rx="2" fill="#475569"/>
    <text x="24" y="232" fill="#F8FAFC" font-family="${FONT}" font-size="13" font-weight="800">Bảng Điều Khiển Truyện</text>
    <text x="296" y="232" text-anchor="end" fill="#34D399" font-family="${FONT}" font-size="11.5" font-weight="700">14/28 ảnh</text>

    <g transform="translate(20, 244)">
      <rect width="66" height="38" rx="9" fill="#10B981"/><text x="33" y="23" text-anchor="middle" fill="#090D16" font-family="${FONT}" font-size="10" font-weight="900">Tắt Dịch</text>
      <rect x="72" width="66" height="38" rx="9" fill="#1E293B"/><text x="105" y="23" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="10" font-weight="700">👁 Soi gốc</text>
      <rect x="144" width="66" height="38" rx="9" fill="#064E3B"/><text x="177" y="23" text-anchor="middle" fill="#34D399" font-family="${FONT}" font-size="10" font-weight="700">▶ Dịch tiếp</text>
      <rect x="216" width="64" height="38" rx="9" fill="#422006"/><text x="248" y="23" text-anchor="middle" fill="#FDE047" font-family="${FONT}" font-size="10" font-weight="700">📸 Quét</text>
    </g>

    <!-- Audio Card inside Bottom Sheet -->
    <rect x="20" y="294" width="280" height="104" rx="12" fill="#1B2436" stroke="#334155"/>
    <text x="32" y="314" fill="#F8FAFC" font-family="${FONT}" font-size="12" font-weight="800">🔊 Audio Chị Google</text>
    <text x="286" y="314" text-anchor="end" fill="#FDE047" font-family="${FONT}" font-size="11" font-weight="700">Câu 12/84</text>
    <rect x="32" y="324" width="38" height="30" rx="8" fill="#1E293B"/><text x="51" y="344" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="12">⏮</text>
    <rect x="76" y="324" width="128" height="30" rx="8" fill="#F59E0B"/><text x="140" y="344" text-anchor="middle" fill="#09090B" font-family="${FONT}" font-size="12" font-weight="900">⏸ Tạm dừng</text>
    <rect x="210" y="324" width="36" height="30" rx="8" fill="#1E293B"/><text x="228" y="344" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="12">⏭</text>
    <rect x="252" y="324" width="36" height="30" rx="8" fill="#991B1B"/><text x="270" y="344" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="12">⏹</text>
    <text x="160" y="382" text-anchor="middle" fill="#CBD5E1" font-family="${FONT}" font-size="11">1x • 1.5x • 2x • 2.5x • 3x   |   T→P / P→T</text>

    <g transform="translate(20, 410)">
      <rect width="88" height="36" rx="9" fill="#1E293B"/><text x="44" y="22" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="10.5" font-weight="700">👤 Hồ sơ NV</text>
      <rect x="96" width="88" height="36" rx="9" fill="#1E293B"/><text x="140" y="22" text-anchor="middle" fill="#FDE047" font-family="${FONT}" font-size="10.5" font-weight="700">⚠ 0 lỗi</text>
      <rect x="192" width="88" height="36" rx="9" fill="#1E293B"/><text x="236" y="22" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="10.5" font-weight="700">🎨 Đổi màu</text>
    </g>
  </g>

  <!-- PHONE 3: Built-in GitHub Auto-Update Dialog -->
  <g transform="translate(788, 62)">
    <rect width="320" height="490" rx="28" fill="#0E131D" stroke="#F59E0B" stroke-width="2.5"/>
    <text x="160" y="24" text-anchor="middle" fill="#FDE047" font-family="${FONT}" font-size="11" font-weight="700">3. Tự Động Báo Cập Nhật Từ GitHub</text>

    <!-- Home Header with Version Pill & Update Chip -->
    <rect x="14" y="38" width="292" height="48" rx="12" fill="#131926"/>
    <text x="28" y="60" fill="#F8FAFC" font-family="${FONT}" font-size="14" font-weight="900">Wipe Gemini</text>
    <text x="28" y="76" fill="#34D399" font-family="${FONT}" font-size="10">FREE 0 XU · Không cần tài khoản</text>
    <rect x="234" y="48" width="60" height="24" rx="12" fill="#1E293B" stroke="#475569"/>
    <text x="264" y="64" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="10.5" font-weight="700">${VER}</text>

    <rect x="14" y="96" width="292" height="40" rx="12" fill="#422006" stroke="#F59E0B"/>
    <text x="28" y="120" fill="#FDE047" font-family="${FONT}" font-size="11.5" font-weight="800">🚀 Có bản mới v2.3.0 • Chạm cập nhật</text>

    <!-- Material 3 Update Dialog Overlay -->
    <rect x="18" y="152" width="284" height="316" rx="18" fill="#131926" stroke="#F59E0B" stroke-width="1.8"/>
    <text x="36" y="182" fill="#F8FAFC" font-family="${FONT}" font-size="15" font-weight="900">🎉 Đã có phiên bản mới!</text>
    <rect x="36" y="196" width="164" height="26" rx="13" fill="#065F46"/>
    <text x="118" y="213" text-anchor="middle" fill="#FFFFFF" font-family="${FONT}" font-size="12" font-weight="800">${VER}  →  v2.3.0</text>
    <text x="210" y="213" fill="#94A3B8" font-family="${FONT}" font-size="11">7.4 MB</text>

    <rect x="36" y="232" width="248" height="122" rx="10" fill="#0F172A" stroke="#334155"/>
    <text x="48" y="254" fill="#FDE047" font-family="${FONT}" font-size="11.5" font-weight="800">📋 Có gì mới ở bản này:</text>
    <text x="48" y="276" fill="#E2E8F0" font-family="${FONT}" font-size="11">• Lướt 60–120fps + CanvasVirtualizer</text>
    <text x="48" y="296" fill="#E2E8F0" font-family="${FONT}" font-size="11">• 4 Tab Fumetto + 11 mục Hồ sơ riêng</text>
    <text x="48" y="316" fill="#E2E8F0" font-family="${FONT}" font-size="11">• Đa API Key Auto/Manual + AdBlock O(1)</text>
    <text x="48" y="336" fill="#E2E8F0" font-family="${FONT}" font-size="11">• Tải APK bằng DownloadManager</text>

    <rect x="36" y="368" width="248" height="40" rx="11" fill="#10B981"/>
    <text x="160" y="393" text-anchor="middle" fill="#052E16" font-family="${FONT}" font-size="13" font-weight="900">⬇ Cập nhật ngay (.APK)</text>

    <rect x="36" y="418" width="120" height="34" rx="9" fill="#1E293B" stroke="#475569"/>
    <text x="96" y="439" text-anchor="middle" fill="#F8FAFC" font-family="${FONT}" font-size="11" font-weight="700">Xem GitHub</text>
    <rect x="164" y="418" width="120" height="34" rx="9" fill="#1E293B" stroke="#475569"/>
    <text x="224" y="439" text-anchor="middle" fill="#CBD5E1" font-family="${FONT}" font-size="11" font-weight="700">Bỏ qua bản này</text>
  </g>
</svg>`
);

console.log("[generate-readme-assets] All 7 visual documentation assets generated cleanly.");
