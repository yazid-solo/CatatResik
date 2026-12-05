# CatatResik

Web application *mobile-first* (PWA) untuk pembukuan berbasis AI multimodal bagi pelaku UMKM laundry di Yogyakarta — dikembangkan oleh **Tim TechVibe** pada **Jogja AI Innovation Sprint 2026** (Telkom AI Center of Excellence & Danantara Indonesia, 5–6 Desember 2026).

**Tantangan:** Pembukuan dari foto nota & pesan suara  
**Cakupan Produk:** Multi-tenant untuk seluruh UMKM laundry di Yogyakarta  
**Studi Kasus & Pilot User Pertama:** UMKM Laundry WF Express Yogyakarta  

---

## Ringkasan Masalah & Pendekatan Solusi

Di lapangan, penjaga dan pemilik UMKM laundry merangkap pekerjaan mencuci, menyetrika, melayani pelanggan, sekaligus membukukan keuangan. Catatan kertas dan aplikasi kasir konvensional (POS) gagal dipakai di jam ramai karena lima hambatan operasional:

| Hambatan Operasional Nyata | Solusi Teknis di CatatResik |
| :--- | :--- |
| Tangan sering basah atau sibuk menyetrika saat pelanggan datang; mengetik di aplikasi kasir terlalu lambat. | Input suara bahasa Indonesia sehari-hari dan singkatan lokal langsung dari browser HP dengan `noiseSuppression`, `echoCancellation`, dan `autoGainControl`. |
| Nota tulis tangan sering hilang, tertukar, atau sulit dibaca saat direkap malam hari. | Foto nota kertas dan struk belanja (kompresi Canvas `< 500 KB`) dengan kode nota unik per toko (`#CR-001`) serta deteksi selisih hitungan nota kertas. |
| Tarif campuran (kiloan reguler/express, satuan, harga rentang, antar-jemput) rawan salah hitung. | AI hanya mengekstrak item dan kuantitas; seluruh perkalian dan total dihitung oleh **Deterministic Pricing Engine** di Python, disertai pemilih cepat 1-tap untuk layanan harga rentang. |
| Pembayaran tunai, QRIS/transfer, piutang belum bayar, dan belanja bahan (deterjen/pewangi/plastik) tercampur, rawan omzet ganda dan selisih uang laci. | **Smart QRIS Auto-Matcher** mencocokkan bukti transfer/QRIS ke tagihan `BELUM_BAYAR` aktif agar melunasi baris lama (bukan pemasukan baru), ditambah rekap **Tutup Kas berbasis kas** (`paid_at`) yang memisahkan **Saldo Laci Tunai** (`Masuk Tunai - Keluar Tunai`) vs **QRIS/Transfer**. |
| Pelanggan berulang kali bertanya lewat WhatsApp (*"Cucian saya sudah selesai belum?"*) dan cucian selesai menumpuk di rak. | Pemisahan tegas antara status bayar (`BELUM_BAYAR` / `LUNAS`) dan status cucian (`DIPROSES` / `SELESAI` / `DIAMBIL`), penanda otomatis cucian selesai `> 3 hari` sejak `completed_at`, dan tombol 1-klik WhatsApp (`wa.me`) tanpa biaya WhatsApp Business API. |

---

## Validasi Lapangan: Katalog Resmi UMKM Laundry WF Express

Desain skema data dan *pricing engine* divalidasi langsung terhadap daftar paket resmi WhatsApp Business Catalog milik **Laundry WF Express**:

| Layanan Resmi WF Express | Kategori | Satuan | Tarif Resmi | Tipe Harga | Alias / Singkatan untuk AI |
| :--- | :--- | :---: | :--- | :---: | :--- |
| **One day (R1)** | `kiloan` | `kg` | Rp8.000 | Tetap | `r1`, `one day`, `1 hari`, `sehari`, `besok jadi` |
| **Two Day (R2)** | `kiloan` | `kg` | Rp7.000 | Tetap | `r2`, `two day`, `2 hari`, `reguler`, `cuci setrika reguler`, `cuci reguler`, `biasa` |
| **Express Subuh** | `express` | `kg` | Rp15.000 | Tetap | `express subuh`, `subuh`, `express`, `kilat` |
| **Hanger** | `satuan` | `pcs` | Rp10.000 | Tetap | `hanger`, `gantung`, `gantungan` |
| **Sprei** | `satuan` | `pcs` | Rp8.000 – Rp15.000 | Rentang | `sprei`, `seprei` (opsi cepat: `8K`, `10K`, `12K`, `15K`) |
| **Bed Cover** | `satuan` | `pcs` | Rp25.000 – Rp40.000 | Rentang | `bed cover`, `bc`, `bedcover` (opsi cepat: `25K`, `30K`, `35K`, `40K`) |

Implikasi arsitektural dari data lapangan tersebut:
1. **Kode lokal tiap toko berbeda:** tabel `service_prices` memiliki kolom `aliases` yang dapat dikelola sendiri oleh setiap pemilik laundry.
2. **Harga tidak selalu tunggal:** layanan bertipe `range` menyediakan `quick_prices` agar Kartu Konfirmasi 1-Tap memunculkan pilihan nominal cepat ketika harga tidak disebutkan secara lisan.
3. **Pemisahan pilot WF Express vs tenant baru:** akun pilot resmi WF Express (`wfexpress@gmail.com`) memakai katalog resmi di atas (ditambah draft `Antar-Jemput` sesuai konfirmasi tarif lapangan), sedangkan pemilik laundry baru yang mendaftar lewat Google OAuth atau Email & Sandi otomatis menerima **preset tarif generik** (`Cuci Setrika Reguler`, `Cuci Express`, `Selimut / Sprei`, `Bed Cover`, `Jas / Satuan`, `Antar-Jemput`) tanpa mewarisi kode `R1`/`R2` milik WF Express.

---

## Arsitektur Sistem

```mermaid
flowchart TD
    U["Penjaga Laundry di HP / Desktop (Next.js PWA)"]
    U -->|"Login / Daftar Google OAuth & Email"| AUTH["Supabase Auth (JWT)"]
    U -->|"1a. Rekam Suara (noiseSuppression)"| REC["MediaRecorder (webm / mp4)"]
    U -->|"1b. Foto Nota / Struk / QRIS"| CAM["Kamera / Galeri + Kompresi Canvas (< 500 KB)"]

    REC -->|"POST multipart + Bearer JWT"| API["Python FastAPI (/api/v1/ai/extract)"]
    CAM -->|"POST multipart + Bearer JWT"| API

    AUTH -->|"Verifikasi get_user(token) & Forward ke RLS"| API
    DB[("Supabase PostgreSQL 17 + RLS")] -->|"Katalog Aktif + 20 Tagihan BELUM_BAYAR"| API

    API -->|"Audio/Foto + Konteks + Pydantic Schema (store=False)"| AI["Gemini 4 Hydrogen (google-genai)"]
    AI -->|"Structured JSON (Items, Expense Items, Status)"| LOGIC["Python Engine: Pricing Deterministik & Smart QRIS Matcher"]

    LOGIC --> HITL["Kartu Konfirmasi 1-Tap (Human-in-the-Loop + Range Picker)"]
    HITL -->|"Edit Cepat / Rekam Ulang"| HITL
    HITL -->|"Simpan Transaksi / Lunasi Tagihan"| SAVE["FastAPI Transactions + Private Storage"]

    SAVE --> DB
    SAVE --> STG[("Supabase Private Storage: receipts (_receipt & _payment)")]

    DB --> T1["Tab 1: Catat & Ringkasan Hari Ini"]
    DB --> T2["Tab 2: Belum Bayar, Status Cucian & WA 1-Klik"]
    DB --> T3["Tab 3: Tutup Kas Harian/Mingguan & Daftar Harga"]
```

### Alur Anti Omzet Ganda (*Smart QRIS Auto-Matcher*)

```mermaid
sequenceDiagram
    participant P as Penjaga (Next.js PWA)
    participant API as Python FastAPI Backend
    participant DB as Supabase (RLS via User JWT)
    participant AI as Gemini 4 Hydrogen

    P->>API: Upload screenshot bukti QRIS (Rp58.000, Andi) + Bearer JWT
    API->>DB: SELECT transaksi status BELUM_BAYAR milik toko
    DB-->>API: [{ id: tx_1, receipt_code: "#CR-014", customer_name: "Mas Andi", total_idr: 58000 }]
    API->>AI: Ekstrak nominal, pengirim, metode & kandidat cocok (store=False)
    AI-->>API: { doc_type: "BUKTI_BAYAR", amount: 58000, matched_tx_id: "tx_1", confidence: 0.96 }
    API-->>P: Tampilkan banner konfirmasi "Cocok tagihan Mas Andi Rp58.000"
    P->>API: 1-Tap [Lunasi Tagihan] -> PATCH /api/v1/transactions/tx_1/pay
    API->>DB: UPDATE payment_status='LUNAS', payment_method='QRIS', paid_at=NOW(), payment_proof_path=...
    DB-->>P: Tagihan lunas, masuk QRIS +Rp58.000, foto nota awal tetap utuh, omzet tidak ganda
```

---

## Tech Stack

| Lapisan | Teknologi | Dasar Pemilihan |
| :--- | :--- | :--- |
| **Frontend (PWA & Motion)** | TypeScript, Next.js (App Router), React, Tailwind CSS, Lucide Icons, GSAP (`ScrollTrigger`), Lenis, `@supabase/ssr` | Render ringan di HP, dukungan PWA (`manifest.ts`), *Split-View* otomatis di desktop, serta smooth scroll dan transisi presisi tanpa mengganggu kecepatan input kasir. |
| **Audio & Kamera** | `MediaDevices.getUserMedia` (`noiseSuppression`, `echoCancellation`, `autoGainControl`), `MediaRecorder` (`audio/webm` Android / `audio/mp4` iOS), HTML `<canvas>` | Bawaan browser lintas Android/iOS tanpa biaya tambahan. Kompresi gambar ke maks `1280px` (`< 500 KB`) menjaga batas payload `4.5 MB` Vercel Functions. |
| **Backend API** | Python 3.12, FastAPI, Pydantic v2, `python-multipart`, `supabase` Python SDK | Validasi skema ketat, dokumentasi OpenAPI/Swagger (`/docs`) otomatis, dan siap dijalankan di Vercel Python Functions. |
| **AI Multimodal** | Google Gemini API — `google-genai >= 3.5.0`, Interactions API (`client.interactions.create`), model `gemini-4-hydrogen` (fallback `gemini-3.5-flash-lite`), `store=False` | Satu model untuk audio langsung (bahasa Indonesia sehari-hari + singkatan lokal) dan gambar (nota tulis tangan, struk, bukti QRIS) dengan Structured JSON Output tanpa menyimpan data usaha di server AI. |
| **Database, Auth & Storage** | Supabase (PostgreSQL 17, Auth Google OAuth 2.0 + Email/Sandi, Private Storage Bucket `receipts`, Row Level Security) | Isolasi data multi-tenant di level database dan storage, audit keamanan otomatis via Supabase Advisors. |
| **Integrasi WhatsApp** | WhatsApp Deep-Link (`https://wa.me/62...` & fallback `https://wa.me/?text=...`) + Web Clipboard API | Tanpa biaya bulanan, tanpa verifikasi Meta, dan langsung siap dipakai besok. |
| **Hosting** | Vercel (HTTPS otomatis untuk Frontend & Backend Python Functions) | HTTPS wajib agar browser HP mengizinkan akses mikrofon, kamera, Google OAuth, dan instalasi PWA. |

---

## Struktur Repository

Repository menggunakan pola monorepo dengan 3 zona kepemilikan terpisah untuk pengembangan paralel oleh 3 anggota tim:

```text
CatatResik/
├── README.md
├── AGENTS.md                              # Kontrak aturan engineering, UI/Motion & kualitas kode
├── BLUEPRINT.md                           # Master blueprint teknis, ERD, API & runbook sprint
├── .gitignore
├── web/                                   # Frontend: Next.js App Router (TypeScript PWA)
│   ├── public/
│   │   └── icons/                         # icon-192.png, icon-512.png, apple-touch-icon.png
│   └── src/
│       ├── app/
│       │   ├── manifest.ts                # Konfigurasi PWA (Add to Home Screen)
│       │   ├── layout.tsx                 # Font Plus Jakarta Sans, SmoothScrollProvider & metadata
│       │   ├── login/page.tsx             # Login & Daftar nyata (Google OAuth PKCE & Email/Sandi)
│       │   ├── auth/callback/route.ts     # Handler callback OAuth Google Supabase
│       │   ├── onboarding/page.tsx        # Setup 10 detik (Nama Usaha + Preset Generik)
│       │   └── (dashboard)/
│       │       ├── layout.tsx             # Shell 3-Tab Bottom Nav (HP) + Split-View (Desktop)
│       │       ├── page.tsx               # Tab 1: Catat (Ringkasan, Riwayat, Action Dock)
│       │       ├── tunggakan/page.tsx     # Tab 2: Belum Bayar, Status Cucian & WA 1-Klik
│       │       └── laporan/page.tsx       # Tab 3: Tutup Kas Harian/Mingguan & Daftar Harga
│       ├── components/
│       │   ├── SmoothScrollProvider.tsx   # Lenis smooth scroll tersinkron ke GSAP ScrollTrigger
│       │   ├── SplitWords.tsx             # Reveal judul & keterangan per kata (once: true, a11y)
│       │   ├── VoiceRecorderButton.tsx    # MediaRecorder + noiseSuppression + bar rekaman
│       │   ├── PhotoCaptureButton.tsx     # Kamera/Galeri + kompresi Canvas (< 500 KB)
│       │   ├── ConfirmationSheet.tsx      # Bottom Sheet 1-Tap (data-lenis-prevent) + Range/QRIS
│       │   ├── TransactionCard.tsx        # Kartu transaksi (#CR-001) + tombol status & WA
│       │   └── DailyCloseCard.tsx         # Kartu Rekonsiliasi Saldo Laci Tunai vs QRIS
│       └── lib/
│           ├── supabase/                  # client.ts, server.ts, middleware.ts
│           ├── api-client.ts              # Wrapper fetch ke FastAPI (menyisipkan Bearer JWT)
│           ├── format.ts                  # Sumber tunggal formatter Rupiah, berat kg & tanggal WIB
│           └── whatsapp.ts                # Generator link wa.me + fallback & 3 template pesan
│
├── backend/                               # Backend: Python FastAPI (Vercel Python Functions)
│   ├── requirements.txt                   # fastapi, uvicorn, pydantic, google-genai>=3.5.0, supabase, python-multipart, tzdata
│   ├── requirements-dev.txt               # pytest, httpx (pengujian lokal)
│   ├── vercel.json                        # Konfigurasi runtime Python Functions (sin1)
│   ├── .env.template                      # Template variabel lingkungan (tanpa secret)
│   ├── app/
│   │   ├── main.py                        # FastAPI, CORSMiddleware ketat, security headers & global handler
│   │   ├── core/
│   │   │   ├── config.py                  # Pydantic Settings (anti CORS wildcard '*')
│   │   │   ├── auth.py                    # Verifikasi Bearer JWT & klien Supabase ber-JWT (RLS)
│   │   │   ├── rate_limit.py              # Sliding-window rate limiter per-user (AI) & per-IP (Auth)
│   │   │   └── utils.py                   # WIB, sanitasi WA, magic-bytes media, anti prompt-injection helper
│   │   ├── schemas/
│   │   │   ├── ai.py                      # Skema Pydantic v2 Structured Output Gemini
│   │   │   ├── transactions.py            # Skema transaksi, pelunasan, status cucian & batas audit JSON
│   │   │   └── shop.py                    # Skema auth Google/Email, onboarding, katalog harga & tutup kas
│   │   ├── services/
│   │   │   ├── gemini_service.py          # Integrasi google-genai (gemini-4-hydrogen, store=False, anti prompt-injection)
│   │   │   ├── pricing_engine.py          # Deterministic Pricing Engine (murni Python, anti manipulasi tarif tetap)
│   │   │   ├── qris_matcher.py            # Pencocokan nominal & nama tagihan BELUM_BAYAR + lookup WA aman
│   │   │   └── onboarding_service.py      # Auto-create toko + preset harga generik
│   │   └── routers/
│   │       ├── auth.py                    # /auth/register, /login, /google/url, /google/exchange, /refresh, /me
│   │       ├── onboarding.py              # POST /api/v1/shops/setup & GET /api/v1/shops/me
│   │       ├── ai.py                      # POST /api/v1/ai/extract (Audio / Foto + validasi magic bytes)
│   │       ├── transactions.py            # GET/POST /transactions, PATCH /pay & /status, upload & Signed URL
│   │       ├── prices.py                  # CRUD /api/v1/prices (tetap, rentang, draft & aliases)
│   │       └── reports.py                 # GET /api/v1/reports/summary?period=daily|weekly|monthly
│   └── tests/                             # 39 unit, kontrak API, & audit keamanan pytest
│
└── supabase/
    └── migrations/
        ├── 001_schema_and_views.sql       # 4 tabel inti, indeks performa & view v_daily_cashflow
        ├── 002_rls_and_storage.sql        # RLS ketat 4 tabel & private bucket receipts
        └── 003_seed_wf_express.sql        # Seed katalog resmi WF Express (studi kasus pilot)
```

---

## Desain AI Layer (Anti-Halusinasi)

Akurasi pembukuan dijaga dengan 4 lapisan pengaman:

1. **Pra-pemrosesan Client:** mikrofon mengaktifkan `noiseSuppression: true`, `echoCancellation: true`, `autoGainControl: true` (batas durasi 30 detik); foto dikompres ke `< 500 KB` sebelum diunggah.
2. **Konteks Dinamis & Anti Prompt Injection (`store=False`):** setiap panggilan `client.interactions.create` ke `gemini-4-hydrogen` menyisipkan daftar harga aktif toko (dalam `<shop_catalog_data>`), maksimal 20 transaksi `BELUM_BAYAR` terakhir (dalam `<unpaid_bills_data>` saat input gambar), *auto-lookup* `customer_wa` dengan *escape* wildcard LIKE, pemisahan data vs instruksi, deteksi pola instruksi mencurigakan, serta tanpa *tool calling*. Konfigurasi model tidak menggunakan parameter `temperature`/`top_p`/`top_k` (`thinking_level="low"` untuk respons cepat di HP).
3. **Kalkulasi Deterministik di Python (`pricing_engine.py`):**
   * Untuk `ORDER_LAUNDRY`: AI hanya mengeluarkan `matched_service_id`, `qty`, `explicit_unit_price` (hanya jika diucapkan/tertulis eksplisit), dan `written_total_idr` (jika nota kertas memuat total manual). Python menghitung `subtotal = round(qty * unit_price)` dan `calculated_total = sum(subtotals)`, serta menegakkan tarif katalog `fixed` secara otoritatif agar tahan terhadap *prompt injection*.
   * Untuk `PENGELUARAN`: memakai `expense_items` dengan field `line_total_idr` (total per baris, bukan harga satuan, agar frasa seperti *"beli pewangi 2 jerigen 70 ribu"* tidak salah dikali menjadi `140.000`), dengan metode bayar default `TUNAI` (dapat diganti 1-tap ke `QRIS`/`TRANSFER`).
   * **Item non-katalog (*custom fallback*):** item di luar katalog toko tetap diterima dengan `matched_service_id: null` tanpa error.
   * **Deteksi selisih nota kertas:** membandingkan `written_total_idr` terhadap `calculated_total` dan menampilkan peringatan selisih sebelum disimpan.
   * **Harga rentang:** menandai `needs_price_pick = True` bila harga `Sprei` / `Bed Cover` / `Antar-Jemput` belum disebutkan agar Kartu Konfirmasi menampilkan tombol pilih cepat 1-tap.
4. **Human-in-the-Loop 1-Tap:** tidak ada data yang langsung masuk ke buku kas tanpa persetujuan penjaga di Kartu Konfirmasi (`Simpan`, `Edit`, atau `Rekam Ulang`).

---

## Kontrak API Backend (`/api/v1`)

| Method & Endpoint | Fungsi | Validasi & Keamanan |
| :--- | :--- | :--- |
| `GET /health` | Status kesehatan server & konfigurasi | Publik (tanpa mengekspos kredensial). |
| `POST /api/v1/auth/register` & `/login` | Daftar akun baru pakai Email & Sandi (otomatis buat toko + 6 preset generik bila sesi aktif) & masuk akun nyata | Rate-limit per-IP, validasi email/sandi ketat, RLS aktif. |
| `POST /api/v1/auth/google/url` & `/google/exchange` | Autentikasi & registrasi Google OAuth 2.0 (PKCE S256) via Supabase Auth | Validasi `redirect_to` ketat ke `ALLOWED_ORIGINS` (anti *open redirect*), rate-limit per-IP. |
| `POST /api/v1/auth/refresh` & `GET /api/v1/auth/me` | Perpanjang sesi JWT & cek profil toko / status `needs_onboarding` | Rate-limit per-IP (`/refresh`), wajib `Bearer JWT` (`/me`). |
| `POST /api/v1/shops/setup` & `GET /api/v1/shops/me` | Membuat profil `shops` + menyalin preset harga generik laundry (idempotent, 1 akun = 1 toko) | Wajib `Bearer JWT`, RLS aktif. |
| `POST /api/v1/ai/extract` | Menerima `multipart/form-data` (audio/foto maks `4 MB`), validasi *magic bytes*, ekstraksi via `gemini-4-hydrogen` (`store=False`, anti *prompt injection*), kalkulasi `pricing_engine.py`, dan pencocokan `qris_matcher.py` | Wajib `Bearer JWT`, cek MIME + *magic bytes* & ukuran file, rate-limit per user. |
| `GET / POST /api/v1/transactions` | Memuat transaksi (mendukung filter `payment_status`, `laundry_status`, dan `stale_unpicked_days=3` untuk cucian selesai `> 3 hari`) / menyimpan transaksi baru + `ai_audit_logs` + kode nota `#CR-001` + upload & *Signed URL* 5 menit untuk private bucket `receipts` | Validasi Pydantic v2, hitung ulang total di server Python, RLS via JWT user. |
| `PATCH /api/v1/transactions/{id}/pay` | Melunasi tagihan `BELUM_BAYAR` -> `LUNAS`, mengisi `payment_method`, `paid_at`, & `payment_proof_path` (tanpa menimpa `receipt_image_path`) | Idempotent (tolak jika sudah `LUNAS`), RLS `USING + WITH CHECK`. |
| `PATCH /api/v1/transactions/{id}/status` | Memperbarui status cucian (`DIPROSES` -> `SELESAI` [mengisi `completed_at`] -> `DIAMBIL`) | Khusus transaksi `PEMASUKAN`, enum Pydantic + RLS. |
| `GET / POST / PUT / DELETE /api/v1/prices` | CRUD daftar harga toko (tetap & rentang + `quick_prices` + `aliases`; `GET` mendukung `?include_inactive=true` untuk layanan draft seperti `Antar-Jemput`) | Multi-tenant terisolasi per `shop_id`. |
| `GET /api/v1/reports/summary` | Query `?period=daily`, `weekly`, atau `monthly` (+ opsional `&month=YYYY-MM` untuk Bulan Ini, Bulan Kemarin, atau bulan sebelumnya WIB) — menghitung Tutup Kas berbasis kas (`saldo_laci_tunai`, masuk/keluar tunai vs non-tunai, total pengeluaran, laba bersih kas) + snapshot total piutang aktif | Query view `v_daily_cashflow` (`security_invoker = true`) + indeks `idx_tx_shop_unpaid`. |
| `GET /api/v1/reports/export` | Unduh file Excel (`.xlsx`, 2 sheet: `Ringkasan Tutup Kas` + `Rincian Transaksi`) untuk periode `daily`, `weekly`, atau `monthly` (+ `&month=YYYY-MM`) | Dilindungi RLS JWT & sanitasi anti *Excel Formula Injection*. |

---

## Skema Database & 7 Lapisan Keamanan Usaha

### Skema Inti PostgreSQL 17
* **`public.shops`** — Profil toko multi-tenant (`user_id` unik merujuk ke `auth.users`, `shop_name`, `wa_number`).
* **`public.service_prices`** — Katalog layanan (`pricing_type`: `fixed` / `range`, `price_idr`, `min_price_idr`, `max_price_idr`, `quick_prices[]`, `aliases[]`, `is_active`).
* **`public.transactions`** — Pembukuan pemasukan & pengeluaran dengan `receipt_code` unik per toko, pemisahan `receipt_image_path` (foto nota/struk) dan `payment_proof_path` (bukti bayar QRIS), `completed_at` (dasar hitung cucian selesai `> 3 hari`), `paid_at` (dasar kas masuk), serta constraint konsistensi status cucian (`PEMASUKAN` wajib terisi, `PENGELUARAN` wajib `NULL`).
* **`public.ai_audit_logs`** — Audit *raw output* AI, penanda koreksi pengguna (`was_edited`), dan latensi.
* **`public.v_daily_cashflow`** — View arus kas harian WIB dengan `WITH (security_invoker = true)` yang mengelompokkan berdasarkan `(COALESCE(paid_at, created_at) AT TIME ZONE 'Asia/Jakarta')::date` dan menghitung `saldo_laci_tunai = masuk_tunai - keluar_tunai`.

### 8 Lapisan Keamanan Nyata
1. **Row Level Security (RLS) di 4 tabel:** seluruh policy menggunakan `TO authenticated` dan `(SELECT auth.uid())`, hak akses `PUBLIC`/`anon` dicabut, serta seluruh policy `UPDATE` menerapkan `USING` dan `WITH CHECK`.
2. **Private Storage Bucket (`receipts`) + Signed URL:** foto nota (`{shop_id}/{transaction_id}_receipt.{ext}`) dan bukti QRIS (`{shop_id}/{transaction_id}_payment.{ext}`) disimpan terpisah di bucket privat dengan regex allowlist UUID ketat dan diakses melalui *signed URL* berdurasi singkat (5 menit).
3. **Zero Client-Side Secret Exposure:** `GEMINI_API_KEY` dan konfigurasi sensitif hanya berada di server FastAPI.
4. **Privasi Data AI (`store=False`) & Anti Prompt Injection Berlapis:** rekaman suara, foto nota, dan bukti QRIS tidak disimpan di server Gemini; konteks dipisahkan memakai tag data eksplisit, tanpa *tool calling*, detektor pola instruksi mencurigakan aktif, dan tarif katalog `fixed` tidak dapat ditimpa diam-diam oleh teks injeksi.
5. **JWT Forwarding ke RLS (Anti Bypass):** FastAPI memverifikasi `Authorization: Bearer <token>` lewat `supabase.auth.get_user(token)` dan menjalankan seluruh query menggunakan klien ber-JWT user tersebut (tanpa `service_role` bypass), dibatasi `CORSMiddleware` ketat & validasi `redirect_to` OAuth anti *open redirect*.
6. **Validasi Input, Magic Bytes & Proteksi Kuota:** skema Pydantic v2 dengan batas nominal/kuantitas wajar (`MAX_IDR_AMOUNT`, maks 50 item, `raw_ai_json <= 32 KB`), validasi *magic bytes* biner media (anti *MIME spoofing* HTML/SVG/EXE), batas upload `4 MB`, sanitasi nomor WA (`628...`), escape wildcard LIKE PostgREST, serta *rate limit* per-user (`/ai/extract`) & per-IP (`/auth/*`).
7. **HTTP Security Headers & Anti Stack-Trace Leak:** header `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` pada `/api/*`, dan *global exception handler* generik.
8. **Audit Otomatis:** pengecekan rutin menggunakan Supabase Security Advisors dan 39 pengujian otomatis `pytest` (termasuk [test_security_audit.py](./backend/tests/test_security_audit.py)).

---

## Sistem Desain Antarmuka (*Clean Utility Ledger*)

CatatResik dirancang dengan pendekatan utilitas buku kas yang terang, tenang, dan mudah dibaca di bawah lampu neon kios — **bukan** tampilan generik *dark mode* gradasi ungu/neon, *glassmorphism*, ikon sparkle, atau tabel desktop yang dipaksa ke layar HP.

### Design Tokens Utama

| Token | Nilai | Penggunaan |
| :--- | :--- | :--- |
| Kanvas (`--bg`) | `#F7F8F6` | Latar utama bernuansa kertas nota bersih (*daylight-first*). |
| Permukaan Kartu (`--surface`) | `#FFFFFF` + border `1px solid #E5E7E2` | Hirarki rapi lewat garis tipis dan *whitespace*, tanpa bayangan tebal. |
| Brand Utama (`--primary`) | `#0F766E` (hover `#115E59`, tint `#F0FDFA`) | Aksi utama (*Deep Clean Teal*). |
| Teks Utama & Sekunder | `#111827` & `#525B65` | Kontras tinggi (`> 12:1`) untuk keterbacaan di layar HP. |
| Semantik Finansial | Lunas `#15803D` (`#DCFCE7`) · Belum Bayar `#B45309` (`#FEF3C7`) · Lewat `>3 Hari` `#B91C1C` (`#FEE2E2`) · Pengeluaran `#334155` / `#BE123C` · WA `#16A34A` | Setiap warna memiliki makna operasional yang konsisten. |
| Tipografi & Target Sentuh | `Plus Jakarta Sans` + wajib `tabular-nums` pada nominal Rupiah & kg; tinggi tombol minimal `44px`, tombol aksi utama `56px` | Angka nominal sejajar vertikal dan nyaman disentuh satu tangan / jari lembap. |

### Struktur 3 Tab Mobile (*Thumb-Zone First*) & Responsif Lintas Perangkat
* **Tab 1 — `Catat`:** 1 Kartu Ringkas Terpadu di atas (Laba Bersih Kas, Masuk/Keluar, bar pintas Belum Bayar), daftar catatan hari ini di tengah (menampilkan `#CR-001`), serta *Sticky Action Dock* (`Rekam Suara` & `Foto Nota`) tepat di atas *Bottom Navigation Bar*.
* **Tab 2 — `Tunggakan & Status`:** 3 filter independen (`Belum Bayar`, `Belum Diambil >3 Hari`, `Diproses`), kartu menampilkan kode nota, umur cucian, serta aksi cepat `Tandai Selesai / Diambil` (menawarkan *Kabar Selesai ke WA*), `Tandai Lunas`, `Kirim WA` (dengan fallback `wa.me/?text=...` jika nomor WA belum tercatat), dan `Salin Pesan`.
* **Tab 3 — `Laporan & Daftar Harga`:** switch `Tutup Kas` (`Hari Ini` / `7 Hari`) menampilkan rekonsiliasi **Saldo Laci Tunai** vs **Masuk/Keluar QRIS & Transfer**, Pengeluaran Bahan, Laba Bersih Kas, & Total Piutang Aktif; serta `Daftar Harga` (`?include_inactive=true`) untuk mengelola layanan tetap, rentang, draft, dan `aliases` AI secara *real-time*.
* **Responsif Utuh (`360px` / `390px` / `768px` / `>= 1024px`):** seluruh kontrol dan informasi tetap utuh tanpa ada elemen yang hilang atau terpotong; pada layar desktop (`>= 1024px`) beradaptasi menjadi *Split-View Terstruktur* (`max-w-5xl` terpusat) — panel input cepat & ringkasan kas di kiri (`380px`), daftar transaksi/tunggakan/laporan di kanan.

### Arsitektur Motion (`GSAP + ScrollTrigger + Lenis`) & Kualitas Kode
* **Smooth Scroll (`Lenis`):** dijalankan lewat `SmoothScrollProvider.tsx` yang tersinkron ke `ScrollTrigger.update` dan `gsap.ticker` (`lagSmoothing(0)`), dengan `data-lenis-prevent` pada container scroll internal (*Bottom Sheet* / modal) agar scroll di layar sentuh tetap mulus.
* **Word-by-Word Scroll Reveal (`SplitWords.tsx`):** judul utama dan keterangan section muncul per kata saat masuk viewport menggunakan `GSAP + ScrollTrigger` (`once: true`, `overflow-hidden` word masks, `aria-label` lengkap untuk aksesibilitas).
* **Animasi Masuk Kartu & Micro-Hover Presisi:** kartu masuk dengan *stagger* ringan (`clearProps: "transform"` agar tidak mengganggu `position: fixed`), micro-hover `-2px` aktif khusus perangkat pointer (`@media (hover: hover) and (pointer: fine)`, `CLS = 0`), dan `active:scale-[0.985]` di layar sentuh. Seluruh animasi wajib memakai `gsap.context().revert()`, menghormati `prefers-reduced-motion`, dan tidak pernah menunda tombol aksi utama di atas *fold*.
* **Realistis & Modular (Nol Data Tiruan, DRY):** seluruh layar membaca data asli dari Supabase PostgreSQL melalui RLS JWT — tanpa array transaksi/pelanggan/WA/AI tiruan maupun jalur pintas demo di kode runtime, dan tanpa duplikasi utilitas formatter maupun skema. Detail kontrak lengkap tercatat di [AGENTS.md](./AGENTS.md) dan [BLUEPRINT.md](./BLUEPRINT.md).

---

## Panduan Setup & Menjalankan Secara Lokal

### Prasyarat
* **Node.js LTS** (`v20` atau `v22`) & `npm` / `pnpm`
* **Python** `3.11` / `3.12` (`venv` atau `uv`)
* **Proyek Supabase** (region `ap-southeast-1`) dengan Google OAuth 2.0 aktif — pastikan *OAuth Consent Screen* di Google Cloud Console berstatus **`In Production`** agar akun juri tidak terkena `403: access_denied`, dan *Confirm Email* dimatikan sementara saat sprint.
* **Google AI Studio API Key** (`GEMINI_API_KEY` utama + 1 key cadangan).

### 1. Migrasi Database (Supabase SQL Editor)
Jalankan 3 file di `supabase/migrations/` secara berurutan:
1. `001_schema_and_views.sql`
2. `002_rls_and_storage.sql`
3. Buat akun pilot resmi WF Express (`wfexpress@gmail.com`) di **Supabase Auth → Users**, lalu isi katalog resmi WF Express (`003_seed_wf_express.sql`).

### 2. Menjalankan Backend (`backend/`)
Salin `backend/.env.template` menjadi `backend/.env` lalu isi kredensial server-only:

```env
SUPABASE_URL="https://<project-ref>.supabase.co"
SUPABASE_PUBLISHABLE_KEY="sb_publishable_..."
GEMINI_API_KEY="AQ...."
GEMINI_API_KEY_FALLBACK=""
GEMINI_MODEL="gemini-4-hydrogen"
GEMINI_FALLBACK_MODEL="gemini-3.5-flash-lite"
ALLOWED_ORIGINS="http://localhost:3000,https://catatresik.vercel.app"
```

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

Dokumentasi Swagger UI tersedia di `http://localhost:8000/docs`. Untuk menjalankan pengujian unit, kontrak API, & audit keamanan:
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```

### 3. Menjalankan Frontend (`web/`)
Buat `web/.env.local` (jangan pernah menaruh `GEMINI_API_KEY` atau `SUPABASE_SECRET_KEY` di Frontend):

```env
NEXT_PUBLIC_SUPABASE_URL="https://<project-ref>.supabase.co"
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="sb_publishable_..."
NEXT_PUBLIC_API_BASE_URL="http://localhost:8000"
NEXT_PUBLIC_APP_URL="http://localhost:3000"
```

```powershell
cd web
npm install
npm run dev
```

Aplikasi berjalan di `http://localhost:3000`. Untuk pengujian mikrofon, kamera, Google Login, dan instalasi PWA di HP sungguhan, deploy kedua layanan ke **Vercel HTTPS**.

---

## Alur Kolaborasi Tim (3 Zona Paralel)

Sebelum menulis kode, setiap anggota tim dan coding agent wajib membaca [AGENTS.md](./AGENTS.md) dan [BLUEPRINT.md](./BLUEPRINT.md). Untuk mencegah *merge conflict* selama sprint 2 hari, setiap peran bekerja di branch dan foldernya masing-masing:

* **Database (`feat/database`):** hanya mengubah `supabase/`
* **Backend (`feat/backend`):** hanya mengubah `backend/`
* **Frontend (`feat/frontend`):** hanya mengubah `web/`

Alur penggabungan standar:
```powershell
git fetch origin
git merge origin/main
git push -u origin feat/<peran>
```
Gabungkan ke `main` melalui *Pull Request* di GitHub setelah setiap modul selesai diverifikasi sesuai checklist di [AGENTS.md](./AGENTS.md). Jangan pernah men-commit file `.env` atau `.env.local`.

---

## Skenario Pengujian & Operasional Nyata (3 Menit)

1. **Login Akun Nyata + Input Suara + Kode Lokal + Harga Rentang:** Masuk akun pilot WF Express lewat Google OAuth atau Email & Sandi -> ucapkan *"Mas Andi 3,5 kilo R1 sama bed cover satu, belum bayar"* -> sistem menghitung `R1` (`Rp28.000`) dan menampilkan pilihan cepat Bed Cover (`[25rb] [30rb] [35rb] [40rb]`) -> tap `30rb` -> total `Rp58.000` -> simpan (`#CR-001`).
2. **Smart QRIS Auto-Matcher (Anti Omzet Ganda):** Unggah *screenshot* bukti QRIS Rp58.000 atas nama Andi -> sistem mendeteksi tagihan `BELUM_BAYAR` Mas Andi -> 1-tap `Lunasi Tagihan` -> saldo QRIS bertambah Rp58.000 tanpa membuat pemasukan ganda.
3. **Pengeluaran Bahan + Tutup Kas + WA 1-Klik:** Foto struk atau ucapkan *"Beli pewangi 2 jerigen 70 ribu"* -> cek Tab Laporan (**Saldo Laci Tunai**, **Masuk QRIS/Transfer**, **Laba Bersih Kas**, dan **Piutang Aktif** diperbarui *real-time*) -> tekan **Kirim WA** untuk mengirim nota digital / kabar cucian selesai.
