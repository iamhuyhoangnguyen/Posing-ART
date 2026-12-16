# POSING ART — Tài liệu Bàn giao Mã nguồn & Kiến trúc (Developer Handoff)

- **Ngày cập nhật:** `2026-12-16`
- **Nhánh chuẩn:** `main` (commit mới nhất trước tài liệu này: `a81c341`)
- **Phiên bản ứng dụng:** `3.2.4` (đồng bộ tại `package.json`, `src/version.ts`, `android/app/build.gradle`)
- **Tech stack thực tế:** React 19 + TypeScript + Vite 8 + Tailwind CSS 4 + PWA (`vite-plugin-pwa`) + Capacitor Android 8 + Express (`server.ts`) + MongoDB Atlas + Cloudflare R2 (Dual-Read tùy chọn) + Google Gemini (`@google/genai`).

---

## 1. Giá trị cốt lõi & Triết lý sản phẩm

**POSING ART** là sổ tay tra dáng thực chiến ngoài hiện trường (Kỷ Yếu, Áo Dài, Concept) dành cho nhiếp ảnh gia và mẫu ảnh, xoay quanh 3 nguyên tắc thiết kế:

- **Tốc độ tra dáng 1 tay khi cầm máy ảnh:** Giao diện mobile-first, điều hướng nhanh theo danh mục ưu tiên (Ghim / Gần đây / Mặc định), Lightbox + Cue Card toàn màn hình với nút Trước / Sau / Ngẫu nhiên cỡ lớn và Ghost Camera Overlay hỗ trợ căn khung trực tiếp.
- **Hoạt động Offline-first:** Mọi ảnh tham khảo, thumbnail, danh mục tùy chỉnh, tag và cue prompt đều lưu cục bộ trên thiết bị qua IndexedDB và `localStorage`, sẵn sàng tra cứu ở nơi không có sóng di động; khi có mạng sẽ đồng bộ nền với server.
- **Bảo vệ tuyệt đối dữ liệu người dùng (Zero Data Loss):** Ảnh local chưa đồng bộ không bao giờ bị ghi đè hay xóa khi đồng bộ/restore; mọi thao tác ghi kho dữ liệu server và local đều ưu tiên tính toàn vẹn và khả năng phục hồi.

---

## 2. Bản đồ mã nguồn & Các module cốt lõi

| Đường dẫn tương đối | Vai trò chính |
| :--- | :--- |
| `server.ts` | Backend Express (~3.000 dòng): auth/session, Cloud Gallery API, Shotlist Public Share, R2 Dual-Read/Migration, AI routes, phục vụ Vite middleware (dev) hoặc `dist/` (production). |
| `src/server/r2Storage.ts` | Client Cloudflare R2 (S3-compatible), kiểm tra cấu hình `isR2Enabled()` và chuẩn hóa object key. |
| `src/utils/db.ts` | Lớp lưu trữ IndexedDB `PosingArtDB` (ảnh, thumbnail blob, tag, cue prompt, phiên bản ảnh, hàng đợi sync). |
| `src/utils/cloudSync.ts` | Điều phối đồng bộ 2 chiều giữa client và Cloud API (`/api/cloud/*`), hàng đợi offline và đẩy metadata. |
| `src/utils/imageProcessing.ts` | Nén ảnh client-side, chuẩn hóa MIME/data URL và sinh thumbnail trước khi lưu/upload. |
| `src/utils/safeStorage.ts` | Wrapper đọc/ghi `localStorage` an toàn, bắt `QuotaExceededError` không làm sập UI. |
| `src/utils/lwwTimestamp.ts` | Logic Last-Write-Wins (LWW) `resolveServerLwwTimestamp` chặn đồng hồ client chạy trước thời gian server. |
| `src/utils/exportImport.ts` | Export/Import sao lưu JSON v2 (tương thích ngược v1) và xuất HTML tham khảo an toàn XSS. |
| `src/utils/vietnameseSearch.ts` | Chuẩn hóa tiếng Việt không dấu và `đ/Đ` phục vụ tìm kiếm toàn thư viện. |
| `src/utils/poseTags.ts` | Bộ từ điển tag nhiếp ảnh chuẩn (`POSE_TAG_GROUPS`), chuẩn hóa tag/cue prompt và lọc theo điều kiện AND. |
| `src/utils/categoryPriority.ts` | Quản lý ghim danh mục lên đầu, lịch sử truy cập gần đây và sắp xếp ưu tiên danh mục. |
| `src/services/syncService.ts` | Dịch vụ đồng bộ nền khi mở ứng dụng, chuyển tab hoặc khôi phục kết nối mạng. |
| `src/services/shotlistSessionService.ts` | Quản lý đa phiên Shotlist (`posing_shotlist_sessions`), tự migrate dữ liệu legacy và chia sẻ public read-only. |
| `src/hooks/useCategoryGallery.ts` | Hook quản lý gallery phẳng theo danh mục, lọc tag, tải ảnh cloud và tiến trình upload. |
| `src/components/GalleryLightbox.tsx` | Trình xem ảnh toàn màn hình / Cue Card hỗ trợ vuốt, điều hướng 1 tay, chọn ngẫu nhiên, chỉnh tag/cue và Ghost Overlay. |
| `src/components/GhostCameraOverlay.tsx` | Lớp phủ camera tham khảo dáng trực tiếp (opacity/lật ảnh) hỗ trợ căn bố cục ngoài hiện trường. |
| `src/components/ShotlistShareView.tsx` | Màn hình xem danh sách Shotlist chia sẻ công khai chỉ đọc qua token/QR không cần đăng nhập. |

---

## 3. Các quyết định kiến trúc & Bất biến KHÔNG ĐƯỢC phá vỡ

1. **IndexedDB `PosingArtDB` giữ nguyên `DB_VERSION = 1`:** Không tăng `DB_VERSION` gây rủi ro kẹt nâng cấp schema trên thiết bị cũ; mọi trường mở rộng (`thumbBlob`, `imageVersion`, `tags`, `cuePrompt`) đều phải giữ dạng optional và xử lý fallback an toàn khi thiếu.
2. **Bảo vệ ảnh local chưa sync:** Hàm `deletePhotosByCloudIds` trong `src/utils/db.ts` **tuyệt đối không** xóa ảnh local chưa có `cloudId` (`cloudId == null`).
3. **Serialized Server Mutation & LWW:** Mọi cập nhật kho dữ liệu cloud trong `server.ts` phải đi qua `withStoreMutation` và `saveStore` (chụp snapshot dữ liệu bên trong `saveQueue` để chống race condition). Giải quyết xung đột LWW phải dùng `resolveServerLwwTimestamp` nhằm chống lệch đồng hồ client.
4. **Phạm vi AI Backend:** Chỉ duy trì đúng 2 route `/api/ai/creative-chat` và `/api/ai/analyze-pose`. Không khôi phục hoặc thêm lại luồng `generate-pose`.
5. **Cloudflare R2 Dual-Read Zero-Downtime:** Khi chưa cấu hình đầy đủ nhóm biến `R2_*`, server tự động fallback đọc/ghi trực tiếp qua MongoDB như mặc định. Tiến trình migrate qua `POST /api/cloud/admin/migrate-to-r2` chỉ được xóa `dataUrl` khỏi MongoDB **sau khi** upload lên R2 xác nhận thành công.
6. **Tương thích sao lưu JSON v2:** Định dạng backup JSON v2 phải giữ nguyên khả năng import file v1 và giữ nguyên `cloudId` / `syncId` khi khôi phục để tránh nhân bản ảnh lúc đồng bộ lại với cloud.

---

## 4. Hướng dẫn chạy môi trường phát triển riêng (Dev Setup trong 5 phút)

### Yêu cầu môi trường
- **Bun** (khuyến nghị, hoặc Node.js 20+ kèm npm/tsx).
- **MongoDB Atlas Free** (hoặc MongoDB local riêng cho dev — `server.ts` khởi tạo store từ `MONGODB_URI` khi start).
- **Gemini API Key** (tùy chọn, chỉ cần khi test các tính năng AI).
- **Cloudflare R2 Free** (tùy chọn, bỏ trống mặc định sẽ dùng MongoDB).

### Các bước thiết lập
1. Cài đặt dependencies:
   ```bash
   bun install
   ```
2. Tạo file cấu hình riêng từ mẫu:
   ```bash
   cp .env.example .env
   ```
   Tự điền `MONGODB_URI`, `AUTH_TOKEN_SECRET`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_PIN` (và `GEMINI_API_KEY` / `R2_*` nếu cần). **Không dùng chung database hoặc secret của môi trường production.**
3. Khởi chạy server phát triển (Express API + Vite middleware trên cùng cổng mặc định `3000`):
   ```bash
   bun run dev
   ```
   *(Có thể chạy `bun run start` để chạy tương tự qua `tsx server.ts`.)*
4. Kiểm tra chất lượng mã nguồn và build production:
   ```bash
   bun run lint
   bun test tests/
   bun run build
   ```

---

## 5. Trạng thái kiểm định mới nhất (tại commit `a81c341`)

- `bun run lint` (`tsc --noEmit`): **`exit code 0`** (không có lỗi TypeScript).
- `bun test tests/`: **`32/32 PASS`** trên 9 file test (`categoryGalleryMigration`, `categoryPriority`, `geminiRetry`, `inspirationSuggestionCache`, `poseTags`, `r2Storage`, `recentPoseViews`, `shotlistSessions`, `v33-optimization`).
- `bun run build` (`vite build` + `vite-plugin-pwa`): **`exit code 0`**, sinh bundle và Service Worker precache (29 entries) thành công.

**Nội dung chưa kiểm tra lại / còn mở:**
- Chưa build và ký gói Android `.apk` release (cần môi trường Android Studio / Android SDK + JDK 17 qua `bun run cap:sync` và Gradle).
- Tích hợp Cloudflare R2 mới được kiểm chứng ở mức unit test (`tests/r2Storage.test.ts`) và fallback khi tắt R2; chưa chạy migration thực tế trên bucket R2 thật.

---

## 6. Đề xuất lộ trình phát triển & hoàn thiện tiếp theo

1. **Kích hoạt Cloudflare R2 trên production:** Khi kho ảnh vượt ~1.000 ảnh (tiệm cận trần 512 MB của MongoDB Atlas Free), cấu hình đầy đủ `R2_*` và chạy endpoint migration để chuyển blob ảnh sang object storage.
2. **Tái cấu trúc module lớn:** Tách dần `src/App.tsx` (~3.150 dòng) thành các view/context chuyên biệt và tách `server.ts` (~3.000 dòng) thành các Express router (`auth`, `cloud`, `public`, `ai`, `r2`) để dễ bảo trì và test.
3. **Cập nhật PWA chủ động:** Bổ sung UI thông báo hoặc tự động reload nhẹ nhàng khi Service Worker (`vite-plugin-pwa`) phát hiện phiên bản mới ngoài hiện trường.
4. **Phát hành Android APK:** Đồng bộ Capacitor (`bun run cap:sync`), kiểm thử camera/lưu trữ trên thiết bị thật và đóng gói bản APK release có chữ ký.

---

## 7. Lưu ý bảo mật khi chia sẻ / đóng góp

- **Tuyệt đối không commit** file `.env`, các thư mục dữ liệu thực tế (`data/`, `backups/`), keystore ký Android (`.jks`, `.keystore`), hoặc thông tin kết nối thật lên Git.
- Đảm bảo `.gitignore` luôn chặn biến môi trường và dữ liệu dump trước khi tạo commit hoặc mở Pull Request.
- Trước khi deploy lên Render/Vercel hoặc server mới, rà soát lại toàn bộ biến môi trường (`AUTH_TOKEN_SECRET`, `ADMIN_PASSWORD`, `ADMIN_PIN`, `CORS_ORIGINS`, `MONGODB_URI`, `GEMINI_API_KEY`, `R2_*`) để bảo đảm tách biệt hoàn toàn giữa môi trường dev và production.
