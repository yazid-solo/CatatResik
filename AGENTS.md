# AGENTS.md — Aturan Engineering & Kualitas Produksi CatatResik

Dokumen ini adalah kontrak kerja wajib bagi seluruh anggota tim (**Database**, **Backend**, **Frontend**) dan seluruh AI coding agent yang bekerja di repository **CatatResik** (Tim TechVibe — Jogja AI Innovation Sprint 2026).

Baca **`BLUEPRINT.md`** dan **`README.md`** sebelum menulis kode apa pun.

---

## 1. Prinsip Produk & Batasan Ruang Lingkup (Ketat)

* **Satu-satunya acuan masalah & fitur:** hanya kerjakan solusi yang menjawab 5 masalah nyata UMKM laundry pada dokumen ide `TechVibe` dan `BLUEPRINT.md` (studi kasus: **UMKM Laundry WF Express**, arsitektur **multi-tenant** untuk seluruh UMKM laundry di Yogyakarta).
* **Dilarang *feature creep*:** jangan menambahkan fitur di luar ruang lingkup (misalnya filter bulanan, export CSV, modul inventaris stok rumit, CRM kontak terpisah, pengaturan `stale_days_limit`, atau WhatsApp Business API berbayar).
* **Realistis dunia nyata — DILARANG data tiruan / akun demo pintas di kode produksi:**
  * Jangan pernah membuat array transaksi palsu, pelanggan palsu, nomor WA palsu, file sampel statis (`demo-samples`), jalur login demo hardcoded (`/auth/demo`), atau respon AI tiruan di jalur runtime Frontend maupun Backend.
  * Seluruh tampilan wajib memakai autentikasi nyata (Google OAuth 2.0 PKCE atau Email & Sandi via Supabase Auth) dan membaca data nyata dari Supabase PostgreSQL melalui RLS JWT.
  * Satu-satunya *seed* yang diizinkan hanyalah **katalog layanan resmi WF Express** (`supabase/migrations/003_seed_wf_express.sql`) dan **preset generik tenant baru** pada `POST /api/v1/shops/setup`.
* **Zero code duplication (DRY & modular):**
  * Pusatkan fungsi utilitas di satu tempat (Frontend: `web/src/lib/format.ts`, `web/src/lib/whatsapp.ts`, `web/src/lib/api-client.ts`; Backend: `backend/app/core/utils.py`, `backend/app/schemas/`, `backend/app/services/pricing_engine.py`).
  * Dilarang menyalin-tempel komponen kartu, formatter Rupiah/WIB, atau logika kalkulasi harga di banyak file.

---

## 2. Pembagian Zona Repository & Alur Git (Anti Konflik)

Setiap peran hanya boleh mengubah folder miliknya di branch masing-masing:

| Peran | Branch | Folder Kepemilikan Mutlak |
| :--- | :--- | :--- |
| **Database** | `feat/database` | `supabase/` |
| **Backend** | `feat/backend` | `backend/` |
| **Frontend** | `feat/frontend` | `web/` |

* File di root (`README.md`, `AGENTS.md`, `.gitignore`, `BLUEPRINT.md`) hanya diperbarui oleh koordinator tim di `main`.
* Sebelum `git commit`, cek `git status` — pastikan tidak ada file di luar folder peran Anda yang ikut berubah dan **tidak ada `.env` / `.env.local`** yang ikut ter-stage.
* Tarik `git fetch origin && git merge origin/main` sebelum push, lalu gabungkan ke `main` melalui Pull Request di GitHub.

---

## 3. Aturan Wajib per Lapisan Teknis

### A. Database (`supabase/migrations/` — PostgreSQL 17)
1. Pertahankan tepat 4 tabel inti (`shops`, `service_prices`, `transactions`, `ai_audit_logs`), indeks performa (termasuk `idx_tx_shop_unpicked` memakai `COALESCE(completed_at, created_at)` dan `idx_tx_shop_cust_wa`), serta view `v_daily_cashflow` **`WITH (security_invoker = true)`** yang menghitung `saldo_laci_tunai = masuk_tunai - keluar_tunai`.
2. Pisahkan `receipt_image_path` (`_receipt.jpg`) dan `payment_proof_path` (`_payment.jpg`) agar bukti QRIS tidak pernah menimpa foto nota awal.
3. Aktifkan `ENABLE ROW LEVEL SECURITY` di seluruh 4 tabel, cabut akses `PUBLIC` & `anon`, gunakan `TO authenticated` + `(SELECT auth.uid())`, dan wajib sertakan **`USING` + `WITH CHECK`** pada seluruh policy `UPDATE` (serta validasi `transaction_id` satu toko pada `ai_audit_logs`).
4. Bucket Storage **`receipts`** wajib **`public = false`**, batas `4 MB`, MIME `image/jpeg`, `image/png`, `image/webp`, dan policy path tepat 1 level (`{shop_id}/{filename}`) untuk `SELECT`, `INSERT`, `UPDATE`.
5. `003_seed_wf_express.sql` wajib *idempotent* (tanpa UUID hardcode, tanpa nomor WA/transaksi palsu). Untuk layanan yang tarif lapangannya belum terkonfirmasi (`Antar-Jemput`), simpan sebagai draft non-aktif (`is_active = false`) tanpa harga asumsi palsu.

### B. Backend (`backend/` — Python 3.12+ + FastAPI + Pydantic v2)
1. **Keamanan Auth, RLS & Pertahanan Berlapis:**
   * Verifikasi `Authorization: Bearer <token>` via `supabase.auth.get_user(token)` dan jalankan seluruh query DB & Storage dengan **klien Supabase ber-JWT milik user** (**DILARANG** memakai `service_role` key untuk bypass RLS).
   * Kunci `CORSMiddleware` ketat ke `ALLOWED_ORIGINS` (menolak `*`), validasi `redirect_to` OAuth terhadap `ALLOWED_ORIGINS` (anti *open redirect*), terapkan *rate limiter* per-IP pada seluruh endpoint `/api/v1/auth/*` dan per-user pada `/api/v1/ai/extract`, validasi *magic bytes* biner audio/gambar (anti *MIME spoofing*), regex allowlist ketat UUID 1-level untuk path Storage, *escape* wildcard LIKE PostgREST, header keamanan HTTP (`nosniff`, `DENY`, `no-store` di `/api/*`), serta *global exception handler* tanpa bocor stack trace.
2. **SDK Gemini API (`google-genai >= 3.5.0`) & Anti Prompt Injection:**
   * Gunakan **Interactions API** (`client.interactions.create`) dengan model **`gemini-4-hydrogen`** (fallback `gemini-3.5-flash-lite`), wajib **`store=False`**, dan tanpa *tool calling*.
   * **DILARANG** mengirim parameter deprecated `temperature`, `top_p`, atau `top_k` pada `gemini-4-hydrogen` / `gemini-3.5-flash-lite` (gunakan `generation_config={"thinking_level": "low"}` agar cepat di HP dan tidak memicu error 400).
   * Pisahkan *data vs instruksi* (`<shop_context>`, `<shop_catalog_data>`, `<unpaid_bills_data>`, `<untrusted_user_hint>`), pasang kebijakan eksplisit anti *prompt injection* di `system_instruction`, deteksi pola instruksi mencurigakan untuk peringatan *Human-in-the-Loop*, dan dukung rotasi otomatis ke `GEMINI_API_KEY_FALLBACK` bila terjadi `429` / `503`.
3. **Deterministic Pricing Engine (`pricing_engine.py`):**
   * AI **dilarang** menentukan total akhir order. Python menghitung `subtotal = round(qty * unit_price)` dan `calculated_total = sum(...)`, menegakkan tarif katalog `fixed` secara otoritatif (anti manipulasi harga oleh *prompt injection*), serta menjaga batas wajar nominal (`MAX_IDR_AMOUNT`, `MAX_ITEM_QTY`, maks 50 item, `raw_ai_json <= 32 KB`).
   * Untuk `PENGELUARAN`, gunakan `expense_items` dengan `line_total_idr` (total per baris, bukan harga satuan) dan metode bayar default `TUNAI` (dapat diganti ke `QRIS`/`TRANSFER`).
   * Dukung item non-katalog (`matched_service_id = None`), deteksi selisih `written_total_idr`, dan `needs_price_pick = True` untuk harga rentang (`Sprei`, `Bed Cover`, `Antar-Jemput`).
4. **Kelengkapan Kontrak Endpoint Wajib (`/api/v1/...`):**
   * Sediakan autentikasi nyata penuh di `backend/app/routers/auth.py`: **`POST /api/v1/auth/register`**, **`POST /api/v1/auth/login`**, **`POST /api/v1/auth/google/url`** & **`POST /api/v1/auth/google/exchange`** (PKCE S256), **`POST /api/v1/auth/refresh`**, dan **`GET /api/v1/auth/me`**.
   * `GET /api/v1/transactions` wajib mendukung filter independen termasuk **`stale_unpicked_days`** (misal `=3` untuk cucian `SELESAI` > 3 hari sejak `completed_at`, difilter di level query PostgreSQL sebelum `limit=50`).
   * Sediakan jalur upload & *Signed URL* 5 menit untuk private bucket `receipts` (`_receipt` vs `_payment`).
   * `POST /api/v1/shops/setup` wajib mengisi **preset generik laundry** untuk tenant baru (bukan kode lokal `R1`/`R2` milik WF Express).
   * Sediakan `backend/.env.template` lengkap tanpa nilai rahasia.

### C. Frontend (`web/` — Next.js App Router + TypeScript + Tailwind CSS PWA)
1. **Sistem Desain Anti-AI-Slop (*Clean Utility Ledger*):**
   * **DILARANG keras** membuat template generik *vibecode*: tidak ada dark mode gradasi ungu/neon-biru, tidak ada *glassmorphism* buram, tidak ada ikon bintang/sparkle (`✨`), tidak ada label *"AI Magic"*, tidak ada grafik donat dekoratif, dan tidak ada tabel lebar yang harus digeser kanan-kiri di HP.
   * **Design Tokens Wajib:** kanvas `#F7F8F6`, permukaan kartu `#FFFFFF` dengan border `1px solid #E5E7E2`, brand `#0F766E` (hover `#115E59`, tint `#F0FDFA`), teks `#111827` & `#525B65`, semantik Lunas `#15803D`/`#DCFCE7`, Belum Bayar `#B45309`/`#FEF3C7`, Lewat >3 Hari `#B91C1C`/`#FEE2E2`, Pengeluaran `#334155`/`#BE123C`, WhatsApp `#16A34A`.
   * **Tipografi:** `Plus Jakarta Sans` + wajib **`tabular-nums`** di seluruh angka Rupiah dan berat (`kg`).
2. **Tata Letak Premium, Responsif, & Anti-Hilang Elemen:**
   * Harus tampil utuh, terstruktur, dan rapi di semua ukuran layar: **HP kecil (`360px`)**, **HP standar (`390px`)**, **Tablet (`768px`)**, dan **Desktop/Proyektor (`>= 1024px`)** tanpa ada elemen yang hilang, terpotong, atau saling menimpa.
   * **Mobile (`< 768px`):** ergonomi 1 tangan (*Thumb-Zone First*), 1 Kartu Ringkas Terpadu di atas, *scrollable feed* bersih di tengah, *Sticky Action Dock* (`Rekam Suara` + `Foto Nota`, tinggi tombol `56px`, target sentuh minimal `44px`) tepat di atas *Bottom Navigation Bar* (`64px` + `env(safe-area-inset-bottom)`).
   * **Desktop (`>= 1024px`):** *Split-View Terstruktur* (`max-w-5xl` terpusat) — panel input cepat & ringkasan di kiri (`380px`), daftar transaksi/tunggakan/laporan di kanan.
   * **Tab 3 Daftar Harga:** panggil `GET /api/v1/prices?include_inactive=true` agar layanan draft (misal `Antar-Jemput`) tetap terlihat dan bisa diisi tarif lalu diaktifkan oleh pemilik.
   * **Format `receipt_code`:** render langsung nilai dari Backend (`#CR-001`) tanpa menambah prefiks `#` ganda.
3. **Standar Motion & Smooth Scroll (`GSAP` + `ScrollTrigger` + `Lenis`):**
   * **Smooth Scroll (`Lenis`):** pasang provider global (`SmoothScrollProvider.tsx`) yang tersinkron langsung dengan `ScrollTrigger`:
     * Hubungkan `lenis.on("scroll", ScrollTrigger.update)` dan jalankan melalui `gsap.ticker.add((time) => lenis.raf(time * 1000))` dengan `gsap.ticker.lagSmoothing(0)`.
     * **Wajib** tambahkan atribut `data-lenis-prevent` pada container scroll internal (seperti *Bottom Sheet* `ConfirmationSheet` atau modal) agar scroll di dalam sheet tetap lancar di HP.
     * Wajib `destroy()` Lenis dan hapus ticker saat unmount.
   * **Word-by-Word Scroll Reveal (`SplitWords.tsx` dengan `GSAP + ScrollTrigger`):**
     * Judul utama dan keterangan section muncul **per kata** saat masuk viewport (`y: "100%" -> 0%`, `opacity: 0 -> 1`, `duration: 0.48`, `stagger: 0.04`, `ease: "power3.out"`, `ScrollTrigger` dengan `once: true` agar tidak berkedip hilang saat scroll naik-turun).
     * Bungkus tiap kata dengan `inline-block` di dalam *mask* `overflow-hidden`, dan wajib pasang `aria-label` berisi kalimat utuh di elemen induk agar tetap aksesibel (*screen-reader friendly*).
   * **Animasi Masuk Kartu & Hover Halus:**
     * Kartu ringkasan, kartu transaksi, kartu tunggakan, dan kartu harga masuk dengan transisi *stagger* ringan (`y: 14 -> 0`, `opacity: 0 -> 1`, `duration: 0.35`, `stagger: 0.04`, `ease: "power2.out"`, **`clearProps: "transform"`** setelah animasi selesai agar tidak merusak `position: fixed`).
     * Efek hover halus aktif hanya pada perangkat pointer (`@media (hover: hover) and (pointer: fine)`): micro-lift `-2px`, aksen border `#0F766E/40`, bayangan tipis realistis — tanpa *layout shift* (CLS = 0) dan tanpa *glow* berlebihan. Pada layar sentuh HP, gunakan umpan balik tekan ringan (`active:scale-[0.985]`).
   * **Keamanan Lifecycle & Performa Motion:**
     * Seluruh animasi GSAP di React/Next.js **wajib** dibungkus `gsap.context(() => { ... }, containerRef)` dengan cleanup `return () => ctx.revert()` agar kebal React Strict Mode (tidak pernah macet di `opacity: 0`).
     * Elemen aksi kritis di atas *fold* (*Sticky Action Dock*, *Bottom Navigation*, tombol `Simpan Catatan`, tombol `Rekam Suara`) **tidak boleh** ditunda oleh `ScrollTrigger` — harus langsung interaktif saat layar terbuka.
     * Hormati `window.matchMedia("(prefers-reduced-motion: reduce)")` — jika aktif, tampilkan seluruh teks dan kartu langsung tanpa animasi.
4. **Input Audio, Foto & WhatsApp:**
   * Audio wajib memakai `getUserMedia({ audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: true } })` + deteksi codec `audio/webm` (Android) / `audio/mp4` (iOS) + batas 30 detik.
   * Foto wajib dikompres via HTML `<canvas>` ke lebar maks `1280px` (`< 500 KB`) sebelum upload.
   * WhatsApp wajib mendukung `https://wa.me/62...` dan *fallback* `https://wa.me/?text=...` saat nomor pelanggan kosong, dengan 3 template kontekstual + tombol *Salin Pesan*.

---

## 4. Checklist Verifikasi Wajib Sebelum Merge ke `main`

- [ ] Tidak ada rahasia/API key di kode atau git diff; tidak ada data tiruan maupun jalur login pintas di jalur runtime.
- [ ] Tidak ada duplikasi helper/skema; seluruh tipe TypeScript (`tsc --noEmit`), skema Pydantic v2, dan seluruh unit/security test `pytest` (`backend/tests/`) lolos bersih.
- [ ] Uji di viewport HP (`360px` & `390px`) dan Desktop (`1280px`): tata letak utuh, tidak ada elemen hilang/terpotong, animasi GSAP + Lenis mulus tanpa macet di `opacity: 0`.
- [ ] Supabase Advisors = 0 celah RLS / view tanpa `security_invoker`, serta pertahanan *prompt injection* dan *MIME spoofing* terverifikasi.
- [ ] Alur operasional nyata 3 menit pilot WF Express (Masuk Google OAuth / Email → Suara `R1` + `Bed Cover` range picker → Smart QRIS Match anti ganda → Pengeluaran + Tutup Kas `Saldo Laci Tunai` + WA 1-Klik) lulus 100% end-to-end.
